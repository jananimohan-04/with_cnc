/**
 * ADDITIONAL CHANNELS — Arattai Business Platform (REST API at business.arattai.in, OAuth 2.0 at accounts.arattai.in).
 * Not the free Arattai Business App: the company needs Business Platform access and a verified business number.
 * Server settings: ARATTAI_CLIENT_ID, ARATTAI_CLIENT_SECRET (a "server-based" client at api-console.arattai.in, with
 * redirect https://<site>/api/crm/additional/oauth/arattai/callback), and ARATTAI_PLATFORM_ACCESS=yes once Arattai
 * has given the company Business Platform access.
 * On connect the server registers a "conversation" webhook for each business number at
 *   https://<site>/api/crm/additional/webhooks/arattai/<company id>
 * with its own secret key (events are signed: Base64 HMAC-SHA256 in X-Hub-Signature-256).
 * Customers write first; that opens a 48-hour service window in which the business may reply (display messages).
 * Promotional / transactional template sending is not offered here.
 */
'use strict';
const crypto = require('crypto');
const ACC = 'https://accounts.arattai.in';
const API = 'https://business.arattai.in/api/v1';
const SCOPES = ['ArattaiBusiness.messages.CREATE', 'ArattaiBusiness.companies.READ', 'ArattaiBusiness.phonenumbers.READ',
  'ArattaiBusiness.webhooks.READ', 'ArattaiBusiness.webhooks.CREATE', 'ArattaiBusiness.webhooks.UPDATE', 'ArattaiBusiness.webhooks.DELETE'];

module.exports = (P) => {
  const hdr = (token, companyId, extra = {}) => ({ Authorization: `Bearer ${token}`, ...(companyId ? { 'Arattai-CompanyId': String(companyId) } : {}), ...extra });
  const get = (path, token, companyId) => P.call(`${API}${path}`, { method: 'GET', headers: hdr(token, companyId) });
  const send = (method, path, token, companyId, body, extra) => P.call(`${API}${path}`, {
    method, headers: hdr(token, companyId, { 'Content-Type': 'application/json', ...(extra || {}) }), body: body === undefined ? undefined : JSON.stringify(body),
  });

  /** The token endpoint answers some failures with 200 and { error }. */
  async function token(params) {
    const r = await P.call(`${ACC}/oauth/v2/token?${new URLSearchParams(params)}`, { method: 'POST' });
    if (r.error || !r.access_token) throw new P.CrmError(502, 'upstream_error', `Arattai sign-in failed: ${r.error || 'no access token returned'}`);
    return { access_token: r.access_token, refresh_token: r.refresh_token, expires_in: r.expires_in };
  }

  const textOf = (e) => {
    const c = e.content;
    if (typeof c === 'string') return c;
    if (!c || typeof c !== 'object') return `[${e.type || 'message'}]`;
    if (c.file_name) return `[file] ${c.file_name}${c.comment ? ` ${c.comment}` : ''}`;
    return c.message || c.title || c.comment || `[${e.type || 'message'}]`;
  };

  return {
    oauth: {
      pkce: false,
      clientKey: 'ARATTAI_CLIENT_ID',
      scopes: () => SCOPES,
      authorizeUrl: ({ clientId, redirect, state, scopes }) => `${ACC}/oauth/v2/auth?${new URLSearchParams({
        response_type: 'code', client_id: clientId, scope: scopes.join(','), redirect_uri: redirect, access_type: 'offline', prompt: 'consent', tenant: 'ArattaiBusiness', state,
      })}`,
      exchange: ({ code, redirect }) => token({ grant_type: 'authorization_code', code, client_id: P.env('ARATTAI_CLIENT_ID'), client_secret: P.env('ARATTAI_CLIENT_SECRET'), redirect_uri: redirect }),
      refresh: (refreshToken) => token({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: P.env('ARATTAI_CLIENT_ID'), client_secret: P.env('ARATTAI_CLIENT_SECRET') }),
      profile: async (accessToken) => {
        const companies = (await get('/companies', accessToken)).data || [];
        const c = companies[0];
        if (!c) throw new P.CrmError(422, 'validation_error', 'This Arattai sign-in has no Business Platform company.');
        const numbers = (await get('/businessnumbers', accessToken, c.id)).data || [];
        return {
          id: String(c.id), name: c.display_name || c.legal_name || 'Arattai Business',
          accounts: numbers.map((n) => ({
            kind: 'number', external_id: String(n.id),
            name: `${(n.display_name && n.display_name.published_name) || 'Number'} (+${String(n.phone_country_code || '').replace(/^\+/, '')} ${n.phonenumber || ''})`,
            metadata: { company_id: String(c.id), business_id: n.business ? String(n.business.id) : null },
          })),
        };
      },
    },

    /** Register (or re-register) a conversation webhook with its own secret key on every business number. */
    async afterConnect({ token: accessToken, profile, webhookUrl }) {
      const companyId = profile.id;
      const keys = [];
      const hooks = [];
      const problems = [];
      for (const acc of (profile.accounts || []).slice(0, 5)) {
        try {
          const existing = (await get(`/businessnumbers/${acc.external_id}/webhooks`, accessToken, companyId)).data || [];
          for (const w of existing) if (w.url === webhookUrl) await send('DELETE', `/webhooks/${w.id}`, accessToken, companyId);
          const w = (await send('POST', `/businessnumbers/${acc.external_id}/webhooks`, accessToken, companyId, {
            type: 'conversation', url: webhookUrl, description: 'Argus BI Leads CRM',
            events: ['chat.message.received', 'chat.message.sent', 'chat.message.delivered', 'chat.message.read', 'chat.message.failed'],
          })).data;
          const k = (await send('POST', `/webhooks/${w.id}/keys`, accessToken, companyId, {})).data;
          await send('PATCH', `/webhooks/${w.id}/keys/${k.id}`, accessToken, companyId, { selected: true });
          keys.push(k.key);
          hooks.push({ id: String(w.id), number: acc.external_id });
        } catch (e) { problems.push(`${acc.name}: ${e.message}`); }
      }
      return {
        secret: { keys },
        settings: { company_id: companyId, webhooks: hooks },
        warning: problems.length ? `Incoming messages could not be set up for ${problems.join('; ')}` : (profile.accounts || []).length ? null : 'No business numbers were found in this Arattai company.',
      };
    },

    async onDisconnect({ token: accessToken, conn }) {
      const s = conn.settings || {};
      for (const w of s.webhooks || []) { try { await send('DELETE', `/webhooks/${w.id}`, accessToken, s.company_id); } catch { /* already gone */ } }
    },

    replyWindowHours: 48,

    async reply({ token: accessToken, conn, msg, text }) {
      const [numberId, userId] = String(msg.conversation_id).split(':');
      const ack = `${Date.now()}${crypto.randomInt(100, 999)}`;
      await send('POST', '/messages', accessToken, (conn.settings || {}).company_id || conn.external_account_id, {
        category: 'display', type: 'text', user_id: userId, ack_key: ack, content: { body: text },
      }, { 'Arattai-BusinessNumberId': numberId });
      return { external_id: ack };
    },

    webhook: {
      challenge: (q) => (q.challenge && /^[0-9a-f-]{8,64}$/i.test(String(q.challenge)) ? { json: { challenge: String(q.challenge) } } : null),
      verify: ({ raw, headers, secret }) => {
        const sig = String(headers['x-hub-signature-256'] || '');
        const keys = (secret && Array.isArray(secret.keys)) ? secret.keys : [];
        if (!sig.startsWith('sha256=') || !keys.length) return false;
        return keys.some((k) => P.safeEqual(sig.slice(7), crypto.createHmac('sha256', k).update(raw).digest('base64')));
      },
      parse: (payload, headers) => {
        const e = (payload && payload.entity) || {};
        const eventId = String(headers['x-arattai-eventid'] || `${payload.event}:${e.id || e.ack_key}`);
        const STATUS = { 'chat.message.sent': 'sent', 'chat.message.delivered': 'delivered', 'chat.message.read': 'read', 'chat.message.failed': 'failed' };
        if (payload.event === 'chat.message.received' && e.user && e.user.id) {
          const conv = `${payload.phonenumber_id}:${e.user.id}`;
          return [{
            event_key: eventId, type: 'message', raw: { event: payload.event, type: e.type || null },
            message: { external_id: String(e.id || e.ack_key || eventId), conversation_id: conv, author_name: e.user.name || null, body: textOf(e), sent_at: payload.event_time ? new Date(Number(payload.event_time)).toISOString() : new Date().toISOString() },
            contact: { key: `ar:${e.user.id}`, name: e.user.name || null },
          }];
        }
        if (STATUS[payload.event] && e.ack_key) return [{ event_key: eventId, type: 'status', raw: { event: payload.event }, status: { external_id: String(e.ack_key), status: STATUS[payload.event] } }];
        return [];
      },
    },
  };
};
