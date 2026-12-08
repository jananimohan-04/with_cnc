import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mountSimCalls = require('../../server/simcalls/routes.cjs');

const CALL_ID = '11111111-1111-4111-8111-111111111111';

function makeMockApp() {
  const routes = {};
  return {
    post: (path, handler) => { routes[`POST ${path}`] = handler; },
    get: (path, handler) => { routes[`GET ${path}`] = handler; },
    routes,
  };
}

function makeRes() {
  return {
    statusCode: 200,
    payload: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.payload = b; return this; },
  };
}

function createHarness({ companyUsers = [], visibleCalls = [], rpcSuper = false } = {}) {
  const deletedCallIds = [];
  const removedStoragePaths = [];

  const admin = {
    from(table) {
      let op = 'select';
      const eqFilters = {};
      let inVals = [];
      const builder = {
        select() { return builder; },
        delete() { op = 'delete'; return builder; },
        eq(col, val) { eqFilters[col] = val; return builder; },
        in(_col, vals) { inVals = vals; return execute(); },
        maybeSingle() { return executeSingle(); },
      };
      async function executeSingle() {
        if (table !== 'company_users') return { data: null, error: null };
        const row = companyUsers.find((u) =>
          Object.entries(eqFilters).every(([k, v]) => String(u[k] ?? '') === String(v ?? '')),
        );
        return { data: row ? { ...row } : null, error: null };
      }
      async function execute() {
        if (table === 'sim_calls' && op === 'delete') {
          deletedCallIds.push(...inVals);
          return { data: null, error: null };
        }
        return { data: null, error: null };
      }
      return builder;
    },
    storage: {
      from() {
        return {
          async remove(paths) {
            removedStoragePaths.push(...paths);
            return { error: null };
          },
        };
      },
    },
  };

  const tokenUsers = {
    'tok-super': { id: 'auth-super', email: 'super@example.com' },
    'tok-admin': { id: 'auth-admin', email: 'admin@example.com' },
    'tok-user': { id: 'auth-user', email: 'staff@example.com' },
    'tok-support': { id: 'auth-support', email: 'support@example.com' },
    'tok-inactive-super': { id: 'auth-inactive-super', email: 'inactive@example.com' },
    'tok-email-super': { id: 'auth-new-uid', email: 'emailsuper@example.com' },
  };

  const SB = {
    enabled: true,
    admin,
    authUserFromToken: async (tok) => tokenUsers[tok] || null,
  };

  const createClient = () => ({
    from(table) {
      let inIds = [];
      const builder = {
        select() { return builder; },
        in(_col, ids) {
          inIds = ids;
          if (table !== 'sim_calls') return Promise.resolve({ data: [], error: null });
          return Promise.resolve({
            data: visibleCalls.filter((c) => inIds.includes(c.id)),
            error: null,
          });
        },
      };
      return builder;
    },
    async rpc(fn) {
      if (fn === 'erp_is_super_admin') return { data: rpcSuper, error: null };
      return { data: null, error: null };
    },
  });

  const app = makeMockApp();
  mountSimCalls(app, SB, {
    createClient,
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'anon-key',
  });

  return {
    handler: app.routes['POST /api/simcalls/delete'],
    deletedCallIds,
    removedStoragePaths,
  };
}

test('POST /api/simcalls/delete rejects unauthenticated callers with 401', async () => {
  const { handler, deletedCallIds } = createHarness();
  const res = makeRes();
  await handler({ headers: {}, body: { callId: CALL_ID } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.payload.ok, false);
  assert.equal(deletedCallIds.length, 0);
});

test('POST /api/simcalls/delete rejects COMPANY_ADMIN, USER, SUPPORT, and inactive SUPER_ADMIN with 403', async () => {
  const harness = createHarness({
    companyUsers: [
      { auth_user_id: 'auth-admin', email: 'admin@example.com', role: 'COMPANY_ADMIN', status: 'Active' },
      { auth_user_id: 'auth-user', email: 'staff@example.com', role: 'USER', status: 'Active' },
      { auth_user_id: 'auth-support', email: 'support@example.com', role: 'SUPPORT', status: 'Active' },
      { auth_user_id: 'auth-inactive-super', email: 'inactive@example.com', role: 'SUPER_ADMIN', status: 'Inactive' },
    ],
    visibleCalls: [{ id: CALL_ID, recording_path: 'co/call.m4a' }],
  });

  for (const tok of ['tok-admin', 'tok-user', 'tok-support', 'tok-inactive-super']) {
    const res = makeRes();
    await harness.handler(
      { headers: { authorization: `Bearer ${tok}` }, body: { callId: CALL_ID } },
      res,
    );
    assert.equal(res.statusCode, 403, `Expected 403 for ${tok}`);
    assert.equal(res.payload.ok, false);
    assert.match(res.payload.error, /only super admin/i);
  }
  assert.equal(harness.deletedCallIds.length, 0);
  assert.equal(harness.removedStoragePaths.length, 0);
});

test('POST /api/simcalls/delete allows active SUPER_ADMIN to delete call and recording', async () => {
  const harness = createHarness({
    companyUsers: [
      { auth_user_id: 'auth-super', email: 'super@example.com', role: 'SUPER_ADMIN', status: 'Active' },
    ],
    visibleCalls: [{ id: CALL_ID, recording_path: 'co/rec-1.m4a' }],
  });

  const res = makeRes();
  await harness.handler(
    { headers: { authorization: 'Bearer tok-super' }, body: { callId: CALL_ID } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, { ok: true, deleted: 1 });
  assert.deepEqual(harness.removedStoragePaths, ['co/rec-1.m4a']);
  assert.deepEqual(harness.deletedCallIds, [CALL_ID]);
});

test('POST /api/simcalls/delete supports email fallback for active SUPER_ADMIN when auth_user_id is unset', async () => {
  const harness = createHarness({
    companyUsers: [
      { auth_user_id: null, email: 'emailsuper@example.com', role: 'SUPER_ADMIN', status: 'Active' },
    ],
    visibleCalls: [{ id: CALL_ID, recording_path: '' }],
  });

  const res = makeRes();
  await harness.handler(
    { headers: { authorization: 'Bearer tok-email-super' }, body: { callId: CALL_ID } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, { ok: true, deleted: 1 });
  assert.deepEqual(harness.deletedCallIds, [CALL_ID]);
});
