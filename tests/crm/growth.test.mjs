// Leads CRM tests for the later phases: web forms, customer portal, conversion tracking, Insights, lead scoring and
// the shared reads. Platform and database calls are replaced by small stand-ins: nothing here talks to Meta, Google
// or Supabase.
// Run: npm run test:crm
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const express = require('express');
const { buildSync } = require('esbuild');
const P = require('../../server/crm/providers.cjs');
const conversions = require('../../server/crm/conversions.cjs');

// The browser-side CRM code is TypeScript with "@/..." imports: bundle each module once for Node.
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-tests-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
function loadTs(rel) {
  const outfile = path.join(OUT, rel.replace(/[\\/]/g, '_') + '.cjs');
  buildSync({
    entryPoints: [path.join(ROOT, rel)], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    alias: { '@': path.join(ROOT, 'src') },
    define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' },
  });
  return require(outfile);
}

/** An express app with one CRM server module mounted, listening on a free port. */
async function serve(mount) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  mount(app);
  const srv = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  after(() => srv.close());
  return `http://127.0.0.1:${srv.address().port}`;
}
const formPost = (url, fields) => fetch(url, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields), redirect: 'manual',
});
const sendErr = (res, e) => res.status(e.status || 500).json({ code: e.code, message: e.message });

// ====================================================================== web forms: the public page
const FORM = {
  id: '11111111-2222-3333-4444-555555555555', company_id: 'c0000000-0000-0000-0000-000000000000', name: 'CNC enquiry', slug: 'cnc-enquiry', is_active: true,
  fields: [
    { id: 'full_name', type: 'text', label: 'Your name', required: true, maps_to: 'full_name' },
    { id: 'phone', type: 'tel', label: 'Phone', required: true, maps_to: 'phone' },
    { id: 'email', type: 'email', label: 'E-mail', maps_to: 'email' },
    { id: 'machine', type: 'select', label: 'Machine', options: ['Lathe', 'VMC'], maps_to: 'interested_in' },
    { id: 'msg', type: 'textarea', label: 'Message', maps_to: 'notes' },
  ],
  settings: { submit_label: 'Get a quote', tags: ['web'], priority: 'high', consent_text: 'I agree to be contacted', campaign: 'Diwali' },
  page: { enabled: true, headline: 'Precision CNC <parts>', body: 'Para', bullets: ['ISO certified'], image_url: 'javascript:alert(1)' },
};
async function webFormServer() {
  const stored = [];
  const q = (table) => {
    const c = {
      select: () => c, eq: () => c, is: () => c,
      limit: () => Promise.resolve(table === 'crm_web_forms' ? { data: [FORM] } : table === 'companies' ? { data: [{ company_name: 'Acme & Co' }] } : { data: [], error: null }),
      insert: (row) => { stored.push(row); return { select: () => Promise.resolve({ data: [{ id: `lead-${stored.length}` }] }) }; },
    };
    return c;
  };
  const db = { from: q, rpc: () => Promise.resolve({ data: null }) };
  const base = await serve((app) => require('../../server/crm/webForms.cjs')(app, {
    db: () => db, P, CrmError: P.CrmError, send: sendErr, logEvent: async () => {}, attribution: (a) => a,
    storeLead: async (row) => { delete row._attribution; return P.insertLeadOnce(db, row); },
  }));
  return { url: `${base}/api/crm/f/cnc-enquiry`, stored };
}

test('Web form page: text is escaped, unsafe image links dropped, UTM tags carried into the form', async () => {
  const { url } = await webFormServer();
  const html = await (await fetch(`${url}?utm_campaign=x1&utm_source=fb`)).text();
  assert.ok(html.includes('Precision CNC &lt;parts&gt;'));
  assert.ok(!html.includes('<parts>'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(html.includes('Acme &amp; Co'));
  assert.ok(html.includes('name="utm_campaign" value="x1"'));
});

test('Web form entry: missing answers are shown again; a good entry becomes one website_form lead', async () => {
  const { url, stored } = await webFormServer();
  let r = await formPost(url, { full_name: '', phone: '12', _t: '1' });
  let html = await r.text();
  assert.ok(html.includes('Please fill this in'));
  assert.ok(html.includes('valid phone'));
  assert.equal(stored.length, 0);

  r = await formPost(url, { full_name: 'Ravi', phone: '+91 98765 43210', machine: 'VMC', msg: 'Need 5 parts', _consent: 'on', _t: '1', utm_campaign: 'x1' });
  html = await r.text();
  assert.ok(html.includes('Thank you'));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].source, 'website_form');
  assert.equal(stored[0].full_name, 'Ravi');
  assert.equal(stored[0].priority, 'high');
  assert.match(String(stored[0].external_id), /^wf:/);
});

test('Web form spam: a filled honeypot or a bad JSON entry never makes a lead', async () => {
  const { url, stored } = await webFormServer();
  await formPost(url, { full_name: 'Bot', phone: '9876543210', _consent: 'on', _hp: 'spam', _t: '1' });
  assert.equal(stored.length, 0);
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ full_name: 'J', phone: 'abc' }) });
  assert.equal(r.status, 422);
  assert.equal(stored.length, 0);
});

// ====================================================================== web forms: building one in the CRM
const { webFormRoutes } = loadTs('src/crm/backend/webForms.ts');
function webFormCtx(role) {
  const inserted = [];
  const chain = () => {
    const c = {
      select: () => c, eq: () => c, order: () => c,
      limit: () => Promise.resolve({ error: null, data: [] }),
      insert: (r) => { inserted.push(r); return c; },
      single: () => Promise.resolve({ data: inserted.at(-1), error: null }),
      then: (f) => Promise.resolve({ error: null, data: [] }).then(f),
    };
    return c;
  };
  return { db: { from: chain, rpc: async (fn, a) => ({ data: a.p_user === 'member' ? 'salesperson' : 'viewer', error: null }) }, companyId: 'c', userId: 'u', role };
}
const createForm = (role, body) => webFormRoutes.find((r) => r.method === 'POST').handler(webFormCtx(role), { params: {}, query: new URLSearchParams(), body });
const NAME_FIELD = [{ id: 'full_name', type: 'text', label: 'Name', required: true, maps_to: 'full_name' }];

test('Web form builder: refuses forms that could not make a lead or would send people somewhere unsafe', async () => {
  await assert.rejects(createForm('marketing', { name: 'X', fields: [] }));
  await assert.rejects(createForm('marketing', { name: 'X', fields: [{ id: 'q1', type: 'text', label: 'Q', maps_to: null }] }));
  await assert.rejects(createForm('marketing', { name: 'X', fields: [...NAME_FIELD, { id: 'm', type: 'select', label: 'M', options: ['a'] }] }));
  await assert.rejects(createForm('marketing', { name: 'X', fields: NAME_FIELD, settings: { redirect_url: 'javascript:x' } }));
  await assert.rejects(createForm('marketing', { name: 'X', fields: NAME_FIELD, settings: { assign_to: 'viewer-user' } }));
});

test('Web form builder: a Sales Executive cannot make forms; a good form is cleaned up', async () => {
  await assert.rejects(createForm('salesperson', { name: 'X', fields: NAME_FIELD }));
  const f = await createForm('marketing', { name: 'CNC Quote!', fields: NAME_FIELD, settings: { assign_to: 'member', tags: ['a', 'a', ' b '], redirect_url: 'https://acme.in/thanks' } });
  assert.match(f.slug, /^cnc-quote-[a-z0-9]{1,5}$/); // the name, plus a short random ending so two forms never clash
  assert.deepEqual(f.settings.tags, ['a', 'b']);
  assert.equal(f.settings.assign_to, 'member');
});

// ====================================================================== customer portal
const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
async function portalServer(status = 'quotation') {
  const hash = crypto.createHash('sha256').update(TOKEN).digest('hex');
  const lead = { id: 'L1', company_id: 'C1', full_name: 'Ravi Kumar', status, interested_in: 'VMC <x>', assigned_to: 'U1', deleted_at: null };
  const link = { id: 'K1', company_id: 'C1', lead_id: 'L1', expires_at: '2099-01-01', revoked_at: null };
  const writes = [];
  const q = (table) => {
    const f = {};
    const c = {
      select: () => c, in: () => c, gte: () => c, order: () => c,
      eq: (k, v) => { f[k] = v; return c; },
      limit: () => Promise.resolve(
        table === 'crm_portal_links' ? { data: f.token_hash === hash ? [link] : [] }
          : table === 'crm_leads' ? { data: [lead] }
            : table === 'companies' ? { data: [{ company_name: 'Acme CNC', timezone: 'Asia/Kolkata' }] }
              : table === 'company_users' ? { data: [{ full_name: 'Priya S' }] }
                : { data: [] }),
      insert: (row) => {
        writes.push([table, row]);
        return { select: () => ({ single: () => Promise.resolve({ data: { id: `REQ${writes.length}` } }) }), then: (r) => Promise.resolve({ error: null }).then(r) };
      },
      update: (row) => { writes.push([`${table}:update`, row]); return { eq: () => Promise.resolve({ error: null }) }; },
    };
    return c;
  };
  const db = { from: q, rpc: async () => ({}) };
  const base = await serve((app) => require('../../server/crm/customerPortal.cjs')(app, {
    db: () => db, P, CrmError: P.CrmError, send: sendErr,
    storeLead: async (row) => { writes.push(['storeLead', row]); return { outcome: 'created', lead: { id: 'NEWLEAD' } }; },
  }));
  return { url: `${base}/api/crm/p/${TOKEN}`, base: `${base}/api/crm/p/`, writes };
}

test('Customer portal: only the right link opens the page; it is escaped and never sends a referrer', async () => {
  const { url, base } = await portalServer();
  const r = await fetch(url);
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.ok(html.includes('Hello Ravi'));
  assert.ok(html.includes('VMC &lt;x&gt;'));
  assert.ok(html.includes('Priya S'));
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.equal((await fetch(base + 'x'.repeat(40))).status, 404);
});

test('Customer portal: service requests only after the order is confirmed; a referral becomes a new lead', async () => {
  let s = await portalServer('quotation');
  let html = await (await formPost(s.url, { kind: 'service', subject: 'x', body: 'y' })).text();
  assert.ok(html.includes('confirmed orders'));
  assert.ok(!s.writes.some(([t]) => t === 'crm_portal_requests'));

  const r = await formPost(s.url, { kind: 'referral', ref_name: 'Anil', ref_phone: '98765 43210', body: 'needs lathe' });
  assert.equal(r.status, 303);
  const ref = s.writes.find(([t]) => t === 'storeLead');
  assert.ok(ref, 'a referral lead is stored');
  assert.equal(ref[1].source, 'referral');
  assert.equal(ref[1].assigned_to, 'U1');

  html = await (await formPost(s.url, { kind: 'referral', ref_name: 'Anil' })).text();
  assert.ok(html.includes('phone number or e-mail'));

  s = await portalServer('converted');
  html = await (await fetch(s.url)).text();
  assert.ok(html.includes('Raise a service request'));
});

test('Customer portal: a filled honeypot is thanked but nothing is stored', async () => {
  const s = await portalServer();
  await formPost(s.url, { kind: 'message', body: 'hi', _hp: 'x' });
  assert.ok(!s.writes.some(([t]) => t === 'crm_portal_requests'));
});

// ====================================================================== conversion tracking
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const C = conversions._test;

test('Conversions: e-mail and phone are only sent as SHA-256 hashes in the form Meta expects', () => {
  assert.equal(C.hashEmail('  A@B.com '), sha('a@b.com'));
  assert.equal(C.hashEmail('not an e-mail'), null);
  assert.equal(C.hashPhone('098765 43210', '91'), sha('919876543210'));
  assert.equal(C.hashPhone('+91 98765 43210', '91'), sha('919876543210'));
  assert.equal(C.googleTime('2026-12-19T10:20:30.123Z'), '2026-12-19 10:20:30+00:00');
});

test('Conversions: the Meta event keeps the 64-bit lead id exact, and only Payment Done / Won carry a value', () => {
  const ev = { id: 'e1', stage: 'converted', created_at: new Date().toISOString() };
  const lead = { external_id: '1234567890123456789', email: 'x@y.in', phone: '9876543210', won_value: 5000 };
  const json = C.metaEvent(ev, lead, { currency: 'inr' });
  assert.ok(json.includes('"lead_id":1234567890123456789'));
  assert.ok(!json.includes('x@y.in') && !json.includes('9876543210'));
  const e = JSON.parse(json)[0];
  assert.equal(e.action_source, 'system_generated');
  assert.equal(e.event_name, 'Won');
  assert.equal(e.custom_data.value, 5000);
  assert.equal(e.custom_data.currency, 'INR');
  assert.equal(JSON.parse(C.metaEvent({ ...ev, stage: 'paid' }, { external_id: '123456', expected_value: 700 }, {}))[0].custom_data.value, 700);
  assert.equal(JSON.parse(C.metaEvent({ ...ev, stage: 'qualified' }, { external_id: '123456', won_value: 10 }, {}))[0].custom_data.value, undefined);
  const g = C.googleConversion(ev, { utm: { gbraid: 'GB' }, won_value: 0 }, '1112223333', '444', 'INR');
  assert.equal(g.gbraid, 'GB');
  assert.equal(g.conversionAction, 'customers/1112223333/conversionActions/444');
  assert.equal(g.conversionValue, undefined);
});

/** The queue against a stand-in database and stand-in platforms. */
function conversionQueue(tables, platform) {
  const q = (table) => {
    const f = []; let upd = null; let lim = null;
    const c = {
      select: () => c, order: () => c,
      update: (v) => { upd = v; return c; },
      eq: (k, v) => { f.push((r) => r[k] === v); return c; },
      lte: (k, v) => { f.push((r) => r[k] <= v); return c; },
      in: (k, v) => { f.push((r) => v.includes(r[k])); return c; },
      limit: (n) => { lim = n; return c; },
      then: (res, rej) => {
        let rows = tables[table].filter((r) => f.every((fn) => fn(r)));
        if (upd) rows.forEach((r) => Object.assign(r, upd));
        if (lim) rows = rows.slice(0, lim);
        return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null }).then(res, rej);
      },
    };
    return c;
  };
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, o) => { sent.push({ url: String(url), body: o && o.body ? String(o.body) : '' }); return platform(String(url), o); };
  after(() => { globalThis.fetch = realFetch; });
  const { runQueue } = conversions({ get() {}, post() {} }, {
    db: () => ({ from: q }), CrmError: P.CrmError, caller: async () => ({}), send: () => {}, must: (r) => r.data,
    findConnection: async (cid, p) => (p === 'facebook' ? { access_token: 'enc' } : { refresh_token: 'enc' }),
    decryptToken: () => 'token', logEvent: async () => {},
    P: { GRAPH: 'https://graph.facebook.com', META_VERSION: () => 'v21.0', GOOGLE_ADS_VERSION: () => 'v26', env: () => '',
      getProvider: () => ({ missing: () => [], refresh: async () => 'access' }) },
  });
  return { runQueue, sent, restore: () => { globalThis.fetch = realFetch; } };
}
const queued = (id, provider, stage, lead, ageDays = 0) => ({
  id, company_id: 'c1', lead_id: lead, provider, stage, status: 'queued', attempts: 0, next_try_at: '2000-01-01',
  created_at: new Date(Date.now() - ageDays * 86400000).toISOString(),
});

test('Conversions queue: sends to Meta and Google, skips what Meta will not take, records what the platform refused', async () => {
  const tables = {
    crm_conversion_events: [queued('m1', 'facebook', 'converted', 'L1'), queued('g1', 'google_ads', 'converted', 'L2'), queued('old', 'facebook', 'qualified', 'L1', 9), queued('g2', 'google_ads', 'converted', 'L3')],
    crm_conversion_settings: [
      { company_id: 'c1', provider: 'facebook', is_enabled: true, stages: ['converted', 'qualified'], settings: { dataset_id: '999', test_event_code: 'TEST1' } },
      { company_id: 'c1', provider: 'google_ads', is_enabled: true, stages: ['converted'], settings: { actions: { converted: { id: '444' } } } },
    ],
    crm_leads: [
      { id: 'L1', company_id: 'c1', source: 'facebook', external_id: '1234567890', email: 'a@b.com', won_value: 100 },
      { id: 'L2', company_id: 'c1', source: 'google_ads', utm: { gclid: 'GCL' }, won_value: 200 },
      { id: 'L3', company_id: 'c1', source: 'google_ads', utm: { gclid: 'BAD' }, won_value: 0 },
    ],
    crm_ad_accounts: [{ company_id: 'c1', provider: 'google_ads', is_selected: true, external_id: '1112223333', currency: 'INR', raw: {} }],
  };
  const { runQueue, sent, restore } = conversionQueue(tables, async (url, o) => {
    if (url.includes('/999/events')) return { ok: true, status: 200, json: async () => ({ events_received: 1 }) };
    const bad = JSON.parse(o.body).conversions[0].gclid === 'BAD';
    return { ok: true, status: 200, text: async () => JSON.stringify(bad ? { partialFailureError: { message: 'The click was not found.' } } : { results: [{}] }) };
  });
  try {
    assert.deepEqual(await runQueue('c1'), { sent: 2, failed: 1, skipped: 1, retry: 0 });
    const by = Object.fromEntries(tables.crm_conversion_events.map((e) => [e.id, e]));
    assert.equal(by.m1.status, 'sent');
    assert.equal(by.g1.status, 'sent');
    assert.equal(by.old.status, 'skipped');
    assert.equal(by.g2.status, 'failed');
    assert.match(by.g2.last_error, /click was not found/);
    assert.equal(new URLSearchParams(sent.find((s) => s.url.includes('/999/events')).body).get('test_event_code'), 'TEST1');
    // each event goes once: a second run has nothing to send
    assert.deepEqual(await runQueue('c1'), { sent: 0, failed: 0, skipped: 0, retry: 0 });
  } finally { restore(); }
});

test('Conversions queue: a temporary platform failure is tried again later; switched off means skipped, not sent', async () => {
  const tables = {
    crm_conversion_events: [queued('m2', 'facebook', 'paid', 'L1')],
    crm_conversion_settings: [{ company_id: 'c1', provider: 'facebook', is_enabled: true, stages: ['paid'], settings: { dataset_id: '999' } }],
    crm_leads: [{ id: 'L1', company_id: 'c1', source: 'facebook', external_id: '1234567890' }],
    crm_ad_accounts: [],
  };
  const { runQueue, restore } = conversionQueue(tables, async () => ({ ok: false, status: 500, json: async () => ({ error: { message: 'down', is_transient: true } }) }));
  try {
    assert.deepEqual(await runQueue('c1'), { sent: 0, failed: 0, skipped: 0, retry: 1 });
    const ev = tables.crm_conversion_events[0];
    assert.equal(ev.status, 'queued');
    assert.ok(ev.next_try_at > new Date().toISOString());
    tables.crm_conversion_settings[0].is_enabled = false;
    ev.next_try_at = '2000-01-01';
    assert.deepEqual(await runQueue('c1'), { sent: 0, failed: 0, skipped: 1, retry: 0 });
  } finally { restore(); }
});

test('Conversions settings: only owners and admins can change what is sent to the ad platforms', async () => {
  const { conversionRoutes } = loadTs('src/crm/backend/conversions.ts');
  const save = conversionRoutes.find((r) => r.path === '/conversions/settings/:provider');
  for (const role of ['marketing', 'manager', 'salesperson', 'viewer']) {
    await assert.rejects(
      save.handler({ db: {}, companyId: 'c', userId: 'u', role }, { params: { provider: 'facebook' }, query: new URLSearchParams(), body: { is_enabled: true } }),
      (e) => e.status === 403 || /owners and admins/i.test(String(e.message || e.body?.message)),
      role,
    );
  }
});

// ====================================================================== Insights
test('Insights: days to win, stage win rates, forecast, reply speed and lost reasons come from the leads themselves', () => {
  const { computeInsights } = loadTs('src/crm/backend/insights.ts');
  const D = 86400000; const H = 3600000; const now = Date.UTC(2026, 11, 19); const base = now - 60 * D;
  const iso = (ms) => new Date(ms).toISOString();
  const leads = []; const acts = [];
  for (let i = 0; i < 10; i++) {
    const id = `L${i}`; const c = base + i * H; const won = i < 6;
    leads.push({ id, status: won ? 'converted' : 'lost', source: 'facebook', created_at: iso(c), lost_reason: won ? null : (i === 9 ? '' : 'Too expensive') });
    acts.push({ lead_id: id, action: 'call_logged', actor_id: 'u', created_at: iso(won ? c + 0.5 * H : c + 48 * H) });
    acts.push({ lead_id: id, action: 'status_changed', old_value: 'new', new_value: 'qualified', actor_id: 'u', created_at: iso(c + 2 * D) });
    acts.push({ lead_id: id, action: 'status_changed', old_value: 'qualified', new_value: won ? 'converted' : 'lost', actor_id: 'u', created_at: iso(c + 6 * D) });
  }
  leads.push({ id: 'O1', status: 'qualified', created_at: iso(now - 10 * D), expected_value: 5000 });
  leads.push({ id: 'O2', status: 'qualified', created_at: iso(now - 10 * D), expected_value: 5000 });
  leads.push({ id: 'O3', status: 'demo', created_at: iso(now - 3 * D), expected_value: 2000 });
  leads.push({ id: 'A', status: 'converted', archived_at: iso(now), created_at: iso(base) });
  acts.sort((a, b) => a.created_at.localeCompare(b.created_at));
  const r = computeInsights({ leads, activities: acts, now });

  assert.equal(r.sales_cycle.won, 6);                 // the archived lead is left out
  assert.equal(r.sales_cycle.median_days, 6);
  const q = r.forecast.stages.find((s) => s.stage === 'qualified');
  assert.equal(q.win_chance, 0.6);
  assert.equal(q.weighted, 6000);
  const demo = r.forecast.stages.find((s) => s.stage === 'demo');
  assert.equal(demo.win_chance, null, 'no history for Demo: no guessed rate');
  assert.equal(r.forecast.weighted_value, 6000);
  assert.equal(r.speed_to_lead.find((s) => s.key === 'h1').win_rate, 1);
  assert.equal(r.speed_to_lead.find((s) => s.key === 'd3').win_rate, 0);
  assert.deepEqual(r.lost_reasons.reasons, [{ reason: 'Too expensive', count: 3 }, { reason: 'No reason given', count: 1 }]);
  assert.equal(r.stage_time.find((s) => s.stage === 'qualified').median_days, 4);
});

// ====================================================================== lead scoring
test('Lead score: a reachable, active, late-stage lead is hot; an idle lead with overdue follow-ups is cold', () => {
  const { scoreLead } = loadTs('src/crm/backend/scoring.ts');
  const now = Date.UTC(2026, 11, 19);
  const hot = scoreLead(
    { phone: '9876543210', email: 'a@b.in', organization: 'Acme', interested_in: 'VMC', source: 'referral', priority: 'high', expected_value: 100000, status: 'quotation', created_at: new Date(now - 86400000).toISOString() },
    { contacts: 3, notes: 2, inbound: 2, upcoming: 1, overdue: 0, lastTouch: now - 3600000 }, now,
  );
  assert.equal(hot.grade, 'hot');
  assert.ok(hot.score <= 100);
  const cold = scoreLead({ source: 'csv_import', status: 'new', created_at: new Date(now - 60 * 86400000).toISOString() },
    { contacts: 0, notes: 0, inbound: 0, upcoming: 0, overdue: 3, lastTouch: 0 }, now);
  assert.equal(cold.grade, 'cold');
  assert.ok(cold.score >= 0);
  assert.ok(cold.reasons.some((x) => x.points < 0));
});

// ====================================================================== shared reads
test('Shared reads: calls at the same moment share one read; a change or the time limit makes a fresh read; failures are not kept', async () => {
  const { memo, forgetReads } = loadTs('src/crm/backend/memo.ts');
  let reads = 0;
  const load = () => new Promise((ok) => { reads += 1; setTimeout(() => ok(['row']), 10); });
  const [a, b] = await Promise.all([memo('k', 1000, load), memo('k', 1000, load)]);
  assert.equal(reads, 1);
  assert.equal(a, b);
  await memo('k', 1000, load); assert.equal(reads, 1);
  forgetReads(); await memo('k', 1000, load); assert.equal(reads, 2);
  await new Promise((ok) => setTimeout(ok, 20)); await memo('k', 5, load); assert.equal(reads, 3);
  let fails = 0;
  const bad = () => { fails += 1; return Promise.reject(new Error('db')); };
  await assert.rejects(memo('f', 1000, bad));
  await assert.rejects(memo('f', 1000, bad));
  assert.equal(fails, 2);
});
