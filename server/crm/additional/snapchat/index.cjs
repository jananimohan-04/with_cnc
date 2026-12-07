/**
 * ADDITIONAL CHANNELS — Snapchat (Marketing API, OAuth 2.0, scope snapchat-marketing-api).
 * Keys: SNAPCHAT_CLIENT_ID, SNAPCHAT_CLIENT_SECRET (Snapchat Business Manager -> Business details -> OAuth app),
 * redirect https://<site>/api/crm/additional/oauth/snapchat/callback.
 * Built: connect, ad accounts, campaigns with their daily results (impressions, swipes, spend; ads reporting), and -
 * only once SNAPCHAT_ADS_MANAGE=yes - pause / start / daily budget, each after an explicit confirmation.
 * Lead-form submissions are not read (no officially supported method is configured).
 */
'use strict';
const AUTH = 'https://accounts.snapchat.com/login/oauth2';
const API = 'https://adsapi.snapchat.com/v1';

module.exports = (P, H) => {
  const tok = (r) => ({ access_token: r.access_token, refresh_token: r.refresh_token, expires_in: r.expires_in, scopes: H.scopes(r.scope || 'snapchat-marketing-api') });
  const creds = () => ({ client_id: P.env('SNAPCHAT_CLIENT_ID'), client_secret: P.env('SNAPCHAT_CLIENT_SECRET') });

  async function adAccounts(token) {
    const me = (await H.get(`${API}/me`, token)).me || {};
    const r = await H.get(`${API}/organizations/${me.organization_id}/adaccounts`, token);
    return { me, accounts: (r.adaccounts || []).map((x) => x.adaccount).filter(Boolean) };
  }

  /** Snapchat wants report times at midnight in the ad account's own time zone. */
  function localMidnight(tz, daysAgo) {
    const at = new Date(Date.now() - daysAgo * 86400000);
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
    const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName');
    const off = name && /GMT([+-]\d{2}:\d{2})/.exec(name.value);
    return `${date}T00:00:00.000${off ? off[1] : '+00:00'}`;
  }

  async function campaignsOf(token, account) {
    const r = await H.get(`${API}/adaccounts/${account.id}/campaigns`, token);
    return (r.campaigns || []).map((x) => x.campaign).filter(Boolean);
  }

  return {
    oauth: {
      pkce: false,
      clientKey: 'SNAPCHAT_CLIENT_ID',
      scopes: () => ['snapchat-marketing-api'],
      authorizeUrl: ({ clientId, redirect, state, scopes }) => `${AUTH}/authorize?${new URLSearchParams({
        client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: scopes.join(' '), state,
      })}`,
      exchange: async ({ code, redirect }) => tok(await H.form(`${AUTH}/access_token`, { ...creds(), grant_type: 'authorization_code', code, redirect_uri: redirect })),
      refresh: async (refreshToken) => tok(await H.form(`${AUTH}/access_token`, { ...creds(), grant_type: 'refresh_token', refresh_token: refreshToken })),
      profile: async (token) => {
        const { me, accounts } = await adAccounts(token);
        return {
          id: me.organization_id || me.id, name: me.display_name || me.email || 'Snapchat Business',
          accounts: accounts.map((a) => ({ kind: 'ad_account', external_id: a.id, name: a.name, metadata: { currency: a.currency, timezone: a.timezone, status: a.status } })),
        };
      },
    },

    ads: {
      async list({ token }) {
        const { accounts } = await adAccounts(token);
        const campaigns = [];
        for (const a of accounts.slice(0, 10)) {
          for (const c of await campaignsOf(token, a)) {
            campaigns.push({
              id: c.id, account_id: a.id, account_name: a.name, name: c.name, status: c.status, objective: c.objective || null,
              daily_budget: c.daily_budget_micro ? c.daily_budget_micro / 1e6 : null, currency: a.currency,
            });
          }
        }
        return { accounts: accounts.map((a) => ({ id: a.id, name: a.name, currency: a.currency, status: a.status })), campaigns };
      },
      async update({ token, accountId, campaignId, action, budget }) {
        const cur = ((await H.get(`${API}/campaigns/${campaignId}`, token)).campaigns || [])[0];
        const c = cur && cur.campaign;
        if (!c || c.ad_account_id !== accountId) throw new P.CrmError(404, 'not_found', 'Campaign not found in that ad account.');
        const next = { ...c };
        if (action === 'pause') next.status = 'PAUSED';
        if (action === 'activate') next.status = 'ACTIVE';
        if (action === 'budget') next.daily_budget_micro = Math.round(budget * 1e6);
        const r = await H.json('PUT', `${API}/adaccounts/${accountId}/campaigns`, token, { campaigns: [next] });
        const row = ((r.campaigns || [])[0] || {});
        if (row.sub_request_status && row.sub_request_status !== 'SUCCESS') throw new P.CrmError(502, 'upstream_error', row.sub_request_error_reason || 'Snapchat refused the change.');
        return row.campaign || next;
      },
    },

    async sync({ token, caps }) {
      const out = { metrics: [], warnings: [], accounts: null };
      const found = await H.soft(out.warnings, 'Ad accounts', () => adAccounts(token));
      if (!found) return out;
      out.accounts = found.accounts.map((a) => ({ kind: 'ad_account', external_id: a.id, name: a.name, metadata: { currency: a.currency, timezone: a.timezone, status: a.status } }));
      if (!(caps.ads_report === 'connected' || caps.ads_report === 'supported')) return out;
      for (const a of found.accounts.slice(0, 5)) {
        const tz = a.timezone || 'UTC';
        const list = await H.soft(out.warnings, `Campaigns (${a.name})`, () => campaignsOf(token, a)) || [];
        for (const c of list.slice(0, 20)) {
          await H.soft(out.warnings, `Results (${c.name})`, async () => {
            const r = await H.get(`${API}/campaigns/${c.id}/stats`, token, {
              granularity: 'DAY', fields: 'impressions,swipes,spend', start_time: localMidnight(tz, 14), end_time: localMidnight(tz, 0),
            });
            for (const ts of r.timeseries_stats || []) {
              for (const d of (ts.timeseries_stat && ts.timeseries_stat.timeseries) || []) {
                const s = d.stats || {};
                out.metrics.push({ object_type: 'campaign', object_id: c.id, date: String(d.start_time).slice(0, 10), account: a.id,
                  metrics: { impressions: s.impressions || 0, swipes: s.swipes || 0, spend: (s.spend || 0) / 1e6 } });
              }
            }
          });
        }
      }
      return out;
    },
  };
};
