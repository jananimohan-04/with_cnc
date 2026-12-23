// SocialHub: the marketing side of the Leads CRM — dashboard numbers, campaigns (as synced from the platforms),
// automation rules and their history, the social inbox and the audit log. Runs in the browser under the person's
// session like the rest of src/crm/backend (row security applies). Tables: 20261216000000_crm_socialhub.sql.
//
// Honesty rules: advertising spend, impressions and clicks are only ever what a platform sync wrote into
// crm_campaign_metrics_daily — never typed in or guessed. A number that has no source is returned as
// { state: 'unavailable' }; a number built from typed-in expected values is 'estimated'; platform numbers are 'synced'.

import { PERMISSIONS } from '../lib/permissions';
import { T, dbError, fail, must, people, requirePerm, socialHubReady, type Ctx, type Route } from './core';
import { server } from './integrations';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const DAY = 86_400_000;

/** Paid-ads platforms (a lead from them counts toward cost per lead). YouTube leads come through Google Ads. */
export const AD_PLATFORMS = ['facebook', 'instagram', 'linkedin', 'google_ads'] as const;
const platformOf = (source: string) => (source === 'youtube' ? 'google_ads' : source);

const REACHED: Record<string, string[]> = {
  contacted: ['contacted', 'interested', 'follow_up', 'qualified', 'demo', 'quotation', 'proforma', 'proposal', 'negotiation', 'paid', 'converted'],
  qualified: ['qualified', 'demo', 'quotation', 'proforma', 'proposal', 'negotiation', 'paid', 'converted'],
};
const FUNNEL = ['new', 'assigned', 'contacted', 'interested', 'qualified', 'demo', 'quotation', 'paid', 'converted'] as const;
const FUNNEL_ORDER: Record<string, number> = { new: 0, assigned: 1, contacted: 2, interested: 3, follow_up: 3, qualified: 4, demo: 5, quotation: 6, proforma: 6, proposal: 6, negotiation: 6, paid: 7, converted: 8 };

export type Metric = { state: 'synced' | 'estimated' | 'unavailable'; value: number | null; note?: string };
const synced = (value: number): Metric => ({ state: 'synced', value });
const unavailable = (note: string): Metric => ({ state: 'unavailable', value: null, note });

const notReady = () => fail(409, 'socialhub_not_ready',
  'SocialHub needs its database update first: run supabase/migrations/20261216000000_crm_socialhub.sql in Supabase.');

async function fetchAll(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, max = 50_000): Promise<Row[]> {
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

const dayKey = (iso: string) => iso.slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------ dashboard
async function overview(ctx: Ctx, q: URLSearchParams) {
  requirePerm(ctx, PERMISSIONS.ANALYTICS_READ);
  const ready = await socialHubReady(ctx);
  const days = Math.min(365, Math.max(1, parseInt(q.get('days') || '30', 10) || 30));
  const platform = q.get('platform') || '';
  const since = new Date(Date.now() - days * DAY);
  const sinceIso = since.toISOString();
  const sinceDay = sinceIso.slice(0, 10);

  const cols = 'id, source, status, assigned_to, created_at, campaign' + (ready ? ', campaign_id, expected_value, won_value, won_at' : '');
  const leads = (await fetchAll((a, b) => {
    let qb = ctx.db.from(T.leads).select(cols).eq('company_id', ctx.companyId).is('deleted_at', null).is('archived_at', null)
      .gte('created_at', sinceIso).order('created_at', { ascending: true }).range(a, b);
    if (platform) qb = platform === 'google_ads' ? qb.in('source', ['google_ads', 'youtube']) : qb.eq('source', platform);
    return qb;
  }));

  let metrics: Row[] = [];
  let campaigns: Row[] = [];
  if (ready) {
    metrics = await fetchAll((a, b) => {
      let qb = ctx.db.from(T.metrics).select('campaign_id, provider, day, spend, currency, impressions, clicks, platform_leads')
        .eq('company_id', ctx.companyId).gte('day', sinceDay).order('day', { ascending: true }).range(a, b);
      if (platform) qb = qb.eq('provider', platform);
      return qb;
    });
    campaigns = must(await ctx.db.from(T.campaigns).select('id, provider, external_id, name, status, effective_status, currency')
      .eq('company_id', ctx.companyId).limit(2000)) as Row[];
  }

  const now = new Date();
  const startToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const isOpen = (s: string) => s !== 'converted' && s !== 'lost';
  const total = leads.length;
  const newToday = leads.filter((l) => Date.parse(l.created_at) >= startToday).length;
  const unassigned = leads.filter((l) => !l.assigned_to && isOpen(l.status)).length;
  const contacted = leads.filter((l) => REACHED.contacted.includes(l.status)).length;
  const qualified = leads.filter((l) => REACHED.qualified.includes(l.status)).length;
  const won = leads.filter((l) => l.status === 'converted');
  const paidLeads = leads.filter((l) => (AD_PLATFORMS as readonly string[]).includes(platformOf(l.source))).length;

  const spend = metrics.reduce((s, m) => s + Number(m.spend || 0), 0);
  const currencies = [...new Set(metrics.map((m) => m.currency).filter(Boolean))];
  const hasSpend = metrics.length > 0;
  const wonWithValue = won.filter((l) => l.won_value !== null && l.won_value !== undefined);
  const revenue = wonWithValue.reduce((s, l) => s + Number(l.won_value), 0);
  const openValue = leads.filter((l) => isOpen(l.status) && l.expected_value).reduce((s, l) => s + Number(l.expected_value), 0);

  const kpis = {
    total_leads: synced(total),
    new_today: synced(newToday),
    unassigned: synced(unassigned),
    contacted: synced(contacted),
    qualified: synced(qualified),
    converted: synced(won.length),
    lost: synced(leads.filter((l) => l.status === 'lost').length),
    ad_spend: hasSpend ? synced(r2(spend)) : unavailable('No advertising data synced yet: connect an ad account in Integrations.'),
    cost_per_lead: !hasSpend ? unavailable('Needs synced advertising spend.')
      : paidLeads === 0 ? unavailable('No leads from ad platforms in this period.')
        : synced(r2(spend / paidLeads)),
    conversion_rate: total ? synced(Math.round((won.length / total) * 1000) / 10) : unavailable('No leads in this period.'),
    revenue: !ready ? unavailable('Needs the SocialHub database update.')
      : wonWithValue.length ? { state: 'synced' as const, value: r2(revenue), note: `${wonWithValue.length} of ${won.length} won leads have a value` }
        : unavailable(won.length ? 'Type the won value on won leads to see revenue.' : 'No won leads in this period.'),
    pipeline_value: ready && openValue > 0 ? { state: 'estimated' as const, value: r2(openValue), note: 'Expected value of open leads (typed in, not verified)' }
      : unavailable('No expected values on open leads.'),
    roi: hasSpend && spend > 0 && wonWithValue.length
      ? { state: 'synced' as const, value: Math.round(((revenue - spend) / spend) * 1000) / 10, note: 'Only won leads with a typed won value count as revenue' }
      : unavailable(!hasSpend ? 'Needs synced advertising spend.' : 'Needs won leads with a value.'),
  };

  // platform breakdown (Facebook, Instagram, LinkedIn, YouTube / Google Ads)
  const by_platform = AD_PLATFORMS.map((p) => {
    const ls = leads.filter((l) => platformOf(l.source) === p);
    const ms = metrics.filter((m) => m.provider === p);
    const sp = ms.reduce((s, m) => s + Number(m.spend || 0), 0);
    return {
      platform: p,
      leads: ls.length,
      qualified: ls.filter((l) => REACHED.qualified.includes(l.status)).length,
      converted: ls.filter((l) => l.status === 'converted').length,
      spend: ms.length ? synced(r2(sp)) : unavailable('Not synced'),
      cost_per_lead: ms.length && ls.length ? synced(r2(sp / ls.length)) : unavailable(ms.length ? 'No leads' : 'Not synced'),
    };
  });

  // leads by date (per platform) and spend by date
  const dates: string[] = [];
  for (let t = Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()); t <= startToday; t += DAY) dates.push(new Date(t).toISOString().slice(0, 10));
  const leadsByDate = new Map(dates.map((d) => [d, { date: d, total: 0, facebook: 0, instagram: 0, linkedin: 0, google_ads: 0, other: 0 } as Record<string, number | string>]));
  for (const l of leads) {
    const row = leadsByDate.get(dayKey(l.created_at));
    if (!row) continue;
    const p = platformOf(l.source);
    row.total = (row.total as number) + 1;
    const key = (AD_PLATFORMS as readonly string[]).includes(p) ? p : 'other';
    row[key] = (row[key] as number) + 1;
  }
  const spendByDate = new Map(dates.map((d) => [d, 0]));
  for (const m of metrics) spendByDate.set(m.day, (spendByDate.get(m.day) ?? 0) + Number(m.spend || 0));

  // campaign performance: CRM leads per campaign, with the platform's spend when the campaign is synced
  const campById = new Map(campaigns.map((c) => [c.external_id, c]));
  const spendByCampaign = new Map<string, number>();
  for (const m of metrics) spendByCampaign.set(m.campaign_id, (spendByCampaign.get(m.campaign_id) ?? 0) + Number(m.spend || 0));
  const perf = new Map<string, { key: string; name: string; platform: string; leads: number; qualified: number; converted: number; campaign_uuid: string | null }>();
  for (const l of leads) {
    const key = l.campaign_id || l.campaign;
    if (!key) continue;
    const c = l.campaign_id ? campById.get(l.campaign_id) : null;
    const row = perf.get(key) ?? { key, name: c?.name || l.campaign || l.campaign_id, platform: platformOf(l.source), leads: 0, qualified: 0, converted: 0, campaign_uuid: c?.id ?? null };
    row.leads += 1;
    if (REACHED.qualified.includes(l.status)) row.qualified += 1;
    if (l.status === 'converted') row.converted += 1;
    perf.set(key, row);
  }
  const campaign_performance = [...perf.values()]
    .map((r) => {
      const sp = r.campaign_uuid && spendByCampaign.has(r.campaign_uuid) ? spendByCampaign.get(r.campaign_uuid)! : null;
      return { ...r, spend: sp === null ? unavailable('Not synced') : synced(r2(sp)), cost_per_lead: sp === null ? unavailable('Not synced') : synced(r2(sp / r.leads)) };
    })
    .sort((a, b) => b.leads - a.leads)
    .slice(0, 12);

  // funnel: how many leads reached each stage (lost leads count up to Contacted)
  const funnel = FUNNEL.map((stage) => ({
    stage,
    count: leads.filter((l) => l.status !== 'lost' && (FUNNEL_ORDER[l.status] ?? -1) >= FUNNEL_ORDER[stage]).length,
  }));

  return {
    ready,
    window_days: days,
    currency: currencies.length === 1 ? currencies[0] : currencies.length ? null : 'INR',
    mixed_currency: currencies.length > 1,
    kpis,
    by_platform,
    leads_by_date: [...leadsByDate.values()],
    spend_by_date: hasSpend ? dates.map((d) => ({ date: d, spend: r2(spendByDate.get(d) ?? 0) })) : null,
    campaign_performance,
    funnel,
    synced_campaigns: campaigns.length,
    last_metrics_day: metrics.length ? metrics[metrics.length - 1].day : null,
  };
}

// ------------------------------------------------------------------ campaigns
async function listCampaigns(ctx: Ctx, q: URLSearchParams) {
  requirePerm(ctx, PERMISSIONS.CAMPAIGN_READ);
  if (!(await socialHubReady(ctx))) return { ready: false, data: [], accounts: [] };
  const provider = q.get('provider') || '';
  let qb = ctx.db.from(T.campaigns).select('*').eq('company_id', ctx.companyId).order('updated_at', { ascending: false }).limit(500);
  if (provider) qb = qb.eq('provider', provider);
  const campaigns = must(await qb) as Row[];
  const ids = campaigns.map((c) => c.id);
  const [metrics, accounts, leadRows, adSetRows] = await Promise.all([
    ids.length ? fetchAll((a, b) => ctx.db.from(T.metrics).select('campaign_id, spend, impressions, clicks, platform_leads').in('campaign_id', ids).range(a, b)) : Promise.resolve([] as Row[]),
    ctx.db.from(T.adAccounts).select('id, provider, kind, external_id, name, currency, status, is_selected, raw').eq('company_id', ctx.companyId).then((r) => must(r) as Row[]),
    fetchAll((a, b) => ctx.db.from(T.leads).select('campaign_id, status').eq('company_id', ctx.companyId).is('deleted_at', null).not('campaign_id', 'is', null).range(a, b)),
    // who each campaign targets (the ad sets' targeting as the platform reported it)
    ids.length ? fetchAll((a, b) => ctx.db.from(T.adSets).select('campaign_id, targeting').in('campaign_id', ids).range(a, b)).catch(() => [] as Row[]) : Promise.resolve([] as Row[]),
  ]);
  const targetingOf = new Map<string, unknown[]>();
  for (const s of adSetRows) if (s.targeting) targetingOf.set(s.campaign_id, [...(targetingOf.get(s.campaign_id) ?? []), s.targeting]);
  const sum = new Map<string, { spend: number; impressions: number; clicks: number; platform_leads: number; days: number }>();
  for (const m of metrics) {
    const s = sum.get(m.campaign_id) ?? { spend: 0, impressions: 0, clicks: 0, platform_leads: 0, days: 0 };
    s.spend += Number(m.spend || 0); s.impressions += Number(m.impressions || 0); s.clicks += Number(m.clicks || 0);
    s.platform_leads += Number(m.platform_leads || 0); s.days += 1;
    sum.set(m.campaign_id, s);
  }
  const crmLeads = new Map<string, { leads: number; won: number }>();
  for (const l of leadRows) {
    const s = crmLeads.get(l.campaign_id) ?? { leads: 0, won: 0 };
    s.leads += 1; if (l.status === 'converted') s.won += 1;
    crmLeads.set(l.campaign_id, s);
  }
  return {
    ready: true,
    accounts,
    data: campaigns.map((c) => {
      const s = sum.get(c.id);
      const l = c.external_id ? crmLeads.get(c.external_id) : undefined;
      return {
        ...c,
        metrics: s ? { state: 'synced', spend: r2(s.spend), impressions: s.impressions, clicks: s.clicks, platform_leads: s.platform_leads, days: s.days } : { state: 'unavailable' },
        crm_leads: l?.leads ?? 0,
        crm_won: l?.won ?? 0,
        targeting: targetingOf.get(c.id) ?? [],
      };
    }),
  };
}

/** One campaign with its ad sets, ads, daily numbers and the CRM leads it brought in. */
async function campaignDetail(ctx: Ctx, id: string) {
  requirePerm(ctx, PERMISSIONS.CAMPAIGN_READ);
  if (!(await socialHubReady(ctx))) notReady();
  const rows = must(await ctx.db.from(T.campaigns).select('*').eq('company_id', ctx.companyId).eq('id', id).limit(1)) as Row[];
  if (!rows.length) fail(404, 'not_found', 'Campaign not found.');
  const c = rows[0];
  const [adSets, ads, metrics, leads] = await Promise.all([
    ctx.db.from(T.adSets).select('*').eq('company_id', ctx.companyId).eq('campaign_id', id).order('created_at').then((r) => must(r) as Row[]),
    ctx.db.from(T.ads).select('*').eq('company_id', ctx.companyId).eq('campaign_id', id).order('created_at').then((r) => must(r) as Row[]),
    ctx.db.from(T.metrics).select('day, spend, impressions, clicks, reach, platform_leads, currency').eq('campaign_id', id).order('day').limit(400).then((r) => must(r) as Row[]),
    c.external_id
      ? ctx.db.from(T.leads).select('id, full_name, status, created_at, ad_set_name, ad_name').eq('company_id', ctx.companyId).eq('campaign_id', c.external_id)
        .is('deleted_at', null).order('created_at', { ascending: false }).limit(50).then((r) => must(r) as Row[])
      : Promise.resolve([] as Row[]),
  ]);
  return { campaign: c, ad_sets: adSets, ads, metrics, leads };
}

async function listLeadForms(ctx: Ctx) {
  requirePerm(ctx, PERMISSIONS.CAMPAIGN_READ);
  if (!(await socialHubReady(ctx))) return { ready: false, data: [] };
  const data = must(await ctx.db.from(T.leadForms).select('id, provider, page_or_account_id, external_id, name, status, questions, leads_count, last_synced_at')
    .eq('company_id', ctx.companyId).order('name')) as Row[];
  return { ready: true, data };
}

// drafts: the wizard's settings, kept in the CRM only (no external id) until a publish succeeds on the platform
function draftBody(b: Row): Row {
  const draft = b && typeof b.draft === 'object' && b.draft ? b.draft : null;
  const name = String(b?.name ?? draft?.campaign?.name ?? '').trim();
  if (!name) fail(422, 'validation_error', 'Give the campaign a name before saving the draft.');
  if (JSON.stringify(draft ?? {}).length > 100_000) fail(422, 'validation_error', 'The draft is too large.');
  return { name: name.slice(0, 200), objective: draft?.campaign?.objective ?? null, draft };
}
async function createDraft(ctx: Ctx, b: Row) {
  requirePerm(ctx, PERMISSIONS.CAMPAIGN_MANAGE);
  if (!(await socialHubReady(ctx))) notReady();
  const provider = ['facebook', 'linkedin', 'google_ads'].includes(b?.provider) ? b.provider : 'facebook';
  const row = must(await ctx.db.from(T.campaigns).insert({ ...draftBody(b), company_id: ctx.companyId, provider, status: 'draft', created_by: ctx.userId }).select('*').single());
  return row;
}
async function updateDraft(ctx: Ctx, id: string, b: Row) {
  requirePerm(ctx, PERMISSIONS.CAMPAIGN_MANAGE);
  const rows = must(await ctx.db.from(T.campaigns).update({ ...draftBody(b), last_error: null }).eq('company_id', ctx.companyId).eq('id', id)
    .is('external_id', null).select('*')) as Row[];
  if (!rows.length) fail(404, 'not_found', 'Draft not found (a published campaign cannot be edited as a draft).');
  return rows[0];
}
async function deleteDraft(ctx: Ctx, id: string) {
  requirePerm(ctx, PERMISSIONS.CAMPAIGN_MANAGE);
  const rows = must(await ctx.db.from(T.campaigns).delete().eq('company_id', ctx.companyId).eq('id', id).is('external_id', null).select('id')) as Row[];
  if (!rows.length) fail(404, 'not_found', 'Draft not found. Campaigns already on the platform are removed in the platform itself.');
  return { ok: true };
}

// ------------------------------------------------------------------ automations
const TRIGGERS = ['lead_created', 'status_changed', 'lead_uncontacted', 'duplicate_lead', 'follow_up_overdue'];
const ACTIONS = ['assign_to', 'assign_round_robin', 'create_follow_up', 'notify_assignee', 'notify_managers', 'set_priority', 'add_tag', 'record_revenue', 'send_whatsapp', 'send_email'];
// these need the automations v2 SQL (20261229000000_crm_automations_v2.sql)
const V2_TRIGGERS = ['follow_up_overdue'];
const V2_ACTIONS = ['send_whatsapp', 'send_email'];
const V2_SQL = 'Run the SQL file 20261229000000_crm_automations_v2.sql in Supabase first (it adds several actions per rule, the overdue follow-up trigger and WhatsApp / e-mail actions).';

let v2Probe: Promise<boolean> | null = null;
/** Whether the automations v2 SQL has been run. */
function automationsV2Ready(ctx: Ctx): Promise<boolean> {
  if (!v2Probe) {
    v2Probe = Promise.resolve(ctx.db.from(T.rules).select('extra_actions').limit(1)).then(({ error }) => !error, () => false);
    void v2Probe.then((ok) => { if (!ok) setTimeout(() => { v2Probe = null; }, 60_000); });
  }
  return v2Probe;
}

/** Checks one action's settings; returns the first problem, or null. */
function actionProblem(action: unknown, cfg: Row): string | null {
  if (!ACTIONS.includes(action as string)) return 'Choose what the rule does.';
  if (action === 'assign_to' && !cfg.user_id) return 'Choose the salesperson.';
  if (action === 'assign_round_robin' && !(Array.isArray(cfg.user_ids) && cfg.user_ids.length)) return 'Choose at least one salesperson.';
  if (action === 'send_whatsapp' && !String(cfg.template_name ?? '').trim()) return 'Choose the WhatsApp template.';
  if (action === 'send_email' && (!String(cfg.subject ?? '').trim() || !String(cfg.body ?? '').trim())) return 'Write the e-mail subject and text.';
  return null;
}

function ruleBody(b: Row, partial: boolean): Row {
  const out: Row = {};
  const errs: { field: string; message: string }[] = [];
  if (!partial || 'name' in b) {
    const name = String(b.name ?? '').trim();
    if (!name || name.length > 150) errs.push({ field: 'name', message: 'Give the rule a name (up to 150 letters).' });
    out.name = name;
  }
  if (!partial || 'trigger_type' in b) {
    if (!TRIGGERS.includes(b.trigger_type)) errs.push({ field: 'trigger_type', message: 'Choose when the rule runs.' });
    out.trigger_type = b.trigger_type;
  }
  if (!partial || 'action_type' in b) {
    if (!ACTIONS.includes(b.action_type)) errs.push({ field: 'action_type', message: 'Choose what the rule does.' });
    out.action_type = b.action_type;
  }
  if ('conditions' in b) out.conditions = b.conditions && typeof b.conditions === 'object' ? b.conditions : {};
  if ('action_config' in b) out.action_config = b.action_config && typeof b.action_config === 'object' ? b.action_config : {};
  if ('is_active' in b) out.is_active = !!b.is_active;
  const action = out.action_type ?? b.action_type;
  const cfg = (out.action_config ?? b.action_config ?? {}) as Row;
  if (!partial || 'action_type' in b || 'action_config' in b) {
    const problem = actionProblem(action, cfg);
    if (problem && ACTIONS.includes(action)) errs.push({ field: 'action_config', message: problem });
  }
  if ('extra_actions' in b) {
    const list = Array.isArray(b.extra_actions) ? b.extra_actions : [];
    if (list.length > 5) errs.push({ field: 'extra_actions', message: 'At most 5 more actions per rule.' });
    out.extra_actions = list.slice(0, 5).map((x: Row) => ({
      action_type: x?.action_type,
      action_config: x?.action_config && typeof x.action_config === 'object' ? x.action_config : {},
    }));
    (out.extra_actions as Row[]).forEach((x, i) => {
      const problem = actionProblem(x.action_type, x.action_config);
      if (problem) errs.push({ field: `extra_actions.${i}`, message: `Action ${i + 2}: ${problem}` });
    });
  }
  if (errs.length) fail(422, 'validation_error', errs[0].message, { errors: errs });
  return out;
}

async function listRules(ctx: Ctx) {
  requirePerm(ctx, PERMISSIONS.AUTOMATION_READ);
  if (!(await socialHubReady(ctx))) return { ready: false, v2: false, data: [] };
  const data = must(await ctx.db.from(T.rules).select('*').eq('company_id', ctx.companyId).order('sort_order').order('created_at')) as Row[];
  return { ready: true, v2: await automationsV2Ready(ctx), data };
}

/** Before the v2 SQL: refuse the new triggers / actions and drop an empty extra_actions list. */
async function v2Gate(ctx: Ctx, row: Row) {
  if (await automationsV2Ready(ctx)) return row;
  const extra = Array.isArray(row.extra_actions) ? row.extra_actions : [];
  if (V2_TRIGGERS.includes(row.trigger_type) || V2_ACTIONS.includes(row.action_type) || extra.length) fail(409, 'setup_needed', V2_SQL);
  const rest = { ...row };
  delete rest.extra_actions;
  return rest;
}

async function createRule(ctx: Ctx, body: Row) {
  requirePerm(ctx, PERMISSIONS.AUTOMATION_MANAGE);
  if (!(await socialHubReady(ctx))) notReady();
  const row = await v2Gate(ctx, ruleBody(body ?? {}, false));
  return must(await ctx.db.from(T.rules).insert({ ...row, company_id: ctx.companyId, created_by: ctx.userId }).select('*').single());
}

async function updateRule(ctx: Ctx, id: string, body: Row) {
  requirePerm(ctx, PERMISSIONS.AUTOMATION_MANAGE);
  const row = await v2Gate(ctx, ruleBody(body ?? {}, true));
  const data = must(await ctx.db.from(T.rules).update(row).eq('id', id).eq('company_id', ctx.companyId).select('*')) as Row[];
  if (!data.length) fail(404, 'not_found', 'Rule not found.');
  return data[0];
}

async function deleteRule(ctx: Ctx, id: string) {
  requirePerm(ctx, PERMISSIONS.AUTOMATION_MANAGE);
  must(await ctx.db.from(T.rules).delete().eq('id', id).eq('company_id', ctx.companyId));
  return { ok: true };
}

async function ruleLogs(ctx: Ctx, q: URLSearchParams) {
  requirePerm(ctx, PERMISSIONS.AUTOMATION_READ);
  if (!(await socialHubReady(ctx))) return { ready: false, data: [] };
  let qb = ctx.db.from(T.ruleLogs).select('*').eq('company_id', ctx.companyId).order('created_at', { ascending: false }).limit(200);
  if (q.get('rule_id')) qb = qb.eq('rule_id', q.get('rule_id') as string);
  if (q.get('status')) qb = qb.eq('status', q.get('status') as string);
  return { ready: true, data: must(await qb) };
}

/** Messages rules queued (WhatsApp templates / e-mails) and what happened to them. */
async function ruleOutbox(ctx: Ctx, q: URLSearchParams) {
  requirePerm(ctx, PERMISSIONS.AUTOMATION_READ);
  if (!(await automationsV2Ready(ctx))) return { ready: false, data: [] };
  let qb = ctx.db.from('crm_automation_outbox').select('id, rule_id, rule_name, lead_id, channel, recipient, template_name, subject, status, attempts, error, created_at, sent_at')
    .eq('company_id', ctx.companyId).order('created_at', { ascending: false }).limit(200);
  if (q.get('status')) qb = qb.eq('status', q.get('status') as string);
  return { ready: true, data: must(await qb) };
}

// ------------------------------------------------------------------ inbox
async function listConversations(ctx: Ctx, q: URLSearchParams) {
  requirePerm(ctx, PERMISSIONS.INBOX_READ);
  if (!(await socialHubReady(ctx))) return { ready: false, data: [] };
  let qb = ctx.db.from(T.conversations).select('*').eq('company_id', ctx.companyId).order('last_message_at', { ascending: false, nullsFirst: false }).limit(300);
  if (q.get('provider')) qb = qb.eq('provider', q.get('provider') as string);
  if (q.get('unread') === 'true') qb = qb.gt('unread_count', 0);
  return { ready: true, data: must(await qb) };
}

async function conversationMessages(ctx: Ctx, id: string) {
  requirePerm(ctx, PERMISSIONS.INBOX_READ);
  const data = must(await ctx.db.from(T.messages).select('*').eq('company_id', ctx.companyId).eq('conversation_id', id).order('sent_at').limit(1000));
  return { data };
}

async function updateConversation(ctx: Ctx, id: string, body: Row) {
  requirePerm(ctx, PERMISSIONS.INBOX_REPLY);
  const patch: Row = {};
  for (const k of ['lead_id', 'assigned_to', 'internal_notes', 'unread_count']) if (body && k in body) patch[k] = body[k];
  if (!Object.keys(patch).length) fail(422, 'validation_error', 'Nothing to change.');
  const data = must(await ctx.db.from(T.conversations).update(patch).eq('id', id).eq('company_id', ctx.companyId).select('*')) as Row[];
  if (!data.length) fail(404, 'not_found', 'Conversation not found.');
  return data[0];
}

// ------------------------------------------------------------------ audit log
async function auditLog(ctx: Ctx) {
  requirePerm(ctx, PERMISSIONS.AUDIT_READ);
  if (!(await socialHubReady(ctx))) return { ready: false, data: [] };
  const rows = must(await ctx.db.from(T.audit).select('*').eq('company_id', ctx.companyId).order('created_at', { ascending: false }).limit(300)) as Row[];
  const ppl = await people(ctx).catch(() => []);
  const name = new Map(ppl.map((p) => [p.id, p.full_name || p.email || 'Someone']));
  return { ready: true, data: rows.map((r) => ({ ...r, actor_name: r.actor_id ? name.get(r.actor_id) ?? 'Someone' : 'System' })) };
}

export const socialHubRoutes: Route[] = [
  { method: 'GET', path: '/socialhub/overview', handler: (ctx, req) => overview(ctx, req.query) },
  { method: 'GET', path: '/campaigns', handler: (ctx, req) => listCampaigns(ctx, req.query) },
  { method: 'POST', path: '/campaigns/drafts', handler: (ctx, req) => createDraft(ctx, req.body as Row) },
  { method: 'PATCH', path: '/campaigns/drafts/:campaign_id', handler: (ctx, req) => updateDraft(ctx, req.params.campaign_id, req.body as Row) },
  { method: 'DELETE', path: '/campaigns/drafts/:campaign_id', handler: (ctx, req) => deleteDraft(ctx, req.params.campaign_id) },
  { method: 'GET', path: '/campaigns/:campaign_id', handler: (ctx, req) => campaignDetail(ctx, req.params.campaign_id) },
  { method: 'GET', path: '/lead-forms', handler: (ctx) => listLeadForms(ctx) },
  { method: 'GET', path: '/automations', handler: (ctx) => listRules(ctx) },
  { method: 'POST', path: '/automations', handler: (ctx, req) => createRule(ctx, req.body) },
  { method: 'GET', path: '/automations/logs', handler: (ctx, req) => ruleLogs(ctx, req.query) },
  { method: 'GET', path: '/automations/outbox', handler: (ctx, req) => ruleOutbox(ctx, req.query) },
  {
    method: 'POST', path: '/automations/outbox/:id/retry',
    handler: (ctx, req) => { requirePerm(ctx, PERMISSIONS.AUTOMATION_MANAGE); return server(ctx, 'POST', `/automations/outbox/${encodeURIComponent(req.params.id)}/retry`, {}); },
  },
  {
    method: 'POST', path: '/automations/outbox/:id/cancel',
    handler: (ctx, req) => { requirePerm(ctx, PERMISSIONS.AUTOMATION_MANAGE); return server(ctx, 'POST', `/automations/outbox/${encodeURIComponent(req.params.id)}/cancel`, {}); },
  },
  // any member: run this company's scheduled rules and send what they queued (the server limits it to every few minutes)
  { method: 'POST', path: '/automations/run', handler: (ctx) => server(ctx, 'POST', '/automations/run', {}) },
  { method: 'PATCH', path: '/automations/:rule_id', handler: (ctx, req) => updateRule(ctx, req.params.rule_id, req.body) },
  { method: 'DELETE', path: '/automations/:rule_id', handler: (ctx, req) => deleteRule(ctx, req.params.rule_id) },
  { method: 'GET', path: '/inbox/conversations', handler: (ctx, req) => listConversations(ctx, req.query) },
  { method: 'GET', path: '/inbox/conversations/:conversation_id/messages', handler: (ctx, req) => conversationMessages(ctx, req.params.conversation_id) },
  { method: 'PATCH', path: '/inbox/conversations/:conversation_id', handler: (ctx, req) => updateConversation(ctx, req.params.conversation_id, req.body) },
  { method: 'GET', path: '/audit-logs', handler: (ctx) => auditLog(ctx) },
];
