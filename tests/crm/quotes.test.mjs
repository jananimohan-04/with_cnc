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

// ---- the payment link in the WhatsApp / e-mail text
const shareOut = path.join(OUT, 'share.cjs');
require('esbuild').buildSync({
  stdin: { contents: "export * from './src/lib/shareDoc'; export { KIND_LABEL } from './src/crm/lib/quotes';", resolveDir: ROOT, loader: 'ts' },
  outfile: shareOut, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent', external: ['canvas'], loader: { '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl', '.css': 'empty' },
  alias: { '@': path.join(ROOT, 'src') }, define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' },
});
const { addPayLink, removePayLink, salesDocShareDoc, KIND_LABEL } = require(shareOut);
test('a CRM invoice is called Sales Invoice', () => assert.equal(KIND_LABEL.proforma, 'Sales Invoice'));
test('the payment link goes above the closing words and comes out again without a trace', () => {
  const sd = salesDocShareDoc({ kind: 'Sales Invoice', no: 'SI-1', date: '2026-12-29', clientName: 'A', sellerName: 'B', phones: ['9000000001'], emails: ['a@b.in'], items: [{ name: 'Lathe', qty: '1' }], total: 1180, payAmount: 1180, getPdf: async () => ({}) });
  const link = 'https://rzp.io/i/a.b?x=1';
  for (const m of [sd.waMessage, sd.emailMessage, 'my own words']) {
    const withLink = addPayLink(m, link, 1180);
    assert.match(withLink, /Pay ₹ 1,180 online here:\nhttps:\/\/rzp\.io\/i\/a\.b\?x=1/);
    if (m.includes('Best regards,')) assert.ok(withLink.indexOf(link) < withLink.lastIndexOf('Best regards,'));
    assert.equal(removePayLink(withLink, link), m);
  }
});

// ---- POST /api/digital-pay/link, run from the server file with a stand-in Razorpay
const src = fs.readFileSync(path.join(ROOT, 'server/retail_backend/server.cjs'), 'utf8');
const start = src.indexOf("app.post('/api/digital-pay/link'");
const routeSrc = src.slice(start, src.indexOf("app.post('/api/digital-pay/status'", start));
function payRoute({ cfg = { keyId: 'rzp_test_1' }, manual = '', links = [], user = { companyId: 'c1', isSuper: false } } = {}) {
  let handler; const posted = [];
  const rzpCall = async (_c, method, p, body) => {
    if (method === 'GET') return { ok: true, j: { payment_links: links.filter((l) => p.endsWith('=' + l.reference_id)) } };
    posted.push(body); links.push({ reference_id: body.reference_id, status: 'created', short_url: 'https://rzp.io/' + posted.length }); return { ok: true, j: links.at(-1) };
  };
  new Function('app', 'require', 'adviserMailUser', 'r2', 'loadPayCfg', 'payLinkFor', 'rzpCall', 'rzpProblem', routeSrc)(
    { post: (_p, h) => { handler = h; } }, require, async () => ({ mailUser: user }), (n) => Math.round(n * 100) / 100, async (id) => { posted.company = id; return cfg; }, async () => ({ link: manual }), rzpCall, () => 'bad');
  const call = async (body) => { const out = { status: 200 }; const res = { status: (s) => { out.status = s; return res; }, json: (j) => Object.assign(out, j) }; await handler({ body }, res); return out; };
  return { call, posted, links };
}
const ask = { company_id: 'c1', kind: 'Sales Invoice', doc_no: 'SI-1', amount: 1180.5, phone: '90000 00001', email: 'a@b.in', name: 'A' };
test('payment link: the exact amount on the company\'s own account, and the same link when asked again', async () => {
  const r = payRoute();
  const one = await r.call(ask), two = await r.call(ask);
  assert.equal(one.link, 'https://rzp.io/1'); assert.equal(two.link, one.link); assert.equal(one.test, true);
  assert.equal(r.posted.length, 1);
  assert.deepEqual([r.posted[0].amount, r.posted[0].customer.contact, r.posted.company], [118050, '+919000000001', 'c1']);
  assert.ok(r.posted[0].reference_id.length <= 40);
  assert.equal((await r.call({ ...ask, amount: 500 })).link, 'https://rzp.io/2');
});
test('payment link: paid documents, expired links, other companies, no account and bad amounts', async () => {
  const r = payRoute();
  await r.call(ask);
  r.links[0].status = 'expired'; assert.equal((await r.call(ask)).link, 'https://rzp.io/2'); assert.notEqual(r.posted[1].reference_id, r.posted[0].reference_id);
  r.links[0].status = 'paid'; assert.equal((await r.call(ask)).code, 'PAID');
  assert.equal((await r.call({ ...ask, company_id: 'c2' })).status, 403);
  for (const amount of [0, 'x', -5, undefined]) assert.equal((await r.call({ ...ask, amount })).status, 400);
  assert.equal((await payRoute({ cfg: null }).call(ask)).code, 'NOT_LINKED');
  assert.equal((await payRoute({ cfg: null, manual: 'https://pay.me' }).call(ask)).link, 'https://pay.me');
});

// ---- the discount on the whole bill
const libOut = path.join(OUT, 'lib.cjs');
require('esbuild').buildSync({
  stdin: { contents: "export { sameDiscount, discountOf } from './src/crm/lib/quotes';", resolveDir: ROOT, loader: 'ts' },
  outfile: libOut, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent', external: ['canvas'], loader: { '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl', '.css': 'empty' },
  alias: { '@': path.join(ROOT, 'src') }, define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' },
});
const { sameDiscount, discountOf } = require(libOut);
test('one discount for the whole bill is recognised; different ones are not', () => {
  assert.equal(sameDiscount([line({ discount: '10' }), line({ discount: '10' })]), '10');
  assert.equal(sameDiscount([line({ discount: '' }), line({ discount: '0' })]), '');
  assert.equal(sameDiscount([line({ discount: '10' }), line({ discount: '5' })]), null);
});
test('the discount amount and the saved total agree', () => {
  const lines = [line({ qty: '2', unitPrice: '1,000', discount: '10' }), line({ unitPrice: '500', discount: '10' }), line({ unitPrice: 'x', discount: '10' })];
  assert.deepEqual(discountOf(lines), { before: 2500, off: 250 });
  assert.equal(quoteBody(doc({ lines: lines.slice(0, 2) })).total, 2655);   // 2250 + 18%
});
