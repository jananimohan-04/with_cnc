/**
 * ADDITIONAL CHANNELS — X Ads API (ads-api.x.com, version 12).
 * X only accepts OAuth 1.0a for the Ads API, so this is a second, separate sign-in ("Sign in to X Ads") next to the
 * OAuth 2.0 X connection, which it never changes.
 * Keys: X_ADS_CONSUMER_KEY, X_ADS_CONSUMER_SECRET (the API Key and Secret of the X app that X approved for the Ads API),
 * callback to register in that app: https://<site>/api/crm/additional/oauth/x/ads-callback
 * Approval flag: X_ADS_API=yes once X has approved the app (until then everything here shows "approval required").
 * Built: ad accounts, campaigns, daily impressions / clicks / engagements / spend (last 7 days per sync), and pause /
 * start / campaign daily budget, each only after an explicit confirmation in the CRM. Nothing is created here.
 */
'use strict';
const crypto = require('crypto');

const API = 'https://api.x.com';
const ADS = 'https://ads-api.x.com/12';

module.exports = (P) => {
  const consumer = () => ({ key: P.env('X_ADS_CONSUMER_KEY'), secret: P.env('X_ADS_CONSUMER_SECRET') });
  const enc = (s) => encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

  /** OAuth 1.0a HMAC-SHA1 Authorization header (RFC 5849); query parameters are part of the signature. */
  function authHeader(method, url, query, token, extra) {
    const c = consumer();
    const oauth = {
      oauth_consumer_key: c.key, oauth_nonce: crypto.randomBytes(16).toString('hex'), oauth_signature_method: 'HMAC-SHA1',
      oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_version: '1.0',
      ...(token && token.key ? { oauth_token: token.key } : {}), ...(extra || {}),
    };
    const pairs = Object.entries({ ...query, ...oauth }).map(([k, v]) => [enc(k), enc(v)])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    const baseString = [method.toUpperCase(), enc(url), enc(pairs.map(([k, v]) => `${k}=${v}`).join('&'))].join('&');
    const signingKey = `${enc(c.secret)}&${enc((token && token.secret) || '')}`;
    oauth.oauth_signature = crypto.createHmac('sha1', signingKey).update(baseString).digest('base64');
    return `OAuth ${Object.keys(oauth).sort().map((k) => `${enc(k)}="${enc(oauth[k])}"`).join(', ')}`;
  }

  async function request(method, url, query, token, extra) {
    const q = Object.fromEntries(Object.entries(query || {}).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
    const full = Object.keys(q).length ? `${url}?${new URLSearchParams(q)}` : url;
    let response;
    try {
      response = await fetch(full, { method, headers: { Authorization: authHeader(method, url, q, token, extra) }, signal: AbortSignal.timeout(20000) });
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new P.CrmError(504, 'upstream_timeout', 'X did not respond in time.');
      throw new P.CrmError(502, 'upstream_unreachable', 'Could not reach X.');
    }
    const text = await response.text();
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (response.status === 401) {
      // the X Ads sign-in only: the X connection itself stays as it is
      throw new P.CrmError(409, 'ads_sign_in_needed', 'X refused the stored X Ads sign-in. Sign in to X Ads again.');
    }
    if (response.status >= 400) {
      const first = body && Array.isArray(body.errors) && body.errors[0];
      const message = (first && first.message) || (typeof body.raw === 'string' && body.raw.slice(0, 300)) || response.statusText || 'X rejected the request.';
      throw new P.CrmError(502, 'upstream_error', `X Ads: ${message}`, { provider_code: (first && first.code) || null });
    }
    return body;
  }

  /** During the sign-in itself a 401 means the app keys or callback address, not a stored sign-in. */
  const appRefused = (e) => {
    if (e && e.code === 'ads_sign_in_needed') throw new P.CrmError(502, 'upstream_error', 'X refused the X Ads app keys or the callback address. Check X_ADS_CONSUMER_KEY / X_ADS_CONSUMER_SECRET and the callback registered in the X app.');
    throw e;
  };

  const tokenOf = (auth) => {
    if (!auth || !auth.token || !auth.token_secret) throw new P.CrmError(409, 'ads_sign_in_needed', 'Sign in to X Ads first.');
    return { key: auth.token, secret: auth.token_secret };
  };

  /** Report times: midnight in the ad account's own time zone (X counts days in that zone). */
  function localMidnight(tz, daysAgo) {
    const at = new Date(Date.now() - daysAgo * 86400000);
    let zone = tz || 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { zone = 'UTC'; }
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
    const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName');
    const off = name && /GMT([+-]\d{2}:\d{2})/.exec(name.value);
    return { date, iso: `${date}T00:00:00${off ? off[1] : 'Z'}` };
  }

  const accountsOf = async (t) => ((await request('GET', `${ADS}/accounts`, { count: 200 }, t)).data || []).filter((a) => !a.deleted);
  const campaignsOf = async (t, accountId) => ((await request('GET', `${ADS}/accounts/${accountId}/campaigns`, { count: 200 }, t)).data || []).filter((c) => !c.deleted);
  const micro = (v) => (v === null || v === undefined ? null : Number(v) / 1e6);

  return {
    keys: ['X_ADS_CONSUMER_KEY', 'X_ADS_CONSUMER_SECRET'],

    /** The OAuth 1.0a sign-in: request token -> X sign-in page -> access token. */
    signIn: {
      async start({ callback }) {
        const body = await request('POST', `${API}/oauth/request_token`, {}, null, { oauth_callback: callback }).catch(appRefused);
        const r = new URLSearchParams(body.raw || '');
        if (r.get('oauth_callback_confirmed') !== 'true' || !r.get('oauth_token')) throw new P.CrmError(502, 'upstream_error', 'X did not accept the X Ads sign-in request. Check the callback address registered in the X app.');
        return { state: r.get('oauth_token'), secret: r.get('oauth_token_secret'), authorize_url: `${API}/oauth/authorize?${new URLSearchParams({ oauth_token: r.get('oauth_token') })}` };
      },
      async finish({ state, secret, verifier }) {
        const body = await request('POST', `${API}/oauth/access_token`, {}, { key: state, secret }, { oauth_verifier: verifier }).catch(appRefused);
        const r = new URLSearchParams(body.raw || '');
        if (!r.get('oauth_token') || !r.get('oauth_token_secret')) throw new P.CrmError(502, 'upstream_error', 'X did not complete the X Ads sign-in.');
        return { token: r.get('oauth_token'), token_secret: r.get('oauth_token_secret'), user_id: r.get('user_id'), screen_name: r.get('screen_name') };
      },
    },

    async list({ adsAuth }) {
      const t = tokenOf(adsAuth);
      const accounts = await accountsOf(t);
      const campaigns = [];
      for (const a of accounts.slice(0, 10)) {
        for (const c of await campaignsOf(t, a.id)) {
          campaigns.push({
            id: c.id, account_id: a.id, account_name: a.name, name: c.name, status: c.entity_status, objective: null,
            daily_budget: micro(c.daily_budget_amount_local_micro), currency: c.currency || null,
          });
        }
      }
      return { accounts: accounts.map((a) => ({ id: a.id, name: a.name, currency: null, status: a.approval_status || null })), campaigns };
    },

    async update({ adsAuth, accountId, campaignId, action, budget }) {
      const t = tokenOf(adsAuth);
      const cur = (await request('GET', `${ADS}/accounts/${accountId}/campaigns/${campaignId}`, {}, t)).data;
      if (!cur || cur.deleted) throw new P.CrmError(404, 'not_found', 'Campaign not found in that ad account.');
      const q = {};
      if (action === 'pause') q.entity_status = 'PAUSED';
      if (action === 'activate') q.entity_status = 'ACTIVE';
      if (action === 'budget') {
        if (cur.daily_budget_amount_local_micro === null || cur.daily_budget_amount_local_micro === undefined) {
          throw new P.CrmError(422, 'validation_error', 'This campaign has no campaign daily budget: its budgets are set on its ad groups in X Ads Manager.');
        }
        q.daily_budget_amount_local_micro = Math.round(budget * 1e6);
      }
      return (await request('PUT', `${ADS}/accounts/${accountId}/campaigns/${campaignId}`, q, t)).data || null;
    },

    /** Daily campaign figures for the last 7 days (the most X returns per day-by-day request). */
    async stats({ adsAuth, warnings, soft }) {
      const t = tokenOf(adsAuth);
      const metrics = [];
      const accounts = await soft(warnings, 'X Ads accounts', () => accountsOf(t)) || [];
      for (const a of accounts.slice(0, 5)) {
        const list = (await soft(warnings, `X Ads campaigns (${a.name})`, () => campaignsOf(t, a.id)) || []).slice(0, 40);
        const from = localMidnight(a.timezone, 7);
        const to = localMidnight(a.timezone, 0);
        for (let i = 0; i < list.length; i += 20) {
          const ids = list.slice(i, i + 20).map((c) => c.id);
          const r = await soft(warnings, `X Ads results (${a.name})`, () => request('GET', `${ADS}/stats/accounts/${a.id}`, {
            entity: 'CAMPAIGN', entity_ids: ids.join(','), start_time: from.iso, end_time: to.iso,
            granularity: 'DAY', placement: 'ALL_ON_TWITTER', metric_groups: 'ENGAGEMENT,BILLING',
          }, t));
          for (const row of (r && r.data) || []) {
            const m = ((row.id_data || [])[0] || {}).metrics || {};
            const days = Array.isArray(m.impressions) ? m.impressions.length : 0;
            for (let d = 0; d < days; d += 1) {
              const date = new Date(Date.parse(`${from.date}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
              const at = (k) => (Array.isArray(m[k]) ? Number(m[k][d]) || 0 : 0);
              const day = { impressions: at('impressions'), clicks: at('clicks'), engagements: at('engagements'), spend: at('billed_charge_local_micro') / 1e6 };
              if (day.impressions || day.clicks || day.engagements || day.spend) metrics.push({ object_type: 'campaign', object_id: row.id, date, metrics: day });
            }
          }
        }
      }
      return metrics;
    },

    _test: { authHeader, enc },
  };
};
