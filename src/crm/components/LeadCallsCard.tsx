// Daily report: total leads, the leads called on the day, the leads never called, and who called them.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ContactRound } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { leadCalls, leadKey, type DayCall, type ReportLead } from "@/lib/simcalls/leadCalls";
import { Card } from "./ui/primitives";

interface Person { id: string; auth_user_id: string | null; full_name: string | null; email: string }

const PAGE = 1000;
const FEW = 10;
const minutes = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** The leads there were at the end of the day (deleted and archived ones are left out). */
async function leadsUntil(companyId: string, end: string): Promise<ReportLead[]> {
  const out: ReportLead[] = [];
  for (let at = 0; ; at += PAGE) {
    const { data, error } = await supabase.from("crm_leads").select("id, full_name, organization, phone, assigned_to")
      .eq("company_id", companyId).is("deleted_at", null).is("archived_at", null).lt("created_at", end).order("id").range(at, at + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as unknown as ReportLead[]));
    if ((data ?? []).length < PAGE) return out;
  }
}

/** Of these phone numbers, the ones a call was ever done with until the end of the day. */
async function everCalled(keys: string[], end: string): Promise<Set<string>> {
  const found = new Set<string>();
  const chunks: string[][] = [];
  for (let i = 0; i < keys.length; i += 150) chunks.push(keys.slice(i, i + 150));
  const one = async (part: string[]) => {
    for (let at = 0; ; at += PAGE) {
      const { data, error } = await supabase.from("sim_calls").select("number_key").in("number_key", part)
        .or("direction.eq.outgoing,and(direction.eq.incoming,duration_sec.gt.0)").lt("started_at", end).order("id").range(at, at + PAGE - 1);
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as unknown as { number_key: string }[]) found.add(r.number_key);
      if ((data ?? []).length < PAGE) return;
    }
  };
  for (let i = 0; i < chunks.length; i += 4) await Promise.all(chunks.slice(i, i + 4).map(one));
  return found;
}

export function LeadCallsCard({ companyId, end, calls, everyone, myId, myName }: {
  companyId: string;
  /** The end of the day (ISO). */
  end: string;
  calls: DayCall[];
  /** The report is of every caller, so "never called" can be known. */
  everyone: boolean;
  myId?: string;
  myName?: string;
}) {
  const [leads, setLeads] = useState<ReportLead[] | null>(null);
  const [never, setNever] = useState<number | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [err, setErr] = useState("");
  const [all, setAll] = useState(false);

  useEffect(() => {
    let off = false;
    setLeads(null); setNever(null); setErr(""); setAll(false);
    (async () => {
      const [list, users] = await Promise.all([leadsUntil(companyId, end), supabase.from("company_users").select("id, auth_user_id, full_name, email").limit(1000)]);
      if (off) return;
      setPeople((users.data ?? []) as unknown as Person[]);
      setLeads(list);
      if (!everyone) return;
      const keys = [...new Set(list.map(leadKey).filter(Boolean))];
      const done = await everCalled(keys, end);
      if (!off) setNever(list.filter((l) => leadKey(l) && !done.has(leadKey(l))).length);
    })().catch((e) => { if (!off) setErr(e instanceof Error ? e.message : String(e)); });
    return () => { off = true; };
  }, [companyId, end, everyone]);

  const { byId, bySignIn } = useMemo(() => ({
    byId: new Map(people.map((p) => [p.id, p])),
    bySignIn: new Map(people.filter((p) => p.auth_user_id).map((p) => [p.auth_user_id as string, p])),
  }), [people]);
  const r = useMemo(() => (leads ? leadCalls(leads, calls, (id) => byId.get(id)?.auth_user_id ?? undefined) : null), [leads, calls, byId]);
  const label = (p?: Person) => p?.full_name || p?.email || "";
  const nameOf = (id: string | null) => (id && (label(byId.get(id)) || (id === myId ? myName : ""))) || "Unknown caller";
  /** Who the lead is assigned to: green when that person made the call, amber when someone else did or nobody has it. */
  const assignedTo = (lead: ReportLead, callers: (string | null)[]) => {
    if (!lead.assigned_to) return { text: "Not assigned", tone: "bg-amber-50 text-amber-800" };
    const p = bySignIn.get(lead.assigned_to);
    return { text: `Assigned to ${label(p) || "another person"}`, tone: p && callers.includes(p.id) ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800" };
  };
  const shown = r ? (all ? r.lines : r.lines.slice(0, FEW)) : [];

  return (
    <Card className="overflow-hidden">
      <h2 className="flex items-center gap-1.5 border-b border-line px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-ink-3"><ContactRound className="size-4 text-brand-600" />Leads</h2>
      {err ? <p role="alert" className="px-4 py-3 text-sm text-rose-700">The leads could not be counted: {err}</p>
        : !r ? <p className="px-4 py-3 text-sm text-ink-3">Counting the leads…</p> : (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:grid-cols-4">
              {[
                { label: "Total leads", value: r.total, tone: "text-ink" },
                { label: "Called this day", value: r.called, tone: "text-brand-700" },
                { label: "Talked this day", value: r.talked, tone: "text-emerald-700" },
                ...(everyone ? [{ label: "Never called yet", value: never ?? "…", tone: "text-rose-600" }] : []),
              ].map((x) => (
                <div key={x.label}>
                  <dt className="text-xs font-semibold text-ink-3">{x.label}</dt>
                  <dd className={`font-display text-2xl font-extrabold ${x.tone}`}>{x.value}</dd>
                </div>
              ))}
            </dl>
            {r.lines.length === 0 ? <p className="px-4 py-3 text-sm text-ink-3">No lead was called on this day.</p> : (
              <div className="grid lg:grid-cols-[2fr_3fr] lg:divide-x lg:divide-line">
                <div>
                  <h3 className="px-4 pt-3 text-xs font-bold text-ink-3">Who called</h3>
                  <ul className="divide-y divide-line">
                    {r.callers.map((c) => (
                      <li key={c.user_id ?? "none"} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                        <span className="min-w-0"><span className="font-semibold text-ink">{nameOf(c.user_id)}</span><span className="block text-xs text-ink-3">{c.calls} call{c.calls === 1 ? "" : "s"} · talked to {c.talked} · {minutes(c.seconds)}</span></span>
                        <span className="whitespace-nowrap text-right font-bold text-brand-700">{c.leads} lead{c.leads === 1 ? "" : "s"}<span className="block text-xs font-semibold text-emerald-700">{c.assigned} assigned to them</span></span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="border-t border-line lg:border-t-0">
                  <h3 className="px-4 pt-3 text-xs font-bold text-ink-3">Leads called</h3>
                  <ul className="divide-y divide-line">
                    {shown.map((l) => {
                      const own = assignedTo(l.lead, l.callers);
                      return (
                      <li key={l.lead.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                        <span className="min-w-0">
                          <Link to={`/crm/leads/${l.lead.id}`} className="font-semibold text-ink hover:text-brand-700 hover:underline">{l.lead.full_name}</Link>
                          <span className="block text-xs text-ink-3">{[l.lead.phone, `called by ${l.callers.map(nameOf).join(", ")}`].filter(Boolean).join(" · ")}</span>
                          <span className={`mt-0.5 inline-block rounded px-1.5 py-px text-xs font-semibold ${own.tone}`}>{own.text}</span>
                        </span>
                        <span className="whitespace-nowrap text-right text-xs text-ink-2">{time(l.last)}<span className="block text-ink-3">{l.calls > 1 ? `${l.calls} calls · ` : ""}{l.seconds > 0 ? minutes(l.seconds) : "not answered"}</span></span>
                      </li>
                      );
                    })}
                  </ul>
                  {r.lines.length > FEW ? <button type="button" onClick={() => setAll(!all)} className="px-4 py-2 text-xs font-semibold text-brand-700 hover:underline print:hidden">{all ? "Show fewer" : `Show all ${r.lines.length}`}</button> : null}
                </div>
              </div>
            )}
            {r.noPhone > 0 ? <p className="border-t border-line px-4 py-2 text-xs text-ink-3">{r.noPhone} lead{r.noPhone === 1 ? " has" : "s have"} no phone number, so calls to {r.noPhone === 1 ? "it" : "them"} cannot be counted.</p> : null}
          </>
        )}
    </Card>
  );
}
