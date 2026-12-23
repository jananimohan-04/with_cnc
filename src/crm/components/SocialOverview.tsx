// Dashboard → SocialHub overview: KPIs, platform breakdown, leads by date / platform, spend, campaigns, funnel.
// Every value comes from /socialhub/overview (real rows); each tile says whether it is synced, estimated or unavailable.
import { useState } from "react";
import { Link } from "react-router-dom";
import { BarChart3, IndianRupee, Megaphone, Percent, Target, UserMinus, UserPlus, Users, XCircle } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { STATUS_LABELS } from "../lib/types";
import { Card, CardHeader, EmptyState, ErrorState, Select, Skeleton } from "./ui/primitives";
import { Funnel, MetricTile, NotReadyNotice, PlatformBadge, SpendLine, StackedBars, money, platformMeta, type Metric } from "./socialhub";

interface Overview {
  ready: boolean;
  window_days: number;
  currency: string | null;
  mixed_currency: boolean;
  kpis: Record<string, Metric>;
  by_platform: { platform: string; leads: number; qualified: number; converted: number; spend: Metric; cost_per_lead: Metric }[];
  leads_by_date: Record<string, number | string>[];
  spend_by_date: { date: string; spend: number }[] | null;
  campaign_performance: { key: string; name: string; platform: string; leads: number; qualified: number; converted: number; spend: Metric; cost_per_lead: Metric }[];
  funnel: { stage: string; count: number }[];
  synced_campaigns: number;
  last_metrics_day: string | null;
}

/* Where each tile opens: the Leads list with the same filters the number was counted with (period, platform, stage). */
const OPEN = ["new", "assigned", "contacted", "interested", "follow_up", "qualified", "demo", "quotation", "proforma", "proposal", "negotiation", "paid"];
const REACHED_CONTACTED = ["contacted", "interested", "follow_up", "qualified", "demo", "quotation", "proforma", "proposal", "negotiation", "paid", "converted"];
const REACHED_QUALIFIED = ["qualified", "demo", "quotation", "proforma", "proposal", "negotiation", "paid", "converted"];
function leadsLink(days: number, platform: string, extra: { status?: string[]; assigned?: string; today?: boolean } = {}) {
  const q = new URLSearchParams();
  if (extra.today) q.set("created", "today");
  else if (days === 7) q.set("created", "last7");
  else if (days === 30) q.set("created", "last30");
  else {
    const d = new Date(Date.now() - days * 86400000);
    q.set("created", "custom");
    q.set("from", `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  }
  if (platform) for (const s of platform === "google_ads" ? ["google_ads", "youtube"] : [platform]) q.append("source", s);
  for (const s of extra.status ?? []) q.append("status", s);
  if (extra.assigned) q.append("assigned_to", extra.assigned);
  return `/crm/leads?${q.toString()}`;
}

const PLATFORM_KEYS = ["facebook", "instagram", "linkedin", "google_ads", "other"];

export function SocialOverview({ companyId }: { companyId: string | undefined }) {
  const [days, setDays] = useState(30);
  const [platform, setPlatform] = useState("");
  const q = useAsync<Overview>(
    (signal) => api.get<Overview>("/socialhub/overview", { days, ...(platform ? { platform } : {}) }, { signal }),
    [companyId, days, platform],
  );
  const d = q.data;
  const cur = d?.currency ?? "INR";

  if (q.error && !d) return <ErrorState title="Couldn't load the marketing overview" description={q.errorMessage} onRetry={() => void q.refetch()} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-ink">Marketing to sales</h2>
          <p className="text-xs text-ink-3">
            Leads from every platform in one place. Spend and cost per lead appear only when a platform has synced them
            {d?.last_metrics_day ? ` (last synced day ${d.last_metrics_day})` : ""}.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Platform" className="h-9 w-44">
            <option value="">All platforms</option>
            <option value="facebook">Facebook</option>
            <option value="instagram">Instagram</option>
            <option value="linkedin">LinkedIn</option>
            <option value="google_ads">YouTube / Google Ads</option>
          </Select>
          <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period" className="h-9 w-36">
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="365">Last 12 months</option>
          </Select>
        </div>
      </div>

      {d && !d.ready ? <NotReadyNotice /> : null}
      {d?.mixed_currency ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          Ad accounts report in more than one currency, so spend is added as reported without conversion.
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-flow-col xl:auto-cols-fr xl:grid-cols-none">
        {!d ? Array.from({ length: 10 }).map((_, i) => <Card key={i} className="p-4"><Skeleton className="h-3 w-20" /><Skeleton className="mt-3 h-7 w-16" /></Card>) : (
          <>
            <MetricTile to={leadsLink(days, platform)} color="blue" label="Total leads" metric={d.kpis.total_leads} hint={`Last ${d.window_days} days`} icon={<Users className="size-4" />} />
            <MetricTile to={leadsLink(days, platform, { today: true })} color="emerald" label="New today" metric={d.kpis.new_today} icon={<UserPlus className="size-4" />} />
            <MetricTile to={leadsLink(days, platform, { status: OPEN, assigned: "__none" })} color="amber" label="Unassigned" metric={d.kpis.unassigned} hint="Open leads with no salesperson" icon={<UserMinus className="size-4" />} />
            <MetricTile to={leadsLink(days, platform, { status: REACHED_CONTACTED })} color="cyan" label="Contacted" metric={d.kpis.contacted} hint="Reached Contacted or later" />
            <MetricTile to={leadsLink(days, platform, { status: REACHED_QUALIFIED })} color="violet" label="Qualified" metric={d.kpis.qualified} hint="Reached Qualified or later" />
            <MetricTile to={leadsLink(days, platform, { status: ["converted"] })} color="teal" label="Converted (won)" metric={d.kpis.converted} icon={<Target className="size-4" />} />
            <MetricTile to="/crm/analytics?tab=campaigns" title="Open spend per campaign" color="pink" label="Ad spend" metric={d.kpis.ad_spend} format="money" currency={cur} icon={<Megaphone className="size-4" />} />
            <MetricTile to="/crm/analytics?tab=campaigns" title="Open cost per lead per campaign" color="orange" label="Cost per lead" metric={d.kpis.cost_per_lead} format="money" currency={cur} hint="Spend ÷ leads from ad platforms" />
            <MetricTile to={leadsLink(days, platform, { status: ["converted"] })} title="Open the won leads" color="indigo" label="Conversion rate" metric={d.kpis.conversion_rate} format="percent" hint="Won ÷ all leads" icon={<Percent className="size-4" />} />
            <MetricTile to={leadsLink(days, platform, { status: ["converted"] })} title="Open the won leads" color="fuchsia" label="Revenue (won)" metric={d.kpis.revenue} format="money" currency={cur} icon={<IndianRupee className="size-4" />} />
            {d.kpis.lost ? <MetricTile to={leadsLink(days, platform, { status: ["lost"] })} color="red" label="Lost" metric={d.kpis.lost} hint={`Last ${d.window_days} days`} icon={<XCircle className="size-4" />} /> : null}
            {d.kpis.pipeline_value?.state !== "unavailable" ? <MetricTile to={leadsLink(days, platform, { status: OPEN })} color="lime" label="Open pipeline value" metric={d.kpis.pipeline_value} format="money" currency={cur} /> : null}
            {d.kpis.roi?.state !== "unavailable" ? <MetricTile to="/crm/analytics?tab=campaigns" color="indigo" label="ROI" metric={d.kpis.roi} format="percent" /> : null}
          </>
        )}
      </div>

      {/* platform breakdown */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {(d?.by_platform ?? []).map((p) => (
          <Link
            key={p.platform}
            to={leadsLink(days, p.platform)}
            title={`Open the ${platformMeta(p.platform).label} leads`}
            className="block rounded-2xl p-4 text-white shadow-md transition hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            style={{ background: `linear-gradient(135deg, ${platformMeta(p.platform).color}, ${platformMeta(p.platform).color}b3)` }}
          >
            <div className="flex items-center justify-between">
              <PlatformBadge platform={p.platform} />
              <span className="text-[11px] font-semibold text-white/90">{p.converted} won</span>
            </div>
            <p className="mt-3 font-display text-3xl font-extrabold">{p.leads.toLocaleString("en-IN")} <span className="text-xs font-semibold text-white/85">leads</span></p>
            <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
              <div><p className="text-white/80">Qualified</p><p className="font-bold">{p.qualified}</p></div>
              <div><p className="text-white/80">Spend</p><p className={`font-bold ${p.spend.state === "unavailable" ? "text-white/60" : ""}`}>{p.spend.value === null ? "Not synced" : money(p.spend.value, cur)}</p></div>
              <div><p className="text-white/80">Per lead</p><p className={`font-bold ${p.cost_per_lead.state === "unavailable" ? "text-white/60" : ""}`}>{p.cost_per_lead.value === null ? "—" : money(p.cost_per_lead.value, cur)}</p></div>
            </div>
          </Link>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Leads by date" subtitle="Each bar is a day, coloured by platform" />
          <div className="p-5">
            {!d ? <Skeleton className="h-40 w-full" /> : d.leads_by_date.some((r) => Number(r.total)) ? (
              <StackedBars rows={d.leads_by_date} keys={PLATFORM_KEYS} />
            ) : <EmptyState icon={<BarChart3 className="size-6" />} title="No leads in this period" className="py-8" />}
          </div>
        </Card>
        <Card>
          <CardHeader title="Leads by platform" subtitle={`Share of ${d?.kpis.total_leads.value ?? 0} leads`} />
          <div className="space-y-2.5 p-5">
            {(d?.by_platform ?? []).map((p) => {
              const total = Math.max(1, d?.kpis.total_leads.value ?? 1);
              return (
                <div key={p.platform} className="flex items-center gap-3">
                  <span className="w-40 shrink-0"><PlatformBadge platform={p.platform} /></span>
                  <div className="h-3 flex-1 rounded-full bg-slate-100">
                    <div className="h-full rounded-full" style={{ width: `${(p.leads / total) * 100}%`, background: platformMeta(p.platform).color }} />
                  </div>
                  <span className="w-16 text-right text-xs font-bold text-ink">{p.leads}</span>
                </div>
              );
            })}
            {d ? (
              <p className="pt-1 text-[11px] text-ink-3">
                Other sources (website, manual, imports…): {Math.max(0, (d.kpis.total_leads.value ?? 0) - d.by_platform.reduce((s, p) => s + p.leads, 0))}
              </p>
            ) : null}
          </div>
        </Card>
        <Card>
          <CardHeader title="Advertising spend" subtitle="As reported by the connected ad accounts" />
          <div className="p-5">
            {!d ? <Skeleton className="h-36 w-full" /> : d.spend_by_date ? <SpendLine rows={d.spend_by_date} currency={cur} /> : (
              <EmptyState icon={<Megaphone className="size-6" />} title="No spend synced yet"
                description="Spend appears here after an ad account is connected and synced. It is never typed in or estimated."
                action={<Link to="/crm/integrations" className="text-sm font-semibold text-brand-600 hover:underline">Open Integrations</Link>} className="py-8" />
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Lead conversion funnel" subtitle="How many leads reached each stage" />
          <div className="p-5">{d ? <Funnel steps={d.funnel} labels={{ ...STATUS_LABELS, quotation: "Quotation / Invoice" }} /> : <Skeleton className="h-40 w-full" />}</div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Campaign performance" subtitle="CRM leads per campaign; spend only where the campaign is synced from its platform" />
        {!d ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : d.campaign_performance.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-ink-3">
                <tr><th className="px-5 py-2.5">Campaign</th><th className="px-3">Platform</th><th className="px-3 text-right">Leads</th><th className="px-3 text-right">Qualified</th><th className="px-3 text-right">Won</th><th className="px-3 text-right">Spend</th><th className="px-5 text-right">Cost / lead</th></tr>
              </thead>
              <tbody>
                {d.campaign_performance.map((c) => (
                  <tr key={c.key} className="border-t border-line/70">
                    <td className="px-5 py-2.5 font-semibold text-ink">{c.name}</td>
                    <td className="px-3"><PlatformBadge platform={c.platform} /></td>
                    <td className="px-3 text-right font-bold">{c.leads}</td>
                    <td className="px-3 text-right">{c.qualified}</td>
                    <td className="px-3 text-right">{c.converted}</td>
                    <td className="px-3 text-right">{c.spend.value === null ? <span className="text-slate-400">Not synced</span> : money(c.spend.value, cur)}</td>
                    <td className="px-5 text-right">{c.cost_per_lead.value === null ? <span className="text-slate-400">—</span> : money(c.cost_per_lead.value, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState title="No campaign on any lead yet" description="Platform leads carry their campaign automatically; for other leads type it on the lead." className="py-8" />}
      </Card>
    </div>
  );
}
