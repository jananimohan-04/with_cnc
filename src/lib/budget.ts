// Budget Planning: the saved plans and the actual figures of a month.
// Database: supabase/migrations/20270125000000_budget_customers_categories.sql (with 20270119000000 and 20270124000000)
import { supabase } from '@/lib/supabase';
import type { ActualLine, BudgetSide, PlanLine, SaveLine } from '@/lib/budgetMath';

const SQL = '20270125000000_budget_customers_categories.sql';

function explain(error: { message?: string; code?: string }): never {
  const msg = error.message ?? 'Something went wrong.';
  if (/PGRST20[25]|42P01|42883/.test(error.code ?? '') || /schema cache|does not exist/i.test(msg)) {
    throw new Error(`Budget Planning is not set up in the database yet. Ask your administrator to run the SQL file ${SQL}.`);
  }
  if (error.code === '42501') throw new Error('You do not have the right for this. Ask your administrator (Access Management, Budget Planning).');
  throw new Error(msg);
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) explain(error);
  return data as T;
}

// `customerId` null = the company-wide plan. A plan of a customer is never part of it.

/** What was really earned and spent in a month, by category. Read from BI each time, never stored. */
export const monthActuals = async (companyId: string, month: string, customerId: string | null = null) =>
  (await call<ActualLine[] | null>('budget_figures', { p_company: companyId, p_month: `${month}-01`, p_customer: customerId })) ?? [];

/** The saved plan lines of some months ("2026-12"). */
export const listPlans = async (companyId: string, months: string[], customerId: string | null = null) =>
  (await call<PlanLine[] | null>('budget_lines', { p_company: companyId, p_months: months.map((m) => `${m}-01`), p_customer: customerId })) ?? [];

/** Saves the given lines of one month; amount null takes a line out of the plan. Other months and plans are never touched. */
export const savePlan = (companyId: string, month: string, lines: SaveLine[], customerId: string | null = null) =>
  call<number>('budget_plan_save', { p_company: companyId, p_month: `${month}-01`, p_lines: lines, p_customer: customerId });

/** The existing customers, each name once. */
export const budgetCustomers = async (companyId: string) => (await call<{ id: string; name: string }[] | null>('budget_customers', { p_company: companyId })) ?? [];

/** Adds an own category and gives its id. */
export const addCategory = (companyId: string, name: string, side: BudgetSide) => call<string>('budget_category_add', { p_company: companyId, p_name: name, p_side: side });
