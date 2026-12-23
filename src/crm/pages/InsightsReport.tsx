// Analytics → Insights: how long deals take, where leads get stuck, whether a quick reply wins more, why leads are
// lost, and what the open pipeline is likely worth. Worked out from the company's own leads (backend/insights.ts).
import { useState } from "react";
import { Clock, Gauge, Hourglass, TrendingUp, XCircle } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { SOURCE_LABELS, STATUS_LABELS, type LeadSource, type LeadStatus } from "../lib/types";
import { PageHeader, StatCard, TableWrap, Td, Th } from "../components/ui/pagebits";
import { Card, CardHeader, EmptyState, ErrorState, Skeleton } from "../components/ui/primitives";

interface Insights {
  window_days: number;
  values_tracked: boolean;
  sales_cycle: { won: number; median_days: number | null; by_source: { source: string; won: number; median_days: number | null }[] };
  stage_time: { stage: string; finished: number; median_days: number | null; open_now: number; open_median_days: number | null }[];
  speed_to_lead: { key: string; label: string; leads: number; won: number; lost: number; win_rate: number | null }[];
  lost_reasons: { total: number; reasons: { reason: string; count: number }[] };
  forecast: {
    stages: { stage: string; open: number; with_value: number; value: number; win_chance: number | null; decided: number; weighted: number | null }[];
    open_leads: number; open_value: number; without_value: number; weighted_value: number | null; weighted_covers: number; min_decided: number;
  };
}

const WINDOWS = [
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 180, label: "6 months" },
  { days: 365, label: "1 year" },
] as const;

const stageName = (s: string) => STATUS_LABELS[s as LeadStatus] ?? s;
const sourceName = (s: string) => SOURCE_LABELS[s as LeadSource] ?? s;
const daysTxt = (n: number | null) => (n === null ? "—" : n < 1 ? `${Math.round(n * 24)} h` : `${n} d`);
const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 1000) / 10}%`);
const money = (n: number | null) => (n === null ? "—" : n.toLocaleString(undefined, { maximumFractionDigits: 0 }));

export function InsightsReport() {
  const { currentCompany } = useAuth();
  const [days, setDays] = useState(90);
  const res = useAsync<Insights>((signal) => api.get("/analytics/insights", { days }, { signal }), [days, currentCompany?.id]);
  const d = res.data;

  // the quickest bucket against the slowest one with decided leads, for the headline
  const decidedSpeed = (d?.speed_to_lead ?? []).filter((r) => r.key !== "none" && r.won + r.lost > 0);
  const fastest = decidedSpeed[0];
  const slowest = decidedSpeed[decidedSpeed.length - 1];
  const maxSpeedRate = Math.max(0, ...(d?.speed_to_lead ?? []).map((r) => r.win_rate ?? 0));
  const maxStay = Math.max(0, ...(d?.stage_time ?? []).map((r) => Math.max(r.median_days ?? 0, r.open_median_days ?? 0)));

  return (
    <div className="space-y-3">
      <PageHeader
        inline
        title="Insights"
        subtitle="From your own leads and their history: nothing here is estimated from outside data. Leads created in the chosen period."
        actions={
          <div className="inline-flex rounded-xl border border-line bg-surface-2/70 p-1 shadow-xs" role="group" aria-label="Period">
            {WINDOWS.map((w) => (
              <button key={w.days} type="button" onClick={() => setDays(w.days)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${days === w.days ? "bg-surface text-ink shadow-xs ring-1 ring-black/5" : "text-ink-3 hover:text-ink"}`}>
                {w.label}
              </button>
            ))}
          </div>
        }
      />

      {res.loading && !d ? (
        <Card className="p-4"><Skeleton className="h-48 w-full" /></Card>
      ) : res.errorMessage && !d ? (
        <ErrorState title="Couldn't load insights" description={res.errorMessage} onRetry={() => res.refetch()} />
      ) : d ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard color="emerald" icon={<Clock className="size-5" />} label="Days to win (median)" value={daysTxt(d.sales_cycle.median_days)}
              hint={`${d.sales_cycle.won} won lead${d.sales_cycle.won === 1 ? "" : "s"}`} />
            <StatCard color="violet" icon={<Gauge className="size-5" />} label="Quick reply wins"
              value={fastest ? pct(fastest.win_rate) : "—"}
              hint={fastest && slowest && fastest !== slowest ? `${fastest.label.toLowerCase()} · vs ${pct(slowest.win_rate)} ${slowest.label.toLowerCase()}` : "Needs won / lost leads"} />
            <StatCard color="amber" icon={<TrendingUp className="size-5" />} label="Open pipeline value" value={d.values_tracked ? money(d.forecast.open_value) : "—"}
              hint={d.values_tracked ? `${d.forecast.open_leads} open · ${d.forecast.without_value} without a value` : "Needs the SocialHub SQL"} />
            <StatCard color="teal" icon={<Hourglass className="size-5" />} label="Likely to close" value={money(d.forecast.weighted_value)}
              hint={d.forecast.weighted_value === null ? `Needs ${d.forecast.min_decided}+ decided leads per stage` : `Value × each stage's own win rate (${d.forecast.weighted_covers} leads)`} />
          </div>

          <div className="grid gap-3 xl:grid-cols-2">
            <Card>
              <CardHeader title="Does a quick first reply win more?" subtitle="Win rate (won ÷ won + lost) by how soon someone first called, messaged, wrote a note or moved the lead." />
              <div className="space-y-2 p-3">
                {d.speed_to_lead.map((r) => (
                  <div key={r.key}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium text-ink">{r.label}</span>
                      <span className="text-xs text-ink-3">
                        <b className="text-sm text-ink">{pct(r.win_rate)}</b> · {r.leads} leads · {r.won} won · {r.lost} lost
                      </span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2">
                      <div className={`h-full rounded-full ${r.key === "none" ? "bg-slate-400" : "bg-violet-500"}`}
                        style={{ width: `${maxSpeedRate > 0 && r.win_rate !== null ? Math.max(2, (r.win_rate / maxSpeedRate) * 100) : 0}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <CardHeader title="How long leads stay in each stage" subtitle="Median time of finished stays, and of the open leads sitting there now (longer = stuck)." />
              {d.stage_time.length === 0 ? (
                <EmptyState title="No stage changes yet" description="Move leads through the pipeline and this fills in." />
              ) : (
                <div className="space-y-2 p-3">
                  {d.stage_time.map((r) => (
                    <div key={r.stage} className="grid grid-cols-[8rem_1fr] items-center gap-2 text-sm">
                      <span className="truncate font-medium text-ink">{stageName(r.stage)}</span>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
                            <div className="h-full rounded-full bg-cyan-500" style={{ width: `${maxStay ? ((r.median_days ?? 0) / maxStay) * 100 : 0}%` }} />
                          </div>
                          <span className="w-28 shrink-0 text-right text-xs text-ink-3">{daysTxt(r.median_days)} · {r.finished} done</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
                            <div className="h-full rounded-full bg-amber-500" style={{ width: `${maxStay ? ((r.open_median_days ?? 0) / maxStay) * 100 : 0}%` }} />
                          </div>
                          <span className="w-28 shrink-0 text-right text-xs text-ink-3">{daysTxt(r.open_median_days)} · {r.open_now} open</span>
                        </div>
                      </div>
                    </div>
                  ))}
                  <p className="pt-1 text-[11px] text-ink-3"><span className="mr-1 inline-block size-2 rounded-full bg-cyan-500" />finished stays <span className="ml-3 mr-1 inline-block size-2 rounded-full bg-amber-500" />open leads, so far</p>
                </div>
              )}
            </Card>
          </div>

          <Card>
            <CardHeader title="Pipeline forecast" subtitle={`Open value per stage, weighted by the share of this company's decided leads from that stage that were won. A stage needs ${d.forecast.min_decided} decided leads before its rate is used.`} />
            {!d.values_tracked ? (
              <p className="p-3 text-sm text-ink-3">Values need the SocialHub database update (20261216000000_crm_socialhub.sql). Lead counts are shown below.</p>
            ) : null}
            {d.forecast.stages.length === 0 ? (
              <EmptyState title="No open leads" description="Leads that are not yet won or lost show here." />
            ) : (
              <TableWrap className="rounded-none border-0 shadow-none">
                <thead>
                  <tr>
                    <Th>Stage</Th><Th className="text-right">Open leads</Th><Th className="text-right">With a value</Th><Th className="text-right">Value</Th>
                    <Th className="text-right">Win rate from here</Th><Th className="text-right">Likely</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.forecast.stages.map((r) => (
                    <tr key={r.stage}>
                      <Td className="font-medium">{stageName(r.stage)}</Td>
                      <Td className="text-right">{r.open}</Td>
                      <Td className="text-right">{r.with_value}</Td>
                      <Td className="text-right">{money(r.value)}</Td>
                      <Td className="text-right">{r.win_chance === null ? <span className="text-ink-3" title={`${r.decided} decided`}>too few ({r.decided})</span> : `${pct(r.win_chance)} of ${r.decided}`}</Td>
                      <Td className="text-right font-semibold">{money(r.weighted)}</Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>

          <div className="grid gap-3 xl:grid-cols-2">
            <Card>
              <CardHeader title="Days to win, by source" subtitle="Median days from the lead coming in to Won." />
              {d.sales_cycle.by_source.length === 0 ? (
                <EmptyState title="No won leads in this period" description="Won leads show here with how long they took." />
              ) : (
                <TableWrap className="rounded-none border-0 shadow-none">
                  <thead><tr><Th>Source</Th><Th className="text-right">Won</Th><Th className="text-right">Days to win</Th></tr></thead>
                  <tbody>
                    {d.sales_cycle.by_source.map((r) => (
                      <tr key={r.source}><Td className="font-medium">{sourceName(r.source)}</Td><Td className="text-right">{r.won}</Td><Td className="text-right">{daysTxt(r.median_days)}</Td></tr>
                    ))}
                  </tbody>
                </TableWrap>
              )}
            </Card>

            <Card>
              <CardHeader title="Why leads were lost" subtitle={`${d.lost_reasons.total} lost lead${d.lost_reasons.total === 1 ? "" : "s"}. The reason is typed when a lead is marked Lost.`} />
              {d.lost_reasons.total === 0 ? (
                <EmptyState icon={<XCircle className="size-6" />} title="No lost leads in this period" description="" />
              ) : (
                <div className="space-y-2 p-3">
                  {d.lost_reasons.reasons.map((r) => (
                    <div key={r.reason}>
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className={`truncate ${r.reason === "No reason given" ? "italic text-ink-3" : "font-medium text-ink"}`}>{r.reason}</span>
                        <span className="text-xs text-ink-3"><b className="text-sm text-ink">{r.count}</b> · {Math.round((r.count / d.lost_reasons.total) * 100)}%</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2">
                        <div className="h-full rounded-full bg-red-500" style={{ width: `${(r.count / d.lost_reasons.total) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
