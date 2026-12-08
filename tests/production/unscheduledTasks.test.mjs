import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { build } from 'esbuild';

function installLocalStorageShim() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

function createMockSupabaseController() {
  const state = {
    companyId: 'co-1',
    missingTable: false,
    rows: [],
    lastInsertPayload: null,
    lastUpdatePayload: null,
  };

  function makeQuery(table) {
    let op = 'select';
    let payload = null;
    const filters = [];
    let orderSpec = null;

    const execute = async () => {
      if (state.missingTable) {
        return {
          data: null,
          error: { code: 'PGRST205', message: `Could not find the table 'public.${table}'` },
        };
      }

      const matches = (row) =>
        filters.every(({ kind, col, val, expr }) => {
          if (kind === 'or') {
            return String(expr)
              .split(',')
              .some((part) => {
                const [c, opName, ...rest] = part.split('.');
                const v = rest.join('.');
                return opName === 'eq' ? row[c] === v : false;
              });
          }
          const cur = row[col];
          if (kind === 'eq') return cur === val;
          if (kind === 'gte') return String(cur ?? '') >= String(val);
          if (kind === 'lte') return String(cur ?? '') <= String(val);
          return true;
        });

      if (op === 'insert') {
        const list = (Array.isArray(payload) ? payload : [payload]).map((item, idx) => ({
          id: item.id || `sb-${state.rows.length + idx + 1}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...item,
        }));
        state.lastInsertPayload = list[0];
        state.rows.push(...list);
        return { data: list[0], error: null };
      }

      if (op === 'update') {
        state.lastUpdatePayload = { ...payload };
        let updated = null;
        state.rows = state.rows.map((r) => {
          if (!matches(r)) return r;
          updated = { ...r, ...payload, updated_at: new Date().toISOString() };
          return updated;
        });
        return { data: updated, error: null };
      }

      if (op === 'delete') {
        state.rows = state.rows.filter((r) => !matches(r));
        return { data: null, error: null };
      }

      let out = state.rows.filter(matches).map((r) => ({ ...r }));
      if (orderSpec) {
        const { col, ascending } = orderSpec;
        out.sort((a, b) => {
          const av = String(a[col] ?? '');
          const bv = String(b[col] ?? '');
          return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      return { data: out, error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      insert(row) {
        op = 'insert';
        payload = row;
        return builder;
      },
      update(patch) {
        op = 'update';
        payload = patch;
        return builder;
      },
      delete() {
        op = 'delete';
        return builder;
      },
      eq(col, val) {
        filters.push({ kind: 'eq', col, val });
        return builder;
      },
      gte(col, val) {
        filters.push({ kind: 'gte', col, val });
        return builder;
      },
      lte(col, val) {
        filters.push({ kind: 'lte', col, val });
        return builder;
      },
      or(expr) {
        filters.push({ kind: 'or', expr });
        return builder;
      },
      order(col, opts = {}) {
        orderSpec = { col, ascending: opts.ascending !== false };
        return builder;
      },
      single() {
        return execute();
      },
      maybeSingle() {
        return execute();
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };
    return builder;
  }

  globalThis.__UNSCHEDULED_TEST_SB__ = {
    state,
    supabase: {
      from: (table) => makeQuery(table),
    },
    getActiveCompanyId: () => state.companyId,
  };

  return state;
}

async function loadScheduledTasksModule() {
  const srcRoot = path.resolve(process.cwd(), 'src');
  const resolveAliasPlugin = {
    name: 'resolve-alias-with-supabase-mock',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^@\// }, (args) => {
        if (args.path === '@/lib/supabase') {
          return { path: args.path, namespace: 'mock-supabase' };
        }
        const rel = args.path.slice(2);
        const candidates = [
          path.join(srcRoot, `${rel}.ts`),
          path.join(srcRoot, `${rel}.tsx`),
          path.join(srcRoot, rel, 'index.ts'),
          path.join(srcRoot, rel),
        ];
        const hit = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
        if (!hit) {
          throw new Error(`Could not resolve alias import ${args.path}`);
        }
        return { path: hit };
      });

      pluginBuild.onLoad({ filter: /.*/, namespace: 'mock-supabase' }, () => ({
        contents: `
          export const supabase = globalThis.__UNSCHEDULED_TEST_SB__.supabase;
          export const getActiveCompanyId = () => globalThis.__UNSCHEDULED_TEST_SB__.getActiveCompanyId();
          export const isSupabaseConfigured = () => true;
        `,
        loader: 'js',
      }));
    },
  };

  const result = await build({
    entryPoints: [path.join(srcRoot, 'lib', 'scheduledTasks.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    plugins: [resolveAliasPlugin],
  });

  const code = result.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  return import(dataUrl);
}

installLocalStorageShim();
const mockState = createMockSupabaseController();
const mod = await loadScheduledTasksModule();

test('isUnscheduledTask and normaliseScheduledTask classify unscheduled vs scheduled tasks', () => {
  assert.equal(mod.isUnscheduledTask({ mode: 'unscheduled', status: 'Planned' }), true);
  assert.equal(mod.isUnscheduledTask({ mode: 'planned', status: 'Unscheduled' }), true);
  assert.equal(mod.isUnscheduledTask({ mode: 'planned', status: 'Planned' }), false);
  assert.equal(mod.isUnscheduledTask({ mode: 'actual', status: 'Completed' }), false);

  const norm = mod.normaliseScheduledTask({
    id: 't1',
    task_name: 'Tap M8 holes',
    member_name: '',
    mode: 'unscheduled',
  });
  assert.equal(norm.mode, 'unscheduled');
  assert.equal(norm.status, 'Unscheduled');
  assert.equal(norm.start_time, '');
  assert.equal(norm.end_time, '');
});

test('localStorage fallback separates unscheduled tasks from timelines and supports scheduling later', async () => {
  globalThis.localStorage.clear();
  mockState.missingTable = true;
  mockState.rows = [];

  const u1 = await mod.createScheduledTask({
    task_name: 'Deburring batch #4',
    member_name: 'Ravi',
    machine: 'VMC-01',
    task_date: '2026-12-08',
    start_time: '',
    end_time: '',
    mode: 'unscheduled',
    status: 'Unscheduled',
    notes: 'Before dispatch',
  });
  const u2 = await mod.createScheduledTask({
    task_name: 'Coolant check',
    member_name: '',
    task_date: '2026-12-08',
    start_time: '',
    end_time: '',
    mode: 'unscheduled',
    status: 'Unscheduled',
  });
  const p1 = await mod.createScheduledTask({
    task_name: 'Run flange op 10',
    member_name: 'Karthik',
    machine: 'CNC-02',
    task_date: '2026-12-08',
    start_time: '09:00',
    end_time: '11:30',
    mode: 'planned',
    status: 'Planned',
  });

  assert.equal(u1.local, true);
  assert.equal(u2.local, true);
  assert.equal(p1.local, true);

  // Timelines must exclude unscheduled tasks; Unscheduled page gets only unscheduled tasks.
  const scheduledBefore = await mod.fetchScheduledTasks();
  const unscheduledBefore = await mod.fetchUnscheduledTasks();
  assert.deepEqual(
    scheduledBefore.map((t) => t.task_name),
    ['Run flange op 10'],
  );
  assert.deepEqual(
    unscheduledBefore.map((t) => t.task_name).sort(),
    ['Coolant check', 'Deburring batch #4'],
  );

  // Schedule u1 onto Actual Timeline later
  const scheduledNow = await mod.scheduleTask(u1.id, {
    task_date: '2026-12-09',
    start_time: '14:00',
    end_time: '15:30',
    mode: 'actual',
    member_name: 'Ravi',
    machine: 'VMC-01',
  });
  assert.equal(scheduledNow.mode, 'actual');
  assert.equal(scheduledNow.status, 'Completed');
  assert.equal(scheduledNow.task_date, '2026-12-09');
  assert.equal(scheduledNow.start_time, '14:00');
  assert.equal(scheduledNow.end_time, '15:30');

  const unscheduledAfter = await mod.fetchUnscheduledTasks();
  const scheduledAfter = await mod.fetchScheduledTasks();
  assert.deepEqual(
    unscheduledAfter.map((t) => t.task_name),
    ['Coolant check'],
  );
  assert.deepEqual(
    scheduledAfter.map((t) => t.task_name).sort(),
    ['Deburring batch #4', 'Run flange op 10'],
  );

  // Move a planned task back to Unscheduled
  await mod.updateScheduledTask(p1.id, {
    mode: 'unscheduled',
    status: 'Unscheduled',
    start_time: '',
    end_time: '',
  });
  assert.deepEqual(
    (await mod.fetchUnscheduledTasks()).map((t) => t.task_name).sort(),
    ['Coolant check', 'Run flange op 10'],
  );

  // Delete an unscheduled task
  await mod.deleteScheduledTask(u2.id);
  assert.deepEqual(
    (await mod.fetchUnscheduledTasks()).map((t) => t.task_name),
    ['Run flange op 10'],
  );
});

test('Supabase persistence preserves NOT NULL empty time strings for unscheduled tasks and schedules cleanly', async () => {
  globalThis.localStorage.clear();
  mockState.missingTable = false;
  mockState.rows = [];
  mockState.lastInsertPayload = null;
  mockState.lastUpdatePayload = null;

  const created = await mod.createScheduledTask({
    task_name: 'Tool presetting',
    member_name: 'Arun',
    machine: 'HMC-01',
    task_date: '2026-12-08',
    start_time: '',
    end_time: '',
    mode: 'unscheduled',
    status: 'Unscheduled',
  });

  // Verify NOT NULL fields start_time & end_time are strings (never null/undefined)
  assert.equal(mockState.lastInsertPayload.start_time, '');
  assert.equal(mockState.lastInsertPayload.end_time, '');
  assert.equal(mockState.lastInsertPayload.mode, 'unscheduled');
  assert.equal(mockState.lastInsertPayload.status, 'Unscheduled');
  assert.equal(created.local, undefined);

  assert.equal((await mod.fetchUnscheduledTasks()).length, 1);
  assert.equal((await mod.fetchScheduledTasks()).length, 0);

  // Schedule onto Planned Timeline
  const updated = await mod.scheduleTask(created.id, {
    task_date: '2026-12-10',
    start_time: '08:30',
    end_time: '10:00',
    mode: 'planned',
    member_name: 'Arun',
    machine: 'HMC-01',
    notes: 'Ready for shift 1',
  });

  assert.equal(updated.mode, 'planned');
  assert.equal(updated.status, 'Planned');
  assert.equal((await mod.fetchUnscheduledTasks()).length, 0);
  assert.equal((await mod.fetchScheduledTasks()).length, 1);

  // Moving back to unscheduled must also send '' instead of null for start_time/end_time
  await mod.updateScheduledTask(created.id, {
    mode: 'unscheduled',
    status: 'Unscheduled',
    start_time: '',
    end_time: '',
  });
  assert.equal(mockState.lastUpdatePayload.start_time, '');
  assert.equal(mockState.lastUpdatePayload.end_time, '');
  assert.equal((await mod.fetchUnscheduledTasks()).length, 1);
  assert.equal((await mod.fetchScheduledTasks()).length, 0);
});
