/**
 * ADDITIONAL CHANNELS — routes (independent module; mounted at the end of server/crm/routes.cjs).
 * Tables: supabase/migrations/20261220000000_crm_additional_channels.sql (additional_*). The Facebook / Instagram /
 * LinkedIn / Google Ads connections, tokens, webhooks and routes are never read or changed here.
 *
 * Signed in (Leads CRM role):
 *   GET  /api/crm/companies/:companyId/additional/channels                        every channel: status, account,
 *                                                                                capabilities, whether Connect is possible
 *   POST /api/crm/companies/:companyId/additional/channels/:provider/disconnect   forget the tokens (owners, admins, Marketing)
 * Platform adapters (./<platform>/index.cjs, a factory (P, H) => adapter) get the shared connect / sync / publish
 * routes from ./framework.cjs.
 */
'use strict';
const R = require('./registry.cjs');

const READ_ROLES = ['owner', 'admin', 'manager', 'marketing'];
const MANAGE_ROLES = ['owner', 'admin', 'marketing'];
const SAFE = 'id, provider, status, external_account_id, external_account_name, instance_url, token_expires_at, scopes, settings, '
  + 'approved_capabilities, last_sync_at, last_sync_status, last_error, last_error_at, connected_at, updated_at';

module.exports = function mountAdditional(app, h) {
  const { db, P, CrmError, caller, send } = h;
  const base = '/api/crm/companies/:companyId/additional';

  const missingTables = (e) => /additional_|schema cache|PGRST205|42P01|does not exist/i.test(String(e && e.message));
  const setupNeeded = () => new CrmError(503, 'setup_needed', 'Additional channels are not set up in the database yet. Run the SQL file 20261220000000_crm_additional_channels.sql, then refresh.');

  async function log(companyId, provider, event, message, o = {}) {
    try {
      await db().from('additional_integration_logs').insert({
        company_id: companyId, provider, event, message: String(message).slice(0, 2000), level: o.level || 'info',
        payload: o.payload || {}, connection_id: o.connectionId || null, created_by: o.createdBy || null,
      });
    } catch { /* the log never blocks the action */ }
  }

  // platform adapters (./<platform>/index.cjs), loaded once
  const H = require('./http.cjs')(P);
  const adapters = {};
  for (const key of Object.keys(R.PROVIDERS)) {
    let make = null;
    try { make = require(`./${key}/index.cjs`); } catch (e) { if (e && e.code !== 'MODULE_NOT_FOUND') console.warn(`crm additional ${key}:`, e.message); }
    if (typeof make === 'function') adapters[key] = make(P, H);
  }

  /** The organisation's country (regional restrictions). Companies without a country are treated as India-based. */
  async function countryOf(companyId) {
    try {
      const { data, error } = await db().from('companies').select('country').eq('id', companyId).limit(1);
      if (!error && data && data[0] && data[0].country) {
        const c = String(data[0].country).trim();
        if (/^india$/i.test(c)) return 'IN';
        if (/^[a-z]{2}$/i.test(c)) return c.toUpperCase();
      }
    } catch { /* no country column */ }
    return String(P.env('CRM_DEFAULT_COUNTRY') || 'IN').toUpperCase();
  }

  const ctx = { ...h, R, log, countryOf, missingTables, setupNeeded, base };
  const setup = require('./setup.cjs')(app, ctx);   // one-time app keys per platform, in plain steps

  /** The state of one channel as the Integrations page shows it. */
  function channelState(key, conn, country) {
    const p = R.PROVIDERS[key];
    const env = (k) => P.env(k);
    const restricted = R.isRestricted(p, country);
    const keysMissing = p.keys.filter((k) => !P.env(k));
    const capabilities = {};
    for (const cap of R.CAPABILITIES) capabilities[cap] = R.capabilityStatus(key, cap, { country, conn, env });

    let status = conn && conn.status && conn.status !== 'disconnected' ? conn.status : 'not_connected';
    if (restricted) status = 'region_restricted';
    else if (status === 'not_connected' && capabilities.connect === 'approval_required') status = 'approval_required';
    else if (status === 'connected' && Object.values(capabilities).some((c) => c === 'permission_missing')) status = 'partially_supported';

    let canConnect = true;
    let reason = null;
    if (restricted) { canConnect = false; reason = `${p.name} is not available for organisations in ${country === 'IN' ? 'India' : country}.`; }
    else if (!R.implemented(key, 'connect')) { canConnect = false; reason = 'This connection is being built and is not available yet.'; }
    else if (capabilities.connect === 'approval_required') { canConnect = false; reason = `${p.name} must approve API access first (see Set up).`; }
    else if (keysMissing.length) { canConnect = false; reason = 'Finish the one-time setup first (press Set up).'; }

    return {
      provider: key, name: p.name, group: p.group, auth: p.auth, note: p.note, docs: p.docs,
      status, restricted, country,
      account_name: conn ? conn.external_account_name || conn.external_account_id || null : null,
      instance_url: conn ? conn.instance_url || null : null,
      last_sync_at: conn ? conn.last_sync_at : null, last_sync_status: conn ? conn.last_sync_status : null,
      last_error: conn ? conn.last_error : null, connected_at: conn ? conn.connected_at : null,
      capabilities, keys_missing: keysMissing.length, setup: setup.setupState(key),
      connect: {
        enabled: canConnect, reason,
        mode: adapters[key] && adapters[key].credentials ? 'form' : adapters[key] && adapters[key].oauth && adapters[key].oauth.dynamic ? 'instance' : 'oauth',
        fields: ((adapters[key] && (adapters[key].credentials ? adapters[key].credentials.fields : adapters[key].oauth && adapters[key].oauth.fields)) || [])
          .map((f) => ({ key: f.key, label: f.label, help: f.help || null, secret: !!f.secret, optional: !!f.optional })),
      },
    };
  }

  app.get(`${base}/channels`, async (req, res) => {
    try {
      const me = await caller(req, READ_ROLES);
      const { data, error } = await db().from('additional_social_connections').select(SAFE).eq('company_id', me.companyId);
      if (error) { if (missingTables(error)) throw setupNeeded(); throw error; }
      const country = await countryOf(me.companyId);
      const byKey = new Map((data || []).map((c) => [c.provider, c]));
      res.json({ country, channels: Object.keys(R.PROVIDERS).map((k) => channelState(k, byKey.get(k), country)) });
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/channels/:provider/disconnect`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      if (!R.PROVIDERS[key]) throw new CrmError(404, 'not_found', 'Unknown channel.');
      // let the platform stop sending events here (Telegram webhook, Arattai webhooks); never blocks the disconnect
      const a = adapters[key];
      if (a && a.onDisconnect) {
        try {
          const { data: rows } = await db().from('additional_social_connections').select('id, access_token, settings, external_account_id').eq('company_id', me.companyId).eq('provider', key).limit(1);
          const c = rows && rows[0];
          if (c && c.access_token) await a.onDisconnect({ token: h.decryptToken(c.access_token), conn: c });
        } catch (e) { await log(me.companyId, key, 'disconnect_cleanup', `The platform could not be told to stop sending events: ${e.message}`, { level: 'warn', createdBy: me.userId }); }
      }
      const { data, error } = await db().from('additional_social_connections')
        .update({ status: 'disconnected', access_token: null, refresh_token: null, secret: null, token_expires_at: null, last_error: null })
        .eq('company_id', me.companyId).eq('provider', key).select('id');
      if (error) { if (missingTables(error)) throw setupNeeded(); throw error; }
      if (data && data[0]) await log(me.companyId, key, 'disconnected', `${R.PROVIDERS[key].name} disconnected; its stored sign-in was removed.`, { connectionId: data[0].id, createdBy: me.userId });
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  const fw = require('./framework.cjs')(app, ctx, adapters);
  require('./inbox.cjs')(app, ctx, adapters);   // phase E: Channel Inbox + Channel Analytics
  return { publishChannel: fw.publishChannel, sendTemplate: fw.sendTemplate };
};
