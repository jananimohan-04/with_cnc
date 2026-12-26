// CRM quotations: what is stored for a document (the total is worked out from the items, never taken from the page).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-quotes-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 'quotes.cjs');
require('esbuild').buildSync({
  entryPoints: [path.join(ROOT, 'src/crm/backend/quotes.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
  alias: { '@': path.join(ROOT, 'src') }, define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' },
});
const { quoteBody, quoteRoutes } = require(outfile);
const line = (o) => ({ description: 'Lathe', qty: '1', unit: 'Nos', unitPrice: '100', discount: '', ...o });
const doc = (o) => ({ doc_date: '2026-12-26', client: { name: 'A' }, lines: [line()], tax: { cgst: '9', sgst: '9', igst: '0' }, ...o });

test('the total comes from the items; empty rows are left out', () => {
  const q = quoteBody(doc({ total: 1, client: { name: ' A ', gstin: '33aa' }, lines: [line({ qty: '2', unitPrice: '1,000', discount: '10' }), line({ description: '', unitPrice: '' })] }));
  assert.equal(q.total, 2124);
  assert.equal(q.lines.length, 1);
  assert.deepEqual([q.client.name, q.client.gstin], ['A', '33AA']);
});
test('0% GST adds nothing', () => assert.equal(quoteBody(doc({ tax: { cgst: '0', sgst: '0', igst: '0' } })).total, 100));
test('incomplete documents are refused', () => {
  for (const bad of [{ client: {} }, { lines: [] }, { doc_date: '' }, { lines: [line({ qty: '0' })] }, { lines: [line({ unitPrice: 'x' })] }, { lines: [line({ description: '' })] }]) assert.throws(() => quoteBody(doc(bad)));
});
test('only managers and above change products; viewers make no quotations', async () => {
  const run = (method, p, role) => quoteRoutes.find((r) => r.method === method && r.path === p).handler({ role, companyId: 'c', userId: 'u', db: { from: () => assert.fail('reached the database') } }, { params: {}, body: { name: 'x', price: 1 }, query: new URLSearchParams() });
  for (const role of ['salesperson', 'viewer', 'marketing']) await assert.rejects(run('POST', '/products', role), /owners, admins and managers/);
  for (const role of ['viewer', 'marketing']) await assert.rejects(run('POST', '/quotes', role), /not make them/);
});
