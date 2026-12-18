// Lead score (Phase 3): 0–100 with the reasons, worked out from the CRM's own records each time it is asked for, so it
// is always current and needs no stored column. Hot ≥ 70, Warm 40–69, Cold < 40. Won and lost leads are not scored.
//
//   POST /leads/scores { ids: [...] }        -> { scores: { [id]: Score } }      (up to 200 leads, e.g. one page of Leads)
//   GET  /leads/hot?limit=10&mine=true       -> { data: [{ lead, score }] }     the best open leads to work on now
import { PERMISSIONS } from '../lib/permissions';
import { T, fail, requirePerm, socialHubReady, type Ctx, type Route } from './core';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Score { score: number; grade: 'hot' | 'warm' | 'cold'; reasons: { label: string; points: number }[] }

const STAGE_POINTS: Record<string, number> = {
  new: 0, assigned: 0, contacted: 5, interested: 10, follow_up: 10, qualified: 15, demo: 20,
  quotation: 25, proforma: 25, proposal: 25, negotiation: 25, paid: 30,
};
const SOURCE_POINTS: Record<string, number> = {
  referral: 10, website_form: 8, whatsapp: 8, phone: 6, email: 5, event: 6,
  facebook: 5, instagram: 5, linkedin: 5, google_ads: 5, youtube: 4, google_business: 6,
};
const DAY = 86_400_000;

interface Stats {
  contacts: number;        // calls / WhatsApp / e-mails logged
  notes: number;
  lastTouch: number | null; // time of the last activity by a person
  overdue: number;          // pending follow-ups past due
  upcoming: number;         // pending follow-ups still to come
  inbound: number;          // messages the customer sent (social inbox)
}

/** The score of one lead from its row and its activity figures (pure: no database). */
export function scoreLead(lead: Row, s: Stats, now = Date.now()): Score {
  const reasons: { label: string; points: number }[] = [];
  const add = (label: string, points: number) => { if (points) reasons.push({ label, points }); };

  // who they are
  if (String(lead.phone ?? '').replace(/\D/g, '').length >= 8) add('Phone number', 10);
  if (lead.email) add('E-mail address', 5);
  if (lead.organization) add('Company named', 5);
  if (lead.interested_in) add('Says what they want', 5);
  add(`Source: ${String(lead.source ?? '').replace(/_/g, ' ')}`, SOURCE_POINTS[String(lead.source)] ?? 0);
  if (lead.priority === 'urgent') add('Priority urgent', 10);
  else if (lead.priority === 'high') add('Priority high', 5);
  if (Number(lead.expected_value) > 0) add('Expected value given', 5);

  // how far it has come
  add(`Stage: ${String(lead.status).replace(/_/g, ' ')}`, STAGE_POINTS[String(lead.status)] ?? 0);

  // how much is happening
  if (s.contacts) add(`${s.contacts} call(s) / message(s) logged`, Math.min(15, s.contacts * 5));
  if (s.notes) add(`${s.notes} note(s)`, Math.min(6, s.notes * 2));
  if (s.inbound) add(`Customer wrote ${s.inbound} message(s)`, Math.min(10, s.inbound * 3));
  if (s.upcoming) add('Next follow-up planned', 5);
  if (s.overdue) add(`${s.overdue} follow-up(s) overdue`, -Math.min(15, s.overdue * 5));

  // how recent
  const created = Date.parse(lead.created_at);
  const last = Math.max(s.lastTouch ?? 0, Number.isNaN(created) ? 0 : created);
  const idleDays = last ? (now - last) / DAY : 999;
  if (idleDays <= 3) add('Active in the last 3 days', 10);
  else if (idleDays > 30) add('Nothing for over a month', -20);
  else if (idleDays > 14) add('Nothing for over 2 weeks', -10);
  if (['new', 'assigned'].includes(lead.status) && !Number.isNaN(created) && now - created > 2 * DAY && !s.contacts) {
    add('Not contacted for over 2 days', -10);
  }

  const score = Math.max(0, Math.min(100, reasons.reduce((t, r) => t + r.points, 0)));
  reasons.sort((a, b) => b.points - a.points);
  return { score, grade: score >= 70 ? 'hot' : score >= 40 ? 'warm' : 'cold', reasons };
}

/** Activity figures for a set of leads. */
async function statsFor(ctx: Ctx, ids: string[]): Promise<Map<string, Stats>> {
  const out = new Map<string, Stats>(ids.map((id) => [id, { contacts: 0, notes: 0, lastTouch: null, overdue: 0, upcoming: 0, inbound: 0 }]));
  const now = Date.now();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const [acts, fus] = await Promise.all([
      ctx.db.from(T.activities).select('lead_id, action, created_at').eq('company_id', ctx.companyId).in('lead_id', chunk)
        .in('action', ['call_logged', 'whatsapp_sent', 'email_sent', 'note_added', 'status_changed', 'follow_up_completed'])
        .not('actor_id', 'is', null).limit(5000),
      ctx.db.from(T.followUps).select('lead_id, scheduled_at').eq('company_id', ctx.companyId).in('lead_id', chunk).eq('status', 'pending').limit(5000),
    ]);
    for (const a of (acts.data ?? []) as Row[]) {
      const s = out.get(String(a.lead_id));
      if (!s) continue;
      if (['call_logged', 'whatsapp_sent', 'email_sent'].includes(a.action)) s.contacts += 1;
      if (a.action === 'note_added') s.notes += 1;
      const t = Date.parse(a.created_at);
      if (!Number.isNaN(t) && (s.lastTouch === null || t > s.lastTouch)) s.lastTouch = t;
    }
    for (const f of (fus.data ?? []) as Row[]) {
      const s = out.get(String(f.lead_id));
      if (!s) continue;
      if (Date.parse(f.scheduled_at) < now) s.overdue += 1; else s.upcoming += 1;
    }
  }
  // what the customer wrote in the social inbox (only when that part is set up)
  if (await socialHubReady(ctx)) {
    for (let i = 0; i < ids.length; i += 100) {
      const convs = await ctx.db.from(T.conversations).select('id, lead_id').eq('company_id', ctx.companyId).in('lead_id', ids.slice(i, i + 100)).limit(1000);
      const byConv = new Map(((convs.data ?? []) as Row[]).map((c) => [String(c.id), String(c.lead_id)]));
      if (!byConv.size) continue;
      const msgs = await ctx.db.from(T.messages).select('conversation_id').eq('company_id', ctx.companyId).eq('direction', 'in')
        .in('conversation_id', [...byConv.keys()]).gte('sent_at', new Date(now - 60 * DAY).toISOString()).limit(5000);
      for (const m of (msgs.data ?? []) as Row[]) {
        const s = out.get(byConv.get(String(m.conversation_id)) ?? '');
        if (s) s.inbound += 1;
      }
    }
  }
  return out;
}

export async function scoresFor(ctx: Ctx, leads: Row[]): Promise<Record<string, Score>> {
  const open = leads.filter((l) => !['converted', 'lost'].includes(l.status) && !l.deleted_at);
  const stats = await statsFor(ctx, open.map((l) => String(l.id)));
  const out: Record<string, Score> = {};
  for (const l of open) out[String(l.id)] = scoreLead(l, stats.get(String(l.id)) as Stats);
  return out;
}

async function scoresRoute(ctx: Ctx, body: Row) {
  requirePerm(ctx, PERMISSIONS.LEAD_READ);
  const ids = [...new Set((Array.isArray(body?.ids) ? body.ids : []).map(String))].slice(0, 200);
  if (!ids.length) return { scores: {} };
  const res = await ctx.db.from(T.leads).select('*').eq('company_id', ctx.companyId).in('id', ids);
  if (res.error) fail(500, 'internal_error', res.error.message);
  return { scores: await scoresFor(ctx, (res.data ?? []) as Row[]) };
}

async function hotRoute(ctx: Ctx, q: URLSearchParams) {
  requirePerm(ctx, PERMISSIONS.LEAD_READ);
  const limit = Math.min(50, Math.max(1, Number(q.get('limit')) || 10));
  let qb = ctx.db.from(T.leads).select('*').eq('company_id', ctx.companyId).is('deleted_at', null).is('archived_at', null)
    .not('status', 'in', '(converted,lost)').order('updated_at', { ascending: false }).limit(400);
  if (q.get('mine') === 'true') qb = qb.eq('assigned_to', ctx.userId);
  const res = await qb;
  if (res.error) fail(500, 'internal_error', res.error.message);
  const leads = (res.data ?? []) as Row[];
  const scores = await scoresFor(ctx, leads);
  const data = leads
    .filter((l) => scores[String(l.id)])
    .map((l) => ({ lead: { id: l.id, full_name: l.full_name, organization: l.organization, phone: l.phone, status: l.status, assigned_to: l.assigned_to }, score: scores[String(l.id)] }))
    .sort((a, b) => b.score.score - a.score.score)
    .slice(0, limit);
  return { data };
}

export const scoringRoutes: Route[] = [
  { method: 'POST', path: '/leads/scores', handler: (ctx, req) => scoresRoute(ctx, req.body ?? {}) },
  { method: 'GET', path: '/leads/hot', handler: (ctx, req) => hotRoute(ctx, req.query) },
];
