// Budget Planning: the saved plans and the actual figures of a month.
// Database: supabase/migrations/20270119000000_budget_planning.sql (plans) and 20270124000000_budget_actuals.sql (actuals)
import { supabase } from '@/lib/supabase';
import type { ActualLine, PlanLine } from '@/lib/budgetMath';

const PLANS_SQL = '20270119000000_budget_planning.sql';
const ACTUALS_SQL = '20270124000000_budget_actuals.sql';

function explain(error: { message?: string; code?: string }, file: string): never {
  const msg = error.message ?? 'Something went wrong.';
  if (/PGRST20[25]|42P01|42883/.test(error.code ?? '') || /schema cache|does not exist/i.test(msg)) {
    throw new Error(`Budget Planning is not set up in the database yet. Ask your administrator to run the SQL file ${file}.`);
  }
  if (error.code === '42501') throw new Error('You do not have the right for this. Ask your administrator (Access Management, Budget Planning).');
  throw new Error(msg);
}

/** What was really earned and spent in a month, in the ten categories. Read from BI each time, never stored. */
export async function monthActuals(companyId: string, month: string): Promise<ActualLine[]> {
  const { data, error } = await supabase.rpc('budget_actuals' as never, { p_company: companyId, p_month: `${month}-01` } as never);
  if (error) explain(error, ACTUALS_SQL);
  return (data ?? []) as unknown as ActualLine[];
}

/** The saved plan lines of some months ("2026-12"). */
export async function listPlans(companyId: string, months: string[]): Promise<PlanLine[]> {
  const { data, error } = await supabase.from('budget_plans' as never).select('account_id, month, amount, note')
    .eq('company_id', companyId).in('month', months.map((m) => `${m}-01`)).order('month').order('id');
  if (error) explain(error, PLANS_SQL);
  return ((data ?? []) as unknown as PlanLine[]).map((r) => ({ ...r, month: r.month.slice(0, 7) }));
}

/** Saves the given lines of one month; amount null takes a line out of the plan. Other months are never touched. */
export async function savePlan(companyId: string, month: string, lines: { account_id: string; amount: string | null; note: string }[]): Promise<void> {
  const { error } = await supabase.rpc('budget_save' as never, { p_company: companyId, p_month: `${month}-01`, p_lines: lines } as never);
  if (error) explain(error, PLANS_SQL);
}
