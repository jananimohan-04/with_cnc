// My Day: the signed-in person's working list for today, in one call. Read-only; every number comes from the
// CRM tables (row security still applies). "Today" is the user's own local day, like Follow-ups.
import { PERMISSIONS } from '../lib/permissions';
import { T, requirePerm, socialHubReady, type Ctx, type Route } from './core';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const CLOSED = ['converted', 'lost'];
const LEAD_COLS = 'id, full_name, phone, email, organization, status, source, created_at, next_follow_up_at';

async function myDay(ctx: Ctx, q: URLSearchParams) {
  requirePerm(ctx, PERMISSIONS.LEAD_READ);
  const me = ctx.userId;
  // the page sends its local midnight, so "today" matches the clock on the wall
  const fromQ = Date.parse(q.get('day_start') ?? '');
  const startToday = Number.isNaN(fromQ) ? new Date(new Date().setHours(0, 0, 0, 0)) : new Date(fromQ);
  const endToday = new Date(startToday.getTime() + 86_400_000);
  const now = new Date();
  const monthStart = new Date(startToday.getFullYear(), startToday.getMonth(), 1);
  const mineFollowUp = `assigned_to.eq.${me},and(assigned_to.is.null,created_by.eq.${me})`;
  // the day a lead was won is won_at once the SocialHub update ran; before that its last edit stands in
  const wonFilter = (await socialHubReady(ctx))
    ? `won_at.gte.${monthStart.toISOString()},and(won_at.is.null,updated_at.gte.${monthStart.toISOString()})`
    : `updated_at.gte.${monthStart.toISOString()}`;
  const count = (r: { count: number | null; error: unknown }) => (r.error ? 0 : r.count ?? 0);

  const [followUps, doneToday, newLeads, noFollowUp, openLeads, wonMonth, calls] = await Promise.all([
    ctx.db.from(T.followUps).select('id, lead_id, type, title, description, scheduled_at, assigned_to')
      .eq('company_id', ctx.companyId).eq('status', 'pending').or(mineFollowUp)
      .lt('scheduled_at', endToday.toISOString()).order('scheduled_at', { ascending: true }).limit(100),
    ctx.db.from(T.followUps).select('id', { count: 'exact', head: true })
      .eq('company_id', ctx.companyId).eq('status', 'completed').or(mineFollowUp).gte('completed_at', startToday.toISOString()),
    ctx.db.from(T.leads).select(LEAD_COLS)
      .eq('company_id', ctx.companyId).eq('assigned_to', me).in('status', ['new', 'assigned'])
      .is('archived_at', null).is('deleted_at', null).order('created_at', { ascending: false }).limit(30),
    ctx.db.from(T.leads).select(LEAD_COLS)
      .eq('company_id', ctx.companyId).eq('assigned_to', me).not('status', 'in', `(${CLOSED.join(',')})`)
      .is('next_follow_up_at', null).is('archived_at', null).is('deleted_at', null)
      .order('updated_at', { ascending: true }).limit(30),
    ctx.db.from(T.leads).select('id', { count: 'exact', head: true })
      .eq('company_id', ctx.companyId).eq('assigned_to', me).not('status', 'in', `(${CLOSED.join(',')})`)
      .is('archived_at', null).is('deleted_at', null),
    ctx.db.from(T.leads).select('id', { count: 'exact', head: true })
      .eq('company_id', ctx.companyId).eq('assigned_to', me).eq('status', 'converted')
      .or(wonFilter).is('deleted_at', null),
    // calls logged from the lead page (needs 20261228000000; until then 0)
    ctx.db.from(T.activities).select('id', { count: 'exact', head: true })
      .eq('company_id', ctx.companyId).eq('actor_id', me).eq('action', 'call_logged').gte('created_at', startToday.toISOString()),
  ]);

  const fu = (followUps.error ? [] : followUps.data ?? []) as Row[];
  const leadIds = [...new Set(fu.map((f) => String(f.lead_id)))];
  const leadMap = new Map<string, Row>();
  if (leadIds.length) {
    const res = await ctx.db.from(T.leads).select('id, full_name, phone, status').eq('company_id', ctx.companyId).in('id', leadIds);
    for (const l of (res.data ?? []) as Row[]) leadMap.set(String(l.id), l);
  }
  const items = fu.map((f) => ({
    ...f,
    overdue: Date.parse(f.scheduled_at) < startToday.getTime() || Date.parse(f.scheduled_at) < now.getTime(),
    late_day: Date.parse(f.scheduled_at) < startToday.getTime(),
    lead: leadMap.get(String(f.lead_id)) ?? null,
  }));

  return {
    follow_ups: items,
    new_leads: newLeads.error ? [] : newLeads.data ?? [],
    no_follow_up: noFollowUp.error ? [] : noFollowUp.data ?? [],
    stats: {
      overdue: items.filter((i) => i.overdue).length,
      due_today: items.filter((i) => !i.late_day).length,
      done_today: count(doneToday),
      calls_today: count(calls),
      new_leads: newLeads.error ? 0 : (newLeads.data ?? []).length,
      open_leads: count(openLeads),
      won_this_month: count(wonMonth),
    },
  };
}

export const myDayRoutes: Route[] = [
  { method: 'GET', path: '/my-day', handler: (ctx, req) => myDay(ctx, req.query) },
];
