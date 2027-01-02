// A long Google Sheet comes in with few database calls, and nothing is lost or doubled on the way.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'sheet-speed-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 's.cjs');
require('esbuild').buildSync({
  entryPoints: [path.join(ROOT, 'src/crm/backend/googleSheets.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
  alias: { '@': path.join(ROOT, 'src') }, define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' },
});
const { googleSheetRoutes } = require(outfile);
const route = (method, p) => googleSheetRoutes.find((r) => r.method === method && r.path === p).handler;

/** A small stand-in for the database: unique external ids, a row called "BAD" is refused, `wait` ms per question. */
export function fakeDb({ wait = 0, offline } = {}) {
  const t = { crm_settings: [{ company_id: 'c', key: 'google_sheets', value: { sheets: [] } }], crm_leads: [], crm_lead_notes: [], crm_csv_imports: [] };
  const db = { t, calls: 0, tagged: null, offline };
  let n = 0;
  const from = (name) => {
    const rows = (t[name] ??= []);
    const where = []; let op = 'select', body, range, limit;
    const run = async () => {
      db.calls++;
      await new Promise((r) => setTimeout(r, wait));
      if (db.offline?.(op, name)) return { data: null, error: { code: '', message: 'TypeError: Failed to fetch' } };
      const hit = rows.filter((r) => where.every((f) => f(r)));
      if (op === 'insert') {
        const list = Array.isArray(body) ? body : [body];
        if (list.some((x) => x.full_name === 'BAD')) return { data: null, error: { code: '23514', message: 'violates check constraint' } };
        if (name === 'crm_leads' && list.some((x) => x.external_id && rows.some((r) => r.external_id === x.external_id))) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
        const made = list.map((x) => ({ id: `id-${String(++n).padStart(6, '0')}`, deleted_at: null, ...x }));
        rows.push(...made);
        return { data: made, error: null };
      }
      if (op === 'update') { hit.forEach((r) => Object.assign(r, body)); return { data: hit, error: null }; }
      if (op === 'upsert') { const r = rows.find((x) => x.key === body.key); if (r) Object.assign(r, body); else rows.push(body); return { data: [body], error: null }; }
      let data = hit;
      if (range) data = data.slice(range[0], range[1] + 1);
      if (limit) data = data.slice(0, limit);
      db.most = Math.max(db.most ?? 0, data.length);
      return { data: structuredClone(data), error: null, count: hit.length };
    };
    const q = {
      select: () => q, order: () => q, ilike: () => q, or: () => q, not: () => q,
      eq: (k, v) => { where.push((r) => r[k] === v); return q; }, is: (k, v) => { where.push((r) => (r[k] ?? null) === v); return q; },
      in: (k, v) => { const s = new Set(v); where.push((r) => s.has(r[k])); return q; },
      range: (a, b) => { range = [a, b]; return q; }, limit: (x) => { limit = x; return q; },
      insert: (b) => { op = 'insert'; body = b; return q; }, update: (b) => { op = 'update'; body = b; return q; }, upsert: (b) => { op = 'upsert'; body = b; return q; },
      then: (ok, no) => run().then(ok, no),
    };
    return q;
  };
  db.ctx = { db: { from, rpc: async (fn, a) => { db.calls++; if (fn === 'crm_tag_sheet_leads') db.tagged = a.p_leads; return { data: [], error: null }; } }, companyId: 'c', userId: 'u', role: 'owner' };
  return db;
}
const HEAD = 'Company name,Business category,Business type,Mobile Numbers,Email IDs,PIN code,Contact person';
const line = (i, name = `Company ${i}`) => `${name},Parts,Maker,9${String(i).padStart(9, '0')},,600001,${name === 'BAD' ? name : `Person of ${name}`}`;
/** the linked tab only: the other tabs are refused, as when Google does not give them */
let reads = 0;
const google = (csv) => { reads = 0; globalThis.fetch = async (url) => { reads++; return String(url).includes('xlsx') ? new Response('', { status: 400 }) : new Response(csv, { headers: { 'content-type': 'text/csv' } }); }; };
const connect = (ctx) => route('POST', '/google-sheets')(ctx, { body: { url: 'https://docs.google.com/spreadsheets/d/AAAAAAAAAAAAAAAAAAAAAAAA/edit#gid=0', name: 's' }, params: {}, query: new URLSearchParams() });
const sync = (ctx, q = '') => route('POST', '/google-sheets/sync')(ctx, { params: {}, query: new URLSearchParams(q) });
const names = (db) => db.t.crm_leads.map((l) => l.full_name);

test('3000 rows, 1000 of them again: few calls, all in once, each repeat noted once', async () => {
  const rows = Array.from({ length: 2000 }, (_, i) => line(i));
  for (let i = 0; i < 1000; i++) rows.push(line(i, `Company ${i} again`));
  google([HEAD, ...rows].join('\n'));
  const db = fakeDb();
  const { result } = await connect(db.ctx);
  assert.deepEqual([result.created, result.came_again, result.failed, result.total], [2000, 1000, 0, 3000]);
  assert.equal(new Set(names(db)).size, 2000);
  assert.equal(db.t.crm_lead_notes.length, 1000);
  assert.ok(db.t.crm_lead_notes.every((n) => /\[ref gs-[0-9a-f]{16}\]$/.test(n.body)));
  assert.equal(db.t.crm_leads.filter((l) => l.tags.includes('came again')).length, 1000);
  assert.equal(db.tagged.length, 2000);
  assert.ok(db.calls < 60, `${db.calls} calls`);
  assert.equal(reads, 2, 'the sheet is read once (the linked tab and the workbook)');
  const again = (await sync(db.ctx)).data[0];
  assert.deepEqual([again.created, again.came_again, again.skipped], [0, 0, 3000]);
});

test('the automatic sync waits for the sheet that is still being connected', async () => {
  google([HEAD, ...Array.from({ length: 900 }, (_, i) => line(i))].join('\n'));
  const db = fakeDb({ wait: 5 });
  const first = connect(db.ctx);
  while (!db.t.crm_settings[0].value.sheets.length) await new Promise((r) => setTimeout(r, 1));
  const [a, b] = await Promise.all([first, sync(db.ctx, 'auto=1')]);
  assert.equal(a.result.created, 900);
  assert.equal(b.data[0].created, 900); // the same run's answer
  assert.equal(db.t.crm_leads.length, 900);
  assert.equal(db.t.crm_csv_imports.length, 1);
});

test('a refused row does not stop the others, and rows another computer just saved are skipped', async () => {
  google([HEAD, ...Array.from({ length: 300 }, (_, i) => line(i, i === 77 ? 'BAD' : undefined))].join('\n'));
  const db = fakeDb();
  const { result } = await connect(db.ctx);
  assert.deepEqual([result.created, result.failed], [299, 1]);

  const two = fakeDb({ wait: 5 }); // two computers on the same sheet at the same moment
  two.t.crm_settings = structuredClone(db.t.crm_settings);
  const other = { ...two.ctx, companyId: 'c', userId: 'u2' };
  const copy = path.join(OUT, 'other.cjs'); fs.copyFileSync(outfile, copy);
  const sync2 = require(copy).googleSheetRoutes.find((r) => r.method === 'POST' && r.path === '/google-sheets/sync').handler;
  const [a, b] = await Promise.all([sync(two.ctx), sync2(other, { params: {}, query: new URLSearchParams() })]);
  assert.equal(a.data[0].created + b.data[0].created, 299);
  assert.equal(new Set(names(two)).size, two.t.crm_leads.length);
});

test('no internet: it stops at once and says so, and the next sync brings the rest', async () => {
  google([HEAD, ...Array.from({ length: 2000 }, (_, i) => line(i))].join('\n'));
  let saves = 0;
  const db = fakeDb({ offline: (op, name) => op === 'insert' && name === 'crm_leads' && ++saves > 4 });
  const { result } = await connect(db.ctx);
  assert.match(result.error, /internet connection was lost/);
  assert.ok(saves < 10, `${saves} tries`);
  db.offline = null;
  assert.equal(db.t.crm_leads.length, 800);
  assert.equal((await sync(db.ctx)).data[0].created, 1200);
  assert.equal(new Set(names(db)).size, 2000);
});

test('the Sales Pipeline gets every active lead once, without the notes', async () => {
  const board = path.join(OUT, 'leads.cjs');
  require('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'src/crm/backend/leads.ts')], outfile: board, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    alias: { '@': path.join(ROOT, 'src') }, define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' } });
  const { leadRoutes } = require(board);
  const at = (p) => leadRoutes.findIndex((r) => r.method === 'GET' && r.path === p);
  assert.ok(at('/leads/board') >= 0 && at('/leads/board') < at('/leads/:lead_id')); // not taken for a lead called "board"
  const db = fakeDb();
  db.t.crm_leads = Array.from({ length: 8500 }, (_, i) => ({ id: `l${i}`, company_id: i % 17 ? 'c' : 'other', full_name: `N${i}`, status: i % 5 ? 'new' : 'lost', deleted_at: i % 100 ? null : 'x', archived_at: null }));
  const want = db.t.crm_leads.filter((l) => l.company_id === 'c' && !l.deleted_at).length;
  let columns = '';
  const from = db.ctx.db.from;
  db.ctx.db.from = (name) => { const q = from(name); const select = q.select; q.select = (c, o) => { if (name === 'crm_leads' && /full_name/.test(c)) columns = c; return select(c, o); }; return q; };
  const out = await leadRoutes[at('/leads/board')].handler(db.ctx, { params: {}, query: new URLSearchParams() });
  assert.deepEqual([out.data.length, out.total, new Set(out.data.map((l) => l.id)).size], [want, want, want]);
  assert.ok(db.most <= 1000, 'at most 1000 rows at a time');
  assert.doesNotMatch(columns, /notes/);
});

test('a Sales person: the leads of the day come with the board, and sheets and lists are left to an admin', async () => {
  google([HEAD, line(1)].join('\n'));
  const db = fakeDb();
  await connect(db.ctx);
  const { leadRoutes } = require(path.join(OUT, 'leads.cjs'));
  const run = (p, ctx, req = {}) => leadRoutes.find((r) => r.path === p).handler(ctx, { params: {}, query: new URLSearchParams(), ...req });
  const as = (answers, role = 'salesperson') => { const asked = []; return { ...db.ctx, role, asked, db: { ...db.ctx.db, rpc: async (fn) => { asked.push(fn); return answers[fn] ?? { data: null, error: null }; } } }; };
  const yes = as({ crm_is_sales: { data: true, error: null }, crm_take_daily_leads: { data: { sales: true, day: '2027-01-02', per_day: 100, ids: ['a', 'b'] }, error: null } });
  assert.deepEqual((await run('/leads/board', yes)).today, { day: '2027-01-02', per_day: 100, ids: ['a', 'b'] });
  const calls = db.calls;
  assert.deepEqual(await sync(yes, 'auto=1'), { data: [] });
  await assert.rejects(sync(yes), /CRM admin or manager/);
  await assert.rejects(route('POST', '/google-sheets/:id/sync')(yes, { params: { id: db.t.crm_settings[0].value.sheets[0].id }, query: new URLSearchParams() }), /CRM admin or manager/);
  await assert.rejects(run('/leads/import', yes, { formData: new Map([['file', new Blob(['Name\nA'])]]) }), /CRM admin or manager/);
  assert.ok(db.calls - calls < 5, 'nothing was synced');

  // another User, and a company where the SQL has not run: as before
  const missing = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
  for (const ctx of [as({ crm_take_daily_leads: { data: { sales: false }, error: null }, crm_is_sales: { data: false, error: null } }), as({ crm_take_daily_leads: missing, crm_is_sales: missing })]) {
    const board = await run('/leads/board', ctx);
    assert.equal(board.today, null); assert.equal(board.today_problem, undefined);
    assert.equal((await sync(ctx)).data.length, 1);
  }
  assert.match((await run('/leads/board', as({ crm_take_daily_leads: { data: null, error: { code: '57014', message: 'timeout' } } }))).today_problem, /timeout/);
  const boss = as({}, 'owner'); await run('/leads/board', boss); assert.deepEqual(boss.asked, []);
});
