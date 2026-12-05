/**
 * Leads CRM → Campaign Manager: LinkedIn campaigns through the LinkedIn Marketing (Advertising) API.
 * Needs the "Advertising API" product approved for the LinkedIn app and the connection made with r_ads,
 * r_ads_reporting and rw_ads (asked for once LINKEDIN_ADS_API = yes is saved on the Integrations page).
 *
 *   GET  /api/crm/companies/:companyId/linkedin-ads/accounts              ad accounts the sign-in can use
 *   POST /api/crm/companies/:companyId/linkedin-ads/accounts/select       { account_id }
 *   POST /api/crm/companies/:companyId/linkedin-ads/sync                  campaigns + 30 days of daily cost / impressions / clicks / leads
 *   POST /api/crm/companies/:companyId/linkedin-ads/campaigns/:id/status  { status: ACTIVE|PAUSED, confirm: true }
 *   POST /api/crm/companies/:companyId/linkedin-ads/campaigns/:id/budget  { amount, confirm: true }  daily budget
 *   GET  /api/crm/companies/:companyId/linkedin-ads/setup                 campaign groups, Pages you administer, lead forms
 *   GET  /api/crm/companies/:companyId/linkedin-ads/geo?q=                locations to target
 *   POST /api/crm/companies/:companyId/linkedin-ads/publish               campaign group -> campaign -> image -> sponsored-only
 *                                                                         post -> creative; made paused unless asked to start
 *
 * LinkedIn's structure stays its own (campaign groups → campaigns → creatives); it is not forced into Meta's shape.
 */
'use strict';

const SYNC_ROLES = ['owner', 'admin', 'marketing'];   // Marketing Manager; publishing stays with owners / admins
const PUBLISH_ROLES = ['owner', 'admin'];
const API = 'https://api.linkedin.com/rest';
const digits = (v) => String(v || '').replace(/\D/g, '');
const ymd = (d) => `(year:${d.getUTCFullYear()},month:${d.getUTCMonth() + 1},day:${d.getUTCDate()})`;

module.exports = function mountLinkedinAds(app, h) {
  const { db, P, CrmError, caller, findConnection, decryptToken, logEvent, send } = h;
  const MEDIA_BUCKET = 'crm-ad-media';
  const base = '/api/crm/companies/:companyId/linkedin-ads';
  const need = (ok, message) => { if (!ok) throw new CrmError(422, 'validation_error', message); };
  const version = () => P.env('LINKEDIN_API_VERSION') || '202610';

  async function token(companyId) {
    const conn = await findConnection(companyId, 'linkedin', 'id, status, access_token, token_expires_at, scopes');
    if (!conn || !conn.access_token) throw new CrmError(409, 'not_connected', 'LinkedIn is not connected. Connect it in Integrations first.');
    if (conn.token_expires_at && new Date(conn.token_expires_at).getTime() < Date.now()) throw new CrmError(401, 'token_expired', 'The LinkedIn sign-in has expired. Reconnect LinkedIn in Integrations.');
    const scopes = (conn.scopes || []).map(String);
    if (!scopes.includes('r_ads_reporting') && !scopes.includes('r_ads')) {
      throw new CrmError(403, 'permission_required', 'The LinkedIn connection has no advertising permission. Once LinkedIn approves the Advertising API for your app, tick "Advertising API approved" in the LinkedIn setup and reconnect.');
    }
    return { conn, access: decryptToken(conn.access_token) };
  }

  /** One call to LinkedIn's versioned REST API; query is passed pre-encoded (Rest.li syntax must not be re-encoded). */
  async function li(access, method, path, query, body, extraHeaders) {
    const headers = { Authorization: `Bearer ${access}`, 'LinkedIn-Version': version(), 'X-Restli-Protocol-Version': '2.0.0', ...(extraHeaders || {}) };
    if (body) headers['Content-Type'] = 'application/json';
    let r;
    try { r = await fetch(`${API}/${path}${query ? `?${query}` : ''}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) }); }
    catch { throw new CrmError(504, 'upstream_timeout', 'LinkedIn did not respond in time.'); }
    const text = await r.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = {}; }
    if (!r.ok) {
      const msg = json.message || `LinkedIn answered ${r.status}.`;
      if (r.status === 401) throw new CrmError(401, 'token_expired', 'LinkedIn refused the sign-in. Reconnect LinkedIn.');
      if (r.status === 403) throw new CrmError(403, 'permission_required', `LinkedIn refused: ${msg} (the Advertising API must be approved for the app, and the signed-in member needs a role on the ad account).`);
      if (r.status === 426 || /version/i.test(msg)) throw new CrmError(502, 'upstream_error', `LinkedIn: ${msg} Set LINKEDIN_API_VERSION to a current month (YYYYMM).`);
      throw new CrmError(502, 'upstream_error', `LinkedIn: ${msg}`, { status: r.status });
    }
    const made = r.headers.get('x-restli-id') || r.headers.get('x-linkedin-id');
    if (made && json && typeof json === 'object') json._id = made;
    return json;
  }

  async function selectedAccount(companyId) {
    const { data } = await db().from('crm_ad_accounts').select('id, external_id, currency').eq('company_id', companyId).eq('provider', 'linkedin').eq('is_selected', true).limit(1);
    return data && data[0];
  }

  app.get(`${base}/accounts`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const { conn, access } = await token(me.companyId);
      const users = await li(access, 'GET', 'adAccountUsers', 'q=authenticatedUser');
      const out = [];
      for (const u of (users.elements || []).slice(0, 50)) {
        const id = digits(u.account);
        try {
          const a = await li(access, 'GET', `adAccounts/${id}`);
          out.push({ id, name: a.name || id, currency: a.currency, status: a.status, role: u.role });
          const r = await db().from('crm_ad_accounts').upsert({
            company_id: me.companyId, connection_id: conn.id, provider: 'linkedin', kind: 'ad_account', external_id: id,
            name: a.name || id, currency: a.currency || null, status: a.status || null, raw: { role: u.role, type: a.type },
          }, { onConflict: 'company_id,provider,kind,external_id' });
          if (r.error) throw r.error;
        } catch (e) { out.push({ id, name: id, error: e.message }); }
      }
      res.json({ accounts: out });
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/accounts/select`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const id = digits(req.body && req.body.account_id);
      need(id, 'Choose an ad account.');
      let r = await db().from('crm_ad_accounts').update({ is_selected: false }).eq('company_id', me.companyId).eq('provider', 'linkedin');
      if (r.error) throw r.error;
      r = await db().from('crm_ad_accounts').update({ is_selected: true }).eq('company_id', me.companyId).eq('provider', 'linkedin').eq('external_id', id).select('id');
      if (r.error) throw r.error;
      if (!r.data.length) throw new CrmError(404, 'not_found', 'List the accounts first, then choose one.');
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  async function upsertBy(companyId, externalId, row) {
    const { data, error } = await db().from('crm_campaigns').select('id').eq('company_id', companyId).eq('provider', 'linkedin').eq('external_id', externalId).limit(1);
    if (error) throw error;
    if (data && data.length) { const r = await db().from('crm_campaigns').update(row).eq('id', data[0].id); if (r.error) throw r.error; return data[0].id; }
    const r = await db().from('crm_campaigns').insert({ ...row, company_id: companyId, provider: 'linkedin', external_id: externalId }).select('id');
    if (r.error) throw r.error;
    return r.data[0].id;
  }
  const campaignFields = (c, acc) => ({
    ad_account_id: acc.id, name: c.name || String(c.id), objective: c.objectiveType || null, status: c.status || 'UNKNOWN', effective_status: c.servingStatuses ? c.servingStatuses.join(', ') : null,
    daily_budget: c.dailyBudget ? Number(c.dailyBudget.amount) : null, lifetime_budget: c.totalBudget ? Number(c.totalBudget.amount) : null,
    currency: (c.dailyBudget && c.dailyBudget.currencyCode) || (c.totalBudget && c.totalBudget.currencyCode) || acc.currency || null,
    start_time: c.runSchedule && c.runSchedule.start ? new Date(c.runSchedule.start).toISOString() : null,
    stop_time: c.runSchedule && c.runSchedule.end ? new Date(c.runSchedule.end).toISOString() : null,
    draft: { account_id: acc.external_id, campaign_group: c.campaignGroup || null },
    last_synced_at: new Date().toISOString(), last_error: null,
  });

  app.post(`${base}/sync`, async (req, res) => {
    const started = Date.now();
    let me;
    try {
      me = await caller(req, SYNC_ROLES);
      const { access } = await token(me.companyId);
      const acc = await selectedAccount(me.companyId);
      if (!acc) throw new CrmError(422, 'validation_error', 'Choose which LinkedIn ad account the CRM reports on first.');
      const days = Math.min(90, Math.max(1, parseInt((req.body && req.body.days) || '30', 10) || 30));
      const counts = { campaigns: 0, metric_days: 0 };
      const byUrn = new Map();
      let pageToken = '';
      for (let i = 0; i < 20; i++) {
        const page = await li(access, 'GET', `adAccounts/${acc.external_id}/adCampaigns`, `q=search&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
        for (const c of page.elements || []) {
          byUrn.set(`urn:li:sponsoredCampaign:${c.id}`, await upsertBy(me.companyId, String(c.id), campaignFields(c, acc)));
          counts.campaigns++;
        }
        pageToken = page.metadata && page.metadata.nextPageToken;
        if (!pageToken) break;
      }
      const end = new Date();
      const start = new Date(Date.now() - days * 86400000);
      const q = ['q=analytics', 'pivot=CAMPAIGN', 'timeGranularity=DAILY', `dateRange=(start:${ymd(start)},end:${ymd(end)})`,
        `accounts=List(${encodeURIComponent(`urn:li:sponsoredAccount:${acc.external_id}`)})`,
        'fields=costInLocalCurrency,impressions,clicks,oneClickLeads,externalWebsiteConversions,dateRange,pivotValues'].join('&');
      const stats = await li(access, 'GET', 'adAnalytics', q);
      const rows = [];
      for (const s of stats.elements || []) {
        const cu = byUrn.get((s.pivotValues || [])[0]);
        const d = s.dateRange && s.dateRange.start;
        if (!cu || !d) continue;
        rows.push({
          company_id: me.companyId, campaign_id: cu, provider: 'linkedin', day: `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`,
          spend: Number(s.costInLocalCurrency || 0), currency: acc.currency, impressions: Number(s.impressions || 0), clicks: Number(s.clicks || 0), reach: null,
          platform_leads: Number(s.oneClickLeads || 0), synced_at: new Date().toISOString(),
        });
      }
      for (let k = 0; k < rows.length; k += 500) {
        const r = await db().from('crm_campaign_metrics_daily').upsert(rows.slice(k, k + 500), { onConflict: 'campaign_id,day' });
        if (r.error) throw r.error;
      }
      counts.metric_days = rows.length;
      await logEvent(me.companyId, 'linkedin', 'ads_synced', `LinkedIn ads sync: ${counts.campaigns} campaigns, ${counts.metric_days} campaign-days.`, { createdBy: me.userId, durationMs: Date.now() - started, payload: counts });
      res.json({ ok: true, ...counts, messages: [] });
    } catch (e) {
      if (me) await logEvent(me.companyId, 'linkedin', 'ads_sync_failed', e.message || String(e), { level: 'error', createdBy: me.userId });
      send(res, e);
    }
  });

  async function campaignRow(companyId, id) {
    const { data, error } = await db().from('crm_campaigns').select('*').eq('company_id', companyId).eq('provider', 'linkedin').eq('id', id).limit(1);
    if (error) throw error;
    if (!data || !data.length || !data[0].external_id) throw new CrmError(404, 'not_found', 'Campaign not found.');
    return data[0];
  }
  // ---------------------------------------------------------------- new campaign
  const urnOf = (kind, id) => (String(id).startsWith('urn:') ? String(id) : `urn:li:${kind}:${digits(id)}`);

  app.get(`${base}/setup`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES.concat(PUBLISH_ROLES));
      const { conn, access } = await token(me.companyId);
      const acc = await selectedAccount(me.companyId);
      if (!acc) throw new CrmError(422, 'validation_error', 'Choose the LinkedIn ad account first (Choose account).');
      const accUrn = urnOf('sponsoredAccount', acc.external_id);
      const [groups, orgs, forms] = await Promise.all([
        li(access, 'GET', `adAccounts/${acc.external_id}/adCampaignGroups`, 'q=search&pageSize=100').then((r) => r.elements || []).catch(() => []),
        li(access, 'GET', 'organizationAcls', 'q=roleAssignee&role=ADMINISTRATOR&state=APPROVED').then((r) => r.elements || []).catch(() => []),
        li(access, 'GET', 'leadForms', `q=owner&owner=(sponsoredAccount:${encodeURIComponent(accUrn)})&count=100`).then((r) => ({ list: r.elements || [] })).catch((e) => ({ list: [], error: e.message })),
      ]);
      const pages = [];
      for (const o of orgs.slice(0, 20)) {
        const id = digits(o.organization || o.organizationTarget);
        if (!id) continue;
        let name = id;
        try { const org = await li(access, 'GET', `organizations/${id}`); name = org.localizedName || (org.name && org.name.localized && Object.values(org.name.localized)[0]) || id; } catch { /* keep the id */ }
        pages.push({ id, name });
      }
      if (!pages.length && conn.organization_id) pages.push({ id: digits(conn.organization_id), name: digits(conn.organization_id) });
      res.json({
        account: { id: acc.external_id, currency: acc.currency },
        groups: groups.filter((g) => !['ARCHIVED', 'CANCELED', 'REMOVED'].includes(g.status)).map((g) => ({ id: String(g.id), name: g.name, status: g.status })),
        pages,
        lead_forms: (forms.list || []).map((f) => ({ id: String(f.id || digits(f.urn || '')), name: (f.name || (f.content && f.content.headline) || String(f.id)), status: f.state || f.status || null })),
        lead_forms_error: forms.error || null,
      });
    } catch (e) { send(res, e); }
  });

  app.get(`${base}/geo`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES.concat(PUBLISH_ROLES));
      const q = String((req.query && req.query.q) || '').trim().slice(0, 60);
      if (q.length < 2) return res.json({ places: [] });
      const { access } = await token(me.companyId);
      const r = await li(access, 'GET', 'adTargetingEntities', `q=typeahead&facet=${encodeURIComponent('urn:li:adTargetingFacet:locations')}&query=${encodeURIComponent(q)}`);
      res.json({ places: (r.elements || []).slice(0, 15).map((x) => ({ id: x.urn, name: x.name })) });
    } catch (e) { send(res, e); }
  });

  /** Image from the CRM's private storage -> LinkedIn image owned by the Page. */
  async function uploadImage(access, companyId, orgUrn, path) {
    if (!String(path || '').startsWith(`${companyId}/`)) throw new CrmError(422, 'validation_error', 'Upload the image again.');
    const { data, error } = await db().storage.from(MEDIA_BUCKET).createSignedUrl(path, 900);
    if (error || !data) throw new CrmError(422, 'validation_error', 'The uploaded image could not be read.');
    const init = await li(access, 'POST', 'images', 'action=initializeUpload', { initializeUploadRequest: { owner: orgUrn } });
    const v = init.value || {};
    if (!v.uploadUrl || !v.image) throw new CrmError(502, 'upstream_error', 'LinkedIn did not give an upload address for the image.');
    const file = await fetch(data.signedUrl);
    if (!file.ok) throw new CrmError(422, 'validation_error', 'The uploaded image could not be read.');
    const put = await fetch(v.uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${access}` }, body: Buffer.from(await file.arrayBuffer()), signal: AbortSignal.timeout(60000) });
    if (!put.ok) throw new CrmError(502, 'upstream_error', `LinkedIn refused the image upload (${put.status}).`);
    return v.image;
  }

  const OBJECTIVES = { LEAD_GENERATION: 'CPC', WEBSITE_VISIT: 'CPC', BRAND_AWARENESS: 'CPM', ENGAGEMENT: 'CPC' };
  const LI_CTAS = ['APPLY', 'DOWNLOAD', 'VIEW_QUOTE', 'LEARN_MORE', 'SIGN_UP', 'SUBSCRIBE', 'REGISTER', 'REQUEST_DEMO', 'JOIN', 'ATTEND'];

  app.post(`${base}/publish`, async (req, res) => {
    const made = {};
    let me;
    const b = req.body || {};
    const draftId = b.draft_id || null;
    try {
      me = await caller(req, PUBLISH_ROLES);
      need(b.confirm === true, 'Confirm the campaign first (confirm: true).');
      const acc = await selectedAccount(me.companyId);
      need(acc, 'Choose the LinkedIn ad account first (Choose account on the Campaign Manager).');
      need(acc.currency, 'Sync the ad account once so its currency is known.');
      const accUrn = urnOf('sponsoredAccount', acc.external_id);
      const name = String(b.name || '').trim();
      need(name && name.length <= 255, 'Give the campaign a name.');
      const objective = OBJECTIVES[b.objective] ? b.objective : 'LEAD_GENERATION';
      const isLead = objective === 'LEAD_GENERATION';
      const budget = Number(b.daily_budget);
      need(Number.isFinite(budget) && budget > 0, 'Give a daily budget of more than 0.');
      const bid = Number(b.bid);
      need(Number.isFinite(bid) && bid > 0, OBJECTIVES[objective] === 'CPM' ? 'Give the maximum cost per 1,000 impressions.' : 'Give the maximum cost per click.');
      const places = (Array.isArray(b.locations) ? b.locations : []).map(String).filter((x) => /^urn:li:geo:\d+$/.test(x));
      need(places.length, 'Choose at least one location.');
      const org = digits(b.organization_id);
      need(org, 'Choose the LinkedIn Page that runs the ad.');
      const orgUrn = urnOf('organization', org);
      const text = String(b.intro_text || '').trim();
      need(text && text.length <= 600, 'Write the introductory text (up to 600 characters).');
      const headline = String(b.headline || '').trim().slice(0, 200);
      need(headline, 'Write the headline.');
      need(b.image_path, 'Upload the ad image.');
      const link = String(b.link || '').trim();
      need(isLead || /^https?:\/\//i.test(link), 'Give the landing page link (https://...).');
      const formId = digits(b.lead_form_id);
      need(!isLead || formId, 'A lead generation campaign needs a lead form: pick one (forms are made in LinkedIn Campaign Manager).');
      const cta = LI_CTAS.includes(b.call_to_action) ? b.call_to_action : 'LEARN_MORE';
      const money = (n) => ({ amount: n.toFixed(2), currencyCode: acc.currency });

      const { access } = await token(me.companyId);

      // 1. campaign group (existing or new)
      let groupUrn = b.campaign_group_id ? urnOf('sponsoredCampaignGroup', b.campaign_group_id) : null;
      if (!groupUrn) {
        const g = await li(access, 'POST', `adAccounts/${acc.external_id}/adCampaignGroups`, null, {
          account: accUrn, name: String(b.campaign_group_name || '').trim() || name, status: 'ACTIVE', runSchedule: { start: Date.now() },
        });
        groupUrn = urnOf('sponsoredCampaignGroup', g._id);
        made.campaign_group = digits(g._id);
      }

      // 2. campaign, paused
      const c = await li(access, 'POST', `adAccounts/${acc.external_id}/adCampaigns`, null, {
        account: accUrn, campaignGroup: groupUrn, name, type: 'SPONSORED_UPDATES', objectiveType: objective,
        costType: OBJECTIVES[objective], unitCost: money(bid), dailyBudget: money(budget),
        locale: { country: 'US', language: 'en' }, offsiteDeliveryEnabled: false, politicalIntent: 'NOT_POLITICAL',
        targetingCriteria: { include: { and: [
          { or: { 'urn:li:adTargetingFacet:locations': places } },
          { or: { 'urn:li:adTargetingFacet:interfaceLocales': ['urn:li:locale:en_US'] } },
        ] } },
        runSchedule: { start: Date.now() + 60000 }, status: 'PAUSED',
      });
      const campaignId = digits(c._id);
      if (!campaignId) throw new CrmError(502, 'upstream_error', 'LinkedIn did not confirm the campaign.');
      made.campaign = campaignId;

      // 3. image, 4. a sponsored-only post on the Page (not shown on the Page's feed), 5. the ad
      const image = await uploadImage(access, me.companyId, orgUrn, b.image_path);
      made.image = image;
      const post = await li(access, 'POST', 'posts', null, {
        author: orgUrn, commentary: text, visibility: 'PUBLIC', lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
        distribution: { feedDistribution: 'NONE', targetEntities: [], thirdPartyDistributionChannels: [] },
        adContext: { dscAdAccount: accUrn, dscStatus: 'ACTIVE' },
        content: isLead ? { media: { id: image, title: headline } } : { article: { source: link, title: headline, thumbnail: image, ...(b.description ? { description: String(b.description).slice(0, 250) } : {}) } },
      });
      if (!post._id) throw new CrmError(502, 'upstream_error', 'LinkedIn did not confirm the ad post.');
      made.post = post._id;
      const creative = await li(access, 'POST', `adAccounts/${acc.external_id}/creatives`, null, {
        campaign: urnOf('sponsoredCampaign', campaignId), content: { reference: post._id }, intendedStatus: 'ACTIVE',
        ...(isLead ? { leadgenCallToAction: { destination: urnOf('adForm', formId), label: cta } } : {}),
      });
      made.creative = creative._id || null;

      // 6. switch on only when asked
      if (b.start_active === true) {
        await li(access, 'POST', `adAccounts/${acc.external_id}/adCampaigns/${campaignId}`, null, { patch: { $set: { status: 'ACTIVE' } } }, { 'X-RestLi-Method': 'PARTIAL_UPDATE' });
      }

      // 7. what LinkedIn now has
      const back = await li(access, 'GET', `adAccounts/${acc.external_id}/adCampaigns/${campaignId}`);
      const fields = { ...campaignFields(back, acc), created_by: me.userId };
      let uuid = null;
      if (draftId) {
        const r = await db().from('crm_campaigns').update({ ...fields, external_id: campaignId }).eq('id', draftId).eq('company_id', me.companyId).is('external_id', null).select('id');
        if (r.error) throw r.error;
        uuid = r.data && r.data[0] ? r.data[0].id : null;
      }
      if (!uuid) uuid = await upsertBy(me.companyId, campaignId, fields);
      if (made.creative) {
        const ex = await db().from('crm_ads').select('id').eq('company_id', me.companyId).eq('provider', 'linkedin').eq('external_id', String(made.creative)).limit(1);
        if (!(ex.data && ex.data.length)) {
          await db().from('crm_ads').insert({ company_id: me.companyId, provider: 'linkedin', external_id: String(made.creative), campaign_id: uuid, name: headline, status: back.status, creative: { text, headline, link, cta, post: post._id, lead_form: formId || null } });
        }
      }
      await logEvent(me.companyId, 'linkedin', 'campaign_published', `Campaign "${back.name}" created on LinkedIn (${back.status}).`, { createdBy: me.userId, payload: made });
      res.json({ ok: true, campaign: { id: uuid, external_id: campaignId, status: back.status, effective_status: fields.effective_status }, created: made });
    } catch (e) {
      const partial = Object.keys(made).length ? ` Already made on LinkedIn (paused, not running): ${Object.entries(made).map(([k, x]) => `${k.replace('_', ' ')} ${x}`).join(', ')}. Remove them in LinkedIn Campaign Manager or publish again.` : ' Nothing was created on LinkedIn.';
      if (me) {
        await logEvent(me.companyId, 'linkedin', 'campaign_publish_failed', `${e.message}${partial}`, { level: 'error', createdBy: me.userId, payload: made });
        if (draftId) await db().from('crm_campaigns').update({ last_error: `${e.message}${partial}`.slice(0, 1000) }).eq('id', draftId).eq('company_id', me.companyId);
      }
      if (e instanceof CrmError) { e.message = `${e.message}${partial}`; e.details = { ...(e.details || {}), created: made }; }
      send(res, e);
    }
  });

  async function change(req, res, build, event, describe) {
    try {
      const me = await caller(req, PUBLISH_ROLES);
      need(req.body && req.body.confirm === true, 'Confirm the change first (confirm: true).');
      const row = await campaignRow(me.companyId, req.params.id);
      const accountId = row.draft && row.draft.account_id;
      need(accountId, 'Sync the account first.');
      const { access } = await token(me.companyId);
      const set = build(req.body, row);
      await li(access, 'POST', `adAccounts/${accountId}/adCampaigns/${row.external_id}`, null, { patch: { $set: set } }, { 'X-RestLi-Method': 'PARTIAL_UPDATE' });
      const back = await li(access, 'GET', `adAccounts/${accountId}/adCampaigns/${row.external_id}`);
      const fields = campaignFields(back, { id: row.ad_account_id, external_id: accountId, currency: row.currency });
      const r = await db().from('crm_campaigns').update(fields).eq('id', row.id);
      if (r.error) throw r.error;
      await logEvent(me.companyId, 'linkedin', event, `${row.name}: ${describe(fields)} (confirmed by LinkedIn).`, { createdBy: me.userId });
      res.json({ ok: true, status: fields.status, effective_status: fields.effective_status, daily_budget: fields.daily_budget });
    } catch (e) { send(res, e); }
  }

  app.post(`${base}/campaigns/:id/status`, (req, res) => change(req, res, (b) => {
    need(['ACTIVE', 'PAUSED'].includes(b.status), 'Status must be ACTIVE or PAUSED.');
    return { status: b.status };
  }, req.body && req.body.status === 'PAUSED' ? 'ad_paused' : 'ad_resumed', (f) => f.status));

  app.post(`${base}/campaigns/:id/budget`, (req, res) => change(req, res, (b, row) => {
    const amount = Number(b.amount);
    need(Number.isFinite(amount) && amount > 0, 'The budget must be more than 0.');
    need(row.currency, 'Sync first: the campaign currency is not known yet.');
    return { dailyBudget: { amount: amount.toFixed(2), currencyCode: row.currency } };
  }, 'budget_changed', (f) => `daily budget ${f.daily_budget} ${f.currency || ''}`));
};
