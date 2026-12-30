// Budget Planning: months, amounts and planned-against-actual. No network, so every rule is tested (tests/finance/budget.test.mjs).
import { toPaise } from '@/lib/format';

export type BudgetSide = 'INCOME' | 'EXPENSE';
/** An Income / Expense account of the books, with what was really booked in the period. */
export interface ActualLine { id: string; code: string; name: string; account_type: string; is_group: boolean; amount: string }
export interface PlanLine { account_id: string; month: string; amount: string | number; note: string | null }

const two = (n: number) => String(n).padStart(2, '0');
/** "2026-12" and -1 -> "2026-11" */
export function addMonths(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + by;
  return `${Math.floor(t / 12)}-${two((t % 12) + 1)}`;
}
export const isMonth = (m: string | null | undefined): m is string => /^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(m ?? '');
export const monthStart = (month: string) => `${month}-01`;
export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${two(new Date(y, m, 0).getDate())}`;
}
export const monthName = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
/** The first month of the financial year a month is in. */
export function yearStart(month: string, fyStartMonth: number): string {
  const [y, m] = month.split('-').map(Number);
  return `${m >= fyStartMonth ? y : y - 1}-${two(fyStartMonth)}`;
}
export function monthsFrom(first: string, last: string): string[] {
  const out: string[] = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) out.push(m);
  return out;
}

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

export interface CompareRow {
  id: string; code: string; name: string;
  /** null = this account is not in the plan */
  planned: string | null;
  actual: string;
  /** actual - planned */
  diff: string;
  /** Actual as a whole-number % of the plan; null without a plan. */
  used: number | null;
  /** good = within the plan (expense) or reached (income) */
  good: boolean;
}
export interface CompareSide { rows: CompareRow[]; planned: string; actual: string; diff: string; used: number | null; good: boolean }

const share = (actual: string, planned: string | null) => {
  const p = toPaise(planned);
  return p > 0n ? Number((toPaise(actual) * 100n) / p) : null;
};
const isGood = (side: BudgetSide, diff: string) => (side === 'INCOME' ? toPaise(diff) >= 0n : toPaise(diff) <= 0n);

/** Every account that was planned or used, with the plan beside the books. Several months of plans are added together. */
export function compareSide(side: BudgetSide, actuals: ActualLine[], plans: PlanLine[]): CompareSide {
  const byAccount = new Map<string, bigint>();
  for (const p of plans) byAccount.set(p.account_id, (byAccount.get(p.account_id) ?? 0n) + toPaise(p.amount));
  const rows = actuals
    .filter((a) => a.account_type === side && !a.is_group && (byAccount.has(a.id) || toPaise(a.amount) !== 0n))
    .map((a): CompareRow => {
      const planned = byAccount.has(a.id) ? fromPaise(byAccount.get(a.id)!) : null;
      const diff = fromPaise(toPaise(a.amount) - toPaise(planned));
      return { id: a.id, code: a.code, name: a.name, planned, actual: a.amount, diff, used: share(a.amount, planned), good: isGood(side, diff) };
    });
  const planned = sum(rows.map((r) => r.planned ?? 0));
  const actual = sum(rows.map((r) => r.actual));
  const diff = fromPaise(toPaise(actual) - toPaise(planned));
  return { rows, planned, actual, diff, used: share(actual, planned), good: isGood(side, diff) };
}
