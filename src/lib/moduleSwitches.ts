// "Full off": a module switched off for everyone in a company (Access Management). The database keeps the list;
// the app removes those modules from the menu, pages, pipeline columns and KPI tiles of every user of that company.
import { supabase } from './supabase';
import { ATTENDANCE_MENUS } from '@/config/permissions';

/** BI pages that belong to the Retail Store: hidden for a company whose Retail Store is switched off (Company Management). */
export const RETAIL_LINKED_MODULES: readonly string[] = ['digital-store', 'retail-orders', 'partner-online-sales', 'retail-store'];

/** The menu entry of AI Attendance: hidden for a company whose AI Attendance is switched off (Company Management). */
export const ATTENDANCE_LINKED_MODULES: readonly string[] = ['ai-attendance', ...ATTENDANCE_MENUS.map((m) => m.key)];

/** The modules that can never be switched off: they are how the others are switched back on. */
export const NEVER_OFF: readonly string[] = ['dashboard', 'admin-access', 'settings'];

/** The modules that are fully off for a company (the signed-in user's own company when none is named). Empty if the database script is not applied. */
export async function fetchDisabledModules(companyId?: string | null): Promise<string[]> {
  try {
    const { data, error } = await supabase.rpc('erp_get_disabled_modules', (companyId ? { p_company_id: companyId } : {}) as never);
    if (error) console.warn('erp_get_disabled_modules failed (is the Full off SQL applied?):', error.message);
    if (error || !Array.isArray(data)) return [];
    return (data as unknown[]).filter((k): k is string => typeof k === 'string');
  } catch { return []; }
}

/** The menus the Super Admin did not give a company (Company Management). Empty when unknown. */
export async function fetchPlanOff(companyId?: string | null): Promise<string[]> {
  if (!companyId) return [];
  const clean = (data: unknown) => (Array.isArray(data) ? (data as unknown[]).filter((k): k is string => typeof k === 'string') : []);
  try {
    const { data, error } = await supabase.rpc('erp_get_company_plan_off', { p_company_id: companyId } as never);
    if (!error) return clean(data);
    // before 20270109000000_company_menu_plan.sql: read the company row itself
    const row = await supabase.from('companies').select('disabled_modules').eq('id', companyId).maybeSingle();
    return row.error ? [] : clean((row.data as { disabled_modules?: unknown } | null)?.disabled_modules);
  } catch { return []; }
}

/** Switches a module fully off or on again. Returns the new list, or an error message. */
export async function setModuleOff(module: string, off: boolean, companyId?: string | null): Promise<{ modules: string[] } | { error: string }> {
  try {
    const { data, error } = await supabase.rpc('erp_set_module_off', { p_module: module, p_off: off, ...(companyId ? { p_company_id: companyId } : {}) } as never);
    if (error) return { error: error.message };
    return { modules: Array.isArray(data) ? (data as unknown[]).filter((k): k is string => typeof k === 'string') : [] };
  } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
}
