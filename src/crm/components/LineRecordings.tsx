// The call recording of one line of the daily report, played in place.
import { useState } from "react";
import { Loader2, Play, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { RecordedCall } from "@/lib/simcalls/reportCalls";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const length = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);

export function LineRecordings({ calls, who }: { calls: RecordedCall[]; who: string }) {
  const [open, setOpen] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  if (!calls.length) return null;

  const play = async (c: RecordedCall) => {
    if (busy) return;
    setBusy(c.id); setErr("");
    // a private link that works for an hour, only for people who may hear this call
    const { data, error } = await supabase.storage.from("sim-recordings").createSignedUrl(c.recording_path, 3600);
    setBusy("");
    if (error || !data?.signedUrl) { setOpen(null); setErr("The recording could not be opened."); return; }
    setOpen({ id: c.id, url: data.signedUrl });
  };

  return (
    <div className="flex flex-col gap-1.5 print:hidden sm:shrink-0 sm:items-end">
      {calls.map((c) => (open?.id === c.id ? (
        <div key={c.id} className="flex w-full items-center gap-1 sm:w-72">
          <audio src={open.url} controls autoPlay onPlay={(e) => document.querySelectorAll("audio").forEach((a) => { if (a !== e.currentTarget) a.pause(); })} className="h-9 min-w-0 flex-1" aria-label={`Recording of the call with ${who}`} onError={() => { setOpen(null); setErr("The recording could not be played."); }} />
          <button type="button" aria-label="Close recording" onClick={() => setOpen(null)} className="grid size-7 shrink-0 place-items-center rounded-full text-ink-3 hover:text-ink"><X className="size-4" /></button>
        </div>
      ) : (
        <button key={c.id} type="button" onClick={() => void play(c)} aria-label={`Play the call with ${who} at ${time(c.started_at)}`}
          className="inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-full bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100">
          {busy === c.id ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}{time(c.started_at)} · {length(c.duration_sec)}
        </button>
      )))}
      {err ? <p role="alert" className="text-[11px] text-rose-600">{err}</p> : null}
    </div>
  );
}
