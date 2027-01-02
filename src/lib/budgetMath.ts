// Budget Planning: months, amounts and planned-against-actual. No network, so every rule is tested (tests/finance/budget.test.mjs).
import { toPaise } from '@/lib/format';

export type BudgetSide = 'INCOME' | 'EXPENSE';
export type BudgetKey = 'sales' | 'other_income' | 'materials' | 'inventory' | 'direct' | 'salaries' | 'power' | 'repairs' | 'depreciation' | 'other';
export type BudgetSource = 'books' | 'bank' | 'bills' | 'attendance';

/** The ten lines of every plan. `from` says where BI takes the actual amount (budget_actuals in the database). */
export const CATEGORIES: { key: BudgetKey; side: BudgetSide; name: string; from: string }[] = [
  { key: 'sales', side: 'INCOME', name: 'Sales Revenue', from: 'Invoices by invoice date, without GST, less credit notes. Quotations, proforma and cancelled invoices are not counted.' },
  { key: 'other_income', side: 'INCOME', name: 'Other Income', from: 'Entries on other income ledgers, and bank receipts with a type such as Other Income or Interest.' },
  { key: 'materials', side: 'EXPENSE', name: 'Cost of Materials Consumed', from: 'Material issued to production in Inventory. Buying material is not counted until it is issued.' },
  { key: 'inventory', side: 'EXPENSE', name: 'Changes in Inventories of Finished Goods', from: 'Finished goods made, delivered and adjusted in Inventory. A minus amount means stock went up.' },
  { key: 'direct', side: 'EXPENSE', name: 'Direct Expenses', from: 'Service purchase inwards without GST, and entries on direct expense ledgers.' },
  { key: 'salaries', side: 'EXPENSE', name: 'Salaries & Wages', from: 'Salary entries in Bank Entry, Petty Cash and the books, or the salaries paid in AI Attendance when those are more.' },
  { key: 'power', side: 'EXPENSE', name: 'Power & Fuel', from: 'Expense inwards, bank types and ledgers named electricity, EB, diesel, petrol or fuel.' },
  { key: 'repairs', side: 'EXPENSE', name: 'Repairs & Maintenance', from: 'Expense inwards, bank types and ledgers named repair, maintenance, AMC or servicing.' },
  { key: 'depreciation', side: 'EXPENSE', name: 'Depreciation', from: 'Only depreciation entries posted in the Depreciation ledger. BI does not calculate depreciation by itself.' },
  { key: 'other', side: 'EXPENSE', name: 'Other Expenses', from: 'All other expense inwards without GST, rent, petty cash and expense ledgers.' },
];

/** One category as the database gives it for a month. */
export interface ActualLine {
  key: BudgetKey;
  /** the ledger account its plan is kept on; null when the company has none for it */
  account_id: string | null;
  /** every ledger account of the category */
  account_ids: string[];
  amount: string;
  entries: number;
  sources: { from: BudgetSource; amount: string; entries: number }[];
}
export interface PlanLine { account_id: string; month: string; amount: string | number; note: string | null }

const two = (n: number) => String(n).padStart(2, '0');
/** "2026-12" and -1 -> "2026-11" */
export function addMonths(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + by;
  return `${Math.floor(t / 12)}-${two((t % 12) + 1)}`;
}
export const isMonth = (m: string | null | undefined): m is string => /^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(m ?? '');
export const monthName = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

/** What was typed -> "1500.50", '' when left empty, null when it is not an amount. */
export function cleanAmount(typed: string): string | null {
  const s = typed.replace(/[₹,\s]/g, '');
  if (!s) return '';
  return /^\d{1,12}(\.\d{1,2})?$/.test(s) ? s : null;
}

/** Paise -> "1234.50", the way the database writes money. */
export function fromPaise(p: bigint): string {
  const a = p < 0n ? -p : p;
  return `${p < 0n ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}
export const sum = (values: (string | number)[]) => fromPaise(values.reduce<bigint>((t, v) => t + toPaise(v), 0n));
export const minus = (a: string | number, b: string | number) => fromPaise(toPaise(a) - toPaise(b));

export interface PlannedCategory { amount: string; note: string }
/** The saved lines of one month -> the amount and note of each category. Older plans with several ledgers of one
    category are added together. */
export function planByCategory(actuals: ActualLine[], plans: PlanLine[]): Partial<Record<BudgetKey, PlannedCategory>> {
  const out: Partial<Record<BudgetKey, PlannedCategory>> = {};
  for (const a of actuals) {
    const mine = plans.filter((p) => a.account_ids.includes(p.account_id));
    if (mine.length) out[a.key] = { amount: String(Number(sum(mine.map((p) => p.amount)))), note: mine.map((p) => p.note?.trim()).filter(Boolean).join('; ').slice(0, 300) };
  }
  return out;
}

/** What to save for one category: the amount on its own ledger, and nothing on the others it was added up from. */
export function linesToSave(line: ActualLine, plans: PlanLine[], amount: string | null, note: string): { account_id: string; amount: string | null; note: string }[] {
  if (!line.account_id) return [];
  return [{ account_id: line.account_id, amount, note },
    ...plans.filter((p) => p.account_id !== line.account_id && line.account_ids.includes(p.account_id)).map((p) => ({ account_id: p.account_id, amount: null, note: '' }))];
}

/** good: within the plan (expense) or reached (income); bad: over the plan / below the target; none: no transactions yet. */
export type Mood = 'good' | 'bad' | 'none';
export interface Compared {
  /** null = not in the plan */
  planned: string | null;
  actual: string;
  /** actual - planned */
  diff: string;
  /** actual as a whole-number % of the plan; null without a plan */
  used: number | null;
  mood: Mood;
}
export function compare(side: BudgetSide, planned: string | null, actual: string, entries: number): Compared {
  const diff = minus(actual, planned ?? 0);
  const p = toPaise(planned ?? 0), d = toPaise(diff);
  return { planned, actual, diff, used: p > 0n ? Number((toPaise(actual) * 100n) / p) : null, mood: !entries ? 'none' : (side === 'INCOME' ? d >= 0n : d <= 0n) ? 'good' : 'bad' };
}

export interface ComparedRow extends Compared { key: BudgetKey; side: BudgetSide; name: string; entries: number; sources: BudgetSource[] }
export interface MonthCompared { rows: ComparedRow[]; income: Compared; expense: Compared; profit: Compared; hasPlan: boolean }
export function compareMonth(actuals: ActualLine[], plans: PlanLine[]): MonthCompared {
  const plan = planByCategory(actuals, plans);
  const rows = CATEGORIES.map((c): ComparedRow => {
    const a = actuals.find((x) => x.key === c.key);
    const entries = a?.entries ?? 0;
    return { key: c.key, side: c.side, name: c.name, entries, sources: (a?.sources ?? []).map((s) => s.from), ...compare(c.side, plan[c.key] ? sum([plan[c.key]!.amount]) : null, sum([a?.amount ?? 0]), entries) };
  });
  const hasPlan = rows.some((r) => r.planned !== null);
  const total = (side: BudgetSide) => {
    const of = rows.filter((r) => r.side === side);
    return { planned: sum(of.map((r) => r.planned ?? 0)), actual: sum(of.map((r) => r.actual)), entries: of.reduce((n, r) => n + r.entries, 0) };
  };
  const i = total('INCOME'), e = total('EXPENSE');
  return {
    rows, hasPlan,
    income: compare('INCOME', i.planned, i.actual, i.entries),
    expense: compare('EXPENSE', e.planned, e.actual, e.entries),
    profit: compare('INCOME', minus(i.planned, e.planned), minus(i.actual, e.actual), i.entries + e.entries),
  };
}
