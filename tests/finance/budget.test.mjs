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

test('months: across the year end', () => {
  assert.equal(b.addMonths('2026-12', 1), '2027-01');
  assert.equal(b.addMonths('2027-01', -1), '2026-12');
  assert.deepEqual(['2026-13', '', null, '2026-1', '2026-10'].map((m) => b.isMonth(m)), [false, false, false, false, true]);
});
test('typed amounts', () => {
  assert.deepEqual(['1,50,000', '₹ 99.5', '', ' ', '0', '-5', '1.234', 'abc'].map(b.cleanAmount), ['150000', '99.5', '', '', '0', null, null, null]);
});

const act = (key, amount = '0', entries = 0, ids = [key]) => ({ key, side: ['sales', 'other_income'].includes(key) ? 'INCOME' : 'EXPENSE', name: null, category_id: null, known: true, account_id: ids[0] ?? null, account_ids: ids, amount, entries, sources: entries ? [{ from: 'books', amount, entries }] : [] });
const plan = (account_id, amount, note = null) => ({ account_id, category_id: null, amount, month: '2027-01', note });

test('the ten categories: two of income, eight of expenses', () => {
  assert.deepEqual([b.CATEGORIES.filter((c) => c.side === 'INCOME').length, b.CATEGORIES.length], [2, 10]);
  assert.ok(b.CATEGORIES.every((c) => c.from));
});
test('green, red and neutral', () => {
  const mood = (...a) => b.compare(...a).mood;
  assert.deepEqual([mood('EXPENSE', '100', '100', 1), mood('EXPENSE', '100', '100.01', 1), mood('INCOME', '100', '99.99', 1), mood('INCOME', '100', '100', 1)], ['good', 'bad', 'bad', 'good']);
  assert.deepEqual([mood('INCOME', '100', '0', 0), mood('EXPENSE', '100', '0', 0), mood('EXPENSE', null, '5', 1)], ['none', 'none', 'bad']);
  assert.deepEqual(b.compare('EXPENSE', '200', '50', 1), { planned: '200', actual: '50', diff: '-150.00', known: true, used: 25, mood: 'good' });
});
test('a month: totals, profit, unplanned spending counts, stock that went up is a minus expense', () => {
  const m = b.compareMonth([act('sales', '900.50', 2), act('other_income'), act('materials', '300', 1), act('inventory', '-50', 1), act('power', '20.25', 1)], [plan('sales', '1000'), plan('materials', '400'), plan('salaries', '999')]);
  assert.deepEqual(m.rows.map((r) => r.key), ['sales', 'materials', 'inventory', 'power']); // planned or with transactions
  assert.deepEqual([m.income.planned, m.income.actual, m.income.mood, m.income.used], ['1000.00', '900.50', 'bad', 90]);
  assert.deepEqual([m.expense.planned, m.expense.actual, m.expense.mood], ['400.00', '270.25', 'good']); // a plan line of no category of this company is not counted
  assert.deepEqual([m.profit.planned, m.profit.actual, m.profit.diff, m.profit.mood], ['600.00', '630.25', '30.25', 'good']);
  assert.equal(m.rows.find((r) => r.key === 'power').planned, null);
  const none = b.compareMonth([act('sales')], []);
  assert.deepEqual([none.hasPlan, none.profit.mood, none.income.used], [false, 'none', null]);
});
test('an older plan on several ledgers of one category: added together, saved on one', () => {
  const line = act('other', '0', 0, ['misc', 'rent', 'tea']);
  const old = [plan('rent', '500.00', 'office'), plan('tea', '20.50')];
  assert.deepEqual(b.planByCategory([line], old), { other: { amount: '520.5', note: 'office' } });
  assert.deepEqual(b.linesToSave(line, old, '600', 'n'), [{ account_id: 'misc', amount: '600', note: 'n' }, { account_id: 'rent', amount: null, note: '' }, { account_id: 'tea', amount: null, note: '' }]);
  assert.deepEqual(b.linesToSave(act('other', '0', 0, []), old, '1', ''), []);
});
test('own categories: named, planned and saved by their id', () => {
  const rent = { ...act('c:9', '40', 1, []), category_id: '9', name: 'Rent' };
  assert.deepEqual(b.categoriesOf([act('sales'), rent]), [{ key: 'sales', side: 'INCOME', name: 'Sales Revenue' }, { key: 'c:9', side: 'EXPENSE', name: 'Rent' }]);
  const plans = [{ account_id: null, category_id: '9', month: '2027-01', amount: '50.00', note: null }];
  assert.deepEqual(b.planByCategory([rent], plans), { 'c:9': { amount: '50', note: '' } });
  assert.deepEqual(b.linesToSave(rent, plans, '60', ''), [{ category_id: '9', amount: '60', note: '' }]);
  const m = b.compareMonth([act('sales'), rent], plans);
  assert.deepEqual([m.expense.planned, m.expense.actual, m.expense.mood], ['50.00', '40.00', 'good']);
});
test('one customer: sales are compared, expenses and profit have no actual figure', () => {
  const m = b.compareMonth([act('sales', '80', 1), { ...act('materials'), known: false }], [plan('sales', '100'), plan('materials', '30')]);
  assert.deepEqual([m.income.mood, m.income.used, m.expense.known, m.expense.used, m.expense.mood, m.profit.known, m.profit.planned], ['bad', 80, false, null, 'none', false, '70.00']);
});
