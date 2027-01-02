// Sales Pipeline (Leads CRM): the stage counts above the board, and the List and Calendar views next to the
// Kanban board, laid out like the BI Sales Pipeline (Kanban Board / List View / Calendar).

import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Download, Mail, MapPin, MessageCircle, Phone, RotateCcw, Video, type LucideIcon } from "lucide-react";
import { SOURCE_LABELS, type Lead } from "../lib/types";
import { displayName, formatDateTime } from "../lib/format";
import { demoHref, demoLabel, type DemoWhere } from "../lib/demoWhere";

export interface StageInfo {
  key: string;
  title: string;
  icon: LucideIcon;
  /** gradient of the stage's tile, e.g. "from-blue-400 to-blue-600" */
  tile: string;
  /** card colours of the stage on the board */
  card: string;
}

export type PipelineView = "board" | "list" | "calendar";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

// ------------------------------------------------------------------------------------------- view switch
/** `compact`: the smaller size used in the top bar. */
export function ViewTabs({ view, onChange, compact = false }: { view: PipelineView; onChange: (v: PipelineView) => void; compact?: boolean }) {
  const tabs: [PipelineView, string][] = [["board", "Kanban Board"], ["list", "List View"], ["calendar", "Calendar"]];
  return (
    <div className={`no-glass flex shrink-0 rounded-lg border border-indigo-300 !bg-indigo-100 p-0.5 shadow-sm ${compact ? "" : "sm:p-1"}`} role="tablist" aria-label="Pipeline view">
      {tabs.map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => onChange(key)}
          className={`whitespace-nowrap rounded-md font-bold transition-all ${compact ? "px-2.5 py-1 text-xs" : "px-2.5 py-1 text-xs sm:px-4 sm:py-1.5 sm:text-sm"} ${
            view === key ? "bg-brand-600 text-white shadow-md shadow-brand-500/30 ring-2 ring-brand-500/40" : "text-indigo-800 hover:bg-indigo-200 hover:text-indigo-950"
          }`}>
          {label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------- counts
/** Short names so every count fits on the title line (the full name is in the tooltip). */
const SHORT: Record<string, string> = { demo: "Demo", docs: "Quote / Inv", paid: "Paid" };

/** One small count per stage (in the title line): how many leads, value on hover. A click shows that stage in the List view. */
export function StageCounts({ stages, counts, values, active, onPick }: {
  stages: StageInfo[];
  counts: Record<string, number>;
  values: Record<string, number>;
  active: string;
  onPick: (key: string) => void;
}) {
  const total = stages.reduce((n, s) => n + (counts[s.key] ?? 0), 0);
  // all counts in one line without scrolling: the first look (0 = full size ... 3 = name above the number) that fits
  const row = useRef<HTMLDivElement>(null);
  const numbers = stages.map((s) => counts[s.key] ?? 0).join(",");
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const fit = () => {
      for (let size = 0; size <= 3; size++) {
        el.dataset.size = String(size);
        if (el.scrollWidth <= el.clientWidth) return;
      }
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    void document.fonts?.ready.then(fit);
    return () => watch.disconnect();
  }, [numbers]);
  const pill = "stage-count no-glass flex shrink-0 items-center gap-1.5 rounded-lg border !bg-white py-1 pl-1 pr-2.5 text-left shadow-sm transition hover:shadow-md";
  return (
    <div ref={row} className="stage-counts flex min-w-0 flex-1 items-center gap-1.5 py-0.5" aria-label="Leads in each stage">
      <button type="button" onClick={() => onPick("")} title="All leads"
        className={`${pill} pl-2.5 ${active === "" ? "border-slate-700 ring-2 ring-slate-300" : "border-slate-200"}`}>
        <span className="text-[11px] font-bold uppercase text-ink-2">All</span>
        <span className="text-sm font-black text-ink">{total.toLocaleString("en-IN")}</span>
      </button>
      {stages.map((s) => {
        const Icon = s.icon;
        const on = active === s.key;
        return (
          <button key={s.key} type="button" onClick={() => onPick(on ? "" : s.key)}
            title={`${s.title}: ${counts[s.key] ?? 0} lead${counts[s.key] === 1 ? "" : "s"}${values[s.key] ? `, ${inr(values[s.key])}` : ""}. Click to show them in the list`}
            className={`${pill} ${on ? "border-brand-500 ring-2 ring-brand-300" : "border-slate-200"}`}>
            <span className={`stage-count-icon grid size-6 shrink-0 place-items-center rounded-md bg-gradient-to-br text-white ${s.tile}`}><Icon className="size-3.5" aria-hidden /></span>
            <span className="whitespace-nowrap text-[11px] font-bold uppercase text-ink-2">{SHORT[s.key] ?? s.title}</span>
            <span className="text-sm font-black text-ink">{(counts[s.key] ?? 0).toLocaleString("en-IN")}</span>
          </button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------------------------------- list
type SortKey = "name" | "stage" | "source" | "owner" | "next" | "value" | "created";

export function PipelineList({ leads, stageFor, valueOf, onCall, onBulk, mayRestore, onRestore, busyId }: {
  leads: Lead[];
  stageFor: (lead: Lead) => StageInfo;
  valueOf: (lead: Lead) => number;
  onCall: (lead: Lead, event: MouseEvent) => void;
  /** ticked leads: send them one WhatsApp message or e-mail */
  onBulk?: (leads: Lead[], channel: "whatsapp" | "email") => void;
  /** a lost lead this person may bring back to Leads */
  mayRestore?: (lead: Lead) => boolean;
  onRestore?: (lead: Lead) => void;
  /** the lead being saved */
  busyId?: string | null;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "created", desc: true });
  const [limit, setLimit] = useState(100);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const pickedLeads = leads.filter((l) => picked.has(l.id));
  const allPicked = leads.length > 0 && leads.every((l) => picked.has(l.id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const rows = useMemo(() => {
    const val = (l: Lead): string | number => {
      switch (sort.key) {
        case "name": return (l.full_name || "").toLowerCase();
        case "stage": return stageFor(l).title;
        case "source": return SOURCE_LABELS[l.source] ?? l.source ?? "";
        case "owner": return l.assigned_to ? displayName(l.assignee ?? null).toLowerCase() : "~";
        case "next": return l.next_follow_up_at ?? "9999";
        case "value": return valueOf(l);
        default: return l.created_at ?? "";
      }
    };
    return [...leads].sort((a, b) => {
      const x = val(a), y = val(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return sort.desc ? -c : c;
    });
  }, [leads, sort, stageFor, valueOf]);

  const head = (key: SortKey, label: string, right = false) => (
    <th className={`whitespace-nowrap px-3 py-2 text-[11px] font-bold uppercase tracking-wide ${right ? "text-right" : "text-left"}`}>
      <button type="button" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key === "created" || key === "value" }))}
        className="inline-flex items-center gap-1 hover:text-white/80">
        {label}{sort.key === key ? (sort.desc ? " ▼" : " ▲") : ""}
      </button>
    </th>
  );

  const exportRows = () => {
    const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      ["Name", "Company", "Phone", "E-mail", "Stage", "Source", "Owner", "Next follow-up", "Value", "Created"].map(cell).join(","),
      ...rows.map((l) => [
        l.full_name, l.organization, l.phone, l.email, stageFor(l).title, SOURCE_LABELS[l.source] ?? l.source,
        l.assigned_to ? displayName(l.assignee ?? null) : "Unassigned", l.next_follow_up_at ? formatDateTime(l.next_follow_up_at) : "",
        valueOf(l) || "", l.created_at ? formatDateTime(l.created_at) : "",
      ].map(cell).join(",")),
    ];
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Sales_Pipeline_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <p className="text-xs font-semibold text-ink-2">{rows.length.toLocaleString("en-IN")} lead{rows.length === 1 ? "" : "s"}</p>
        {onBulk && pickedLeads.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-semibold text-white">{pickedLeads.length} selected</span>
            <button type="button" onClick={() => onBulk(pickedLeads, "whatsapp")} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-bold text-ink hover:bg-surface-2">
              <MessageCircle className="size-3.5 text-emerald-600" aria-hidden /> WhatsApp
            </button>
            <button type="button" onClick={() => onBulk(pickedLeads, "email")} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-bold text-ink hover:bg-surface-2">
              <Mail className="size-3.5 text-blue-600" aria-hidden /> E-mail
            </button>
            <button type="button" onClick={() => setPicked(new Set())} className="h-8 px-2 text-xs font-semibold text-ink-3 hover:text-ink">Clear</button>
          </div>
        ) : null}
        <button type="button" onClick={exportRows} disabled={!rows.length}
          className="no-glass inline-flex h-8 items-center gap-1.5 rounded-lg border border-teal-600 !bg-teal-500 px-2.5 text-xs font-bold text-white shadow-sm hover:!bg-teal-600 disabled:opacity-50">
          <Download className="size-3.5" aria-hidden /> Export CSV
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-900 text-white">
            <tr>
              {onBulk ? (
                <th className="w-8 px-3 py-2">
                  <input type="checkbox" aria-label="Select all leads" checked={allPicked}
                    onChange={() => setPicked(allPicked ? new Set() : new Set(leads.map((l) => l.id)))} />
                </th>
              ) : null}
              {head("name", "Lead")}
              <th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide">Phone</th>
              {head("stage", "Stage")}
              {head("source", "Source")}
              {head("owner", "Owner")}
              {head("next", "Next follow-up")}
              {head("value", "Value", true)}
              {head("created", "Created")}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.length === 0 ? (
              <tr><td colSpan={onBulk ? 9 : 8} className="px-3 py-10 text-center text-sm text-ink-2">No leads match.</td></tr>
            ) : rows.slice(0, limit).map((l) => {
              const st = stageFor(l);
              const overdue = l.next_follow_up_at && new Date(l.next_follow_up_at) < new Date();
              return (
                <tr key={l.id} className={`hover:bg-surface-2 ${picked.has(l.id) ? "bg-brand-50/60" : ""}`}>
                  {onBulk ? (
                    <td className="px-3 py-2"><input type="checkbox" aria-label={`Select ${l.full_name}`} checked={picked.has(l.id)} onChange={() => toggle(l.id)} /></td>
                  ) : null}
                  <td className="px-3 py-2">
                    <Link to={`/crm/leads/${l.id}`} className="font-semibold text-ink hover:text-brand-600">{l.full_name}</Link>
                    {l.organization && l.organization !== l.full_name ? <p className="max-w-[16rem] truncate text-xs text-ink-3">{l.organization}</p> : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {l.phone ? (
                      <a href={`tel:${l.phone.replace(/[^\d+]/g, "")}`} onClick={(e) => onCall(l, e)} className="inline-flex items-center gap-1 text-xs font-medium text-ink-2 hover:text-brand-600" title="Call">
                        <Phone className="size-3" aria-hidden />{l.phone}
                      </a>
                    ) : <span className="text-ink-3">—</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <span className={`inline-block rounded-full bg-gradient-to-br px-2 py-0.5 text-[11px] font-bold text-white ${st.tile}`}>{st.title}</span>
                    {onRestore && mayRestore?.(l) ? (
                      <button type="button" onClick={() => onRestore(l)} disabled={busyId === l.id} title="Bring this lead back to Leads"
                        className="ml-1.5 inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-bold text-emerald-700 hover:border-emerald-500 hover:bg-emerald-50 disabled:opacity-50">
                        <RotateCcw className="size-3" aria-hidden />{busyId === l.id ? "Saving…" : "Restore"}
                      </button>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-ink-2">{SOURCE_LABELS[l.source] ?? l.source}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{l.assigned_to ? displayName(l.assignee ?? null) : <span className="text-amber-700">Unassigned</span>}</td>
                  <td className={`whitespace-nowrap px-3 py-2 text-xs ${overdue ? "font-semibold text-rose-600" : "text-ink-2"}`}>{l.next_follow_up_at ? formatDateTime(l.next_follow_up_at) : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold">{valueOf(l) ? inr(valueOf(l)) : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-ink-2">{l.created_at ? formatDateTime(l.created_at) : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > limit ? (
        <button type="button" onClick={() => setLimit((n) => n + 100)} className="w-full border-t border-line py-2 text-xs font-bold text-ink-2 hover:bg-surface-2">
          Show more ({rows.length - limit})
        </button>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------- calendar
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** A month of leads on their next follow-up date (leads without one sit on the day they came in). */
export function PipelineCalendar({ leads, stageFor, whereFor }: {
  leads: Lead[];
  stageFor: (lead: Lead) => StageInfo;
  /** where a planned demo happens (address or meeting link) */
  whereFor?: (lead: Lead) => DemoWhere | null;
}) {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [openDay, setOpenDay] = useState<Date | null>(null);

  const events = useMemo(() => leads
    .map((l) => ({ lead: l, date: new Date(l.next_follow_up_at || l.created_at), followUp: Boolean(l.next_follow_up_at) }))
    .filter((e) => !Number.isNaN(e.date.getTime()))
    .sort((a, b) => a.date.getTime() - b.date.getTime()), [leads]);

  const first = month.getDay();
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: first }, () => null),
    ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1)),
  ];
  while (cells.length % 7) cells.push(null);
  const today = new Date();
  const onDay = (d: Date) => events.filter((e) => sameDay(e.date, d));
  const startToday = new Date(new Date().setHours(0, 0, 0, 0));
  const upcoming = events.filter((e) => e.followUp && e.date >= startToday).slice(0, 8);
  const dayList = openDay ? onDay(openDay) : [];

  const chip = (e: (typeof events)[number]) => {
    const st = stageFor(e.lead);
    const where = e.followUp ? whereFor?.(e.lead) ?? null : null;
    return (
      <Link key={e.lead.id} to={`/crm/leads/${e.lead.id}`} title={`${e.lead.full_name} · ${st.title}${e.followUp ? ` · follow-up ${formatDateTime(e.lead.next_follow_up_at!)}` : " · came in"}${where ? ` · ${demoLabel(where)}: ${where.place}` : ""}`}
        className={`block truncate rounded border px-1 py-0.5 text-[10px] font-semibold ${st.card} ${e.followUp ? "" : "opacity-70"}`}>
        {where ? (where.mode === "online" ? <Video className="mr-0.5 inline size-3 align-[-2px]" aria-label="Online meeting" /> : <MapPin className="mr-0.5 inline size-3 align-[-2px]" aria-label="In person" />) : null}
        {e.followUp ? e.date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) + " " : ""}{e.lead.full_name}
      </Link>
    );
  };

  return (
    <div className="grid gap-3 lg:grid-cols-[1fr_260px]">
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="grid size-8 place-items-center rounded-lg border border-line hover:bg-surface-2"><ChevronLeft className="size-4" /></button>
          <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="grid size-8 place-items-center rounded-lg border border-line hover:bg-surface-2"><ChevronRight className="size-4" /></button>
          <button type="button" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }} className="h-8 rounded-lg border border-line px-3 text-xs font-bold hover:bg-surface-2">Today</button>
          <h2 className="ml-1 font-display text-base font-extrabold text-ink">{month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</h2>
          <p className="ml-auto hidden text-[11px] text-ink-3 sm:block">Leads on their next follow-up date; faded = no follow-up yet (day it came in)</p>
        </div>
        <div className="grid grid-cols-7 border-b border-line bg-surface-2 text-center text-[11px] font-bold uppercase text-ink-2">
          {DAY.map((d) => <div key={d} className="py-1.5">{d}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((d, i) => {
            if (!d) return <div key={i} className="min-h-[96px] border-b border-r border-line bg-surface-2/40" />;
            const list = onDay(d);
            return (
              <div key={i} className={`min-h-[96px] border-b border-r border-line p-1 ${sameDay(d, today) ? "bg-brand-50/60" : ""}`}>
                <button type="button" onClick={() => setOpenDay(d)} className={`mb-0.5 grid size-6 place-items-center rounded-full text-xs font-bold ${sameDay(d, today) ? "bg-brand-600 text-white" : "text-ink-2 hover:bg-surface-2"}`}>{d.getDate()}</button>
                <div className="space-y-0.5">
                  {list.slice(0, 3).map(chip)}
                  {list.length > 3 ? <button type="button" onClick={() => setOpenDay(d)} className="text-[10px] font-bold text-brand-700 hover:underline">+{list.length - 3} more</button> : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <aside className="space-y-3">
        <div className="rounded-2xl border border-line bg-surface p-3 shadow-sm">
          <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-ink-2">{openDay ? openDay.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }) : "Upcoming follow-ups"}</h3>
          <div className="space-y-1">
            {(openDay ? dayList : upcoming).length === 0 ? <p className="text-xs text-ink-3">{openDay ? "Nothing on this day." : "No follow-ups booked."}</p>
              : (openDay ? dayList : upcoming).map((e) => {
                const where = e.followUp ? whereFor?.(e.lead) ?? null : null;
                return (
                  <div key={e.lead.id} className="rounded-lg border border-line px-2 py-1.5 hover:bg-surface-2">
                    <Link to={`/crm/leads/${e.lead.id}`} className="block">
                      <p className="truncate text-sm font-semibold text-ink">{e.lead.full_name}</p>
                      <p className="truncate text-[11px] text-ink-3">{stageFor(e.lead).title} · {e.followUp ? formatDateTime(e.lead.next_follow_up_at!) : "came in"}</p>
                    </Link>
                    {where ? (
                      <a href={demoHref(where)} target="_blank" rel="noreferrer" title={`${demoLabel(where)}: ${where.place}`}
                        className="mt-0.5 flex items-center gap-1 truncate text-[11px] font-semibold text-violet-700 hover:underline">
                        {where.mode === "online" ? <Video className="size-3 shrink-0" aria-hidden /> : <MapPin className="size-3 shrink-0" aria-hidden />}
                        <span className="truncate">{where.place}</span>
                      </a>
                    ) : null}
                  </div>
                );
              })}
          </div>
          {openDay ? <button type="button" onClick={() => setOpenDay(null)} className="mt-2 text-xs font-bold text-brand-700 hover:underline">Show upcoming</button> : null}
        </div>
      </aside>
    </div>
  );
}
