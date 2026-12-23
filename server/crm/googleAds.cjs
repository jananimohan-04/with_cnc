/**
 * Leads CRM → Campaign Manager: Google Ads (including YouTube campaigns) through the official Google Ads API (REST).
 * The OAuth handshake is the shared one in routes.cjs (provider 'google_ads', providers.cjs). This adapter adds:
 *
 * Signed in (Authorization: Bearer <BI token>):
 *   GET  /api/crm/companies/:companyId/google-ads/customers            the Google Ads accounts the sign-in can open
 *   POST /api/crm/companies/:companyId/google-ads/customers/select     { customer_id } the account the CRM reports on
 *   POST /api/crm/companies/:companyId/google-ads/sync                 campaigns, ad groups and daily cost / clicks / conversions
 *   POST /api/crm/companies/:companyId/google-ads/campaigns/:id/status { status: ENABLED|PAUSED, confirm: true }
 *   POST /api/crm/companies/:companyId/google-ads/campaigns/:id/budget { amount, confirm: true }  daily budget
 *   POST /api/crm/companies/:companyId/google-ads/geo-suggest          { query, country_code } cities / regions to target
 *   POST /api/crm/companies/:companyId/google-ads/publish              new Search campaign (one atomic request: budget,
 *                                                                      campaign, locations, languages, ad group, responsive
 *                                                                      search ad, keywords — all made, or nothing)
 * Public (Google calls it):
 *   POST /api/crm/webhooks/google-ads/:companyId                       lead form extension webhook (google_key checked)
 *
 * Every number shown comes from Google's own reports; a change shows only after Google answers with success.
 */
'use strict';
const crypto = require('crypto');

const SYNC_ROLES = ['owner', 'admin', 'marketing'];   // Marketing Manager; publishing stays with owners / admins
const PUBLISH_ROLES = ['owner', 'admin'];
const ADS = 'https://googleads.googleapis.com';
const digits = (v) => String(v || '').replace(/\D/g, '');

module.exports = function mountGoogleAds(app, h) {
  const { db, P, CrmError, caller, findConnection, decryptToken, logEvent, send, storeLead, attribution, locationOf } = h;
  const base = '/api/crm/companies/:companyId/google-ads';
  const need = (ok, message) => { if (!ok) throw new CrmError(422, 'validation_error', message); };

  async function session(companyId) {
    const p = P.getProvider('google_ads');
    const missing = p.missing();
    if (missing.length) throw new CrmError(503, 'integration_not_configured', `Google Ads is not configured on this server: add ${missing.map((m) => m.key).join(', ')}.`);
    const conn = await findConnection(companyId, 'google_ads', 'id, status, refresh_token, ad_account_id, settings');
    if (!conn || !conn.refresh_token) throw new CrmError(409, 'not_connected', 'Google Ads is not connected. Connect it in Integrations first.');
    const refresh = decryptToken(conn.refresh_token);
    let access;
    try { access = await p.refresh(refresh); } catch (e) {
      await db().from('crm_social_connections').update({ status: 'expired', last_error: e.message, last_error_at: new Date().toISOString() }).eq('id', conn.id);
      throw new CrmError(401, 'token_expired', 'Google no longer accepts the saved sign-in. Reconnect Google Ads in Integrations.');
    }
    return { conn, access };
  }

  /** One Google Ads REST call; Google's error is turned into a plain message. */
  async function ads(access, method, path, body, loginCustomerId) {
    const headers = { Authorization: `Bearer ${access}`, 'developer-token': P.env('GOOGLE_ADS_DEVELOPER_TOKEN'), 'Content-Type': 'application/json' };
    const login = digits(loginCustomerId || P.env('GOOGLE_ADS_LOGIN_CUSTOMER_ID'));
    if (login) headers['login-customer-id'] = login;
    let r;
    try {
      r = await fetch(`${ADS}/${P.GOOGLE_ADS_VERSION()}/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
    } catch (e) {
      throw new CrmError(504, 'upstream_timeout', 'Google Ads did not respond in time.');
    }
    const text = await r.text();
    let json = null;
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text.slice(0, 500) }; }
    if (!r.ok) {
      const err = Array.isArray(json) ? json[0] && json[0].error : json.error;
      const detail = err && err.details && err.details[0] && err.details[0].errors && err.details[0].errors[0];
      const msg = (detail && detail.message) || (err && err.message) || `Google Ads answered ${r.status}.`;
      const code = detail && detail.errorCode ? Object.values(detail.errorCode)[0] : (err && err.status);
      if (code === 'DEVELOPER_TOKEN_NOT_APPROVED' || /developer token.*(test|approved)/i.test(msg)) {
        throw new CrmError(403, 'permission_required', 'The Google Ads developer token is only approved for test accounts. Apply for Basic access in the API Center, or connect a test account.', { provider_code: code });
      }
      if (code === 'USER_PERMISSION_DENIED' || r.status === 403) {
        throw new CrmError(403, 'permission_required', `Google Ads refused: ${msg} (if the account is under a manager account, set GOOGLE_ADS_LOGIN_CUSTOMER_ID).`, { provider_code: code });
      }
      throw new CrmError(502, 'upstream_error', `Google Ads: ${msg}`, { status: r.status, provider_code: code });
    }
    return json;
  }

  /** GAQL search over every page (searchStream answers with an array of batches). */
  async function gaql(access, customerId, query, login) {
    const batches = await ads(access, 'POST', `customers/${digits(customerId)}/googleAds:searchStream`, { query }, login);
    return (Array.isArray(batches) ? batches : [batches]).flatMap((b) => b.results || []);
  }

  async function selectedCustomer(companyId) {
    const { data } = await db().from('crm_ad_accounts').select('id, external_id, currency, raw').eq('company_id', companyId).eq('provider', 'google_ads').eq('is_selected', true).limit(1);
    return data && data[0];
  }

  // ---------------------------------------------------------------- customers
  app.get(`${base}/customers`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const { conn, access } = await session(me.companyId);
      const list = await ads(access, 'GET', 'customers:listAccessibleCustomers');
      const out = [];
      for (const rn of (list.resourceNames || []).slice(0, 50)) {
        const id = digits(rn);
        try {
          const rows = await gaql(access, id, 'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager, customer.status FROM customer LIMIT 1', id);
          const c = rows[0] && rows[0].customer;
          if (!c) continue;
          out.push({ id, name: c.descriptiveName || id, currency: c.currencyCode, timezone: c.timeZone, manager: !!c.manager, status: c.status });
          const r = await db().from('crm_ad_accounts').upsert({
            company_id: me.companyId, connection_id: conn.id, provider: 'google_ads', kind: 'customer', external_id: id,
            name: c.descriptiveName || id, currency: c.currencyCode || null, timezone: c.timeZone || null, status: c.status || null, raw: { manager: !!c.manager },
          }, { onConflict: 'company_id,provider,kind,external_id' });
          if (r.error) throw r.error;
        } catch (e) {
          out.push({ id, name: id, error: e.message });
        }
      }
      res.json({ customers: out });
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/customers/select`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const id = digits(req.body && req.body.customer_id);
      need(id.length >= 6, 'Choose a Google Ads account.');
      let r = await db().from('crm_ad_accounts').update({ is_selected: false }).eq('company_id', me.companyId).eq('provider', 'google_ads');
      if (r.error) throw r.error;
      r = await db().from('crm_ad_accounts').update({ is_selected: true }).eq('company_id', me.companyId).eq('provider', 'google_ads').eq('external_id', id).select('id, name');
      if (r.error) throw r.error;
      if (!r.data.length) throw new CrmError(404, 'not_found', 'List the accounts first, then choose one.');
      await db().from('crm_social_connections').update({ ad_account_id: id, external_account_id: id, external_account_name: r.data[0].name }).eq('company_id', me.companyId).eq('provider', 'google_ads');
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  // ---------------------------------------------------------------- sync (reporting)
  async function upsertBy(table, companyId, externalId, row) {
    const { data, error } = await db().from(table).select('id').eq('company_id', companyId).eq('provider', 'google_ads').eq('external_id', externalId).limit(1);
    if (error) throw error;
    if (data && data.length) { const r = await db().from(table).update(row).eq('id', data[0].id); if (r.error) throw r.error; return data[0].id; }
    const r = await db().from(table).insert({ ...row, company_id: companyId, provider: 'google_ads', external_id: externalId }).select('id');
    if (r.error) throw r.error;
    return r.data[0].id;
  }

  app.post(`${base}/sync`, async (req, res) => {
    const started = Date.now();
    let me;
    try {
      me = await caller(req, SYNC_ROLES);
      const { access } = await session(me.companyId);
      const cust = await selectedCustomer(me.companyId);
      if (!cust) throw new CrmError(422, 'validation_error', 'Choose which Google Ads account the CRM reports on first.');
      const cid = cust.external_id;
      const login = cust.raw && cust.raw.manager ? cid : undefined;
      const days = Math.min(90, Math.max(1, parseInt((req.body && req.body.days) || '30', 10) || 30));
      const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
      const until = new Date().toISOString().slice(0, 10);
      const counts = { campaigns: 0, ad_groups: 0, metric_days: 0 };

      const camps = await gaql(access, cid, `SELECT campaign.id, campaign.name, campaign.status, campaign.serving_status, campaign.advertising_channel_type,
        campaign.start_date, campaign.end_date, campaign_budget.id, campaign_budget.amount_micros, campaign_budget.total_amount_micros
        FROM campaign WHERE campaign.status != 'REMOVED'`, login);
      const byId = new Map();
      for (const r of camps) {
        const c = r.campaign;
        const b = r.campaignBudget || {};
        const id = await upsertBy('crm_campaigns', me.companyId, String(c.id), {
          ad_account_id: cust.id, name: c.name, objective: c.advertisingChannelType || null, status: c.status, effective_status: c.servingStatus || null,
          daily_budget: b.amountMicros ? Number(b.amountMicros) / 1e6 : null, lifetime_budget: b.totalAmountMicros ? Number(b.totalAmountMicros) / 1e6 : null,
          currency: cust.currency, start_time: c.startDate ? `${c.startDate}T00:00:00Z` : null, stop_time: c.endDate && c.endDate < '2037-12-30' ? `${c.endDate}T23:59:59Z` : null,
          draft: b.id ? { budget_resource: `customers/${cid}/campaignBudgets/${b.id}` } : null,
          last_synced_at: new Date().toISOString(), last_error: null,
        });
        byId.set(String(c.id), id);
        counts.campaigns++;
      }
      const groups = await gaql(access, cid, `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.type, campaign.id FROM ad_group WHERE ad_group.status != 'REMOVED'`, login);
      // the keywords of each ad group, so the CRM shows what the ads target (they were lost on every sync before)
      const words = new Map();
      try {
        const kw = await gaql(access, cid, `SELECT ad_group.id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.negative
          FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED'`, login);
        for (const r of kw) {
          const k = r.adGroupCriterion && r.adGroupCriterion.keyword;
          if (!k || !k.text) continue;
          const g = words.get(String(r.adGroup.id)) || { keywords: [], negative_keywords: [], match_types: new Set() };
          if (r.adGroupCriterion.negative) g.negative_keywords.push(k.text);
          else { g.keywords.push(k.text); if (k.matchType) g.match_types.add(k.matchType); }
          words.set(String(r.adGroup.id), g);
        }
      } catch (_e) { /* keywords are extra; the sync goes on without them */ }
      for (const r of groups) {
        const cu = byId.get(String(r.campaign.id));
        if (!cu) continue;
        const w = words.get(String(r.adGroup.id));
        const targeting = { type: r.adGroup.type, ...(w ? { keywords: w.keywords, negative_keywords: w.negative_keywords, match_type: [...w.match_types].join(', ') || undefined } : {}) };
        await upsertBy('crm_ad_sets', me.companyId, String(r.adGroup.id), { campaign_id: cu, name: r.adGroup.name, status: r.adGroup.status, targeting });
        counts.ad_groups++;
      }
      const daily = await gaql(access, cid, `SELECT campaign.id, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions
        FROM campaign WHERE segments.date BETWEEN '${since}' AND '${until}'`, login);
      const rows = [];
      for (const r of daily) {
        const cu = byId.get(String(r.campaign.id));
        if (!cu) continue;
        rows.push({
          company_id: me.companyId, campaign_id: cu, provider: 'google_ads', day: r.segments.date,
          spend: Math.round(Number(r.metrics.costMicros || 0) / 1e4) / 100, currency: cust.currency,
          impressions: Number(r.metrics.impressions || 0), clicks: Number(r.metrics.clicks || 0), reach: null,
          platform_leads: Math.round(Number(r.metrics.conversions || 0)), synced_at: new Date().toISOString(),
        });
      }
      for (let k = 0; k < rows.length; k += 500) {
        const r = await db().from('crm_campaign_metrics_daily').upsert(rows.slice(k, k + 500), { onConflict: 'campaign_id,day' });
        if (r.error) throw r.error;
      }
      counts.metric_days = rows.length;
      await db().from('crm_social_connections').update({ last_sync_at: new Date().toISOString(), last_sync_status: 'success' }).eq('company_id', me.companyId).eq('provider', 'google_ads');
      await logEvent(me.companyId, 'google_ads', 'ads_synced', `Google Ads sync: ${counts.campaigns} campaigns, ${counts.ad_groups} ad groups, ${counts.metric_days} campaign-days.`, { createdBy: me.userId, durationMs: Date.now() - started, payload: counts });
      res.json({ ok: true, ...counts, messages: ['Conversions are what Google Ads counts as conversions; CRM leads are counted separately.'] });
    } catch (e) {
      if (me) await logEvent(me.companyId, 'google_ads', 'ads_sync_failed', e.message || String(e), { level: 'error', createdBy: me.userId });
      send(res, e);
    }
  });

  // ---------------------------------------------------------------- pause / resume and budget
  async function campaignRow(companyId, id) {
    const { data, error } = await db().from('crm_campaigns').select('*').eq('company_id', companyId).eq('provider', 'google_ads').eq('id', id).limit(1);
    if (error) throw error;
    if (!data || !data.length) throw new CrmError(404, 'not_found', 'Campaign not found.');
    return data[0];
  }
  function customerOf(row) { return digits(String((row.draft && row.draft.budget_resource) || '').split('/')[1]); }

  app.post(`${base}/campaigns/:id/status`, async (req, res) => {
    try {
      const me = await caller(req, PUBLISH_ROLES);
      need(req.body && req.body.confirm === true, 'Confirm the change first (confirm: true).');
      const status = String(req.body.status || '');
      need(['ENABLED', 'PAUSED'].includes(status), 'Status must be ENABLED or PAUSED.');
      const row = await campaignRow(me.companyId, req.params.id);
      const cust = await selectedCustomer(me.companyId);
      const cid = customerOf(row) || (cust && cust.external_id);
      need(cid, 'Sync the account first.');
      const { access } = await session(me.companyId);
      const login = cust && cust.raw && cust.raw.manager ? cid : undefined;
      await ads(access, 'POST', `customers/${cid}/campaigns:mutate`, { operations: [{ update: { resourceName: `customers/${cid}/campaigns/${row.external_id}`, status }, updateMask: 'status' }] }, login);
      const back = (await gaql(access, cid, `SELECT campaign.status, campaign.serving_status FROM campaign WHERE campaign.id = ${digits(row.external_id)}`, login))[0];
      const r = await db().from('crm_campaigns').update({ status: back.campaign.status, effective_status: back.campaign.servingStatus || null, last_synced_at: new Date().toISOString() }).eq('id', row.id);
      if (r.error) throw r.error;
      await logEvent(me.companyId, 'google_ads', status === 'PAUSED' ? 'ad_paused' : 'ad_resumed', `${row.name}: ${back.campaign.status} (confirmed by Google).`, { createdBy: me.userId });
      res.json({ ok: true, status: back.campaign.status, effective_status: back.campaign.servingStatus || null });
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/campaigns/:id/budget`, async (req, res) => {
    try {
      const me = await caller(req, PUBLISH_ROLES);
      need(req.body && req.body.confirm === true, 'Confirm the change first (confirm: true).');
      const amount = Number(req.body.amount);
      need(Number.isFinite(amount) && amount > 0, 'The budget must be more than 0.');
      const row = await campaignRow(me.companyId, req.params.id);
      const budget = row.draft && row.draft.budget_resource;
      need(budget, 'This campaign has no budget Google reported. Sync first.');
      const cid = customerOf(row);
      const cust = await selectedCustomer(me.companyId);
      const login = cust && cust.raw && cust.raw.manager ? cid : undefined;
      const { access } = await session(me.companyId);
      // Google needs whole micros in steps of 10,000 (one cent)
      const micros = String(Math.round(amount * 100) * 10000);
      await ads(access, 'POST', `customers/${cid}/campaignBudgets:mutate`, { operations: [{ update: { resourceName: budget, amountMicros: micros }, updateMask: 'amount_micros' }] }, login);
      const back = (await gaql(access, cid, `SELECT campaign_budget.amount_micros FROM campaign_budget WHERE campaign_budget.resource_name = '${budget}'`, login))[0];
      const daily = back && back.campaignBudget ? Number(back.campaignBudget.amountMicros) / 1e6 : null;
      const r = await db().from('crm_campaigns').update({ daily_budget: daily }).eq('id', row.id);
      if (r.error) throw r.error;
      await logEvent(me.companyId, 'google_ads', 'budget_changed', `${row.name}: daily budget ${daily} ${row.currency || ''} (confirmed by Google).`, { createdBy: me.userId });
      res.json({ ok: true, daily_budget: daily });
    } catch (e) { send(res, e); }
  });

  // ---------------------------------------------------------------- new Search campaign
  const BIDDING = {
    MAXIMIZE_CONVERSIONS: () => ({ maximizeConversions: {} }),
    MAXIMIZE_CLICKS: () => ({ targetSpend: {} }),
    MANUAL_CPC: () => ({ manualCpc: {} }),
  };
  const micros = (amount) => String(Math.round(Number(amount) * 100) * 10000);   // whole cents, as Google requires
  const quote = (v) => `'${String(v).replace(/[^A-Za-z0-9_-]/g, '')}'`;

  app.post(`${base}/geo-suggest`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES.concat(PUBLISH_ROLES));
      const q = String((req.body && req.body.query) || '').trim().slice(0, 80);
      need(q.length >= 2, 'Type at least two letters.');
      const { access } = await session(me.companyId);
      const r = await ads(access, 'POST', 'geoTargetConstants:suggest', {
        locale: 'en', countryCode: String((req.body && req.body.country_code) || '').toUpperCase().slice(0, 2) || undefined,
        locationNames: { names: [q] },
      });
      res.json({
        places: (r.geoTargetConstantSuggestions || []).slice(0, 15).map((x) => x.geoTargetConstant).filter(Boolean)
          .map((g) => ({ id: g.resourceName, name: g.canonicalName || g.name, type: g.targetType, country: g.countryCode })),
      });
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/publish`, async (req, res) => {
    let me;
    const b = req.body || {};
    const draftId = b.draft_id || null;
    try {
      me = await caller(req, PUBLISH_ROLES);
      need(b.confirm === true, 'Confirm the campaign first (confirm: true).');
      const cust = await selectedCustomer(me.companyId);
      need(cust, 'Choose the Google Ads account first (Choose account on the Campaign Manager).');
      const cid = digits(cust.external_id);
      const login = cust.raw && cust.raw.manager ? cid : undefined;

      const name = String(b.name || '').trim();
      need(name && name.length <= 255, 'Give the campaign a name.');
      const budget = Number(b.daily_budget);
      need(Number.isFinite(budget) && budget > 0, 'Give a daily budget of more than 0.');
      const bidding = BIDDING[b.bidding] ? b.bidding : 'MAXIMIZE_CONVERSIONS';
      const maxCpc = Number(b.max_cpc);
      need(bidding !== 'MANUAL_CPC' || (Number.isFinite(maxCpc) && maxCpc > 0), 'Manual bidding needs a maximum cost per click.');
      const finalUrl = String(b.final_url || '').trim();
      need(/^https?:\/\/[^\s]+\.[^\s]+/i.test(finalUrl), 'Give the landing page link (https://...).');
      const clean = (list) => (Array.isArray(list) ? list : []).map((x) => String(x || '').trim()).filter(Boolean);
      const headlines = [...new Set(clean(b.headlines))];
      const descriptions = [...new Set(clean(b.descriptions))];
      need(headlines.length >= 3 && headlines.length <= 15, 'Write 3 to 15 different headlines.');
      need(headlines.every((x) => x.length <= 30), 'Each headline can have up to 30 characters.');
      need(descriptions.length >= 2 && descriptions.length <= 4, 'Write 2 to 4 different descriptions.');
      need(descriptions.every((x) => x.length <= 90), 'Each description can have up to 90 characters.');
      const matchType = ['BROAD', 'PHRASE', 'EXACT'].includes(b.match_type) ? b.match_type : 'PHRASE';
      const keywords = [...new Set(clean(b.keywords).map((k) => k.replace(/^["[]+|["\]]+$/g, '').trim().toLowerCase()).filter(Boolean))];
      need(keywords.length >= 1 && keywords.length <= 200, 'Add at least one keyword.');
      need(keywords.every((k) => k.length <= 80 && k.split(/\s+/).length <= 10), 'A keyword can have up to 80 characters and 10 words.');
      const path1 = String(b.path1 || '').trim().slice(0, 15);
      const path2 = path1 ? String(b.path2 || '').trim().slice(0, 15) : '';
      const places = clean(b.locations).filter((x) => /^geoTargetConstants\/\d+$/.test(x));
      const countries = clean(b.countries).map((c) => c.toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
      need(places.length || countries.length, 'Choose at least one country or city.');
      const langCodes = clean(b.languages).map((c) => c.toLowerCase()).filter((c) => /^[a-z]{2,3}(_[a-z]{2})?$/.test(c));

      const { access } = await session(me.companyId);
      // countries and languages by their codes, as Google lists them (no guessed ids)
      const geo = [...places];
      if (countries.length) {
        const rows = await gaql(access, cid, `SELECT geo_target_constant.resource_name, geo_target_constant.country_code FROM geo_target_constant
          WHERE geo_target_constant.target_type = 'Country' AND geo_target_constant.country_code IN (${countries.map(quote).join(', ')})`, login);
        for (const r of rows) geo.push(r.geoTargetConstant.resourceName);
        need(rows.length === countries.length, 'Google does not know one of the chosen countries.');
      }
      let langs = [];
      if (langCodes.length) {
        const rows = await gaql(access, cid, `SELECT language_constant.resource_name, language_constant.code FROM language_constant
          WHERE language_constant.code IN (${langCodes.map(quote).join(', ')})`, login);
        langs = rows.map((r) => r.languageConstant.resourceName);
      }

      const C = `customers/${cid}`;
      const camp = `${C}/campaigns/-2`;
      const group = `${C}/adGroups/-3`;
      const ops = [
        { campaignBudgetOperation: { create: { resourceName: `${C}/campaignBudgets/-1`, name: `${name} — daily budget ${Date.now()}`, amountMicros: micros(budget), deliveryMethod: 'STANDARD', explicitlyShared: false } } },
        { campaignOperation: { create: {
          resourceName: camp, name, status: b.start_active === true ? 'ENABLED' : 'PAUSED', advertisingChannelType: 'SEARCH',
          campaignBudget: `${C}/campaignBudgets/-1`, ...BIDDING[bidding](),
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: b.search_partners === true, targetContentNetwork: false, targetPartnerSearchNetwork: false },
          containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
        } } },
        ...geo.map((g) => ({ campaignCriterionOperation: { create: { campaign: camp, location: { geoTargetConstant: g } } } })),
        ...langs.map((l) => ({ campaignCriterionOperation: { create: { campaign: camp, language: { languageConstant: l } } } })),
        { adGroupOperation: { create: {
          resourceName: group, campaign: camp, name: String(b.ad_group_name || '').trim() || `${name} — ad group`, status: 'ENABLED', type: 'SEARCH_STANDARD',
          ...(bidding === 'MANUAL_CPC' ? { cpcBidMicros: micros(maxCpc) } : {}),
        } } },
        { adGroupAdOperation: { create: { adGroup: group, status: 'ENABLED', ad: {
          finalUrls: [finalUrl],
          responsiveSearchAd: { headlines: headlines.map((text) => ({ text })), descriptions: descriptions.map((text) => ({ text })), ...(path1 ? { path1 } : {}), ...(path2 ? { path2 } : {}) },
        } } } },
        ...keywords.map((text) => ({ adGroupCriterionOperation: { create: { adGroup: group, status: 'ENABLED', keyword: { text, matchType } } } })),
      ];
      let made;
      try { made = await ads(access, 'POST', `${C}/googleAds:mutate`, { mutateOperations: ops }, login); }
      catch (e) { e.message = `${e.message} Nothing was created in Google Ads.`; throw e; }
      const results = made.mutateOperationResponses || [];
      const campRn = results[1] && results[1].campaignResult && results[1].campaignResult.resourceName;
      if (!campRn) throw new CrmError(502, 'upstream_error', 'Google did not confirm the campaign.');
      const campaignId = campRn.split('/').pop();

      // what Google now has
      const back = (await gaql(access, cid, `SELECT campaign.id, campaign.name, campaign.status, campaign.serving_status, campaign.advertising_channel_type,
        campaign_budget.id, campaign_budget.amount_micros FROM campaign WHERE campaign.id = ${digits(campaignId)}`, login))[0];
      const row = {
        ad_account_id: cust.id, name: back.campaign.name, objective: back.campaign.advertisingChannelType || 'SEARCH', status: back.campaign.status,
        effective_status: back.campaign.servingStatus || null, daily_budget: Number(back.campaignBudget.amountMicros) / 1e6, lifetime_budget: null,
        currency: cust.currency, draft: { budget_resource: `${C}/campaignBudgets/${back.campaignBudget.id}` },
        last_synced_at: new Date().toISOString(), last_error: null, created_by: me.userId,
      };
      let uuid = null;
      if (draftId) {
        const r = await db().from('crm_campaigns').update({ ...row, external_id: String(back.campaign.id) }).eq('id', draftId).eq('company_id', me.companyId).is('external_id', null).select('id');
        if (r.error) throw r.error;
        uuid = r.data && r.data[0] ? r.data[0].id : null;
      }
      if (!uuid) uuid = await upsertBy('crm_campaigns', me.companyId, String(back.campaign.id), row);
      const groupRes = results.find((x) => x.adGroupResult);
      const adRes = results.find((x) => x.adGroupAdResult);
      const setUuid = groupRes ? await upsertBy('crm_ad_sets', me.companyId, groupRes.adGroupResult.resourceName.split('/').pop(), {
        campaign_id: uuid, name: String(b.ad_group_name || '').trim() || `${name} — ad group`, status: 'ENABLED', targeting: { type: 'SEARCH_STANDARD', keywords, match_type: matchType },
      }) : null;
      if (adRes) {
        await upsertBy('crm_ads', me.companyId, adRes.adGroupAdResult.resourceName.split('~').pop(), {
          campaign_id: uuid, ad_set_id: setUuid, name: headlines[0], status: 'ENABLED', creative: { headlines, descriptions, final_url: finalUrl, path1, path2 },
        });
      }
      await logEvent(me.companyId, 'google_ads', 'campaign_published', `Campaign "${back.campaign.name}" created in Google Ads (${back.campaign.status}).`, { createdBy: me.userId, payload: { campaign_id: campaignId, keywords: keywords.length } });
      res.json({ ok: true, campaign: { id: uuid, external_id: String(back.campaign.id), status: back.campaign.status, effective_status: back.campaign.servingStatus || null } });
    } catch (e) {
      if (me) {
        await logEvent(me.companyId, 'google_ads', 'campaign_publish_failed', e.message || String(e), { level: 'error', createdBy: me.userId });
        if (draftId) await db().from('crm_campaigns').update({ last_error: String(e.message || e).slice(0, 1000) }).eq('id', draftId).eq('company_id', me.companyId);
      }
      send(res, e);
    }
  });

  // ---------------------------------------------------------------- lead form webhook
  app.post('/api/crm/webhooks/google-ads/:companyId', async (req, res) => {
    const companyId = String(req.params.companyId || '');
    try {
      if (!db()) return res.status(503).json({ error: 'unavailable' });
      const payload = req.body && typeof req.body === 'object' ? req.body : {};
      const conn = await findConnection(companyId, 'google_ads', 'id, settings').catch(() => null);
      // the company's own key; the server-wide GOOGLE_ADS_WEBHOOK_KEY only for a company that has none of its own yet
      const own = conn && conn.settings && conn.settings.webhook_key;
      const keys = [own || P.env('GOOGLE_ADS_WEBHOOK_KEY')].filter(Boolean);
      const given = String(payload.google_key || '');
      if (!given || !keys.some((k) => P.safeEqual(k, given))) {
        await logEvent(companyId, 'google_ads', 'webhook_rejected', 'A Google Ads lead arrived with a wrong or missing key and was refused.', { level: 'warn' });
        return res.status(403).json({ error: 'invalid key' });
      }
      if (payload.is_test) {
        await logEvent(companyId, 'google_ads', 'test_lead_received', `Google Ads test lead received (form ${payload.form_id || '?'}); the webhook works. Test leads are not added to Leads.`, { connectionId: conn && conn.id });
        return res.status(200).json({});
      }
      const m = P.googleToLead(payload);
      if (!m) return res.status(200).json({});
      m.campaign = payload.campaign_id ? `google:${payload.campaign_id}` : null;
      const row = P.leadRow(companyId, 'google_ads', m);
      row._attribution = attribution({
        platform_account_id: payload.customer_id ? String(payload.customer_id) : null,
        campaign_id: payload.campaign_id ? String(payload.campaign_id) : null,
        ad_set_id: payload.adgroup_id ? String(payload.adgroup_id) : null,
        ad_id: payload.creative_id ? String(payload.creative_id) : null,
        form_id: payload.form_id ? String(payload.form_id) : null,
        lead_received_at: payload.lead_submit_time || new Date().toISOString(),
        location: locationOf({ city: m.extra.city, state: m.extra.region, country: m.extra.country }),
        utm: payload.gcl_id ? { gclid: String(payload.gcl_id) } : null,
      });
      const r = await storeLead(row);
      if (r.outcome === 'failed') {
        await logEvent(companyId, 'google_ads', 'lead_failed', `A Google Ads lead could not be stored: ${r.error}`, { level: 'error', connectionId: conn && conn.id });
        return res.status(500).json({ error: 'not stored' });   // Google retries
      }
      if (r.outcome === 'created') await logEvent(companyId, 'google_ads', 'lead_received', `Google Ads lead from ${m.full_name || m.email || m.phone}.`, { connectionId: conn && conn.id });
      res.status(200).json({});
    } catch (e) { send(res, e); }
  });

  /** The company's lead form webhook key (made once, shown once) for the Integrations card. */
  async function webhookDetails(companyId, canManage) {
    const conn = await findConnection(companyId, 'google_ads', 'id, settings');
    if (!conn) return { endpoint_url: P.googleAdsWebhookUrl(companyId), signing_secret: null, has_secret: !!P.env('GOOGLE_ADS_WEBHOOK_KEY'), instructions: 'Connect Google Ads first; a webhook key for your lead forms is made then.' };
    let key = conn.settings && conn.settings.webhook_key;
    let fresh = false;
    // shown only once, so only someone who manages integrations may be the one to see it
    if (!key && !canManage) {
      return { endpoint_url: P.googleAdsWebhookUrl(companyId), signing_secret: null, has_secret: false, instructions: 'An owner, admin or marketing person sees the webhook key the first time they open this page.' };
    }
    if (!key) {
      key = 'gak_' + crypto.randomBytes(24).toString('base64url');
      const r = await db().from('crm_social_connections').update({ settings: { ...(conn.settings || {}), webhook_key: key } }).eq('id', conn.id);
      if (r.error) throw r.error;
      fresh = true;
    }
    return {
      endpoint_url: P.googleAdsWebhookUrl(companyId),
      signing_secret: fresh ? key : null,
      has_secret: true,
      instructions: 'In Google Ads open the lead form asset → Export leads from Google Ads → Other data integration options → Webhook. Paste the web address and the key, then press Send test data: a test lead shows in the activity log below.',
    };
  }
  return { webhookDetails };
};
