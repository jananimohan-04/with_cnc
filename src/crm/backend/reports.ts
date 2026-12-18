// Reports (Phase 2). Read-only: nothing here writes, and nothing calls an ad platform.
//
// GET /reports/campaigns?from=YYYY-MM-DD&to=YYYY-MM-DD&platform=
//   Per campaign: what the platform reported (spend, impressions, clicks, its own lead count — only from a sync,
//   never typed in) next to what happened in the CRM (leads, contacted, qualified, won, revenue), and the ratios
//   built from both (cost per lead, cost per conversion, ROI). A campaign that was never synced has no spend.
import { PERMISSIONS } from '../lib/permissions';
import { T, dbError, fail, requirePerm, socialHubReady, type Ctx, type Route } from './core';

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

export const reportRoutes: Route[] = [
  { method: 'GET', path: '/reports/campaigns', handler: (ctx, req) => campaignReport(ctx, req.query) },
];
