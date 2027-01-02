// The Sheet filter of Leads and the Sales Pipeline: which leads came from which file or Google Sheet.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'sheet-files-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const load = (entry) => {
  const outfile = path.join(OUT, `${path.basename(entry)}.cjs`);
  require('esbuild').buildSync({ entryPoints: [path.join(ROOT, entry)], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    alias: { '@': path.join(ROOT, 'src') }, define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' } });
  return require(outfile);
};
const { sheetFiles, leadsOfSheets, ANY_SHEET, OTHER_SHEET } = load('src/crm/lib/sheetFiles.ts');

const line = (filename, by, at, imported_rows = 2) => ({ filename, created_by: by, created_at: `2026-12-10T${at}Z`, imported_rows });
const lead = (id, by, at, over = {}) => ({ id, created_by: by, created_at: `2026-12-10T${at}Z`, source: 'facebook', external_id: null, archived_at: null, ...over });
const imports = [
  line('leads.xlsx', 'A', '10:00:30'), line('Google Sheet: sheet 1', 'A', '10:05:00'), line('leads.xlsx', 'A', '12:00:00'),
  line('nothing new.csv', 'A', '10:00:10', 0), line('b.csv', 'B', '10:00:20'),
];
const leads = [
  lead('1', 'A', '10:00:00'), lead('2', 'A', '10:00:29.5', { archived_at: 'x' }), lead('3', 'A', '10:04:59'), lead('4', 'A', '11:59:00'),
  lead('5', 'B', '10:00:00'), lead('typed', 'A', '10:00:01', { source: 'manual' }), lead('direct', null, '10:00:01', { external_id: '99' }),
  lead('late', 'A', '11:00:00'), lead('unknown', 'A', '15:00:00', { external_id: 'l:1' }), lead('unknown2', 'C', '15:00:00', { source: 'csv_import' }),
];

test('each lead belongs to the import that made it', () => {
  const files = sheetFiles(imports, leads);
  assert.deepEqual(files.map((f) => [f.key, f.label, f.count, f.lead_ids]), [
    ['b.csv', 'b.csv', 1, ['5']],
    ['leads.xlsx', 'leads.xlsx', 2, ['1', '2', '4']],
    ['Google Sheet: sheet 1', 'sheet 1 (Google Sheet)', 1, ['3']],
    [OTHER_SHEET, 'Other imported list', 2, ['unknown', 'unknown2']],
  ]);
  assert.deepEqual([...leadsOfSheets(files, ['b.csv', 'Google Sheet: sheet 1'])], ['5', '3']);
  assert.equal(leadsOfSheets(files, [ANY_SHEET]).size, 7);
  assert.equal(leadsOfSheets(files, ['gone.csv']).size, 0);
});

test('GET /leads?sheet= pages through the leads of that sheet only', async () => {
  const { leadRoutes } = load('src/crm/backend/leads.ts');
  const route = (p) => leadRoutes.find((r) => r.method === 'GET' && r.path === p).handler;
  // 2300 leads, every second one from the file, more than one database page
  const many = Array.from({ length: 2300 }, (_, i) => lead(`m${i}`, i % 2 ? 'A' : null, '10:00:00'));
  const from = (t) => {
    let rows = t === 'crm_leads' ? many : t === 'crm_csv_imports' ? imports : [];
    const count = rows.length;
    const q = new Proxy({}, { get: (_, k) => (k === 'then' ? (ok, no) => Promise.resolve({ data: rows, error: null, count }).then(ok, no)
      : (...a) => { if (k === 'range') rows = rows.slice(a[0], Math.min(a[1] + 1, a[0] + 1000)); return q; }) });
    return q;
  };
  const ctx = { companyId: 'co', userId: 'u', role: 'owner', db: { from, rpc: async () => ({ data: [], error: null }) } };
  const ask = (s) => ({ params: {}, body: null, query: new URLSearchParams(s) });
  const out = await route('/leads')(ctx, ask('sheet=leads.xlsx&page=46&page_size=25'));
  assert.equal(out.pagination.total, 1150);
  assert.deepEqual([out.data.length, out.data[0].id, out.data[24].id], [25, 'm2251', 'm2299']);
  assert.equal((await route('/leads')(ctx, ask('page_size=25'))).pagination.total, 2300);
  const csv = await route('/leads/export')(ctx, ask('sheet=leads.xlsx'));
  assert.equal(csv.trim().split('\n').length, 1151);
});
