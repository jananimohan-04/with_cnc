// The 7 segments of the menu, and the dates of the Legal pages.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'segments-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 't.cjs');
require('esbuild').buildSync({
  stdin: { contents: "export * from './src/config/navigation';export * from './src/config/permissions';export * from './src/lib/legalDates';", resolveDir: ROOT, loader: 'ts' },
  outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent', alias: { '@': path.join(ROOT, 'src') },
});
const t = require(outfile);
const items = t.navSections.flatMap((s) => s.items.map((i) => ({ ...i, segment: s.label })));

// every menu BI had before the segments
const BEFORE = `sales/in-house bi-chat clarity customer-journey product-roadmap product-blueprint mind-map/workspace library sales/site-visits sales/partner-orders
sales/quotations sales/orders sales/leads telecrm whatsapp crm production/planning production/scheduling production/tracking production/process-master production/finished-goods
operations/delivery accounts/money-flow finance/invoices finance/bank-entry finance/petty-cash accounts/ledger accounts/trial-balance accounts/profit-loss accounts/balance-sheet
accounts/opening-balances costing/job-costing costing/material inventory/stock inventory/stock-adjustment inventory/digital-store inventory/retail-orders purchasing/suppliers
purchasing/requisitions purchasing/orders purchasing/goods-receipt engineering/cnc-vault quality/inspection-plans maintenance/machines admin/user-admin admin/users admin/jd-build admin/access
admin/settings admin/audit-logs admin/email-integration support/raise support/receive store/home attendance/dashboard dashboard reports/production`.split(/\s+/);

test('7 segments, and the menus for everybody beside them', () => {
  assert.deepEqual(t.navSections.filter((s) => !s.common).map((s) => s.label), ['Marketing', 'Sales', 'Operations', 'Finance', 'HR', 'Legal', 'Management']);
  assert.deepEqual(t.navSections.filter((s) => s.common).flatMap((s) => s.items.map((i) => i.page)), ['bi-chat', 'support/raise']);
});

test('no menu is lost and none is there twice', () => {
  const pages = items.map((i) => i.page);
  assert.equal(new Set(pages).size, pages.length);
  assert.deepEqual(BEFORE.filter((p) => !pages.includes(p)), []);
  assert.equal(pages.length, BEFORE.length + 9 + 5); // 9 direct links in Marketing, 5 in Legal
});

test('every menu has its row in Access Management, in the same segment', () => {
  const linked = new Set(['quotation/terms-library']); // a page of Quotations, shown in Legal too
  for (const i of items) {
    const row = t.MODULE_CATALOG.find((m) => m.key === i.module);
    assert.ok(row, i.label);
    assert.ok(t.PERM_CATEGORIES.includes(row.category), row.category);
    if (!i.retailMenu && !i.page.startsWith('crm/') && !linked.has(i.page)) assert.equal(row.category, i.segment, i.label);
  }
  for (const m of t.MODULE_CATALOG) assert.ok(t.PERM_CATEGORIES.includes(m.category), `${m.key}: ${m.category}`);
});

test('the segment of a page', () => {
  const seg = (p) => t.segmentOfPage(p)?.label;
  assert.equal(seg('admin/companies'), 'HR'); // opens inside Employee and User Management
  assert.equal(seg('admin/users'), 'HR');
  assert.equal(seg('admin/media'), 'Marketing');
  assert.equal(seg('quotation/create'), 'Sales');
  assert.equal(seg('quotation/terms-library'), 'Legal');
  assert.equal(seg('production/job-cards'), 'Operations');
  assert.equal(seg('reports/sales'), 'Management');
  assert.equal(seg('legal/cases'), 'Legal');
  assert.equal(seg('updates'), undefined);
});

test('new Legal menus are given to nobody but administrators until they are switched on', () => {
  const user = t.rowsToMatrix([{ module_key: 'menu-quotations', can_view: true }]);
  for (const k of ['legal-agreements', 'legal-documents', 'legal-due-dates', 'legal-cases']) {
    assert.equal(user[k].view, false);
    assert.equal(t.effectiveMatrix('COMPANY_ADMIN', [])[k].delete, true);
  }
});

test('days left and usual filings', () => {
  assert.equal(t.daysLeft('2027-01-01', '2026-12-28'), 4);
  assert.equal(t.daysLeft('2026-12-27', '2026-12-28'), -1);
  assert.equal(t.leftText(-3), '3 days ago');
  assert.equal(t.urgencyOf(30), 'soon');
  assert.equal(t.nextDue({ day: 20 }, '2026-12-28'), '2027-01-20');
  assert.equal(t.nextDue({ day: 20 }, '2026-11-20'), '2026-11-20');
  assert.equal(t.nextDue({ day: 31, month: 12 }, '2026-12-28'), '2026-12-31');
  assert.equal(t.nextDue({ day: 31, month: 7 }, '2026-12-28'), '2027-07-31');
});

test('Due Dates brings the dates of the other Legal pages, without what is over', () => {
  const l = t.dueLines({
    'due-dates': [{ id: '1', name: 'GSTR-1', kind: 'GST', due_date: '2027-01-11', done_on: null }],
    agreements: [{ id: '2', name: 'Rent', status: 'Signed', end_date: '2027-01-05' }, { id: '3', name: 'Old', status: 'Ended', end_date: '2026-01-05' }, { id: '4', name: 'Open end', status: 'Signed', end_date: null }],
    documents: [{ id: '5', name: 'ISO', expiry_date: '2027-02-01' }],
    cases: [{ id: '6', name: 'Notice', status: 'Open', reply_by: '2027-01-02', next_date: '2027-03-01' }, { id: '7', name: 'Answered', status: 'Replied', reply_by: '2026-12-01', next_date: null }, { id: '8', name: 'Shut', status: 'Closed', next_date: '2027-01-01' }],
  });
  assert.deepEqual(l.map((x) => `${x.name}|${x.what}`), ['Notice|Reply to notice', 'Rent|Agreement ends', 'GSTR-1|GST', 'ISO|Document expires', 'Notice|Next hearing']);
});
