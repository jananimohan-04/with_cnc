// SIM Calls: one call's details (recording, transcript, sharing with teammates) and the
// "how to switch on call recording" steps for each phone brand.

import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, FileText, Link2, Loader2, Share2, Trash2, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { SIM_API } from '@/lib/simcalls/native';

export interface DetailCall {
  id: string; number: string; contact_name: string; direction: string; started_at: string; duration_sec: number;
  user_id: string | null; recording_path?: string;
}
interface Share { id: string; shared_with: string; shared_by: string | null; note: string; created_at: string }
interface Person { id: string; full_name: string; email: string; can_open: boolean }

const fmtDur = (s: number) => { if (!s) return '0s'; const m = Math.floor(s / 60), r = s % 60; return m ? `${m}m ${r}s` : `${r}s`; };
const missingCol = (m: string) => /transcript|sim_call_shares|sim_share/i.test(m) && /(does not exist|schema cache|could not find)/i.test(m);
const SETUP_MSG = 'Transcripts and sharing are not set up yet. Ask your administrator to run the Calls transcripts update.';

export const callLink = (id: string) => `${window.location.origin}/crm/call-reports?call=${id}`;

export function CallDetail({ call, title, who, myId, onClose }: {
  call: DetailCall; title: string; who: string; myId: string | null; onClose: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [transcript, setTranscript] = useState('');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState('');
  // Language of the call: Tamil / Hindi go to the Indian-language service, Auto to the general one.
  const [lang, setLang] = useState<'auto' | 'ta' | 'hi'>(() => {
    try { const v = localStorage.getItem('sim-transcript-lang'); return v === 'ta' || v === 'hi' ? v : 'auto'; } catch { return 'auto'; }
  });
  const [waitMsg, setWaitMsg] = useState('');
  // the transcript in English (translated on first view, kept while this call is open)
  const [view, setView] = useState<'original' | 'english'>('original');
  const [english, setEnglish] = useState('');
  const [translating, setTranslating] = useState(false);
  const showView = async (v: 'original' | 'english') => {
    setView(v);
    if (v !== 'english' || english) return;
    setTranslating(true); setErr('');
    try {
      const { data: s } = await supabase.auth.getSession();
      const r = await fetch(`${SIM_API}/api/simcalls/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` },
        body: JSON.stringify({ callId: call.id }),
      });
      const j = await r.json().catch(() => ({})) as { ok?: boolean; error?: string; english?: string };
      if (!r.ok || !j.ok) throw new Error(j.error || `Could not translate the transcript (${r.status}).`);
      setEnglish(j.english ?? '');
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setView('original'); }
    finally { setTranslating(false); }
  };
  const pickLang = (v: 'auto' | 'ta' | 'hi') => { setLang(v); try { localStorage.setItem('sim-transcript-lang', v); } catch { /* not kept */ } };

  // recording link (5 minutes) + saved transcript
  useEffect(() => {
    let live = true;
    if (call.recording_path) {
      void supabase.storage.from('sim-recordings').createSignedUrl(call.recording_path, 300).then(({ data }) => { if (live) setUrl(data?.signedUrl ?? null); });
    }
    void supabase.from('sim_calls').select('transcript, transcript_summary').eq('id', call.id).maybeSingle().then(({ data, error }) => {
      if (!live) return;
      if (error) { if (!missingCol(error.message)) setErr(error.message); return; }
      const d = data as { transcript: string; transcript_summary: string } | null;
      setTranscript(d?.transcript ?? ''); setSummary(d?.transcript_summary ?? '');
    });
    return () => { live = false; };
  }, [call.id, call.recording_path]);

  const makeTranscript = async (again = false) => {
    setBusy(true); setErr(''); setWaitMsg('');
    try {
      const { data: s } = await supabase.auth.getSession();
      type Reply = { ok?: boolean; error?: string; transcript?: string; summary?: string; pending?: boolean; state?: string; job?: string; sig?: string };
      const ask = async (extra: Record<string, string> = {}) => {
        const r = await fetch(`${SIM_API}/api/simcalls/transcribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` },
          body: JSON.stringify({ callId: call.id, again, lang, ...extra }),
        });
        const j = await r.json().catch(() => ({})) as Reply;
        if (!r.ok || !j.ok) throw new Error(j.error || `Could not make the transcript (${r.status}).`);
        return j;
      };
      let j = await ask();
      // Tamil / Hindi: the Indian-language service works as a queued job, so keep asking. If it has not
      // finished in 2.5 minutes (its queue can be slow), use the quick service for this call instead.
      const t0 = Date.now();
      while (j.pending && j.job && j.sig) {
        const secs = Math.round((Date.now() - t0) / 1000);
        if (secs > 150) {
          setWaitMsg('The Tamil/Hindi service is busy, so the quick service is writing out this call instead…');
          j = await ask({ fallback: '1' });
          break;
        }
        const st = j.state === 'Running' ? 'being written out' : 'waiting in the queue';
        setWaitMsg(`Tamil/Hindi service: ${st} (${Math.floor(secs / 60)}m ${secs % 60}s). If it takes over 2½ minutes the quick service is used instead.`);
        await new Promise((ok) => setTimeout(ok, 5000));
        j = await ask({ job: j.job, sig: j.sig });
      }
      setTranscript(j.transcript ?? ''); setSummary(j.summary ?? '');
      setEnglish(''); setView('original');
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); setWaitMsg(''); }
  };

  const copy = async (what: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 1500); } catch { alert(text); }
  };

  return (
    <div className="fixed inset-0 z-[95] bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div className="no-glass w-full sm:max-w-2xl max-h-[92dvh] overflow-y-auto bg-white rounded-t-2xl sm:rounded-2xl shadow-xl pb-[env(safe-area-inset-bottom)]" style={{ backgroundColor: "#ffffff" }} onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 bg-white border-b border-slate-100 px-4 py-3 flex items-start gap-3" style={{ backgroundColor: "#ffffff" }}>
          <div className="min-w-0 flex-1">
            <div className="text-base font-bold text-slate-800 truncate">{title}</div>
            <div className="text-xs text-slate-500">{[call.contact_name ? call.number : '', new Date(call.started_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }), fmtDur(call.duration_sec), who].filter(Boolean).join(' · ')}</div>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400" aria-label="Close"><X size={18} /></button>
        </div>

        <div className="p-4 space-y-4">
          {call.recording_path ? (
            url ? <audio src={url} controls className="w-full h-10" /> : <div className="text-xs text-slate-400"><Loader2 size={14} className="inline animate-spin mr-1" />Opening the recording…</div>
          ) : <p className="text-xs text-slate-500">This call has no recording.</p>}

          {/* transcript */}
          <section className="rounded-xl border border-slate-200">
            <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-100">
              <FileText size={15} className="text-indigo-600" />
              <span className="text-sm font-bold text-slate-800">Transcript</span>
              <span className="flex-1" />
              {transcript && <button onClick={() => void copy('t', (summary ? `Summary\n${summary}\n\n` : '') + (view === 'english' && english ? `Transcript (English)\n${english}` : `Transcript\n${transcript}`))} className="h-7 px-2 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 flex items-center gap-1">{copied === 't' ? <Check size={12} /> : <Copy size={12} />}Copy</button>}
              {transcript && (
                <select value={lang} disabled={busy} onChange={(e) => pickLang(e.target.value as 'auto' | 'ta' | 'hi')} title="Language for Make again" className="h-7 rounded-lg border border-slate-200 bg-white px-1 text-[11px] font-semibold text-slate-600">
                  <option value="auto">Auto</option>
                  <option value="ta">Tamil</option>
                  <option value="hi">Hindi</option>
                </select>
              )}
              {transcript && <button disabled={busy} onClick={() => void makeTranscript(true)} className="h-7 px-2 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 disabled:opacity-60">Make again</button>}
            </div>
            <div className="p-3">
              {busy && <p className="text-xs text-slate-500"><Loader2 size={14} className="inline animate-spin mr-1" />{waitMsg || 'Listening to the recording and writing it out… (up to a minute for long calls)'}</p>}
              {!busy && !transcript && (
                call.recording_path
                  ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button onClick={() => void makeTranscript()} className="h-9 px-4 rounded-lg bg-indigo-600 text-white text-sm font-semibold flex items-center gap-2"><FileText size={15} />Make transcript</button>
                      <label className="flex items-center gap-1.5 text-xs text-slate-600">
                        Language
                        <select value={lang} onChange={(e) => pickLang(e.target.value as 'auto' | 'ta' | 'hi')} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700">
                          <option value="auto">Auto (English)</option>
                          <option value="ta">Tamil / Tamil + English</option>
                          <option value="hi">Hindi / Hindi + English</option>
                        </select>
                      </label>
                    </div>
                  )

                  : <p className="text-xs text-slate-400">A transcript can be made once the call has a recording.</p>
              )}
              {!busy && transcript && (
                <div className="space-y-3">
                  {summary && (
                    <div className="rounded-lg bg-indigo-50 border border-indigo-100 px-3 py-2">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-indigo-700 mb-1">Summary</div>
                      <div className="text-xs text-slate-700 whitespace-pre-wrap">{summary}</div>
                    </div>
                  )}
                  <div className="flex items-center gap-1">
                    {(['original', 'english'] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        disabled={translating}
                        onClick={() => void showView(v)}
                        className={`h-7 px-3 rounded-lg text-[11px] font-bold transition-colors ${view === v ? 'bg-indigo-600 text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                      >
                        {v === 'original' ? 'Original' : 'English'}
                      </button>
                    ))}
                    {translating && <span className="ml-1 text-[11px] text-slate-500"><Loader2 size={12} className="inline animate-spin mr-1" />Translating…</span>}
                  </div>
                  <div className="text-sm leading-relaxed text-slate-700 whitespace-pre-wrap max-h-72 overflow-y-auto">{view === 'english' && english ? english : transcript}</div>
                </div>
              )}
              {err && <p className="mt-2 text-xs text-rose-600">{missingCol(err) ? SETUP_MSG : err}</p>}
            </div>
          </section>

          <ShareBox call={call} myId={myId} onCopyLink={() => void copy('l', callLink(call.id))} linkCopied={copied === 'l'} />
        </div>
      </div>
    </div>
  );
}

/** Share a call with teammates of the same company (they find it under SIM Calls → Shared with me). */
function ShareBox({ call, myId, onCopyLink, linkCopied }: { call: DetailCall; myId: string | null; onCopyLink: () => void; linkCopied: boolean }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [problem, setProblem] = useState('');

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      supabase.rpc('sim_share_people', { p_call_id: call.id }),
      supabase.from('sim_call_shares').select('id, shared_with, shared_by, note, created_at').eq('call_id', call.id).order('created_at', { ascending: false }),
    ]);
    const e = p.error || s.error;
    if (e) { setProblem(missingCol(e.message) ? SETUP_MSG : e.message); setPeople([]); return; }
    setPeople((p.data ?? []) as Person[]); setShares((s.data ?? []) as Share[]);
  }, [call.id]);
  useEffect(() => { void load(); }, [load]);

  const nameOf = (id: string | null) => people?.find((x) => x.id === id)?.full_name ?? (id === myId ? 'You' : 'Someone');
  const already = new Set(shares.map((s) => s.shared_with));
  const list = (people ?? []).filter((x) => !already.has(x.id) && (!find.trim() || `${x.full_name} ${x.email}`.toLowerCase().includes(find.trim().toLowerCase())));

  const share = async () => {
    if (!pick.size) { setMsg('Choose who to share it with.'); return; }
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('sim_share_call', { p_call_id: call.id, p_user_ids: [...pick], p_note: note });
    setBusy(false);
    if (error) { setMsg(missingCol(error.message) ? SETUP_MSG : error.message); return; }
    setMsg(`Shared with ${pick.size} ${pick.size === 1 ? 'person' : 'people'}. They find it in Calls → Shared with me.`);
    setPick(new Set()); setNote(''); void load();
  };
  const unshare = async (s: Share) => {
    const { error } = await supabase.rpc('sim_unshare_call', { p_share_id: s.id });
    if (error) alert(error.message); else void load();
  };

  return (
    <section className="rounded-xl border border-slate-200">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-100">
        <Share2 size={15} className="text-emerald-600" />
        <span className="text-sm font-bold text-slate-800">Share with the team</span>
        <span className="flex-1" />
        <button onClick={onCopyLink} className="h-7 px-2 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 flex items-center gap-1">{linkCopied ? <Check size={12} /> : <Link2 size={12} />}Copy link</button>
      </div>
      <div className="p-3 space-y-3">
        {problem && <p className="text-xs text-amber-700">{problem}</p>}
        {people === null && <p className="text-xs text-slate-400"><Loader2 size={14} className="inline animate-spin mr-1" />Loading the team…</p>}
        {!!shares.length && (
          <div className="space-y-1">
            <div className="text-[11px] font-semibold text-slate-500">Shared with</div>
            {shares.map((s) => (
              <div key={s.id} className="flex items-center gap-2 text-xs rounded-lg bg-slate-50 px-2 py-1.5">
                <span className="font-semibold text-slate-700">{nameOf(s.shared_with)}</span>
                <span className="text-slate-400 truncate flex-1">{s.note ? `“${s.note}”` : ''} · by {nameOf(s.shared_by)}</span>
                {(s.shared_by === myId || s.shared_with === myId) && <button onClick={() => void unshare(s)} className="p-1 text-rose-500" aria-label="Remove"><Trash2 size={13} /></button>}
              </div>
            ))}
          </div>
        )}
        {people && !problem && (
          <>
            {people.length > 6 && <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a teammate" className="w-full h-9 rounded-lg border border-slate-300 px-3 text-sm" />}
            <div className="max-h-44 overflow-y-auto space-y-1">
              {!list.length && <p className="text-xs text-slate-400">{people.length ? 'Already shared with everyone found.' : 'No other active people in this company.'}</p>}
              {list.map((x) => (
                <label key={x.id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs cursor-pointer ${pick.has(x.id) ? 'bg-emerald-50' : 'hover:bg-slate-50'}`}>
                  <input type="checkbox" checked={pick.has(x.id)} onChange={() => setPick((old) => { const n = new Set(old); if (n.has(x.id)) n.delete(x.id); else n.add(x.id); return n; })} />
                  <span className="font-semibold text-slate-700">{x.full_name}</span>
                  <span className="text-slate-400 truncate flex-1">{x.email}</span>
                  {!x.can_open && <span className="text-[10px] text-amber-700 whitespace-nowrap">needs Calls access</span>}
                </label>
              ))}
            </div>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Note for them (optional), e.g. please follow up on the price" className="w-full h-9 rounded-lg border border-slate-300 px-3 text-sm" />
            <button disabled={busy || !pick.size} onClick={() => void share()} className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50 flex items-center gap-2">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Share2 size={15} />}Share{pick.size ? ` with ${pick.size}` : ''}
            </button>
          </>
        )}
        {msg && <p className="text-xs text-slate-600">{msg}</p>}
        <p className="text-[11px] text-slate-400">Only people in your company who are signed in to BI can open a shared call. The link works only for people it is shared with.</p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- call recording: status + steps per brand

const BRANDS: { key: string; label: string; match: RegExp; steps: string[] }[] = [
  { key: 'google', label: 'Google Phone app (Pixel, Motorola, Nokia, newer OnePlus / Realme / Oppo)', match: /google|pixel|motorola|moto|nokia|hmd/i, steps: [
    'Open the Phone app (the blue phone icon).',
    'Tap ⋮ (top right) → Settings → Call recording.',
    'Under "Always record", switch on "Numbers not in your contacts" and "Selected numbers" (add your customers), or the option for all calls if shown.',
    'This app keeps its recordings locked, so they cannot come to BI by themselves. After a call: Phone app → open the call → Share on the recording → Argus → pick the call → Save in BI.',
    'Oppo, Realme or OnePlus phone? To make it automatic, install "ODialer" (by ColorOS) from the Play Store, make it the default phone app and switch on "Auto record all calls".',
  ] },
  { key: 'samsung', label: 'Samsung', match: /samsung/i, steps: [
    'Open the Phone app.',
    'Tap ⋮ (top right) → Settings → Record calls.',
    'Switch on "Auto record calls" and choose "All calls".',
  ] },
  { key: 'xiaomi', label: 'Xiaomi / Redmi / POCO', match: /xiaomi|redmi|poco/i, steps: [
    'Open the Phone app.',
    'Tap ⋮ or the settings icon → Settings → Call recording.',
    'Switch on "Record calls automatically" and choose "All numbers".',
    'If your Phone app looks like Google\'s, follow the Google Phone app steps instead.',
  ] },
  { key: 'oppo', label: 'Oppo / Realme / OnePlus (older phones)', match: /oppo|realme|oneplus/i, steps: [
    'Open the Phone app.',
    'Tap ⋮ → Settings → Call recording (or Auto call recording).',
    'Switch on "Auto record all calls" (or "Record all calls").',
    'If you see Google\'s Phone app: its recordings are locked and cannot come to BI by themselves. Install "ODialer" (by ColorOS) from the Play Store, make it the default phone app, then do the steps above in it.',
  ] },
  { key: 'vivo', label: 'Vivo / iQOO', match: /vivo|iqoo/i, steps: [
    'Open the Phone app.',
    'Tap the settings icon (or ⋮) → Call recording.',
    'Switch on "Auto record calls" and choose "All calls".',
  ] },
  { key: 'other', label: 'Other phones', match: /$^/, steps: [
    'Open the Phone app → Settings.',
    'Find "Call recording" (sometimes under "Advanced" or "More settings").',
    'Switch on automatic recording for all calls.',
  ] },
];

/** The phone brand for a model name ("Other phones" when unknown), with its recording steps. */
export function brandOf(deviceModel?: string | null): { key: string; label: string; steps: string[] } {
  return BRANDS.find((b) => deviceModel && b.match.test(deviceModel)) ?? BRANDS[BRANDS.length - 1];
}

/** Steps to switch on call recording; the brand of this phone (if known) opens first. */
export function RecordingSteps({ deviceModel, dialer }: { deviceModel?: string; dialer?: string }) {
  const mine = dialer === 'com.google.android.dialer' ? BRANDS[0] : BRANDS.find((b) => deviceModel && b.match.test(deviceModel));
  const [open, setOpen] = useState<string>(mine?.key ?? '');
  return (
    <div className="space-y-1.5">
      <ol className="text-[11px] text-slate-600 list-decimal pl-4 space-y-0.5">
        <li>Allow Argus to read audio files (the <b>Allow</b> button above, or phone <b>Settings → Apps → Argus Business Intelligence → Permissions → Music and audio</b>).</li>
        <li>Switch on automatic call recording in your phone's dialer (steps for your phone below).</li>
        <li>Make a test call of at least 10 seconds on the company SIM, open Argus and tap <b>Send now</b>. The status turns green.</li>
      </ol>
      {BRANDS.map((b) => (
        <div key={b.key} className={`rounded-lg border ${open === b.key ? 'border-indigo-200 bg-indigo-50/50' : 'border-slate-200'}`}>
          <button type="button" onClick={() => setOpen(open === b.key ? '' : b.key)} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[11px] font-semibold text-slate-700">
            <span className="flex-1">{b.label}{mine?.key === b.key ? ' · this phone' : ''}</span>{open === b.key ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          {open === b.key && (
            <ol className="px-2.5 pb-2 pl-7 text-[11px] text-slate-600 list-decimal space-y-0.5">{b.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          )}
        </div>
      ))}
      <p className="text-[10px] text-slate-400">Let staff and customers know calls are recorded.</p>
    </div>
  );
}

export type RecState = 'off' | 'waiting' | 'on';
export const REC_BADGE: Record<RecState, { label: string; cls: string; dot: string }> = {
  on: { label: 'Recording connected', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  waiting: { label: 'Recording not coming yet', cls: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500' },
  off: { label: 'Recording not connected', cls: 'bg-rose-50 text-rose-700 border-rose-200', dot: 'bg-rose-500' },
};

