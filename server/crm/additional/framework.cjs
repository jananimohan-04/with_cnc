/**
 * ADDITIONAL CHANNELS — shared routes for the platform adapters (./<platform>/index.cjs exporting an adapter object).
 * Only additional_* tables are used, plus crm_leads through the existing lead service (P.leadRow + storeLead, the same
 * duplicate rule as every other source). The Facebook / Instagram / LinkedIn / Google Ads code is not touched.
 *
 * Signed in (Leads CRM role):
 *   POST /api/crm/companies/:companyId/additional/channels/:provider/connect         { authorize_url } (owners, admins, Marketing)
 *   POST .../additional/channels/:provider/sync                                      read posts, replies, reviews, numbers
 *   GET  .../additional/channels/:provider/detail                                    what the CRM holds for the channel
 *   POST .../additional/channels/:provider/publish                                   { text, link?, image_url?, title?, account_id?, confirm: true }
 *   POST .../additional/channels/:provider/accounts/:accountId/select                which location / board to use
 *   POST .../additional/channels/:provider/reviews/:reviewId/reply                   { comment, confirm: true }
 *   POST .../additional/messages/:messageId/lead                                     make a CRM lead from a mention / reply
 * Browser redirect (no sign-in header; the single-use state ties it to a company):
 *   GET  /api/crm/additional/oauth/:provider/callback
 *
 * Adapter shape (every function optional except oauth for OAuth platforms):
 *   oauth: { pkce, clientKey, scopes(env) -> [], authorizeUrl({ clientId, redirect, state, challenge, scopes }),
 *            exchange({ code, redirect, verifier }) -> token, refresh(refreshToken) -> token, profile(accessToken) -> profile }
 *     token   = { access_token, refresh_token?, expires_in?, scopes? }
 *     profile = { id, name, accounts?: [{ kind, external_id, name, metadata? }] }
 *   sync({ token, conn, accounts, since }) -> { posts?, messages?, reviews?, metrics?, accounts?, summary }
 *   publish({ token, conn, account, input }) -> { external_id, url? }
 *   replyReview({ token, conn, review, comment })
 *   publishFields: which inputs the publish form shows (text, link, image_url, title, account kind)
 */
'use strict';
const crypto = require('crypto');

const READ_ROLES = ['owner', 'admin', 'manager', 'marketing'];
const MANAGE_ROLES = ['owner', 'admin', 'marketing'];
const nowIso = () => new Date().toISOString();
const cut = (v, n) => (v === null || v === undefined ? null : String(v).slice(0, n));

module.exports = function mountFramework(app, ctx, adapters) {
  const { db, P, CrmError, caller, send, R, log, countryOf, missingTables, setupNeeded, base, encryptToken, decryptToken, storeLead, attribution } = ctx;
  /** Where a lead came from (stored in the lead's attribution columns when the SocialHub SQL has been run). */
  const leadSource = (conn, at, extra) => (attribution ? attribution({
    platform_account_id: conn && conn.external_account_id, platform_account_name: conn && conn.external_account_name,
    lead_received_at: at, ...(extra || {}),
  }) : {});

  const redirectUri = (key) => P.env(`${key.toUpperCase()}_REDIRECT_URI`) || `${P.PUBLIC_URL()}/api/crm/additional/oauth/${key}/callback`;
  const dbErr = (error) => { if (missingTables(error)) throw setupNeeded(); throw error; };
  const must = ({ data, error }) => { if (error) dbErr(error); return data; };

  function adapterOr404(key) {
    if (!R.PROVIDERS[key]) throw new CrmError(404, 'not_found', 'Unknown channel.');
    const a = adapters[key];
    if (!a) throw new CrmError(501, 'not_implemented', `${R.PROVIDERS[key].name} is not built yet.`);
    return a;
  }

  /** Throws unless this company may use this capability of this platform right now. */
  async function allowed(companyId, key, cap, conn) {
    const p = R.PROVIDERS[key];
    const country = await countryOf(companyId);
    const s = R.capabilityStatus(key, cap, { country, conn, env: (k) => P.env(k) });
    const why = {
      region_restricted: `${p.name} is not available for organisations in ${country === 'IN' ? 'India' : country}.`,
      not_supported: `${p.name}'s API does not offer this.`,
      not_implemented: 'This is not built yet for this channel.',
      approval_required: `${p.name} must approve API access for this first.`,
      permission_missing: `The connected ${p.name} account did not grant the permission this needs. Reconnect and allow it.`,
    }[s];
    if (why) throw new CrmError(s === 'permission_missing' || s === 'approval_required' ? 403 : 422, s, why);
    return s;
  }

  async function connectionOf(companyId, key, { required = true } = {}) {
    const rows = must(await db().from('additional_social_connections').select('*').eq('company_id', companyId).eq('provider', key).limit(1));
    const conn = rows && rows[0];
    if (required && (!conn || conn.status === 'disconnected' || conn.status === 'not_connected' || !conn.access_token)) {
      throw new CrmError(409, 'not_connected', `${R.PROVIDERS[key].name} is not connected.`);
    }
    return conn || null;
  }

  async function markConn(conn, patch) {
    await db().from('additional_social_connections').update(patch).eq('id', conn.id);
    Object.assign(conn, patch);
  }

  /** A working access token: refreshed when it has run out (and the platform gave a refresh token). */
  async function tokenFor(conn, adapter) {
    const access = decryptToken(conn.access_token);
    const early = ((adapter.oauth && adapter.oauth.refreshEarlySeconds) || 120) * 1000;
    const expired = conn.token_expires_at && new Date(conn.token_expires_at).getTime() < Date.now() + early;
    if (!expired) return access;
    const refresh = conn.refresh_token ? decryptToken(conn.refresh_token) : (adapter.oauth && adapter.oauth.refreshWithAccess ? access : null);
    const renew = (adapter.oauth && adapter.oauth.refresh) || adapter.refresh;
    if (!refresh || !renew) {
      await markConn(conn, { status: 'auth_expired', last_error: 'The sign-in has expired. Reconnect the channel.', last_error_at: nowIso() });
      throw new CrmError(409, 'auth_expired', `${R.PROVIDERS[conn.provider].name}: the sign-in has expired. Reconnect the channel.`);
    }
    try {
      const t = await renew(refresh, conn);
      const patch = {
        access_token: encryptToken(t.access_token),
        token_expires_at: t.expires_in ? new Date(Date.now() + Number(t.expires_in) * 1000).toISOString() : null,
      };
      if (t.refresh_token) patch.refresh_token = encryptToken(t.refresh_token);
      await markConn(conn, patch);
      return t.access_token;
    } catch (e) {
      // renewed early and it failed: the old token still works for now
      if (new Date(conn.token_expires_at).getTime() > Date.now() + 60000) return access;
      await markConn(conn, { status: 'auth_expired', last_error: `Refreshing the sign-in failed: ${e.message}`.slice(0, 4000), last_error_at: nowIso() });
      throw new CrmError(409, 'auth_expired', `${R.PROVIDERS[conn.provider].name}: the sign-in could not be renewed. Reconnect the channel.`);
    }
  }

  /** A platform's separate ads sign-in (X Ads, OAuth 1.0a), kept encrypted in the connection's secret column. */
  function adsAuthOf(conn, adapter) {
    if (!adapter.ads || !adapter.ads.signIn || !conn || !conn.secret) return null;
    try { const v = JSON.parse(decryptToken(conn.secret)); return v && v.kind === 'ads_sign_in' ? v : null; } catch { return null; }
  }

  /** The platform refused the token itself: the person must sign in again. */
  async function failed(conn, e, what) {
    const upstream = e && e.details && e.details.status;
    const expired = upstream === 401;
    await markConn(conn, {
      status: expired ? 'auth_expired' : conn.status,
      last_error: `${what}: ${e.message}`.slice(0, 4000), last_error_at: nowIso(),
    });
    if (expired) return new CrmError(409, 'auth_expired', `${R.PROVIDERS[conn.provider].name} refused the stored sign-in. Reconnect the channel.`);
    return e;
  }

  async function accountsOf(companyId, key) {
    return must(await db().from('additional_connected_accounts').select('id, kind, external_id, name, is_selected, metadata')
      .eq('company_id', companyId).eq('provider', key).order('name')) || [];
  }

  async function saveAccounts(companyId, key, connId, list) {
    if (!list || !list.length) return;
    const existing = await accountsOf(companyId, key);
    const hasSelected = new Set(existing.filter((a) => a.is_selected).map((a) => a.kind));
    const firstOfKind = new Set();
    const rows = list.map((a) => {
      const select = !hasSelected.has(a.kind) && !firstOfKind.has(a.kind);
      firstOfKind.add(a.kind);
      const prev = existing.find((x) => x.kind === a.kind && x.external_id === String(a.external_id));
      return {
        company_id: companyId, connection_id: connId, provider: key, kind: a.kind, external_id: String(a.external_id),
        name: cut(a.name, 300), metadata: a.metadata || {}, is_selected: prev ? prev.is_selected : select,
      };
    });
    must(await db().from('additional_connected_accounts').upsert(rows, { onConflict: 'company_id,provider,kind,external_id' }));
  }

  // ------------------------------------------------------------------ connect (OAuth start)
  function returnOrigin(asked) {
    const o = String(asked || '').replace(/\/+$/, '');
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(o)) return o;
    if (o && (o === P.FRONTEND_URL() || o === P.PUBLIC_URL())) return o;
    return P.FRONTEND_URL();
  }

  app.post(`${base}/channels/:provider/connect`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.oauth) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} does not connect with a sign-in page.`);
      await allowed(me.companyId, key, 'connect', null);
      const missing = R.PROVIDERS[key].keys.filter((k) => !P.env(k));
      if (missing.length) throw new CrmError(503, 'integration_not_configured', `A BI Super Admin must add the ${R.PROVIDERS[key].name} app keys first (${missing.join(', ')}).`, { missing });
      encryptToken('probe');   // fail before the sign-in page when tokens could not be stored safely

      const redirect = redirectUri(key);
      const state = crypto.randomBytes(32).toString('base64url');
      const pkce = a.oauth.pkce ? P.pkcePair() : null;
      const metadata = { return_to: returnOrigin(req.body && req.body.return_origin) };
      let clientId = a.oauth.clientKey ? P.env(a.oauth.clientKey) : null;
      if (a.oauth.dynamic) {
        // the person's own server (Mastodon): register this app there first
        const instance = a.oauth.instance(String((req.body && req.body.instance_url) || ''));
        let reg;
        try { reg = await a.oauth.register({ instance, redirect }); } catch (e) { throw new CrmError(422, 'instance_failed', `${instance} did not accept the app registration: ${e.message}`); }
        clientId = reg.client_id;
        Object.assign(metadata, { instance, client_id: reg.client_id, client_secret: encryptToken(reg.client_secret) });
      }
      must(await db().from('additional_oauth_states').insert({
        company_id: me.companyId, provider: key, state, code_verifier: pkce ? pkce.verifier : null, redirect_uri: redirect,
        created_by: me.userId, expires_at: new Date(Date.now() + 10 * 60000).toISOString(), metadata,
      }));
      const scopes = a.oauth.scopes((k) => P.env(k));
      res.json({
        provider: key, redirect_uri: redirect,
        authorize_url: a.oauth.authorizeUrl({ clientId, redirect, state, challenge: pkce ? pkce.challenge : null, scopes, instance: metadata.instance }),
      });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ OAuth callback
  const back = (origin, q) => `${origin || P.FRONTEND_URL()}/crm/integrations?${new URLSearchParams(q)}`;

  app.get('/api/crm/additional/oauth/:provider/callback', async (req, res) => {
    const key = String(req.params.provider || '');
    const a = adapters[key];
    if (!R.PROVIDERS[key] || !a || !a.oauth) return res.status(404).json({ code: 'not_found', message: 'Unknown channel.' });
    const q = req.query || {};
    const fail = (origin, message) => res.redirect(302, back(origin, { channel: key, channel_status: 'error', channel_message: String(message).slice(0, 300) }));
    if (!db()) return fail(null, 'The server is not connected to the database.');

    let row;
    try {
      const state = String(q.state || '');
      if (!state || state.length > 256) return fail(null, 'The sign-in link is missing or malformed. Please start again.');
      const { data, error } = await db().from('additional_oauth_states').select('*').eq('state', state).eq('provider', key).limit(1);
      if (error) return fail(null, missingTables(error) ? 'Run the SQL file 20261220000000_crm_additional_channels.sql first.' : 'The sign-in could not be checked.');
      row = data && data[0];
      if (!row) return fail(null, 'That sign-in link is not valid. Please start again.');
      const origin = row.metadata && row.metadata.return_to;
      if (row.used_at) return fail(origin, 'That sign-in link has already been used. Please start again.');
      if (new Date(row.expires_at).getTime() < Date.now()) return fail(origin, 'That sign-in link has expired. Please start again.');
      const burnt = await db().from('additional_oauth_states').update({ used_at: nowIso() }).eq('id', row.id).is('used_at', null).select('id');
      if (!burnt.data || !burnt.data.length) return fail(origin, 'That sign-in link has already been used. Please start again.');
      if (q.error) return fail(origin, q.error_description || 'The sign-in was cancelled.');
      if (!q.code) return fail(origin, 'The platform did not send a sign-in code.');

      const md = row.metadata || {};
      const meta = { ...md, client_secret: md.client_secret ? decryptToken(md.client_secret) : null };
      const t = await a.oauth.exchange({ code: String(q.code), redirect: row.redirect_uri, verifier: row.code_verifier, query: q, meta });
      const profile = await a.oauth.profile(t.access_token, meta);
      const scopes = t.scopes && t.scopes.length ? t.scopes : a.oauth.scopes((k) => P.env(k));
      const up = must(await db().from('additional_social_connections').upsert({
        company_id: row.company_id, provider: key, status: 'connected',
        external_account_id: cut(profile.id, 300), external_account_name: cut(profile.name, 300),
        access_token: encryptToken(t.access_token), refresh_token: t.refresh_token ? encryptToken(t.refresh_token) : null,
        token_expires_at: t.expires_in ? new Date(Date.now() + Number(t.expires_in) * 1000).toISOString() : null,
        scopes, connected_by: row.created_by, connected_at: nowIso(), last_error: null, last_error_at: null,
        instance_url: md.instance || null,
        ...(a.oauth.dynamic ? { secret: encryptToken(JSON.stringify({ client_id: meta.client_id, client_secret: meta.client_secret })) } : {}),
      }, { onConflict: 'company_id,provider' }).select('id'));
      const connId = up && up[0] && up[0].id;
      await saveAccounts(row.company_id, key, connId, profile.accounts);
      await afterConnect(a, key, row.company_id, connId, t.access_token, profile, row.created_by);
      await log(row.company_id, key, 'connected', `${R.PROVIDERS[key].name} connected as ${profile.name || profile.id}.`, { connectionId: connId, createdBy: row.created_by });
      return res.redirect(302, back(origin, { channel: key, channel_status: 'connected', channel_account: String(profile.name || '') }));
    } catch (e) {
      console.warn(`crm additional ${key} callback:`, e && e.message);
      if (row) await log(row.company_id, key, 'connect_failed', `Sign-in failed: ${e && e.message}`, { level: 'error', createdBy: row.created_by });
      return fail(row && row.metadata && row.metadata.return_to, e instanceof CrmError ? e.message : 'The sign-in could not be completed.');
    }
  });

  // ------------------------------------------------------------------ sync
  async function saveSync(companyId, key, out) {
    const counts = { posts: 0, messages: 0, reviews: 0, metrics: 0 };
    const accounts = await accountsOf(companyId, key);
    const accId = (ext) => { const x = accounts.find((acc) => acc.external_id === String(ext)); return x ? x.id : null; };
    if (out.posts && out.posts.length) {
      const rows = out.posts.map((p) => ({
        company_id: companyId, provider: key, external_id: String(p.external_id), kind: p.kind || 'post', body: cut(p.body || '', 10000),
        media: p.media || [], link: cut(p.link, 2000), url: cut(p.url, 2000), status: 'published', published_at: p.published_at || null,
        account_id: p.account ? accId(p.account) : null,
      }));
      must(await db().from('additional_social_posts').upsert(rows, { onConflict: 'company_id,provider,external_id' }));
      counts.posts = rows.length;
    }
    if (out.messages && out.messages.length) {
      // insert new ones only: read flags, assignments and lead links made in the CRM are kept
      const ids = out.messages.map((m) => String(m.external_id));
      const have = new Set((must(await db().from('additional_social_messages').select('external_id').eq('company_id', companyId).eq('provider', key).in('external_id', ids)) || []).map((m) => m.external_id));
      const rows = out.messages.filter((m) => !have.has(String(m.external_id))).map((m) => ({
        company_id: companyId, provider: key, conversation_id: String(m.conversation_id || m.external_id), external_id: String(m.external_id),
        channel_kind: m.kind || 'mention', direction: m.direction || 'in', author_name: cut(m.author_name, 300), author_handle: cut(m.author_handle, 300),
        body: cut(m.body || '', 10000), sent_at: m.sent_at || nowIso(), account_id: m.account ? accId(m.account) : null,
      }));
      if (rows.length) must(await db().from('additional_social_messages').insert(rows));
      counts.messages = rows.length;
    }
    if (out.reviews && out.reviews.length) {
      const rows = out.reviews.map((r) => ({
        company_id: companyId, provider: key, external_id: String(r.external_id), reviewer_name: cut(r.reviewer_name, 300), rating: r.rating || null,
        comment: cut(r.comment, 10000), reply: cut(r.reply, 10000), replied_at: r.replied_at || null, review_time: r.review_time || null,
        account_id: r.account ? accId(r.account) : null,
      }));
      must(await db().from('additional_social_reviews').upsert(rows, { onConflict: 'company_id,provider,external_id' }));
      counts.reviews = rows.length;
    }
    if (out.metrics && out.metrics.length) {
      const rows = out.metrics.map((m) => ({
        company_id: companyId, provider: key, object_type: m.object_type, object_id: String(m.object_id), metric_date: m.date, metrics: m.metrics,
        account_id: m.account ? accId(m.account) : null,
      }));
      must(await db().from('additional_social_metrics').upsert(rows, { onConflict: 'company_id,provider,object_type,object_id,metric_date' }));
      counts.metrics = rows.length;
    }
    return counts;
  }

  app.post(`${base}/channels/:provider/sync`, async (req, res) => {
    let conn;
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.sync) throw new CrmError(501, 'not_implemented', 'Syncing is not built for this channel yet.');
      conn = await connectionOf(me.companyId, key);
      await allowed(me.companyId, key, 'connect', conn);
      const token = await tokenFor(conn, a);
      const caps = {};
      const country = await countryOf(me.companyId);
      for (const c of R.CAPABILITIES) caps[c] = R.capabilityStatus(key, c, { country, conn, env: (k) => P.env(k) });
      let out;
      try {
        out = await a.sync({ token, conn, accounts: await accountsOf(me.companyId, key), caps, since: conn.last_sync_at, adsAuth: adsAuthOf(conn, a) });
      } catch (e) { throw await failed(conn, e, 'Sync failed'); }
      if (out.accounts) await saveAccounts(me.companyId, key, conn.id, out.accounts);
      const counts = await saveSync(me.companyId, key, out);
      const partial = out.warnings && out.warnings.length;
      await markConn(conn, {
        status: 'connected', last_sync_at: nowIso(), last_sync_status: partial ? 'partial' : 'success',
        last_error: partial ? out.warnings.join(' ').slice(0, 4000) : null, last_error_at: partial ? nowIso() : null,
      });
      await log(me.companyId, key, 'synced', `Synced: ${counts.posts} posts, ${counts.messages} new replies/mentions, ${counts.reviews} reviews, ${counts.metrics} daily figures.`, { connectionId: conn.id, createdBy: me.userId, level: partial ? 'warn' : 'info', payload: { warnings: out.warnings || [] } });
      res.json({ ok: true, counts, warnings: out.warnings || [] });
    } catch (e) {
      if (conn && !(e && (e.code === 'auth_expired'))) {
        try { await markConn(conn, { status: 'sync_failed', last_sync_at: nowIso(), last_sync_status: 'failed', last_error: String(e.message).slice(0, 4000), last_error_at: nowIso() }); } catch { /* keep the first error */ }
      }
      send(res, e);
    }
  });

  // ------------------------------------------------------------------ detail (what the CRM holds)
  app.get(`${base}/channels/:provider/detail`, async (req, res) => {
    try {
      const me = await caller(req, READ_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      const c = me.companyId;
      const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
      const [accounts, posts, messages, reviews, metrics] = await Promise.all([
        accountsOf(c, key),
        db().from('additional_social_posts').select('id, external_id, kind, body, link, url, status, published_at, error, created_at').eq('company_id', c).eq('provider', key).order('created_at', { ascending: false }).limit(20).then(must),
        db().from('additional_social_messages').select('id, external_id, conversation_id, channel_kind, direction, status, author_name, author_handle, contact_phone, body, sent_at, lead_id, is_read').eq('company_id', c).eq('provider', key).order('sent_at', { ascending: false }).limit(50).then(must),
        db().from('additional_social_reviews').select('id, external_id, reviewer_name, rating, comment, reply, replied_at, review_time').eq('company_id', c).eq('provider', key).order('review_time', { ascending: false }).limit(20).then(must),
        db().from('additional_social_metrics').select('object_type, object_id, metric_date, metrics').eq('company_id', c).eq('provider', key).gte('metric_date', since).order('metric_date').then(must),
      ]);
      res.json({
        provider: key, publish_fields: a.publishFields || null, accounts, posts, messages, reviews, metrics,
        reply: a.reply ? { window_hours: a.replyWindowHours || null, templates: !!a.templates } : null,
        webhook: a.webhook && a.webhook.global ? { url: webhookUrl(key, null), note: a.webhook.note || null } : null,
      });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ choose a location / board
  app.post(`${base}/channels/:provider/accounts/:accountId/select`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      adapterOr404(key);
      const rows = must(await db().from('additional_connected_accounts').select('id, kind').eq('company_id', me.companyId).eq('provider', key).eq('id', String(req.params.accountId)).limit(1));
      if (!rows || !rows[0]) throw new CrmError(404, 'not_found', 'Account not found.');
      must(await db().from('additional_connected_accounts').update({ is_selected: false }).eq('company_id', me.companyId).eq('provider', key).eq('kind', rows[0].kind));
      must(await db().from('additional_connected_accounts').update({ is_selected: true }).eq('id', rows[0].id));
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ publish (explicit confirmation)
  async function publishChannel(companyId, userId, key, body = {}) {
    let postId = null;
    try {
      const a = adapterOr404(key);
      if (!a.publish) throw new CrmError(501, 'not_implemented', 'Publishing is not built for this channel yet.');
      const b = body || {};
      if (b.confirm !== true) throw new CrmError(422, 'confirmation_required', 'Confirm that this should be published now.');
      const input = {
        text: String(b.text || '').trim(),
        link: String(b.link || '').trim() || null,
        image_url: String(b.image_url || '').trim() || null,
        video_url: String(b.video_url || '').trim() || null,
        title: String(b.title || '').trim() || null,
        scheduled_at: b.scheduled_at ? new Date(String(b.scheduled_at)) : null,
      };
      const fields = a.publishFields || {};
      if (input.scheduled_at) {
        if (!fields.schedule) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} posts cannot be scheduled from here.`);
        const t = input.scheduled_at.getTime();
        if (!Number.isFinite(t) || t < Date.now() + 6 * 60000 || t > Date.now() + 365 * 86400000) throw new CrmError(422, 'validation_error', 'Pick a time at least 6 minutes ahead and within a year.');
        input.scheduled_at = input.scheduled_at.toISOString();
      }
      for (const u of [input.link, input.image_url, input.video_url]) if (u && !/^https:\/\/\S+$/i.test(u)) throw new CrmError(422, 'validation_error', 'Links and media addresses must start with https://');
      if (input.video_url && !fields.video_url) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} does not support video posts from here yet.`);
      const conn = await connectionOf(companyId, key);
      await allowed(companyId, key, 'publish', conn);
      if (fields.max_text && input.text.length > fields.max_text) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} allows at most ${fields.max_text} characters.`);
      if (fields.image_required && !input.image_url) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} needs an image address.`);
      if (!input.text && !input.image_url && !input.video_url) throw new CrmError(422, 'validation_error', 'Write something or attach media to publish.');
      let account = null;
      if (fields.account_kind) {
        const accs = (await accountsOf(companyId, key)).filter((x) => x.kind === fields.account_kind);
        account = accs.find((x) => x.id === b.account_id) || accs.find((x) => x.is_selected) || null;
        if (!account) throw new CrmError(422, 'validation_error', `Choose a ${fields.account_label || fields.account_kind} first (press Sync to load them).`);
      }
      const token = await tokenFor(conn, a);
      const newId = crypto.randomUUID();
      if (input.link && b.track_link === true) {
        // tracked link: a website-form lead that arrives through it carries these tags (see the Channel Analytics)
        const u = new URL(input.link);
        const camp = String(b.utm_campaign || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'argus-' + new Date().toISOString().slice(0, 10);
        u.searchParams.set('utm_source', key);
        u.searchParams.set('utm_medium', 'social');
        u.searchParams.set('utm_campaign', camp);
        u.searchParams.set('utm_content', newId);
        input.link = u.toString();
      }
      const media = [];
      if (input.image_url) media.push({ type: 'image', url: input.image_url });
      if (input.video_url) media.push({ type: 'video', url: input.video_url });
      const postKind = String(b.post_kind || '').trim().slice(0, 32) || fields.kind || 'post';
      const draft = must(await db().from('additional_social_posts').insert({
        id: newId,
        company_id: companyId, provider: key, account_id: account ? account.id : null, kind: postKind,
        body: input.text, link: input.link, media, status: 'publishing', created_by: userId,
      }).select('id'));
      postId = draft && draft[0] && draft[0].id;
      let out;
      try { out = await a.publish({ token, conn, account, input }); } catch (e) { throw await failed(conn, e, 'Publishing failed'); }
      const status = input.scheduled_at ? 'scheduled' : 'published';
      must(await db().from('additional_social_posts').update(input.scheduled_at
        ? { status: 'scheduled', external_id: String(out.external_id), scheduled_at: input.scheduled_at, url: out.url || null, error: null }
        : { status: 'published', external_id: String(out.external_id), url: out.url || null, published_at: nowIso(), error: null }).eq('id', postId));
      await log(companyId, key, status, `${input.scheduled_at ? `Scheduled for ${input.scheduled_at} on` : 'Published to'} ${R.PROVIDERS[key].name}${out.url ? `: ${out.url}` : ''}.`, { connectionId: conn.id, createdBy: userId });
      return { ok: true, post_id: postId, status, external_id: out.external_id, url: out.url || null };
    } catch (e) {
      if (postId) { try { await db().from('additional_social_posts').update({ status: 'failed', error: String(e.message).slice(0, 2000) }).eq('id', postId); } catch { /* keep the first error */ } }
      throw e;
    }
  }

  app.post(`${base}/channels/:provider/publish`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const out = await publishChannel(me.companyId, me.userId, String(req.params.provider || ''), req.body || {});
      res.json({ ok: true, external_id: out.external_id, url: out.url || null });
    } catch (e) {
      send(res, e);
    }
  });

  // ------------------------------------------------------------------ reply to a review (explicit confirmation)
  app.post(`${base}/channels/:provider/reviews/:reviewId/reply`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.replyReview) throw new CrmError(501, 'not_implemented', 'Replying to reviews is not built for this channel.');
      const b = req.body || {};
      if (b.confirm !== true) throw new CrmError(422, 'confirmation_required', 'Confirm that this reply should be posted publicly.');
      const comment = String(b.comment || '').trim();
      if (!comment || comment.length > 4000) throw new CrmError(422, 'validation_error', 'Write a reply (at most 4000 characters).');
      const conn = await connectionOf(me.companyId, key);
      await allowed(me.companyId, key, 'reviews', conn);
      const rows = must(await db().from('additional_social_reviews').select('*').eq('company_id', me.companyId).eq('provider', key).eq('id', String(req.params.reviewId)).limit(1));
      const review = rows && rows[0];
      if (!review) throw new CrmError(404, 'not_found', 'Review not found.');
      const token = await tokenFor(conn, a);
      try { await a.replyReview({ token, conn, review, comment }); } catch (e) { throw await failed(conn, e, 'Reply failed'); }
      must(await db().from('additional_social_reviews').update({ reply: comment, replied_at: nowIso() }).eq('id', review.id));
      await log(me.companyId, key, 'review_replied', `Replied to a review by ${review.reviewer_name || 'a customer'}.`, { connectionId: conn.id, createdBy: me.userId });
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ mention / reply -> CRM lead (existing lead service)
  app.post(`${base}/messages/:messageId/lead`, async (req, res) => {
    try {
      const me = await caller(req, READ_ROLES);
      const rows = must(await db().from('additional_social_messages').select('*').eq('company_id', me.companyId).eq('id', String(req.params.messageId)).limit(1));
      const msg = rows && rows[0];
      if (!msg) throw new CrmError(404, 'not_found', 'Message not found.');
      const key = msg.provider;
      const conn = await connectionOf(me.companyId, key, { required: false });
      await allowed(me.companyId, key, 'leads', conn && conn.status === 'connected' ? conn : null).catch((e) => { if (e.code !== 'permission_missing') throw e; });
      const name = R.PROVIDERS[key].name;
      const handle = msg.author_handle ? `@${String(msg.author_handle).replace(/^@/, '')}` : null;
      // only what the platform gave: no invented e-mail or phone
      const row = P.leadRow(me.companyId, key, {
        full_name: msg.author_name || handle || `${name} contact`,
        email: msg.contact_email || null, phone: msg.contact_phone || null,
        external_id: `msg:${msg.external_id}`,
        notes: `From a ${name} ${msg.channel_kind}${handle ? ` by ${handle}` : ''} on ${String(msg.sent_at).slice(0, 10)}:\n${msg.body}`,
      });
      row._attribution = leadSource(conn, msg.sent_at, { form_name: msg.channel_kind });
      const r = await storeLead(row);
      let leadId = r.lead ? r.lead.id : null;
      if (!leadId && r.outcome === 'duplicate') {
        const found = must(await db().from('crm_leads').select('id').eq('company_id', me.companyId).eq('source', key).eq('external_id', row.external_id).is('deleted_at', null).limit(1));
        leadId = found && found[0] ? found[0].id : null;
      }
      await db().from('additional_external_lead_events').upsert({
        company_id: me.companyId, provider: key, external_event_id: `msg:${msg.external_id}`, lead_id: leadId,
        outcome: r.outcome === 'created' ? 'created' : r.outcome === 'duplicate' ? 'duplicate' : 'failed', sync_method: 'api',
        payload: { message_id: msg.id, kind: msg.channel_kind, by: me.userId },
      }, { onConflict: 'company_id,provider,external_event_id' });
      if (r.outcome === 'failed') throw new CrmError(500, 'lead_failed', `The lead could not be saved: ${r.error}`);
      if (leadId) must(await db().from('additional_social_messages').update({ lead_id: leadId, is_read: true }).eq('id', msg.id));
      await log(me.companyId, key, 'lead_from_message', r.outcome === 'created' ? `Lead created from a ${name} ${msg.channel_kind}.` : `That ${name} ${msg.channel_kind} is already a lead.`, { createdBy: me.userId });
      res.json({ ok: true, outcome: r.outcome, lead_id: leadId });
    } catch (e) { send(res, e); }
  });

  // ================================================================== messaging channels (phase C)
  // WhatsApp Business (Cloud API), Telegram (bot), Arattai Business Platform. Customers write first; the business
  // replies inside the platform's service window. No bulk or unsolicited sending is offered.

  /** The address a platform posts events to. WhatsApp's is one per server (set in the Meta app), the others per company. */
  function webhookUrl(key, companyId) {
    return companyId ? `${P.PUBLIC_URL()}/api/crm/additional/webhooks/${key}/${companyId}` : `${P.PUBLIC_URL()}/api/crm/additional/webhooks/${key}`;
  }

  /** After an OAuth connect: let the adapter register webhooks etc. A failure is shown on the card, the connection stays. */
  async function afterConnect(a, key, companyId, connId, accessToken, profile, userId) {
    if (!a.afterConnect) return;
    try {
      const r = await a.afterConnect({ token: accessToken, profile, companyId, webhookUrl: webhookUrl(key, companyId) }) || {};
      const patch = {};
      if (r.secret) patch.secret = encryptToken(typeof r.secret === 'string' ? r.secret : JSON.stringify(r.secret));
      if (r.settings) patch.settings = r.settings;
      if (r.warning) { patch.last_error = String(r.warning).slice(0, 4000); patch.last_error_at = nowIso(); }
      if (Object.keys(patch).length) await db().from('additional_social_connections').update(patch).eq('id', connId);
    } catch (e) {
      await db().from('additional_social_connections').update({ last_error: `Connected, but setting up incoming messages failed: ${e.message}`.slice(0, 4000), last_error_at: nowIso() }).eq('id', connId);
      await log(companyId, key, 'setup_failed', `Setting up incoming messages failed: ${e.message}`, { level: 'error', connectionId: connId, createdBy: userId });
    }
  }

  // ------------------------------------------------------------------ connect with credentials (bot token, system token)
  app.post(`${base}/channels/:provider/credentials`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.credentials) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} connects with a sign-in page.`);
      await allowed(me.companyId, key, 'connect', null);
      const missing = R.PROVIDERS[key].keys.filter((k) => !P.env(k));
      if (missing.length) throw new CrmError(503, 'integration_not_configured', `A BI Super Admin must add the ${R.PROVIDERS[key].name} server settings first (${missing.join(', ')}).`, { missing });
      const body = req.body || {};
      const input = {};
      for (const fdef of a.credentials.fields) {
        const v = String(body[fdef.key] || '').trim();
        if (!v && !fdef.optional) throw new CrmError(422, 'validation_error', `${fdef.label} is required.`);
        if (v.length > 4000) throw new CrmError(422, 'validation_error', `${fdef.label} is too long.`);
        input[fdef.key] = v;
      }
      encryptToken('probe');
      const existing = await connectionOf(me.companyId, key, { required: false });
      let r;
      try {
        r = await a.credentials.connect({ input, companyId: me.companyId, webhookUrl: webhookUrl(key, a.webhook && a.webhook.global ? null : me.companyId), previous: existing });
      } catch (e) {
        if (e instanceof CrmError && e.code !== 'upstream_error') throw e;
        throw new CrmError(422, 'credentials_rejected', `${R.PROVIDERS[key].name} did not accept these details: ${e.message}`);
      }
      if (((a.webhook && a.webhook.global) || a.uniqueAccount) && r.id) {
        // one platform account (e.g. a WhatsApp number) belongs to one company only: its events are routed by that id
        const taken = must(await db().from('additional_social_connections').select('company_id').eq('provider', key).eq('external_account_id', String(r.id)).neq('company_id', me.companyId).neq('status', 'disconnected').limit(1));
        if (taken && taken.length) throw new CrmError(409, 'already_connected', `That ${R.PROVIDERS[key].name} account is already connected to another company.`);
      }
      const up = must(await db().from('additional_social_connections').upsert({
        company_id: me.companyId, provider: key, status: 'connected',
        external_account_id: cut(r.id, 300), external_account_name: cut(r.name, 300),
        access_token: encryptToken(r.access_token), refresh_token: r.refresh_token ? encryptToken(r.refresh_token) : null,
        token_expires_at: r.expires_in ? new Date(Date.now() + Number(r.expires_in) * 1000).toISOString() : null,
        instance_url: r.instance_url || null,
        secret: r.secret ? encryptToken(typeof r.secret === 'string' ? r.secret : JSON.stringify(r.secret)) : null,
        settings: r.settings || {}, scopes: r.scopes || [], connected_by: me.userId, connected_at: nowIso(),
        last_error: r.warning || null, last_error_at: r.warning ? nowIso() : null,
      }, { onConflict: 'company_id,provider' }).select('id'));
      const connId = up && up[0] && up[0].id;
      await saveAccounts(me.companyId, key, connId, r.accounts);
      await log(me.companyId, key, 'connected', `${R.PROVIDERS[key].name} connected as ${r.name || r.id}.`, { connectionId: connId, createdBy: me.userId });
      res.json({ ok: true, account: r.name || r.id, warning: r.warning || null });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ approved templates (outside the service window)
  app.get(`${base}/channels/:provider/templates`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.templates) return res.json({ templates: [] });
      const conn = await connectionOf(me.companyId, key);
      await allowed(me.companyId, key, 'messaging', conn);
      const token = await tokenFor(conn, a);
      let list;
      try { list = await a.templates({ token, conn }); } catch (e) { throw await failed(conn, e, 'Loading templates failed'); }
      res.json({ templates: list });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ reply to a customer (one conversation at a time)
  app.post(`${base}/messages/:messageId/reply`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES.concat(['manager', 'salesperson']));
      const rows = must(await db().from('additional_social_messages').select('*').eq('company_id', me.companyId).eq('id', String(req.params.messageId)).limit(1));
      const msg = rows && rows[0];
      if (!msg) throw new CrmError(404, 'not_found', 'Message not found.');
      if (me.role === 'salesperson') {
        const mine = must(await db().from('additional_social_messages').select('id').eq('company_id', me.companyId).eq('provider', msg.provider)
          .eq('conversation_id', msg.conversation_id).eq('assigned_to', me.userId).limit(1));
        if (!mine || !mine.length) throw new CrmError(403, 'forbidden', 'Salespeople reply to conversations assigned to them.');
      }
      const key = msg.provider;
      const a = adapterOr404(key);
      if (!a.reply) throw new CrmError(501, 'not_implemented', 'Replying is not built for this channel.');
      const b = req.body || {};
      if (b.confirm !== true) throw new CrmError(422, 'confirmation_required', 'Confirm that this message should be sent.');
      const text = String(b.text || '').trim();
      const template = b.template && typeof b.template === 'object' ? { name: String(b.template.name || ''), language: String(b.template.language || '') } : null;
      if (!text && !template) throw new CrmError(422, 'validation_error', 'Write a message.');
      if (text.length > 4096) throw new CrmError(422, 'validation_error', 'At most 4096 characters.');
      const conn = await connectionOf(me.companyId, key);
      await allowed(me.companyId, key, 'messaging', conn);

      // the customer's last message opens the service window (WhatsApp 24 h, Arattai 48 h)
      const last = must(await db().from('additional_social_messages').select('sent_at').eq('company_id', me.companyId).eq('provider', key)
        .eq('conversation_id', msg.conversation_id).eq('direction', 'in').order('sent_at', { ascending: false }).limit(1));
      const lastIn = last && last[0] ? new Date(last[0].sent_at).getTime() : 0;
      const open = !a.replyWindowHours || Date.now() - lastIn < a.replyWindowHours * 3600000;
      if (!open && !template) {
        throw new CrmError(422, 'window_closed', a.templates
          ? `The ${a.replyWindowHours}-hour reply window has closed. Only an approved template can be sent now.`
          : `The ${a.replyWindowHours}-hour reply window has closed. The customer has to message again first.`);
      }
      if (template && !a.templates) throw new CrmError(422, 'validation_error', 'This channel has no templates.');

      const token = await tokenFor(conn, a);
      let out;
      try { out = await a.reply({ token, conn, msg, text, template }); } catch (e) { throw await failed(conn, e, 'Sending failed'); }
      const ext = String(out.external_id || `local-${crypto.randomUUID()}`);
      must(await db().from('additional_social_messages').insert({
        company_id: me.companyId, provider: key, account_id: msg.account_id, conversation_id: msg.conversation_id, external_id: ext,
        channel_kind: 'message', direction: 'out', body: template ? `[template: ${template.name}]` : text, status: 'sent',
        lead_id: msg.lead_id, assigned_to: msg.assigned_to, is_read: true, sent_at: nowIso(),
      }));
      await db().from('additional_social_messages').update({ is_read: true }).eq('company_id', me.companyId).eq('provider', key).eq('conversation_id', msg.conversation_id).eq('direction', 'in');
      await log(me.companyId, key, 'message_sent', `Replied on ${R.PROVIDERS[key].name}${template ? ` with the template ${template.name}` : ''}.`, { connectionId: conn.id, createdBy: me.userId });
      res.json({ ok: true, external_id: ext });
    } catch (e) { send(res, e); }
  });

  // ------------------------------------------------------------------ incoming events (no sign-in: signatures prove them)
  async function rawBody(req) {
    if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
    if (req.readable && !req.readableEnded && !req._body) {
      const chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > 1024 * 1024) throw new CrmError(413, 'too_large', 'The body is too large.'); chunks.push(c); }
      req.rawBody = Buffer.concat(chunks);
      return req.rawBody;
    }
    if (req.body && typeof req.body === 'object' && Object.keys(req.body).length) return Buffer.from(JSON.stringify(req.body), 'utf8');
    if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
    return Buffer.alloc(0);
  }

  const secretOf = (conn) => {
    if (!conn || !conn.secret) return null;
    const plain = decryptToken(conn.secret);
    try { return JSON.parse(plain); } catch { return plain; }
  };

  /** One customer -> one CRM lead (existing lead service; duplicate-safe). Only details the platform sent are used. */
  async function leadFor(companyId, key, contact, firstText, at, conn) {
    const name = R.PROVIDERS[key].name;
    const row = P.leadRow(companyId, key, {
      full_name: contact.name || (contact.handle ? `@${contact.handle}` : null) || contact.phone || `${name} contact`,
      phone: contact.phone || null,
      external_id: contact.key,
      notes: `Wrote to the business on ${name} on ${String(at).slice(0, 10)}:\n${String(firstText || '').slice(0, 1500)}`,
    });
    row._attribution = leadSource(conn, at, { form_name: 'message' });
    const r = await storeLead(row);
    let leadId = r.lead ? r.lead.id : null;
    if (!leadId && r.outcome === 'duplicate') {
      const { data } = await db().from('crm_leads').select('id').eq('company_id', companyId).eq('source', key).eq('external_id', contact.key).is('deleted_at', null).limit(1);
      leadId = data && data[0] ? data[0].id : null;
    }
    if (r.outcome === 'created' || r.outcome === 'failed') {
      await db().from('additional_external_lead_events').upsert({
        company_id: companyId, provider: key, external_event_id: contact.key, lead_id: leadId,
        outcome: r.outcome === 'created' ? 'created' : 'failed', sync_method: 'webhook',
        payload: r.outcome === 'failed' ? { error: String(r.error || '').slice(0, 500) } : {},
      }, { onConflict: 'company_id,provider,external_event_id', ignoreDuplicates: true });
    }
    return leadId;
  }

  /** Save parsed events for one company: messages (new only), delivery states, and a lead per new customer. */
  async function ingest(companyId, key, conn, events) {
    let saved = 0;
    for (const ev of events) {
      const claim = await db().from('additional_webhook_events').insert({
        company_id: companyId, provider: key, event_key: String(ev.event_key).slice(0, 500), event_type: ev.type, status: 'received', attempts: 1,
        payload: ev.raw || {},
      }).select('id');
      if (claim.error) {
        if (claim.error.code === '23505') continue;   // delivered before
        if (missingTables(claim.error)) throw setupNeeded();
        throw claim.error;
      }
      const eventId = claim.data && claim.data[0] && claim.data[0].id;
      try {
        if (ev.type === 'status' && ev.status) {
          await db().from('additional_social_messages').update({ status: ev.status.status }).eq('company_id', companyId).eq('provider', key).eq('external_id', String(ev.status.external_id));
        } else if (ev.type === 'message' && ev.message) {
          const m = ev.message;
          let leadId = null;
          if (ev.contact && ev.contact.key && R.implemented(key, 'leads') && (conn.settings || {}).auto_lead !== false) {
            leadId = await leadFor(companyId, key, ev.contact, m.body, m.sent_at || nowIso(), conn);
          }
          const ins = await db().from('additional_social_messages').insert({
            company_id: companyId, provider: key, conversation_id: String(m.conversation_id), external_id: String(m.external_id),
            channel_kind: 'message', direction: 'in', author_name: cut(m.author_name, 300), author_handle: cut(m.author_handle, 300),
            contact_phone: cut(m.contact_phone, 50), body: cut(m.body || '', 10000), media: m.media || [], status: 'received',
            lead_id: leadId, sent_at: m.sent_at || nowIso(),
          });
          if (ins.error && ins.error.code !== '23505') throw ins.error;
          if (!ins.error) saved++;
        }
        if (eventId) await db().from('additional_webhook_events').update({ status: 'processed', processed_at: nowIso() }).eq('id', eventId);
      } catch (e) {
        if (eventId) await db().from('additional_webhook_events').update({ status: 'failed', error: String(e.message).slice(0, 2000) }).eq('id', eventId);
        await log(companyId, key, 'webhook_failed', `An incoming ${R.PROVIDERS[key].name} event could not be saved: ${e.message}`, { level: 'error', connectionId: conn.id });
      }
    }
    if (saved) await db().from('additional_social_connections').update({ last_sync_at: nowIso(), last_sync_status: 'success' }).eq('id', conn.id);
    return saved;
  }

  // GET: the platform checks the address (WhatsApp hub.challenge, Arattai challenge)
  const verifyRoute = async (req, res) => {
    const key = String(req.params.provider || '');
    const a = adapters[key];
    if (!a || !a.webhook || !a.webhook.challenge) return res.status(404).json({ code: 'not_found', message: 'Unknown webhook.' });
    const r = a.webhook.challenge(req.query || {});
    if (!r) return res.status(403).json({ code: 'forbidden', message: 'Verification failed.' });
    if (r.json) return res.status(200).json(r.json);
    res.status(200).type('text/plain').send(String(r.text));
  };
  app.get('/api/crm/additional/webhooks/:provider', verifyRoute);
  app.get('/api/crm/additional/webhooks/:provider/:companyId', verifyRoute);

  // POST: events. Always answered quickly with 200 once checked, so platforms do not retry forever.
  const eventRoute = async (req, res) => {
    const key = String(req.params.provider || '');
    const a = adapters[key];
    if (!a || !a.webhook) return res.status(404).json({ code: 'not_found', message: 'Unknown webhook.' });
    try {
      if (!db()) return res.status(503).json({ code: 'unavailable', message: 'Not connected to the database.' });
      const raw = await rawBody(req);
      let payload;
      try { payload = JSON.parse(raw.toString('utf8') || '{}'); } catch { return res.status(400).json({ code: 'validation_error', message: 'Not JSON.' }); }

      if (a.webhook.global) {
        // one address for the whole server (WhatsApp): the app secret proves it, the account id picks the company
        if (!a.webhook.verify({ raw, headers: req.headers, secret: null })) return res.status(401).json({ code: 'invalid_signature', message: 'Signature check failed.' });
        const groups = a.webhook.parse(payload);
        for (const g of groups) {
          const { data } = await db().from('additional_social_connections').select('*').eq('provider', key).eq('external_account_id', String(g.account)).neq('status', 'disconnected').limit(1);
          const conn = data && data[0];
          if (!conn) continue;   // a number this server does not manage
          await ingest(conn.company_id, key, conn, g.events);
        }
        return res.status(200).json({ ok: true });
      }

      const companyId = String(req.params.companyId || '');
      if (!/^[0-9a-f-]{36}$/i.test(companyId)) return res.status(404).json({ code: 'not_found', message: 'Unknown webhook.' });
      const { data, error } = await db().from('additional_social_connections').select('*').eq('company_id', companyId).eq('provider', key).limit(1);
      if (error) { if (missingTables(error)) return res.status(503).json({ code: 'setup_needed', message: 'Not set up.' }); throw error; }
      const conn = data && data[0];
      if (!conn || conn.status === 'disconnected') return res.status(200).json({ ok: true, ignored: true });
      if (!a.webhook.verify({ raw, headers: req.headers, secret: secretOf(conn) })) {
        await log(companyId, key, 'webhook_rejected', 'An incoming event failed the signature check and was ignored.', { level: 'warn', connectionId: conn.id });
        return res.status(401).json({ code: 'invalid_signature', message: 'Signature check failed.' });
      }
      const events = a.webhook.parse(payload, req.headers, conn);
      await ingest(companyId, key, conn, events);
      res.status(200).json({ ok: true });
    } catch (e) {
      console.warn(`crm additional ${key} webhook:`, e && e.message);
      res.status(500).json({ code: 'error', message: 'The event could not be saved.' });
    }
  };
  app.post('/api/crm/additional/webhooks/:provider', eventRoute);
  app.post('/api/crm/additional/webhooks/:provider/:companyId', eventRoute);


  // ================================================================== ads (phase D): Snapchat, Pinterest (own adapters)
  // Reading campaigns needs 'ads_report'; pausing, starting or changing a budget needs 'ads_manage' (platform
  // approval) and an explicit confirmation naming the change. Nothing is created or spent without it.

  app.get(`${base}/channels/:provider/ads`, async (req, res) => {
    try {
      const me = await caller(req, READ_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.ads) throw new CrmError(501, 'not_implemented', 'Ads are not built for this channel.');
      const conn = await connectionOf(me.companyId, key);
      await allowed(me.companyId, key, 'ads_report', conn);
      const country = await countryOf(me.companyId);
      const canManage = R.capabilityStatus(key, 'ads_manage', { country, conn, env: (k) => P.env(k) });
      const adsAuth = adsAuthOf(conn, a);
      const signIn = a.ads.signIn ? { connected: !!adsAuth, name: adsAuth ? adsAuth.screen_name || null : null, keys_missing: a.ads.keys.filter((k) => !P.env(k)) } : null;
      if (signIn && !adsAuth) return res.json({ accounts: [], campaigns: [], manage: canManage, sign_in: signIn });
      const token = await tokenFor(conn, a);
      let out;
      try { out = await a.ads.list({ token, conn, adsAuth }); } catch (e) {
        // the separate ads sign-in was refused: offer it again (the channel's own connection is fine)
        if (signIn && e && e.code === 'ads_sign_in_needed') return res.json({ accounts: [], campaigns: [], manage: canManage, sign_in: { ...signIn, connected: false } });
        throw await failed(conn, e, 'Loading campaigns failed');
      }
      const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
      const stats = must(await db().from('additional_social_metrics').select('object_id, metric_date, metrics').eq('company_id', me.companyId).eq('provider', key).eq('object_type', 'campaign').gte('metric_date', since));
      const totals = {};
      for (const s of stats || []) {
        const t = totals[s.object_id] || (totals[s.object_id] = {});
        for (const [k, v] of Object.entries(s.metrics || {})) if (typeof v === 'number') t[k] = (t[k] || 0) + v;
      }
      res.json({ accounts: out.accounts || [], campaigns: (out.campaigns || []).map((c) => ({ ...c, last_30_days: totals[c.id] || null })), manage: canManage, sign_in: signIn });
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/channels/:provider/ads/campaigns/:campaignId`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.ads || !a.ads.update) throw new CrmError(501, 'not_implemented', 'Changing campaigns is not built for this channel.');
      const b = req.body || {};
      const action = String(b.action || '');
      if (!['pause', 'activate', 'budget'].includes(action)) throw new CrmError(422, 'validation_error', 'Unknown change.');
      if (b.confirm !== true) throw new CrmError(422, 'confirmation_required', 'Confirm the change first: it takes effect on the ad platform at once.');
      let budget = null;
      if (action === 'budget') {
        budget = Number(b.daily_budget);
        if (!Number.isFinite(budget) || budget <= 0 || budget > 10000000) throw new CrmError(422, 'validation_error', 'Enter a daily budget above 0.');
        budget = Math.round(budget * 100) / 100;
      }
      const conn = await connectionOf(me.companyId, key);
      await allowed(me.companyId, key, 'ads_manage', conn);
      const token = await tokenFor(conn, a);
      const campaignId = String(req.params.campaignId);
      const accountId = String(b.account_id || '');
      if (!accountId) throw new CrmError(422, 'validation_error', 'The ad account is missing.');
      let out;
      try { out = await a.ads.update({ token, conn, accountId, campaignId, action, budget, adsAuth: adsAuthOf(conn, a) }); } catch (e) { throw await failed(conn, e, 'Changing the campaign failed'); }
      const what = action === 'budget' ? `set the daily budget to ${budget}` : action === 'pause' ? 'paused' : 'started';
      await log(me.companyId, key, 'ads_campaign_changed', `Campaign ${b.campaign_name || campaignId}: ${what}.`, {
        connectionId: conn.id, createdBy: me.userId, level: 'warn', payload: { campaign_id: campaignId, account_id: accountId, action, budget, previous: b.previous ?? null },
      });
      res.json({ ok: true, campaign: out || null });
    } catch (e) { send(res, e); }
  });


  // ================================================================== separate ads sign-in (X Ads: OAuth 1.0a)
  // Kept apart from the channel's own sign-in, which it never changes. Stored encrypted in the connection's secret
  // column (the browser never reads it); removed by "Sign out of X Ads" and by disconnecting the channel.

  const adsCallbackUri = (key) => P.env(`${key.toUpperCase()}_ADS_REDIRECT_URI`) || `${P.PUBLIC_URL()}/api/crm/additional/oauth/${key}/ads-callback`;

  app.post(`${base}/channels/:provider/ads/sign-in`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.ads || !a.ads.signIn) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} ads use the channel's own sign-in.`);
      const conn = await connectionOf(me.companyId, key);
      await allowed(me.companyId, key, 'ads_report', conn);
      const missing = a.ads.keys.filter((k) => !P.env(k));
      if (missing.length) throw new CrmError(503, 'integration_not_configured', `A BI Super Admin must add the ${R.PROVIDERS[key].name} ads app keys first (${missing.join(', ')}).`, { missing });
      encryptToken('probe');
      const callback = adsCallbackUri(key);
      const r = await a.ads.signIn.start({ callback });
      must(await db().from('additional_oauth_states').insert({
        company_id: me.companyId, provider: `${key}_ads`, state: r.state, redirect_uri: callback, created_by: me.userId,
        expires_at: new Date(Date.now() + 10 * 60000).toISOString(),
        metadata: { return_to: returnOrigin(req.body && req.body.return_origin), request_secret: encryptToken(r.secret) },
      }));
      res.json({ provider: key, redirect_uri: callback, authorize_url: r.authorize_url });
    } catch (e) { send(res, e); }
  });

  app.get('/api/crm/additional/oauth/:provider/ads-callback', async (req, res) => {
    const key = String(req.params.provider || '');
    const a = adapters[key];
    if (!R.PROVIDERS[key] || !a || !a.ads || !a.ads.signIn) return res.status(404).json({ code: 'not_found', message: 'Unknown channel.' });
    const q = req.query || {};
    const name = `${R.PROVIDERS[key].name} Ads`;
    const fail = (origin, message) => res.redirect(302, back(origin, { channel: key, channel_status: 'error', channel_message: `${name}: ${String(message)}`.slice(0, 300) }));
    if (!db()) return fail(null, 'The server is not connected to the database.');
    let row;
    try {
      const state = String(q.oauth_token || q.denied || '');
      if (!state || state.length > 256) return fail(null, 'The sign-in link is missing or malformed. Please start again.');
      const { data, error } = await db().from('additional_oauth_states').select('*').eq('state', state).eq('provider', `${key}_ads`).limit(1);
      if (error) return fail(null, missingTables(error) ? 'Run the SQL file 20261220000000_crm_additional_channels.sql first.' : 'The sign-in could not be checked.');
      row = data && data[0];
      if (!row) return fail(null, 'That sign-in link is not valid. Please start again.');
      const origin = row.metadata && row.metadata.return_to;
      if (row.used_at) return fail(origin, 'That sign-in link has already been used. Please start again.');
      if (new Date(row.expires_at).getTime() < Date.now()) return fail(origin, 'That sign-in link has expired. Please start again.');
      const burnt = await db().from('additional_oauth_states').update({ used_at: nowIso() }).eq('id', row.id).is('used_at', null).select('id');
      if (!burnt.data || !burnt.data.length) return fail(origin, 'That sign-in link has already been used. Please start again.');
      if (q.denied) return fail(origin, 'The sign-in was cancelled.');
      if (!q.oauth_verifier) return fail(origin, 'X did not send a sign-in code.');

      const conn = await connectionOf(row.company_id, key);
      const t = await a.ads.signIn.finish({ state, secret: decryptToken(row.metadata.request_secret), verifier: String(q.oauth_verifier) });
      const settings = { ...(conn.settings || {}), ads_sign_in: { user_id: t.user_id || null, screen_name: t.screen_name || null, at: nowIso() } };
      await markConn(conn, { secret: encryptToken(JSON.stringify({ kind: 'ads_sign_in', ...t })), settings });
      await log(row.company_id, key, 'ads_signed_in', `${name}: signed in as @${t.screen_name || t.user_id}.`, { connectionId: conn.id, createdBy: row.created_by });
      return res.redirect(302, back(origin, { channel: key, channel_status: 'connected', channel_account: `@${t.screen_name || t.user_id} (${name})` }));
    } catch (e) {
      console.warn(`crm additional ${key} ads callback:`, e && e.message);
      if (row) await log(row.company_id, key, 'ads_sign_in_failed', `${name} sign-in failed: ${e && e.message}`, { level: 'error', createdBy: row.created_by });
      return fail(row && row.metadata && row.metadata.return_to, e instanceof CrmError ? e.message : 'The sign-in could not be completed.');
    }
  });

  app.post(`${base}/channels/:provider/ads/sign-out`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.ads || !a.ads.signIn) throw new CrmError(422, 'validation_error', 'This channel has no separate ads sign-in.');
      const conn = await connectionOf(me.companyId, key, { required: false });
      if (conn) {
        const settings = { ...(conn.settings || {}) };
        delete settings.ads_sign_in;
        await markConn(conn, { secret: null, settings });
        await log(me.companyId, key, 'ads_signed_out', `${R.PROVIDERS[key].name} Ads: signed out; the stored ads sign-in was removed.`, { connectionId: conn.id, createdBy: me.userId });
      }
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  /**
   * Automations: send an approved template to a phone number (WhatsApp starts a conversation only with a template).
   * The message is added to the Inbox thread when that customer has written before.
   */
  async function sendTemplate(companyId, key, to, template, leadId) {
    const a = adapterOr404(key);
    if (!a.reply || !a.templates) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} cannot send templates.`);
    const conn = await connectionOf(companyId, key);
    await allowed(companyId, key, 'messaging', conn);
    const token = await tokenFor(conn, a);
    let out;
    try { out = await a.reply({ token, conn, msg: { conversation_id: to }, text: '', template }); } catch (e) { throw await failed(conn, e, 'Sending failed'); }
    const ext = String((out && out.external_id) || `local-${crypto.randomUUID()}`);
    try {
      const prev = must(await db().from('additional_social_messages').select('account_id, assigned_to, lead_id').eq('company_id', companyId)
        .eq('provider', key).eq('conversation_id', to).order('sent_at', { ascending: false }).limit(1));
      if (prev && prev[0]) {
        must(await db().from('additional_social_messages').insert({
          company_id: companyId, provider: key, account_id: prev[0].account_id, conversation_id: to, external_id: ext,
          channel_kind: 'message', direction: 'out', body: `[template: ${template.name}] (automation)`, status: 'sent',
          lead_id: prev[0].lead_id || leadId || null, assigned_to: prev[0].assigned_to, is_read: true, sent_at: nowIso(),
        }));
      }
    } catch { /* the thread copy never blocks the send */ }
    await log(companyId, key, 'message_sent', `Automation sent the template ${template.name}.`, { connectionId: conn.id });
    return { external_id: ext };
  }

  return { webhookUrl, secretOf, publishChannel, sendTemplate };
};
