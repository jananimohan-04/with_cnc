// CRM > Call Reports > Calls: calls made and received on company SIMs, copied from the staff's Android phones.
// This page comes only inside CRM Call Reports; the old /sim-calls link redirects there.
// On the Android app the top card shows this phone's company SIM (send now, change SIM, call a number through it).
// Everyone sees their own calls; people with Approve on SIM Calls (and admins) see the whole company.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, FileText, Loader2, Mic, Phone, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, Play, RefreshCw, Search, Share2, Smartphone, Square, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { exportCsv } from '@/lib/reportExport';
import { missingSimTable, SIM_API, simCallsAvailable, simNative, simTitle, type SimStatus } from '@/lib/simcalls/native';
import { callTotals, numberKey, onePerNumber } from '@/lib/simcalls/callCounts';
import { SIM_SYNCED_EVENT, SimSetup } from './SimSetup';
import { CallDetail, REC_BADGE, RecordingSteps, type RecState } from './CallDetail';
import { analyseRecording, RecordingCheck } from './RecordingCheck';

interface SimLine { id: string; user_id: string; device_id: string; device_model: string; sim_slot: number; carrier: string; sim_label: string; phone_number: string; active: boolean; last_sync_at: string | null; created_at: string }
interface SimCall { id: string; line_id: string; user_id: string | null; number: string; contact_name: string; direction: string; started_at: string; duration_sec: number; recording_path?: string; transcript_at?: string | null }
interface SharedRow { call_id: string; shared_by: string | null; note: string; created_at: string }
interface SimSettings { save_recordings: boolean; recording_days: number }
const CALL_COLS = 'id, line_id, user_id, number, contact_name, direction, started_at, duration_sec';

/** ▶ plays a call recording through a 5-minute private link (only people who can see the call get one). */
function PlayRecording({ path, playing, onPlay }: { path: string; playing: boolean; onPlay: (url: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    if (playing) { onPlay(null); return; }
    setBusy(true);
    const { data, error } = await supabase.storage.from('sim-recordings').createSignedUrl(path, 300);
    setBusy(false);
    if (error || !data?.signedUrl) { alert('Could not open the recording: ' + (error?.message ?? 'not found')); return; }
    onPlay(data.signedUrl);
  };
  return (
    <button onClick={() => void open()} className={`p-2 rounded-full shrink-0 ${playing ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700'}`} aria-label={playing ? 'Close recording' : 'Play recording'}>
      {busy ? <Loader2 size={14} className="animate-spin" /> : playing ? <Square size={14} /> : <Play size={14} />}
    </button>
  );
}

const DIR: Record<string, { label: string; cls: string; Icon: typeof Phone }> = {
  incoming: { label: 'Incoming', cls: 'bg-emerald-50 text-emerald-700', Icon: PhoneIncoming },
  outgoing: { label: 'Outgoing', cls: 'bg-sky-50 text-sky-700', Icon: PhoneOutgoing },
  missed:   { label: 'Missed', cls: 'bg-rose-50 text-rose-700', Icon: PhoneMissed },
  rejected: { label: 'Rejected', cls: 'bg-amber-50 text-amber-700', Icon: PhoneOff },
  blocked:  { label: 'Blocked', cls: 'bg-slate-100 text-slate-600', Icon: PhoneOff },
  unknown:  { label: 'Other', cls: 'bg-slate-100 text-slate-600', Icon: Phone },
};
const RANGES = [{ k: 'today', label: 'Today', days: 0 }, { k: '7', label: '7 days', days: 7 }, { k: '30', label: '30 days', days: 30 }, { k: '90', label: '90 days', days: 90 }] as const;

const fmtDur = (s: number) => { if (!s) return '0s'; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return h ? `${h}h ${m}m` : m ? `${m}m ${r}s` : `${r}s`; };
const fmtTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const ago = (ms: number) => { if (!ms) return 'not yet'; const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(ms).toLocaleDateString('en-IN'); };
// recordings the transcript services can read (the server checks again)
const AUTO_EXT = /.(m4a|mp3|mp4|wav|ogg|webm|mpeg|mpga|flac|oga|aac|opus)$/i;
const AUTO_KEY = 'sim-auto-transcribed';   // calls already tried on this browser (a failure is not tried again)
const fromOf = (k: string) => { const d = new Date(); d.setHours(0, 0, 0, 0); const r = RANGES.find((x) => x.k === k); if (r && r.days) d.setDate(d.getDate() - r.days + 1); return d.toISOString(); };

export function SimCallsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { canDo, profile, isSuperAdmin } = useAuth();
  const canExport = canDo('sim-calls', 'export');
  const [isManager, setIsManager] = useState(false);
  const [range, setRange] = useState<string>('7');
  const [calls, setCalls] = useState<SimCall[]>([]);
  const [lines, setLines] = useState<SimLine[]>([]);
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [dir, setDir] = useState('');
  const [person, setPerson] = useState('');
  const [kept, setKept] = useState<'' | 'recorded' | 'transcript' | 'none'>('');   // recorded calls, calls with a transcript, calls without a recording
  const [unique, setUnique] = useState(false);   // one row per phone number, and the boxes count numbers
  const [tab, setTab] = useState<'calls' | 'shared' | 'phones' | 'recording'>('calls');
  const [detail, setDetail] = useState<SimCall | null>(null);
  const [shared, setShared] = useState<SharedRow[]>([]);
  const [sharedCalls, setSharedCalls] = useState<Map<string, SimCall>>(new Map());
  const [recHelp, setRecHelp] = useState(false);
  const [play, setPlay] = useState<{ id: string; url: string } | null>(null);
  const [settings, setSettings] = useState<SimSettings | null>(null);   // null = recordings not set up yet
  const [savingSet, setSavingSet] = useState(false);

  const load = useCallback(async () => {
    setErr('');
    const [c, l, p, m] = await Promise.all([
      (async () => {
        const q = (cols: string) => supabase.from('sim_calls').select(cols).gte('started_at', fromOf(range)).order('started_at', { ascending: false }).limit(3000);
        const full = await q(CALL_COLS + ', recording_path, transcript_at');
        if (!full.error || !/transcript_at/.test(full.error.message)) return full;
        // before the transcripts update (20261206000000) / recordings update (20261130000000) the columns do not exist yet
        const withRec = await q(CALL_COLS + ', recording_path');
        return withRec.error && /recording_path/.test(withRec.error.message) ? q(CALL_COLS) : withRec;
      })(),
      supabase.from('sim_lines').select('id, user_id, device_id, device_model, sim_slot, carrier, sim_label, phone_number, active, last_sync_at, created_at').order('created_at', { ascending: false }).limit(500),
      supabase.from('company_users').select('id, full_name, email').limit(2000),
      supabase.rpc('sim_is_manager'),
    ]);
    const e = c.error || l.error;
    if (e) setErr(missingSimTable(e.message) ? 'Calls is not set up in the database yet. Ask your administrator to run the Calls update.' : e.message);
    setCalls((c.data ?? []) as unknown as SimCall[]);
    const st = await supabase.from('sim_settings').select('save_recordings, recording_days').maybeSingle();
    setSettings(st.error ? null : ((st.data as SimSettings | null) ?? { save_recordings: true, recording_days: 90 }));
    setLines((l.data ?? []) as SimLine[]);
    setPeople(new Map(((p.data ?? []) as { id: string; full_name: string | null; email: string }[]).map((u) => [u.id, u.full_name || u.email])));
    setIsManager(m.data === true);
    // calls teammates shared with me
    if (profile?.id) {
      const sh = await supabase.from('sim_call_shares').select('call_id, shared_by, note, created_at').eq('shared_with', profile.id).order('created_at', { ascending: false }).limit(500);
      const list = sh.error ? [] : ((sh.data ?? []) as SharedRow[]);
      setShared(list);
      if (list.length) {
        const sc = await supabase.from('sim_calls').select(CALL_COLS + ', recording_path, transcript_at').in('id', list.map((x) => x.call_id));
        setSharedCalls(new Map(((sc.data ?? []) as unknown as SimCall[]).map((x) => [x.id, x])));
      } else setSharedCalls(new Map());
    }
    setLoading(false);
  }, [range, profile?.id]);

  useEffect(() => { setLoading(true); void load(); }, [load]);

  // Saved transcripts, shown in full as a paragraph beside each recorded call (fetched for the calls on screen).
  const [texts, setTexts] = useState<Map<string, CallText>>(new Map());
  const putText = (id: string, t: CallText) => setTexts((old) => new Map(old).set(id, t));

  // Recorded calls without a transcript are written out by themselves, one at a time, while this page is open.
  const [autoId, setAutoId] = useState<string | null>(null);
  const [autoLeft, setAutoLeft] = useState(0);
  const autoRun = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (loading || autoRun.current || !settings) return;
    let tried: string[] = [];
    try { tried = JSON.parse(localStorage.getItem(AUTO_KEY) || '[]') as string[]; } catch { tried = []; }
    const todo = calls.filter((c) => c.recording_path && !c.transcript_at && AUTO_EXT.test(c.recording_path) && !tried.includes(c.id));
    if (!todo.length) return;
    autoRun.current = true;
    void (async () => {
      for (let i = 0; i < todo.length && alive.current; i++) {
        const c = todo[i];
        setAutoId(c.id); setAutoLeft(todo.length - i);
        let stop = false;
        try {
          const { data: s } = await supabase.auth.getSession();
          const r = await fetch(`${SIM_API}/api/simcalls/transcribe`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` },
            body: JSON.stringify({ callId: c.id, lang: 'auto' }),
          });
          const j = await r.json().catch(() => ({})) as { ok?: boolean; error?: string; pending?: boolean; transcript?: string; summary?: string };
          // busy or switched off: stop for now and try this call again later
          if (r.status === 429 || r.status === 503 || r.status === 401 || /too many|credits/i.test(j.error ?? '')) stop = true;
          else {
            tried.push(c.id);
            try { localStorage.setItem(AUTO_KEY, JSON.stringify(tried.slice(-3000))); } catch { /* not kept */ }
            if (r.ok && j.ok && !j.pending) {
              setCalls((old) => old.map((x) => (x.id === c.id ? { ...x, transcript_at: new Date().toISOString() } : x)));
              if (j.transcript) putText(c.id, { t: j.transcript });
            }
          }
        } catch { stop = true; }
        if (stop) break;
        await new Promise((ok) => setTimeout(ok, 3000));
      }
      setAutoId(null); setAutoLeft(0);
      autoRun.current = false;
    })();
  }, [loading, calls, settings]);

  const deleteCall = async (c: SimCall) => {
    if (!isSuperAdmin) return;
    if (!confirm(`Delete the call with ${c.contact_name || c.number || 'a private number'} on ${fmtTime(c.started_at)}?

Its recording, transcript and shares are deleted too. This cannot be undone.`)) return;
    try {
      const { data: s } = await supabase.auth.getSession();
      const r = await fetch(`${SIM_API}/api/simcalls/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` },
        body: JSON.stringify({ callId: c.id }),
      });
      const j = await r.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!r.ok || !j.ok) throw new Error(j.error || `Could not delete the call (${r.status}).`);
      setCalls((old) => old.filter((x) => x.id !== c.id));
      if (play?.id === c.id) setPlay(null);
      if (detail?.id === c.id) setDetail(null);
    } catch (e) { alert(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { const f = () => void load(); window.addEventListener(SIM_SYNCED_EVENT, f); return () => window.removeEventListener(SIM_SYNCED_EVENT, f); }, [load]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('call');
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
    void supabase.from('sim_calls').select(CALL_COLS + ', recording_path').eq('id', id).maybeSingle().then(({ data }) => {
      if (data) setDetail(data as unknown as SimCall); else alert('This call was not shared with you, or it no longer exists.');
    });
  }, []);

  const lineOf = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  // per company SIM: answered calls in this period and how many have a recording
  const recOfLine = useMemo(() => {
    const m = new Map<string, { talked: number; rec: number }>();
    for (const c of calls) {
      if (!(c.duration_sec > 0)) continue;
      const x = m.get(c.line_id) ?? { talked: 0, rec: 0 };
      x.talked += 1; if (c.recording_path) x.rec += 1;
      m.set(c.line_id, x);
    }
    return m;
  }, [calls]);
  const nameOf = (id: string | null) => (id && people.get(id)) || '—';
  // phones whose answered calls are not coming with recordings, explained per phone
  const recProblems = useMemo(() => analyseRecording(lines, calls), [lines, calls]);

  // a call whose saved text turned out empty has no transcript to show, so it is not counted as one
  const hasTranscript = (c: SimCall) => !!c.transcript_at && texts.get(c.id)?.t !== '';
  const matched = calls.filter((c) => {
    if (!isManager && profile?.id && c.user_id && c.user_id !== profile.id) return false;
    if (dir && c.direction !== dir) return false;
    if (person && c.user_id !== person) return false;
    if (kept === 'recorded' && !c.recording_path) return false;
    if (kept === 'none' && c.recording_path) return false;
    if (kept === 'transcript' && !hasTranscript(c)) return false;
    const s = q.trim().toLowerCase();
    if (!s) return true;
    const digits = s.replace(/\D/g, '');
    return c.contact_name.toLowerCase().includes(s) || (digits.length >= 3 && c.number.replace(/\D/g, '').includes(digits));
  });

  const byNumber = unique ? onePerNumber(matched) : null;
  const rows = byNumber ? byNumber.rows : matched;
  const timesOf = (c: SimCall) => byNumber?.times.get(c.id) ?? 1;
  /** Every call of one number, from its "3 calls" button. */
  const showNumber = (c: SimCall) => { setUnique(false); setQ(numberKey(c)); };

  // fetch the saved text of the recorded calls on screen (in parts, newest first)
  const needText = matched.filter((c) => c.transcript_at && !texts.has(c.id)).slice(0, 300).map((c) => c.id).join(',');
  useEffect(() => {
    if (!needText) return;
    let live = true;
    const ids = needText.split(',');
    void (async () => {
      for (let i = 0; i < ids.length && live; i += 100) {
        const part = ids.slice(i, i + 100);
        const { data, error } = await supabase.from('sim_calls').select('id, transcript').in('id', part);
        if (!live || error) return;
        const got = new Map(((data ?? []) as { id: string; transcript: string | null }[]).map((d) => [d.id, d]));
        setTexts((old) => {
          const next = new Map(old);
          for (const id of part) { const d = got.get(id); next.set(id, { t: d?.transcript ?? '' }); }
          return next;
        });
      }
    })();
    return () => { live = false; };
  }, [needText]);
  const totals = callTotals(matched, unique, hasTranscript);
  const callers = useMemo(() => [...new Set(calls.map((c) => c.user_id).filter(Boolean) as string[])], [calls]);

  const exportRows = () => exportCsv(`sim-calls-${new Date().toISOString().slice(0, 10)}`, [
    ['Date & time', 'Person', 'Company SIM', 'Type', 'Number', 'Name', 'Duration (s)', 'Recorded', 'Transcript', ...(unique ? ['Calls with this number'] : [])],
    ...rows.map((c) => { const l = lineOf.get(c.line_id); return [new Date(c.started_at).toLocaleString('en-IN'), nameOf(c.user_id), l ? (l.phone_number || simTitle({ slot: l.sim_slot, carrier: l.carrier, label: l.sim_label, number: '' })) : '', DIR[c.direction]?.label ?? c.direction, c.number, c.contact_name, c.duration_sec, c.recording_path ? 'Yes' : 'No', hasTranscript(c) ? 'Yes' : 'No', ...(unique ? [timesOf(c)] : [])]; }),
  ]);

  const saveSettings = async () => {
    if (!settings) return;
    setSavingSet(true);
    const { error } = await supabase.from('sim_settings').upsert({ ...settings, updated_at: new Date().toISOString() }, { onConflict: 'company_id' });
    setSavingSet(false);
    if (error) alert('Could not save: ' + error.message);
  };

  const disconnectLine = async (l: SimLine) => {
    if (!confirm(`Stop saving calls from ${nameOf(l.user_id)}'s ${l.device_model || 'phone'}? Calls already saved stay.`)) return;
    const { error } = await supabase.rpc('sim_disconnect', { p_line_id: l.id });
    if (error) alert(error.message); else void load();
  };

  return (
    <div className={embedded ? "space-y-4" : "p-3 lg:p-6 space-y-4"}>
      {/* title, tab buttons, Refresh; the counts are in their own line below, so no number is cut off */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 min-w-0 shrink-0" title={`Calls on company SIMs, saved from the mobile app${isManager ? ' (whole company)' : ' (your calls)'}`}>
          <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center"><Smartphone size={18} /></div>
          <div>
            <h1 className="text-lg font-bold text-slate-800 leading-tight">Calls</h1>
            <p className="text-[11px] text-slate-500 leading-tight">{isManager ? 'Whole company' : 'Your calls'}</p>
          </div>
        </div>
        {(isManager || shared.length > 0 || recProblems.length > 0) && (
          <div className="order-last sm:order-none basis-full sm:basis-auto flex gap-1 overflow-x-auto max-w-full sm:ml-auto">
            {(['calls', 'shared', 'phones', 'recording'] as const)
              .filter((t) => (t !== 'phones' || isManager) && (t !== 'recording' || isManager || recProblems.length > 0))
              .map((t) => (
                <button key={t} onClick={() => setTab(t)} className={`h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1 ${tab === t ? 'bg-slate-800 text-white' : t === 'recording' && recProblems.length ? 'bg-amber-50 border border-amber-300 text-amber-800' : 'bg-white border border-slate-200 text-slate-600'}`}>
                  {t === 'recording' && recProblems.length ? <AlertTriangle size={13} className={tab === t ? 'text-amber-300' : 'text-amber-600'} /> : null}
                  {t === 'calls' ? 'Calls' : t === 'shared' ? `Shared with me (${shared.length})` : t === 'phones' ? `Connected phones (${lines.filter((l) => l.active).length})` : `Recording check (${recProblems.length})`}
                </button>
              ))}
          </div>
        )}
        <button onClick={() => { setLoading(true); void load(); }} className="ml-auto sm:ml-0 h-9 px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 flex items-center gap-1.5 shrink-0" aria-label="Refresh"><RefreshCw size={14} /><span className="hidden sm:inline">Refresh</span></button>
      </div>

      {/* the counts follow every filter below; Recorded and Transcript also filter the list when pressed */}
      <div className="grid grid-cols-4 lg:grid-cols-7 gap-1.5 sm:gap-2">
        {([
          { l: unique ? 'Numbers' : 'Calls', v: totals.all, c: 'text-slate-800' },
          { l: 'In', v: totals.incoming, c: 'text-emerald-700' },
          { l: 'Out', v: totals.outgoing, c: 'text-sky-700' },
          { l: 'Missed', v: totals.missed, c: 'text-rose-700' },
          { l: 'Recorded', v: totals.recorded, c: 'text-violet-700', k: 'recorded' },
          { l: 'Transcript', v: totals.transcript, c: 'text-teal-700', k: 'transcript' },
          { l: 'Talk', v: fmtDur(totals.talk), c: 'text-indigo-700' },
        ] as { l: string; v: string | number; c: string; k?: 'recorded' | 'transcript' }[]).map(({ l, v, c, k }) => {
          const on = !!k && kept === k;
          const cls = `rounded-xl bg-white border px-1 sm:px-3 py-1.5 shadow-sm flex flex-col sm:flex-row sm:items-baseline sm:gap-2 text-center sm:text-left min-w-0 ${on ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-slate-200'}`;
          const inside = <>
            <span className="text-[10px] sm:text-[11px] font-semibold text-slate-500 uppercase truncate">{l}</span>
            <span className={`text-base sm:text-lg font-bold whitespace-nowrap ${c}`}>{v}</span>
          </>;
          return k
            ? <button key={l} type="button" aria-pressed={on} onClick={() => { setKept(on ? '' : k); setTab('calls'); }} title={on ? 'Show all calls again' : `Show only calls with a ${k === 'recorded' ? 'recording' : 'transcript'}`} className={`${cls} hover:border-indigo-400`}>{inside}</button>
            : <div key={l} className={cls}>{inside}</div>;
        })}
      </div>

      {simCallsAvailable() && <ThisPhone onChange={() => void load()} />}

      {err && <div className="rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs px-3 py-2">{err}</div>}

      {tab === 'shared' ? (
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm divide-y divide-slate-100">
          {!shared.length && <div className="px-3 py-10 text-center text-xs text-slate-400">Nothing shared with you yet. When a teammate shares a call with you, it shows here.</div>}
          {shared.map((x) => {
            const c = sharedCalls.get(x.call_id);
            if (!c) return null;
            const d = DIR[c.direction] ?? DIR.unknown;
            return (
              <button key={x.call_id} onClick={() => setDetail(c)} className="w-full text-left px-3 py-2.5 flex items-center gap-3 hover:bg-slate-50">
                <div className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center ${d.cls}`}><d.Icon size={16} /></div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-800 truncate">{c.contact_name || c.number || 'Private number'}</div>
                  <div className="text-[11px] text-slate-500 truncate">{[fmtTime(c.started_at), fmtDur(c.duration_sec), `shared by ${nameOf(x.shared_by)}`].join(' · ')}</div>
                  {x.note && <div className="text-[11px] text-indigo-700 truncate">“{x.note}”</div>}
                </div>
                {c.recording_path && <Mic size={14} className="text-indigo-500 shrink-0" />}
                {c.transcript_at && <FileText size={14} className="text-emerald-600 shrink-0" />}
                <span className="h-8 px-3 rounded-lg bg-indigo-600 text-white text-xs font-semibold flex items-center shrink-0">Open</span>
              </button>
            );
          })}
        </div>
      ) : tab === 'recording' ? (
        // opened from the "Recording check" tab only, so it no longer sits above the call list
        loading ? <div className="px-3 py-10 text-center text-xs text-slate-400">Loading…</div>
          : recProblems.length ? <RecordingCheck key={recProblems.map((p) => p.line.id).join(',')} problems={recProblems} nameOf={(id) => nameOf(id)} mine={profile?.id} />
          : <div className="rounded-xl bg-white border border-slate-200 shadow-sm px-3 py-10 text-center text-xs text-emerald-700 font-semibold">All connected phones are recording their calls.</div>
      ) : tab === 'calls' || !isManager ? (
        <div className="space-y-3">
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 p-3 border-b border-slate-100">
            <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[160px]">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or number" className="w-full h-9 rounded-lg border border-slate-300 pl-8 pr-2 text-sm" />
            </div>
            <button type="button" aria-pressed={range === 'today'} onClick={() => setRange(range === 'today' ? '7' : 'today')} className={`h-9 px-3 rounded-lg border text-xs font-semibold whitespace-nowrap ${range === 'today' ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}>Today</button>
            <button type="button" aria-pressed={unique} onClick={() => setUnique(!unique)} title="Count and show each phone number only once" className={`h-9 px-3 rounded-lg border text-xs font-semibold whitespace-nowrap ${unique ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}>No duplicate numbers</button>
            <select value={range} onChange={(e) => setRange(e.target.value)} className="flex-1 sm:flex-none h-9 rounded-lg border border-slate-300 px-2 text-xs" aria-label="Period"><option value="today" hidden>Other days</option>{RANGES.filter((r) => r.k !== 'today').map((r) => <option key={r.k} value={r.k}>{r.label}</option>)}</select>
            <select value={dir} onChange={(e) => setDir(e.target.value)} className="flex-1 sm:flex-none h-9 rounded-lg border border-slate-300 px-2 text-xs" aria-label="Type"><option value="">All types</option>{Object.entries(DIR).map(([k, d]) => <option key={k} value={k}>{d.label}</option>)}</select>
            <select value={kept} onChange={(e) => setKept(e.target.value as typeof kept)} className="flex-1 sm:flex-none h-9 rounded-lg border border-slate-300 px-2 text-xs" aria-label="Recording and transcript"><option value="">Recorded or not</option><option value="recorded">Recorded</option><option value="transcript">With transcript</option><option value="none">Not recorded</option></select>
            {isManager && <select value={person} onChange={(e) => setPerson(e.target.value)} className="flex-1 sm:flex-none h-9 rounded-lg border border-slate-300 px-2 text-xs" aria-label="Person"><option value="">Everyone</option>{callers.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}</select>}
            {canExport && <button onClick={exportRows} className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50">Export</button>}
            {autoLeft > 0 && <span title="Recorded calls are written out one by one while this page is open" className="h-9 px-3 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" />Writing transcripts · {autoLeft} left</span>}
          </div>
          {/* phones: one compact row per call */}
          <div className="sm:hidden divide-y divide-slate-100">
            {loading && <div className="py-10 text-center text-slate-400"><Loader2 size={18} className="inline animate-spin" /></div>}
            {!loading && !rows.length && <div className="px-3 py-10 text-center text-xs text-slate-400">{calls.length ? 'No calls match these filters' : 'No calls in this period'}. A call shows here a few seconds after it ends.</div>}
            {!loading && rows.map((c) => {
              const d = DIR[c.direction] ?? DIR.unknown;
              return (
                <div key={c.id} className="px-3 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center ${d.cls}`}><d.Icon size={16} /></div>
                    <button type="button" onClick={() => setDetail(c)} className="min-w-0 flex-1 text-left">
                      <div className="text-sm font-semibold text-slate-800 truncate">{c.contact_name || c.number || 'Private number'}</div>
                      <div className="text-[11px] text-slate-500 truncate">{[c.contact_name ? c.number : '', d.label, fmtDur(c.duration_sec), isManager ? nameOf(c.user_id) : ''].filter(Boolean).join(' · ')}</div>
                    </button>
                    <div className="text-[11px] text-slate-400 text-right whitespace-nowrap">{fmtTime(c.started_at)}{timesOf(c) > 1 && <div><button type="button" onClick={() => showNumber(c)} title="Show every call of this number" className="mt-1 rounded-full bg-indigo-50 text-indigo-700 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap">{timesOf(c)} calls</button></div>}</div>
                    {c.recording_path && <PlayRecording path={c.recording_path} playing={play?.id === c.id} onPlay={(url) => setPlay(url ? { id: c.id, url } : null)} />}
                    {c.recording_path && !texts.get(c.id)?.t && <button onClick={() => setDetail(c)} className={`p-2 rounded-full shrink-0 ${c.transcript_at ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`} aria-label="Transcript and share">{autoId === c.id ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}</button>}
                    {isSuperAdmin && <button onClick={() => void deleteCall(c)} className="p-2 rounded-full bg-rose-50 text-rose-600 shrink-0" aria-label="Delete call"><Trash2 size={14} /></button>}
                    {simCallsAvailable() && c.number && <button onClick={() => void simNative.dial(c.number).catch((e) => alert(e.message))} className="p-2 rounded-full bg-emerald-600 text-white shrink-0" aria-label="Call back"><Phone size={14} /></button>}
                  </div>
                  {play?.id === c.id && <audio src={play.url} controls autoPlay className="mt-2 w-full h-10" />}
                  {texts.get(c.id)?.t && <TranscriptText text={texts.get(c.id)!} />}
                </div>
              );
            })}
          </div>
          {/* at least ~10 rows tall; taller screens show more */}
          <div className="hidden sm:block overflow-x-auto min-h-[560px] max-h-[max(560px,calc(100dvh-330px))]">
            <table className="w-full text-xs no-stripe">
              <thead className="bg-slate-50 text-slate-500 sticky top-0">
                <tr>
                  <th className="text-left font-semibold px-3 py-2">Date & time</th>
                  <th className="text-left font-semibold px-3 py-2">Type</th>
                  <th className="text-left font-semibold px-3 py-2">Number</th>
                  <th className="text-left font-semibold px-3 py-2">Name</th>
                  <th className="text-right font-semibold px-3 py-2">Duration</th>
                  {isManager && <th className="text-left font-semibold px-3 py-2">Person</th>}
                  <th className="text-left font-semibold px-3 py-2">Company SIM</th>
                  <th className="text-left font-semibold px-3 py-2">Recording</th>
                  <th className="text-left font-semibold px-3 py-2 w-[45%] min-w-[420px]">Call transcript</th>
                  {simCallsAvailable() && <th className="px-2 py-2" />}
                </tr>
              </thead>
              <tbody>
                {loading && <tr><td colSpan={9} className="px-3 py-10 text-center text-slate-400"><Loader2 size={18} className="inline animate-spin" /></td></tr>}
                {!loading && !rows.length && <tr><td colSpan={9} className="px-3 py-10 text-center text-slate-400">{calls.length ? 'No calls match these filters' : 'No calls in this period'}{simCallsAvailable() ? '' : '. Calls appear here once staff choose their company SIM in the mobile app.'}</td></tr>}
                {!loading && rows.map((c) => {
                  const d = DIR[c.direction] ?? DIR.unknown; const l = lineOf.get(c.line_id);
                  const txt = texts.get(c.id);
                  return (
                    <Fragment key={c.id}>
                    <tr className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-2 whitespace-nowrap text-slate-700">{fmtTime(c.started_at)}</td>
                      <td className="px-3 py-2"><span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${d.cls}`}><d.Icon size={12} />{d.label}</span></td>
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-800">{c.number || 'Private number'}{timesOf(c) > 1 && <button type="button" onClick={() => showNumber(c)} title="Show every call of this number" className="ml-2 rounded-full bg-indigo-50 text-indigo-700 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap">{timesOf(c)} calls</button>}</td>
                      <td className="px-3 py-2 text-slate-600">{c.contact_name || '—'}</td>
                      <td className="px-3 py-2 text-right text-slate-700 whitespace-nowrap">{fmtDur(c.duration_sec)}</td>
                      {isManager && <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{nameOf(c.user_id)}</td>}
                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{l ? (l.phone_number || `SIM ${l.sim_slot} ${l.carrier}`) : '—'}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          {c.recording_path && <PlayRecording path={c.recording_path} playing={play?.id === c.id} onPlay={(url) => setPlay(url ? { id: c.id, url } : null)} />}
                          {c.recording_path && play?.id === c.id && <audio src={play.url} controls autoPlay className="h-8 w-56" />}
                          {c.recording_path && !txt?.t && (
                            <button onClick={() => setDetail(c)} title={c.transcript_at ? 'View transcript' : 'Make transcript'} className={`h-8 px-2 rounded-full text-[11px] font-semibold flex items-center gap-1 shrink-0 ${c.transcript_at ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                              {autoId === c.id ? <><Loader2 size={13} className="animate-spin" />Writing…</> : <><FileText size={13} />{c.transcript_at ? 'Transcript' : 'Make transcript'}</>}
                            </button>
                          )}
                          {!c.recording_path && (c.direction === 'incoming' || c.direction === 'outgoing') && c.duration_sec >= 10 && Date.now() - Date.parse(c.started_at) > 15 * 60 * 1000 && (
                            <span title="This answered call came without a recording. See the Recording check tab." className="h-8 px-2 rounded-full text-[11px] font-semibold flex items-center gap-1 shrink-0 bg-rose-50 text-rose-600"><Mic size={12} />Not recorded</span>
                          )}
                          <button onClick={() => setDetail(c)} title="Share with the team" className="p-2 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 shrink-0" aria-label="Share"><Share2 size={13} /></button>
                          {isSuperAdmin && <button onClick={() => void deleteCall(c)} title="Delete this call" className="p-2 rounded-full bg-rose-50 text-rose-600 hover:bg-rose-100 shrink-0" aria-label="Delete call"><Trash2 size={13} /></button>}
                        </div>
                      </td>
                      <td className="px-3 py-2 min-w-[420px]">
                        {txt?.t ? <p className="text-xs leading-relaxed text-slate-700 break-words">{txt.t}</p> : <span className="text-slate-300">—</span>}
                      </td>
                      {simCallsAvailable() && <td className="px-2 py-2">{c.number && <button onClick={() => void simNative.dial(c.number).catch((e) => alert(e.message))} className="p-1.5 rounded-lg bg-emerald-600 text-white" aria-label="Call back"><Phone size={13} /></button>}</td>}
                    </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </div>
      ) : (
        <div className="space-y-3">
        {settings && (
          <div className="rounded-xl bg-white border border-slate-200 shadow-sm p-3 flex flex-wrap items-center gap-3">
            <Mic size={16} className="text-indigo-600" />
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input type="checkbox" checked={settings.save_recordings} onChange={(e) => setSettings({ ...settings, save_recordings: e.target.checked })} />
              Save call recordings
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-600">Keep for
              <input type="number" min={1} max={3650} value={settings.recording_days} onChange={(e) => setSettings({ ...settings, recording_days: Math.max(1, Math.min(3650, Number(e.target.value) || 1)) })} className="w-20 h-8 rounded-lg border border-slate-300 px-2 text-xs" />
              days, then delete
            </label>
            <button disabled={savingSet} onClick={() => void saveSettings()} className="ml-auto h-8 px-3 rounded-lg bg-slate-800 text-white text-xs font-semibold disabled:opacity-60">{savingSet ? 'Saving…' : 'Save'}</button>
            <div className="basis-full">
              <button type="button" onClick={() => setRecHelp((v) => !v)} className="text-[11px] font-semibold text-indigo-700 flex items-center gap-1">
                How staff switch on call recording on their phone {recHelp ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              </button>
              {recHelp && <div className="mt-2"><RecordingSteps /></div>}
            </div>
          </div>
        )}
        <div className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-xs no-stripe">
            <thead className="bg-slate-50 text-slate-500">
              <tr><th className="text-left font-semibold px-3 py-2">Person</th><th className="text-left font-semibold px-3 py-2">Company SIM</th><th className="text-left font-semibold px-3 py-2">Phone</th><th className="text-left font-semibold px-3 py-2">Last sent</th><th className="text-left font-semibold px-3 py-2">Status</th><th className="text-left font-semibold px-3 py-2">Recordings ({RANGES.find((r) => r.k === range)?.label})</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody>
              {!lines.length && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-400">No phones yet. Staff connect their company SIM in the mobile app (CRM → Call Reports → Calls).</td></tr>}
              {lines.map((l) => (
                <tr key={l.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium text-slate-800">{nameOf(l.user_id)}</td>
                  <td className="px-3 py-2 text-slate-700">{simTitle({ slot: l.sim_slot, carrier: l.carrier, label: l.sim_label, number: l.phone_number })}</td>
                  <td className="px-3 py-2 text-slate-500">{l.device_model || '—'}</td>
                  <td className="px-3 py-2 text-slate-500">{l.last_sync_at ? ago(Date.parse(l.last_sync_at)) : 'not yet'}</td>
                  <td className="px-3 py-2">{l.active ? <span className="rounded-full px-2 py-0.5 bg-emerald-50 text-emerald-700 font-semibold">Saving calls</span> : <span className="rounded-full px-2 py-0.5 bg-slate-100 text-slate-500 font-semibold">Stopped</span>}</td>
                  <td className="px-3 py-2">{(() => {
                    const r = recOfLine.get(l.id);
                    if (!r) return <span className="text-slate-400">No answered calls</span>;
                    if (r.rec > 0) return <span className="rounded-full px-2 py-0.5 bg-emerald-50 text-emerald-700 font-semibold">Connected · {r.rec} of {r.talked}</span>;
                    return <button onClick={() => setRecHelp(true)} title="Show how to switch on recording" className="rounded-full px-2 py-0.5 bg-rose-50 text-rose-700 font-semibold">Not connected · 0 of {r.talked}</button>;
                  })()}</td>
                  <td className="px-3 py-2 text-right">{l.active && (isManager || l.user_id === profile?.id) && <button onClick={() => void disconnectLine(l)} className="text-rose-600 font-semibold hover:underline">Stop</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </div>
      )}
      {detail && (
        <CallDetail
          call={detail}
          title={detail.contact_name || detail.number || 'Private number'}
          who={isManager || detail.user_id !== profile?.id ? nameOf(detail.user_id) : ''}
          myId={profile?.id ?? null}
          onClose={() => { const id = detail.id; setTexts((old) => { const n = new Map(old); n.delete(id); return n; }); setDetail(null); void load(); }}
        />
      )}
    </div>
  );
}

interface CallText { t: string }

/** A call's saved transcript on small screens: everything that was said, as one paragraph. */
function TranscriptText({ text }: { text: CallText }) {
  return (
    <div className="mt-2 rounded-lg border border-emerald-100 bg-emerald-50/40 px-3 py-2 text-xs leading-relaxed text-slate-700">
      <p className="break-words">{text.t}</p>
    </div>
  );
}

/** Android app only: this phone's company SIM, sending, changing the SIM and calling through it. */
function ThisPhone({ onChange }: { onChange: () => void }) {
  const [st, setSt] = useState<SimStatus | null>(null);
  const [setup, setSetup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [num, setNum] = useState('');
  const [help, setHelp] = useState<boolean | null>(null);   // null = open by itself while recording is not connected

  const refresh = useCallback(async () => { try { setSt(await simNative.status()); } catch { setSt(null); } }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { const f = () => void refresh(); window.addEventListener(SIM_SYNCED_EVENT, f); return () => window.removeEventListener(SIM_SYNCED_EVENT, f); }, [refresh]);

  if (!st) return null;
  if (!st.connected || setup) {
    return (
      <div className="rounded-xl bg-white border border-emerald-200 shadow-sm p-4">
        <SimSetup compact onDone={() => { setSetup(false); void refresh(); onChange(); }} onLater={setup ? () => setSetup(false) : undefined} />
        {st.lastError && !setup && <p className="mt-2 text-xs text-amber-700">{st.lastError}</p>}
      </div>
    );
  }

  const sendNow = async () => {
    setBusy(true); setMsg('');
    try { const r = await simNative.syncNow(); setMsg(r.error ? r.error : r.sent ? `${r.sent} new call${r.sent === 1 ? '' : 's'} saved.` : 'Up to date.'); onChange(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); void refresh(); }
  };
  const stop = async () => {
    if (!confirm('Stop saving calls from this phone? Calls already saved stay in BI.')) return;
    try { await simNative.disconnect(); } catch (e) { alert(e instanceof Error ? e.message : String(e)); }
    void refresh(); onChange();
  };
  const call = async () => {
    if (num.replace(/\D/g, '').length < 3) { setMsg('Enter a number to call.'); return; }
    try { await simNative.dial(num.trim()); setNum(''); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div className="rounded-xl bg-white border border-emerald-200 shadow-sm p-4 space-y-3">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 shrink-0 rounded-xl bg-emerald-600 text-white flex items-center justify-center text-xs font-bold">SIM{st.sim?.slot}</div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold text-slate-800 truncate">{st.sim ? [st.sim.carrier || st.sim.label, st.sim.number].filter(Boolean).join(' · ') || `SIM ${st.sim.slot}` : 'Company SIM'}</div>
          <div className="text-xs text-slate-500 flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />Saving calls · sent {ago(st.lastSync)}</div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button onClick={sendNow} disabled={busy} className="h-9 rounded-lg bg-emerald-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60 whitespace-nowrap">{busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}Send now</button>
        <button onClick={() => setSetup(true)} className="h-9 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 whitespace-nowrap">Change SIM</button>
        <button onClick={stop} className="h-9 rounded-lg border border-rose-200 text-xs font-semibold text-rose-600 whitespace-nowrap">Stop</button>
      </div>
      <div className="flex gap-2">
        <input value={num} onChange={(e) => setNum(e.target.value)} inputMode="tel" placeholder="Number to call" className="flex-1 min-w-0 h-10 rounded-lg border border-slate-300 px-3 text-sm" />
        <button onClick={call} className="h-10 px-4 shrink-0 rounded-lg bg-sky-600 text-white text-sm font-semibold flex items-center gap-1.5"><Phone size={15} />Call</button>
      </div>
      {(() => {
        const rec: RecState = st.recordingsAllowed === false ? 'off' : (st.lastRecordingAt && !st.recordingsWaiting) ? 'on' : 'waiting';
        const b = REC_BADGE[rec];
        return (
          <div className={`rounded-lg border px-3 py-2 space-y-2 ${b.cls}`}>
            <div className="flex items-center gap-2 text-xs">
              <Mic size={14} className="shrink-0" />
              <span className={`w-2 h-2 rounded-full shrink-0 ${b.dot}`} />
              <span className="flex-1 min-w-0">
                <b>{b.label}</b>
                {rec === 'on' && st.lastRecordingAt ? ` · last saved ${ago(st.lastRecordingAt)}` : ''}
                {rec === 'waiting' && st.recordingsWaiting ? ` · ${st.recordingsWaiting} call${st.recordingsWaiting === 1 ? '' : 's'} without a recording` : ''}
                {rec === 'waiting' && !st.recordingsWaiting && !st.lastRecordingAt ? ' · no recording found yet' : ''}
              </span>
              {rec === 'off' && <button onClick={() => void simNative.requestRecordings().then((r) => { if (!r.granted) setMsg('Allow "Music and audio" for Argus in the phone Settings → Apps → Permissions.'); void refresh(); })} className="h-8 px-3 rounded-lg bg-indigo-600 text-white font-semibold shrink-0">Allow</button>}
              <button onClick={() => setHelp(!(help ?? rec !== 'on'))} className="h-8 px-2 rounded-lg bg-white/70 border border-slate-200 font-semibold shrink-0 flex items-center gap-1">{rec === 'on' ? 'Steps' : 'How to switch on'}{(help ?? rec !== 'on') ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</button>
            </div>
            {(help ?? rec !== 'on') && <div className="bg-white rounded-lg p-2"><RecordingSteps deviceModel={st.deviceModel} dialer={st.dialer} /></div>}
          </div>
        );
      })()}
      {st.recordingsAllowed !== false && !!st.recordingsWaiting && st.recordingInfo && (
        <p className="text-[11px] leading-snug rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-2.5 py-1.5">{st.recordingInfo}</p>
      )}
      {(msg || st.lastError || st.lastRecordingError) && <p className={`text-xs ${!msg ? 'text-amber-700' : 'text-slate-600'}`}>{msg || st.lastError || st.lastRecordingError}</p>}
    </div>
  );
}
