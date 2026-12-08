import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mountAccessPackages = require('../../server/retail_backend/accessPackages.cjs');
const { normalizeAccessPackage } = mountAccessPackages;

function makeMockApp() {
  const routes = {};
  const reg = (m) => (path, handler) => { routes[`${m} ${path}`] = handler; };
  return {
    get: reg('GET'),
    post: reg('POST'),
    delete: reg('DELETE'),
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

test('normalizeAccessPackage validates name, platform requirement, and deduplicates menus', () => {
  assert.equal(normalizeAccessPackage({ name: '   ' }).error, 'Package name is required.');
  assert.match(
    normalizeAccessPackage({ name: 'Empty', bi_enabled: false, retail_enabled: false }).error,
    /at least one platform/i,
  );

  const valid = normalizeAccessPackage({
    name: '  CNC Starter  ',
    description: 'Basic production + sales',
    bi_enabled: true,
    retail_enabled: false,
    attendance_enabled: true,
    support_open: false,
    bi_modules: ['dashboard', 'sales-pipeline', 'dashboard', ''],
    retail_menus: ['admin_dashboard', 'admin_products', 'admin_products'],
  }, 'Janani');

  assert.equal(valid.error, null);
  assert.equal(valid.value.name, 'CNC Starter');
  assert.equal(valid.value.retail_enabled, false);
  assert.equal(valid.value.support_open, false);
  assert.deepEqual(valid.value.bi_modules, ['dashboard', 'sales-pipeline']);
  assert.deepEqual(valid.value.retail_menus, ['admin_dashboard', 'admin_products']);
  assert.ok(valid.value.id);
});

test('accessPackages routes enforce roles, save, detect duplicate names, update & delete', async () => {
  const app = makeMockApp();
  const db = { accessPackages: [] };
  let saves = 0;
  mountAccessPackages(app, {
    ok: (res, data) => res.json({ data }),
    db,
    save: () => { saves += 1; },
    audit: () => {},
    SB: { enabled: false, admin: null },
  });

  // 1. Forbidden for non-admin
  const resForbidden = makeRes();
  await app.routes['POST /api/admin/access-packages'](
    { ctx: { role: 'company_admin', name: 'CoAdmin' }, body: { name: 'Starter' } },
    resForbidden,
  );
  assert.equal(resForbidden.statusCode, 403);

  // 2. Super Admin saves package
  const resSave = makeRes();
  await app.routes['POST /api/admin/access-packages'](
    {
      ctx: { role: 'super_admin', name: 'Super' },
      body: { name: 'Growth Pack', bi_modules: ['dashboard', 'reports'], retail_menus: ['admin_products'] },
    },
    resSave,
  );
  assert.equal(resSave.statusCode, 200);
  const created = resSave.payload.data;
  assert.equal(created.name, 'Growth Pack');
  assert.equal(saves, 1);

  // 3. Case-insensitive duplicate name rejected with 409
  const resDup = makeRes();
  await app.routes['POST /api/admin/access-packages'](
    { ctx: { role: 'super_admin', name: 'Super' }, body: { name: 'growth pack', bi_modules: ['dashboard'] } },
    resDup,
  );
  assert.equal(resDup.statusCode, 409);

  // 4. Company Admin can list saved packages read-only; sales_user blocked
  const resList = makeRes();
  await app.routes['GET /api/admin/access-packages']({ ctx: { role: 'company_admin' } }, resList);
  assert.equal(resList.statusCode, 200);
  assert.equal(resList.payload.data.length, 1);

  const resSales = makeRes();
  await app.routes['GET /api/admin/access-packages']({ ctx: { role: 'sales_user' } }, resSales);
  assert.equal(resSales.statusCode, 403);

  // 5. Update same ID & delete
  const resUpd = makeRes();
  await app.routes['POST /api/admin/access-packages'](
    { ctx: { role: 'super_admin', name: 'Super' }, body: { id: created.id, name: 'Growth Pro', bi_modules: ['dashboard'] } },
    resUpd,
  );
  assert.equal(resUpd.statusCode, 200);
  assert.equal(resUpd.payload.data.name, 'Growth Pro');

  const resDel = makeRes();
  await app.routes['DELETE /api/admin/access-packages/:id'](
    { ctx: { role: 'super_admin', name: 'Super' }, params: { id: created.id } },
    resDel,
  );
  assert.equal(resDel.statusCode, 200);
  assert.equal(db.accessPackages.length, 0);
});
