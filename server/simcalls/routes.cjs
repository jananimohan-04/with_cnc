/**
 * SIM Calls: call recordings sent by the Argus Android app.
 *
 * The phone's own dialer records the call; the app finds the file and sends it here in two steps, with the phone's
 * SIM Calls key (the same key it uses to send call details, see sim_ingest in 20261129000000_sim_calls.sql):
 *
 *   POST /api/simcalls/recording/start    { token, callId, startedAt, ext, size }  -> { url } one-time upload address
 *   (the phone uploads the file straight to that address: private bucket "sim-recordings")
 *   POST /api/simcalls/recording/finish   { token, callId, startedAt }             -> attaches it to the call
 *   POST /api/simcalls/transcribe         { callId, again? }  (signed-in BI user)       -> { transcript, summary }
 *                                         turns the recording of a call the person can open into text
 *   GET  /api/simcalls/cron/retention                                             deletes recordings past the
 *                                                                                  company's "keep N days" (CRON_SECRET)
 *
 * The company, person and call always come from the key, never from what the phone sends.
 */
'use strict';
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

// formats the speech-to-text service accepts (the rest, e.g. AMR, cannot be turned into text yet)
const TEXT_EXT = new Set(['m4a', 'mp3', 'mp4', 'wav', 'ogg', 'webm', 'mpeg', 'mpga', 'flac', 'oga', 'aac', 'opus']);
const TEXT_MAX_BYTES = 25 * 1024 * 1024;
const MIME = { m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg', mpeg: 'audio/mpeg', mpga: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', webm: 'audio/webm', flac: 'audio/flac' };

const BUCKET = 'sim-recordings';
const MAX_BYTES = 50 * 1024 * 1024;
const EXT = new Set(['m4a', 'amr', 'mp3', 'aac', 'wav', '3gp', 'ogg', 'opus', 'awb', 'mp4']);

module.exports = function mountSimCalls(app, SB) {
  const db = () => (SB && SB.enabled ? SB.admin : null);
  const fail = (res, e, code = 500) => res.status(code).json({ ok: false, error: e && e.message ? e.message : String(e) });

  async function lineOf(token) {
    const t = String(token || '');
    if (t.length < 32) return null;
    const hash = crypto.createHash('sha256').update(t, 'utf8').digest('hex');
    const { data } = await db().from('sim_lines').select('id, company_id, user_id, active').eq('token_hash', hash).eq('active', true).maybeSingle();
    return data || null;
  }

  async function settingsOf(companyId) {
    const { data } = await db().from('sim_settings').select('save_recordings, recording_days').eq('company_id', companyId).maybeSingle();
    return { save_recordings: data ? data.save_recordings !== false : true, recording_days: (data && data.recording_days) || 90 };
  }

  async function callOf(line, body) {
    const id = Number(body && body.callId);
    if (!Number.isFinite(id)) return null;
    const { data } = await db().from('sim_calls').select('id, started_at, recording_path')
      .eq('line_id', line.id).eq('device_call_id', id).order('created_at', { ascending: false }).limit(1);
    return (data && data[0]) || null;
  }

  async function guard(req, res) {
    if (!db()) { fail(res, new Error('Not available'), 503); return null; }
    const line = await lineOf(req.body && req.body.token);
    if (!line) { fail(res, new Error('This phone is no longer connected. Choose the SIM again in the app.'), 403); return null; }
    return line;
  }

  app.post('/api/simcalls/recording/start', async (req, res) => {
    try {
      const line = await guard(req, res); if (!line) return;
      const s = await settingsOf(line.company_id);
      if (!s.save_recordings) return res.json({ ok: true, skip: true });   // the company switched recordings off
      const call = await callOf(line, req.body);
      if (!call) return res.status(404).json({ ok: false, retry: true, error: 'Call not saved yet' });
      if (call.recording_path) return res.json({ ok: true, done: true });
      const ext = String((req.body && req.body.ext) || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const size = Number(req.body && req.body.size) || 0;
      if (!EXT.has(ext)) return res.json({ ok: true, skip: true });
      if (size <= 0 || size > MAX_BYTES) return res.json({ ok: true, skip: true });
      const path = `${line.company_id}/${line.id}/${call.id}.${ext}`;
      const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true });
      if (error) throw error;
      res.json({ ok: true, url: data.signedUrl, path });
    } catch (e) { fail(res, e); }
  });

  app.post('/api/simcalls/recording/finish', async (req, res) => {
    try {
      const line = await guard(req, res); if (!line) return;
      const call = await callOf(line, req.body);
      if (!call) return res.status(404).json({ ok: false, error: 'Call not found' });
      const dir = `${line.company_id}/${line.id}`;
      const { data: files, error } = await db().storage.from(BUCKET).list(dir, { search: call.id, limit: 10 });
      if (error) throw error;
      const file = (files || []).find((f) => f.name.startsWith(call.id + '.'));
      if (!file) return res.status(409).json({ ok: false, retry: true, error: 'Upload not found' });
      const s = await settingsOf(line.company_id);
      const size = (file.metadata && Number(file.metadata.size)) || 0;
      const { error: upErr } = await db().from('sim_calls').update({
        recording_path: `${dir}/${file.name}`, recording_size: size, recording_at: new Date().toISOString(),
        recording_delete_after: new Date(Date.now() + s.recording_days * 86400000).toISOString(),
      }).eq('id', call.id);
      if (upErr) throw upErr;
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  // ---------------------------------------------------------------- transcripts (signed-in BI users)
  const SB_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const SB_PUB = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
  // Speech-to-text: Google Gemini (GEMINI_API_KEY) first, Groq (GROQ_API_KEY) as the backup.
  const geminiKey = () => String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  const groqKey = () => String(process.env.GROQ_API_KEY || '').trim();
  const CALL_HINT = 'A business phone call between company staff and a customer or supplier in India. It may be in English, Tamil, Hindi or a mix.';
  const SUMMARY_RULES = 'Summarise the call for the sales team in English with 2 to 5 short bullet points ("- "): what the call was about, the customer\'s need, prices or quantities mentioned, and the next step or follow-up promised. Use only what was said.';
  const GEMINI_MIME = { m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mp3', mpeg: 'audio/mpeg', mpga: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', webm: 'audio/webm', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/ogg' };

  // why a service refused, in plain words (never naming it)
  const reason = (status, msg, ext) => {
    const m = String(msg || '').toLowerCase();
    return status === 401 || (status === 403 && /key|permission|api/.test(m)) ? 'The transcript service key is not valid. Ask your administrator to check it.'
      : status === 429 && /quota|billing|credit|exhaust/.test(m) ? 'Transcript credits have run out for today. Try again later, or ask your administrator.'
      : status === 429 ? 'Too many transcripts at once. Try again in a minute.'
      : status === 400 && /format|corrupt|unsupported|decode|invalid|audio|mime/.test(m) ? `This recording (.${ext}) could not be read as audio. Recordings saved as .mp3 or .m4a by the phone's own recorder work best.`
      : status === 413 ? 'This recording is too long to turn into text.'
      : `The recording could not be turned into text (code ${status || 'unknown'}). Try again in a minute.`;
  };

  // One request: the transcript and the summary together.
  async function geminiTranscribe(audio, ext) {
    const model = String(process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-2.5-flash').trim();
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey() },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [
          { inline_data: { mime_type: GEMINI_MIME[ext] || 'audio/mp4', data: Buffer.from(audio).toString('base64') } },
          { text: `${CALL_HINT}\n1. "transcript": write down everything said, word for word, in the language spoken (Tamil or Hindi in their own script, English as English). Start each turn on a new line with "Speaker 1:" / "Speaker 2:". Write numbers, prices and dates as digits.\n2. "summary": ${SUMMARY_RULES}\nIf nobody speaks, return an empty transcript.` },
        ] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: { type: 'OBJECT', properties: { transcript: { type: 'STRING' }, summary: { type: 'STRING' } }, required: ['transcript', 'summary'] },
        },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status, msg: String((j && j.error && (j.error.message || j.error.status)) || '') };
    const text = ((((j.candidates || [])[0] || {}).content || {}).parts || []).map((p) => p.text || '').join('');
    let out = {};
    try { out = JSON.parse(text); } catch (_e) { out = { transcript: text, summary: '' }; }
    return { ok: true, transcript: String(out.transcript || '').trim(), summary: String(out.summary || '').trim() };
  }

  async function groqTranscribe(audio, ext) {
    const form = new FormData();
    form.append('file', new Blob([audio], { type: MIME[ext] || 'audio/mp4' }), `call.${ext}`);
    form.append('model', String(process.env.GROQ_TRANSCRIBE_MODEL || 'whisper-large-v3').trim());
    form.append('response_format', 'json');
    form.append('prompt', CALL_HINT + ' Write numbers, prices and dates as digits.');
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${groqKey()}` }, body: form });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, status: r.status, msg: String((j && j.error && (j.error.message || j.error.code)) || '') };
    const transcript = String(j.text || '').trim();
    let summary = '';
    if (transcript) {
      try {
        const sr = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${groqKey()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: String(process.env.GROQ_MODEL || 'llama-3.3-70b-versatile').trim(),
            temperature: 0.2,
            messages: [{ role: 'system', content: 'You summarise business phone calls. ' + SUMMARY_RULES }, { role: 'user', content: transcript.slice(0, 24000) }],
          }),
        });
        const sj = await sr.json().catch(() => ({}));
        summary = String((sj.choices && sj.choices[0] && sj.choices[0].message && sj.choices[0].message.content) || '').trim();
      } catch (_e) { /* the transcript alone is still useful */ }
    }
    return { ok: true, transcript, summary };
  }


  app.post('/api/simcalls/transcribe', async (req, res) => {
    try {
      if (!db() || !SB_URL || !SB_PUB) return fail(res, new Error('Not available'), 503);
      const h = String(req.headers.authorization || '');
      const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
      const user = token ? await SB.authUserFromToken(token) : null;
      if (!user) return fail(res, new Error('Your BI session has ended. Sign in again.'), 401);
      const callId = String((req.body && req.body.callId) || '');
      if (!/^[0-9a-f-]{36}$/i.test(callId)) return fail(res, new Error('Call not found'), 400);

      // the database's own rules decide whether this person may open the call
      const asUser = createClient(SB_URL, SB_PUB, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
      const { data: call, error: callErr } = await asUser.from('sim_calls').select('id, recording_path, transcript, transcript_summary').eq('id', callId).maybeSingle();
      if (callErr) {
        if (/transcript/.test(callErr.message)) return fail(res, new Error('Transcripts are not set up yet. Ask your administrator to run the SIM Calls transcripts update.'), 503);
        throw callErr;
      }
      if (!call) return fail(res, new Error('You cannot open this call.'), 404);
      if (call.transcript && !(req.body && req.body.again)) return res.json({ ok: true, transcript: call.transcript, summary: call.transcript_summary || '' });
      if (!call.recording_path) return fail(res, new Error('This call has no recording.'), 400);
      if (!geminiKey() && !groqKey()) return fail(res, new Error('Transcripts are not switched on yet. Ask your administrator.'), 503);

      const ext = String(call.recording_path.split('.').pop() || '').toLowerCase();
      if (!TEXT_EXT.has(ext)) return fail(res, new Error(`This phone saves recordings as .${ext}, which cannot be turned into text yet. Phones that record in .m4a or .mp3 work.`), 415);
      const { data: blob, error: dlErr } = await db().storage.from(BUCKET).download(call.recording_path);
      if (dlErr || !blob) throw dlErr || new Error('Recording not found');
      // the audio goes inline in one request (about 14 MB, roughly an hour of phone call)
      if (blob.size > (geminiKey() ? 14 * 1024 * 1024 : TEXT_MAX_BYTES)) return fail(res, new Error('This recording is too long to turn into text.'), 413);

      const audio = await blob.arrayBuffer();
      let result = null;
      let firstErr = null;
      if (geminiKey()) {
        result = await geminiTranscribe(audio, ext);
        if (!result.ok) { console.error('[simcalls] gemini transcribe failed', result.status, result.msg); firstErr = result; result = null; }
      }
      if (!result && groqKey()) {
        result = await groqTranscribe(audio, ext);
        if (!result.ok) { console.error('[simcalls] groq transcribe failed', result.status, result.msg); firstErr = firstErr || result; result = null; }
      }
      if (!result) return fail(res, new Error(reason(firstErr && firstErr.status, firstErr && firstErr.msg, ext)), 502);
      const transcript = result.transcript;
      if (!transcript) return fail(res, new Error('No speech was found in this recording.'), 422);
      const summary = result.summary;

      const { data: me } = await db().from('company_users').select('id').eq('auth_user_id', user.id).eq('status', 'Active').limit(1);
      const { error: saveErr } = await db().from('sim_calls').update({
        transcript, transcript_summary: summary, transcript_at: new Date().toISOString(), transcript_by: (me && me[0] && me[0].id) || null,
      }).eq('id', call.id);
      if (saveErr && !/transcript/.test(saveErr.message)) throw saveErr;
      res.json({ ok: true, transcript, summary, saved: !saveErr });
    } catch (e) { fail(res, e); }
  });

  app.get('/api/simcalls/cron/retention', async (req, res) => {
    const secret = String(process.env.CRON_SECRET || '');
    if (!secret || String(req.headers.authorization || '') !== `Bearer ${secret}`) return res.status(401).json({ ok: false });
    if (!db()) return res.status(503).json({ ok: false });
    try {
      const { data: due, error } = await db().from('sim_calls').select('id, recording_path')
        .neq('recording_path', '').lt('recording_delete_after', new Date().toISOString()).limit(500);
      if (error) throw error;
      const rows = due || [];
      if (rows.length) {
        const { error: rmErr } = await db().storage.from(BUCKET).remove(rows.map((r) => r.recording_path));
        if (rmErr) throw rmErr;
        await db().from('sim_calls').update({ recording_path: '', recording_size: 0 }).in('id', rows.map((r) => r.id));
      }
      res.json({ ok: true, deleted: rows.length });
    } catch (e) { fail(res, e); }
  });
};
