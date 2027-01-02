import { simCallClick } from "@/lib/simcalls/placeCall";
import { claimOnCall, takeLead } from "../lib/claim";
import { BulkSendModal, type BulkChannel } from "@/components/BulkSendModal";
import { useAuth as useBiAuth } from "@/contexts/AuthContext";
import { leadPeople, logBulkOnLeads } from "../lib/bulkSend";
import { PipelineCalendar, PipelineList, StageCounts, ViewTabs, type PipelineView } from "../components/PipelineViews";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { demoDescription, demoHref, demoLabel, parseDemo, type DemoMode, type DemoWhere } from "../lib/demoWhere";
import { Link } from "react-router-dom";
import {
  ArrowRight, CalendarClock, Contact, FileText, GitBranch, GripVertical, IndianRupee, Link2, MapPin, Phone, Plus, RefreshCw, RotateCcw, Search, Trophy, Video, XCircle,
  type LucideIcon,
} from "lucide-react";
import { api } from "../lib/api";
import { useAsync, useKept } from "../lib/hooks";
import { useToast } from "../providers/ToastProvider";
import { useAuth } from "../providers/AuthProvider";
import { can, mayTouchLead, mayWorkLead, PERMISSIONS } from "../lib/permissions";
import { ANY_SHEET, leadsOfSheets, type SheetFile } from "../lib/sheetFiles";
import { SOURCE_LABELS, STATUS_LABELS, type FollowUp, type Lead, type LeadStatus } from "../lib/types";
import { Button, Card, EmptyState, ErrorState, Field, Input, Skeleton, StatusBadge } from "../components/ui/primitives";
import { Modal } from "../components/ui/Modal";
import { Avatar } from "../components/layout/Shell";
import { QuoteOnCard, useQuotePopup, type QuoteList, type QuoteTarget } from "../components/QuoteBits";
import type { CrmQuoteRow } from "../lib/quotes";
import { displayName, formatDateTime, formatDue, formatRelative } from "../lib/format";

// ================================================================== the board's columns
type StageKey = "leads" | "demo" | "docs" | "paid" | "customers" | "lost";
interface Stage {
  key: StageKey;
  title: string;
  desc: string;
  icon: LucideIcon;
  /** Lead stages shown in this column. */
  statuses: LeadStatus[];
  /** The stage a lead gets when it is moved into this column from another one. */
  enter: LeadStatus;
  next?: StageKey;
  border: string;
  head: string;
  card: string;
  tile: string;
}

/** Leads → Demo Scheduling → Quotation / Invoice → Payment Done → Customers (colours as on the BI Sales Pipeline). */
const STAGES: Stage[] = [
  {
    key: "leads", title: "Leads", desc: "New enquiries", icon: Contact, next: "demo",
    statuses: ["new", "assigned", "contacted", "interested", "follow_up", "qualified"], enter: "interested",
    border: "!border-blue-300", head: "text-blue-900", card: "border-blue-300 bg-blue-50 hover:border-blue-500",
    tile: "from-blue-400 to-blue-600",
  },
  {
    key: "demo", title: "Demo Scheduling", desc: "Demo date fixed", icon: CalendarClock, next: "docs",
    statuses: ["demo"], enter: "demo",
    border: "!border-violet-300", head: "text-violet-900", card: "border-violet-300 bg-violet-50 hover:border-violet-500",
    tile: "from-violet-400 to-violet-600",
  },
  {
    key: "docs", title: "Quotation / Invoice", desc: "Sent to customer", icon: FileText, next: "paid",
    statuses: ["quotation", "proforma", "proposal", "negotiation"], enter: "quotation",
    border: "!border-amber-300", head: "text-amber-900", card: "border-amber-300 bg-amber-50 hover:border-amber-500",
    tile: "from-amber-400 to-orange-500",
  },
  {
    key: "paid", title: "Payment Done", desc: "Money received", icon: IndianRupee, next: "customers",
    statuses: ["paid"], enter: "paid",
    border: "!border-teal-300", head: "text-teal-900", card: "border-teal-300 bg-teal-50 hover:border-teal-500",
    tile: "from-teal-400 to-teal-600",
  },
  {
    key: "customers", title: "Customers", desc: "Our customers", icon: Trophy,
    statuses: ["converted"], enter: "converted",
    border: "!border-emerald-300", head: "text-emerald-900", card: "border-emerald-300 bg-emerald-50 hover:border-emerald-500",
    tile: "from-emerald-400 to-emerald-600",
  },
];
const LOST: Stage = {
  key: "lost", title: "Lost", desc: "Not interested", icon: XCircle, statuses: ["lost"], enter: "lost",
  border: "!border-rose-300", head: "text-rose-900", card: "border-rose-300 bg-rose-50 hover:border-rose-500", tile: "from-rose-400 to-rose-600",
};
const ALL_STAGES = [...STAGES, LOST];
/** The Leads column is always A to Z by name (the other columns keep the order set by dragging); same names: newest first. */
const NAME_ORDER = new Intl.Collator("en", { sensitivity: "base", ignorePunctuation: true, numeric: true });
const byName = (a: Lead, b: Lead) =>
  NAME_ORDER.compare(a.full_name.trim(), b.full_name.trim()) || b.created_at.localeCompare(a.created_at);
const stageOf = (status: LeadStatus) => ALL_STAGES.find((s) => s.statuses.includes(status)) ?? STAGES[0];

/** In the Quotation / Invoice column each card is one of these; a click on the other one changes it. */
const DOC_TYPES: { status: LeadStatus; label: string }[] = [
  { status: "quotation", label: "Quotation" },
  { status: "proforma", label: "Sales Invoice" },
];

const STEP = 50; // cards drawn per column before "Show more"

/** Today in India (YYYY-MM-DD): the day the leads of a Sales person are given out for. */
const indiaDay = (d: Date | string = new Date()) => new Date(d).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** datetime-local value (local time) for a date. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const tomorrowAt11 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(11, 0, 0, 0); return localInput(d); };

/** The deal value of a lead: what was won for a customer, otherwise what is expected. */
const dealValue = (lead: Lead) => Number((lead.status === "converted" ? lead.won_value ?? lead.expected_value : lead.expected_value) ?? 0) || 0;
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
/** Short money for column headers: ₹4.5L, ₹1.2Cr. */
const inrShort = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(n >= 1e8 ? 0 : 1)}Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(n >= 1e6 ? 0 : 1)}L` : inr(n);

// ================================================================== one card
function LeadCard({ lead, category, stage, movable, busy, dragging, onDragStart, onDragEnd, onNext, onLost, onRestore, onHover, onDocType, onDemoDate, onCall, where, quotes, onQuote }: {
  lead: Lead;
  /** the business category of a lead from an Excel / Google Sheet list (undefined: not read yet) */
  category?: string;
  /** where the planned demo happens (address or meeting link) */
  where?: DemoWhere | null;
  /** the quotations and sales invoices made for this lead, newest first */
  quotes?: CrmQuoteRow[];
  /** opens the quotation / sales invoice popup */
  onQuote: (target: QuoteTarget) => void;
  stage: Stage;
  movable: boolean;
  busy: boolean;
  dragging: boolean;
  onDragStart: (event: React.DragEvent) => void;
  onDragEnd: () => void;
  onNext: () => void;
  /** Absent where a card cannot be marked Lost (Customers, and Lost itself). */
  onLost?: () => void;
  /** Only on a card in Lost: brings the lead back to Leads. */
  onRestore?: () => void;
  onHover: (over: boolean) => void;
  onDocType: (status: LeadStatus) => void;
  onDemoDate: () => void;
  /** The phone number was tapped (a tele-caller takes an unowned lead by calling it). */
  onCall?: () => void;
}) {
  const overdue = lead.next_follow_up_at && new Date(lead.next_follow_up_at) < new Date();
  const next = stage.next ? STAGES.find((s) => s.key === stage.next) : undefined;
  // "CSV import" says nothing about the lead: its category stands there, or else its campaign (the sheet's tab name)
  const tag = lead.source !== "csv_import" ? SOURCE_LABELS[lead.source] ?? lead.source : category === undefined ? "" : category || lead.campaign || "";
  const docKind = lead.status === "proforma" ? "proforma" as const : "quotation" as const;
  // the column already says the stage; a tag only where the column holds several stages
  const showStatus = (stage.key === "leads") || (stage.key === "docs" && !DOC_TYPES.some((d) => d.status === lead.status));

  return (
    <article
      data-lead={lead.id}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      draggable={movable && !busy}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      aria-label={`${lead.full_name}, ${STATUS_LABELS[lead.status]}`}
      className={`group relative rounded-xl border-2 p-2.5 shadow-sm transition-all ${stage.card} ${movable ? "cursor-grab active:cursor-grabbing" : ""} ${dragging ? "scale-[0.98] opacity-30" : ""} ${busy ? "animate-pulse" : ""}`}
    >
      {movable ? <GripVertical className="absolute right-1.5 top-2 size-4 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden /> : null}
      <Link to={`/crm/leads/${lead.id}`} className="block min-w-0 pr-5">
        <h4 className="truncate text-sm font-bold text-ink group-hover:text-brand-600">{lead.full_name}</h4>
        {lead.organization && lead.organization !== lead.full_name ? <p className="truncate text-xs text-ink-2">{lead.organization}</p> : null}
      </Link>
      {lead.phone ? (
        <a href={`tel:${lead.phone}`} onClick={(e) => { onCall?.(); simCallClick(lead.phone ?? "")(e); }} className="mt-0.5 flex w-fit max-w-full items-center gap-1 truncate text-xs font-medium text-ink-2 hover:text-brand-600" title="Call">
          <Phone className="size-3 shrink-0" aria-hidden />{lead.phone}
        </a>
      ) : null}

      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {showStatus ? <StatusBadge status={lead.status} /> : null}
        {tag ? (
          <span title={tag} className="max-w-full truncate rounded-full border border-line bg-white px-2 py-px text-[11px] font-medium text-ink-2">{tag}</span>
        ) : null}
        {dealValue(lead) > 0 ? (
          <span className="ml-auto rounded-full bg-white px-2 py-px text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200" title={lead.status === "converted" ? "Won value" : "Expected deal value"}>
            {inr(dealValue(lead))}
          </span>
        ) : null}
      </div>

      {stage.key === "demo" ? (
        <button type="button" onClick={onDemoDate} disabled={!movable || busy} title="Set or change the demo date"
          className={`mt-2 flex w-full items-center gap-1.5 rounded-lg bg-white px-2 py-1 text-left text-xs font-bold ring-1 ring-violet-200 enabled:hover:ring-violet-400 ${overdue ? "text-rose-600" : "text-violet-800"}`}>
          <CalendarClock className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{lead.next_follow_up_at ? formatDateTime(lead.next_follow_up_at) : "Set demo date"}</span>
        </button>
      ) : null}
      {stage.key === "demo" && where ? (
        <a href={demoHref(where)} target="_blank" rel="noreferrer" title={`${demoLabel(where)}: ${where.place}`} onClick={(e) => e.stopPropagation()}
          className="mt-1 flex items-center gap-1.5 truncate rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-violet-800 ring-1 ring-violet-100 hover:ring-violet-300">
          {where.mode === "online" ? <Video className="size-3.5 shrink-0" aria-hidden /> : <MapPin className="size-3.5 shrink-0" aria-hidden />}
          <span className="truncate">{where.place}</span>
        </a>
      ) : null}

      {stage.key === "docs" ? (
        <div className="mt-2 grid grid-cols-2 gap-0.5 rounded-lg bg-white p-0.5 ring-1 ring-amber-200" role="group" aria-label="Quotation or invoice">
          {DOC_TYPES.map((d) => {
            const on = lead.status === d.status;
            return (
              <button key={d.status} type="button" aria-pressed={on} disabled={!movable || busy || on} onClick={() => onDocType(d.status)}
                title={on ? STATUS_LABELS[d.status] : `Change to ${STATUS_LABELS[d.status]}`}
                className={`truncate rounded-md px-1 py-1 text-[11px] font-bold transition ${on ? "bg-amber-500 text-white" : "text-ink-2 enabled:hover:bg-amber-100"}`}>
                {d.label}
              </button>
            );
          })}
        </div>
      ) : null}
      {stage.key === "docs" ? <QuoteOnCard lead={lead} kind={docKind} latest={quotes?.find((q) => q.kind === docKind)} onOpen={onQuote} /> : null}

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <Avatar name={lead.assignee?.full_name} email={lead.assignee?.email} size="xs" />
          <span className="truncate text-[11px] font-medium text-ink-2">{displayName(lead.assignee ?? null)}</span>
        </span>
        {stage.key !== "demo" ? (
          <span className={`flex shrink-0 items-center gap-1 text-[11px] font-medium ${overdue ? "text-rose-600" : "text-ink-2"}`}
            title={lead.next_follow_up_at ? `Next follow-up ${formatDateTime(lead.next_follow_up_at)}` : `Created ${formatDateTime(lead.created_at)}`}>
            {lead.next_follow_up_at ? <><CalendarClock className="size-3" aria-hidden />{formatDue(lead.next_follow_up_at)}</> : formatRelative(lead.created_at)}
          </span>
        ) : null}
      </div>

      {onRestore ? (
        <button type="button" onClick={onRestore} disabled={busy} title="Bring this lead back to Leads"
          className="mt-2 flex w-full items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-white py-1 text-[11px] font-bold text-emerald-700 hover:border-emerald-500 hover:bg-emerald-50 disabled:opacity-50">
          <RotateCcw className="size-3 shrink-0" aria-hidden /> {busy ? "Saving…" : "Restore"}
        </button>
      ) : null}
      {movable && (next || onLost) ? (
        <div className="mt-2 flex gap-1">
          {next ? (
            <button type="button" onClick={onNext} disabled={busy} title={`Move to ${next.title}`}
              className="flex min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border border-line bg-white py-1 text-[11px] font-bold text-ink-2 hover:border-brand-500 hover:text-brand-600 disabled:opacity-50">
              {busy ? "Saving…" : <><span className="truncate">{next.title}</span> <ArrowRight className="size-3 shrink-0" aria-hidden /></>}
            </button>
          ) : null}
          {onLost ? (
            <button type="button" onClick={onLost} disabled={busy} aria-keyshortcuts="L" title="Move to Lost (keep the mouse on the card and press L)"
              className="flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-bold text-rose-600 hover:border-rose-500 hover:bg-rose-50 disabled:opacity-50">
              Lost <kbd className="rounded border border-rose-200 bg-rose-50 px-1 font-mono text-[10px] leading-4">L</kbd>
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

// ================================================================== the page
export default function Pipeline() {
  const { role, user } = useAuth();
  const toast = useToast();

  const [showLost, setShowLost] = useKept("pipe.lost", false);
  // Kanban Board / List View / Calendar, as on the BI Sales Pipeline; a stage tile narrows the list and calendar
  const [view, setView] = useKept<PipelineView>("pipe.view", "board");
  const [stagePick, setStagePick] = useKept("pipe.stage", "");
  // bulk WhatsApp / e-mail from the List view
  const [bulkSend, setBulkSend] = useState<{ leads: Lead[]; channel: BulkChannel } | null>(null);
  const bi = useBiAuth();
  // the stage counts sit in the top bar, before the bell (the page line has no room for them)
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setTopbarSlot(document.getElementById("crm-topbar-slot")); }, []);
  const [search, setSearch] = useKept("pipe.search", "");
  const [owner, setOwner] = useKept("pipe.owner", ""); // "" all, "me", "none", or a user id
  const [source, setSource] = useKept("pipe.source", "");
  const [sheet, setSheet] = useKept("pipe.sheet", ""); // "" all leads, ANY_SHEET, or one file / Google Sheet
  const sheetList = useAsync<{ files: SheetFile[] }>((signal) => api.get("/leads/sheets", undefined, { signal }), [], { keep: "sheets" });
  const sheetIds = useMemo(() => (sheet ? leadsOfSheets(sheetList.data?.files ?? [], [sheet]) : null), [sheet, sheetList.data]);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<StageKey | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [limits, setLimits] = useKept<Partial<Record<StageKey, number>>>("pipe.limits", {});
  const [scrolled] = useKept<Partial<Record<StageKey, number>>>("pipe.scroll", {}); // how far each column is scrolled; written in place
  /** The demo window: which lead, and where it is dropped (null = only the date is being set). */
  const [demo, setDemo] = useState<{ lead: Lead; index: number | null } | null>(null);
  const [demoAt, setDemoAt] = useState("");
  const [demoNote, setDemoNote] = useState("");
  const [demoMode, setDemoMode] = useState<DemoMode | "">("");
  const [demoPlace, setDemoPlace] = useState("");
  const [demoBusy, setDemoBusy] = useState(false);
  const dragLead = useRef<Lead | null>(null);
  const hoverId = useRef<string | null>(null);

  const canMove = can(role, PERMISSIONS.LEAD_UPDATE_ANY) || can(role, PERMISSIONS.LEAD_UPDATE_OWN);

  // every active lead (without its notes), so the counts, the totals, the search and the filters are about all of them
  // today: only for a Sales person, the leads given to them today
  const board = useAsync<{ data: Lead[]; total: number; today?: { day: string; per_day: number; ids: string[] } | null; today_problem?: string }>(
    (signal) => api.get("/leads/board", undefined, { signal }), [], { keep: "board" });
  const today = board.data?.today ?? null;
  const [allMine, setAllMine] = useKept("pipe.allMine", false);
  // a board left open overnight gets the leads of the new day
  const day = today?.day;
  const reload = board.refetch;
  useEffect(() => {
    if (!day) return;
    const check = () => { if (document.visibilityState === "visible" && indiaDay() > day) void reload(); };
    const timer = window.setInterval(check, 300_000);
    document.addEventListener("visibilitychange", check);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, [day, reload]);

  // the planned demos: where each one happens (in person / online), for the cards and the calendar
  const demos = useAsync<{ data: FollowUp[] }>(
    (signal) => api.get("/follow-ups", { type: "demo", status: ["pending"], page: 1, page_size: 200 }, { signal }),
    [], { keep: "demos" },
  );
  const demoByLead = useMemo(() => {
    const map = new Map<string, FollowUp>();
    for (const f of demos.data?.data ?? []) if (!map.has(f.lead_id)) map.set(f.lead_id, f);
    return map;
  }, [demos.data]);
  const quoteList = useAsync<QuoteList>((signal) => api.get("/quotes", undefined, { signal }), [], { keep: "quotes" });
  const quote = useQuotePopup({ onChanged: () => void quoteList.refetch() });
  const quotesByLead = useMemo(() => {
    const map = new Map<string, CrmQuoteRow[]>();
    for (const q of quoteList.data?.data ?? []) if (q.lead_id) map.set(q.lead_id, [...(map.get(q.lead_id) ?? []), q]);
    return map;
  }, [quoteList.data]);
  const whereOf = useCallback((lead: Lead) => parseDemo(demoByLead.get(lead.id)?.description).where, [demoByLead]);

  const columns = useMemo(() => {
    const map = new Map<StageKey, Lead[]>(ALL_STAGES.map((s) => [s.key, []]));
    for (const lead of board.data?.data ?? []) map.get(stageOf(lead.status).key)?.push(lead);
    for (const [key, list] of map) list.sort(key === "leads" ? byName : (a, b) => a.sort_order - b.sort_order);
    return map;
  }, [board.data]);

  // search and filters narrow what is drawn; moves still use the full columns (see fullIndex)
  const filtering = Boolean(search.trim() || owner || source || sheet);
  // the Leads column of a Sales person: today's leads and those they typed in today; a search looks in all of theirs
  const onlyToday = Boolean(today) && !allMine && !search.trim();
  const shown = useMemo(() => {
    if (!filtering && !onlyToday) return columns;
    const given = new Set(today?.ids ?? []);
    const ofToday = (l: Lead) => given.has(l.id) || (l.created_by === user?.id && l.source !== "csv_import" && indiaDay(l.created_at) === today?.day);
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    const keep = (l: Lead) =>
      (!q || [l.full_name, l.organization, l.email, l.campaign].some((v) => v?.toLowerCase().includes(q))
        || (digits.length >= 3 && (l.phone ?? "").replace(/\D/g, "").includes(digits)))
      && (!owner || (owner === "me" ? l.assigned_to === user?.id : owner === "none" ? !l.assigned_to : l.assigned_to === owner))
      && (!source || l.source === source)
      && (!sheetIds || sheetIds.has(l.id));
    return new Map([...columns].map(([k, list]) => [k, list.filter((l) => keep(l) && (!onlyToday || k !== "leads" || ofToday(l)))] as const));
  }, [columns, filtering, search, owner, source, sheetIds, user?.id, onlyToday, today]);
  /** A drop position among the shown cards, as a position in the whole column. */
  const fullIndex = (key: StageKey, index: number) => {
    const all = columns.get(key) ?? [];
    const at = (shown.get(key) ?? [])[index];
    return at ? Math.max(0, all.findIndex((l) => l.id === at.id)) : all.length;
  };
  const owners = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of board.data?.data ?? []) if (l.assigned_to) m.set(l.assigned_to, displayName(l.assignee ?? null));
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [board.data]);
  const sources = useMemo(() => [...new Set((board.data?.data ?? []).map((l) => l.source))].sort(), [board.data]);
  const sumOf = (list: Lead[]) => list.reduce((n, l) => n + dealValue(l), 0);
  const openValue = ["leads", "demo", "docs"].reduce((n, k) => n + sumOf(shown.get(k as StageKey) ?? []), 0);
  const paidValue = sumOf(shown.get("paid") ?? []);
  const wonList = shown.get("customers") ?? [];
  const lostList = shown.get("lost") ?? [];

  const lostCount = columns.get("lost")?.length ?? 0;
  const stageCounts = useMemo(() => Object.fromEntries(ALL_STAGES.map((s) => [s.key, shown.get(s.key)?.length ?? 0])), [shown]);
  const stageValues = useMemo(() => Object.fromEntries(ALL_STAGES.map((s) => [s.key, (shown.get(s.key) ?? []).reduce((n, l) => n + dealValue(l), 0)])), [shown]);
  /** The leads of the List and Calendar views: the filters above, the picked stage (Lost only with Show Lost or when picked). */
  const flatLeads = useMemo(() => ALL_STAGES
    .filter((s) => (stagePick ? s.key === stagePick : s.key !== "lost" || showLost))
    .flatMap((s) => shown.get(s.key) ?? []), [shown, stagePick, showLost]);
  const callFromList = (lead: Lead, event: React.MouseEvent) => {
    void claimOnCall(role, lead).then((mine) => { if (mine) void board.refetch(); });
    simCallClick(lead.phone ?? "")(event);
  };
  const shownStages = showLost ? ALL_STAGES : STAGES;
  // the categories of the cards on screen, read once for each lead
  const [categories, setCategories] = useKept<Record<string, string>>("pipe.categories", {});
  const unread = view !== "board" ? "" : shownStages
    .flatMap((s) => (shown.get(s.key) ?? []).slice(0, limits[s.key] ?? STEP))
    .filter((l) => l.source === "csv_import" && !(l.id in categories)).map((l) => l.id).join(",");
  useEffect(() => {
    if (!unread) return;
    const ids = unread.split(",");
    const timer = window.setTimeout(() => {
      api.post<{ categories: Record<string, string> }>("/leads/categories", { ids })
        .then((r) => setCategories((c) => ({ ...c, ...Object.fromEntries(ids.map((id) => [id, r.categories[id] ?? ""])) })))
        .catch(() => { /* the cards stay without it */ });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [unread]);
  const totalOnBoard = shownStages.reduce((n, s) => n + (shown.get(s.key)?.length ?? 0), 0);

  const putLead = useCallback((updated: Lead) => {
    board.setData((current) =>
      current ? { ...current, data: current.data.map((l) => (l.id === updated.id ? updated : l)) } : current,
    );
  }, [board]);

  /** Saves the lead's stage and its place in the column. The card moves only after the save; false = not saved. */
  const saveMove = useCallback(async (lead: Lead, status: LeadStatus, target: Stage, index: number): Promise<boolean> => {
    setMovingId(lead.id);
    try {
      const others = (columns.get(target.key) ?? []).filter((l) => l.id !== lead.id);
      const at = Math.max(0, Math.min(index, others.length));
      const prev = others[at - 1]?.sort_order ?? 0;
      const next = others[at]?.sort_order ?? prev + 2;
      const sort_order = (prev + next) / 2;
      await takeLead(role, lead, user?.id ?? null);
      const updated = await api.post<Lead>(`/leads/${lead.id}/move`, {
        status,
        sort_order: target.key !== "leads" && Number.isFinite(sort_order) && sort_order > 0 ? sort_order : undefined,
      });
      putLead(updated);
      if (lead.status !== status) toast.success(`Moved to ${STATUS_LABELS[status]}`, lead.full_name);
      return true;
    } catch (error) {
      toast.fromError(error, "That move was not saved.");
      void board.refetch();
      return false;
    } finally {
      setMovingId(null);
    }
  }, [columns, putLead, board, toast, role, user?.id]);

  /** To the Lost column, with an Undo that puts the card back exactly where it was. */
  const markLost = async (lead: Lead) => {
    setMovingId(lead.id);
    try {
      await takeLead(role, lead, user?.id ?? null);
      putLead(await api.post<Lead>(`/leads/${lead.id}/move`, { status: "lost" }));
      toast.push({
        kind: "info", title: "Moved to Lost", description: lead.full_name,
        action: {
          label: "Undo",
          onClick: () => {
            api.post<Lead>(`/leads/${lead.id}/move`, { status: lead.status, sort_order: lead.sort_order })
              .then(putLead)
              .catch((error: unknown) => { toast.fromError(error, "The lead was not moved back."); });
          },
        },
      });
    } catch (error) {
      toast.fromError(error, "That move was not saved.");
      void board.refetch();
    } finally {
      setMovingId(null);
    }
  };
  /** From Lost back to Leads, as a New lead again. */
  const restore = async (lead: Lead) => {
    setMovingId(lead.id);
    try {
      await takeLead(role, lead, user?.id ?? null);
      putLead(await api.post<Lead>(`/leads/${lead.id}/move`, { status: "new" }));
      toast.success("Back in Leads", lead.full_name);
    } catch (error) {
      toast.fromError(error, "The lead was not brought back.");
      void board.refetch();
    } finally {
      setMovingId(null);
    }
  };
  const mayRestore = (lead: Lead) =>
    canMove && mayWorkLead(role, lead, user?.id ?? null) && stageOf(lead.status).key === "lost";
  const mayLose = (lead: Lead) =>
    canMove && mayWorkLead(role, lead, user?.id ?? null) && !["customers", "lost"].includes(stageOf(lead.status).key);

  // Shortcut: L moves the card under the mouse (or the one reached with Tab) to Lost.
  const onKey = useRef<(event: KeyboardEvent) => void>(() => {});
  onKey.current = (event) => {
    if (event.key.toLowerCase() !== "l" || event.repeat || event.ctrlKey || event.metaKey || event.altKey || demo || quote.isOpen || movingId) return;
    const el = event.target as HTMLElement | null;
    if (el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable)) return;
    const id = hoverId.current ?? el?.closest?.("[data-lead]")?.getAttribute("data-lead");
    const lead = id ? board.data?.data.find((l) => l.id === id) : undefined;
    if (!lead || !mayLose(lead)) return;
    event.preventDefault();
    void markLost(lead);
  };
  useEffect(() => {
    const handle = (event: KeyboardEvent) => onKey.current(event);
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, []);

  const openDemo = (lead: Lead, index: number | null) => {
    const current = index === null && lead.next_follow_up_at ? localInput(new Date(lead.next_follow_up_at)) : tomorrowAt11();
    setDemoAt(current);
    // changing a planned demo: start from its place and note
    const planned = parseDemo(demoByLead.get(lead.id)?.description);
    setDemoNote(planned.note);
    setDemoMode(planned.where?.mode ?? "");
    setDemoPlace(planned.where?.place ?? lead.location ?? "");
    setDemo({ lead, index });
  };

  /** A card dropped on (or sent to) a column. Inside its own column only the order changes. */
  const moveTo = (lead: Lead, target: Stage, index: number) => {
    if (stageOf(lead.status).key === target.key) {
      if (target.key === "leads") return;   // always A to Z
      if (!mayTouchLead(role, lead, user?.id ?? null)) return;   // only sorting: that does not take the lead
      const list = columns.get(target.key) ?? [];
      const from = list.findIndex((l) => l.id === lead.id);
      const at = from >= 0 && from < index ? index - 1 : index;
      if (at !== from) void saveMove(lead, lead.status, target, at);
      return;
    }
    if (target.key === "demo") openDemo(lead, index);
    else void saveMove(lead, target.enter, target, index);
  };

  /** Saves the demo: the lead's stage first, then the demo follow-up (the planned one is moved, not doubled). */
  const saveDemo = async (withDate: boolean) => {
    if (!demo) return;
    const { lead, index } = demo;
    const when = withDate ? new Date(demoAt) : null;
    if (when && Number.isNaN(when.getTime())) { toast.error("Choose the demo date and time."); return; }
    if (when && !demoMode) { toast.error("Choose how the demo happens: in person or through a meeting."); return; }
    if (when && !demoPlace.trim()) { toast.error(demoMode === "online" ? "Enter the meeting link." : "Enter the address of the place."); return; }
    const description = demoMode ? demoDescription({ mode: demoMode, place: demoPlace }, demoNote) : demoNote.trim();
    setDemoBusy(true);
    try {
      if (index !== null && !(await saveMove(lead, "demo", STAGES[1], index))) return;
      if (when) {
        if (index === null) await takeLead(role, lead, user?.id ?? null);
        const scheduled_at = when.toISOString();
        const planned = await api.get<{ data: FollowUp[] }>("/follow-ups", { lead_id: lead.id, type: "demo", status: ["pending"], page: 1, page_size: 1 });
        const existing = planned.data[0];
        if (existing) {
          await api.post(`/follow-ups/${existing.id}/reschedule`, { scheduled_at });
          await api.patch(`/follow-ups/${existing.id}`, { description: description || null });
        } else {
          await api.post("/follow-ups", {
            lead_id: lead.id, type: "demo", title: `Demo for ${lead.full_name}`.slice(0, 300), scheduled_at,
            description: description || null,
          });
        }
        putLead(await api.patch<Lead>(`/leads/${lead.id}`, { next_follow_up_at: scheduled_at }));
        toast.success("Demo scheduled", `${lead.full_name} · ${formatDateTime(scheduled_at)}${demoMode ? ` · ${demoMode === "online" ? "online meeting" : "in person"}` : ""}`);
        void demos.refetch();
      }
      setDemo(null);
    } catch (error) {
      toast.fromError(error, "The demo date was not saved.");
      void board.refetch();
    } finally {
      setDemoBusy(false);
    }
  };

  const endDrag = () => { dragLead.current = null; setDraggingId(null); setDropTarget(null); };
  const drop = (event: React.DragEvent, target: Stage, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    const lead = dragLead.current;
    endDrag();
    if (canMove && lead) moveTo(lead, target, fullIndex(target.key, index));
  };

  const pageButtons = (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button variant={showLost ? "primary" : "secondary"} size="sm" onClick={() => setShowLost((v) => !v)} aria-pressed={showLost}>
            <XCircle className="size-4" aria-hidden />
            {showLost ? "Hide Lost" : `Show Lost${lostCount ? ` (${lostCount})` : ""}`}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void board.refetch()} loading={board.loading && Boolean(board.data)}
            icon={<RefreshCw className="size-4" aria-hidden />}>
            Refresh
          </Button>
          {can(role, PERMISSIONS.LEAD_CREATE) ? (
            <Link to="/crm/leads?new=1">
              <Button variant="primary" size="sm" icon={<Plus className="size-4" aria-hidden />}>New lead</Button>
            </Link>
          ) : null}
        </div>
  );

  if (board.error && !board.data) {
    return (
      <ErrorState title="Couldn't load the board" description={board.errorMessage} onRetry={() => void board.refetch()} />
    );
  }

  return (
    <div className="space-y-3">
      {(() => {
        const hasLeads = Boolean(board.data && board.data.data.length > 0);
        // title, view switch and stage counts: one line in the top bar, before the bell (on this page when there is no top bar)
        const titleLine = (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <h1 className="sr-only">Sales Pipeline</h1>
            <ViewTabs view={view} onChange={setView} compact />
            {hasLeads ? (
              <StageCounts stages={ALL_STAGES} counts={stageCounts} values={stageValues} active={stagePick}
                onPick={(key) => { setStagePick(key); if (key && view === "board") setView("list"); if (key === "lost") setShowLost(true); }} />
            ) : null}
          </div>
        );
        return (
          <>
            {topbarSlot ? createPortal(titleLine, topbarSlot) : titleLine}
            {/* with leads the buttons sit at the end of the filter line below; on an empty board they need their own line */}
            {hasLeads ? null : <div className="flex justify-end">{pageButtons}</div>}
          </>
        );
      })()}

      {board.data && board.data.data.length > 0 ? (
        <div className="lead-bar">
        {/* crm.css keeps this in one line where there is room */}
        <div className="pipe-line flex flex-wrap items-center gap-2">
          <label className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, company, phone…" aria-label="Search the board"
              className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15" />
          </label>
          {today ? (
            <select value={allMine ? "all" : "today"} onChange={(e) => setAllMine(e.target.value === "all")} aria-label="Today's leads or all my leads"
              className="h-8 rounded-lg border border-blue-300 bg-blue-50 px-2 text-sm font-semibold text-blue-900">
              <option value="today">Today ({today.ids.length})</option>
              <option value="all">All mine ({(columns.get("leads")?.length ?? 0).toLocaleString("en-IN")})</option>
            </select>
          ) : <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Filter by assigned employee"
            className="h-8 rounded-lg border border-line bg-surface px-2 text-sm">
            <option value="">All employees</option>
            {user ? <option value="me">Assigned to me</option> : null}
            <option value="none">Unassigned</option>
            {owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>}
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Filter by lead source"
            className="h-8 rounded-lg border border-line bg-surface px-2 text-sm">
            <option value="">All sources</option>
            {sources.map((s) => <option key={s} value={s}>{SOURCE_LABELS[s] ?? s}</option>)}
          </select>
          <select value={sheet} onChange={(e) => setSheet(e.target.value)} aria-label="Filter by Excel file or Google Sheet"
            className="h-8 max-w-56 rounded-lg border border-line bg-surface px-2 text-sm">
            <option value="">Sheet: All leads</option>
            <option value={ANY_SHEET}>All Excel / Google Sheets</option>
            {(sheetList.data?.files ?? []).map((f) => <option key={f.key} value={f.key}>{f.label} ({f.count})</option>)}
          </select>
          {filtering ? (
            <Button variant="ghost" size="sm" onClick={() => { setSearch(""); setOwner(""); setSource(""); setSheet(""); }}>Clear</Button>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center gap-1.5 text-xs" aria-label="Pipeline totals">
            <span className="rounded-lg bg-blue-50 px-2.5 py-1 font-semibold text-blue-900 ring-1 ring-blue-200" title="Expected value of Leads, Demo and Quotation / Invoice">
              Open pipeline <b>{inr(openValue)}</b>
            </span>
            <span className="rounded-lg bg-teal-50 px-2.5 py-1 font-semibold text-teal-900 ring-1 ring-teal-200" title="Payment Done">
              Paid <b>{inr(paidValue)}</b>
            </span>
            <span className="rounded-lg bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-900 ring-1 ring-emerald-200" title="Customers and their won value">
              Won <b>{wonList.length}</b> · <b>{inr(sumOf(wonList))}</b>
            </span>
            <span className="rounded-lg bg-rose-50 px-2.5 py-1 font-semibold text-rose-900 ring-1 ring-rose-200">
              Lost <b>{lostList.length}</b>
            </span>
          </div>
          {pageButtons}
        </div>
        </div>
      ) : null}

      {board.data && board.data.total > 50_000 ? (
        <p className="text-xs font-medium text-amber-700">Showing the first 50,000 of {board.data.total.toLocaleString("en-IN")} leads.</p>
      ) : null}
      {board.data?.today_problem ? (
        <p className="text-xs font-medium text-amber-700">Today's leads could not be given out: {board.data.today_problem}</p>
      ) : today && today.ids.length < today.per_day ? (
        <p className="text-xs font-medium text-amber-700">
          {today.ids.length ? `Only ${today.ids.length} leads were free today.` : "No free leads are left to give out today."} More come as soon as new leads are added.
        </p>
      ) : null}
      {!canMove ? <p className="text-xs font-medium text-ink-2">Your role can view this board but not move cards.</p> : null}

      {board.loading && !board.data ? (
        <div className="grid grid-flow-col auto-cols-[minmax(235px,1fr)] gap-3 overflow-x-auto">
          {STAGES.map((s) => (
            <div key={s.key} className={`space-y-2.5 rounded-2xl no-glass !border-4 !bg-white p-3 ${s.border}`}>
              <Skeleton className="h-6 w-28 rounded-full" />
              {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
            </div>
          ))}
        </div>
      ) : (board.data?.data.length ?? 0) === 0 ? (
        <Card>
          <EmptyState
            icon={<GitBranch className="size-6" />}
            title="The board is empty"
            description="Leads appear here as soon as they are created, imported, or pushed in by an integration."
            action={<Link to="/crm/leads"><Button variant="outline" size="sm">Open Leads</Button></Link>}
          />
        </Card>
      ) : view === "list" ? (
        <PipelineList leads={flatLeads} stageFor={(l) => stageOf(l.status)} valueOf={dealValue} onCall={callFromList}
          mayRestore={mayRestore} onRestore={(lead) => void restore(lead)} busyId={movingId}
          onBulk={(list, channel) => setBulkSend({ leads: list, channel })} />
      ) : view === "calendar" ? (
        <PipelineCalendar leads={flatLeads} stageFor={(l) => stageOf(l.status)} whereFor={whereOf} />
      ) : (
        <div className="grid grid-flow-col auto-cols-[minmax(235px,1fr)] gap-3 overflow-x-auto pb-1" aria-label={`Sales pipeline, ${totalOnBoard} leads`}>
          {shownStages.map((stage) => {
            const items = shown.get(stage.key) ?? [];
            const columnValue = sumOf(items);
            const limit = limits[stage.key] ?? STEP;
            const Icon = stage.icon;
            return (
              <section
                key={stage.key}
                aria-label={`${stage.title}, ${items.length} leads`}
                onDragOver={(event) => {
                  if (!canMove || !dragLead.current) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (dropTarget !== stage.key) setDropTarget(stage.key);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropTarget((c) => (c === stage.key ? null : c));
                }}
                onDrop={(event) => drop(event, stage, items.length)}
                className={`flex h-[calc(100dvh-150px)] min-h-[380px] flex-col rounded-2xl no-glass !border-4 !bg-white p-2 transition ${stage.border} ${dropTarget === stage.key ? "ring-4 ring-brand-500/25" : ""}`}
              >
                <header className="mb-2 flex shrink-0 items-center gap-2 px-0.5">
                  <span className={`grid size-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white ${stage.tile}`}><Icon className="size-4" aria-hidden /></span>
                  <div className="min-w-0 flex-1">
                    <h2 className={`text-xs font-extrabold uppercase leading-tight ${stage.head}`} title={stage.title}>{stage.title}</h2>
                    <p className="truncate text-[11px] text-ink-2" title={columnValue > 0 ? `${stage.key === "customers" ? "Won" : "Expected"} value ${inr(columnValue)}` : undefined}>
                      {columnValue > 0 ? <b className="text-ink">{inrShort(columnValue)}</b> : stage.key === "leads" && today ? (onlyToday ? "Today's leads" : "All my leads") : stage.desc}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full bg-gradient-to-br px-2 py-0.5 text-xs font-black text-white ${stage.tile}`}>{items.length.toLocaleString("en-IN")}</span>
                </header>

                <div className="scroll-thin min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5"
                  onScroll={(e) => { scrolled[stage.key] = e.currentTarget.scrollTop; }}
                  ref={(el) => { if (el && !el.dataset.back) { el.dataset.back = "1"; el.scrollTop = scrolled[stage.key] ?? 0; } }}>
                  {items.slice(0, limit).map((lead, index) => (
                    <div key={lead.id} onDrop={(event) => drop(event, stage, index)}>
                      <LeadCard
                        lead={lead}
                        category={categories[lead.id]}
                        stage={stage}
                        movable={canMove && mayWorkLead(role, lead, user?.id ?? null)}
                        busy={movingId === lead.id}
                        dragging={draggingId === lead.id}
                        onDragStart={(event) => {
                          dragLead.current = lead;
                          setDraggingId(lead.id);
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", lead.id); // Firefox / Safari need data to start a drag
                        }}
                        onDragEnd={endDrag}
                        onNext={() => {
                          const target = STAGES.find((s) => s.key === stage.next);
                          if (target) moveTo(lead, target, 0);
                        }}
                        onLost={mayLose(lead) ? () => void markLost(lead) : undefined}
                        onRestore={mayRestore(lead) ? () => void restore(lead) : undefined}
                        onHover={(over) => {
                          if (over) hoverId.current = lead.id;
                          else if (hoverId.current === lead.id) hoverId.current = null;
                        }}
                        onDocType={(status) => void saveMove(lead, status, stage, fullIndex(stage.key, index))}
                        onDemoDate={() => openDemo(lead, null)}
                        where={stage.key === "demo" ? whereOf(lead) : null}
                        quotes={quotesByLead.get(lead.id)}
                        onQuote={quote.open}
                        onCall={() => void claimOnCall(role, lead).then((mine) => { if (mine) void board.refetch(); })}
                      />
                    </div>
                  ))}
                  {items.length > limit ? (
                    <button type="button" onClick={() => setLimits((v) => ({ ...v, [stage.key]: limit + STEP }))}
                      className="w-full rounded-lg border border-line bg-surface-2 py-1.5 text-xs font-bold text-ink-2 hover:text-ink">
                      Show more ({(items.length - limit).toLocaleString("en-IN")})
                    </button>
                  ) : null}
                  {items.length === 0 ? (
                    <p className="grid h-24 place-items-center rounded-xl border-2 border-dashed border-line text-xs font-medium text-ink-2">{filtering ? "No matching leads" : stage.key === "leads" && onlyToday ? "No leads for today" : "Drop lead here"}</p>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {bulkSend ? (
        <BulkSendModal
          channel={bulkSend.channel}
          people={leadPeople(bulkSend.leads)}
          companyId={bi.company?.id}
          senderName={bi.company?.company_name || "our company"}
          canWhatsApp={bi.canDo("whatsapp", "approve")}
          onClose={() => setBulkSend(null)}
          onDone={async (sentTo, channel, text) => { await logBulkOnLeads(sentTo, channel, text); }}
        />
      ) : null}

      <Modal
        open={Boolean(demo)}
        onClose={() => { if (!demoBusy) setDemo(null); }}
        title="Schedule demo"
        description={demo?.lead.full_name}
        size="sm"
        footer={
          <>
            {demo?.index !== null ? (
              <Button variant="secondary" size="sm" disabled={demoBusy} onClick={() => void saveDemo(false)}>Move without a date</Button>
            ) : null}
            <Button variant="primary" size="sm" loading={demoBusy} onClick={() => void saveDemo(true)}>Save demo</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Demo date and time" htmlFor="demo-at">
            <Input id="demo-at" data-autofocus type="datetime-local" value={demoAt} onChange={(e) => setDemoAt(e.target.value)} />
          </Field>
          <div>
            <p className="mb-1.5 text-sm font-semibold text-ink">How is the demo?</p>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="How is the demo">
              {([
                { mode: "in_person" as const, label: "In person", hint: "At a place", Icon: MapPin },
                { mode: "online" as const, label: "Through a meeting", hint: "Online link", Icon: Video },
              ]).map(({ mode, label, hint, Icon }) => (
                <button key={mode} type="button" role="radio" aria-checked={demoMode === mode}
                  onClick={() => { if (demoMode !== mode) { setDemoMode(mode); setDemoPlace(mode === "in_person" ? demo?.lead.location ?? "" : ""); } }}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left ${demoMode === mode ? "border-violet-500 bg-violet-50 ring-2 ring-violet-500/20" : "border-line hover:bg-surface-2"}`}>
                  <Icon className={`size-4 shrink-0 ${demoMode === mode ? "text-violet-700" : "text-ink-3"}`} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-ink">{label}</span>
                    <span className="block text-[11px] text-ink-3">{hint}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
          {demoMode === "in_person" ? (
            <Field label="Address of the place" htmlFor="demo-place">
              <textarea id="demo-place" rows={2} value={demoPlace} onChange={(e) => setDemoPlace(e.target.value)} maxLength={400}
                placeholder="e.g. Argus office, 12 MG Road, Chennai 600001"
                className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/12" />
            </Field>
          ) : demoMode === "online" ? (
            <Field label="Meeting link" htmlFor="demo-place" hint="Google Meet, Zoom, Teams…">
              <div className="relative">
                <Link2 className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
                <Input id="demo-place" type="url" value={demoPlace} onChange={(e) => setDemoPlace(e.target.value)} maxLength={400}
                  placeholder="https://meet.google.com/abc-defg-hij" className="pl-8" />
              </div>
            </Field>
          ) : null}
          <Field label="Note" htmlFor="demo-note" hint="It is also added to Follow-ups and the Calendar.">
            <Input id="demo-note" value={demoNote} onChange={(e) => setDemoNote(e.target.value)} placeholder="e.g. show the planning module" />
          </Field>
        </div>
      </Modal>
      {quote.popup}
    </div>
  );
}
