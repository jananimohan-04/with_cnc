/**
 * Leads CRM → sign-in hand-off (independent module, additive; the existing OAuth callbacks are not changed).
 *
 * Why: a provider callback (Facebook / Instagram / LinkedIn / Google Ads, and the Additional Channels sign-ins) carries
 * no BI session, so before this module the `state` value alone decided which company received the account. Someone
 * could start a sign-in in their own company and send the provider link to a victim: the victim's account (Page,
 * ad account, leads) would then be connected to the attacker's company.
 *
 * Now the callback only goes ahead when the browser that comes back proves it belongs to the person who started the
 * sign-in:
 *   1. The provider sends the browser to the callback. Without a ticket, this module does not touch the code: it
 *      sends the browser on to the BI page it came from (/crm/integrations?oauth_confirm=…).
 *   2. That page, signed in, posts the state to POST /api/crm/companies/:companyId/oauth/confirm. The server checks
 *      that the signed-in person started this sign-in in this company and returns the callback address again with a
 *      short-lived ticket bound to the state.
 *   3. The browser opens it; the ticket is valid, so the callback runs exactly as before (single-use state, etc.).
 * A victim who opens an attacker's link fails step 2 (different person, or not signed in to BI), so nothing is
 * connected and the code is never exchanged.
 */
const crypto = require('crypto');

const CALLBACK_PATHS = [
  /^\/api\/crm\/oauth\/[a-z0-9_]+\/callback\/?$/,
  /^\/api\/crm\/additional\/oauth\/[a-z0-9_]+\/(callback|ads-callback)\/?$/,
];
const TICKET_MS = 5 * 60 * 1000;
const isCallback = (path) => CALLBACK_PATHS.some((r) => r.test(path));

module.exports = function oauthHandoff(app, { db, P, CrmError, caller, send }) {
  const secret = () => {
    const base = P.env('TOKEN_ENCRYPTION_KEY');
    return base ? crypto.createHash('sha256').update(`argus-crm-oauth-handoff:${base}`).digest() : null;
  };
  const sign = (state, exp) => crypto.createHmac('sha256', secret()).update(`${state}.${exp}`).digest('base64url');

  function makeTicket(state) {
    if (!secret()) throw new CrmError(503, 'integration_not_configured', 'The server has no key to protect sign-ins.');
    const exp = Date.now() + TICKET_MS;
    return `${exp}.${sign(state, exp)}`;
  }
  function ticketOk(state, ticket) {
    const [expRaw, mac] = String(ticket || '').split('.');
    const exp = Number(expRaw);
    if (!secret() || !mac || !Number.isFinite(exp) || exp < Date.now()) return false;
    const want = Buffer.from(sign(state, exp));
    const got = Buffer.from(mac);
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  }

  /** The state row in either sign-in table (read only: the callback itself still burns it). */
  async function findState(state) {
    for (const table of ['crm_oauth_states', 'additional_oauth_states']) {
      const { data, error } = await db().from(table)
        .select('id, company_id, created_by, redirect_uri, expires_at, used_at, metadata').eq('state', state).limit(1);
      if (error) continue; // e.g. the Additional Channels SQL has not been run
      if (data && data[0]) return data[0];
    }
    return null;
  }

  const stateOf = (q) => String(q.state || q.oauth_token || '');

  // ------------------------------------------------------------------ guard in front of every sign-in callback
  app.use(async (req, res, next) => {
    if (req.method !== 'GET' || !isCallback(req.path)) return next();
    const q = req.query || {};
    const state = stateOf(q);
    const hasCode = !!(q.code || q.oauth_verifier);
    // cancelled at the provider, or nothing to exchange: the callback only reports the error and burns the state
    if (!state || state.length > 256 || !hasCode || q.error || q.denied || !db()) return next();
    if (q.bi_ticket && ticketOk(state, q.bi_ticket)) return next();
    let row = null;
    try { row = await findState(state); } catch { row = null; }
    // unknown, used or expired: let the callback give its usual message (it never exchanges such a code)
    if (!row || row.used_at || (row.expires_at && new Date(row.expires_at).getTime() < Date.now())) return next();
    const origin = String((row.metadata || {}).return_to || P.FRONTEND_URL()).replace(/\/+$/, '');
    const raw = String(req.originalUrl || '').split('?')[1] || '';
    const params = new URLSearchParams({ oauth_confirm: state, oauth_q: Buffer.from(raw).toString('base64url') });
    res.set('Referrer-Policy', 'no-referrer');
    return res.redirect(302, `${origin}/crm/integrations?${params}`);
  });

  // ------------------------------------------------------------------ the signed-in page confirms it started the sign-in
  app.post('/api/crm/companies/:companyId/oauth/confirm', async (req, res) => {
    try {
      const me = await caller(req, null);
      const body = req.body || {};
      const state = String(body.state || '');
      if (!state || state.length > 256) throw new CrmError(400, 'invalid_oauth_state', 'The sign-in link is missing or malformed. Please start again.');
      const row = await findState(state);
      if (!row) throw new CrmError(400, 'invalid_oauth_state', 'That sign-in link is not valid. Please start again.');
      if (row.used_at) throw new CrmError(400, 'oauth_state_reused', 'That sign-in link has already been used. Please start again.');
      if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) throw new CrmError(400, 'oauth_state_expired', 'That sign-in link has expired. Please start again.');
      if (!row.created_by || String(row.created_by) !== String(me.userId)) {
        throw new CrmError(403, 'oauth_not_yours', 'This sign-in was started by someone else, so nothing was connected. If you did not start it, you can ignore it.');
      }
      if (String(row.company_id) !== String(me.companyId)) {
        throw new CrmError(409, 'oauth_other_company', 'This sign-in was started in another company. Switch to that company and start the connection again.');
      }
      if (!row.redirect_uri) throw new CrmError(400, 'invalid_oauth_state', 'That sign-in link is not valid. Please start again.');

      // the provider's answer, as it arrived, with the ticket added; it must be for this same state
      const answer = new URLSearchParams(Buffer.from(String(body.q || ''), 'base64url').toString('utf8'));
      if (stateOf(Object.fromEntries(answer)) !== state) throw new CrmError(400, 'invalid_oauth_state', 'The sign-in answer does not match. Please start again.');
      answer.delete('bi_ticket');
      answer.set('bi_ticket', makeTicket(state));
      const target = String(row.redirect_uri);
      res.json({ continue_url: `${target}${target.includes('?') ? '&' : '?'}${answer}` });
    } catch (e) { send(res, e); }
  });

  return { _test: { makeTicket, ticketOk, isCallback } };
};
