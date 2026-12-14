/* The company's AI setup (Link AI APIs): which linked AI hears the voice and which one answers, for EVERY user of a company.
 *
 *   GET  /api/adviser/ai-settings   -> { ok, editable, company, setup }   setup: null (nothing shared yet) or the list without keys
 *   POST /api/adviser/ai-settings   { action: 'add' | 'remove' | 'choose' | 'import' | 'clear', ... }   company admins only
 *
 * The keys are stored encrypted in public.company_ai_settings (no access for signed-in users; only this server reads it) and
 * never go back to a browser. Calls with them go through /api/adviser/proxy and /api/adviser/hear (`shared` = the entry's id).
 * One exception: Argus AI (our own service) runs on a computer in the office, which our server cannot reach, so its key is
 * given to the company's users. The company is always taken from the sign-in, never from the browser.
 */
'use strict';
const crypto = require('crypto');

const KEY = crypto.createHash('sha256').update('company-ai:' + (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || 'local')).digest();
const enc = (text) => { const iv = crypto.randomBytes(12); const k = crypto.createCipheriv('aes-256-gcm', KEY, iv); const d = Buffer.concat([k.update(String(text), 'utf8'), k.final()]); return [iv, k.getAuthTag(), d].map((b) => b.toString('base64')).join('.'); };
const dec = (blob) => { const [iv, tag, d] = String(blob).split('.').map((x) => Buffer.from(x, 'base64')); const k = crypto.createDecipheriv('aes-256-gcm', KEY, iv); k.setAuthTag(tag); return Buffer.concat([k.update(d), k.final()]).toString('utf8'); };

const KINDS = ['openai', 'gemini', 'anthropic', 'groq', 'deepseek', 'mistral', 'xai', 'openrouter', 'argus', 'custom'];
const HEARS = ['groq', 'openai', 'gemini', 'argus'];
const MISSING = 'Run the database update 20261226000000_company_ai_settings.sql first.';
const missing = (e) => /company_ai_settings/.test(String((e && e.message) || e || ''));
const mask = (k) => { const s = String(k || ''); return s.length <= 8 ? '••••••••' : `${s.slice(0, 5)}••••${s.slice(-4)}`; };
const clean = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

/** The signed-in person's company (for a super admin: the company they are looking at) and whether they may change it. */
async function companyOf(SB, req) {
  if (!SB || !SB.enabled) return { error: 503, message: 'The server is not connected to the database.' };
  const h = String(req.headers.authorization || '');
  const user = h.startsWith('Bearer ') ? await SB.authUserFromToken(h.slice(7).trim()) : null;
  if (!user || !user.email) return { error: 401, message: 'Please sign in again.' };
  const { data: rows } = await SB.admin.from('company_users').select('id, company_id, active_company_id, role, status, full_name')
    .eq('email', String(user.email).toLowerCase()).limit(5);
  const me = (rows || []).find((r) => r.status === 'Active');
  if (!me) return { error: 403, message: 'Your account is not active.' };
  const role = String(me.role || '').toUpperCase();
  const companyId = role === 'SUPER_ADMIN' ? (me.active_company_id || me.company_id) : me.company_id;
  if (!companyId) return { error: 403, message: 'Choose a company first.' };
  return { user, me, companyId, admin: role === 'SUPER_ADMIN' || role === 'COMPANY_ADMIN' };
}

async function load(SB, companyId) {
  const { data, error } = await SB.admin.from('company_ai_settings').select('*').eq('company_id', companyId).maybeSingle();
  if (error) throw error;
  return data;
}

/** What a browser may see: no keys, except for Argus AI (see above). */
function shown(row) {
  if (!row) return null;
  const providers = (Array.isArray(row.providers) ? row.providers : []).map((p) => {
    let key = '';
    try { key = p.key_enc ? dec(p.key_enc) : ''; } catch { /* the server key changed: it has to be linked again */ }
    return {
      id: p.id, provider: p.provider, label: p.label, model: p.model, ...(p.baseUrl ? { baseUrl: p.baseUrl } : {}), createdAt: p.createdAt,
      masked: key ? mask(key) : '(link it again)', ...(p.provider === 'argus' ? { apiKey: key } : {}),
    };
  });
  return { providers, defaultId: row.default_id || 'server', micId: row.mic_id || 'browser', updatedAt: row.updated_at, updatedBy: row.updated_by_name || '' };
}

function entry(p) {
  const provider = KINDS.includes(p && p.provider) ? p.provider : null;
  const apiKey = clean(p && p.apiKey, 400);
  const baseUrl = clean(p && p.baseUrl, 300);
  if (!provider) throw new Error('Unknown AI provider.');
  if (!apiKey && provider !== 'custom') throw new Error('The key is missing.');
  if ((provider === 'custom' || provider === 'argus') && baseUrl && !/^https?:\/\//i.test(baseUrl)) throw new Error('The address must start with http:// or https://.');
  return {
    id: crypto.randomUUID(), provider, label: clean(p.label, 80) || provider, model: clean(p.model, 120),
    ...(baseUrl ? { baseUrl } : {}), key_enc: apiKey ? enc(apiKey) : '', createdAt: new Date().toISOString(),
  };
}

/** The decrypted entry for a call through the server (only for the caller's own company). */
async function sharedEntry(SB, req, id) {
  const who = await companyOf(SB, req);
  if (who.error) return who;
  const row = await load(SB, who.companyId).catch(() => null);
  const p = row && (row.providers || []).find((x) => x.id === id);
  if (!p) return { error: 404, message: 'This AI is no longer linked for your company. Open Link AI APIs.' };
  let apiKey = '';
  try { apiKey = p.key_enc ? dec(p.key_enc) : ''; } catch { return { error: 409, message: 'The key of this AI has to be linked again (Link AI APIs).' }; }
  return { ...who, entry: { provider: p.provider, model: p.model, baseUrl: p.baseUrl || '', apiKey } };
}

function mount(app, SB) {
  app.get('/api/adviser/ai-settings', async (req, res) => {
    try {
      const who = await companyOf(SB, req);
      if (who.error) return res.status(who.error).json({ ok: false, error: who.message });
      let row = null;
      try { row = await load(SB, who.companyId); } catch (e) { if (missing(e)) return res.json({ ok: true, editable: false, setup: null, needsUpdate: MISSING }); throw e; }
      res.json({ ok: true, editable: who.admin, companyId: who.companyId, setup: shown(row) });
    } catch (e) { res.status(500).json({ ok: false, error: String((e && e.message) || e) }); }
  });

  app.post('/api/adviser/ai-settings', async (req, res) => {
    try {
      const who = await companyOf(SB, req);
      if (who.error) return res.status(who.error).json({ ok: false, error: who.message });
      if (!who.admin) return res.status(403).json({ ok: false, error: 'Only a company admin can change the AI for the company.' });
      const b = req.body || {};
      let row;
      try { row = await load(SB, who.companyId); } catch (e) { if (missing(e)) return res.status(409).json({ ok: false, error: MISSING }); throw e; }
      let providers = row && Array.isArray(row.providers) ? row.providers : [];
      let defaultId = (row && row.default_id) || 'server';
      let micId = (row && row.mic_id) || 'browser';
      try {
        if (b.action === 'add') {
          const e = entry(b);
          providers = [e, ...providers].slice(0, 20);
          if (b.useForAnswers) defaultId = e.id;
          if (b.useForMic && HEARS.includes(e.provider)) micId = e.id;
        } else if (b.action === 'import') {
          // the admin's own links from this browser become the company's
          const list = (Array.isArray(b.providers) ? b.providers : []).slice(0, 20);
          const made = list.map((p) => ({ old: String(p.id || ''), e: entry(p) }));
          providers = made.map((m) => m.e);
          const pick = (old, fallback) => (made.find((m) => m.old === old) || {}).e;
          defaultId = (pick(b.defaultId) || {}).id || 'server';
          const mic = pick(b.micId);
          micId = mic && HEARS.includes(mic.provider) ? mic.id : 'browser';
        } else if (b.action === 'remove') {
          providers = providers.filter((p) => p.id !== b.id);
        } else if (b.action === 'choose') {
          if (typeof b.defaultId === 'string') defaultId = b.defaultId;
          if (typeof b.micId === 'string') micId = b.micId;
        } else if (b.action === 'clear') {
          await SB.admin.from('company_ai_settings').delete().eq('company_id', who.companyId);
          return res.json({ ok: true, editable: true, companyId: who.companyId, setup: null });
        } else return res.status(400).json({ ok: false, error: 'Unknown change.' });
      } catch (e) { return res.status(400).json({ ok: false, error: String(e.message || e) }); }
      if (defaultId !== 'server' && !providers.some((p) => p.id === defaultId)) defaultId = 'server';
      if (micId !== 'browser' && !providers.some((p) => p.id === micId && HEARS.includes(p.provider))) micId = 'browser';
      const next = { company_id: who.companyId, providers, default_id: defaultId, mic_id: micId, updated_at: new Date().toISOString(),
        updated_by: who.me.id, updated_by_name: clean(who.me.full_name || who.user.email, 120) };
      const { error } = await SB.admin.from('company_ai_settings').upsert(next, { onConflict: 'company_id' });
      if (error) return res.status(500).json({ ok: false, error: missing(error) ? MISSING : error.message });
      res.json({ ok: true, editable: true, companyId: who.companyId, setup: shown(next) });
    } catch (e) { res.status(500).json({ ok: false, error: String((e && e.message) || e) }); }
  });
}

module.exports = { mount, sharedEntry, _test: { enc, dec, shown, entry } };
