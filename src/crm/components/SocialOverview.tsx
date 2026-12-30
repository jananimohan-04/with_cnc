// Dashboard → leads overview: KPIs, platform breakdown, leads by date / platform, funnel.
// Nothing about advertising here (spend, cost per lead, campaigns): that is in Analytics → Campaigns.
// Every value comes from /socialhub/overview (real rows); each tile says whether it is synced, estimated or unavailable.
import { useState } from "react";
import { Link } from "react-router-dom";
import { BarChart3, IndianRupee, Percent, Target, UserMinus, UserPlus, Users, XCircle } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { STATUS_LABELS } from "../lib/types";
import { Card, CardHeader, EmptyState, ErrorState, Select, Skeleton } from "./ui/primitives";
import { Funnel, MetricTile, NotReadyNotice, PlatformBadge, StackedBars, platformMeta, type Metric } from "./socialhub";

interface Overview {
  ready: boolean;
  window_days: number;
  currency: string | null;
  kpis: Record<string, Metric>;
  by_platform: { platform: string; leads: number; qualified: number; converted: number }[];
  leads_by_date: Record<string, number | string>[];
  funnel: { stage: string; count: number }[];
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

/** Leads that came through Google are shown here without the word "Ads". */
const LABELS: Record<string, string> = { google_ads: "YouTube / Google" };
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
            Leads from every platform in one place.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Platform" className="h-9 w-44">
            <option value="">All platforms</option>
            <option value="facebook">Facebook</option>
            <option value="instagram">Instagram</option>
            <option value="linkedin">LinkedIn</option>
            <option value="google_ads">{LABELS.google_ads}</option>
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
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-flow-col xl:auto-cols-fr xl:grid-cols-none">
        {!d ? Array.from({ length: 9 }).map((_, i) => <Card key={i} className="p-4"><Skeleton className="h-3 w-20" /><Skeleton className="mt-3 h-7 w-16" /></Card>) : (
          <>
            <MetricTile to={leadsLink(days, platform)} color="blue" label="Total leads" metric={d.kpis.total_leads} hint={`Last ${d.window_days} days`} icon={<Users className="size-4" />} />
            <MetricTile to={leadsLink(days, platform, { today: true })} color="emerald" label="New today" metric={d.kpis.new_today} icon={<UserPlus className="size-4" />} />
            <MetricTile to={leadsLink(days, platform, { status: OPEN, assigned: "__none" })} color="amber" label="Unassigned" metric={d.kpis.unassigned} hint="Open leads with no salesperson" icon={<UserMinus className="size-4" />} />
            <MetricTile to={leadsLink(days, platform, { status: REACHED_CONTACTED })} color="cyan" label="Contacted" metric={d.kpis.contacted} hint="Reached Contacted or later" />
            <MetricTile to={leadsLink(days, platform, { status: REACHED_QUALIFIED })} color="violet" label="Qualified" metric={d.kpis.qualified} hint="Reached Qualified or later" />
            <MetricTile to={leadsLink(days, platform, { status: ["converted"] })} color="teal" label="Converted (won)" metric={d.kpis.converted} icon={<Target className="size-4" />} />
            <MetricTile to={leadsLink(days, platform, { status: ["converted"] })} title="Open the won leads" color="indigo" label="Conversion rate" metric={d.kpis.conversion_rate} format="percent" hint="Won ÷ all leads" icon={<Percent className="size-4" />} />
            <MetricTile to={leadsLink(days, platform, { status: ["converted"] })} title="Open the won leads" color="fuchsia" label="Revenue (won)" metric={d.kpis.revenue} format="money" currency={cur} icon={<IndianRupee className="size-4" />} />
            {d.kpis.lost ? <MetricTile to={leadsLink(days, platform, { status: ["lost"] })} color="red" label="Lost" metric={d.kpis.lost} hint={`Last ${d.window_days} days`} icon={<XCircle className="size-4" />} /> : null}
            {d.kpis.pipeline_value?.state !== "unavailable" ? <MetricTile to={leadsLink(days, platform, { status: OPEN })} color="lime" label="Open pipeline value" metric={d.kpis.pipeline_value} format="money" currency={cur} /> : null}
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
              <PlatformBadge platform={p.platform} label={LABELS[p.platform]} />
              <span className="text-[11px] font-semibold text-white/90">{p.converted} won</span>
            </div>
            <p className="mt-3 font-display text-3xl font-extrabold">{p.leads.toLocaleString("en-IN")} <span className="text-xs font-semibold text-white/85">leads</span></p>
            <p className="mt-2 text-[11px] text-white/80">Qualified <b className="text-white">{p.qualified}</b></p>
          </Link>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Leads by date" subtitle="Each bar is a day, coloured by platform" />
          <div className="p-5">
            {!d ? <Skeleton className="h-40 w-full" /> : d.leads_by_date.some((r) => Number(r.total)) ? (
              <StackedBars rows={d.leads_by_date} keys={PLATFORM_KEYS} labels={LABELS} />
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
                  <span className="w-40 shrink-0"><PlatformBadge platform={p.platform} label={LABELS[p.platform]} /></span>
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
        <Card className="lg:col-span-2">
          <CardHeader title="Lead conversion funnel" subtitle="How many leads reached each stage" />
          <div className="p-5">{d ? <Funnel steps={d.funnel} labels={{ ...STATUS_LABELS, quotation: "Quotation / Invoice" }} /> : <Skeleton className="h-40 w-full" />}</div>
        </Card>
      </div>
    </div>
  );
}
