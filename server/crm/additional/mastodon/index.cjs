/**
 * ADDITIONAL CHANNELS — Mastodon. Every server is separate: the person types their server (e.g. mastodon.social), the
 * BI server registers this app there (POST /api/v1/apps) and keeps that server's client keys with the connection
 * (encrypted). Redirect: https://<site>/api/crm/additional/oauth/mastodon/callback (sent during registration).
 * Built: connect, publish now or scheduled (server-side scheduling, at least 5 minutes ahead), recent posts,
 * mentions -> Social Inbox store, mention -> CRM lead (by hand). Servers may limit or refuse apps.
 */
'use strict';
const net = require('net');

module.exports = (P, H) => {
  const SCOPES = ['read:accounts', 'read:statuses', 'read:notifications', 'write:statuses'];
  const strip = (html) => String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();

  return {
    oauth: {
      dynamic: true,
      pkce: false,
      clientKey: null,
      fields: [{ key: 'instance_url', label: 'Your Mastodon server', help: 'For example mastodon.social or mastodon.online (the part after @ in your full handle).' }],
      /** Only public https servers by name: never an IP address or a local name (the BI server will call it). */
      instance(raw) {
        let u;
        try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { throw new P.CrmError(422, 'validation_error', 'Type the server name, e.g. mastodon.social.'); }
        const host = u.hostname.toLowerCase();
        if (net.isIP(host) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || /(^|\.)(localhost|local|internal|lan)$/.test(host)) {
          throw new P.CrmError(422, 'validation_error', 'Type a public server name, e.g. mastodon.social.');
        }
        return `https://${host}`;
      },
      scopes: () => SCOPES,
      async register({ instance, redirect }) {
        const r = await H.json('POST', `${instance}/api/v1/apps`, null, { client_name: 'Argus BI', redirect_uris: redirect, scopes: SCOPES.join(' '), website: P.PUBLIC_URL() });
        if (!r.client_id || !r.client_secret) throw new Error('no client keys returned');
        return { client_id: r.client_id, client_secret: r.client_secret };
      },
      authorizeUrl: ({ clientId, redirect, state, scopes, instance }) => `${instance}/oauth/authorize?${new URLSearchParams({
        client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: scopes.join(' '), state,
      })}`,
      async exchange({ code, redirect, meta }) {
        const r = await H.form(`${meta.instance}/oauth/token`, {
          grant_type: 'authorization_code', code, client_id: meta.client_id, client_secret: meta.client_secret, redirect_uri: redirect, scope: SCOPES.join(' '),
        });
        return { access_token: r.access_token, scopes: H.scopes(r.scope) };   // Mastodon tokens do not expire
      },
      async profile(token, meta) {
        const a = await H.get(`${meta.instance}/api/v1/accounts/verify_credentials`, token);
        const host = new URL(meta.instance).hostname;
        return { id: a.id, name: `@${a.username}@${host}`, accounts: [{ kind: 'profile', external_id: a.id, name: `@${a.username}@${host}`, metadata: { url: a.url } }] };
      },
    },

    publishFields: { text: true, link: true, image_url: false, max_text: 500, schedule: true, kind: 'status' },

    async publish({ token, conn, input }) {
      const status = [input.text, input.link].filter(Boolean).join('\n');
      if (status.length > 500) throw new P.CrmError(422, 'validation_error', 'Most Mastodon servers allow 500 characters (the link counts).');
      const r = await H.json('POST', `${conn.instance_url}/api/v1/statuses`, token, { status, visibility: 'public', ...(input.scheduled_at ? { scheduled_at: input.scheduled_at } : {}) });
      return { external_id: r.id, url: r.url || null };
    },

    async sync({ token, conn, caps }) {
      const base = conn.instance_url;
      const me = conn.external_account_id;
      const out = { posts: [], messages: [], warnings: [] };
      const ok = (c) => caps[c] === 'connected' || caps[c] === 'supported';
      await H.soft(out.warnings, 'Recent posts', async () => {
        const list = await H.get(`${base}/api/v1/accounts/${me}/statuses`, token, { limit: '20', exclude_replies: 'true', exclude_reblogs: 'true' });
        for (const s of list.data || []) out.posts.push({ external_id: s.id, body: strip(s.content), url: s.url, published_at: s.created_at, account: me });
      });
      if (ok('interactions')) {
        await H.soft(out.warnings, 'Mentions', async () => {
          const list = await H.get(`${base}/api/v1/notifications`, token, { 'types[]': 'mention', limit: '40' });
          for (const n of list.data || []) {
            if (!n.status || !n.account || n.account.id === me) continue;
            out.messages.push({
              external_id: n.status.id, conversation_id: n.status.in_reply_to_id || n.status.id, kind: 'mention',
              author_name: n.account.display_name || null, author_handle: n.account.acct || null, body: strip(n.status.content), sent_at: n.status.created_at, account: me,
            });
          }
        });
      }
      return out;
    },
  };
};
