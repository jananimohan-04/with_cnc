import { useEffect, useState } from "react";
import { useAuth as useBiAuth } from "@/contexts/AuthContext";
import { simCallClick } from "@/lib/simcalls/placeCall";
import { claimOnCall } from "../lib/claim";
import { useAuth } from "../providers/AuthProvider";
import { CallDetail } from "@/pages/simcalls/CallDetail";
import { CalendarClock, FileText, Mail, MessageCircle, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, PlayCircle, StickyNote } from "lucide-react";
import { api } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useToast } from "../providers/ToastProvider";
import { FOLLOW_UP_TYPES, type Lead } from "../lib/types";
import { Button, Field, Input, Select, Textarea } from "./ui/primitives";
import { Modal } from "./ui/Modal";
import { CALL_OUTCOMES, whatsappNumber } from "../lib/contact";
import { formatRelative, fromLocalInputValue, toLocalInputValue } from "../lib/format";

/**
 * Lead page contact bar: Call, WhatsApp, E-mail, Add note and Schedule follow-up.
 * Every contact is recorded on the lead timeline through POST /leads/:id/contact
 * (before its database update it is kept as a note instead). Matching calls from
 * the BI SIM Calls module are listed read-only when the user may see them.
 */

type Channel = "call" | "whatsapp" | "email";

const TYPE_LABELS: Record<string, string> = {
  call: "Call",
  email: "E-mail",
  meeting: "Meeting",
  demo: "Demo",
  task: "Task",
  other: "Other",
};

interface SimCall {
  id: string;
  number: string;
  contact_name: string | null;
  direction: string;
  started_at: string;
  duration_sec: number | null;
  user_id?: string | null;
  recording_path?: string | null;
  transcript_at?: string | null;
}

/** A local date-time input value `days` from today at `hour`:00. */
function quickPick(days: number, hour: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return toLocalInputValue(d.toISOString());
}

function duration(sec: number | null): string {
  if (!sec) return "0s";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}m ${s}s` : `${s}s`;
}

export function LeadContactBar({
  lead,
  canLog,
  canFollowUp,
  onAddNote,
  onLogged,
}: {
  lead: Lead;
  /** The role may write notes / timeline entries (owner, admin, manager, salesperson). */
  canLog: boolean;
  canFollowUp: boolean;
  onAddNote: () => void;
  /** Refresh the timeline, notes and lead after something was recorded. */
  onLogged: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState<Channel | "follow_up" | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState("reached");
  const [note, setNote] = useState("");
  const [subject, setSubject] = useState("");
  const [nextAt, setNextAt] = useState("");
  const [fuType, setFuType] = useState("call");
  const [fuTitle, setFuTitle] = useState("");

  const phone = (lead.phone ?? "").trim();
  const email = (lead.email ?? "").trim();
  const name = lead.full_name || lead.organization || "there";
  const firstName = name.split(" ")[0];

  const sim = useAsync<SimCall[]>(
    (signal) => api.get<SimCall[]>(`/leads/${lead.id}/sim-calls`, undefined, { signal }),
    [lead.id, phone],
    { enabled: phone.replace(/\D/g, "").length >= 6 },
  );

  // A call made from here goes out through the company SIM (Android app) and is saved in Calls with its recording;
  // the phone sends it after the call, so the list is read again when the person comes back to this screen.
  const { profile } = useBiAuth();
  const { role } = useAuth();
  const [openCall, setOpenCall] = useState<SimCall | null>(null);
  const refetchSim = sim.refetch;
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible") void refetchSim(); };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => { document.removeEventListener("visibilitychange", again); window.removeEventListener("focus", again); };
  }, [refetchSim]);

  function start(channel: Channel | "follow_up") {
    setOutcome("reached");
    setNote(channel === "whatsapp" ? `Hi ${firstName}, ` : channel === "email" ? `Hi ${firstName},\n\n` : "");
    setSubject("");
    setNextAt("");
    setFuType("call");
    setFuTitle(`Follow up with ${name}`);
    setOpen(channel);
  }

  async function record(channel: Channel, extra: { outcome?: string; note?: string }) {
    if (!canLog) return;
    const res = await api.post<{ recorded_as: string; follow_up_booked: boolean }>(`/leads/${lead.id}/contact`, {
      channel,
      outcome: extra.outcome ?? null,
      note: extra.note?.trim() || null,
      next_follow_up_at: fromLocalInputValue(nextAt),
    });
    onLogged();
    return res;
  }

  async function saveCall() {
    setBusy(true);
    try {
      const res = await record("call", { outcome, note });
      toast.success(res?.follow_up_booked ? "Call logged and next follow-up booked" : "Call logged");
      setOpen(null);
    } catch (error) {
      toast.fromError(error, "Could not log the call.");
    } finally {
      setBusy(false);
    }
  }

  async function sendWhatsapp() {
    const text = note.trim();
    window.open(`https://wa.me/${whatsappNumber(phone)}${text ? `?text=${encodeURIComponent(text)}` : ""}`, "_blank", "noopener");
    setBusy(true);
    try {
      await record("whatsapp", { note: text });
      toast.success("WhatsApp opened and recorded on the timeline");
      setOpen(null);
    } catch (error) {
      toast.fromError(error, "WhatsApp opened, but it could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  async function sendEmail() {
    const params = new URLSearchParams();
    if (subject.trim()) params.set("subject", subject.trim());
    if (note.trim()) params.set("body", note.trim());
    const query = params.toString().replace(/\+/g, "%20");
    window.location.href = `mailto:${email}${query ? `?${query}` : ""}`;
    setBusy(true);
    try {
      await record("email", { note: [subject.trim() && `Subject: ${subject.trim()}`, note.trim()].filter(Boolean).join("\n") });
      toast.success("E-mail opened and recorded on the timeline");
      setOpen(null);
    } catch (error) {
      toast.fromError(error, "The e-mail opened, but it could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  async function saveFollowUp() {
    const at = fromLocalInputValue(nextAt);
    if (!at) {
      toast.error("Pick a date and time for the follow-up.");
      return;
    }
    setBusy(true);
    try {
      await api.post("/follow-ups", {
        lead_id: lead.id,
        type: fuType,
        title: fuTitle.trim() || `Follow up with ${name}`,
        description: note.trim() || null,
        scheduled_at: at,
      });
      toast.success("Follow-up scheduled");
      setOpen(null);
      onLogged();
    } catch (error) {
      toast.fromError(error, "Could not schedule the follow-up.");
    } finally {
      setBusy(false);
    }
  }

  const nextField = (
    <Field label="Next follow-up" htmlFor="contact-next" hint="Optional. Books a follow-up on this lead.">
      <Input id="contact-next" type="datetime-local" value={nextAt} onChange={(e) => setNextAt(e.target.value)} />
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {[
          { label: "Tomorrow 10 AM", value: quickPick(1, 10) },
          { label: "In 3 days", value: quickPick(3, 10) },
          { label: "Next week", value: quickPick(7, 10) },
        ].map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => setNextAt(q.value)}
            className="rounded-full border border-line px-2.5 py-0.5 text-[11px] font-semibold text-ink-2 hover:bg-surface-2"
          >
            {q.label}
          </button>
        ))}
      </div>
    </Field>
  );

  const simCalls = sim.data ?? [];

  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        {phone ? (
          <a
            href={`tel:${phone.replace(/[^\d+]/g, "")}`}
            onClick={(e) => {
              // a tele-caller calling a lead nobody owns takes it (the lead page then shows them as the owner)
              void claimOnCall(role, lead).then((mine) => { if (mine) onLogged(); });
              simCallClick(phone, () => { if (canLog) start("call"); })(e);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-brand-600 to-brand-700 px-3 text-xs font-semibold text-white shadow-sm hover:from-brand-700 hover:to-brand-800"
          >
            <Phone className="size-3.5" aria-hidden /> Call
          </a>
        ) : (
          <Button size="md" disabled title="Add a phone number to call this lead" icon={<Phone className="size-3.5" aria-hidden />}>
            Call
          </Button>
        )}
        <Button
          size="md"
          disabled={!phone}
          title={phone ? "Open WhatsApp with this number" : "Add a phone number first"}
          onClick={() => start("whatsapp")}
          icon={<MessageCircle className="size-3.5 text-emerald-600" aria-hidden />}
        >
          WhatsApp
        </Button>
        <Button
          size="md"
          disabled={!email}
          title={email ? "Write an e-mail in your mail app" : "Add an e-mail address first"}
          onClick={() => start("email")}
          icon={<Mail className="size-3.5" aria-hidden />}
        >
          E-mail
        </Button>
        {canLog ? (
          <Button size="md" onClick={onAddNote} icon={<StickyNote className="size-3.5" aria-hidden />}>
            Add note
          </Button>
        ) : null}
        {canFollowUp ? (
          <Button size="md" onClick={() => start("follow_up")} icon={<CalendarClock className="size-3.5" aria-hidden />}>
            Schedule follow-up
          </Button>
        ) : null}
        {phone && canLog ? (
          <button
            type="button"
            onClick={() => start("call")}
            className="text-[11px] font-semibold text-brand-600 hover:text-brand-700"
          >
            Log a call
          </button>
        ) : null}
        {simCalls.length > 0 ? (
          <span className="ml-auto text-[11px] text-ink-3">
            {simCalls.length} SIM call{simCalls.length === 1 ? "" : "s"} with this number
          </span>
        ) : null}
      </div>

      {simCalls.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5 border-t border-line pt-2">
          {simCalls.slice(0, 5).map((c) => {
            const Icon = c.direction === "incoming" ? PhoneIncoming : c.direction === "outgoing" ? PhoneOutgoing : PhoneMissed;
            const missed = !["incoming", "outgoing"].includes(c.direction);
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setOpenCall(c)}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ring-1 hover:ring-brand-400 ${
                    missed ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-surface-2 text-ink-2 ring-line"
                  }`}
                  title={`${new Date(c.started_at).toLocaleString()}. Open to play the recording and see the transcript`}
                >
                  <Icon className="size-3" aria-hidden />
                  {c.direction} · {formatRelative(c.started_at)}
                  {!missed ? ` · ${duration(c.duration_sec)}` : ""}
                  {c.recording_path ? <PlayCircle className="size-3 text-brand-600" aria-label="Recorded" /> : null}
                  {c.transcript_at ? <FileText className="size-3 text-emerald-600" aria-label="Transcribed" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {openCall ? (
        <CallDetail
          call={{ ...openCall, contact_name: openCall.contact_name ?? "", duration_sec: openCall.duration_sec ?? 0, user_id: openCall.user_id ?? null, recording_path: openCall.recording_path ?? "" }}
          title={lead.full_name || openCall.contact_name || openCall.number}
          who=""
          myId={profile?.id ?? null}
          onClose={() => { setOpenCall(null); void refetchSim(); }}
        />
      ) : null}

      {/* ------------------------------------------------------------ log a call */}
      <Modal
        open={open === "call"}
        onClose={() => setOpen(null)}
        title={`Log call with ${name}`}
        description={phone ? `Number: ${phone}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void saveCall()}>
              Save call
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Outcome">
            <div className="flex flex-wrap gap-1.5">
              {CALL_OUTCOMES.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => setOutcome(o.value)}
                  aria-pressed={outcome === o.value}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 transition ${
                    outcome === o.value ? "bg-brand-600 text-white ring-brand-600" : "bg-surface text-ink-2 ring-line hover:bg-surface-2"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="What was said" htmlFor="call-note" hint="Optional.">
            <Textarea id="call-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} className="min-h-20" />
          </Field>
          {nextField}
        </div>
      </Modal>

      {/* ------------------------------------------------------------ WhatsApp */}
      <Modal
        open={open === "whatsapp"}
        onClose={() => setOpen(null)}
        title={`WhatsApp ${name}`}
        description={`Opens WhatsApp for +${whatsappNumber(phone)} with this message; you press send there.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void sendWhatsapp()} icon={<MessageCircle className="size-3.5" aria-hidden />}>
              Open WhatsApp
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Message" htmlFor="wa-text">
            <Textarea id="wa-text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} className="min-h-24" />
          </Field>
          {canLog ? nextField : null}
        </div>
      </Modal>

      {/* ------------------------------------------------------------ e-mail */}
      <Modal
        open={open === "email"}
        onClose={() => setOpen(null)}
        title={`E-mail ${name}`}
        description={`Opens your mail app addressed to ${email}; you press send there.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void sendEmail()} icon={<Mail className="size-3.5" aria-hidden />}>
              Open mail app
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Subject" htmlFor="mail-subject">
            <Input id="mail-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
          </Field>
          <Field label="Message" htmlFor="mail-body">
            <Textarea id="mail-body" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1700} className="min-h-28" />
          </Field>
          {canLog ? nextField : null}
        </div>
      </Modal>

      {/* ------------------------------------------------------------ follow-up */}
      <Modal
        open={open === "follow_up"}
        onClose={() => setOpen(null)}
        title={`Schedule follow-up with ${name}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void saveFollowUp()}>
              Schedule
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Type" htmlFor="fu-type">
              <Select id="fu-type" value={fuType} onChange={(e) => setFuType(e.target.value)}>
                {FOLLOW_UP_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABELS[t] ?? t}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Title" htmlFor="fu-title">
              <Input id="fu-title" value={fuTitle} onChange={(e) => setFuTitle(e.target.value)} maxLength={300} />
            </Field>
          </div>
          <Field label="When" htmlFor="contact-next" required>
            <Input id="contact-next" type="datetime-local" value={nextAt} onChange={(e) => setNextAt(e.target.value)} />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {[
                { label: "Tomorrow 10 AM", value: quickPick(1, 10) },
                { label: "In 3 days", value: quickPick(3, 10) },
                { label: "Next week", value: quickPick(7, 10) },
              ].map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => setNextAt(q.value)}
                  className="rounded-full border border-line px-2.5 py-0.5 text-[11px] font-semibold text-ink-2 hover:bg-surface-2"
                >
                  {q.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Details" htmlFor="fu-note" hint="Optional.">
            <Textarea id="fu-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={5000} className="min-h-20" />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
