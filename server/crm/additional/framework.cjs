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
  const { db, P, CrmError, caller, send, R, log, countryOf, missingTables, setupNeeded, base, encryptToken, decryptToken, storeLead } = ctx;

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
    if (!refresh || !adapter.oauth || !adapter.oauth.refresh) {
      await markConn(conn, { status: 'auth_expired', last_error: 'The sign-in has expired. Reconnect the channel.', last_error_at: nowIso() });
      throw new CrmError(409, 'auth_expired', `${R.PROVIDERS[conn.provider].name}: the sign-in has expired. Reconnect the channel.`);
    }
    try {
      const t = await adapter.oauth.refresh(refresh);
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
      must(await db().from('additional_oauth_states').insert({
        company_id: me.companyId, provider: key, state, code_verifier: pkce ? pkce.verifier : null, redirect_uri: redirect,
        created_by: me.userId, expires_at: new Date(Date.now() + 10 * 60000).toISOString(),
        metadata: { return_to: returnOrigin(req.body && req.body.return_origin) },
      }));
      const scopes = a.oauth.scopes((k) => P.env(k));
      res.json({
        provider: key, redirect_uri: redirect,
        authorize_url: a.oauth.authorizeUrl({ clientId: P.env(a.oauth.clientKey), redirect, state, challenge: pkce ? pkce.challenge : null, scopes }),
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

      const t = await a.oauth.exchange({ code: String(q.code), redirect: row.redirect_uri, verifier: row.code_verifier });
      const profile = await a.oauth.profile(t.access_token);
      const scopes = t.scopes && t.scopes.length ? t.scopes : a.oauth.scopes((k) => P.env(k));
      const up = must(await db().from('additional_social_connections').upsert({
        company_id: row.company_id, provider: key, status: 'connected',
        external_account_id: cut(profile.id, 300), external_account_name: cut(profile.name, 300),
        access_token: encryptToken(t.access_token), refresh_token: t.refresh_token ? encryptToken(t.refresh_token) : null,
        token_expires_at: t.expires_in ? new Date(Date.now() + Number(t.expires_in) * 1000).toISOString() : null,
        scopes, connected_by: row.created_by, connected_at: nowIso(), last_error: null, last_error_at: null,
      }, { onConflict: 'company_id,provider' }).select('id'));
      const connId = up && up[0] && up[0].id;
      await saveAccounts(row.company_id, key, connId, profile.accounts);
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
        out = await a.sync({ token, conn, accounts: await accountsOf(me.companyId, key), caps, since: conn.last_sync_at });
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
        db().from('additional_social_messages').select('id, external_id, channel_kind, author_name, author_handle, body, sent_at, lead_id, is_read').eq('company_id', c).eq('provider', key).order('sent_at', { ascending: false }).limit(30).then(must),
        db().from('additional_social_reviews').select('id, external_id, reviewer_name, rating, comment, reply, replied_at, review_time').eq('company_id', c).eq('provider', key).order('review_time', { ascending: false }).limit(20).then(must),
        db().from('additional_social_metrics').select('object_type, object_id, metric_date, metrics').eq('company_id', c).eq('provider', key).gte('metric_date', since).order('metric_date').then(must),
      ]);
      res.json({ provider: key, publish_fields: a.publishFields || null, accounts, posts, messages, reviews, metrics });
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
  app.post(`${base}/channels/:provider/publish`, async (req, res) => {
    let postId = null;
    try {
      const me = await caller(req, MANAGE_ROLES);
      const key = String(req.params.provider || '');
      const a = adapterOr404(key);
      if (!a.publish) throw new CrmError(501, 'not_implemented', 'Publishing is not built for this channel yet.');
      const b = req.body || {};
      if (b.confirm !== true) throw new CrmError(422, 'confirmation_required', 'Confirm that this should be published now.');
      const input = {
        text: String(b.text || '').trim(), link: String(b.link || '').trim() || null,
        image_url: String(b.image_url || '').trim() || null, title: String(b.title || '').trim() || null,
      };
      for (const u of [input.link, input.image_url]) if (u && !/^https:\/\/\S+$/i.test(u)) throw new CrmError(422, 'validation_error', 'Links and image addresses must start with https://');
      const conn = await connectionOf(me.companyId, key);
      await allowed(me.companyId, key, 'publish', conn);
      const fields = a.publishFields || {};
      if (fields.max_text && input.text.length > fields.max_text) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} allows at most ${fields.max_text} characters.`);
      if (fields.image_required && !input.image_url) throw new CrmError(422, 'validation_error', `${R.PROVIDERS[key].name} needs an image address.`);
      if (!input.text && !input.image_url) throw new CrmError(422, 'validation_error', 'Write something to publish.');
      let account = null;
      if (fields.account_kind) {
        const accs = (await accountsOf(me.companyId, key)).filter((x) => x.kind === fields.account_kind);
        account = accs.find((x) => x.id === b.account_id) || accs.find((x) => x.is_selected) || null;
        if (!account) throw new CrmError(422, 'validation_error', `Choose a ${fields.account_label || fields.account_kind} first (press Sync to load them).`);
      }
      const token = await tokenFor(conn, a);
      const draft = must(await db().from('additional_social_posts').insert({
        company_id: me.companyId, provider: key, account_id: account ? account.id : null, kind: fields.kind || 'post',
        body: input.text, link: input.link, media: input.image_url ? [{ type: 'image', url: input.image_url }] : [], status: 'publishing', created_by: me.userId,
      }).select('id'));
      postId = draft && draft[0] && draft[0].id;
      let out;
      try { out = await a.publish({ token, conn, account, input }); } catch (e) { throw await failed(conn, e, 'Publishing failed'); }
      must(await db().from('additional_social_posts').update({ status: 'published', external_id: String(out.external_id), url: out.url || null, published_at: nowIso(), error: null }).eq('id', postId));
      await log(me.companyId, key, 'published', `Published to ${R.PROVIDERS[key].name}${out.url ? `: ${out.url}` : ''}.`, { connectionId: conn.id, createdBy: me.userId });
      res.json({ ok: true, external_id: out.external_id, url: out.url || null });
    } catch (e) {
      if (postId) { try { await db().from('additional_social_posts').update({ status: 'failed', error: String(e.message).slice(0, 2000) }).eq('id', postId); } catch { /* keep the first error */ } }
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
};
