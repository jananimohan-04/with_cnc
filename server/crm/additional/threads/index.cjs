/**
 * ADDITIONAL CHANNELS — Threads (Meta's Threads API, its own app and sign-in; the Facebook / Instagram connection is
 * not used). Keys: THREADS_APP_ID, THREADS_APP_SECRET. Redirect to register in the Threads use case of the Meta app:
 *   https://<site>/api/crm/additional/oauth/threads/callback
 * Tokens: short-lived -> long-lived (60 days), renewed by the server before they run out.
 * Built: connect, publish (text / image), analytics (account + post insights), replies -> Social Inbox store,
 * reply -> CRM lead (by hand).
 */
'use strict';
const G = 'https://graph.threads.net';
const V = `${G}/v1.0`;
const METRICS = ['views', 'likes', 'replies', 'reposts', 'quotes'];

module.exports = (P, H) => {
  const valueOf = (m) => {
    if (m.total_value && m.total_value.value !== undefined) return Number(m.total_value.value) || 0;
    return (m.values || []).reduce((s, v) => s + (Number(v.value) || 0), 0);
  };

  return {
    oauth: {
      pkce: false,
      clientKey: 'THREADS_APP_ID',
      refreshWithAccess: true,
      refreshEarlySeconds: 7 * 86400,   // long-lived tokens are renewed a week before they end
      scopes: () => ['threads_basic', 'threads_content_publish', 'threads_read_replies', 'threads_manage_replies', 'threads_manage_insights'],
      authorizeUrl: ({ clientId, redirect, state, scopes }) => `https://threads.net/oauth/authorize?${new URLSearchParams({
        client_id: clientId, redirect_uri: redirect, scope: scopes.join(','), response_type: 'code', state,
      })}`,
      exchange: async ({ code, redirect }) => {
        const short = await H.form(`${G}/oauth/access_token`, {
          client_id: P.env('THREADS_APP_ID'), client_secret: P.env('THREADS_APP_SECRET'), grant_type: 'authorization_code', redirect_uri: redirect, code,
        });
        const long = await P.httpGet(`${G}/access_token`, { grant_type: 'th_exchange_token', client_secret: P.env('THREADS_APP_SECRET'), access_token: short.access_token });
        return { access_token: long.access_token, expires_in: long.expires_in };
      },
      refresh: async (accessToken) => {
        const r = await P.httpGet(`${G}/refresh_access_token`, { grant_type: 'th_refresh_token', access_token: accessToken });
        return { access_token: r.access_token, expires_in: r.expires_in };
      },
      profile: async (token) => {
        const u = await P.httpGet(`${V}/me`, { fields: 'id,username,name', access_token: token });
        return { id: u.id, name: `@${u.username}`, accounts: [{ kind: 'profile', external_id: u.id, name: `@${u.username}`, metadata: { username: u.username } }] };
      },
    },

    publishFields: { text: true, link: true, image_url: true, video_url: true, max_text: 500, kind: 'thread' },

    async publish({ token, conn, input }) {
      const uid = conn.external_account_id;
      const text = [input.text, input.link].filter(Boolean).join('\n');
      if (text.length > 500) throw new P.CrmError(422, 'validation_error', 'Threads allows at most 500 characters (the link counts).');
      const mediaType = input.video_url ? 'VIDEO' : input.image_url ? 'IMAGE' : 'TEXT';
      const mediaParam = input.video_url
        ? { video_url: input.video_url }
        : input.image_url
          ? { image_url: input.image_url }
          : {};
      const container = await H.form(`${V}/${uid}/threads`, {
        media_type: mediaType, ...mediaParam, ...(text ? { text } : {}), access_token: token,
      });
      if (input.image_url || input.video_url) {
        // Threads fetches the image/video asynchronously; poll status before publishing
        const maxPolls = input.video_url ? 20 : 8;
        const delayMs = input.video_url ? 2000 : 1500;
        for (let i = 0; i < maxPolls; i++) {
          const s = await P.httpGet(`${V}/${container.id}`, { fields: 'status,error_message', access_token: token });
          if (s.status === 'FINISHED') break;
          if (s.status === 'ERROR' || s.status === 'EXPIRED') {
            throw new P.CrmError(422, 'upstream_error', `Threads could not use the ${input.video_url ? 'video' : 'image'}: ${s.error_message || s.status}`);
          }
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
      const done = await H.form(`${V}/${uid}/threads_publish`, { creation_id: container.id, access_token: token });
      let url = null;
      try { url = (await P.httpGet(`${V}/${done.id}`, { fields: 'permalink', access_token: token })).permalink || null; } catch { /* the post exists either way */ }
      return { external_id: done.id, url };
    },

    async sync({ token, conn, caps }) {
      const uid = conn.external_account_id;
      const me = String(conn.external_account_name || '').replace(/^@/, '');
      const out = { posts: [], messages: [], metrics: [], warnings: [] };
      const ok = (c) => caps[c] === 'connected' || caps[c] === 'supported';
      const day = H.today();

      const list = await H.soft(out.warnings, 'Recent threads', async () => {
        const r = await P.httpGet(`${V}/me/threads`, { fields: 'id,text,timestamp,permalink', limit: '20', access_token: token });
        return r.data || [];
      }) || [];
      for (const t of list) out.posts.push({ external_id: t.id, kind: 'thread', body: t.text || '', url: t.permalink, published_at: t.timestamp, account: uid });

      if (ok('analytics')) {
        await H.soft(out.warnings, 'Account insights', async () => {
          const since = Math.floor(Date.now() / 1000) - 86400;
          const r = await P.httpGet(`${V}/${uid}/threads_insights`, { metric: [...METRICS, 'followers_count'].join(','), since: String(since), access_token: token });
          const m = {};
          for (const x of r.data || []) m[x.name] = valueOf(x);
          out.metrics.push({ object_type: 'account', object_id: uid, date: day, metrics: m, account: uid });
        });
        for (const t of list.slice(0, 10)) {
          await H.soft(out.warnings, 'Post insights', async () => {
            const r = await P.httpGet(`${V}/${t.id}/insights`, { metric: METRICS.join(','), access_token: token });
            const m = {};
            for (const x of r.data || []) m[x.name] = valueOf(x);
            out.metrics.push({ object_type: 'post', object_id: t.id, date: day, metrics: m, account: uid });
          });
        }
      }
      if (ok('interactions')) {
        for (const t of list.slice(0, 10)) {
          await H.soft(out.warnings, 'Replies', async () => {
            const r = await P.httpGet(`${V}/${t.id}/replies`, { fields: 'id,text,username,timestamp', access_token: token });
            for (const x of r.data || []) {
              if (!x.text || (me && x.username === me)) continue;
              out.messages.push({ external_id: x.id, conversation_id: t.id, kind: 'reply', author_handle: x.username || null, body: x.text, sent_at: x.timestamp, account: uid });
            }
          });
        }
      }
      return out;
    },
  };
};
