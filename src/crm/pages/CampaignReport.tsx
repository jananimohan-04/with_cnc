// Campaign report (Analytics & Reports → Campaigns). Read-only: spend comes from the platforms' own synced
// numbers, leads/conversions/revenue from the CRM. Once a day it presses the existing Sync for those allowed to.
import { useEffect, useRef, useState } from "react";
import { Download, FileSpreadsheet, FileText, Megaphone, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { autoSyncAds, canAutoSync, AUTO_SYNCS } from "../lib/autoSync";
import { downloadFile, formatRelative, toCsv } from "../lib/format";
import { downloadXlsx } from "../../lib/xlsxWrite";
import { downloadPdfTable } from "../lib/pdfTable";
import { StatCard, TableWrap, Td, Th } from "../components/ui/pagebits";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, Select, Skeleton } from "../components/ui/primitives";

interface Line {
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
  ctr: number | null;
  conversion_rate: number | null;
  cost_per_lead: number | null;
  cost_per_conversion: number | null;
  roi: number | null;
}
interface Report {
  ready: boolean;
  from: string;
  to: string;
  currency: string | null;
  mixed_currency: boolean;
  rows: Line[];
  totals: Line;
  unattributed_leads: number;
  daily: { day: string; leads: number; won: number; spend: number }[];
  last_synced: Record<string, string>;
}

const PLATFORMS = [
  { value: "", label: "All platforms" },
  { value: "facebook", label: "Meta (Facebook & Instagram)" },
  { value: "google_ads", label: "Google Ads" },
  { value: "linkedin", label: "LinkedIn" },
];
const PLATFORM_LABEL: Record<string, string> = {
  facebook: "Meta", instagram: "Instagram", google_ads: "Google Ads", youtube: "YouTube", linkedin: "LinkedIn",
};
const RANGES = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
];

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n: number) => ymd(new Date(Date.now() - n * 86_400_000));

export function CampaignReport() {
  const { currentCompany, role } = useAuth();
  const toast = useToast();
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(ymd(new Date()));
  const [platform, setPlatform] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState<"" | "xlsx" | "pdf">("");

  const report = useAsync<Report>(
    (signal) =>
      api.get<Report>(
        "/reports/campaigns",
        {
          from, to, platform,
          // local days → exact limits, so "today" means today here and not in UTC
          from_iso: new Date(`${from}T00:00:00`).toISOString(),
          to_iso: new Date(`${to}T23:59:59.999`).toISOString(),
        },
        { signal },
      ),
    [currentCompany?.id, from, to, platform],
  );

  // once a day: sync connected platforms whose numbers are over a day old (same calls as Campaign Manager's Sync)
  const autoTried = useRef<string | null>(null);
  const data = report.data;
  const refetch = report.refetch;
  useEffect(() => {
    if (!data?.ready || !currentCompany?.id || !canAutoSync(role) || autoTried.current === currentCompany.id) return;
    autoTried.current = currentCompany.id;
    let alive = true;
    setSyncing(true);
    autoSyncAds(currentCompany.id, role, data.last_synced)
      .then((r) => {
        if (!alive) return;
        if (r.synced.length) { toast.success(`Ad numbers updated from ${r.synced.join(", ")}.`); void refetch(); }
        for (const f of r.failed) toast.error(`${f.label} sync failed`, f.message);
      })
      .finally(() => { if (alive) setSyncing(false); });
    return () => { alive = false; };
  }, [data, currentCompany?.id, role, toast, refetch]);

  const money = (n: number | null) => {
    if (n === null || n === undefined) return "—";
    const cur = data?.currency;
    try {
      return cur ? new Intl.NumberFormat(undefined, { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(n) : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
    } catch {
      return `${cur ?? ""} ${n.toLocaleString()}`;
    }
  };
  const num = (n: number | null) => (n === null || n === undefined ? "—" : n.toLocaleString());
  const pctTxt = (n: number | null) => (n === null || n === undefined ? "—" : `${n}%`);

  const HEAD = ["Campaign", "Platform", "Status", "Spend", "Impressions", "Clicks", "CTR %", "Platform leads", "CRM leads", "Contacted",
    "Qualified", "Won", "Lost", "Conversion %", "Revenue", "Cost per lead", "Cost per conversion", "ROI %"];
  const line = (r: Line) => [r.name, PLATFORM_LABEL[r.platform] ?? r.platform, r.status ?? "", r.spend ?? "", r.impressions ?? "", r.clicks ?? "",
    r.ctr ?? "", r.platform_leads ?? "", r.leads, r.contacted, r.qualified, r.won, r.lost, r.conversion_rate ?? "", r.revenue,
    r.cost_per_lead ?? "", r.cost_per_conversion ?? "", r.roi ?? ""];

  function exportCsv() {
    if (!data) return;
    downloadFile(`campaign-report_${data.from}_${data.to}.csv`, toCsv(HEAD, [...data.rows.map(line), line(data.totals)]));
  }

  async function exportFile(kind: "xlsx" | "pdf") {
    if (!data) return;
    setExporting(kind);
    const name = `campaign-report_${data.from}_${data.to}`;
    const period = `${data.from} to ${data.to}${platform ? ` · ${PLATFORMS.find((p) => p.value === platform)?.label ?? platform}` : ""}`;
    const amount = (n: number | null) => (n === null || n === undefined ? "-" : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));
    try {
      if (kind === "xlsx") {
        downloadXlsx(name, [
          { name: "Campaigns", rows: [HEAD, ...data.rows.map(line), line({ ...data.totals, name: "Total", platform: "", status: null })],
            widths: [34, 12, 12, 12, 12, 10, 8, 13, 10, 10, 10, 7, 7, 13, 12, 13, 18, 8] },
          { name: "How it is counted", widths: [24, 110], rows: [
            ["Figure", "Meaning"],
            ["Period", `${period} (${currentCompany?.name ?? ""})${data.currency ? `, amounts in ${data.currency}` : ""}`],
            ["Spend, impressions, clicks", "As reported by the ad platform at its last sync"],
            ["Platform leads", "Leads the ad platform counted"],
            ["CRM leads ... Lost", "Leads in the CRM attributed to the campaign, and how far they got"],
            ["Revenue", "Won value typed on the campaign's won leads"],
            ["Cost per lead / conversion, ROI", "Spend divided by CRM leads / won leads; ROI = (revenue - spend) / spend"],
          ] },
        ]);
      } else {
        await downloadPdfTable({
          filename: name,
          title: "Campaign report",
          lines: [`${currentCompany?.name ?? ""} · ${period}${data.currency ? ` · amounts in ${data.currency}` : ""}`, `Made ${new Date().toLocaleString()}`],
          head: ["Campaign", "Platform", "Status", "Spend", "Impr.", "Clicks", "CTR %", "Leads", "Qualified", "Won", "Conv. %", "Revenue", "Cost/lead", "Cost/conv.", "ROI %"],
          body: data.rows.map((r) => [r.name, PLATFORM_LABEL[r.platform] ?? r.platform, r.status ?? "-", amount(r.spend), r.impressions ?? "-", r.clicks ?? "-",
            r.ctr ?? "-", r.leads, r.qualified, r.won, r.conversion_rate ?? "-", amount(r.revenue), amount(r.cost_per_lead), amount(r.cost_per_conversion), r.roi ?? "-"]),
          foot: ["Total", "", "", amount(data.totals.spend), data.totals.impressions ?? "-", data.totals.clicks ?? "-", data.totals.ctr ?? "-", data.totals.leads,
            data.totals.qualified, data.totals.won, data.totals.conversion_rate ?? "-", amount(data.totals.revenue), amount(data.totals.cost_per_lead),
            amount(data.totals.cost_per_conversion), data.totals.roi ?? "-"],
        });
      }
    } catch (e) {
      toast.fromError(e, "Could not make the file");
    } finally {
      setExporting("");
    }
  }

  const t = data?.totals;
  const maxDay = Math.max(1, ...(data?.daily ?? []).map((d) => d.leads));
  const fresh = data
    ? AUTO_SYNCS.filter((s) => data.last_synced[s.provider]).map((s) => `${s.label} ${formatRelative(data.last_synced[s.provider])}`)
    : [];

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-2 px-3 py-2">
          <div className="inline-flex rounded-xl border border-line bg-surface-2/70 p-1 shadow-xs" role="group" aria-label="Quick range">
            {RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                onClick={() => { setFrom(daysAgo(r.days - 1)); setTo(ymd(new Date())); }}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${from === daysAgo(r.days - 1) && to === ymd(new Date()) ? "bg-surface text-ink shadow-xs ring-1 ring-black/5" : "text-ink-3 hover:text-ink"}`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <label className="text-xs text-ink-3">From<Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="mt-0.5 w-36" /></label>
          <label className="text-xs text-ink-3">To<Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className="mt-0.5 w-36" /></label>
          <label className="text-xs text-ink-3">Platform
            <Select value={platform} onChange={(e) => setPlatform(e.target.value)} className="mt-0.5 w-56">
              {PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </Select>
          </label>
          <div className="ml-auto flex items-center gap-2">
            <span className="text-[11px] text-ink-3">
              {syncing ? "Updating ad numbers…" : fresh.length ? `Last synced: ${fresh.join(" · ")}` : "No ad platform synced yet"}
            </span>
            <Button size="sm" icon={<RefreshCw className={`size-3.5 ${report.loading || syncing ? "animate-spin" : ""}`} />} onClick={() => void report.refetch()}>Refresh</Button>
            <Button size="sm" icon={<FileSpreadsheet className="size-3.5" />} loading={exporting === "xlsx"} onClick={() => void exportFile("xlsx")} disabled={!data?.rows.length}>Excel</Button>
            <Button size="sm" icon={<FileText className="size-3.5" />} loading={exporting === "pdf"} onClick={() => void exportFile("pdf")} disabled={!data?.rows.length}>PDF</Button>
            <Button size="sm" icon={<Download className="size-3.5" />} onClick={exportCsv} disabled={!data?.rows.length}>CSV</Button>
          </div>
        </div>
      </Card>

      {report.error && !data ? (
        <ErrorState description={report.errorMessage ?? undefined} onRetry={() => void report.refetch()} />
      ) : !data ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : (
        <>
          {!data.ready ? (
            <Card className="px-3 py-2 text-xs text-amber-800 bg-amber-50">
              Ad spend needs the SocialHub SQL (20261216000000_crm_socialhub.sql). Until it is run, only lead counts by typed campaign name are shown.
            </Card>
          ) : null}
          {data.mixed_currency ? (
            <Card className="px-3 py-2 text-xs text-amber-800 bg-amber-50">The ad accounts use different currencies; spend totals add them as plain numbers. Filter by one platform for exact totals.</Card>
          ) : null}

          {t ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
              <StatCard color="blue" label="Spend" value={money(t.spend)} hint={t.spend === null ? "Not synced" : `${num(t.clicks)} clicks`} />
              <StatCard color="violet" label="CRM leads" value={num(t.leads)} hint={t.platform_leads !== null ? `Platform says ${num(t.platform_leads)}` : undefined} />
              <StatCard color="cyan" label="Contacted" value={num(t.contacted)} />
              <StatCard color="amber" label="Qualified" value={num(t.qualified)} />
              <StatCard color="emerald" label="Conversions" value={num(t.won)} hint={`${pctTxt(t.conversion_rate)} of leads`} />
              <StatCard color="orange" label="Cost per lead" value={money(t.cost_per_lead)} />
              <StatCard color="pink" label="Cost per conversion" value={money(t.cost_per_conversion)} />
              <StatCard color={t.roi !== null && t.roi < 0 ? "red" : "teal"} label="ROI" value={pctTxt(t.roi)} hint={`Revenue ${money(t.revenue)}`} />
            </div>
          ) : null}

          {data.daily.length > 1 ? (
            <Card>
              <CardHeader title="Campaign leads per day" subtitle="Bar height: leads from a campaign · darker part: won · hover for spend" />
              <div className="flex h-28 items-end gap-px px-3 py-2">
                {data.daily.map((d) => (
                  <div
                    key={d.day}
                    className="flex flex-1 flex-col justify-end"
                    title={`${d.day}: ${d.leads} leads, ${d.won} won, spend ${money(d.spend)}`}
                  >
                    <div className="rounded-t bg-violet-300" style={{ height: `${(d.leads / maxDay) * 96}px` }}>
                      <div className="w-full rounded-t bg-emerald-500" style={{ height: d.leads ? `${(d.won / d.leads) * 100}%` : 0 }} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex justify-between px-3 pb-2 text-[10px] text-ink-3"><span>{data.from}</span><span>{data.to}</span></div>
            </Card>
          ) : null}

          {data.rows.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Megaphone className="size-6" />}
                title="No campaign activity in this period"
                description="Campaigns show here once a platform is synced in Campaign Manager or leads carry a campaign name."
              />
            </Card>
          ) : (
            <TableWrap>
              <thead>
                <tr>
                  <Th>Campaign</Th><Th>Platform</Th><Th className="text-right">Spend</Th><Th className="text-right">Impr.</Th>
                  <Th className="text-right">Clicks</Th><Th className="text-right">CTR</Th><Th className="text-right">CRM leads</Th>
                  <Th className="text-right">Qualified</Th><Th className="text-right">Won</Th><Th className="text-right">Conv.</Th>
                  <Th className="text-right">Revenue</Th><Th className="text-right">Cost / lead</Th><Th className="text-right">Cost / conv.</Th><Th className="text-right">ROI</Th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.key} className="hover:bg-surface-2/60">
                    <Td className="max-w-[260px]">
                      <div className="truncate font-medium text-ink" title={r.name}>{r.name}</div>
                      <div className="text-[10px] text-ink-3">{r.synced ? r.status ?? "" : "Not synced: name typed on leads"}</div>
                    </Td>
                    <Td><Badge>{PLATFORM_LABEL[r.platform] ?? r.platform}</Badge></Td>
                    <Td className="text-right tabular-nums">{money(r.spend)}</Td>
                    <Td className="text-right tabular-nums">{num(r.impressions)}</Td>
                    <Td className="text-right tabular-nums">{num(r.clicks)}</Td>
                    <Td className="text-right tabular-nums">{pctTxt(r.ctr)}</Td>
                    <Td className="text-right tabular-nums" >
                      {r.leads}
                      {r.platform_leads !== null && r.platform_leads !== r.leads ? <span className="ml-1 text-[10px] text-ink-3" title="Leads the platform reported">({r.platform_leads})</span> : null}
                    </Td>
                    <Td className="text-right tabular-nums">{r.qualified}</Td>
                    <Td className="text-right tabular-nums font-semibold text-emerald-700">{r.won}</Td>
                    <Td className="text-right tabular-nums">{pctTxt(r.conversion_rate)}</Td>
                    <Td className="text-right tabular-nums">{money(r.revenue)}</Td>
                    <Td className="text-right tabular-nums">{money(r.cost_per_lead)}</Td>
                    <Td className="text-right tabular-nums">{money(r.cost_per_conversion)}</Td>
                    <Td className={`text-right tabular-nums ${r.roi !== null && r.roi < 0 ? "text-red-600" : r.roi !== null ? "text-emerald-700" : ""}`}>{pctTxt(r.roi)}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
          <p className="text-[11px] text-ink-3">
            Spend, impressions and clicks come only from the platforms' synced numbers (— means not synced). Leads, conversions (status Converted)
            and revenue (won value) come from the CRM, counted by the day each lead was added.
            {data.unattributed_leads ? ` ${data.unattributed_leads} lead(s) in this period have no campaign and are not shown.` : ""}
            {canAutoSync(role) ? " Connected platforms sync themselves once a day when this report is opened." : ""}
          </p>
        </>
      )}
    </div>
  );
}
