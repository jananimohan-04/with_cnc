// CRM > Call Reports: what the tele-callers talked about on a day, short and easy to read.
// Only calls with a lead's phone number count.
// Made on the server from the SIM call transcripts (POST /api/simcalls/daily-report): recordings not yet turned into
// text are transcribed first, then the day is summed up. A report is made every night by itself, and again on request;
// today's report is refreshed when it is more than an hour old. Managers see every caller; others their own calls.
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, CalendarClock, ChevronLeft, ChevronRight, Clock, Flame, Lightbulb, Mic, PhoneCall, PhoneMissed,
  Printer, RefreshCw, Users,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { SIM_API } from "@/lib/simcalls/native";
import { recordingsOf, type RecordedCall } from "@/lib/simcalls/reportCalls";
import type { DayCall } from "@/lib/simcalls/leadCalls";
import { LeadCallsCard } from "../components/LeadCallsCard";
import { LineRecordings } from "../components/LineRecordings";
import { PageHeader } from "../components/ui/pagebits";
import { Button, Card, EmptyState, Skeleton } from "../components/ui/primitives";
import { useAuth as useBiAuth } from "@/contexts/AuthContext";
import { SimCallsPage } from "@/pages/simcalls/SimCallsPage";

interface CallerStat { name: string; calls: number; talked: number; minutes: number; missed: number; transcribed: number }
interface Report {
  date: string;
  stats: { calls: number; talked: number; missed: number; minutes: number; transcribed: number; recorded: number; callers: CallerStat[] };
  overview: string;
  callers: { name?: string; summary?: string }[];
  interested: { customer?: string; phone?: string; what?: string; caller?: string; call_id?: string }[];
  follow_ups: { customer?: string; phone?: string; when?: string; what?: string; caller?: string; call_id?: string }[];
  issues: string[];
  tips: string[];
  pending: number;
}
interface Reply { ok?: boolean; error?: string; report?: Report; generated_at?: string; everyone?: boolean; manager?: boolean }

const todayIst = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const shift = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const niceDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export default function CallReports() {
  const [date, setDate] = useState(todayIst);
  const [scope, setScope] = useState<"all" | "mine">("all");
  // The Calls page lives only here now (CRM > Call Reports > Calls), under the same Calls right as before.
  const bi = useBiAuth();
  const canSeeCalls = bi.permissions !== null && bi.canView("sim-calls");
  const [view, setView] = useState<"report" | "calls">("calls");
  const activeView = canSeeCalls ? view : "report";
  const [data, setData] = useState<Reply | null>(null);
  const [loading, setLoading] = useState(true);
  const [again, setAgain] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async (makeAgain: boolean) => {
    setErr("");
    if (makeAgain) setAgain(true); else setLoading(true);
    try {
      const { data: s } = await supabase.auth.getSession();
      const r = await fetch(`${SIM_API}/api/simcalls/daily-report`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.session?.access_token ?? ""}` },
        body: JSON.stringify({ date, scope, again: makeAgain }),
      });
      const j = (await r.json().catch(() => ({}))) as Reply;
      if (!r.ok || !j.ok) throw new Error(j.error || `The report could not be made (${r.status}).`);
      setData(j);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false); setAgain(false);
    }
  }, [date, scope]);
  useEffect(() => { if (activeView === "report") void load(false); }, [load, activeView]);

  // the calls of the day (the database gives only the ones this person may see): to play a recording beside each line
  // and to count the leads that were called
  const [dayCalls, setDayCalls] = useState<(DayCall & RecordedCall)[]>([]);
  const myId = bi.profile?.id;
  const dayStart = new Date(`${date}T00:00:00+05:30`).toISOString();
  const dayEnd = new Date(Date.parse(dayStart) + 86400000).toISOString();
  useEffect(() => {
    setDayCalls([]);
    if (activeView !== "report") return;
    let off = false;
    void (async () => {
      const all: (DayCall & RecordedCall)[] = [];
      for (let at = 0; ; at += 1000) {
        let q = supabase.from("sim_calls").select("id, number, user_id, direction, started_at, duration_sec, recording_path")
          .gte("started_at", dayStart).lt("started_at", dayEnd).order("started_at").order("id").range(at, at + 999);
        if (scope === "mine" && myId) q = q.eq("user_id", myId);
        const { data: rows } = await q;
        all.push(...((rows ?? []) as unknown as (DayCall & RecordedCall)[]));
        if ((rows ?? []).length < 1000) break;
      }
      if (!off) setDayCalls(all);
    })();
    return () => { off = true; };
  }, [activeView, dayStart, dayEnd, scope, myId, data?.generated_at]);
  const recorded = useMemo(() => dayCalls.filter((c) => c.recording_path), [dayCalls]);
  const companyId = bi.company?.id ?? bi.profile?.active_company_id ?? bi.profile?.company_id;

  const rep = data?.report;
  const st = rep?.stats;
  const isToday = date === todayIst();
  const summaryOf = (name: string) => rep?.callers.find((c) => (c.name || "").trim().toLowerCase() === name.trim().toLowerCase())?.summary;

  const leadsCard = companyId ? <LeadCallsCard companyId={companyId} end={dayEnd} calls={dayCalls} everyone={data?.everyone !== false && scope === "all"} myId={myId} myName={bi.profile?.full_name ?? undefined} /> : null;

  return (
    <div className="w-full space-y-3 print:space-y-2">
      <PageHeader
        title="Call Reports"
        subtitle="What the tele-callers talked about with the leads, every day"
        actions={(
          <div className="flex items-center gap-1.5 print:hidden">
            {canSeeCalls ? (
              <div className="inline-flex rounded-lg border border-line bg-surface-2/70 p-0.5" role="tablist" aria-label="Call Reports views">
                {([["calls", "Calls"], ["report", "Daily report"]] as const).map(([v, label]) => (
                  <button key={v} type="button" role="tab" aria-selected={activeView === v} onClick={() => setView(v)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${activeView === v ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"}`}>
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
            {activeView === "report" ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center rounded-lg border border-line bg-surface">
                  <button type="button" aria-label="Day before" onClick={() => setDate(shift(date, -1))} className="grid size-9 place-items-center text-ink-2 hover:text-ink"><ChevronLeft className="size-4" /></button>
                  <input type="date" value={date} max={todayIst()} onChange={(e) => e.target.value && setDate(e.target.value)} className="h-9 border-x border-line bg-transparent px-2 text-sm" aria-label="Day" />
                  <button type="button" aria-label="Next day" disabled={isToday} onClick={() => setDate(shift(date, 1))} className="grid size-9 place-items-center text-ink-2 hover:text-ink disabled:opacity-30"><ChevronRight className="size-4" /></button>
                </div>
                {data?.manager ? (
                  <div className="inline-flex rounded-lg border border-line bg-surface-2/70 p-0.5" role="group" aria-label="Whose calls">
                    {(["all", "mine"] as const).map((v) => (
                      <button key={v} type="button" onClick={() => setScope(v)} aria-pressed={scope === v}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-semibold ${scope === v ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"}`}>
                        {v === "all" ? "All callers" : "My calls"}
                      </button>
                    ))}
                  </div>
                ) : null}
                <Button variant="secondary" size="sm" loading={again} disabled={loading} onClick={() => void load(true)} icon={<RefreshCw className="size-4" />}>Make again</Button>
                <Button variant="secondary" size="sm" disabled={!rep} onClick={() => window.print()} icon={<Printer className="size-4" />}>Print</Button>
              </div>
            ) : null}
          </div>
        )}
      />
      {activeView === "calls" ? <SimCallsPage embedded /> : (<>
      <p className="text-sm font-semibold text-ink-2">
        {niceDate(date)}
        {data?.generated_at ? <span className="ml-2 text-xs font-normal text-ink-3">made {new Date(data.generated_at).toLocaleString("en-IN", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" })}{data.everyone === false ? " · your calls" : " · all callers"}</span> : null}
      </p>

      {err ? <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p> : null}
      {again ? <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">Turning the new recordings into text and writing the report… this can take up to a minute.</p> : null}

      {loading && !rep ? (
        <div className="grid gap-3 sm:grid-cols-3"><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
      ) : !rep ? null : st && st.calls === 0 ? (
        <>
          <Card><EmptyState icon={<PhoneCall className="size-6" />} title="No calls to leads on this day" description="Calls with a lead's phone number, made from the company SIM with the Argus app, show up here." /></Card>
          {leadsCard}
        </>
      ) : st ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              { label: "Calls to leads", value: st.calls, Icon: PhoneCall, tone: "text-brand-700" },
              { label: "Talked", value: st.talked, Icon: Users, tone: "text-emerald-700" },
              { label: "Missed", value: st.missed, Icon: PhoneMissed, tone: "text-rose-600" },
              { label: "Minutes talked", value: st.minutes, Icon: Clock, tone: "text-violet-700" },
              { label: "Turned into text", value: `${st.transcribed} / ${st.recorded}`, Icon: Mic, tone: "text-amber-700" },
            ].map(({ label, value, Icon, tone }) => (
              <Card key={label} className="px-3 py-2.5">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-3"><Icon className={`size-3.5 ${tone}`} />{label}</p>
                <p className={`mt-0.5 font-display text-2xl font-extrabold ${tone}`}>{value}</p>
              </Card>
            ))}
          </div>

          {rep.pending > 0 ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 print:hidden">
              {rep.pending} recording{rep.pending === 1 ? " is" : "s are"} still to be turned into text. Press <b>Make again</b> to add {rep.pending === 1 ? "it" : "them"} to the report.
            </p>
          ) : null}

          <Card className="p-4">
            <h2 className="mb-1 text-xs font-extrabold uppercase tracking-wide text-ink-3">The day in short</h2>
            <p className="text-[15px] leading-relaxed text-ink">{rep.overview}</p>
          </Card>

          {leadsCard}

          <Card className="overflow-hidden">
            <h2 className="border-b border-line px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-ink-3">Each tele-caller</h2>
            <div className="divide-y divide-line">
              {st.callers.map((c) => (
                <div key={c.name} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[200px_1fr]">
                  <div>
                    <p className="font-semibold text-ink">{c.name}</p>
                    <p className="text-[11px] text-ink-3">{c.calls} calls · {c.talked} talked · {c.missed} missed · {c.minutes} min</p>
                  </div>
                  <p className="text-sm text-ink-2">{summaryOf(c.name) || (c.transcribed ? "" : "No call turned into text yet.")}</p>
                </div>
              ))}
            </div>
          </Card>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card className="overflow-hidden">
              <h2 className="flex items-center gap-1.5 border-b border-line px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-ink-3"><Flame className="size-4 text-orange-500" />Interested customers</h2>
              {rep.interested.length ? (
                <ul className="divide-y divide-line">
                  {rep.interested.map((x, i) => (
                    <li key={`${date}-${i}`} className="flex flex-col gap-2 px-4 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                      <p className="font-semibold text-ink">{x.customer || "Customer"}{x.phone ? <span className="ml-1.5 text-xs font-normal text-ink-3">{x.phone}</span> : null}</p>
                      <p className="text-ink-2">{x.what}</p>
                      {x.caller ? <p className="text-[11px] text-ink-3">Talked to {x.caller}</p> : null}
                      </div>
                      <LineRecordings calls={recordingsOf(x, recorded)} who={x.customer || "the customer"} />
                    </li>
                  ))}
                </ul>
              ) : <p className="px-4 py-3 text-sm text-ink-3">Nobody showed clear interest in the calls with text.</p>}
            </Card>

            <Card className="overflow-hidden">
              <h2 className="flex items-center gap-1.5 border-b border-line px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-ink-3"><CalendarClock className="size-4 text-blue-600" />Follow-ups promised</h2>
              {rep.follow_ups.length ? (
                <ul className="divide-y divide-line">
                  {rep.follow_ups.map((x, i) => (
                    <li key={`${date}-${i}`} className="flex flex-col gap-2 px-4 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                      <p className="font-semibold text-ink">{x.customer || "Customer"}{x.when ? <span className="ml-1.5 rounded bg-blue-50 px-1.5 py-px text-[11px] font-semibold text-blue-700">{x.when}</span> : null}</p>
                      <p className="text-ink-2">{x.what}</p>
                      {x.caller || x.phone ? <p className="text-[11px] text-ink-3">{[x.caller, x.phone].filter(Boolean).join(" · ")}</p> : null}
                      </div>
                      <LineRecordings calls={recordingsOf(x, recorded)} who={x.customer || "the customer"} />
                    </li>
                  ))}
                </ul>
              ) : <p className="px-4 py-3 text-sm text-ink-3">No follow-up was promised.</p>}
            </Card>
          </div>

          {rep.issues.length || rep.tips.length ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {rep.issues.length ? (
                <Card className="p-4">
                  <h2 className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-ink-3"><AlertTriangle className="size-4 text-rose-500" />Problems heard</h2>
                  <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">{rep.issues.map((t, i) => <li key={i}>{t}</li>)}</ul>
                </Card>
              ) : null}
              {rep.tips.length ? (
                <Card className="p-4">
                  <h2 className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-ink-3"><Lightbulb className="size-4 text-amber-500" />For tomorrow</h2>
                  <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">{rep.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>
                </Card>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
      </>)}
    </div>
  );
}
