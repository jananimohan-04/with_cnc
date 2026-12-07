/**
 * ADDITIONAL CHANNELS — Pinterest (API v5, OAuth 2.0). Keys: PINTEREST_APP_ID, PINTEREST_APP_SECRET.
 * Redirect to register in the Pinterest app: https://<site>/api/crm/additional/oauth/pinterest/callback
 * Built: connect (business account), boards, publish a Pin (image + link to a chosen board), Pin list, account
 * analytics (daily). Ads (phase D): with Standard API access and PINTEREST_ADS_API=yes the sign-in also asks for
 * ads:read / ads:write; campaigns, their daily spend / impressions / clicks, and pause / start / daily spend cap
 * (explicit confirmation). Lead ads are not read.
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
      scopes: (env) => ['user_accounts:read', 'boards:read', 'pins:read', 'pins:write',
        ...(/^yes$/i.test(String(env('PINTEREST_ADS_API') || '')) ? ['ads:read', 'ads:write'] : [])],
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

    ads: {
      async list({ token }) {
        const accounts = (await H.get(`${API}/ad_accounts`, token, { page_size: '25' })).items || [];
        const campaigns = [];
        for (const a of accounts.slice(0, 10)) {
          const r = await H.get(`${API}/ad_accounts/${a.id}/campaigns`, token, { page_size: '100' });
          for (const c of r.items || []) {
            campaigns.push({
              id: c.id, account_id: a.id, account_name: a.name, name: c.name, status: c.status, objective: c.objective_type || null,
              daily_budget: c.daily_spend_cap ? c.daily_spend_cap / 1e6 : null, currency: a.currency,
            });
          }
        }
        return { accounts: accounts.map((a) => ({ id: a.id, name: a.name, currency: a.currency })), campaigns };
      },
      async update({ token, accountId, campaignId, action, budget }) {
        const patch = { id: campaignId };
        if (action === 'pause') patch.status = 'PAUSED';
        if (action === 'activate') patch.status = 'ACTIVE';
        if (action === 'budget') patch.daily_spend_cap = Math.round(budget * 1e6);
        const r = await H.json('PATCH', `${API}/ad_accounts/${accountId}/campaigns`, token, [patch]);
        const item = (r.items || [])[0] || {};
        if (item.exceptions && item.exceptions.length) throw new P.CrmError(502, 'upstream_error', item.exceptions.map((x) => x.message).join(' '));
        return item.data || null;
      },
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
      if (caps.ads_report === 'connected' || caps.ads_report === 'supported') {
        await H.soft(out.warnings, 'Ad results', async () => {
          const end = H.today();
          const start = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
          const accounts = (await H.get(`${API}/ad_accounts`, token, { page_size: '25' })).items || [];
          for (const a of accounts.slice(0, 5)) {
            const ids = ((await H.get(`${API}/ad_accounts/${a.id}/campaigns`, token, { page_size: '100' })).items || []).map((c) => c.id).slice(0, 100);
            if (!ids.length) continue;
            const r = await H.get(`${API}/ad_accounts/${a.id}/campaigns/analytics`, token, {
              start_date: start, end_date: end, campaign_ids: ids.join(','), columns: 'SPEND_IN_MICRO_DOLLAR,IMPRESSION_1,CLICKTHROUGH_1', granularity: 'DAY',
            });
            for (const row of r.data || []) {
              out.metrics.push({ object_type: 'campaign', object_id: String(row.CAMPAIGN_ID), date: String(row.DATE).slice(0, 10),
                metrics: { spend: (row.SPEND_IN_MICRO_DOLLAR || 0) / 1e6, impressions: row.IMPRESSION_1 || 0, clicks: row.CLICKTHROUGH_1 || 0 } });
            }
          }
        });
      }
      return out;
    },
  };
};
