// Choosing the Facebook Page of a connection: the server module runs with a stand-in database and Meta.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createRequire } from 'node:module';
const metaPage = createRequire(import.meta.url)('../../server/crm/metaPage.cjs');
const { CrmError } = createRequire(import.meta.url)('../../server/crm/providers.cjs');

const PAGES = [{ id: '1', name: 'Agsmemes' }, { id: '2', name: 'Argus', instagram_business_account: { id: '77', username: 'argus' } }];
let conn; let all = []; let role = 'owner'; let server; let base; let owner; const subscribed = [];
before(async () => {
  const app = express(); app.use(express.json());
  const q = { select: () => q, in: () => q, limit: async () => ({ data: all }) };
  owner = metaPage.mount(app, {
    db: () => ({ from: () => q }), CrmError, readRoles: ['owner', 'manager'], manageRoles: ['owner'],
    P: { GRAPH: 'g', META_VERSION: () => 'v', httpGet: async () => ({ data: PAGES }) },
    caller: async (req, roles) => { if (!roles.includes(role)) throw new CrmError(403, 'forbidden', 'no'); return { companyId: req.params.companyId, userId: 'u' }; },
    findConnection: async () => conn, decryptToken: (t) => t,
    upsertConnection: async (c, p, u, { extra }) => { Object.assign(conn, extra); },
    subscribePage: async (c, p, t, id) => { subscribed.push(id); return []; }, logEvent: async () => {},
    send: (res, e) => res.status(e.status || 500).json({ message: e.message }),
  }).earlierOwner;
  await new Promise((ok) => { server = app.listen(0, ok); });
  base = `http://127.0.0.1:${server.address().port}/api/crm/companies/c/integrations`;
});
after(() => server.close());
const pick = (id, provider = 'facebook') => fetch(`${base}/${provider}/page`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ page_id: id }) });

test('the Pages come from Meta, and choosing one keeps the earlier Page for its leads', async () => {
  conn = { id: 'x', page_id: '1', access_token: 't', last_sync_at: 'then', permissions: { missing_scopes: ['a'] } };
  const list = await (await fetch(`${base}/facebook/pages`)).json();
  assert.deepEqual(list, { page_id: '1', pages: [{ id: '1', name: 'Agsmemes', instagram: null }, { id: '2', name: 'Argus', instagram: 'argus' }] });
  const r = await pick('2');
  assert.equal(r.status, 200);
  assert.deepEqual([conn.page_id, conn.external_account_name, conn.last_sync_at], ['2', 'Argus', null]);
  assert.deepEqual(conn.permissions.lead_pages, ['1']);
  assert.deepEqual(conn.permissions.missing_scopes, ['a']);
  assert.equal(conn.permissions.pages[1].instagram_business_account, '77'); // the shape the Inbox reads
  assert.deepEqual(subscribed, ['2']);
  await pick('1');
  assert.deepEqual(conn.permissions.lead_pages, ['2']);
});
test('a Page outside the sign-in, another platform and people without the right are refused', async () => {
  const was = conn.page_id;
  assert.equal((await pick('999')).status, 422);
  assert.equal((await pick('x')).status, 422);
  assert.equal((await pick('2', 'linkedin')).status, 404);
  role = 'manager'; assert.equal((await pick('2')).status, 403); role = 'owner';
  assert.equal(conn.page_id, was);
  conn = null; assert.equal((await pick('2')).status, 409);
});
test('a reconnect stays on the chosen Page while the sign-in covers it', () => {
  const token = { accountId: '1', accountName: 'Agsmemes', pages: PAGES };
  assert.deepEqual(metaPage.keepPage({ page_id: '2', permissions: { lead_pages: ['1', '5'] } }, token), { accountId: '2', accountName: 'Argus', leadPages: ['1'] });
  assert.deepEqual(metaPage.keepPage({ page_id: '9' }, token), { accountId: '1', accountName: 'Agsmemes', leadPages: [] });
  assert.equal(metaPage.keepPage(null, token).accountId, '1');
});
test('leads of an earlier Page go to its company, never to a guess between two', async () => {
  all = [{ company_id: 'A', provider: 'facebook', permissions: { lead_pages: ['1'] } }, { company_id: 'B', provider: 'facebook', permissions: { pages: [{ id: '1' }] } }];
  assert.deepEqual(await owner('1'), { companyId: 'A', provider: 'facebook' });
  assert.equal(await owner('3'), null);
  all.push({ company_id: 'C', provider: 'facebook', permissions: { lead_pages: ['1'] } });
  assert.equal(await owner('1'), null);
});
