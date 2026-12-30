// Budget Planning: months, typed amounts and planned against actual.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'budget-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 'b.cjs');
require('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'src/lib/budgetMath.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent', alias: { '@': path.join(ROOT, 'src') } });
const b = require(outfile);

test('months: across the year end, last day, start of the financial year', () => {
  assert.equal(b.addMonths('2026-12', 1), '2027-01');
  assert.equal(b.addMonths('2027-01', -1), '2026-12');
  assert.deepEqual(['2028-02', '2027-02', '2026-12'].map(b.monthEnd), ['2028-02-29', '2027-02-28', '2026-12-31']);
  assert.deepEqual([b.yearStart('2027-03', 4), b.yearStart('2026-04', 4), b.yearStart('2026-12', 1)], ['2026-04', '2026-04', '2026-01']);
  assert.deepEqual(b.monthsFrom('2026-11', '2027-01'), ['2026-11', '2026-12', '2027-01']);
  assert.deepEqual(['2026-13', '', null, '2026-1', '2026-10'].map((m) => b.isMonth(m)), [false, false, false, false, true]);
});
test('typed amounts', () => {
  assert.deepEqual(['1,50,000', '₹ 99.5', '', ' ', '0', '-5', '1.234', 'abc'].map(b.cleanAmount), ['150000', '99.5', '', '', '0', null, null, null]);
});

const acc = (id, account_type, amount, is_group = false) => ({ id, code: id, name: id, account_type, is_group, amount });
const plan = (account_id, amount, month = '2026-12') => ({ account_id, amount, month, note: null });
const books = [acc('Income', 'INCOME', '900.00', true), acc('Sales', 'INCOME', '900.00'), acc('Power', 'EXPENSE', '120.10'), acc('Rent', 'EXPENSE', '50.00'), acc('Tea', 'EXPENSE', '7.25'), acc('Idle', 'EXPENSE', '0')];

test('expenses: over the plan is not good, unplanned spending is shown and counted', () => {
  const s = b.compareSide('EXPENSE', books, [plan('Power', '100'), plan('Rent', '50')]);
  assert.deepEqual(s.rows.map((r) => [r.id, r.planned, r.diff, r.used, r.good]), [['Power', '100.00', '20.10', 120, false], ['Rent', '50.00', '0.00', 100, true], ['Tea', null, '7.25', null, false]]);
  assert.deepEqual([s.planned, s.actual, s.diff, s.good], ['150.00', '177.35', '27.35', false]);
});
test('income: less than planned is not good; group accounts are not counted twice', () => {
  const s = b.compareSide('INCOME', books, [plan('Sales', '1000')]);
  assert.deepEqual([s.rows.length, s.actual, s.diff, s.used, s.good], [1, '900.00', '-100.00', 90, false]);
});
test('several months of plans are added; a plan of 0 is a plan', () => {
  const s = b.compareSide('EXPENSE', books, [plan('Rent', '20', '2026-11'), plan('Rent', 40), plan('Idle', '0')]);
  const row = (id) => s.rows.find((r) => r.id === id);
  assert.deepEqual([row('Rent').planned, row('Rent').good], ['60.00', true]);
  assert.deepEqual([row('Idle').planned, row('Idle').used, row('Idle').good], ['0.00', null, true]);
});
