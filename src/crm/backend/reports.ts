// Reports (Phase 2). Read-only: nothing here writes, and nothing calls an ad platform.
//
// GET /reports/campaigns?from=YYYY-MM-DD&to=YYYY-MM-DD&platform=
//   Per campaign: what the platform reported (spend, impressions, clicks, its own lead count — only from a sync,
//   never typed in) next to what happened in the CRM (leads, contacted, qualified, won, revenue), and the ratios
//   built from both (cost per lead, cost per conversion, ROI). A campaign that was never synced has no spend.
import { PERMISSIONS } from '../lib/permissions';
import { T, dbError, fail, people, requirePerm, socialHubReady, type Ctx, type Route } from './core';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const CONTACTED = ['contacted', 'interested', 'follow_up', 'qualified', 'demo', 'quotation', 'proforma', 'proposal', 'negotiation', 'paid', 'converted'];
const QUALIFIED = ['qualified', 'demo', 'quotation', 'proforma', 'proposal', 'negotiation', 'paid', 'converted'];
// the ad platform a lead source belongs to (Meta runs Facebook and Instagram ads; Google runs YouTube ads)
const platformOf = (source: string) => (source === 'instagram' ? 'facebook' : source === 'youtube' ? 'google_ads' : source);
const SOURCES_OF: Record<string, string[]> = { facebook: ['facebook', 'instagram'], google_ads: ['google_ads', 'youtube'], linkedin: ['linkedin'] };
const r2 = (n: number) => Math.round(n * 100) / 100;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

async function fetchAll(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, max = 100_000): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) dbError(error as { code?: string; message?: string });
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

interface CampaignLine {
  key: string;
  name: string;
  platform: string;
  status: string | null;
  synced: boolean;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  platform_leads: number | null;
  leads: number;
  contacted: number;
  qualified: number;
  won: number;
  lost: number;
  revenue: number;
}

function finish(l: CampaignLine) {
  const spend = l.spend;
  return {
    ...l,
    ctr: l.impressions && l.clicks !== null ? r2((l.clicks / l.impressions) * 100) : null,
    conversion_rate: l.leads ? r2((l.won / l.leads) * 100) : null,
    cost_per_lead: spend !== null && l.leads ? r2(spend / l.leads) : null,
    cost_per_conversion: spend !== null && l.won ? r2(spend / l.won) : null,
    roi: spend && l.revenue ? r2(((l.revenue - spend) / spend) * 100) : null,
  };
}

async function campaignReport(ctx: Ctx, q: URLSearchParams) {
  requirePerm(ctx, PERMISSIONS.ANALYTICS_READ);
  const today = new Date().toISOString().slice(0, 10);
  const to = q.get('to') || today;
  const from = q.get('from') || new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
  if (!DAY_RE.test(from) || !DAY_RE.test(to) || from > to) fail(422, 'validation_error', 'Choose a valid date range (from must be on or before to).');
  const platform = q.get('platform') || '';
  const ready = await socialHubReady(ctx);

  // leads created in the range: local days from the page, sent as ISO limits
  const fromIso = q.get('from_iso') || `${from}T00:00:00Z`;
  const toIso = q.get('to_iso') || `${to}T23:59:59.999Z`;
  const cols = 'id, source, status, campaign, created_at' + (ready ? ', campaign_id, won_value' : '');
  const leads = await fetchAll((a, b) => {
    let qb = ctx.db.from(T.leads).select(cols).eq('company_id', ctx.companyId).is('deleted_at', null)
      .gte('created_at', fromIso).lte('created_at', toIso).range(a, b);
    if (platform) qb = qb.in('source', SOURCES_OF[platform] ?? [platform]);
    return qb;
  });

  let campaigns: Row[] = [];
  let metrics: Row[] = [];
  if (ready) {
    campaigns = await fetchAll((a, b) => {
      let qb = ctx.db.from(T.campaigns).select('id, provider, external_id, name, status, effective_status, currency, last_synced_at')
        .eq('company_id', ctx.companyId).not('external_id', 'is', null).range(a, b);
      if (platform) qb = qb.eq('provider', platform);
      return qb;
    });
    metrics = await fetchAll((a, b) => {
      let qb = ctx.db.from(T.metrics).select('campaign_id, provider, day, spend, currency, impressions, clicks, platform_leads, synced_at')
        .eq('company_id', ctx.companyId).gte('day', from).lte('day', to).range(a, b);
      if (platform) qb = qb.eq('provider', platform);
      return qb;
    });
  }

  // one line per synced campaign …
  const lines = new Map<string, CampaignLine>();
  const byExternal = new Map<string, string>();
  for (const c of campaigns) {
    byExternal.set(String(c.external_id), String(c.id));
    lines.set(String(c.id), {
      key: String(c.id), name: c.name || c.external_id, platform: c.provider, status: c.effective_status || c.status || null, synced: true,
      spend: 0, impressions: 0, clicks: 0, platform_leads: 0, leads: 0, contacted: 0, qualified: 0, won: 0, lost: 0, revenue: 0,
    });
  }
  for (const m of metrics) {
    const l = lines.get(String(m.campaign_id));
    if (!l) continue;
    l.spend = (l.spend ?? 0) + Number(m.spend || 0);
    l.impressions = (l.impressions ?? 0) + Number(m.impressions || 0);
    l.clicks = (l.clicks ?? 0) + Number(m.clicks || 0);
    l.platform_leads = (l.platform_leads ?? 0) + Number(m.platform_leads || 0);
  }
  // … and the CRM leads on top (a campaign only typed on leads gets a line without platform numbers)
  let unattributed = 0;
  for (const lead of leads) {
    const uuid = lead.campaign_id ? byExternal.get(String(lead.campaign_id)) : undefined;
    const name = String(lead.campaign ?? '').trim();
    let line: CampaignLine | undefined;
    if (uuid) line = lines.get(uuid);
    else if (name || lead.campaign_id) {
      const key = `name:${platformOf(lead.source)}:${(name || String(lead.campaign_id)).toLowerCase()}`;
      line = lines.get(key);
      if (!line) {
        line = { key, name: name || String(lead.campaign_id), platform: platformOf(lead.source), status: null, synced: false,
          spend: null, impressions: null, clicks: null, platform_leads: null, leads: 0, contacted: 0, qualified: 0, won: 0, lost: 0, revenue: 0 };
        lines.set(key, line);
      }
    }
    if (!line) { unattributed += 1; continue; }
    line.leads += 1;
    if (CONTACTED.includes(lead.status)) line.contacted += 1;
    if (QUALIFIED.includes(lead.status)) line.qualified += 1;
    if (lead.status === 'converted') { line.won += 1; line.revenue += Number(lead.won_value || 0); }
    if (lead.status === 'lost') line.lost += 1;
  }

  const rows = [...lines.values()]
    .filter((l) => l.leads > 0 || (l.spend ?? 0) > 0 || (l.impressions ?? 0) > 0)
    .map((l) => ({ ...l, spend: l.spend === null ? null : r2(l.spend), revenue: r2(l.revenue) }))
    .map(finish)
    .sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1) || b.leads - a.leads);

  const sum = (k: keyof CampaignLine) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const anySpend = rows.some((r) => r.spend !== null);
  const totals = finish({
    key: 'total', name: 'Total', platform: platform || 'all', status: null, synced: anySpend,
    spend: anySpend ? r2(sum('spend')) : null,
    impressions: anySpend ? sum('impressions') : null, clicks: anySpend ? sum('clicks') : null, platform_leads: anySpend ? sum('platform_leads') : null,
    leads: sum('leads'), contacted: sum('contacted'), qualified: sum('qualified'), won: sum('won'), lost: sum('lost'), revenue: r2(sum('revenue')),
  });

  // per day: leads that came from a campaign, wins among them, and spend
  const daily = new Map<string, { day: string; leads: number; won: number; spend: number }>();
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    daily.set(d, { day: d, leads: 0, won: 0, spend: 0 });
  }
  for (const lead of leads) {
    if (!lead.campaign && !lead.campaign_id) continue;
    const d = daily.get(String(lead.created_at).slice(0, 10));
    if (!d) continue;
    d.leads += 1;
    if (lead.status === 'converted') d.won += 1;
  }
  for (const m of metrics) {
    const d = daily.get(String(m.day));
    if (d) d.spend = r2(d.spend + Number(m.spend || 0));
  }

  // when each platform last synced (so the page can say how fresh the numbers are)
  const lastSynced: Record<string, string> = {};
  for (const c of campaigns) {
    const t = c.last_synced_at as string | null;
    if (t && (!lastSynced[c.provider] || t > lastSynced[c.provider])) lastSynced[c.provider] = t;
  }
  for (const m of metrics) {
    const t = m.synced_at as string | null;
    if (t && (!lastSynced[m.provider] || t > lastSynced[m.provider])) lastSynced[m.provider] = t;
  }
  const currencies = [...new Set([...campaigns.map((c) => c.currency), ...metrics.map((m) => m.currency)].filter(Boolean))];

  return {
    ready, from, to, platform: platform || null,
    currency: currencies.length === 1 ? currencies[0] : currencies.length ? null : 'INR',
    mixed_currency: currencies.length > 1,
    rows, totals, unattributed_leads: unattributed,
    daily: [...daily.values()],
    last_synced: lastSynced,
  };
}

// ------------------------------------------------------------------ employee performance
// GET /reports/team?from_iso=&to_iso=&user_id=
//   Per person, for the chosen period: new leads given to them, what they did (calls, WhatsApp, e-mails, notes, stage
//   changes), follow-ups due and how many were done (and done on time), leads won / lost and the revenue, how fast new
//   leads were first contacted; plus what is on their plate now (open leads, waiting for first contact, overdue
//   follow-ups). Salespeople see only their own row. Counts come from the CRM's own records; nothing is estimated.
const FIRST_TOUCH_ACTIONS = ['call_logged', 'whatsapp_sent', 'email_sent', 'status_changed', 'note_added'];
const SEES_EVERYONE = ['owner', 'admin', 'manager', 'marketing'];
const TERMINAL = ['converted', 'lost'];

interface PersonLine {
  user_id: string;
  name: string;
  role: string;
  new_leads: number;
  calls: number;
  whatsapp: number;
  emails: number;
  notes: number;
  stage_changes: number;
  follow_ups_due: number;
  follow_ups_done: number;
  follow_ups_on_time: number;
  won: number;
  lost: number;
  revenue: number;
  first_contact_hours: number[];
  open_leads: number;
  waiting_first_contact: number;
  overdue_follow_ups: number;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return r2(a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2);
};
const pct = (n: number, d: number) => (d ? r2((n / d) * 100) : null);

async function teamReport(ctx: Ctx, q: URLSearchParams) {
  requirePerm(ctx, PERMISSIONS.ANALYTICS_READ);
  const fromIso = q.get('from_iso');
  const toIso = q.get('to_iso');
  if (!fromIso || !toIso || Number.isNaN(Date.parse(fromIso)) || Number.isNaN(Date.parse(toIso)) || fromIso > toIso) {
    fail(422, 'validation_error', 'Choose a valid date range (from must be on or before to).');
  }
  const ready = await socialHubReady(ctx);
  const everyone = SEES_EVERYONE.includes(ctx.role);
  const only = everyone ? q.get('user_id') || null : ctx.userId;

  const members = (await people(ctx)).filter((p) => p.role && p.role !== 'viewer' && (!only || p.id === only));
  const lines = new Map<string, PersonLine>(members.map((m) => [m.id, {
    user_id: m.id, name: m.full_name || m.email || 'Unknown', role: m.role as string,
    new_leads: 0, calls: 0, whatsapp: 0, emails: 0, notes: 0, stage_changes: 0, follow_ups_due: 0, follow_ups_done: 0, follow_ups_on_time: 0,
    won: 0, lost: 0, revenue: 0, first_contact_hours: [], open_leads: 0, waiting_first_contact: 0, overdue_follow_ups: 0,
  }]));
  const ids = [...lines.keys()];
  if (!ids.length) return { from_iso: fromIso, to_iso: toIso, rows: [], totals: null, generated_at: new Date().toISOString() };

  // every live lead of these people (for "now" figures, new leads in the period and who owns a won / lost lead)
  const leadCols = 'id, assigned_to, status, created_at, archived_at' + (ready ? ', won_value' : '');
  const leads = await fetchAll((a, b) => ctx.db.from(T.leads).select(leadCols).eq('company_id', ctx.companyId).is('deleted_at', null)
    .in('assigned_to', ids).range(a, b));
  const leadById = new Map(leads.map((l) => [String(l.id), l]));
  const newLeadIds: string[] = [];
  for (const l of leads) {
    const line = lines.get(String(l.assigned_to));
    if (!line) continue;
    if (l.created_at >= fromIso && l.created_at <= toIso) { line.new_leads += 1; newLeadIds.push(String(l.id)); }
    if (!l.archived_at && !TERMINAL.includes(l.status)) {
      line.open_leads += 1;
      if (l.status === 'new' || l.status === 'assigned') line.waiting_first_contact += 1;
    }
  }

  // what each person did in the period
  const acts = await fetchAll((a, b) => ctx.db.from(T.activities).select('lead_id, actor_id, action, new_value, created_at')
    .eq('company_id', ctx.companyId).gte('created_at', fromIso).lte('created_at', toIso)
    .in('action', ['call_logged', 'whatsapp_sent', 'email_sent', 'status_changed', 'note_added']).range(a, b));
  const counted = new Set<string>(); // a lead moved to Won twice in the period counts once
  for (const x of acts) {
    const actor = lines.get(String(x.actor_id));
    if (actor) {
      if (x.action === 'call_logged') actor.calls += 1;
      else if (x.action === 'whatsapp_sent') actor.whatsapp += 1;
      else if (x.action === 'email_sent') actor.emails += 1;
      else if (x.action === 'note_added') actor.notes += 1;
      else if (x.action === 'status_changed') actor.stage_changes += 1;
    }
    // a lead won / lost in the period counts for the salesperson who owns it
    if (x.action === 'status_changed' && (x.new_value === 'converted' || x.new_value === 'lost')) {
      const lead = leadById.get(String(x.lead_id));
      const owner = lead ? lines.get(String(lead.assigned_to)) : undefined;
      const key = `${x.new_value}:${x.lead_id}`;
      if (owner && lead && lead.status === x.new_value && !counted.has(key)) {
        counted.add(key);
        if (x.new_value === 'converted') { owner.won += 1; owner.revenue += Number(lead.won_value || 0); } else owner.lost += 1;
      }
    }
  }

  // how fast new leads were first contacted (first call / message / note / stage change by anyone)
  const firstTouch = new Map<string, string>();
  for (let i = 0; i < newLeadIds.length; i += 200) {
    const chunk = newLeadIds.slice(i, i + 200);
    const rows = await fetchAll((a, b) => ctx.db.from(T.activities).select('lead_id, created_at').eq('company_id', ctx.companyId)
      .in('lead_id', chunk).in('action', FIRST_TOUCH_ACTIONS).not('actor_id', 'is', null).order('created_at').range(a, b));
    for (const r of rows) if (!firstTouch.has(String(r.lead_id))) firstTouch.set(String(r.lead_id), String(r.created_at));
  }
  for (const id of newLeadIds) {
    const lead = leadById.get(id);
    const line = lead ? lines.get(String(lead.assigned_to)) : undefined;
    const t = firstTouch.get(id);
    if (line && lead && t) line.first_contact_hours.push(Math.max(0, (Date.parse(t) - Date.parse(lead.created_at)) / 3_600_000));
  }

  // follow-ups due in the period, and the ones overdue right now
  const fus = await fetchAll((a, b) => ctx.db.from(T.followUps).select('assigned_to, status, scheduled_at, completed_at')
    .eq('company_id', ctx.companyId).in('assigned_to', ids).neq('status', 'cancelled')
    .or(`and(scheduled_at.gte."${fromIso}",scheduled_at.lte."${toIso}"),and(status.eq.pending,scheduled_at.lt."${new Date().toISOString()}")`).range(a, b));
  const nowIso = new Date().toISOString();
  for (const f of fus) {
    const line = lines.get(String(f.assigned_to));
    if (!line) continue;
    if (f.scheduled_at >= fromIso && f.scheduled_at <= toIso) {
      line.follow_ups_due += 1;
      if (f.status === 'completed') {
        line.follow_ups_done += 1;
        // on time: done no later than the end of the day after it was due
        if (f.completed_at && Date.parse(f.completed_at) <= Date.parse(f.scheduled_at) + 24 * 3_600_000) line.follow_ups_on_time += 1;
      }
    }
    if (f.status === 'pending' && f.scheduled_at < nowIso) line.overdue_follow_ups += 1;
  }

  const finishLine = (l: PersonLine) => {
    const { first_contact_hours, ...rest } = l;
    return {
      ...rest,
      revenue: r2(l.revenue),
      contacts: l.calls + l.whatsapp + l.emails,
      conversion_rate: pct(l.won, l.won + l.lost),
      follow_up_rate: pct(l.follow_ups_done, l.follow_ups_due),
      on_time_rate: pct(l.follow_ups_on_time, l.follow_ups_due),
      first_contact_median_hours: median(first_contact_hours),
      first_contacted: first_contact_hours.length,
    };
  };
  const rows = [...lines.values()].map(finishLine).sort((a, b) => b.won - a.won || b.revenue - a.revenue || b.contacts - a.contacts || a.name.localeCompare(b.name));
  const all = [...lines.values()];
  const sum = (k: keyof PersonLine) => all.reduce((s, l) => s + Number(l[k] ?? 0), 0);
  const totals = finishLine({
    user_id: 'total', name: 'Team total', role: '',
    new_leads: sum('new_leads'), calls: sum('calls'), whatsapp: sum('whatsapp'), emails: sum('emails'), notes: sum('notes'),
    stage_changes: sum('stage_changes'), follow_ups_due: sum('follow_ups_due'), follow_ups_done: sum('follow_ups_done'),
    follow_ups_on_time: sum('follow_ups_on_time'), won: sum('won'), lost: sum('lost'), revenue: sum('revenue'),
    first_contact_hours: all.flatMap((l) => l.first_contact_hours), open_leads: sum('open_leads'),
    waiting_first_contact: sum('waiting_first_contact'), overdue_follow_ups: sum('overdue_follow_ups'),
  });
  return { from_iso: fromIso, to_iso: toIso, everyone, revenue_tracked: ready, rows, totals, generated_at: new Date().toISOString() };
}

export const reportRoutes: Route[] = [
  { method: 'GET', path: '/reports/campaigns', handler: (ctx, req) => campaignReport(ctx, req.query) },
  { method: 'GET', path: '/reports/team', handler: (ctx, req) => teamReport(ctx, req.query) },
];
