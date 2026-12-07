/**
 * ADDITIONAL CHANNELS — Google Business Profile (Business Profile APIs, OAuth 2.0, scope business.manage).
 * Keys: GBP_CLIENT_ID, GBP_CLIENT_SECRET (a Google Cloud OAuth client; may be the same project as Google Ads, but
 * these are separate settings and the Google Ads connection is not used). Google must approve the project for the
 * Business Profile APIs first; when it has, set GBP_API_ACCESS=yes. Redirect to register:
 *   https://<site>/api/crm/additional/oauth/google_business/callback
 * Built: connect, locations, reviews (read + reply), local posts, daily performance (views, calls, website clicks,
 * directions). Reviews and views are never turned into leads.
 */
'use strict';
const TOKEN = 'https://oauth2.googleapis.com/token';
const ACCOUNTS = 'https://mybusinessaccountmanagement.googleapis.com/v1';
const INFO = 'https://mybusinessbusinessinformation.googleapis.com/v1';
const V4 = 'https://mybusiness.googleapis.com/v4';
const PERF = 'https://businessprofileperformance.googleapis.com/v1';
const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const DAILY = ['BUSINESS_IMPRESSIONS_DESKTOP_MAPS', 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
  'BUSINESS_IMPRESSIONS_MOBILE_SEARCH', 'CALL_CLICKS', 'WEBSITE_CLICKS', 'BUSINESS_DIRECTION_REQUESTS'];

module.exports = (P, H) => {
  const tok = (r) => ({ access_token: r.access_token, refresh_token: r.refresh_token, expires_in: r.expires_in, scopes: H.scopes(r.scope) });

  async function locations(token) {
    const acc = await H.get(`${ACCOUNTS}/accounts`, token, { pageSize: '20' });
    const out = [];
    for (const a of (acc.accounts || []).slice(0, 5)) {
      const r = await H.get(`${INFO}/${a.name}/locations`, token, { readMask: 'name,title,storefrontAddress', pageSize: '100' });
      for (const l of r.locations || []) {
        const city = l.storefrontAddress && l.storefrontAddress.locality;
        // accounts/{a}/locations/{l}: the v4 reviews and local posts calls need both parts
        out.push({ kind: 'location', external_id: `${a.name}/${l.name}`, name: city ? `${l.title} (${city})` : l.title, metadata: { account: a.name, account_name: a.accountName || null, location: l.name } });
      }
    }
    return { accounts: acc.accounts || [], locations: out };
  }

  return {
    oauth: {
      pkce: false,
      clientKey: 'GBP_CLIENT_ID',
      scopes: () => ['https://www.googleapis.com/auth/business.manage'],
      authorizeUrl: ({ clientId, redirect, state, scopes }) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: scopes.join(' '), access_type: 'offline', prompt: 'consent', state,
      })}`,
      exchange: async ({ code, redirect }) => tok(await H.form(TOKEN, {
        code, client_id: P.env('GBP_CLIENT_ID'), client_secret: P.env('GBP_CLIENT_SECRET'), redirect_uri: redirect, grant_type: 'authorization_code',
      })),
      refresh: async (refreshToken) => tok(await H.form(TOKEN, {
        refresh_token: refreshToken, client_id: P.env('GBP_CLIENT_ID'), client_secret: P.env('GBP_CLIENT_SECRET'), grant_type: 'refresh_token',
      })),
      profile: async (token) => {
        const { accounts, locations: list } = await locations(token);
        const first = accounts[0] || {};
        return { id: first.name || null, name: first.accountName || (list[0] && list[0].name) || 'Google Business Profile', accounts: list };
      },
    },

    publishFields: { text: true, link: true, image_url: true, max_text: 1500, account_kind: 'location', account_label: 'location', kind: 'local_post' },

    async publish({ token, account, input }) {
      const r = await H.json('POST', `${V4}/${account.external_id}/localPosts`, token, {
        languageCode: 'en', topicType: 'STANDARD', summary: input.text,
        ...(input.link ? { callToAction: { actionType: 'LEARN_MORE', url: input.link } } : {}),
        ...(input.image_url ? { media: [{ mediaFormat: 'PHOTO', sourceUrl: input.image_url }] } : {}),
      });
      return { external_id: r.name, url: r.searchUrl || null };
    },

    async replyReview({ token, review, comment }) {
      await H.json('PUT', `${V4}/${review.external_id}/reply`, token, { comment });
    },

    async sync({ token, caps, accounts }) {
      const out = { posts: [], reviews: [], metrics: [], warnings: [], accounts: null };
      const ok = (c) => caps[c] === 'connected' || caps[c] === 'supported';
      const found = await H.soft(out.warnings, 'Locations', () => locations(token));
      const list = found ? found.locations : accounts.filter((a) => a.kind === 'location');
      if (found) out.accounts = found.locations;

      for (const loc of list.slice(0, 10)) {
        const ext = loc.external_id;
        if (ok('reviews')) {
          await H.soft(out.warnings, `Reviews (${loc.name})`, async () => {
            const r = await H.get(`${V4}/${ext}/reviews`, token, { pageSize: '50' });
            for (const v of r.reviews || []) {
              out.reviews.push({
                external_id: v.name, reviewer_name: (v.reviewer && v.reviewer.displayName) || null, rating: STARS[v.starRating] || null,
                comment: v.comment || null, review_time: v.createTime || null, account: ext,
                reply: v.reviewReply ? v.reviewReply.comment : null, replied_at: v.reviewReply ? v.reviewReply.updateTime : null,
              });
            }
          });
        }
        if (ok('publish')) {
          await H.soft(out.warnings, `Posts (${loc.name})`, async () => {
            const r = await H.get(`${V4}/${ext}/localPosts`, token, { pageSize: '20' });
            for (const p of r.localPosts || []) out.posts.push({ external_id: p.name, kind: 'local_post', body: p.summary || '', url: p.searchUrl || null, published_at: p.createTime, account: ext });
          });
        }
        if (ok('analytics')) {
          await H.soft(out.warnings, `Performance (${loc.name})`, async () => {
            const end = new Date(Date.now() - 86400000);
            const start = new Date(Date.now() - 30 * 86400000);
            const q = new URLSearchParams();
            for (const m of DAILY) q.append('dailyMetrics', m);
            const d = (k, v) => { q.set(`dailyRange.${k}.year`, v.getUTCFullYear()); q.set(`dailyRange.${k}.month`, v.getUTCMonth() + 1); q.set(`dailyRange.${k}.day`, v.getUTCDate()); };
            d('startDate', start); d('endDate', end);
            const locId = ext.split('/').slice(2).join('/');   // locations/{id}
            const r = await H.get(`${PERF}/${locId}:fetchMultiDailyMetricsTimeSeries?${q}`, token);
            const byDay = new Map();
            for (const block of r.multiDailyMetricTimeSeries || []) {
              for (const s of block.dailyMetricTimeSeries || []) {
                for (const v of (s.timeSeries && s.timeSeries.datedValues) || []) {
                  const day = `${v.date.year}-${String(v.date.month).padStart(2, '0')}-${String(v.date.day).padStart(2, '0')}`;
                  const m = byDay.get(day) || {};
                  m[String(s.dailyMetric).toLowerCase()] = Number(v.value || 0);
                  byDay.set(day, m);
                }
              }
            }
            for (const [day, m] of byDay) out.metrics.push({ object_type: 'location', object_id: ext, date: day, metrics: m, account: ext });
          });
        }
      }
      return out;
    },
  };
};
