// Budget Planning: the saved plans. Database: supabase/migrations/20270119000000_budget_planning.sql
import { supabase } from '@/lib/supabase';
import type { PlanLine } from '@/lib/budgetMath';

const SQL_FILE = '20270119000000_budget_planning.sql';

function explain(error: { message?: string; code?: string }): never {
  const msg = error.message ?? 'Something went wrong.';
  if (/PGRST20[25]|42P01|42883/.test(error.code ?? '') || /schema cache|does not exist/i.test(msg)) {
    throw new Error(`Budget Planning is not set up in the database yet. Ask your administrator to run the SQL file ${SQL_FILE}.`);
  }
  if (error.code === '42501') throw new Error('You do not have the right for this. Ask your administrator (Access Management, Budget Planning).');
  throw new Error(msg);
}

/** The plans from one month to another ("2026-04" to "2026-12"). */
export async function listPlans(companyId: string, from: string, to: string): Promise<PlanLine[]> {
  const page = 1000;
  const rows: PlanLine[] = [];
  for (let at = 0; ; at += page) {
    const { data, error } = await supabase.from('budget_plans' as never).select('account_id, month, amount, note')
      .eq('company_id', companyId).gte('month', `${from}-01`).lte('month', `${to}-01`).order('month').order('id').range(at, at + page - 1);
    if (error) explain(error);
    const got = (data ?? []) as unknown as PlanLine[];
    rows.push(...got.map((r) => ({ ...r, month: r.month.slice(0, 7) })));
    if (got.length < page) return rows;
  }
}

/** Saves only the changed lines of a month; amount null takes the account out of the plan. */
export async function savePlan(companyId: string, month: string, lines: { account_id: string; amount: string | null; note: string }[]): Promise<void> {
  const { error } = await supabase.rpc('budget_save' as never, { p_company: companyId, p_month: `${month}-01`, p_lines: lines } as never);
  if (error) explain(error);
}
