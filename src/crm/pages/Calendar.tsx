// Calendar: every follow-up (calls, meetings, demos, tasks…) on a month or week grid. It reads and writes the
// same follow-ups as the Follow-ups page and the lead timeline; nothing is stored separately.
import { useMemo, useState, type DragEvent } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Check, ChevronLeft, ChevronRight, ExternalLink, MapPin, Pencil, Plus, Video } from "lucide-react";
import { demoHref, demoLabel, parseDemo } from "../lib/demoWhere";
import { api, listOf } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, mayTouchFollowUp, PERMISSIONS } from "../lib/permissions";
import { FOLLOW_UP_TYPES, type FollowUp, type FollowUpType } from "../lib/types";
import {
  FOLLOW_UP_TYPE_COLORS,
  FOLLOW_UP_TYPE_LABELS,
  draftFromFollowUp,
  emptyFollowUpDraft,
  type FollowUpDraft,
} from "../lib/followUpTypes";
import { FollowUpEditor } from "../components/FollowUpEditor";
import { Modal } from "../components/ui/Modal";
import { PageHeader } from "../components/ui/pagebits";
import { Badge, Button, Card, ErrorState, Select, StatusBadge } from "../components/ui/primitives";
import { displayName, formatDateTime, formatTime } from "../lib/format";

type View = "month" | "week";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Monday of the week that holds d */
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const sameDay = (a: Date, b: Date) => dayKey(a) === dayKey(b);

interface ListPayload {
  data: FollowUp[];
  pagination: { page: number; pages: number; has_next: boolean };
}

export default function Calendar() {
  const { role, user } = useAuth();
  const toast = useToast();
  const [view, setView] = useState<View>("month");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [person, setPerson] = useState<string>(""); // "" everyone I can see, "me", or a user id
  const [type, setType] = useState<"" | FollowUpType>("");
  const [showDone, setShowDone] = useState(true);
  const [draft, setDraft] = useState<FollowUpDraft | null>(null);
  const [open, setOpen] = useState<FollowUp | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const canCreate = can(role, PERMISSIONS.FOLLOW_UP_CREATE);

  // the days on screen: 6 full weeks for a month, 7 days for a week
  const days = useMemo(() => {
    const first = view === "month" ? startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1)) : startOfWeek(anchor);
    return Array.from({ length: view === "month" ? 42 : 7 }, (_, i) => addDays(first, i));
  }, [view, anchor]);
  const rangeFrom = days[0];
  const rangeTo = addDays(days[days.length - 1], 1);

  const query = useMemo(
    () => ({
      from: rangeFrom.toISOString(),
      to: rangeTo.toISOString(),
      status: showDone ? ["pending", "completed"] : ["pending"],
      page_size: 500,
      ...(type ? { type } : undefined),
      ...(person ? { assigned_to: person === "me" ? user?.id : person } : undefined),
    }),
    [rangeFrom, rangeTo, showDone, type, person, user?.id],
  );
  const list = useAsync<FollowUp[]>(
    async (signal) => {
      // a busy month can hold more than one page
      const all: FollowUp[] = [];
      for (let page = 1; page <= 10; page++) {
        const r = await api.get<ListPayload>("/follow-ups", { ...query, page }, { signal });
        all.push(...r.data);
        if (!r.pagination.has_next) break;
      }
      return all;
    },
    [JSON.stringify(query)],
  );
  const members = useAsync<{ data: { user_id: string; profile?: { full_name?: string | null; email?: string | null } | null }[] }>(
    (signal) => api.get("/members", undefined, { signal }),
    [],
    { enabled: can(role, PERMISSIONS.FOLLOW_UP_UPDATE_ANY) },
  );

  const byDay = useMemo(() => {
    const map = new Map<string, FollowUp[]>();
    for (const f of list.data ?? []) {
      const k = dayKey(new Date(f.scheduled_at));
      map.set(k, [...(map.get(k) ?? []), f]);
    }
    for (const arr of map.values()) arr.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    return map;
  }, [list.data]);

  const today = startOfDay(new Date());
  const title =
    view === "month"
      ? anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" })
      : `${days[0].toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${days[6].toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;

  function move(step: number) {
    setAnchor((a) => (view === "month" ? new Date(a.getFullYear(), a.getMonth() + step, 1) : addDays(a, step * 7)));
  }

  function newOn(day: Date) {
    if (!canCreate) return;
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    setDraft(emptyFollowUpDraft(`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T10:00`));
  }

  async function complete(f: FollowUp) {
    try {
      await api.post(`/follow-ups/${f.id}/complete`);
      toast.success("Marked done", f.title);
      setOpen(null);
      await list.refetch();
    } catch (e) {
      toast.fromError(e, "Could not mark it done.");
    }
  }

  // drag a pending follow-up onto another day: same time of day, new date
  async function dropOn(day: Date, e: DragEvent) {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain") || dragging;
    setDragging(null);
    const f = (list.data ?? []).find((x) => x.id === id);
    if (!f) return;
    const old = new Date(f.scheduled_at);
    if (sameDay(old, day)) return;
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate(), old.getHours(), old.getMinutes());
    try {
      await api.post(`/follow-ups/${f.id}/reschedule`, { scheduled_at: next.toISOString() });
      toast.success("Moved", `${f.title} → ${formatDateTime(next.toISOString())}`);
      await list.refetch();
    } catch (err) {
      toast.fromError(err, "Could not move it.");
    }
  }

  const chip = (f: FollowUp, compact: boolean) => {
    const done = f.status === "completed";
    const overdue = !done && new Date(f.scheduled_at) < new Date();
    const movable = !done && mayTouchFollowUp(role, f, user?.id);
    const where = parseDemo(f.description).where;
    return (
      <button
        key={f.id}
        type="button"
        draggable={movable}
        onDragStart={(e) => { e.dataTransfer.setData("text/plain", f.id); setDragging(f.id); }}
        onDragEnd={() => setDragging(null)}
        onClick={(e) => { e.stopPropagation(); setOpen(f); }}
        title={`${formatTime(f.scheduled_at)} ${FOLLOW_UP_TYPE_LABELS[f.type]}: ${f.title} · ${f.lead?.full_name ?? ""}${where ? ` · ${demoLabel(where)}: ${where.place}` : ""}`}
        className={`flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[11px] leading-tight text-white ${FOLLOW_UP_TYPE_COLORS[f.type]} ${
          done ? "opacity-50 line-through" : ""
        } ${overdue ? "ring-2 ring-red-500 ring-offset-1" : ""} ${movable ? "cursor-grab" : ""}`}
      >
        <span className="shrink-0 font-semibold tabular-nums">{formatTime(f.scheduled_at)}</span>
        {where ? (where.mode === "online" ? <Video className="size-3 shrink-0" aria-label="Online meeting" /> : <MapPin className="size-3 shrink-0" aria-label="In person" />) : null}
        <span className="truncate">{compact ? f.lead?.full_name ?? f.title : `${f.title} · ${f.lead?.full_name ?? ""}`}</span>
      </button>
    );
  };

  const total = list.data?.length ?? 0;
  const pending = (list.data ?? []).filter((f) => f.status === "pending").length;

  return (
    <div className="w-full space-y-3">
      <PageHeader
        title="Calendar"
        subtitle={list.loading && !list.data ? "Loading…" : `${title} · ${pending} to do${showDone ? `, ${total - pending} done` : ""}`}
        actions={canCreate ? <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => newOn(today)}>New follow-up</Button> : null}
      />

      <Card>
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          <Button size="sm" onClick={() => setAnchor(startOfDay(new Date()))}>Today</Button>
          <Button size="sm" aria-label="Previous" icon={<ChevronLeft className="size-4" />} onClick={() => move(-1)} />
          <Button size="sm" aria-label="Next" icon={<ChevronRight className="size-4" />} onClick={() => move(1)} />
          <h2 className="font-display text-base font-bold text-ink">{title}</h2>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Select value={person} onChange={(e) => setPerson(e.target.value)} className="w-44" aria-label="Whose follow-ups">
              <option value="">Everyone I can see</option>
              <option value="me">Only mine</option>
              {(listOf(members.data)).filter((m) => m.user_id !== user?.id).map((m) => (
                <option key={m.user_id} value={m.user_id}>{displayName(m.profile ?? null)}</option>
              ))}
            </Select>
            <Select value={type} onChange={(e) => setType(e.target.value as "" | FollowUpType)} className="w-36" aria-label="Type">
              <option value="">All types</option>
              {FOLLOW_UP_TYPES.map((t) => <option key={t} value={t}>{FOLLOW_UP_TYPE_LABELS[t]}</option>)}
            </Select>
            <label className="flex items-center gap-1 text-xs text-ink-2">
              <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done
            </label>
            <div className="inline-flex rounded-xl border border-line bg-surface-2/70 p-1" role="group" aria-label="View">
              {(["month", "week"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  aria-pressed={view === v}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize ${view === v ? "bg-surface text-ink shadow-xs ring-1 ring-black/5" : "text-ink-3 hover:text-ink"}`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-3 border-t border-line/70 px-3 py-1.5 text-[11px] text-ink-3">
          {FOLLOW_UP_TYPES.map((t) => (
            <span key={t} className="flex items-center gap-1"><span className={`size-2.5 rounded-sm ${FOLLOW_UP_TYPE_COLORS[t]}`} />{FOLLOW_UP_TYPE_LABELS[t]}</span>
          ))}
          <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm ring-2 ring-red-500" />Overdue</span>
          <span className="ml-auto">Drag a follow-up to another day to move it. Click a day to add one.</span>
        </div>
      </Card>

      {list.error && !list.data ? (
        <ErrorState description={list.errorMessage ?? undefined} onRetry={() => void list.refetch()} />
      ) : (
        <Card className="overflow-hidden">
          <div className="grid grid-cols-7 border-b border-line bg-surface-2/60 text-center text-[11px] font-semibold uppercase tracking-wide text-ink-3">
            {(view === "week" ? days.map((d) => `${WEEKDAYS[(d.getDay() + 6) % 7]} ${d.getDate()}`) : WEEKDAYS).map((w) => (
              <div key={w} className="py-1.5">{w}</div>
            ))}
          </div>
          <div className={`grid grid-cols-7 ${list.loading ? "opacity-60" : ""}`}>
            {days.map((d) => {
              const items = byDay.get(dayKey(d)) ?? [];
              const inMonth = view === "week" || d.getMonth() === anchor.getMonth();
              const isToday = sameDay(d, today);
              const max = view === "month" ? 4 : 50;
              return (
                <div
                  key={dayKey(d)}
                  onClick={() => newOn(d)}
                  onDragOver={(e) => { if (dragging) e.preventDefault(); }}
                  onDrop={(e) => void dropOn(d, e)}
                  className={`group border-b border-r border-line/60 p-1 ${view === "month" ? "min-h-[110px]" : "min-h-[420px]"} ${
                    inMonth ? "bg-surface" : "bg-surface-2/40"
                  } ${canCreate ? "cursor-pointer hover:bg-brand-50/40" : ""} ${dragging ? "hover:bg-brand-100/60" : ""}`}
                >
                  <div className="mb-1 flex items-center justify-between">
                    <span
                      className={`flex size-6 items-center justify-center rounded-full text-xs font-semibold ${
                        isToday ? "bg-brand-600 text-white" : inMonth ? "text-ink" : "text-ink-3"
                      }`}
                    >
                      {d.getDate()}
                    </span>
                    {canCreate ? <Plus className="size-3.5 text-ink-3 opacity-0 group-hover:opacity-100" /> : null}
                  </div>
                  <div className="space-y-0.5">
                    {items.slice(0, max).map((f) => chip(f, view === "month"))}
                    {items.length > max ? (
                      <button
                        type="button"
                        className="w-full text-left text-[11px] font-semibold text-brand-700 hover:underline"
                        onClick={(e) => { e.stopPropagation(); setView("week"); setAnchor(d); }}
                      >
                        +{items.length - max} more
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* details of one follow-up */}
      <Modal
        open={open !== null}
        onClose={() => setOpen(null)}
        title={open?.title ?? ""}
        description={open ? `${FOLLOW_UP_TYPE_LABELS[open.type]} · ${formatDateTime(open.scheduled_at)}${open.duration_min ? ` · ${open.duration_min} min` : ""}` : undefined}
        footer={
          open ? (
            <>
              <Link to={`/crm/leads/${open.lead_id}`} className="mr-auto inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
                Open lead <ExternalLink className="size-3.5" />
              </Link>
              {open.status === "pending" && mayTouchFollowUp(role, open, user?.id) ? (
                <>
                  <Button icon={<Pencil className="size-4" />} onClick={() => { setDraft(draftFromFollowUp(open)); setOpen(null); }}>Edit</Button>
                  <Button variant="primary" icon={<Check className="size-4" />} onClick={() => void complete(open)}>Done</Button>
                </>
              ) : null}
            </>
          ) : null
        }
      >
        {open ? (
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-ink">{open.lead?.full_name ?? "Lead"}</span>
              {open.lead?.status ? <StatusBadge status={open.lead.status} /> : null}
              {open.status !== "pending" ? <Badge>{open.status === "completed" ? "Done" : "Cancelled"}</Badge> : null}
            </div>
            {open.lead?.organization ? <p className="text-ink-2">{open.lead.organization}</p> : null}
            {open.lead?.phone ? <p className="text-ink-2">Phone: <a className="text-brand-700 hover:underline" href={`tel:${open.lead.phone}`}>{open.lead.phone}</a></p> : null}
            {open.lead?.email ? <p className="text-ink-2">E-mail: <a className="text-brand-700 hover:underline" href={`mailto:${open.lead.email}`}>{open.lead.email}</a></p> : null}
            {(() => {
              const { where, note } = parseDemo(open.description);
              return (
                <>
                  {where ? (
                    <a href={demoHref(where)} target="_blank" rel="noreferrer"
                      className="flex items-start gap-2 rounded-lg border border-violet-200 bg-violet-50 p-2 text-violet-900 hover:border-violet-400">
                      {where.mode === "online" ? <Video className="mt-0.5 size-4 shrink-0" aria-hidden /> : <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />}
                      <span className="min-w-0">
                        <span className="block text-xs font-bold uppercase tracking-wide">{where.mode === "online" ? "Online meeting · join" : "In person · open in Maps"}</span>
                        <span className="block break-words">{where.place}</span>
                      </span>
                    </a>
                  ) : null}
                  {note ? <p className="whitespace-pre-wrap rounded-lg bg-surface-2 p-2 text-ink-2">{note}</p> : null}
                </>
              );
            })()}
            {open.completed_at ? <p className="text-xs text-ink-3">Done {formatDateTime(open.completed_at)}</p> : null}
          </div>
        ) : null}
      </Modal>

      {draft ? (
        <FollowUpEditor key={draft.id ?? `new-${draft.scheduled_at}`} initial={draft} onClose={() => setDraft(null)} onSaved={() => list.refetch()} />
      ) : null}

      {!list.loading && list.data && total === 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-ink-3">
          <CalendarDays className="size-3.5" /> Nothing scheduled in this {view}.{canCreate ? " Click a day to add a follow-up." : ""}
        </p>
      ) : null}
    </div>
  );
}
