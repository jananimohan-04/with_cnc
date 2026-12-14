/* Is a menu of Business Intelligence switched off for a person? (BI > Access Management)
 * - "Full off": public.cnc_disabled_modules, for their company or for every company
 * - their own switch: public.user_module_permissions (users only; administrators have every menu by their role)
 * Used for the two apps with their own pages and server: Retail Store and AI Attendance. Both are on until somebody
 * switches them off, so a missing row, a missing table or an unreachable database means "on". */
'use strict';

const KEEP_MS = 15000;
const cache = new Map();

async function look(SB, who, menu) {
  let person = who.person;
  if (!person) {
    const { data, error } = await SB.admin.from('company_users').select('id, role, status, company_id').eq('email', String(who.email).toLowerCase()).limit(5);
    if (error) return false;
    person = (data || []).find((r) => r.status === 'Active') || (data || [])[0];
  }
  if (!person) return false;
  const role = String(person.role || 'USER').toUpperCase();
  if (role === 'SUPER_ADMIN') return false;
  const [off, own] = await Promise.all([
    SB.admin.from('cnc_disabled_modules').select('company_id, is_global').eq('module_key', menu),
    role === 'USER' ? SB.admin.from('user_module_permissions').select('can_view').eq('user_id', person.id).eq('module_key', menu).maybeSingle() : { data: null },
  ]);
  if (!off.error && (off.data || []).some((r) => r.is_global || (person.company_id && r.company_id === person.company_id))) return true;
  return !own.error && !!own.data && own.data.can_view === false;
}

/** who: { person: a company_users row (id, role, company_id) } or { email } */
async function menuIsOff(SB, who, menu) {
  if (!SB || !SB.enabled || !SB.admin || !(who.person || who.email)) return false;
  const key = menu + '|' + (who.person ? who.person.id : String(who.email).toLowerCase());
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.off;
  let off = false;
  try { off = await look(SB, who, menu); } catch (e) { console.warn('Menu access could not be read:', e.message); }
  if (cache.size > 5000) cache.clear();
  cache.set(key, { at: Date.now(), off });
  return off;
}

module.exports = { menuIsOff };
