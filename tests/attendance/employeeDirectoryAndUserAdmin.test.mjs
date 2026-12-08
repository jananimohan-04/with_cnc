import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const registerAttendanceRoutes = require('../../server/retail_backend/attendanceHandler.cjs');

function makeMockApp() {
  const routes = {};
  const add = (method) => (routePath, handler) => {
    routes[`${method} ${routePath}`] = handler;
  };
  return {
    get: add('GET'),
    post: add('POST'),
    put: add('PUT'),
    patch: add('PATCH'),
    delete: add('DELETE'),
    routes,
  };
}

function makeRes() {
  return {
    statusCode: 200,
    payload: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(body) {
      this.payload = body;
      return this;
    },
  };
}

function createAttendanceBackendHarness({
  companyUsers = [],
  employees = [],
  hasProfileColumn = true,
} = {}) {
  const state = {
    hasProfileColumn,
    employees: employees.map((e) => ({ ...e })),
    auditLogs: [],
    idSeq: 0,
  };

  const tokenUsers = {
    'tok-super': { id: 'auth-super', email: 'super@example.com' },
    'tok-admin-a': { id: 'auth-admin-a', email: 'admin-a@example.com' },
  };

  const admin = {
    from(table) {
      let op = 'select';
      let insertRows = null;
      let updatePatch = null;
      const eqFilters = {};
      const ilikeFilters = {};
      const applyFilters = (rows) =>
        rows.filter((row) => {
          const eqOk = Object.entries(eqFilters).every(([k, v]) => String(row[k] ?? '') === String(v ?? ''));
          const ilikeOk = Object.entries(ilikeFilters).every(
            ([k, v]) => String(row[k] ?? '').toLowerCase() === String(v ?? '').toLowerCase(),
          );
          return eqOk && ilikeOk;
        });

      const builder = {
        select() {
          return builder;
        },
        insert(payload) {
          op = 'insert';
          insertRows = Array.isArray(payload) ? payload : [payload];
          return builder;
        },
        update(patch) {
          op = 'update';
          updatePatch = patch;
          return builder;
        },
        delete() {
          op = 'delete';
          return builder;
        },
        eq(col, val) {
          eqFilters[col] = val;
          return builder;
        },
        ilike(col, val) {
          ilikeFilters[col] = val;
          return builder;
        },
        in() {
          return builder;
        },
        gte() {
          return builder;
        },
        lte() {
          return builder;
        },
        limit() {
          return builder;
        },
        order(col, opts = {}) {
          const asc = opts.ascending !== false;
          state._orderCol = col;
          state._orderAsc = asc;
          return builder;
        },
        async maybeSingle() {
          const res = await execute(true);
          if (res.error) return res;
          return { data: res.data?.[0] ?? null, error: null };
        },
        async single() {
          const res = await execute(true);
          if (res.error) return res;
          const row = Array.isArray(res.data) ? res.data[0] : res.data;
          if (!row) return { data: null, error: { message: 'No rows found' } };
          return { data: row, error: null };
        },
        then(resolve, reject) {
          return execute(false).then(resolve, reject);
        },
      };

      async function execute(isSingle) {
        if (table === 'company_users') {
          const matches = applyFilters(companyUsers);
          return { data: isSingle ? matches.slice(0, 1) : matches, error: null };
        }
        if (table === 'bi_attendance_audit_logs') {
          if (op === 'insert' && insertRows) {
            state.auditLogs.push(...insertRows.map((r) => ({ ...r })));
            return { data: insertRows, error: null };
          }
          return { data: [...state.auditLogs], error: null };
        }
        if (table === 'bi_attendance_employees') {
          if (op === 'select') {
            let rows = applyFilters(state.employees).map((r) => ({ ...r }));
            if (state._orderCol) {
              const col = state._orderCol;
              const dir = state._orderAsc ? 1 : -1;
              rows.sort((a, b) => String(a[col] ?? '').localeCompare(String(b[col] ?? '')) * dir);
            }
            return { data: rows, error: null };
          }
          if (op === 'insert' && insertRows) {
            for (const row of insertRows) {
              if (!state.hasProfileColumn && Object.prototype.hasOwnProperty.call(row, 'profile')) {
                return {
                  data: null,
                  error: {
                    code: 'PGRST204',
                    message: "Could not find the 'profile' column of 'bi_attendance_employees' in the schema cache",
                  },
                };
              }
            }
            const created = insertRows.map((row) => ({
              id: row.id || `emp-${++state.idSeq}`,
              ...row,
            }));
            state.employees.push(...created);
            return { data: created, error: null };
          }
          if (op === 'update' && updatePatch) {
            if (!state.hasProfileColumn && Object.prototype.hasOwnProperty.call(updatePatch, 'profile')) {
              return {
                data: null,
                error: {
                  code: '42703',
                  message: 'column "profile" of relation "bi_attendance_employees" does not exist',
                },
              };
            }
            const matches = applyFilters(state.employees);
            const updated = matches.map((row) => {
              Object.assign(row, updatePatch);
              return { ...row };
            });
            return { data: updated, error: null };
          }
          if (op === 'delete') {
            const matches = applyFilters(state.employees);
            const ids = new Set(matches.map((m) => m.id));
            state.employees = state.employees.filter((e) => !ids.has(e.id));
            return { data: matches, error: null };
          }
        }
        return { data: [], error: null };
      }

      return builder;
    },
  };

  const SB = {
    enabled: true,
    admin,
    authUserFromToken: async (tok) => tokenUsers[tok] || null,
  };

  const app = makeMockApp();
  const db = {};
  let uidSeq = 0;
  registerAttendanceRoutes({
    app,
    SB,
    db,
    save: () => {},
    uid: (prefix = '') => `${prefix}local-${++uidSeq}`,
  });

  return { app, state };
}

test('attendance backend unpacks profile salaries, masks face vectors, enforces company scoping, and handles missing profile column', async () => {
  const { app, state } = createAttendanceBackendHarness({
    companyUsers: [
      { id: 'cu-super', auth_user_id: 'auth-super', email: 'super@example.com', role: 'SUPER_ADMIN', status: 'Active', company_id: 'co-a', active_company_id: 'co-a' },
      { id: 'cu-admin-a', auth_user_id: 'auth-admin-a', email: 'admin-a@example.com', role: 'COMPANY_ADMIN', status: 'Active', company_id: 'co-a', active_company_id: 'co-a' },
    ],
    employees: [
      {
        id: 'emp-a1',
        company_id: 'co-a',
        employee_code: 'EMP001',
        first_name: 'Karthik',
        last_name: 'R',
        designation: 'CNC Setter',
        is_active: true,
        face_embeddings: [Array.from({ length: 128 }, (_, i) => i * 0.01)],
        profile: {
          salary_type: 'monthly',
          hourly_salary: 180,
          day_salary: 1400,
          half_day_salary: 700,
          monthly_salary: 32000,
          employee_type: 'permanent',
        },
      },
      {
        id: 'emp-b1',
        company_id: 'co-b',
        employee_code: 'EMP002',
        first_name: 'Meena',
        last_name: 'S',
        designation: 'Quality Lead',
        is_active: true,
        face_embeddings: [],
        profile: { salary_type: 'day', day_salary: 1600, monthly_salary: 0 },
      },
    ],
  });

  // 1) Company Admin only sees co-a even if ?company_id=co-b is passed
  const resAdmin = makeRes();
  await app.routes['GET /api/attendance/employees'](
    { headers: { authorization: 'Bearer tok-admin-a' }, query: { company_id: 'co-b' } },
    resAdmin,
  );
  assert.equal(resAdmin.statusCode, 200);
  assert.equal(resAdmin.payload.employees.length, 1);
  const k = resAdmin.payload.employees[0];
  assert.equal(k.id, 'emp-a1');
  assert.equal(k.employee_name, 'Karthik R');
  assert.equal(k.salary_type, 'monthly');
  assert.equal(k.hourly_salary, 180);
  assert.equal(k.day_salary, 1400);
  assert.equal(k.half_day_salary, 700);
  assert.equal(k.monthly_salary, 32000);
  assert.equal(k.is_enrolled, true);
  assert.equal(k.embeddings_count, 1);
  assert.equal('face_embeddings' in k, false);

  // 2) Super Admin can switch to co-b via ?company_id=co-b
  const resSuperB = makeRes();
  await app.routes['GET /api/attendance/employees'](
    { headers: { authorization: 'Bearer tok-super' }, query: { company_id: 'co-b' } },
    resSuperB,
  );
  assert.equal(resSuperB.statusCode, 200);
  assert.equal(resSuperB.payload.employees.length, 1);
  assert.equal(resSuperB.payload.employees[0].first_name, 'Meena');
  assert.equal(resSuperB.payload.employees[0].day_salary, 1600);
  assert.equal(resSuperB.payload.employees[0].is_enrolled, false);

  // 3) Create employee succeeds cleanly even when Supabase schema lacks the optional `profile` column
  state.hasProfileColumn = false;
  const resCreate = makeRes();
  await app.routes['POST /api/attendance/employees'](
    {
      headers: { authorization: 'Bearer tok-super' },
      query: {},
      body: {
        company_id: 'co-b',
        employee_code: 'EMP003',
        first_name: 'Prakash',
        last_name: 'K',
        designation: 'VMC Operator',
        profile: { salary_type: 'monthly', monthly_salary: 28000 },
      },
    },
    resCreate,
  );
  assert.equal(resCreate.statusCode, 200);
  assert.equal(resCreate.payload.ok, true);
  assert.equal(resCreate.payload.employee.company_id, 'co-b');
  assert.equal(resCreate.payload.employee.employee_name, 'Prakash K');
  assert.equal(resCreate.payload.employee.monthly_salary, 28000);

  // 4) Super Admin enroll + delete work cross-company, while Company Admin cannot mutate co-b
  state.hasProfileColumn = true;
  const createdId = resCreate.payload.employee.id;
  const resEnrollDenied = makeRes();
  await app.routes['POST /api/attendance/enroll'](
    {
      headers: { authorization: 'Bearer tok-admin-a' },
      body: { employee_id: createdId, vectors: [Array(128).fill(0.1)], biometric_consent: true },
    },
    resEnrollDenied,
  );
  assert.notEqual(resEnrollDenied.statusCode, 200);
  assert.equal(state.employees.find((e) => e.id === createdId).biometric_consent, undefined);

  const resEnrollSuper = makeRes();
  await app.routes['POST /api/attendance/enroll'](
    {
      headers: { authorization: 'Bearer tok-super' },
      body: { employee_id: createdId, vectors: [Array(128).fill(0.2)], biometric_consent: true },
    },
    resEnrollSuper,
  );
  assert.equal(resEnrollSuper.statusCode, 200);
  assert.equal(resEnrollSuper.payload.employee.enrolled_samples_count, 1);

  const resDeleteDenied = makeRes();
  await app.routes['DELETE /api/attendance/employees/:id'](
    { headers: { authorization: 'Bearer tok-admin-a' }, params: { id: createdId } },
    resDeleteDenied,
  );
  // Company Admin delete query scopes by company_id=co-a so co-b employee remains untouched
  assert.equal(state.employees.some((e) => e.id === createdId), true);

  const resDeleteSuper = makeRes();
  await app.routes['DELETE /api/attendance/employees/:id'](
    { headers: { authorization: 'Bearer tok-super' }, params: { id: createdId } },
    resDeleteSuper,
  );
  assert.equal(resDeleteSuper.statusCode, 200);
  assert.equal(resDeleteSuper.payload.ok, true);
  assert.equal(state.employees.some((e) => e.id === createdId), false);
});

async function bundleFrontendModules(relEntries) {
  const srcRoot = path.resolve(process.cwd(), 'src');
  const plugin = {
    name: 'resolve-frontend-mocks',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /retail\/api(\.js)?$/ }, () => ({
        path: 'mock-retail-api',
        namespace: 'mock-retail-api',
      }));
      pluginBuild.onResolve({ filter: /^@\// }, (args) => {
        if (args.path === '@/lib/supabase') return { path: args.path, namespace: 'mock-sb' };
        if (args.path === '@/contexts/AuthContext') return { path: args.path, namespace: 'mock-auth' };
        const rel = args.path.slice(2);
        const candidates = [
          path.join(srcRoot, `${rel}.ts`),
          path.join(srcRoot, `${rel}.tsx`),
          path.join(srcRoot, `${rel}.js`),
          path.join(srcRoot, rel),
        ];
        const hit = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
        if (!hit) throw new Error(`Missing alias target ${args.path}`);
        return { path: hit };
      });
      pluginBuild.onResolve({ filter: /^(react|react-dom)$/ }, (args) => ({
        path: args.path,
        namespace: 'mock-react',
      }));
      pluginBuild.onResolve({ filter: /^lucide-react$/ }, (args) => ({
        path: args.path,
        namespace: 'mock-icons',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-sb' }, () => ({
        contents: `
          export const supabase = {
            auth: {
              getSession: async () => ({ data: { session: { access_token: 'tok-test' } } }),
            },
          };
        `,
        loader: 'js',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-retail-api' }, () => ({
        contents: `
          export const resolveUrl = (u) => 'http://test.local' + u;
          export const universalFetch = (...args) => globalThis.__ATT_TEST_FETCH__(...args);
        `,
        loader: 'js',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-auth' }, () => ({
        contents: `export const useAuth = () => ({});`,
        loader: 'js',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-react' }, () => ({
        contents: `
          export const useMemo = (fn) => fn();
          export default new Proxy({}, { get: (_t, k) => String(k) });
        `,
        loader: 'js',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-icons' }, () => ({
        contents: `
          const Icon = () => null;
          export const Route = Icon, Milestone = Icon, ClipboardList = Icon, LayoutDashboard = Icon,
            Mail = Icon, TrendingUp = Icon, Users = Icon, FileText = Icon, Cog = Icon, Boxes = Icon,
            SlidersHorizontal = Icon, ShoppingCart = Icon, Factory = Icon, Calculator = Icon,
            BarChart3 = Icon, Settings = Icon, Building2 = Icon, BookOpen = Icon, Scale = Icon,
            Landmark = Icon, Wallet = Icon, Archive = Icon, Store = Icon, Package = Icon,
            FolderTree = Icon, Receipt = Icon, ShieldCheck = Icon, Tag = Icon, MapPin = Icon,
            Wrench = Icon, Briefcase = Icon, MessageSquare = Icon, Camera = Icon, Network = Icon,
            Layers = Icon, PhoneCall = Icon, Smartphone = Icon, MessageCircle = Icon,
            Contact = Icon, Send = Icon, Inbox = Icon;
        `,
        loader: 'js',
      }));
    },
  };

  const out = [];
  for (const entry of relEntries) {
    const res = await build({
      entryPoints: [path.join(srcRoot, entry)],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      plugins: [plugin],
    });
    const dataUrl = `data:text/javascript;base64,${Buffer.from(res.outputFiles[0].text, 'utf8').toString('base64')}`;
    out.push(await import(dataUrl));
  }
  return out;
}

const [navMod, permMod, empSvcMod] = await bundleFrontendModules([
  'config/navigation.ts',
  'config/permissions.ts',
  'modules/ai-attendance/services/employeeService.ts',
]);

test('User Admin is registered in Administration navigation, pageTitles, and permissions catalog', () => {
  const adminSec = navMod.navSections.find((s) => s.label === 'Administration');
  assert.ok(adminSec);
  const userAdminItem = adminSec.items.find((i) => i.page === 'admin/user-admin');
  assert.ok(userAdminItem);
  assert.equal(userAdminItem.label, 'User Admin');
  assert.deepEqual(userAdminItem.roles, ['SUPER_ADMIN', 'COMPANY_ADMIN']);
  assert.equal(userAdminItem.module, 'admin-user-admin');
  assert.equal(navMod.pageTitles['admin/user-admin'], 'User Admin');

  assert.equal(permMod.PAGE_MODULE['admin/user-admin'], 'admin-user-admin');
  const modEntry = permMod.MODULE_CATALOG.find((m) => m.key === 'admin-user-admin');
  assert.ok(modEntry);
  assert.equal(modEntry.category, 'Administration');
});

test('employeeService normalises unpacked profile salaries and uses backend attendance endpoints with auth header', async () => {
  const calls = [];
  globalThis.__ATT_TEST_FETCH__ = async (url, init) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify({
        ok: true,
        employees: [
          {
            id: 'e1',
            company_id: 'co-1',
            employee_code: 'EMP101',
            full_name: 'Suresh',
            status: 'Active',
            profile: {
              salary_type: 'monthly',
              hourly_salary: 200,
              day_salary: 1500,
              half_day_salary: 750,
              monthly_salary: 35000,
            },
            is_enrolled: true,
            embeddings_count: 3,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const list = await empSvcMod.employeeService.getEmployees('co-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://test.local/api/attendance/employees?company_id=co-1');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok-test');
  assert.equal(list.length, 1);
  assert.equal(list[0].salary_type, 'monthly');
  assert.equal(list[0].hourly_salary, 200);
  assert.equal(list[0].day_salary, 1500);
  assert.equal(list[0].half_day_salary, 750);
  assert.equal(list[0].monthly_salary, 35000);
  assert.equal(list[0].is_enrolled, true);
  assert.equal(list[0].embeddings_count, 3);
});
