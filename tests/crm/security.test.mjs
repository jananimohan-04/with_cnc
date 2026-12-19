// Leads CRM security tests (Phase 9): the sign-in hand-off that stops someone connecting another person's Facebook /
// LinkedIn / Google account into their own company. The database and the providers are small stand-ins: nothing here
// talks to Meta, Google, LinkedIn or Supabase.
// Run: npm run test:crm
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const express = require('express');
const oauthHandoff = require('../../server/crm/oauthHandoff.cjs');

class CrmError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const COMPANY = '11111111-1111-4111-8111-111111111111';
const OTHER_COMPANY = '22222222-2222-4222-8222-222222222222';
const STARTER = 'user-starter';
const VICTIM = 'user-victim';
const future = () => new Date(Date.now() + 600_000).toISOString();

// sign-in rows as the start routes write them (crm_oauth_states and additional_oauth_states)
const rows = {
  crm_oauth_states: [
    { id: 1, state: 'S-meta', company_id: COMPANY, created_by: STARTER, redirect_uri: 'http://HOST/api/crm/oauth/facebook/callback', expires_at: future(), used_at: null, metadata: { return_to: 'https://bi.example' } },
    { id: 2, state: 'S-used', company_id: COMPANY, created_by: STARTER, redirect_uri: 'http://HOST/api/crm/oauth/facebook/callback', expires_at: future(), used_at: new Date().toISOString(), metadata: {} },
  ],
  additional_oauth_states: [
    { id: 3, state: 'S-x-ads', company_id: COMPANY, created_by: STARTER, redirect_uri: 'http://HOST/api/crm/additional/oauth/x/ads-callback', expires_at: future(), used_at: null, metadata: { return_to: 'http://localhost' } },
  ],
};
function fakeDb() {
  return {
    from(table) {
      const filters = {};
      const q = {
        select() { return q; },
        eq(k, v) { filters[k] = v; return q; },
        limit() {
          const data = (rows[table] || []).filter((r) => Object.entries(filters).every(([k, v]) => r[k] === v));
          return Promise.resolve({ data, error: null });
        },
      };
      return q;
    },
  };
}

let server;
let HOST;
const callbacksRun = [];
before(async () => {
  const app = express();
  app.use(express.json());
  const P = { env: (k) => (k === 'TOKEN_ENCRYPTION_KEY' ? 'test-key' : ''), FRONTEND_URL: () => 'https://bi.example' };
  const caller = async (req) => {
    if (!req.headers['x-user']) throw new CrmError(401, 'unauthenticated', 'Sign in.');
    return { userId: String(req.headers['x-user']), companyId: req.params.companyId, role: 'owner' };
  };
  const send = (res, e) => res.status(e.status || 500).json({ code: e.code, message: e.message });
  oauthHandoff(app, { db: fakeDb, P, CrmError, caller, send });
  // the existing callbacks, registered after the guard exactly as in routes.cjs / additional/framework.cjs
  const ran = (req, res) => { callbacksRun.push(req.originalUrl); res.json({ ran: true }); };
  app.get('/api/crm/oauth/:provider/callback', ran);
  app.get('/api/crm/additional/oauth/:provider/ads-callback', ran);
  await new Promise((r) => { server = app.listen(0, r); });
  HOST = `127.0.0.1:${server.address().port}`;
  for (const list of Object.values(rows)) for (const r of list) r.redirect_uri = r.redirect_uri.replace('HOST', HOST);
});
after(() => server && server.close());

const get = (path) => fetch(`http://${HOST}${path}`, { redirect: 'manual' });
const confirm = (user, company, body) => fetch(`http://${HOST}/api/crm/companies/${company}/oauth/confirm`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(user ? { 'x-user': user } : {}) }, body: JSON.stringify(body),
});
function handoffOf(res) {
  const loc = new URL(res.headers.get('location'));
  return { origin: loc.origin, path: loc.pathname, state: loc.searchParams.get('oauth_confirm'), q: loc.searchParams.get('oauth_q') };
}

test('a provider callback without a ticket never reaches the code exchange: the browser goes back to BI to confirm', async () => {
  const before = callbacksRun.length;
  const res = await get('/api/crm/oauth/facebook/callback?code=CODE1&state=S-meta');
  assert.equal(res.status, 302);
  const h = handoffOf(res);
  assert.equal(h.origin, 'https://bi.example');
  assert.equal(h.path, '/crm/integrations');
  assert.equal(h.state, 'S-meta');
  assert.equal(Buffer.from(h.q, 'base64url').toString(), 'code=CODE1&state=S-meta');
  assert.equal(callbacksRun.length, before);
});

test('someone else who opens the link (the attack) is refused and nothing is connected', async () => {
  const h = handoffOf(await get('/api/crm/oauth/facebook/callback?code=VICTIMCODE&state=S-meta'));
  const asVictim = await confirm(VICTIM, COMPANY, { state: h.state, q: h.q });
  assert.equal(asVictim.status, 403);
  assert.equal((await asVictim.json()).code, 'oauth_not_yours');
  const signedOut = await confirm(null, COMPANY, { state: h.state, q: h.q });
  assert.equal(signedOut.status, 401);
  assert.ok(!callbacksRun.some((u) => u.includes('VICTIMCODE')));
});

test('the person who started it gets the callback back with a ticket, and the callback then runs', async () => {
  const h = handoffOf(await get('/api/crm/oauth/facebook/callback?code=CODE2&state=S-meta'));
  const ok = await confirm(STARTER, COMPANY, { state: h.state, q: h.q });
  assert.equal(ok.status, 200);
  const { continue_url } = await ok.json();
  const u = new URL(continue_url);
  assert.equal(u.pathname, '/api/crm/oauth/facebook/callback');
  assert.equal(u.searchParams.get('code'), 'CODE2');
  assert.ok(u.searchParams.get('bi_ticket'));
  const res = await fetch(continue_url, { redirect: 'manual' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ran: true });
});

test('a ticket only fits its own sign-in, and a made-up ticket is ignored', async () => {
  const h = handoffOf(await get('/api/crm/oauth/facebook/callback?code=C3&state=S-meta'));
  const { continue_url } = await (await confirm(STARTER, COMPANY, { state: h.state, q: h.q })).json();
  const ticket = new URL(continue_url).searchParams.get('bi_ticket');
  // the same ticket on another sign-in's answer goes back to confirming
  const other = await get(`/api/crm/additional/oauth/x/ads-callback?oauth_token=S-x-ads&oauth_verifier=V&bi_ticket=${encodeURIComponent(ticket)}`);
  assert.equal(other.status, 302);
  const forged = await get('/api/crm/oauth/facebook/callback?code=C4&state=S-meta&bi_ticket=9999999999999.AAAA');
  assert.equal(forged.status, 302);
});

test('the answer must belong to the confirmed sign-in, the company must match, and used links stay refused', async () => {
  const swapped = await confirm(STARTER, COMPANY, { state: 'S-meta', q: Buffer.from('code=X&state=S-other').toString('base64url') });
  assert.equal(swapped.status, 400);
  const wrongCompany = await confirm(STARTER, OTHER_COMPANY, { state: 'S-meta', q: Buffer.from('code=X&state=S-meta').toString('base64url') });
  assert.equal(wrongCompany.status, 409);
  const used = await confirm(STARTER, COMPANY, { state: 'S-used', q: Buffer.from('code=X&state=S-used').toString('base64url') });
  assert.equal(used.status, 400);
});

test('older-style sign-ins (oauth_token / oauth_verifier) are guarded the same way and return to the app address', async () => {
  const res = await get('/api/crm/additional/oauth/x/ads-callback?oauth_token=S-x-ads&oauth_verifier=V1');
  assert.equal(res.status, 302);
  const h = handoffOf(res);
  assert.equal(h.origin, 'http://localhost');
  const { continue_url } = await (await confirm(STARTER, COMPANY, { state: h.state, q: h.q })).json();
  const done = await fetch(continue_url, { redirect: 'manual' });
  assert.deepEqual(await done.json(), { ran: true });
});

test('a cancelled sign-in and an unknown link go straight to the callback (it only reports the error, no exchange)', async () => {
  const cancelled = await get('/api/crm/oauth/facebook/callback?error=access_denied&state=S-meta');
  assert.equal(cancelled.status, 200);
  const unknown = await get('/api/crm/oauth/facebook/callback?code=C&state=S-nope');
  assert.equal(unknown.status, 200);
  const usedLink = await get('/api/crm/oauth/facebook/callback?code=C&state=S-used');
  assert.equal(usedLink.status, 200);
});
