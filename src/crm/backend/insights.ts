// Analytics → Insights (Phase 5): deeper numbers worked out from the company's own leads and their history.
// Nothing is estimated from outside: stage win chances come from this company's decided leads in the same window,
// and a figure with too little history behind it is left empty rather than guessed.
//
//   GET /analytics/insights?days=90 ->
//     sales_cycle     days from lead to won: overall and per source (median)
//     stage_time      how long leads stay in each stage (finished stays), and the open leads sitting there now
//     speed_to_lead   win rate by how fast the first call / message / note / stage change came
//     lost_reasons    why leads were lost
//     forecast        open pipeline value per stage, weighted by the stage's own win rate
import { PERMISSIONS } from '../lib/permissions';
import { T, dbError, fail, requirePerm, socialHubReady, type Ctx, type Route } from './core';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const DAY = 86_400_000;
const CHUNK = 1000;
const MAX_ROWS = 50_000;
/** At least this many decided leads before a stage's win rate is used. */
const MIN_DECIDED = 5;
const TERMINAL = ['converted', 'lost'];
/** Older stages count as today's (as on the Analytics funnel). */
const STEP_OF: Record<string, string> = { follow_up: 'interested', proforma: 'quotation', proposal: 'quotation', negotiation: 'quotation' };
const ORDER = ['new', 'assigned', 'contacted', 'interested', 'qualified', 'demo', 'quotation', 'paid'];
const TOUCH = ['call_logged', 'whatsapp_sent', 'email_sent', 'status_changed', 'note_added'];
const SPEED_BUCKETS = [
  { key: 'h1', label: 'Within 1 hour', max: 1 },
  { key: 'h6', label: '1 to 6 hours', max: 6 },
  { key: 'h24', label: '6 to 24 hours', max: 24 },
  { key: 'd3', label: '1 to 3 days', max: 72 },
  { key: 'late', label: 'After 3 days', max: Infinity },
] as const;

const step = (s: string) => STEP_OF[s] ?? s;
const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
function median(list: number[]): number | null {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
}
const rate = (a: number, b: number) => (b ? Math.round((a / b) * 10_000) / 10_000 : null);

async function fetchAll(build: (a: number, b: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; from < MAX_ROWS; from += CHUNK) {
    const { data, error } = await build(from, from + CHUNK - 1);
    if (error) throw error;
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < CHUNK) break;
  }
  return out;
}

export interface InsightInput {
  leads: Row[];        // id, status, source, created_at, archived_at, won_at?, expected_value?, lost_reason?
  activities: Row[];   // lead_id, action, old_value, new_value, actor_id, created_at (oldest first)
  now: number;
}

/** The calculation, kept apart from the database so it can be tested on its own. */
export function computeInsights({ leads, activities, now }: InsightInput) {
  const live = leads.filter((l) => !l.archived_at);
  const byLead = new Map<string, Row[]>();
  for (const a of activities) {
    const k = String(a.lead_id);
    const list = byLead.get(k); if (list) list.push(a); else byLead.set(k, [a]);
  }
  const t = (v: unknown) => { const n = Date.parse(String(v)); return Number.isNaN(n) ? null : n; };

  // ---- per lead: the stays in each stage, first touch, the moment it was won
  const stays = new Map<string, number[]>();             // finished stays, days
  const sitting = new Map<string, number[]>();           // open leads: days in their stage so far
  const visited = new Map<string, Set<string>>();
  const firstTouchH = new Map<string, number>();
  const wonAt = new Map<string, number>();
  for (const l of live) {
    const id = String(l.id);
    const created = t(l.created_at) ?? now;
    const acts = byLead.get(id) ?? [];
    const changes = acts.filter((a) => a.action === 'status_changed' && a.new_value);
    const seen = new Set<string>([step(String(l.status))]);
    let stage = changes.length ? String(changes[0].old_value || l.status) : String(l.status);
    let since = created;
    for (const c of changes) {
      const at = t(c.created_at) ?? since;
      if (!TERMINAL.includes(stage)) {
        const k = step(stage);
        const list = stays.get(k) ?? []; list.push(Math.max(0, (at - since) / DAY)); stays.set(k, list);
        seen.add(k);
      }
      stage = String(c.new_value);
      since = at;
      if (stage === 'converted') wonAt.set(id, at);
    }
    if (!TERMINAL.includes(String(l.status))) {
      const k = step(String(l.status));
      const list = sitting.get(k) ?? []; list.push(Math.max(0, (now - since) / DAY)); sitting.set(k, list);
    }
    visited.set(id, seen);
    if (l.status === 'converted' && !wonAt.has(id) && t(l.won_at) !== null) wonAt.set(id, t(l.won_at) as number);
    const touch = acts.find((a) => TOUCH.includes(a.action) && a.actor_id && (t(a.created_at) ?? 0) >= created - 60_000);
    if (touch) firstTouchH.set(id, Math.max(0, ((t(touch.created_at) as number) - created) / 3_600_000));
  }

  // ---- sales cycle
  const cycleAll: number[] = [];
  const cycleBySource = new Map<string, number[]>();
  for (const l of live) {
    if (l.status !== 'converted') continue;
    const won = wonAt.get(String(l.id));
    const created = t(l.created_at);
    if (won === undefined || created === null) continue;
    const d = Math.max(0, (won - created) / DAY);
    cycleAll.push(d);
    const k = String(l.source || 'unknown');
    const list = cycleBySource.get(k) ?? []; list.push(d); cycleBySource.set(k, list);
  }

  // ---- stage win chances (this company's decided leads) and the forecast
  const decidedFrom = new Map<string, number>();
  const wonFrom = new Map<string, number>();
  for (const l of live) {
    if (!TERMINAL.includes(String(l.status))) continue;
    for (const s of visited.get(String(l.id)) ?? []) {
      if (TERMINAL.includes(s)) continue;
      decidedFrom.set(s, (decidedFrom.get(s) ?? 0) + 1);
      if (l.status === 'converted') wonFrom.set(s, (wonFrom.get(s) ?? 0) + 1);
    }
  }
  const chance = (s: string) => ((decidedFrom.get(s) ?? 0) >= MIN_DECIDED ? rate(wonFrom.get(s) ?? 0, decidedFrom.get(s) ?? 0) : null);

  const open = live.filter((l) => !TERMINAL.includes(String(l.status)));
  const stageKeys = [...new Set([...ORDER, ...open.map((l) => step(String(l.status)))])];
  const forecast = stageKeys.map((s) => {
    const here = open.filter((l) => step(String(l.status)) === s);
    const valued = here.filter((l) => Number(l.expected_value) > 0);
    const value = valued.reduce((sum, l) => sum + Number(l.expected_value), 0);
    const p = chance(s);
    return {
      stage: s, open: here.length, with_value: valued.length, value: round(value, 2),
      win_chance: p, decided: decidedFrom.get(s) ?? 0, weighted: p === null ? null : round(value * p, 2),
    };
  }).filter((r) => r.open > 0 || r.decided > 0);
  const known = forecast.filter((r) => r.weighted !== null);

  // ---- speed to lead
  const speed = SPEED_BUCKETS.map((b) => ({ key: b.key as string, label: b.label as string, leads: 0, won: 0, lost: 0, win_rate: null as number | null }));
  const none = { key: 'none', label: 'Not contacted yet', leads: 0, won: 0, lost: 0, win_rate: null as number | null };
  for (const l of live) {
    const h = firstTouchH.get(String(l.id));
    const row = h === undefined ? none : speed[SPEED_BUCKETS.findIndex((b) => h < b.max)];
    row.leads += 1;
    if (l.status === 'converted') row.won += 1; else if (l.status === 'lost') row.lost += 1;
  }
  for (const r of [...speed, none]) r.win_rate = rate(r.won, r.won + r.lost);

  // ---- lost reasons
  const reasons = new Map<string, { reason: string; count: number }>();
  let lostTotal = 0;
  for (const l of live) {
    if (l.status !== 'lost') continue;
    lostTotal += 1;
    const text = String(l.lost_reason ?? '').trim();
    const key = text.toLowerCase() || '';
    const r = reasons.get(key) ?? { reason: text || 'No reason given', count: 0 };
    r.count += 1; reasons.set(key, r);
  }
  const sortedReasons = [...reasons.values()].sort((a, b) => b.count - a.count);
  const topReasons = sortedReasons.slice(0, 8);
  const rest = sortedReasons.slice(8).reduce((s, r) => s + r.count, 0);
  if (rest) topReasons.push({ reason: 'Other reasons', count: rest });

  return {
    sales_cycle: {
      won: cycleAll.length,
      median_days: median(cycleAll),
      by_source: [...cycleBySource.entries()].map(([source, list]) => ({ source, won: list.length, median_days: median(list) }))
        .sort((a, b) => b.won - a.won),
    },
    stage_time: stageKeys.map((s) => ({
      stage: s,
      finished: (stays.get(s) ?? []).length,
      median_days: median(stays.get(s) ?? []),
      open_now: (sitting.get(s) ?? []).length,
      open_median_days: median(sitting.get(s) ?? []),
    })).filter((r) => r.finished > 0 || r.open_now > 0),
    speed_to_lead: [...speed, none],
    lost_reasons: { total: lostTotal, reasons: topReasons },
    forecast: {
      stages: forecast,
      open_leads: open.length,
      open_value: round(open.reduce((s, l) => s + (Number(l.expected_value) > 0 ? Number(l.expected_value) : 0), 0), 2),
      without_value: open.filter((l) => !(Number(l.expected_value) > 0)).length,
      weighted_value: known.length ? round(known.reduce((s, r) => s + (r.weighted ?? 0), 0), 2) : null,
      weighted_covers: known.reduce((s, r) => s + r.open, 0),
      min_decided: MIN_DECIDED,
    },
  };
}

async function insights(ctx: Ctx, days: number) {
  requirePerm(ctx, PERMISSIONS.ANALYTICS_READ, `Your role (${ctx.role || 'none'}) does not allow this action.`);
  const from = new Date(Date.now() - days * DAY).toISOString();
  const social = await socialHubReady(ctx);
  const cols = 'id, status, source, created_at, archived_at' + (social ? ', won_at, expected_value, lost_reason' : '');
  try {
    const [leads, activities] = await Promise.all([
      fetchAll((a, b) => ctx.db.from(T.leads).select(cols).eq('company_id', ctx.companyId).is('deleted_at', null)
        .gte('created_at', from).order('created_at').order('id').range(a, b)),
      fetchAll((a, b) => ctx.db.from(T.activities).select('lead_id, action, old_value, new_value, actor_id, created_at')
        .eq('company_id', ctx.companyId).gte('created_at', from).in('action', TOUCH)
        .order('created_at').order('id').range(a, b)),
    ]);
    return { window_days: days, generated_at: new Date().toISOString(), values_tracked: social, ...computeInsights({ leads, activities, now: Date.now() }) };
  } catch (e) {
    return dbError(e as { code?: string; message?: string });
  }
}

export const insightRoutes: Route[] = [
  {
    method: 'GET', path: '/analytics/insights',
    handler: (ctx, req) => {
      const raw = req.query.get('days');
      const days = raw === null ? 90 : Number(raw);
      if (!Number.isInteger(days) || days < 7 || days > 3650) fail(422, 'validation_error', 'days must be a whole number from 7 to 3650.');
      return insights(ctx, days);
    },
  },
];
