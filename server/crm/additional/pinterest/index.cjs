/**
 * ADDITIONAL CHANNELS — Pinterest (API v5, OAuth 2.0). Keys: PINTEREST_APP_ID, PINTEREST_APP_SECRET.
 * Redirect to register in the Pinterest app: https://<site>/api/crm/additional/oauth/pinterest/callback
 * Built: connect (business account), boards, publish a Pin (image + link to a chosen board), Pin list, account
 * analytics (daily). Pinterest Ads and lead ads need Standard API access and are not offered.
 */
'use strict';
const API = 'https://api.pinterest.com/v5';

module.exports = (P, H) => {
  const creds = () => H.basic(P.env('PINTEREST_APP_ID'), P.env('PINTEREST_APP_SECRET'));
  const tok = (r) => ({ access_token: r.access_token, refresh_token: r.refresh_token, expires_in: r.expires_in, scopes: H.scopes(r.scope) });
  const boards = async (token) => {
    const r = await H.get(`${API}/boards`, token, { page_size: '100' });
    return (r.items || []).map((b) => ({ kind: 'board', external_id: b.id, name: b.name, metadata: { privacy: b.privacy || null } }));
  };

  return {
    oauth: {
      pkce: false,
      clientKey: 'PINTEREST_APP_ID',
      scopes: () => ['user_accounts:read', 'boards:read', 'pins:read', 'pins:write'],
      authorizeUrl: ({ clientId, redirect, state, scopes }) => `https://www.pinterest.com/oauth/?${new URLSearchParams({
        client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: scopes.join(','), state,
      })}`,
      exchange: async ({ code, redirect }) => tok(await H.form(`${API}/oauth/token`, { grant_type: 'authorization_code', code, redirect_uri: redirect }, creds())),
      refresh: async (refreshToken) => tok(await H.form(`${API}/oauth/token`, { grant_type: 'refresh_token', refresh_token: refreshToken }, creds())),
      profile: async (token) => {
        const u = await H.get(`${API}/user_account`, token);
        let list = [];
        try { list = await boards(token); } catch { /* loaded again on the first sync */ }
        return { id: u.username, name: u.business_name || u.username, accounts: list };
      },
    },

    publishFields: { title: true, text: true, link: true, image_url: true, image_required: true, max_text: 800, account_kind: 'board', account_label: 'board', kind: 'pin' },

    async publish({ token, account, input }) {
      const r = await H.json('POST', `${API}/pins`, token, {
        board_id: account.external_id,
        title: input.title ? input.title.slice(0, 100) : undefined,
        description: input.text || undefined,
        link: input.link || undefined,
        media_source: { source_type: 'image_url', url: input.image_url },
      });
      return { external_id: r.id, url: `https://www.pinterest.com/pin/${r.id}/` };
    },

    async sync({ token, caps }) {
      const out = { posts: [], metrics: [], warnings: [], accounts: null };
      const ok = (c) => caps[c] === 'connected' || caps[c] === 'supported';
      out.accounts = await H.soft(out.warnings, 'Boards', () => boards(token));
      await H.soft(out.warnings, 'Pins', async () => {
        const r = await H.get(`${API}/pins`, token, { page_size: '25' });
        for (const p of r.items || []) {
          out.posts.push({ external_id: p.id, kind: 'pin', body: [p.title, p.description].filter(Boolean).join('\n'), link: p.link || null, url: `https://www.pinterest.com/pin/${p.id}/`, published_at: p.created_at, account: p.board_id });
        }
      });
      if (ok('analytics')) {
        await H.soft(out.warnings, 'Analytics', async () => {
          const end = H.today();
          const start = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
          const r = await H.get(`${API}/user_account/analytics`, token, { start_date: start, end_date: end, metric_types: 'IMPRESSION,SAVE,PIN_CLICK,OUTBOUND_CLICK,ENGAGEMENT' });
          for (const d of (r.all && r.all.daily_metrics) || []) {
            if (d.data_status && d.data_status !== 'READY') continue;
            out.metrics.push({ object_type: 'account', object_id: 'account', date: d.date, metrics: d.metrics || {} });
          }
        });
      }
      return out;
    },
  };
};
