// My Day: what the signed-in person should do today — follow-ups due or overdue (done / move to tomorrow / call),
// new leads still to contact, open leads with no next step, and unread chats. Everything links to the real record.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import {
  AlarmClock,
  CalendarClock,
  CalendarPlus,
  Check,
  CheckCircle2,
  Contact,
  MessageCircle,
  MessagesSquare,
  Phone,
  PhoneCall,
  Plus,
  Sparkles,
  Trophy,
  UserPlus,
} from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useAuth } from "../providers/AuthProvider";
import { useToast } from "../providers/ToastProvider";
import { can, PERMISSIONS } from "../lib/permissions";
import { SOURCE_LABELS, type LeadSource, type LeadStatus } from "../lib/types";
import { whatsappNumber } from "../lib/contact";
import { StatCard } from "../components/ui/pagebits";
import { Button, Card, CardHeader, EmptyState, Skeleton, StatusBadge } from "../components/ui/primitives";
import { formatRelative } from "../lib/format";
import { ScoreChip, type LeadScore } from "../components/LeadInsights";

interface LeadLite {
  id: string;
  full_name: string;
  phone: string | null;
  email?: string | null;
  organization?: string | null;
  status: LeadStatus;
  source?: LeadSource;
  created_at?: string;
}
interface DayFollowUp {
  id: string;
  lead_id: string;
  type: string;
  title: string;
  description: string | null;
  scheduled_at: string;
  overdue: boolean;
  late_day: boolean;
  lead: LeadLite | null;
}
interface DayPayload {
  follow_ups: DayFollowUp[];
  new_leads: LeadLite[];
  no_follow_up: LeadLite[];
  stats: { overdue: number; due_today: number; done_today: number; calls_today: number; new_leads: number; open_leads: number; won_this_month: number };
}

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** Call and WhatsApp shortcuts for a lead's number. */
function QuickContact({ phone }: { phone: string | null }) {
  if (!phone) return null;
  return (
    <span className="flex shrink-0 items-center gap-1">
      <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} title={`Call ${phone}`} aria-label={`Call ${phone}`}
        className="rounded-md p-1.5 text-brand-600 hover:bg-brand-50"><Phone className="size-3.5" /></a>
      <a href={`https://wa.me/${whatsappNumber(phone)}`} target="_blank" rel="noopener noreferrer" title="WhatsApp" aria-label="WhatsApp"
        className="rounded-md p-1.5 text-emerald-600 hover:bg-emerald-50"><MessageCircle className="size-3.5" /></a>
    </span>
  );
}

export default function MyDay() {
  const { profile, user, role, currentCompany } = useAuth();
  const toast = useToast();
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setTopbarSlot(document.getElementById("crm-topbar-slot")); }, []);
  const dayStart = useMemo(() => new Date(new Date().setHours(0, 0, 0, 0)).toISOString(), []);
  const day = useAsync<DayPayload>((signal) => api.get("/my-day", { day_start: dayStart }, { signal }), [currentCompany?.id, dayStart]);
  const [busy, setBusy] = useState<string | null>(null);

  // unread chats waiting (Messenger / Instagram, and the Additional Channels when they are set up)
  const hot = useAsync<{ data: { lead: { id: string; full_name: string; organization: string | null; phone: string | null; status: LeadStatus }; score: LeadScore }[] }>(
    (signal) => api.get("/leads/hot", { mine: "true", limit: 8 }, { signal }),
    [currentCompany?.id],
  );
  const social = useAsync<{ data: { assigned_to: string | null; unread_count: number }[] }>(
    (signal) => api.get("/inbox/conversations", { unread: "true" }, { signal }),
    [currentCompany?.id],
    { enabled: can(role, PERMISSIONS.INBOX_READ) },
  );
  const channels = useAsync<{ conversations: { assigned_to: string | null }[] }>(
    (signal) => api.get("/additional/inbox", { filter: "unread" }, { signal }),
    [currentCompany?.id],
    { enabled: can(role, PERMISSIONS.INBOX_READ) },
  );
  const unreadChats =
    (social.data?.data ?? []).filter((c) => !c.assigned_to || c.assigned_to === user?.id).length +
    (channels.data?.conversations ?? []).filter((c) => !c.assigned_to || c.assigned_to === user?.id).length;

  async function complete(f: DayFollowUp) {
    setBusy(f.id);
    try {
      await api.post(`/follow-ups/${f.id}/complete`);
      toast.success("Done", f.title);
      await day.refetch();
    } catch (e) { toast.fromError(e, "Could not mark it done."); }
    finally { setBusy(null); }
  }

  async function tomorrow(f: DayFollowUp) {
    setBusy(f.id);
    try {
      const at = new Date(f.scheduled_at);
      const next = new Date();
      next.setDate(next.getDate() + 1);
      next.setHours(at.getHours() || 10, at.getMinutes(), 0, 0);
      await api.post(`/follow-ups/${f.id}/reschedule`, { scheduled_at: next.toISOString() });
      toast.success("Moved to tomorrow", f.title);
      await day.refetch();
    } catch (e) { toast.fromError(e, "Could not move it."); }
    finally { setBusy(null); }
  }

  const d = day.data;
  const s = d?.stats;
  const name = (profile?.full_name || user?.email || "").split(" ")[0];
  const overdue = (d?.follow_ups ?? []).filter((f) => f.overdue);
  const later = (d?.follow_ups ?? []).filter((f) => !f.overdue);

  return (
    <div className="w-full space-y-4 animate-in">
      {(() => {
        // greeting and New lead on one line in the top bar, before the bell (like the Dashboard and Leads)
        const titleLine = (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="min-w-0">
              <h1 className="truncate font-display text-lg font-extrabold text-ink">{`${greeting()}${name ? `, ${name}` : ""}`}</h1>
              <p className="truncate text-xs text-ink-3">{`${new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} — your list for today.`}</p>
            </div>
            {can(role, PERMISSIONS.LEAD_CREATE) ? (
              <Link to="/crm/leads?new=1" className="ml-auto shrink-0"><Button size="sm" variant="primary" icon={<Plus className="size-4" />}>New lead</Button></Link>
            ) : null}
          </div>
        );
        return topbarSlot ? createPortal(titleLine, topbarSlot) : titleLine;
      })()}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
        {!s ? Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />) : (
          <>
            <StatCard color={s.overdue ? "red" : "violet"} label="Overdue" value={s.overdue} hint="Follow-ups past their time" icon={<AlarmClock className="size-5" />} />
            <StatCard color="amber" label="Due today" value={s.due_today} hint="Follow-ups for today" icon={<CalendarClock className="size-5" />} />
            <StatCard color="emerald" label="Done today" value={s.done_today} hint="Follow-ups completed" icon={<CheckCircle2 className="size-5" />} />
            <StatCard color="blue" label="Calls today" value={s.calls_today} hint="Logged from lead pages" icon={<PhoneCall className="size-5" />} />
            <StatCard color="pink" label="New to contact" value={s.new_leads} hint="Assigned to you, not called" icon={<UserPlus className="size-5" />} />
            <StatCard color="cyan" label="My open leads" value={s.open_leads} hint="Not won or lost yet" icon={<Contact className="size-5" />} />
            <StatCard color="teal" label="Won this month" value={s.won_this_month} hint="Became customers" icon={<Trophy className="size-5" />} />
          </>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        {/* ------------------------------------------------------------ follow-ups */}
        <Card>
          <CardHeader title="Follow-ups to do" subtitle="Overdue first, then the rest of today"
            actions={<Link to="/crm/follow-ups" className="text-xs font-semibold text-brand-600 hover:underline">All follow-ups</Link>} />
          {!d ? (
            <div className="space-y-2 p-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
          ) : d.follow_ups.length === 0 ? (
            <EmptyState icon={<Sparkles className="size-6" />} title="Nothing due today" description="No follow-up is waiting. A good moment to call the new leads on the right." className="py-10" />
          ) : (
            <ul className="divide-y divide-line">
              {[...overdue, ...later].map((f) => (
                <li key={f.id} className={`flex flex-wrap items-center gap-3 px-4 py-2.5 ${f.overdue ? "bg-rose-50/50" : ""}`}>
                  <span className={`w-20 shrink-0 text-xs font-bold ${f.overdue ? "text-rose-600" : "text-ink-2"}`}>
                    {f.late_day ? dayLabel(f.scheduled_at) : time(f.scheduled_at)}
                    <span className="block text-[10px] font-semibold uppercase">{f.overdue ? "overdue" : f.type}</span>
                  </span>
                  <span className="min-w-[10rem] flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">{f.title}</span>
                    {f.lead ? (
                      <Link to={`/crm/leads/${f.lead.id}`} className="block truncate text-xs text-brand-700 hover:underline">
                        {f.lead.full_name}{f.lead.phone ? ` · ${f.lead.phone}` : ""}
                      </Link>
                    ) : null}
                    {f.description ? <span className="block truncate text-[11px] text-ink-3">{f.description}</span> : null}
                  </span>
                  <QuickContact phone={f.lead?.phone ?? null} />
                  <Button size="sm" variant="secondary" icon={<CalendarPlus className="size-3.5" />} loading={busy === f.id} onClick={() => void tomorrow(f)} title="Move to tomorrow">Tomorrow</Button>
                  <Button size="sm" variant="primary" icon={<Check className="size-3.5" />} loading={busy === f.id} onClick={() => void complete(f)}>Done</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-4">
          {/* ------------------------------------------------------------ unread chats */}
          {can(role, PERMISSIONS.INBOX_READ) ? (
            <Link to="/crm/inbox" className="block">
              <Card className={`flex items-center gap-3 px-4 py-3 transition hover:shadow-md ${unreadChats ? "ring-2 ring-brand-300" : ""}`}>
                <span className="flex size-10 items-center justify-center rounded-xl bg-brand-100 text-brand-700"><MessagesSquare className="size-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">{unreadChats ? `${unreadChats} unread chat${unreadChats === 1 ? "" : "s"}` : "No unread chats"}</span>
                  <span className="block text-xs text-ink-3">Yours or not yet assigned, on every platform</span>
                </span>
                <span className="text-xs font-semibold text-brand-600">Open Inbox</span>
              </Card>
            </Link>
          ) : null}

          {/* ------------------------------------------------------------ hot leads */}
          <Card>
            <CardHeader title="Hot leads" subtitle="Your open leads with the best score — work these first" />
            {hot.loading && !hot.data ? <div className="p-4"><Skeleton className="h-20 w-full" /></div> : hot.errorMessage ? (
              <p className="px-4 py-6 text-center text-xs text-rose-600">{hot.errorMessage}</p>
            ) : !hot.data?.data.length ? (
              <p className="px-4 py-6 text-center text-xs text-ink-3">No open leads assigned to you.</p>
            ) : (
              <ul className="divide-y divide-line">
                {hot.data.data.map(({ lead: l, score }) => (
                  <li key={l.id} className="flex items-center gap-2 px-4 py-2">
                    <Link to={`/crm/leads/${l.id}`} className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink hover:text-brand-700">{l.full_name}</span>
                      <span className="block truncate text-[11px] text-ink-3">{score.reasons.slice(0, 2).map((r) => r.label).join(" · ")}</span>
                    </Link>
                    <ScoreChip score={score} />
                    <QuickContact phone={l.phone} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* ------------------------------------------------------------ new leads */}
          <Card>
            <CardHeader title="New leads to contact" subtitle="Assigned to you and still New" />
            {!d ? <div className="p-4"><Skeleton className="h-20 w-full" /></div> : d.new_leads.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-ink-3">No new leads waiting for you.</p>
            ) : (
              <ul className="divide-y divide-line">
                {d.new_leads.map((l) => (
                  <li key={l.id} className="flex items-center gap-2 px-4 py-2">
                    <Link to={`/crm/leads/${l.id}`} className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink hover:text-brand-700">{l.full_name}</span>
                      <span className="block truncate text-[11px] text-ink-3">
                        {[l.phone, l.source ? SOURCE_LABELS[l.source] ?? l.source : null, l.created_at ? `added ${formatRelative(l.created_at)}` : null].filter(Boolean).join(" · ")}
                      </span>
                    </Link>
                    <QuickContact phone={l.phone} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* ------------------------------------------------------------ no next step */}
          <Card>
            <CardHeader title="No next follow-up" subtitle="Your open leads without a next step — oldest first" />
            {!d ? <div className="p-4"><Skeleton className="h-20 w-full" /></div> : d.no_follow_up.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-ink-3">Every open lead of yours has a next follow-up.</p>
            ) : (
              <ul className="divide-y divide-line">
                {d.no_follow_up.map((l) => (
                  <li key={l.id} className="flex items-center gap-2 px-4 py-2">
                    <Link to={`/crm/leads/${l.id}`} className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink hover:text-brand-700">{l.full_name}</span>
                      <span className="block truncate text-[11px] text-ink-3">{[l.phone, l.organization].filter(Boolean).join(" · ") || "No phone"}</span>
                    </Link>
                    <StatusBadge status={l.status} />
                    <QuickContact phone={l.phone} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
