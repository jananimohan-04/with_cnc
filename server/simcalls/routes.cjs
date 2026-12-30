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
 *   POST /api/simcalls/daily-report       { date?, scope?, again? } (signed-in BI user)  -> the day's call report
 *   GET  /api/simcalls/cron/daily-report                                          makes today's report (CRON_SECRET)
 *   GET  /api/simcalls/cron/retention                                             deletes recordings past the
 *                                                                                  company's "keep N days" (CRON_SECRET)
 *
 * The company, person and call always come from the key, never from what the phone sends.
 */
'use strict';
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { leadKey, onlyLeadCalls } = require('./leadNumbers.cjs');
const { hiddenLeads } = require('../crm/sheetOff.cjs');

// formats the speech-to-text service accepts (the rest, e.g. AMR, cannot be turned into text yet)
const TEXT_EXT = new Set(['m4a', 'mp3', 'mp4', 'wav', 'ogg', 'webm', 'mpeg', 'mpga', 'flac', 'oga', 'aac', 'opus']);
const TEXT_MAX_BYTES = 25 * 1024 * 1024;
const MIME = { m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg', mpeg: 'audio/mpeg', mpga: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', webm: 'audio/webm', flac: 'audio/flac' };

const BUCKET = 'sim-recordings';
const MAX_BYTES = 50 * 1024 * 1024;
const EXT = new Set(['m4a', 'amr', 'mp3', 'aac', 'wav', '3gp', 'ogg', 'opus', 'awb', 'mp4']);

module.exports = function mountSimCalls(app, SB, deps = {}) {
  const db = () => (SB && SB.enabled ? SB.admin : null);
  const createUserClient = deps.createClient || createClient;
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
  const SB_URL = deps.supabaseUrl || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const SB_PUB = deps.supabaseAnonKey || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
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
    const model = String(process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-flash-lite').trim();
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

  async function groqTranscribe(audio, ext, lang) {
    const form = new FormData();
    form.append('file', new Blob([audio], { type: MIME[ext] || 'audio/mp4' }), `call.${ext}`);
    form.append('model', String(process.env.GROQ_TRANSCRIBE_MODEL || 'whisper-large-v3').trim());
    form.append('response_format', 'json');
    if (lang === 'ta' || lang === 'hi') form.append('language', lang);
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
            model: String(process.env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(), ...(/gpt-oss/i.test(String(process.env.GROQ_MODEL || 'openai/gpt-oss-120b')) ? { reasoning_effort: 'low' } : {}),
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


  // ---- Sarvam (Indian languages: Tamil / Hindi calls), SARVAM_API_KEY ----
  // Calls are longer than the 30-second quick endpoint, so this uses Sarvam's batch job:
  // create -> upload -> start -> poll -> download. A job that outlasts one request is
  // handed back to the app ("pending") and the app asks again until it is done.
  const sarvamKey = () => String(process.env.SARVAM_API_KEY || '').trim();
  const SARVAM = 'https://api.sarvam.ai/speech-to-text/job/v1';
  const SARVAM_LANG = { ta: 'ta-IN', hi: 'hi-IN' };
  const jobSecret = () => String(process.env.SIM_JOB_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || process.env.CRON_SECRET || 'sim-calls');
  const jobSig = (callId, jobId) => crypto.createHmac('sha256', jobSecret()).update(`${callId}:${jobId}`).digest('hex');

  async function sarvamCall(path, init) {
    const r = await fetch(SARVAM + path, { ...init, headers: { 'api-subscription-key': sarvamKey(), ...(init && init.body ? { 'Content-Type': 'application/json' } : {}), ...((init && init.headers) || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(String((j && j.error && (j.error.message || j.error.code)) || `Sarvam ${r.status}`)); e.status = r.status; throw e; }
    return j;
  }

  /** Creates the job, uploads the recording and starts it. Returns the job id. */
  async function sarvamStart(audio, ext, lang) {
    const init = await sarvamCall('', {
      method: 'POST',
      body: JSON.stringify({ job_parameters: {
        model: String(process.env.SARVAM_MODEL || 'saaras:v4').trim(),
        mode: String(process.env.SARVAM_MODE || 'codemix').trim(),   // Tamil with English words kept as spoken
        language_code: SARVAM_LANG[lang] || 'unknown',
        with_diarization: true,
        num_speakers: 2,
      } }),
    });
    const jobId = init.job_id;
    if (!jobId) throw new Error('The Tamil transcript service did not start the job.');
    const name = `call.${ext}`;
    const up = await sarvamCall('/upload-files', { method: 'POST', body: JSON.stringify({ job_id: jobId, files: [name] }) });
    const target = up.upload_urls && up.upload_urls[name] && up.upload_urls[name].file_url;
    if (!target) throw new Error('The Tamil transcript service gave no upload address.');
    const azure = /^Azure/i.test(String(up.storage_container_type || '')) || /blob\.core\.windows\.net/.test(target);
    const put = await fetch(target, { method: 'PUT', headers: { 'Content-Type': MIME[ext] || 'audio/mp4', ...(azure ? { 'x-ms-blob-type': 'BlockBlob' } : {}) }, body: Buffer.from(audio) });
    if (!put.ok) throw new Error(`Uploading the recording failed (${put.status}).`);
    await sarvamCall(`/${encodeURIComponent(jobId)}/start`, { method: 'POST' });
    return jobId;
  }

  /** { done: false } while running; { done: true, transcript } when finished; throws if the job failed. */
  async function sarvamCheck(jobId) {
    const st = await sarvamCall(`/${encodeURIComponent(jobId)}/status`, { method: 'GET' });
    const state = String(st.job_state || '');
    const details = Array.isArray(st.job_details) ? st.job_details : [];
    if (state === 'Failed') {
      const why = details.map((d) => d && (d.error_message || d.error)).filter(Boolean).join('; ');
      throw new Error(why ? `The Tamil transcript failed: ${why}` : 'The Tamil transcript failed.');
    }
    if (state !== 'Completed' && state !== 'PartiallyCompleted') return { done: false, state: state || 'Waiting' };
    const files = details.flatMap((d) => (d && Array.isArray(d.outputs) ? d.outputs : [])).map((o) => o && o.file_name).filter(Boolean);
    if (!files.length) {
      const why = details.map((d) => d && (d.error_message || d.error)).filter(Boolean).join('; ');
      throw new Error(why ? `The Tamil transcript failed: ${why}` : 'No speech was found in this recording.');
    }
    const dl = await sarvamCall('/download-files', { method: 'POST', body: JSON.stringify({ job_id: jobId, files: [files[0]] }) });
    const link = dl.download_urls && dl.download_urls[files[0]] && dl.download_urls[files[0]].file_url;
    if (!link) throw new Error('The Tamil transcript could not be downloaded.');
    const out = await (await fetch(link)).json().catch(() => ({}));
    const d = out.diarized_transcript;
    const entries = Array.isArray(d) ? d : (d && Array.isArray(d.entries) ? d.entries : []);
    let transcript = '';
    if (entries.length) {
      const lines = [];
      for (const e of entries) {
        const who = `Speaker ${Number(e.speaker_id ?? 0) + 1 || 1}`;
        const text = String(e.transcript || '').trim();
        if (!text) continue;
        const last = lines[lines.length - 1];
        if (last && last.who === who) last.text += ' ' + text; else lines.push({ who, text });
      }
      transcript = lines.map((l) => `${l.who}: ${l.text}`).join('\n');
    }
    if (!transcript) transcript = String(out.transcript || '').trim();
    return { done: true, transcript };
  }

  /** The short English summary for a transcript made elsewhere (Groq, else Gemini). */
  async function summarize(transcript) {
    try {
      if (groqKey()) {
        const sr = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${groqKey()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: String(process.env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(), ...(/gpt-oss/i.test(String(process.env.GROQ_MODEL || 'openai/gpt-oss-120b')) ? { reasoning_effort: 'low' } : {}),
            temperature: 0.2,
            messages: [{ role: 'system', content: 'You summarise business phone calls (the transcript may be in Tamil, Hindi or English). ' + SUMMARY_RULES }, { role: 'user', content: transcript.slice(0, 24000) }],
          }),
        });
        const sj = await sr.json().catch(() => ({}));
        return String((sj.choices && sj.choices[0] && sj.choices[0].message && sj.choices[0].message.content) || '').trim();
      }
      if (geminiKey()) {
        const model = String(process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-flash-lite').trim();
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey() },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: SUMMARY_RULES + '\n\nTranscript:\n' + transcript.slice(0, 24000) }] }], generationConfig: { temperature: 0.2 } }),
        });
        const j = await r.json().catch(() => ({}));
        return ((((j.candidates || [])[0] || {}).content || {}).parts || []).map((p) => p.text || '').join('').trim();
      }
    } catch (_e) { /* the transcript alone is still useful */ }
    return '';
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
      if (!geminiKey() && !groqKey() && !sarvamKey()) return fail(res, new Error('Transcripts are not switched on yet. Ask your administrator.'), 503);
      const started = Date.now();
      const lang = ['ta', 'hi'].includes(String(req.body && req.body.lang)) ? String(req.body.lang) : 'auto';
      // fallback: the app gave up waiting on a slow Tamil/Hindi job and wants the quick service instead
      const fallback = !!(req.body && req.body.fallback);
      const useSarvam = !!sarvamKey() && lang !== 'auto' && !fallback;
      const save = async (transcript, summary) => {
        const { data: me } = await db().from('company_users').select('id').eq('auth_user_id', user.id).eq('status', 'Active').limit(1);
        const { error: saveErr } = await db().from('sim_calls').update({
          transcript, transcript_summary: summary, transcript_at: new Date().toISOString(), transcript_by: (me && me[0] && me[0].id) || null,
        }).eq('id', call.id);
        if (saveErr && !/transcript/.test(saveErr.message)) throw saveErr;
        res.json({ ok: true, transcript, summary, saved: !saveErr });
      };
      // waits on a Sarvam job while this request still has time; otherwise hands it back to the app
      const followJob = async (jobId) => {
        let state = '';
        while (Date.now() - started < 40000) {
          const r = await sarvamCheck(jobId);
          state = r.state || state;
          if (r.done) {
            if (!r.transcript) return fail(res, new Error('No speech was found in this recording.'), 422);
            return save(r.transcript, await summarize(r.transcript));
          }
          await new Promise((ok) => setTimeout(ok, 4000));
        }
        console.log('[simcalls] sarvam job still', state, jobId);
        return res.json({ ok: true, pending: true, state, job: jobId, sig: jobSig(call.id, jobId) });
      };

      // the app asking again about a Sarvam job it was handed
      const askedJob = String((req.body && req.body.job) || '');
      if (askedJob && !fallback) {
        const sig = String((req.body && req.body.sig) || '');
        const good = jobSig(call.id, askedJob);
        if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return fail(res, new Error('Call not found'), 400);
        try { return await followJob(askedJob); }
        catch (e) { console.error('[simcalls] sarvam job failed', e.status, e.message); return fail(res, new Error(e.status ? reason(e.status, e.message, '') : e.message), 502); }
      }

      const ext = String(call.recording_path.split('.').pop() || '').toLowerCase();
      if (!TEXT_EXT.has(ext)) return fail(res, new Error(`This phone saves recordings as .${ext}, which cannot be turned into text yet. Phones that record in .m4a or .mp3 work.`), 415);
      const { data: blob, error: dlErr } = await db().storage.from(BUCKET).download(call.recording_path);
      if (dlErr || !blob) throw dlErr || new Error('Recording not found');
      const audio = await blob.arrayBuffer();

      let firstErr = null;
      if (useSarvam) {
        try { return await followJob(await sarvamStart(audio, ext, lang)); }
        catch (e) {
          console.error('[simcalls] sarvam transcribe failed, using the other service', e.status, e.message);
          firstErr = { status: e.status, msg: e.message };
          if (!geminiKey() && !groqKey()) return fail(res, new Error(e.status ? reason(e.status, e.message, ext) : e.message), 502);
        }
      }

      // the audio goes inline in one request (about 14 MB, roughly an hour of phone call)
      if (blob.size > (geminiKey() ? 14 * 1024 * 1024 : TEXT_MAX_BYTES)) return fail(res, new Error('This recording is too long to turn into text.'), 413);
      let result = null;
      if (geminiKey()) {
        result = await geminiTranscribe(audio, ext);
        if (!result.ok) { console.error('[simcalls] gemini transcribe failed', result.status, result.msg); firstErr = firstErr || result; result = null; }
      }
      if (!result && groqKey()) {
        result = await groqTranscribe(audio, ext, lang);
        if (!result.ok) { console.error('[simcalls] groq transcribe failed', result.status, result.msg); firstErr = firstErr || result; result = null; }
      }
      if (!result) return fail(res, new Error(reason(firstErr && firstErr.status, firstErr && firstErr.msg, ext)), 502);
      if (!result.transcript) return fail(res, new Error('No speech was found in this recording.'), 422);
      return save(result.transcript, result.summary);
    } catch (e) { fail(res, e); }
  });

  async function isSuperAdminUser(user, asUser) {
    if (!user) return false;
    const admin = db();
    if (admin) {
      const { data: byUid, error: uidErr } = await admin
        .from('company_users')
        .select('role, status')
        .eq('auth_user_id', user.id)
        .maybeSingle();
      if (!uidErr && byUid) {
        return byUid.status === 'Active' && byUid.role === 'SUPER_ADMIN';
      }
      const email = String(user.email || '').trim().toLowerCase();
      if (email) {
        const { data: byEmail, error: emailErr } = await admin
          .from('company_users')
          .select('role, status')
          .eq('email', email)
          .maybeSingle();
        if (!emailErr && byEmail) {
          return byEmail.status === 'Active' && byEmail.role === 'SUPER_ADMIN';
        }
      }
    }
    if (asUser && typeof asUser.rpc === 'function') {
      const { data, error } = await asUser.rpc('erp_is_super_admin');
      if (!error && data === true) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- delete a call (Super Admin only)
  // The call, its recording and transcript, and its shares. Restricted to active SUPER_ADMIN users.
  app.post('/api/simcalls/delete', async (req, res) => {
    try {
      if (!db() || !SB_URL || !SB_PUB) return fail(res, new Error('Not available'), 503);
      const h = String(req.headers.authorization || '');
      const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
      const user = token ? await SB.authUserFromToken(token) : null;
      if (!user) return fail(res, new Error('Your BI session has ended. Sign in again.'), 401);
      const asUser = createUserClient(SB_URL, SB_PUB, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
      if (!(await isSuperAdminUser(user, asUser))) {
        return fail(res, new Error('Only Super Admin can delete SIM calls.'), 403);
      }
      const ids = (Array.isArray(req.body && req.body.callIds) ? req.body.callIds : [req.body && req.body.callId]).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 200);
      if (!ids.length) return fail(res, new Error('Call not found'), 400);
      const { data: mine, error: seeErr } = await asUser.from('sim_calls').select('id, recording_path').in('id', ids);
      if (seeErr) throw seeErr;
      if (!mine || !mine.length) return fail(res, new Error('You cannot delete this call.'), 404);
      const files = mine.map((c) => c.recording_path).filter(Boolean);
      if (files.length) {
        const { error: rmErr } = await db().storage.from(BUCKET).remove(files);
        if (rmErr) console.error('[simcalls] delete recording', rmErr.message);
      }
      const { error: delErr } = await db().from('sim_calls').delete().in('id', mine.map((c) => c.id));
      if (delErr) throw delErr;
      res.json({ ok: true, deleted: mine.length });
    } catch (e) { fail(res, e); }
  });

  // ---------------------------------------------------------------- transcript in English (signed-in BI users)
  // Translates the saved transcript text (not the audio again), keeping "Speaker N:" turns.
  app.post('/api/simcalls/translate', async (req, res) => {
    try {
      if (!db() || !SB_URL || !SB_PUB) return fail(res, new Error('Not available'), 503);
      const h = String(req.headers.authorization || '');
      const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
      const user = token ? await SB.authUserFromToken(token) : null;
      if (!user) return fail(res, new Error('Your BI session has ended. Sign in again.'), 401);
      const callId = String((req.body && req.body.callId) || '');
      if (!/^[0-9a-f-]{36}$/i.test(callId)) return fail(res, new Error('Call not found'), 400);
      const asUser = createClient(SB_URL, SB_PUB, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
      const { data: call, error: callErr } = await asUser.from('sim_calls').select('id, transcript').eq('id', callId).maybeSingle();
      if (callErr) throw callErr;
      if (!call) return fail(res, new Error('You cannot open this call.'), 404);
      const text = String(call.transcript || '').trim();
      if (!text) return fail(res, new Error('Make the transcript first.'), 400);
      if (!groqKey() && !geminiKey()) return fail(res, new Error('Translation is not switched on yet. Ask your administrator.'), 503);

      const RULES = 'Translate this business phone call transcript into clear, natural English. It may mix Tamil, Hindi and English. '
        + 'Keep every "Speaker 1:" / "Speaker 2:" label and line break exactly as they are, one turn per line. '
        + 'Keep names, company names, product names, numbers, prices, quantities and dates exactly. '
        + 'Lines already in English stay as they are. Reply with only the translated transcript, nothing else.';
      // long calls are translated in parts so no part is cut short
      const parts = [];
      let cur = '';
      for (const line of text.split('\n')) {
        if (cur && (cur.length + line.length) > 6000) { parts.push(cur); cur = ''; }
        cur += (cur ? '\n' : '') + line;
      }
      if (cur) parts.push(cur);

      const translatePart = async (part) => {
        if (groqKey()) {
          const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${groqKey()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: String(process.env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(), ...(/gpt-oss/i.test(String(process.env.GROQ_MODEL || 'openai/gpt-oss-120b')) ? { reasoning_effort: 'low' } : {}),
              temperature: 0.1,
              max_tokens: 8000,
              messages: [{ role: 'system', content: RULES }, { role: 'user', content: part }],
            }),
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) { const e = new Error(String((j && j.error && (j.error.message || j.error.code)) || '')); e.status = r.status; throw e; }
          return String((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').trim();
        }
        const model = String(process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-flash-lite').trim();
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey() },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: RULES + '\n\n' + part }] }], generationConfig: { temperature: 0.1 } }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { const e = new Error(String((j && j.error && (j.error.message || j.error.status)) || '')); e.status = r.status; throw e; }
        return ((((j.candidates || [])[0] || {}).content || {}).parts || []).map((p) => p.text || '').join('').trim();
      };

      let english = '';
      try {
        const out = [];
        for (const p of parts) out.push(await translatePart(p));
        english = out.join('\n').trim();
      } catch (e) {
        console.error('[simcalls] translate failed', e.status, e.message);
        return fail(res, new Error(reason(e.status, e.message, '').replace('turned into text', 'translated')), 502);
      }
      if (!english) return fail(res, new Error('The transcript could not be translated. Try again in a minute.'), 502);
      res.json({ ok: true, english });
    } catch (e) { fail(res, e); }
  });

  // ---------------------------------------------------------------- daily call report (CRM > Call Reports)
  // What the tele-callers talked about on one day, short and easy to read: made from the call transcripts.
  // Only calls with the phone number of a CRM lead count; every other call on the phone is left out.
  // Calls with a recording but no transcript yet are turned into text first (as many as time allows).
  // The whole-company report is for managers (SIM Calls "Approve", or administrators); everyone else gets the
  // report of their own calls. Saved in sim_call_reports and made again every night (cron) and on request.
  const IST_MS = 5.5 * 3600000;
  const istDate = (d = new Date()) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
  const dayRange = (date) => {
    const from = new Date(`${date}T00:00:00+05:30`);
    return [from.toISOString(), new Date(from.getTime() + 86400000).toISOString()];
  };
  const ZERO = '00000000-0000-0000-0000-000000000000';

  /** Turns one recorded call into text (quick services only) and saves it. True when it now has a transcript. */
  async function autoTranscribe(call) {
    try {
      if (!call.recording_path || (!geminiKey() && !groqKey())) return false;
      const ext = String(call.recording_path.split('.').pop() || '').toLowerCase();
      if (!TEXT_EXT.has(ext)) return false;
      const { data: blob, error } = await db().storage.from(BUCKET).download(call.recording_path);
      if (error || !blob || blob.size > (geminiKey() ? 14 * 1024 * 1024 : TEXT_MAX_BYTES)) return false;
      const audio = await blob.arrayBuffer();
      let result = null;
      if (geminiKey()) { result = await geminiTranscribe(audio, ext); if (!result.ok) result = null; }
      if (!result && groqKey()) { result = await groqTranscribe(audio, ext, 'auto'); if (!result.ok) result = null; }
      if (!result) return false;
      // no speech: saved as a dash so it is not tried again every time
      const transcript = result.transcript || '-';
      await db().from('sim_calls').update({ transcript, transcript_summary: result.summary || '', transcript_at: new Date().toISOString() }).eq('id', call.id);
      call.transcript = transcript; call.transcript_summary = result.summary || '';
      return true;
    } catch (e) { console.error('[simcalls] auto transcribe failed', e.message); return false; }
  }

  async function askReport(prompt) {
    const RULES = 'You write a short daily report for a sales manager about the phone calls their tele-callers made today. '
      + 'Calls can be in Tamil, Hindi or English; write the report in simple English. Use only what is in the calls. '
      + 'Reply with JSON only: {"overview": "2 or 3 plain sentences about the day", '
      + '"callers": [{"name": "", "summary": "1 or 2 sentences: how their day went"}], '
      + '"interested": [{"call": 0, "customer": "", "phone": "", "what": "what they want, prices or quantities", "caller": ""}], '
      + '"follow_ups": [{"call": 0, "customer": "", "phone": "", "when": "as said, or empty", "what": "", "caller": ""}], '
      + '"issues": ["complaints, problems or lost deals, short"], '
      + '"tips": ["at most 3 short suggestions for tomorrow"]}. "call" is the number written after "Call" at the top of the call it comes from. Keep every text short. Leave a list empty when there is nothing.';
    const parse = (t) => { const m = String(t || '').match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null; } catch (_e) { return null; } };
    if (groqKey()) {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: String(process.env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(), ...(/gpt-oss/i.test(String(process.env.GROQ_MODEL || 'openai/gpt-oss-120b')) ? { reasoning_effort: 'low' } : {}),
          temperature: 0.2, max_tokens: 4000, response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: RULES }, { role: 'user', content: prompt }],
        }),
      });
      const j = await r.json().catch(() => ({}));
      const out = parse(j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
      if (out) return out;
      if (!geminiKey()) { const e = new Error(String((j.error && j.error.message) || 'The report could not be written.')); e.status = r.status; throw e; }
    }
    if (geminiKey()) {
      const model = String(process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-flash-lite').trim();
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey() },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: RULES + '\n\n' + prompt }] }], generationConfig: { temperature: 0.2, responseMimeType: 'application/json' } }),
      });
      const j = await r.json().catch(() => ({}));
      const out = parse(((((j.candidates || [])[0] || {}).content || {}).parts || []).map((p) => p.text || '').join(''));
      if (out) return out;
      const e = new Error(String((j.error && j.error.message) || 'The report could not be written.')); e.status = r.status; throw e;
    }
    throw new Error('Reports are not switched on yet: the AI service key is missing. Ask your administrator.');
  }

  /**
   * Makes (and saves) the report of one day. scopeUser = a company_users id for "my calls", null for the whole company.
   * budgetMs: how long may be spent turning recordings into text first.
   */
  async function buildDailyReport(companyId, date, scopeUser, budgetMs, by) {
    const started = Date.now();
    const [from, to] = dayRange(date);
    // read in pages: the database gives at most 1000 rows at a time
    const readAll = async (page) => {
      const rows = [];
      for (let at = 0; ; at += 1000) {
        const { data, error } = await page().order('id').range(at, at + 999);
        if (error) return { data: null, error };
        rows.push(...(data || []));
        if ((data || []).length < 1000) return { data: rows, error: null };
      }
    };
    const dayCalls = () => {
      const q = db().from('sim_calls').select('id, user_id, number, number_key, contact_name, direction, started_at, duration_sec, recording_path, transcript, transcript_summary')
        .eq('company_id', companyId).gte('started_at', from).lt('started_at', to).order('started_at');
      return scopeUser ? q.eq('user_id', scopeUser) : q;
    };
    const [{ data: calls, error }, { data: leads, error: leadsErr }, hidden] = await Promise.all([
      readAll(dayCalls),
      readAll(() => db().from('crm_leads').select('id, full_name, organization, phone').eq('company_id', companyId).is('deleted_at', null).is('archived_at', null).lt('created_at', to)),
      hiddenLeads(db(), companyId),
    ]);
    if (error) {
      if (/transcript/.test(error.message)) throw new Error('Transcripts are not set up yet. Ask your administrator to run the SIM Calls transcripts update.');
      throw error;
    }
    if (leadsErr) throw leadsErr;
    const { list, leadOf } = onlyLeadCalls(calls, leads.filter((l) => !hidden.has(l.id)));
    // the recordings not turned into text yet, newest first, while time allows
    for (const c of [...list].reverse()) {
      if (Date.now() - started > budgetMs) break;
      if (!c.transcript && c.recording_path) await autoTranscribe(c);
    }

    const userIds = [...new Set(list.map((c) => c.user_id).filter(Boolean))];
    const { data: people } = userIds.length ? await db().from('company_users').select('id, full_name, email').in('id', userIds) : { data: [] };
    const nameOf = new Map((people || []).map((p) => [p.id, p.full_name || p.email || 'Caller']));

    const talked = list.filter((c) => c.direction !== 'missed' && c.direction !== 'rejected' && c.duration_sec > 0);
    const withText = list.filter((c) => c.transcript && c.transcript !== '-');
    const byCaller = new Map();
    for (const c of list) {
      const k = c.user_id || 'unknown';
      const s = byCaller.get(k) || { name: nameOf.get(c.user_id) || 'Unknown caller', calls: 0, talked: 0, minutes: 0, missed: 0, transcribed: 0 };
      s.calls += 1;
      if (c.direction === 'missed' || c.direction === 'rejected') s.missed += 1;
      else if (c.duration_sec > 0) { s.talked += 1; s.minutes += c.duration_sec / 60; }
      if (c.transcript && c.transcript !== '-') s.transcribed += 1;
      byCaller.set(k, s);
    }
    const stats = {
      calls: list.length, talked: talked.length, missed: list.filter((c) => c.direction === 'missed' || c.direction === 'rejected').length,
      minutes: Math.round(talked.reduce((n, c) => n + c.duration_sec, 0) / 60), transcribed: withText.length,
      recorded: list.filter((c) => c.recording_path).length,
      callers: [...byCaller.values()].map((s) => ({ ...s, minutes: Math.round(s.minutes) })).sort((a, b) => b.calls - a.calls),
    };

    let ai = null;
    if (withText.length) {
      const lines = withText.map((c, i) => {
        const lead = leadOf.get(leadKey(c.number));
        const who = (lead && (lead.full_name || lead.organization)) || c.contact_name || 'Unknown';
        const head = `Call ${i + 1} | Caller: ${nameOf.get(c.user_id) || 'Unknown'} | Customer: ${who} | Phone: ${c.number} | ${c.direction} | ${Math.round(c.duration_sec / 60)} min | ${new Date(new Date(c.started_at).getTime() + IST_MS).toISOString().slice(11, 16)}`;
        const body = c.transcript_summary && c.transcript_summary.length > 40 ? c.transcript_summary : String(c.transcript).slice(0, 1500);
        return `${head}\n${body}`;
      });
      // the busiest days are cut to what the model can read; the numbers above still count every call
      let prompt = '';
      for (const l of lines) { if (prompt.length + l.length > 60000) break; prompt += l + '\n\n'; }
      ai = await askReport(`Date: ${date}\nCalls with text: ${withText.length} of ${list.length}\n\n${prompt}`);
    }
    const arr = (v) => (Array.isArray(v) ? v : []);
    // the call a line comes from, so its recording can be played beside it (only when the phone number agrees)
    const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
    const withCall = (v) => arr(v).filter((x) => x && typeof x === 'object').slice(0, 40).map(({ call, call_id: _drop, ...x }) => {
      const c = withText[Number(call) - 1];
      return c && last10(x.phone) && last10(x.phone) === last10(c.number) ? { ...x, call_id: c.id } : x;
    });
    const report = {
      date, stats, leads_only: true,
      overview: ai ? String(ai.overview || '') : (list.length ? 'No call has been turned into text yet, so only the numbers are shown.' : 'No calls to leads on this day.'),
      callers: ai ? arr(ai.callers).slice(0, 30) : [],
      interested: ai ? withCall(ai.interested) : [],
      follow_ups: ai ? withCall(ai.follow_ups) : [],
      issues: ai ? arr(ai.issues).map(String).slice(0, 20) : [],
      tips: ai ? arr(ai.tips).map(String).slice(0, 3) : [],
      pending: list.filter((c) => !c.transcript && c.recording_path).length,
    };
    const row = { company_id: companyId, report_date: date, scope_user: scopeUser || ZERO, report, calls: list.length, transcribed: withText.length, generated_at: new Date().toISOString(), generated_by: by || null };
    const { error: saveErr } = await db().from('sim_call_reports').upsert(row, { onConflict: 'company_id,report_date,scope_user' });
    if (saveErr && !/sim_call_reports/.test(saveErr.message)) throw saveErr;
    return { ...row, saved: !saveErr };
  }

  app.post('/api/simcalls/daily-report', async (req, res) => {
    try {
      if (!db() || !SB_URL || !SB_PUB) return fail(res, new Error('Not available'), 503);
      const h = String(req.headers.authorization || '');
      const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
      const user = token ? await SB.authUserFromToken(token) : null;
      if (!user) return fail(res, new Error('Your BI session has ended. Sign in again.'), 401);
      const { data: meRows } = await db().from('company_users').select('id, role, company_id, active_company_id').eq('auth_user_id', user.id).eq('status', 'Active').limit(1);
      const me = meRows && meRows[0];
      if (!me) return fail(res, new Error('You cannot open call reports.'), 403);
      const companyId = me.role === 'SUPER_ADMIN' || me.role === 'SUPPORT' ? me.active_company_id : me.company_id;
      if (!companyId) return fail(res, new Error('Choose a company in the top bar first.'), 400);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body && req.body.date)) ? String(req.body.date) : istDate();
      // the database decides who may see every caller's calls (SIM Calls "Approve"); the rest see their own
      const asUser = createClient(SB_URL, SB_PUB, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
      const { data: manager } = await asUser.rpc('sim_is_manager');
      const wantsMine = String(req.body && req.body.scope) === 'mine';
      const everyone = (!!manager || me.role === 'SUPER_ADMIN' || me.role === 'COMPANY_ADMIN') && !wantsMine;
      const scopeUser = everyone ? null : me.id;
      const again = !!(req.body && req.body.again);
      if (!again) {
        const { data: saved, error } = await db().from('sim_call_reports').select('*').eq('company_id', companyId).eq('report_date', date).eq('scope_user', scopeUser || ZERO).maybeSingle();
        if (error && /sim_call_reports/.test(error.message)) return fail(res, new Error('Call reports are not set up yet. Ask your administrator to run the call reports update (20270110000000_sim_call_reports.sql).'), 503);
        // today's report is made again when it is more than an hour old (calls keep coming in during the day)
        const stale = saved && date === istDate() && Date.now() - new Date(saved.generated_at).getTime() > 3600000;
        // a report from before only leads were counted still holds every call, so it is made again
        const allCalls = saved && !(saved.report && saved.report.leads_only);
        if (saved && !stale && !allCalls) return res.json({ ok: true, everyone, manager: !!manager || me.role !== 'USER', ...saved });
        // an old day with no report saved: nothing more will come in, so it is made once
      }
      const made = await buildDailyReport(companyId, date, scopeUser, 35000, me.id);
      res.json({ ok: true, everyone, manager: !!manager || me.role !== 'USER', ...made });
    } catch (e) {
      console.error('[simcalls] daily report failed', e.status, e.message);
      fail(res, new Error(e.status ? reason(e.status, e.message, '').replace('recording could not be turned into text', 'report could not be written') : e.message), e.status ? 502 : 500);
    }
  });

  // every night: the whole-company report of the day for each company that had calls
  app.get('/api/simcalls/cron/daily-report', async (req, res) => {
    const secret = String(process.env.CRON_SECRET || '');
    if (!secret || String(req.headers.authorization || '') !== `Bearer ${secret}`) return res.status(401).json({ ok: false });
    if (!db()) return res.status(503).json({ ok: false });
    const started = Date.now();
    try {
      const date = istDate();
      const [from, to] = dayRange(date);
      const { data: rows, error } = await db().from('sim_calls').select('company_id').gte('started_at', from).lt('started_at', to).limit(5000);
      if (error) throw error;
      const companies = [...new Set((rows || []).map((r) => r.company_id).filter(Boolean))];
      const done = [];
      for (const companyId of companies) {
        const left = 55000 - (Date.now() - started);
        if (left < 12000) break;
        try { await buildDailyReport(companyId, date, null, Math.max(0, left - 15000), null); done.push(companyId); }
        catch (e) { console.error('[simcalls] nightly report failed', companyId, e.message); }
      }
      res.json({ ok: true, date, companies: companies.length, made: done.length });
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
