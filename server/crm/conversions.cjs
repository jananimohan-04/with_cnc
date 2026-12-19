/**
 * Leads CRM → conversion tracking (independent module, additive; the Meta / Google Ads campaign code is not used or
 * changed). When a lead reaches a chosen stage the database queues an event (crm_conversion_events, see
 * 20270102000000_crm_conversion_tracking.sql); this module sends the queue:
 *
 *   Meta       Conversions API for CRM: POST /{dataset_id}/events, action_source system_generated, matched by the
 *              Meta lead id (plus SHA-256 hashed e-mail / phone). Only leads that came from a Meta lead form.
 *   Google Ads uploadClickConversions with the lead's gclid / gbraid / wbraid to the conversion action chosen for
 *              the stage. Only leads that carry a Google click id.
 *
 * Signed in (Authorization: Bearer <BI token>):
 *   GET  /api/crm/companies/:companyId/conversions/meta/datasets     Meta datasets (pixels) of the company's ad accounts
 *   GET  /api/crm/companies/:companyId/conversions/google/actions    Google Ads conversion actions that take uploads
 *   POST /api/crm/companies/:companyId/conversions/run               send what is queued for this company now
 *   POST /api/crm/companies/:companyId/conversions/events/:id/retry  queue a failed / skipped event again
 * The daily cron (/api/crm/cron/automations) also calls runQueue for every company.
 *
 * An event shows as sent only after the platform accepted it.
 */
'use strict';
const crypto = require('crypto');

const MANAGE_ROLES = ['owner', 'admin'];
const ADS = 'https://googleads.googleapis.com';
const MAX_ATTEMPTS = 5;
const META_MAX_AGE_MS = 7 * 24 * 3600 * 1000;     // Meta refuses events more than 7 days old
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The name Meta shows for each stage (Events Manager → the dataset → Conversion Leads). */
const META_EVENT = {
  contacted: 'Contacted', interested: 'Interested', qualified: 'Qualified', demo: 'Demo Scheduled', quotation: 'Quotation',
  proforma: 'Proforma Invoice', proposal: 'Proposal Sent', negotiation: 'Negotiation', paid: 'Payment Done', converted: 'Won',
};
/** Stages that carry the lead's value (its won value, or else its expected value). */
const VALUE_STAGES = ['paid', 'converted'];
const valueOf = (lead) => Number(lead.won_value) > 0 ? Number(lead.won_value) : (Number(lead.expected_value) > 0 ? Number(lead.expected_value) : 0);

const digits = (v) => String(v || '').replace(/\D/g, '');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** E-mail for matching: trimmed, lower case, then hashed. */
function hashEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? sha256(e) : null;
}
/** Phone for matching: digits with the country code (a 10-digit number gets the company's code), then hashed. */
function hashPhone(phone, countryCode) {
  let d = digits(phone).replace(/^0+/, '');
  if (d.length === 10 && countryCode) d = digits(countryCode) + d;
  return d.length >= 8 && d.length <= 15 ? sha256(d) : null;
}
/** Google Ads wants "yyyy-mm-dd hh:mm:ss+00:00". */
function googleTime(iso) {
  return new Date(iso).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '+00:00');
}

/** A platform problem worth trying again later (network, rate limit, the platform's own failure). */
class Retry extends Error {}

/** The Meta event, as the JSON Meta expects. The lead id is a 64-bit number, so it is written into the JSON as digits. */
function metaEvent(ev, lead, s) {
  const leadId = digits(lead.external_id);
  const userData = { lead_id: '__LEAD_ID__' };
  const em = hashEmail(lead.email); if (em) userData.em = [em];
  const ph = hashPhone(lead.phone, s.country_code || '91'); if (ph) userData.ph = [ph];
  const custom = { event_source: 'crm', lead_event_source: 'Argus Business Intelligence' };
  if (VALUE_STAGES.includes(ev.stage) && valueOf(lead) > 0) {
    custom.value = valueOf(lead);
    custom.currency = String(s.currency || 'INR').toUpperCase().slice(0, 3);
  }
  const event = {
    event_name: META_EVENT[ev.stage] || ev.stage,
    event_time: Math.floor(new Date(ev.created_at).getTime() / 1000),
    action_source: 'system_generated',
    event_id: ev.id,
    user_data: userData,
    custom_data: custom,
  };
  return JSON.stringify([event]).replace('"__LEAD_ID__"', leadId);
}

/** The Google Ads click conversion for one event. */
function googleConversion(ev, lead, cid, actionId, currency) {
  const utm = lead.utm || {};
  const c = {
    conversionAction: `customers/${cid}/conversionActions/${digits(actionId)}`,
    conversionDateTime: googleTime(ev.created_at),
    orderId: ev.id,
  };
  if (utm.gclid) c.gclid = String(utm.gclid);
  else if (utm.gbraid) c.gbraid = String(utm.gbraid);
  else if (utm.wbraid) c.wbraid = String(utm.wbraid);
  if (VALUE_STAGES.includes(ev.stage) && valueOf(lead) > 0) {
    c.conversionValue = valueOf(lead);
    c.currencyCode = String(currency || 'INR').toUpperCase().slice(0, 3);
  }
  return c;
}

function mountConversions(app, h) {
  const { db, P, CrmError, caller, findConnection, decryptToken, logEvent, send, must } = h;
  const base = '/api/crm/companies/:companyId/conversions';

  // ---------------------------------------------------------------- platform calls
  async function metaToken(companyId) {
    const conn = await findConnection(companyId, 'facebook', 'id, status, access_token');
    const token = conn && conn.access_token ? decryptToken(conn.access_token) : null;
    if (!token) throw new CrmError(409, 'not_connected', 'Facebook is not connected. Connect it in Integrations first.');
    return token;
  }

  async function graph(method, path, params) {
    const url = `${P.GRAPH}/${P.META_VERSION()}/${path}`;
    let r;
    try {
      r = method === 'GET'
        ? await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(20000) })
        : await fetch(url, { method, body: new URLSearchParams(params), signal: AbortSignal.timeout(20000) });
    } catch { throw new Retry('Meta did not respond in time.'); }
    const json = await r.json().catch(() => ({}));
    if (!r.ok || json.error) {
      const e = json.error || {};
      const msg = e.error_user_msg || e.message || `Meta answered ${r.status}.`;
      if (r.status >= 500 || e.is_transient || [1, 2, 4, 17, 32, 613].includes(Number(e.code))) throw new Retry(`Meta: ${msg}`);
      if (Number(e.code) === 190) throw new CrmError(401, 'token_expired', 'The Meta sign-in has expired or was removed. Reconnect Facebook in Integrations.');
      throw new CrmError(422, 'upstream_error', `Meta: ${msg}`, { provider_code: e.code });
    }
    return json;
  }

  async function googleSession(companyId) {
    const p = P.getProvider('google_ads');
    const missing = p.missing();
    if (missing.length) throw new CrmError(503, 'integration_not_configured', 'Google Ads is not configured on this server.');
    const conn = await findConnection(companyId, 'google_ads', 'id, refresh_token');
    if (!conn || !conn.refresh_token) throw new CrmError(409, 'not_connected', 'Google Ads is not connected. Connect it in Integrations first.');
    let access;
    try { access = await p.refresh(decryptToken(conn.refresh_token)); } catch {
      throw new CrmError(401, 'token_expired', 'Google no longer accepts the saved sign-in. Reconnect Google Ads in Integrations.');
    }
    const { data } = await db().from('crm_ad_accounts').select('external_id, currency, raw')
      .eq('company_id', companyId).eq('provider', 'google_ads').eq('is_selected', true).limit(1);
    const cust = data && data[0];
    if (!cust) throw new CrmError(422, 'validation_error', 'Choose which Google Ads account the CRM reports on first (Campaign Manager).');
    const cid = digits(cust.external_id);
    return { access, cid, login: cust.raw && cust.raw.manager ? cid : undefined, currency: cust.currency };
  }

  async function ads(g, path, body) {
    const headers = { Authorization: `Bearer ${g.access}`, 'developer-token': P.env('GOOGLE_ADS_DEVELOPER_TOKEN'), 'Content-Type': 'application/json' };
    const login = digits(g.login || P.env('GOOGLE_ADS_LOGIN_CUSTOMER_ID'));
    if (login) headers['login-customer-id'] = login;
    let r;
    try {
      r = await fetch(`${ADS}/${P.GOOGLE_ADS_VERSION()}/${path}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    } catch { throw new Retry('Google Ads did not respond in time.'); }
    const text = await r.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = {}; }
    if (!r.ok) {
      const err = Array.isArray(json) ? json[0] && json[0].error : json.error;
      const detail = err && err.details && err.details[0] && err.details[0].errors && err.details[0].errors[0];
      const msg = (detail && detail.message) || (err && err.message) || `Google Ads answered ${r.status}.`;
      if (r.status >= 500 || r.status === 429) throw new Retry(`Google Ads: ${msg}`);
      throw new CrmError(422, 'upstream_error', `Google Ads: ${msg}`);
    }
    return json;
  }

  // ---------------------------------------------------------------- the queue
  async function settingsFor(companyId) {
    const { data } = await db().from('crm_conversion_settings').select('provider, is_enabled, stages, settings').eq('company_id', companyId);
    const out = {};
    for (const r of data || []) out[r.provider] = r;
    return out;
  }

  async function finish(ev, patch) {
    await db().from('crm_conversion_events').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', ev.id);
  }

  /** Sends one claimed event. Returns 'sent' | 'skipped' | 'failed' | 'retry'. */
  async function sendOne(ev, conf, cache) {
    const s = (conf && conf.settings) || {};
    if (!conf || !conf.is_enabled) {
      await finish(ev, { status: 'skipped', last_error: 'Conversion tracking for this platform was switched off before it was sent.' });
      return 'skipped';
    }
    const { data: rows } = await db().from('crm_leads').select('id, source, external_id, email, phone, utm, won_value, expected_value, deleted_at')
      .eq('id', ev.lead_id).eq('company_id', ev.company_id).limit(1);
    const lead = rows && rows[0];
    if (!lead || lead.deleted_at) { await finish(ev, { status: 'skipped', last_error: 'The lead was deleted.' }); return 'skipped'; }

    try {
      if (ev.provider === 'facebook') {
        if (!s.dataset_id) throw new CrmError(422, 'validation_error', 'No Meta dataset chosen. Choose one on the Conversions page.');
        if (Date.now() - new Date(ev.created_at).getTime() > META_MAX_AGE_MS) {
          await finish(ev, { status: 'skipped', last_error: 'More than 7 days old: Meta does not accept it any more.' });
          return 'skipped';
        }
        if (!cache.metaToken) cache.metaToken = await metaToken(ev.company_id);
        const params = { data: metaEvent(ev, lead, s), access_token: cache.metaToken };
        if (s.test_event_code) params.test_event_code = String(s.test_event_code).slice(0, 40);
        const r = await graph('POST', `${digits(s.dataset_id)}/events`, params);
        if (!Number(r.events_received)) throw new CrmError(422, 'upstream_error', 'Meta did not take the event.');
        await finish(ev, { status: 'sent', sent_at: new Date().toISOString(), last_error: null,
          response: { events_received: r.events_received, fbtrace_id: r.fbtrace_id || null, test: !!s.test_event_code } });
        return 'sent';
      }
      // google_ads
      const action = s.actions && s.actions[ev.stage];
      if (!action || !action.id) throw new CrmError(422, 'validation_error', `No Google Ads conversion action chosen for this stage. Choose one on the Conversions page.`);
      if (!cache.google) cache.google = await googleSession(ev.company_id);
      const g = cache.google;
      const r = await ads(g, `customers/${g.cid}:uploadClickConversions`, {
        conversions: [googleConversion(ev, lead, g.cid, action.id, s.currency || g.currency)], partialFailure: true,
      });
      if (r.partialFailureError) {
        const pf = r.partialFailureError;
        throw new CrmError(422, 'upstream_error', `Google Ads: ${String(pf.message || 'the conversion was refused.').slice(0, 600)}`);
      }
      await finish(ev, { status: 'sent', sent_at: new Date().toISOString(), last_error: null, response: { results: r.results || [] } });
      return 'sent';
    } catch (e) {
      const msg = String((e && e.message) || e).slice(0, 1000);
      // a temporary problem, or a sign-in that has to be renewed, is tried again later; anything else is final
      const again = e instanceof Retry || (e instanceof CrmError && ['token_expired', 'not_connected', 'integration_not_configured'].includes(e.code));
      if (again && ev.attempts < MAX_ATTEMPTS) {
        const wait = 15 * 60 * 1000 * 2 ** (ev.attempts - 1);
        await finish(ev, { status: 'queued', last_error: msg, next_try_at: new Date(Date.now() + wait).toISOString() });
        return 'retry';
      }
      await finish(ev, { status: 'failed', last_error: msg });
      return 'failed';
    }
  }

  /** Sends what is due (one company, or all). Each event is claimed first, so two runs never send it twice. */
  async function runQueue(companyId, limit = 40) {
    const out = { sent: 0, failed: 0, skipped: 0, retry: 0 };
    let q = db().from('crm_conversion_events').select('id, company_id, lead_id, provider, stage, attempts, created_at')
      .eq('status', 'queued').lte('next_try_at', new Date().toISOString()).order('created_at').limit(limit);
    if (companyId) q = q.eq('company_id', companyId);
    const { data, error } = await q;
    if (error) {
      if (/crm_conversion_events/.test(error.message || '') && /does not exist|schema cache/i.test(error.message || '')) return { ...out, setup_needed: true };
      throw error;
    }
    const confs = new Map();
    const caches = new Map();
    for (const ev of data || []) {
      // claim: one more attempt, and out of reach of a parallel run for five minutes
      const claim = await db().from('crm_conversion_events')
        .update({ attempts: ev.attempts + 1, next_try_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(), updated_at: new Date().toISOString() })
        .eq('id', ev.id).eq('status', 'queued').eq('attempts', ev.attempts).select('id');
      if (claim.error || !claim.data || !claim.data.length) continue;
      ev.attempts += 1;
      if (!confs.has(ev.company_id)) confs.set(ev.company_id, await settingsFor(ev.company_id));
      if (!caches.has(ev.company_id)) caches.set(ev.company_id, {});
      const result = await sendOne(ev, confs.get(ev.company_id)[ev.provider], caches.get(ev.company_id));
      out[result] += 1;
      if (result === 'failed') {
        await logEvent(ev.company_id, ev.provider, 'conversion_failed', `Conversion for a lead (${ev.stage}) was not accepted.`, { level: 'error', payload: { event_id: ev.id } });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- routes
  app.get(`${base}/meta/datasets`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const token = await metaToken(me.companyId);
      const { data: accs } = await db().from('crm_ad_accounts').select('external_id, name')
        .eq('company_id', me.companyId).eq('provider', 'facebook').order('is_selected', { ascending: false }).limit(10);
      if (!accs || !accs.length) throw new CrmError(422, 'validation_error', 'No Meta ad account is known yet. Open Campaign Manager and sync Meta first.');
      const seen = new Map();
      const errors = [];
      for (const a of accs) {
        const acct = String(a.external_id).startsWith('act_') ? a.external_id : `act_${digits(a.external_id)}`;
        try {
          const r = await graph('GET', `${acct}/adspixels`, { access_token: token, fields: 'id,name,last_fired_time', limit: '50' });
          for (const d of r.data || []) if (!seen.has(d.id)) seen.set(d.id, { id: d.id, name: d.name, account: a.name || acct, last_fired_time: d.last_fired_time || null });
        } catch (e) { errors.push(`${a.name || acct}: ${e.message}`); }
      }
      if (!seen.size && errors.length) throw new CrmError(422, 'upstream_error', errors[0]);
      res.json({ datasets: [...seen.values()], errors });
    } catch (e) { send(res, e instanceof Retry ? new CrmError(504, 'upstream_timeout', e.message) : e); }
  });

  app.get(`${base}/google/actions`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const g = await googleSession(me.companyId);
      const batches = await ads(g, `customers/${g.cid}/googleAds:searchStream`, {
        query: "SELECT conversion_action.id, conversion_action.name, conversion_action.type, conversion_action.status FROM conversion_action WHERE conversion_action.status = 'ENABLED'",
      });
      const rows = (Array.isArray(batches) ? batches : [batches]).flatMap((b) => b.results || []);
      const actions = rows.map((r) => r.conversionAction)
        .filter((a) => a && a.type === 'UPLOAD_CLICKS')
        .map((a) => ({ id: String(a.id), name: a.name }));
      res.json({ customer_id: g.cid, actions });
    } catch (e) { send(res, e instanceof Retry ? new CrmError(504, 'upstream_timeout', e.message) : e); }
  });

  // anyone in the company may ask for the queue to be sent (a salesperson's stage change starts it); it only sends
  // what the database queued under the owner's settings, and answers with counts
  app.post(`${base}/run`, async (req, res) => {
    try {
      const me = await caller(req);
      res.json(await runQueue(me.companyId, 25));
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/events/:id/retry`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const id = String(req.params.id || '');
      if (!UUID.test(id)) throw new CrmError(404, 'not_found', 'Event not found.');
      const rows = must(await db().from('crm_conversion_events')
        .update({ status: 'queued', attempts: 0, next_try_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() })
        .eq('id', id).eq('company_id', me.companyId).in('status', ['failed', 'skipped']).select('id'));
      if (!rows || !rows.length) throw new CrmError(404, 'not_found', 'Only a failed or skipped event can be sent again.');
      res.json(await runQueue(me.companyId, 25));
    } catch (e) { send(res, e); }
  });

  return { runQueue };
}

module.exports = mountConversions;
module.exports._test = { metaEvent, googleConversion, hashEmail, hashPhone, googleTime, META_EVENT };
