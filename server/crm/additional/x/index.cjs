/**
 * ADDITIONAL CHANNELS — X (Twitter), API v2 with OAuth 2.0 (PKCE, confidential client).
 * Keys: X_CLIENT_ID, X_CLIENT_SECRET. Callback to register in the X developer portal:
 *   https://<site>/api/crm/additional/oauth/x/callback
 * Built: connect, publish (text + link), analytics (account and post public metrics), mentions -> Social Inbox store,
 * mention -> CRM lead (by hand). DMs need extra X access and are not offered.
 * X Ads (campaigns, spend, pause / start / budget): ./ads.cjs, a separate OAuth 1.0a "Sign in to X Ads" (X_ADS_API=yes).
 */
'use strict';
const API = 'https://api.x.com/2';

module.exports = (P, H) => {
  const ads = require('./ads.cjs')(P);
  const creds = () => H.basic(P.env('X_CLIENT_ID'), P.env('X_CLIENT_SECRET'));
  const tok = (r) => ({ access_token: r.access_token, refresh_token: r.refresh_token, expires_in: r.expires_in, scopes: H.scopes(r.scope) });
  const handleOf = (conn) => String(conn.external_account_name || '').replace(/^@/, '');

  return {
    oauth: {
      pkce: true,
      clientKey: 'X_CLIENT_ID',
      scopes: () => ['tweet.read', 'tweet.write', 'users.read', 'offline.access'],
      authorizeUrl: ({ clientId, redirect, state, challenge, scopes }) => `https://x.com/i/oauth2/authorize?${new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: redirect, scope: scopes.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256',
      })}`,
      exchange: async ({ code, redirect, verifier }) => tok(await H.form(`${API}/oauth2/token`, {
        grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, client_id: P.env('X_CLIENT_ID'),
      }, creds())),
      refresh: async (refreshToken) => tok(await H.form(`${API}/oauth2/token`, {
        grant_type: 'refresh_token', refresh_token: refreshToken, client_id: P.env('X_CLIENT_ID'),
      }, creds())),
      profile: async (token) => {
        const r = await H.get(`${API}/users/me`, token, { 'user.fields': 'username,name' });
        const u = r.data || {};
        return { id: u.id, name: `@${u.username}`, accounts: [{ kind: 'profile', external_id: u.id, name: `@${u.username}`, metadata: { username: u.username, display_name: u.name } }] };
      },
    },

    ads,

    publishFields: { text: true, link: true, image_url: false, max_text: 280, kind: 'post' },

    async publish({ token, conn, input }) {
      const text = [input.text, input.link].filter(Boolean).join(' ');
      if (text.length > 280) throw new P.CrmError(422, 'validation_error', 'X allows at most 280 characters (the link counts).');
      const r = await H.json('POST', `${API}/tweets`, token, { text });
      const id = r.data && r.data.id;
      return { external_id: id, url: `https://x.com/${handleOf(conn) || 'i'}/status/${id}` };
    },

    async sync({ token, conn, caps, adsAuth }) {
      const me = conn.external_account_id;
      const out = { posts: [], messages: [], metrics: [], warnings: [] };
      const ok = (c) => caps[c] === 'connected' || caps[c] === 'supported';
      const day = H.today();

      if (ok('analytics')) {
        await H.soft(out.warnings, 'Account numbers', async () => {
          const r = await H.get(`${API}/users/me`, token, { 'user.fields': 'public_metrics' });
          if (r.data && r.data.public_metrics) out.metrics.push({ object_type: 'account', object_id: me, date: day, metrics: r.data.public_metrics, account: me });
        });
      }
      await H.soft(out.warnings, 'Recent posts', async () => {
        const r = await H.get(`${API}/users/${me}/tweets`, token, { max_results: '20', 'tweet.fields': 'created_at,public_metrics', exclude: 'retweets' });
        for (const t of r.data || []) {
          out.posts.push({ external_id: t.id, body: t.text, url: `https://x.com/${handleOf(conn) || 'i'}/status/${t.id}`, published_at: t.created_at, account: me });
          if (ok('analytics') && t.public_metrics) out.metrics.push({ object_type: 'post', object_id: t.id, date: day, metrics: t.public_metrics, account: me });
        }
      });
      if (ok('interactions')) {
        await H.soft(out.warnings, 'Mentions', async () => {
          const r = await H.get(`${API}/users/${me}/mentions`, token, {
            max_results: '50', 'tweet.fields': 'created_at,author_id,conversation_id', expansions: 'author_id', 'user.fields': 'username,name',
          });
          const users = new Map(((r.includes && r.includes.users) || []).map((u) => [u.id, u]));
          for (const t of r.data || []) {
            if (t.author_id === me) continue;
            const u = users.get(t.author_id) || {};
            out.messages.push({
              external_id: t.id, conversation_id: t.conversation_id || t.id, kind: 'mention',
              author_name: u.name || null, author_handle: u.username || null, body: t.text, sent_at: t.created_at, account: me,
            });
          }
        });
      }
      if (ok('ads_report') && adsAuth) {
        const figures = await H.soft(out.warnings, 'X Ads', () => ads.stats({ adsAuth, warnings: out.warnings, soft: H.soft }));
        if (figures) out.metrics.push(...figures);
      }
      return out;
    },
  };
};
