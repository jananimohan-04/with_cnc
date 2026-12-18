// Employee performance (Analytics & Reports → Team performance): what each person did in a period, with Excel and
// PDF export. Counts come from the CRM's own records (activities, follow-ups, leads). Salespeople see only themselves.
import { useMemo, useState } from "react";
import { FileSpreadsheet, FileText, RefreshCw, Users } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { downloadXlsx } from "../../lib/xlsxWrite";
import { downloadPdfTable } from "../lib/pdfTable";
import { StatCard, TableWrap, Td, Th } from "../components/ui/pagebits";
import { Button, Card, EmptyState, ErrorState, Input, Select, Skeleton } from "../components/ui/primitives";
import { ROLE_LABELS, type Role } from "../lib/types";

interface Line {
  user_id: string;
  name: string;
  role: string;
  new_leads: number;
  calls: number;
  whatsapp: number;
  emails: number;
  contacts: number;
  notes: number;
  stage_changes: number;
  follow_ups_due: number;
  follow_ups_done: number;
  follow_ups_on_time: number;
  follow_up_rate: number | null;
  on_time_rate: number | null;
  won: number;
  lost: number;
  conversion_rate: number | null;
  revenue: number;
  first_contact_median_hours: number | null;
  first_contacted: number;
  open_leads: number;
  waiting_first_contact: number;
  overdue_follow_ups: number;
}
interface Report {
  from_iso: string;
  to_iso: string;
  everyone: boolean;
  revenue_tracked: boolean;
  rows: Line[];
  totals: Line | null;
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const PRESETS: { key: string; label: string; range: () => [string, string] }[] = [
  { key: "month", label: "This month", range: () => { const n = new Date(); return [ymd(new Date(n.getFullYear(), n.getMonth(), 1)), ymd(n)]; } },
  { key: "last_month", label: "Last month", range: () => { const n = new Date(); return [ymd(new Date(n.getFullYear(), n.getMonth() - 1, 1)), ymd(new Date(n.getFullYear(), n.getMonth(), 0))]; } },
  { key: "7", label: "7 days", range: () => [ymd(new Date(Date.now() - 6 * 86_400_000)), ymd(new Date())] },
  { key: "30", label: "30 days", range: () => [ymd(new Date(Date.now() - 29 * 86_400_000)), ymd(new Date())] },
  { key: "90", label: "90 days", range: () => [ymd(new Date(Date.now() - 89 * 86_400_000)), ymd(new Date())] },
];

type SortKey = "name" | "new_leads" | "contacts" | "follow_up_rate" | "won" | "revenue" | "conversion_rate" | "first_contact_median_hours" | "overdue_follow_ups";

const hours = (h: number | null) => (h === null ? "—" : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`);
const pctTxt = (n: number | null) => (n === null ? "—" : `${n}%`);

export function TeamReport() {
  const { currentCompany, user } = useAuth();
  const toast = useToast();
  const [[from, to], setRange] = useState<[string, string]>(PRESETS[0].range());
  const [person, setPerson] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "won", desc: true });
  const [exporting, setExporting] = useState<"" | "xlsx" | "pdf">("");

  const report = useAsync<Report>(
    (signal) =>
      api.get<Report>(
        "/reports/team",
        {
          from_iso: new Date(`${from}T00:00:00`).toISOString(),
          to_iso: new Date(`${to}T23:59:59.999`).toISOString(),
          ...(person ? { user_id: person } : undefined),
        },
        { signal },
      ),
    [currentCompany?.id, from, to, person],
  );
  // the person list comes from the unfiltered report the first time (so filtering by one keeps the others listed)
  const [peopleList, setPeopleList] = useState<{ id: string; name: string }[]>([]);
  if (report.data && !person && report.data.everyone && peopleList.length !== report.data.rows.length) {
    setPeopleList(report.data.rows.map((r) => ({ id: r.user_id, name: r.name })));
  }

  const data = report.data;
  const rows = useMemo(() => {
    const list = [...(data?.rows ?? [])];
    const { key, desc } = sort;
    list.sort((a, b) => {
      const x = a[key];
      const y = b[key];
      if (typeof x === "string" || typeof y === "string") return String(x).localeCompare(String(y)) * (desc ? -1 : 1);
      // empty values last either way
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return ((x as number) - (y as number)) * (desc ? -1 : 1);
    });
    return list;
  }, [data, sort]);
  const t = data?.totals;
  const preset = PRESETS.find((p) => { const [a, b] = p.range(); return a === from && b === to; })?.key ?? "";
  const period = `${from} to ${to}`;

  const th = (key: SortKey, label: string, right = true) => (
    <Th
      sortable
      active={sort.key === key}
      desc={sort.desc}
      onSort={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "name" && key !== "first_contact_median_hours" && key !== "overdue_follow_ups" }))}
      className={right ? "text-right" : ""}
    >
      {label}
    </Th>
  );

  const HEAD = ["Name", "Role", "New leads", "Calls", "WhatsApp", "E-mails", "Notes", "Stage changes", "Follow-ups due", "Done", "Done %", "On time %",
    "Overdue now", "Won", "Lost", "Win rate %", "Revenue", "First contact (median h)", "Open leads", "Waiting first contact"];
  const lineCells = (r: Line) => [r.name, ROLE_LABELS[r.role as Role] ?? r.role, r.new_leads, r.calls, r.whatsapp, r.emails, r.notes, r.stage_changes,
    r.follow_ups_due, r.follow_ups_done, r.follow_up_rate ?? "", r.on_time_rate ?? "", r.overdue_follow_ups, r.won, r.lost, r.conversion_rate ?? "",
    r.revenue, r.first_contact_median_hours ?? "", r.open_leads, r.waiting_first_contact];

  async function exportFile(kind: "xlsx" | "pdf") {
    if (!data || !t) return;
    setExporting(kind);
    try {
      const name = `team-performance_${from}_${to}`;
      if (kind === "xlsx") {
        downloadXlsx(name, [
          {
            name: "Team performance",
            rows: [HEAD, ...rows.map(lineCells), lineCells({ ...t, role: "" })],
            widths: [24, 14, 10, 8, 10, 9, 8, 13, 14, 8, 9, 10, 12, 7, 7, 11, 12, 22, 11, 20],
          },
          {
            name: "How it is counted",
            rows: [
              ["Figure", "Meaning"],
              ["Period", `${period} (${currentCompany?.name ?? ""})`],
              ["New leads", "Leads created in the period that are now assigned to the person"],
              ["Calls / WhatsApp / E-mails", "Logged with the Call / WhatsApp / E-mail buttons on a lead, by the person, in the period"],
              ["Notes / Stage changes", "Notes written and stage moves made by the person in the period"],
              ["Follow-ups due / Done / On time", "Follow-ups assigned to the person and due in the period; on time = done within a day of the due time"],
              ["Overdue now", "Follow-ups still pending past their due time, today"],
              ["Won / Lost / Win rate", "Leads the person owns moved to Converted / Lost in the period (still there today); win rate = won / (won + lost)"],
              ["Revenue", "Won value typed on those won leads"],
              ["First contact (median h)", "For new leads in the period: hours from arrival to the first call, message, note or stage move"],
              ["Open leads / Waiting first contact", "Today: the person's leads not won or lost; of those, still New / Assigned"],
            ],
            widths: [32, 110],
          },
        ]);
      } else {
        await downloadPdfTable({
          filename: name,
          title: "Team performance",
          lines: [`${currentCompany?.name ?? ""} · ${period}`, `Made ${new Date().toLocaleString()}${user?.email ? ` by ${user.email}` : ""}`],
          head: ["Name", "New", "Calls", "WA", "Mail", "Notes", "FU due", "Done %", "On time %", "Overdue", "Won", "Lost", "Win %", "Revenue", "1st contact", "Open"],
          body: rows.map((r) => [r.name, r.new_leads, r.calls, r.whatsapp, r.emails, r.notes, r.follow_ups_due, pctTxt(r.follow_up_rate), pctTxt(r.on_time_rate),
            r.overdue_follow_ups, r.won, r.lost, pctTxt(r.conversion_rate), r.revenue.toLocaleString(), hours(r.first_contact_median_hours), r.open_leads]),
          foot: ["Team total", t.new_leads, t.calls, t.whatsapp, t.emails, t.notes, t.follow_ups_due, pctTxt(t.follow_up_rate), pctTxt(t.on_time_rate),
            t.overdue_follow_ups, t.won, t.lost, pctTxt(t.conversion_rate), t.revenue.toLocaleString(), hours(t.first_contact_median_hours), t.open_leads],
        });
      }
    } catch (e) {
      toast.fromError(e, "Could not make the file");
    } finally {
      setExporting("");
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-2 px-3 py-2">
          <div className="inline-flex rounded-xl border border-line bg-surface-2/70 p-1 shadow-xs" role="group" aria-label="Period">
            {PRESETS.map((p) => (
              <button key={p.key} type="button" onClick={() => setRange(p.range())}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${preset === p.key ? "bg-surface text-ink shadow-xs ring-1 ring-black/5" : "text-ink-3 hover:text-ink"}`}>
                {p.label}
              </button>
            ))}
          </div>
          <label className="text-xs text-ink-3">From<Input type="date" value={from} max={to} onChange={(e) => e.target.value && setRange([e.target.value, to])} className="mt-0.5 w-36" /></label>
          <label className="text-xs text-ink-3">To<Input type="date" value={to} min={from} onChange={(e) => e.target.value && setRange([from, e.target.value])} className="mt-0.5 w-36" /></label>
          {data?.everyone ? (
            <label className="text-xs text-ink-3">Person
              <Select value={person} onChange={(e) => setPerson(e.target.value)} className="mt-0.5 w-48">
                <option value="">Everyone</option>
                {peopleList.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </label>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" icon={<RefreshCw className={`size-3.5 ${report.loading ? "animate-spin" : ""}`} />} onClick={() => void report.refetch()}>Refresh</Button>
            <Button size="sm" icon={<FileSpreadsheet className="size-3.5" />} loading={exporting === "xlsx"} disabled={!rows.length} onClick={() => void exportFile("xlsx")}>Excel</Button>
            <Button size="sm" icon={<FileText className="size-3.5" />} loading={exporting === "pdf"} disabled={!rows.length} onClick={() => void exportFile("pdf")}>PDF</Button>
          </div>
        </div>
      </Card>

      {report.error && !data ? (
        <ErrorState description={report.errorMessage ?? undefined} onRetry={() => void report.refetch()} />
      ) : !data ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : !rows.length ? (
        <Card><EmptyState icon={<Users className="size-6" />} title="No one to report on" description="People with a CRM role (not viewers) appear here." /></Card>
      ) : (
        <>
          {t ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
              <StatCard color="blue" label="New leads" value={t.new_leads.toLocaleString()} />
              <StatCard color="violet" label="Contacts made" value={t.contacts.toLocaleString()} hint={`${t.calls} calls · ${t.whatsapp} WhatsApp · ${t.emails} e-mails`} />
              <StatCard color="cyan" label="Follow-ups done" value={pctTxt(t.follow_up_rate)} hint={`${t.follow_ups_done} of ${t.follow_ups_due} due`} />
              <StatCard color="teal" label="Done on time" value={pctTxt(t.on_time_rate)} />
              <StatCard color={t.overdue_follow_ups ? "red" : "lime"} label="Overdue now" value={t.overdue_follow_ups.toLocaleString()} />
              <StatCard color="emerald" label="Won" value={t.won.toLocaleString()} hint={`Win rate ${pctTxt(t.conversion_rate)}`} />
              <StatCard color="amber" label="Revenue" value={t.revenue.toLocaleString()} hint={data.revenue_tracked ? "Won value on leads" : "Needs the SocialHub SQL"} />
              <StatCard color="pink" label="First contact" value={hours(t.first_contact_median_hours)} hint={`Median, ${t.first_contacted} of ${t.new_leads} new leads`} />
            </div>
          ) : null}

          <TableWrap>
            <thead>
              <tr>
                {th("name", "Name", false)}
                {th("new_leads", "New leads")}
                {th("contacts", "Calls / WA / Mail")}
                <Th className="text-right">Notes</Th>
                {th("follow_up_rate", "Follow-ups done")}
                <Th className="text-right">On time</Th>
                {th("overdue_follow_ups", "Overdue now")}
                {th("won", "Won / Lost")}
                {th("conversion_rate", "Win rate")}
                {th("revenue", "Revenue")}
                {th("first_contact_median_hours", "First contact")}
                <Th className="text-right">Open / waiting</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.user_id} className="hover:bg-surface-2/60">
                  <Td>
                    <div className="font-medium text-ink">{r.name}</div>
                    <div className="text-[10px] text-ink-3">{ROLE_LABELS[r.role as Role] ?? r.role}</div>
                  </Td>
                  <Td className="text-right tabular-nums">{r.new_leads}</Td>
                  <Td className="text-right tabular-nums" >
                    <span className="font-semibold">{r.contacts}</span>
                    <span className="ml-1 text-[10px] text-ink-3">{r.calls}/{r.whatsapp}/{r.emails}</span>
                  </Td>
                  <Td className="text-right tabular-nums">{r.notes}</Td>
                  <Td className="text-right tabular-nums">
                    {pctTxt(r.follow_up_rate)}<span className="ml-1 text-[10px] text-ink-3">{r.follow_ups_done}/{r.follow_ups_due}</span>
                  </Td>
                  <Td className="text-right tabular-nums">{pctTxt(r.on_time_rate)}</Td>
                  <Td className={`text-right tabular-nums ${r.overdue_follow_ups ? "font-semibold text-red-600" : ""}`}>{r.overdue_follow_ups}</Td>
                  <Td className="text-right tabular-nums"><span className="font-semibold text-emerald-700">{r.won}</span> / {r.lost}</Td>
                  <Td className="text-right tabular-nums">{pctTxt(r.conversion_rate)}</Td>
                  <Td className="text-right tabular-nums">{r.revenue.toLocaleString()}</Td>
                  <Td className="text-right tabular-nums">{hours(r.first_contact_median_hours)}</Td>
                  <Td className="text-right tabular-nums">{r.open_leads} / {r.waiting_first_contact}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <p className="text-[11px] text-ink-3">
            Counted from the CRM's own records for {period}. Calls, WhatsApp and e-mails are the ones logged with the buttons on a lead.
            Won / lost: leads the person owns that moved to Converted / Lost in the period. On time: done within a day of the due time.
            First contact: median hours from a new lead's arrival to its first call, message, note or stage move. Overdue now, open and waiting are as of today.
            {!data.everyone ? " You see your own figures." : ""}
          </p>
        </>
      )}
    </div>
  );
}
