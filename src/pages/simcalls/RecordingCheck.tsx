// SIM Calls: checks each connected phone's calls and, when calls are not being recorded,
// says so in plain words with the steps for that phone's brand.

import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, X } from 'lucide-react';
import { brandOf } from './CallDetail';

export interface CheckLine { id: string; user_id: string; device_model: string; active: boolean; last_sync_at: string | null }
export interface CheckCall { line_id: string; started_at: string; duration_sec: number; recording_path?: string; direction?: string }

/** A call this recent may still be uploading its recording, so it is not counted yet. */
const GRACE_MS = 15 * 60 * 1000;
/** Shorter calls are often not recorded by the phone at all. */
const MIN_TALK_SEC = 10;

export type Problem =
  | { kind: 'off'; line: CheckLine; missed: number }
  | { kind: 'stopped'; line: CheckLine; missed: number; lastAt: string }
  | { kind: 'partial'; line: CheckLine; missed: number; total: number }
  | { kind: 'silent'; line: CheckLine; since: string };

/** Answered calls without a recording, explained per phone. */
export function analyseRecording(lines: CheckLine[], calls: CheckCall[], now = Date.now()): Problem[] {
  const out: Problem[] = [];
  for (const line of lines.filter((l) => l.active)) {
    if (line.last_sync_at && now - Date.parse(line.last_sync_at) > 2 * 86400000) {
      out.push({ kind: 'silent', line, since: line.last_sync_at });
      continue;
    }
    const talked = calls
      .filter((c) => c.line_id === line.id && (c.direction === 'incoming' || c.direction === 'outgoing') && c.duration_sec >= MIN_TALK_SEC && now - Date.parse(c.started_at) > GRACE_MS)   // missed / rejected calls are never recorded
      .sort((a, b) => b.started_at.localeCompare(a.started_at));
    if (!talked.length) continue;
    const recorded = talked.filter((c) => c.recording_path);
    if (!recorded.length) { out.push({ kind: 'off', line, missed: talked.length }); continue; }
    // calls after the newest recording that have none: recording stopped
    const lastRec = recorded[0].started_at;
    const after = talked.filter((c) => c.started_at > lastRec && !c.recording_path).length;
    if (after >= 2) { out.push({ kind: 'stopped', line, missed: after, lastAt: lastRec }); continue; }
    const missed = talked.length - recorded.length;
    if (missed >= 2 && missed / talked.length >= 0.25) out.push({ kind: 'partial', line, missed, total: talked.length });
  }
  return out;
}

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function RecordingCheck({ problems, nameOf, mine }: { problems: Problem[]; nameOf: (id: string) => string; mine?: string | null }) {
  const [open, setOpen] = useState<string | null>(problems[0]?.line.id ?? null);
  const [hidden, setHidden] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(sessionStorage.getItem('sim-rec-check-hidden') || '[]')); } catch { return new Set(); }
  });
  const hide = (id: string) => {
    const next = new Set(hidden); next.add(id); setHidden(next);
    try { sessionStorage.setItem('sim-rec-check-hidden', JSON.stringify([...next])); } catch { /* not kept */ }
  };
  const shown = problems.filter((p) => !hidden.has(p.line.id));
  if (!shown.length) return null;

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/60 shadow-sm">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-amber-100">
        <AlertTriangle size={15} className="text-amber-600" />
        <span className="text-sm font-bold text-slate-800">Recording check</span>
        <span className="text-[11px] text-slate-500">{shown.length === 1 ? '1 phone needs attention' : `${shown.length} phones need attention`}</span>
      </div>
      <div className="divide-y divide-amber-100">
        {shown.map((p) => {
          const who = p.line.user_id === mine ? 'your phone' : `${nameOf(p.line.user_id)}'s phone`;
          const brand = brandOf(p.line.device_model);
          const phone = p.line.device_model ? ` (${p.line.device_model})` : '';
          const headline =
            p.kind === 'off' ? `Call recording is OFF on ${who}${phone}.`
            : p.kind === 'stopped' ? `Call recording stopped on ${who}${phone}.`
            : p.kind === 'partial' ? `Some calls on ${who}${phone} are not recorded.`
            : `${who[0].toUpperCase()}${who.slice(1)}${phone} has stopped sending calls.`;
          const detail =
            p.kind === 'off' ? `None of the last ${p.missed} answered call${p.missed === 1 ? '' : 's'} came with a recording.`
            : p.kind === 'stopped' ? `Recordings were coming until ${when(p.lastAt)}, but the ${p.missed} calls after that have none.`
            : p.kind === 'partial' ? `${p.missed} of ${p.total} answered calls have no recording. The phone is probably set to record only some numbers.`
            : `Nothing has come from it since ${when(p.since)}. Calls made on it are not being saved.`;
          const isOpen = open === p.line.id;
          return (
            <div key={p.line.id} className="px-3 py-2.5">
              <div className="flex items-start gap-2">
                <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${p.kind === 'partial' ? 'bg-amber-500' : 'bg-rose-500'}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-800">{headline}</div>
                  <div className="text-xs text-slate-600">{detail}</div>
                  <button type="button" onClick={() => setOpen(isOpen ? null : p.line.id)} className="mt-1 text-xs font-semibold text-indigo-700 flex items-center gap-1">
                    How to fix it on this phone {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                </div>
                <button type="button" onClick={() => hide(p.line.id)} title="Hide until next time" className="p-1 text-slate-400 hover:text-slate-600" aria-label="Hide"><X size={14} /></button>
              </div>
              {isOpen && (
                <div className="mt-2 ml-5 rounded-lg bg-white border border-amber-100 p-3 text-xs text-slate-700 space-y-2">
                  {p.kind === 'silent' ? (
                    <ol className="list-decimal pl-4 space-y-1">
                      <li>On that phone, open the <b>Argus</b> app and sign in.</li>
                      <li>Go to <b>CRM → Call Reports → Calls</b> and tap <b>Send now</b>.</li>
                      <li>In the phone's <b>Settings → Apps → Argus → Battery</b>, choose <b>Unrestricted</b> (or "Don't optimise") so the phone does not stop the app.</li>
                    </ol>
                  ) : (
                    <>
                      <div className="font-semibold text-slate-800">{brand.key === 'other' ? 'On the phone:' : `This is a ${brand.label.split(' (')[0]} phone. On it:`}</div>
                      <ol className="list-decimal pl-4 space-y-1">
                        {brand.steps.map((s) => <li key={s}>{s}</li>)}
                        {p.kind === 'partial' && <li><b>Choose all calls.</b> If only "Selected numbers" or "Numbers not in contacts" is on, calls with saved contacts are not recorded.</li>}
                        <li>Open the <b>Argus</b> app → <b>CRM → Call Reports → Calls</b>. If it asks, tap <b>Allow</b> so it can read the recordings.</li>
                        <li>Make a short test call (over 10 seconds) on the company SIM, then tap <b>Send now</b>. A recording should appear here within a minute.</li>
                      </ol>
                      <p className="text-[11px] text-slate-500">Let staff and customers know calls are recorded.</p>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
