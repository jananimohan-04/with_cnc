// Leads from a company list (Company name, Mobile Numbers, Email IDs, GST number ...) and from every tab of a workbook.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'sheet-tabs-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const load = (entry) => {
  const outfile = path.join(OUT, `${path.basename(entry)}.cjs`);
  require('esbuild').buildSync({ entryPoints: [path.join(ROOT, entry)], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    alias: { '@': path.join(ROOT, 'src') }, define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' } });
  return require(outfile);
};
const { parseCsv, parseTabs, isLeadHeader } = load('src/crm/backend/leads.ts');
const { categoryOf } = load('src/crm/lib/category.ts');
const { joinTabs } = load('src/crm/lib/excelTabs.ts');
const bytes = (rows) => new TextEncoder().encode(rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n'));
const GS = { fingerprintPrefix: 'gs-' };

const HEAD = ['District', 'Company name', 'Business category', 'Business type', 'Products / services', 'Mobile Numbers', 'Other Phone Numbers', 'Email IDs',
  'Address', 'State', 'District', 'City', 'Area', 'PIN code', 'Contact person', 'Designation', 'GST number', 'Websites', 'Source URLs', 'Search Input', 'Date & Time (IST)'];
const row = (o) => HEAD.map((h) => o[h] ?? '');
const A = row({ District: 'Chennai', 'Company name': 'Alpha Labs Pvt Ltd', 'Business category': 'Precision Components', 'Products / services': 'Bellows, fabrication', 'Mobile Numbers': '9000000001',
  'Email IDs': 'admin@alpha.test', 'PIN code': '600041', Websites: 'http://www.alpha.test/', 'Source URLs': 'https://list.test/a.pdf', 'Date & Time (IST)': '30-12-2026 23:20:31' });
const B = row({ 'Company name': 'Beta Valves', 'Mobile Numbers': '9000000002; 9000000003', 'Email IDs': 'sales@beta.test; info@beta.test', 'Contact person': 'Ravi', Designation: 'Manager', 'GST number': '33AAAAA0000A1Z5' });
const C = row({ 'Company name': 'Gamma Tools', 'Other Phone Numbers': '044-20000000', 'Email IDs': 'N/A' });

test('a company list: the company is the lead, nothing of the row is lost', () => {
  const f = parseCsv(bytes([HEAD, A, B, C]), 'x', GS);
  assert.deepEqual(f.rows.map((r) => r.errors), [[], [], []]);
  const [a, b, c] = f.rows.map((r) => r.values);
  assert.deepEqual([a.full_name, a.organization, a.phone, a.email, a.website, a.source], ['Alpha Labs Pvt Ltd', 'Alpha Labs Pvt Ltd', '9000000001', 'admin@alpha.test', 'http://www.alpha.test/', 'csv_import']);
  for (const t of ['Business category: Precision Components', 'Products / services: Bellows, fabrication', 'PIN code: 600041', 'Source URLs: https://list.test/a.pdf']) assert.ok(a.notes.includes(t), t);
  assert.equal(a.notes.match(/District: Chennai/g).length, 1);
  assert.deepEqual([categoryOf(a.notes), categoryOf(b.notes), categoryOf(null)], ['Precision Components', '', '']); // shown on the pipeline card
  assert.deepEqual([b.full_name, b.organization, b.job_title, b.phone, b.email], ['Ravi', 'Beta Valves', 'Manager', '9000000002', 'sales@beta.test']);
  assert.match(b.notes, /Other phones: 9000000003/); assert.match(b.notes, /Other e-mails: info@beta.test/); assert.match(b.notes, /GST number: 33AAAAA0000A1Z5/);
  assert.deepEqual([c.full_name, c.phone, c.email], ['Gamma Tools', '044-20000000', null]);
});

test('a list synced before is still known row by row', () => {
  // as it was read before: no name -> the e-mail's first part; the whole phone cell
  const rows = parseCsv(bytes([['Name', 'Company', 'Email', 'Phone', 'Timestamp'], ['', 'Delta', 'john.k@delta.test', '9000000004, 9000000005', 't1'], ['Asha', '', 'a@x.test', '9000000006', 't2']]), 'x', GS).rows;
  const old = parseCsv(bytes([['Name', 'Email', 'Phone', 'Timestamp'], ['John K', 'john.k@delta.test', '9000000004, 9000000005', 't1']]), 'x', GS).rows[0];
  assert.equal(rows[0].values.full_name, 'Delta');
  // the old row's own way of reading it is among the ids that are looked up
  assert.ok(rows[0].alt_ids.some((x) => [old.values.external_id, ...old.alt_ids].includes(x)));
  assert.equal(rows[1].alt_ids.length, 1);
});

test('all tabs of a Google Sheet: the linked tab once, the others after it, no-lead tabs named', () => {
  const again = [...A]; again[HEAD.length - 1] = '30-12-2026 23:20'; // the Excel copy writes the time in another way
  const tabs = [
    { name: 'Summary', rows: [['Total', '3'], ['x', 'y']] }, { name: 'CNC Leads', rows: [HEAD, again] },
    { name: 'Service Leads', rows: [['Company name', 'Mobile Numbers'], ['Alpha Labs Pvt Ltd', ''], ['Epsilon', '9000000009']] }, { name: 'Empty', rows: [] },
  ];
  const f = parseTabs(bytes([HEAD, A]), tabs, 'Google Sheet: s', GS);
  assert.deepEqual(f.tabs, [{ name: 'CNC Leads', rows: 1 }, { name: 'Service Leads', rows: 2 }]);
  assert.deepEqual(f.left_out, ['Summary', 'Empty']);
  assert.deepEqual(f.rows.map((r) => [r.values.full_name, r.values.campaign]), [['Alpha Labs Pvt Ltd', 'CNC Leads'], ['Alpha Labs Pvt Ltd', 'Service Leads'], ['Epsilon', 'Service Leads']]);
  // the linked tab keeps the ids it always had
  assert.equal(f.rows[0].values.external_id, parseCsv(bytes([HEAD, A]), 'x', GS).rows[0].values.external_id);
  // the linked tab is a cover page: the others still come in
  assert.equal(parseTabs(bytes([['Total', '3'], ['x', 'y']]), tabs, 's', GS).rows.length, 3);
  assert.throws(() => parseTabs(bytes([['Total'], ['x']]), [tabs[0]], 's', GS));
});

test('all tabs of an uploaded Excel file, with different columns', () => {
  const out = joinTabs([
    { name: 'One', rows: [['Name', 'Phone', 'Note'], ['A', '1', 'n']] }, { name: 'About', rows: [['Made by'], ['me']] },
    { name: 'Two', rows: [['phone', 'City', 'name'], ['2', 'X', 'B']] }, { name: 'Nothing', rows: [] },
  ], isLeadHeader);
  assert.deepEqual(out.head, ['Name', 'Phone', 'Note', 'City', 'Sheet tab']);
  assert.deepEqual(out.rows, [['A', '1', 'n', '', 'One'], ['B', '2', '', 'X', 'Two']]);
  assert.deepEqual(out.left, ['About', 'Nothing']);
  const f = parseCsv(bytes([out.head, ...out.rows]), 'x');
  assert.deepEqual(f.rows.map((r) => r.values.campaign), ['One', 'Two']);
  // one tab: as before; no heading of leads anywhere: the first tab, so the columns can be chosen by hand
  assert.deepEqual(joinTabs([{ name: 'One', rows: [['Name'], ['A']] }], isLeadHeader).head, ['Name']);
  assert.deepEqual(joinTabs([{ name: 'Z', rows: [['Foo'], ['A']] }, { name: 'Y', rows: [['Bar'], ['B']] }], isLeadHeader).head, ['Foo']);
});
