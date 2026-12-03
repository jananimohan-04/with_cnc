// Overview → Customer Roadmap: pick a customer company and walk its road with us as a level map — every step
// (enquiry, quotation, order, inward, production, delivery, invoice, payment) and every conversation (mail, WhatsApp,
// calls, BI Chat, retail, CRM) is one level, in date order, on a winding road. Steps not reached yet wait as locked
// levels at the end. Click a level to read it on the right.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Route as RouteIcon, Search, RefreshCw, Inbox, FileText, ClipboardCheck, PackageOpen, Factory, Truck, Receipt, IndianRupee,
  Mail, MessageCircle, Phone, MessagesSquare, ShoppingBag, Target, X, Building2, Sparkles, Lock, Play, ChevronLeft, ChevronRight, Check, CheckCheck, Maximize2, Minimize2, Square,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  STEPS, listJourneyCustomers, loadJourney, nameKey,
  type JourneyChannel, type JourneyCustomer, type JourneyEvent, type JourneyStep, type JourneyResult,
} from './journeyData';

// Kanban board colours for the steps; bright colours for the conversations
const STEP_STYLE: Record<JourneyStep, { label: string; icon: ReactNode; grad: string; ring: string; text: string }> = {
  enquiry:    { label: 'Enquiry',     icon: <Inbox />,          grad: 'from-blue-400 to-blue-600',       ring: 'ring-blue-200',    text: 'text-blue-700' },
  quotation:  { label: 'Quotation',   icon: <FileText />,       grad: 'from-violet-400 to-violet-600',   ring: 'ring-violet-200',  text: 'text-violet-700' },
  order:      { label: 'Sales Order', icon: <ClipboardCheck />, grad: 'from-emerald-400 to-emerald-600', ring: 'ring-emerald-200', text: 'text-emerald-700' },
  inward:     { label: 'Inward',      icon: <PackageOpen />,    grad: 'from-yellow-300 to-amber-500',    ring: 'ring-amber-200',   text: 'text-amber-700' },
  production: { label: 'Production',  icon: <Factory />,        grad: 'from-teal-400 to-cyan-600',       ring: 'ring-teal-200',    text: 'text-teal-700' },
  dc:         { label: 'Delivery',    icon: <Truck />,          grad: 'from-fuchsia-400 to-pink-600',    ring: 'ring-fuchsia-200', text: 'text-fuchsia-700' },
  invoice:    { label: 'Invoice',     icon: <Receipt />,        grad: 'from-indigo-400 to-indigo-600',   ring: 'ring-indigo-200',  text: 'text-indigo-700' },
  payment:    { label: 'Payment',     icon: <IndianRupee />,    grad: 'from-lime-400 to-green-600',      ring: 'ring-lime-200',    text: 'text-green-700' },
};
const CH_STYLE: Record<JourneyChannel, { label: string; icon: ReactNode; grad: string; ring: string; text: string }> = {
  sales:      { label: 'Sales',      icon: <FileText />,       grad: 'from-blue-400 to-blue-600',      ring: 'ring-blue-200',    text: 'text-blue-700' },
  production: { label: 'Production', icon: <Factory />,        grad: 'from-teal-400 to-cyan-600',      ring: 'ring-teal-200',    text: 'text-teal-700' },
  finance:    { label: 'Billing',    icon: <Receipt />,        grad: 'from-indigo-400 to-indigo-600',  ring: 'ring-indigo-200',  text: 'text-indigo-700' },
  mail:       { label: 'Mail',       icon: <Mail />,           grad: 'from-sky-400 to-sky-600',        ring: 'ring-sky-200',     text: 'text-sky-700' },
  whatsapp:   { label: 'WhatsApp',   icon: <MessageCircle />,  grad: 'from-green-400 to-green-600',    ring: 'ring-green-200',   text: 'text-green-700' },
  call:       { label: 'Calls',      icon: <Phone />,          grad: 'from-purple-400 to-purple-600',  ring: 'ring-purple-200',  text: 'text-purple-700' },
  chat:       { label: 'BI Chat',    icon: <MessagesSquare />, grad: 'from-orange-400 to-orange-600',  ring: 'ring-orange-200',  text: 'text-orange-700' },
  retail:     { label: 'Retail',     icon: <ShoppingBag />,    grad: 'from-pink-400 to-rose-600',      ring: 'ring-pink-200',    text: 'text-pink-700' },
  crm:        { label: 'Leads CRM',  icon: <Target />,         grad: 'from-cyan-400 to-cyan-600',      ring: 'ring-cyan-200',    text: 'text-cyan-700' },
};
const styleOf = (e: JourneyEvent) => (e.step ? STEP_STYLE[e.step] : CH_STYLE[e.channel]);

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
const fullDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const timeOf = (e: JourneyEvent) => (e.dateOnly ? '' : new Date(e.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

type Level = { kind: 'event'; ev: JourneyEvent; n: number } | { kind: 'locked'; step: JourneyStep; n: number };

/** Fill the window below the element (the page fits the screen; the map scrolls inside). */
function useFitHeight<T extends HTMLElement>(bottom = 44) {
  const ref = useRef<T>(null);
  const [h, setH] = useState<number>(500);
  useLayoutEffect(() => {
    const fit = () => { const el = ref.current; if (!el) return; setH(Math.max(320, window.innerHeight - el.getBoundingClientRect().top - bottom)); };
    fit();
    window.addEventListener('resize', fit);
    const t = window.setTimeout(fit, 300);
    return () => { window.removeEventListener('resize', fit); window.clearTimeout(t); };
  });
  return [ref, h] as const;
}

export function CustomerJourneyPage() {
  const { company } = useAuth();
  const [params, setParams] = useSearchParams();
  const [customers, setCustomers] = useState<JourneyCustomer[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [pick, setPick] = useState(params.get('c') || '');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<JourneyResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [channels, setChannels] = useState<Set<JourneyChannel>>(new Set());
  const [selected, setSelected] = useState<number | null>(null);
  const [play, setPlay] = useState(0);
  // Replay: the road is drawn again one activity at a time, from the first to the last (null = everything shown)
  const [replayAt, setReplayAt] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  // full screen: the browser's full screen on this page (falls back to filling the window)
  const rootRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement && document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  useEffect(() => {
    if (!full || document.fullscreenElement) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [full]);
  const toggleFull = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (full) setFull(false);
      else if (rootRef.current?.requestFullscreen) await rootRef.current.requestFullscreen();
      else setFull(true);
    } catch { setFull((v) => !v); }
  };
  const [fitRef, fitH] = useFitHeight<HTMLDivElement>(full ? 10 : 44);

  useEffect(() => {
    setListLoading(true);
    void listJourneyCustomers().then((c) => { setCustomers(c); setListLoading(false); });
  }, [company?.id]);

  const load = async (name: string) => {
    if (!name) { setData(null); return; }
    setLoading(true); setData(null); setChannels(new Set()); setSelected(null); setReplayAt(null);
    const r = await loadJourney(name, company?.id ?? null);
    setData(r); setLoading(false); setPlay((p) => p + 1);
  };
  useEffect(() => { void load(pick); }, [pick, company?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const choose = (name: string) => {
    setPick(name); setQuery(''); setOpen(false);
    const p = new URLSearchParams(params);
    if (name) p.set('c', name); else p.delete('c');
    setParams(p, { replace: true });
  };

  const matches = useMemo(() => {
    const q = nameKey(query);
    return (q ? customers.filter((c) => c.key.includes(q)) : customers).slice(0, 60);
  }, [customers, query]);

  const events = data?.events ?? [];
  const counts = useMemo(() => {
    const m = new Map<JourneyChannel, number>();
    events.forEach((e) => m.set(e.channel, (m.get(e.channel) ?? 0) + 1));
    return m;
  }, [events]);
  const shown = useMemo(() => (channels.size ? events.filter((e) => channels.has(e.channel)) : events), [events, channels]);

  // the levels: every event in date order, then the steps not reached yet, locked
  const levels = useMemo<Level[]>(() => {
    const out: Level[] = shown.map((ev, i) => ({ kind: 'event', ev, n: i + 1 }));
    if (!channels.size || channels.has('sales') || channels.has('production') || channels.has('finance')) {
      const reached = STEPS.reduce((n, s, i) => (events.some((e) => e.step === s.key) ? i : n), -1);
      STEPS.slice(reached + 1).forEach((s) => out.push({ kind: 'locked', step: s.key, n: out.length + 1 }));
    }
    return out;
  }, [shown, events, channels]);
  const lastEvent = levels.reduce((n, l, i) => (l.kind === 'event' ? i : n), -1);
  useEffect(() => { if (selected === null && lastEvent >= 0 && replayAt === null) setSelected(lastEvent); }, [lastEvent, selected, replayAt]);
  // the replay: the next activity every 1.2 seconds, each one opened on the right as it arrives
  useEffect(() => {
    if (replayAt === null) return;
    if (replayAt >= levels.length - 1) { const t = setTimeout(() => setReplayAt(null), 800); return () => clearTimeout(t); }
    const t = setTimeout(() => {
      const n = replayAt + 1;
      setReplayAt(n);
      if (levels[n]?.kind === 'event') setSelected(n);
    }, 1200);
    return () => clearTimeout(t);
  }, [replayAt, levels]);
  const startReplay = () => {
    if (!levels.length) return;
    setPlay((p) => p + 1);
    setReplayAt(0);
    setSelected(levels[0].kind === 'event' ? 0 : null);
  };
  const stopReplay = () => setReplayAt(null);
  const pickLevel = (i: number) => { setReplayAt(null); setSelected(i); };

  const kpi = useMemo(() => {
    const first = events[0]?.at;
    const ordered = events.filter((e) => e.step === 'order').reduce((n, e) => n + (e.amount ?? 0), 0);
    const invoiced = events.filter((e) => e.step === 'invoice' && e.status !== 'Cancelled').reduce((n, e) => n + (e.amount ?? 0), 0);
    const received = events.filter((e) => e.step === 'payment').reduce((n, e) => n + (e.amount ?? 0), 0);
    const talks = events.filter((e) => ['mail', 'whatsapp', 'call', 'chat', 'crm'].includes(e.channel)).length;
    const days = first ? Math.max(0, Math.round((Date.now() - new Date(first).getTime()) / 86400000)) : 0;
    const stepsDone = STEPS.filter((s) => events.some((e) => e.step === s.key)).length;
    return { first, ordered, invoiced, received, talks, days, stepsDone };
  }, [events]);

  const sel = selected !== null ? levels[selected] : null;
  const toggleChannel = (c: JourneyChannel) => { setChannels((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; }); setSelected(null); setReplayAt(null); setPlay((p) => p + 1); };

  return (
    <div ref={rootRef} className={`px-3 py-2 flex flex-col gap-1.5 ${full ? 'fixed inset-0 z-[300] bg-slate-50 overflow-hidden' : ''}`}>
      {/* header: title, customer, summary */}
      <div className="flex flex-wrap items-center gap-2 bg-white rounded-xl border border-slate-200 shadow-sm px-3 py-1.5">
        <motion.span initial={{ rotate: -20, scale: 0.6 }} animate={{ rotate: 0, scale: 1 }} className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-white flex items-center justify-center shadow">
          <RouteIcon size={16} />
        </motion.span>
        <h1 className="text-sm font-extrabold text-slate-800">Customer Roadmap</h1>

        {pick && data && !loading && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {[
              { l: 'Since', v: kpi.first ? `${shortDate(kpi.first)} · ${kpi.days}d`  : '—', c: 'bg-blue-50 text-blue-800 border-blue-200' },
              { l: 'Steps', v: `${kpi.stepsDone} / ${STEPS.length}`, c: 'bg-violet-50 text-violet-800 border-violet-200' },
              { l: 'Ordered', v: inr(kpi.ordered), c: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
              { l: 'Invoiced', v: inr(kpi.invoiced), c: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
              { l: 'Received', v: inr(kpi.received), c: 'bg-lime-50 text-green-800 border-lime-200' },
              { l: 'Talks', v: String(kpi.talks), c: 'bg-orange-50 text-orange-800 border-orange-200' },
            ].map((k, i) => (
              <motion.span key={k.l} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
                className={`px-2 py-0.5 rounded-full border font-semibold ${k.c}`}>
                <span className="opacity-70">{k.l}</span> <b>{k.v}</b>
              </motion.span>
            ))}
          </div>
        )}

        <div ref={boxRef} className="relative ml-auto w-full sm:w-72">
          <Building2 className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={open ? query : (pick || query)}
            onFocus={() => setOpen(true)}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            placeholder={listLoading ? 'Loading customers…' : 'Pick a customer company…'}
            className="w-full h-8 pl-8 pr-8 text-sm border border-indigo-300 rounded-lg bg-indigo-50/50 focus:outline-none focus:border-indigo-500 focus:bg-white"
          />
          {pick ? (
            <button type="button" onClick={() => choose('')} title="Clear" className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"><X size={14} /></button>
          ) : <Search className="w-3.5 h-3.5 absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />}
          <AnimatePresence>
            {open && (
              <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
                className="absolute z-30 mt-1 w-full max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-xl">
                {!matches.length && <p className="px-3 py-2 text-xs text-slate-400">No customer found</p>}
                {matches.map((c) => (
                  <button key={c.key} type="button" onClick={() => choose(c.name)}
                    className={`w-full text-left px-3 py-1.5 text-sm hover:bg-indigo-50 flex justify-between gap-2 ${c.name === pick ? 'bg-indigo-50 font-semibold' : ''}`}>
                    <span className="truncate">{c.name}</span>
                    <span className="text-[10px] text-slate-400 shrink-0">{c.count} record{c.count === 1 ? '' : 's'}</span>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {pick && (
          <>
            {replayAt === null ? (
              <button type="button" onClick={startReplay} title="Play the roadmap from the first activity to the last" className="h-8 px-2.5 flex items-center gap-1 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50">
                <Play size={13} /> Replay
              </button>
            ) : (
              <button type="button" onClick={stopReplay} title="Stop and show everything" className="h-8 px-2.5 flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100">
                <Square size={11} className="fill-current" /> Stop · {Math.min(replayAt + 1, levels.length)} / {levels.length}
              </button>
            )}
            <button type="button" onClick={() => void load(pick)} title="Reload" className="h-8 w-8 flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </>
        )}
        <button type="button" onClick={() => void toggleFull()} title={full ? 'Exit full screen (Esc)' : 'View in full screen'}
          className={`h-8 px-2.5 flex items-center gap-1 rounded-lg text-xs font-semibold border ${full ? 'bg-slate-800 text-white border-slate-800 hover:bg-slate-700' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}>
          {full ? <Minimize2 size={13} /> : <Maximize2 size={13} />} {full ? 'Exit full screen' : 'Full screen'}
        </button>
      </div>

      {/* channel filter */}
      {pick && data && !loading && (
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => { setChannels(new Set()); setSelected(null); setReplayAt(null); setPlay((p) => p + 1); }}
            className={`h-6 px-2 text-[11px] font-bold rounded-full border ${!channels.size ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'}`}>
            All · {events.length}
          </button>
          {(Object.keys(CH_STYLE) as JourneyChannel[]).filter((c) => counts.get(c)).map((c) => {
            const on = channels.has(c);
            const s = CH_STYLE[c];
            return (
              <button key={c} type="button" onClick={() => toggleChannel(c)}
                className={`h-6 pl-1 pr-2 text-[11px] font-bold rounded-full border flex items-center gap-1 transition-all ${on ? `bg-gradient-to-r ${s.grad} text-white border-transparent shadow` : `bg-white ${s.text} border-slate-300 hover:bg-slate-50`}`}>
                <span className={`w-4 h-4 rounded-full flex items-center justify-center [&_svg]:w-2.5 [&_svg]:h-2.5 ${on ? 'bg-white/25' : `bg-gradient-to-br ${s.grad} text-white`}`}>{s.icon}</span>
                {s.label} · {counts.get(c)}
              </button>
            );
          })}
          {!!data.skipped.length && <span className="ml-auto text-[10px] text-slate-400">Not included (not set up / no access): {data.skipped.join(', ')}</span>}
        </div>
      )}

      <div ref={fitRef} style={{ height: fitH }} className="flex gap-2 min-h-0">
        {/* no customer yet: the busiest ones */}
        {!pick && (
          <div className="flex-1 overflow-y-auto bg-white rounded-xl border border-slate-200 shadow-sm p-3">
            <p className="text-xs font-bold text-slate-600 mb-2 flex items-center gap-1.5"><Sparkles size={14} className="text-indigo-500" /> Select a customer to view its journey. Most active customers:</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-2">
              {customers.slice(0, 30).map((c, i) => {
                const g = ['border-l-blue-500', 'border-l-violet-500', 'border-l-emerald-500', 'border-l-amber-500', 'border-l-teal-500', 'border-l-fuchsia-500', 'border-l-indigo-500', 'border-l-lime-500'][i % 8];
                return (
                  <motion.button key={c.key} type="button" onClick={() => choose(c.name)}
                    initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.02 }}
                    whileHover={{ y: -2 }}
                    className={`text-left rounded-lg border border-slate-200 border-l-4 bg-white px-3 py-2 shadow-sm hover:shadow-md ${g}`}>
                    <p className="text-xs font-semibold text-slate-800 line-clamp-2">{c.name}</p>
                    <p className="text-[10px] text-slate-500 mt-0.5">{c.count} record{c.count === 1 ? '' : 's'}</p>
                  </motion.button>
                );
              })}
              {listLoading && <p className="text-xs text-slate-400">Loading…</p>}
            </div>
          </div>
        )}

        {pick && loading && (
          <div className="flex-1 bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col items-center justify-center gap-3">
            <div className="w-7 h-7 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-slate-500">Loading {pick}'s history…</p>
          </div>
        )}

        {pick && data && !loading && (
          <>
            {/* stage tracker + timeline */}
            <JourneyMap levels={levels} selected={selected} onSelect={pickLevel} play={play} lastEvent={lastEvent} customer={pick} shown={replayAt} />

            {/* the level card */}
            <div className="w-64 xl:w-72 shrink-0 bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col overflow-hidden">
              <AnimatePresence mode="wait">
                {sel && sel.kind === 'event' ? (() => {
                  const e = sel.ev;
                  const s = styleOf(e);
                  return (
                    <motion.div key={e.id} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="flex flex-col h-full">
                      <div className={`bg-gradient-to-br ${s.grad} text-white px-3 py-2.5`}>
                        <div className="flex items-center gap-2">
                          <span className="w-9 h-9 rounded-full bg-white/25 flex items-center justify-center [&_svg]:w-5 [&_svg]:h-5">{s.icon}</span>
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-white/80">Step {sel.n} of {lastEvent + 1} · {e.step ? STEP_STYLE[e.step].label : CH_STYLE[e.channel].label}</p>
                            <p className="text-sm font-extrabold leading-tight">{e.title}</p>
                          </div>
                        </div>
                        <p className="mt-1.5 text-[11px] text-white/90">{fullDate(e.at)}{timeOf(e) ? ` · ${timeOf(e)}` : ''}</p>
                      </div>
                      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2 text-xs">
                        {e.status && <p><span className="text-slate-400">Status</span> <b className="ml-1 px-1.5 rounded bg-slate-100 text-slate-700">{e.status}</b></p>}
                        {!!e.amount && <p className="text-lg font-black text-slate-800">{inr(e.amount)}</p>}
                        {e.qty !== undefined && e.qty !== null && e.qty !== '' && <p><span className="text-slate-400">Quantity</span> <b className="ml-1">{e.qty}</b></p>}
                        {e.direction && <p className={`font-bold ${e.direction === 'in' ? 'text-sky-600' : 'text-emerald-600'}`}>{e.direction === 'in' ? '← From the customer' : '→ To the customer'}</p>}
                        {e.detail && <p className="text-slate-700 leading-relaxed whitespace-pre-line">{e.detail}</p>}
                        {e.who && <p className="text-[11px] text-slate-400">{e.who}</p>}
                      </div>
                      <div className="flex items-center justify-between px-2 py-1.5 border-t border-slate-100">
                        <button type="button" disabled={selected === 0} onClick={() => { setReplayAt(null); setSelected((v) => Math.max(0, (v ?? 0) - 1)); }}
                          className="h-7 px-2 rounded-md text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30 flex items-center"><ChevronLeft size={14} /> Back</button>
                        <span className="text-[10px] text-slate-400">{sel.n} of {lastEvent + 1}</span>
                        <button type="button" disabled={selected === null || selected >= lastEvent} onClick={() => { setReplayAt(null); setSelected((v) => Math.min(lastEvent, (v ?? 0) + 1)); }}
                          className="h-7 px-2 rounded-md text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30 flex items-center">Next <ChevronRight size={14} /></button>
                      </div>
                    </motion.div>
                  );
                })() : sel && sel.kind === 'locked' ? (
                  <motion.div key="locked" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-4 text-center text-xs text-slate-500">
                    <Lock className="mx-auto mb-2 w-8 h-8 text-slate-300" /> {STEP_STYLE[sel.step].label} has not happened yet.
                  </motion.div>
                ) : (
                  <motion.div key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-4 text-center text-xs text-slate-500">Click an activity to read it.</motion.div>
                )}
              </AnimatePresence>
              {/* step legend */}
              <div className="border-t border-slate-100 px-2 py-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5">
                {STEPS.map((st) => {
                  const done = events.some((e) => e.step === st.key);
                  const s = STEP_STYLE[st.key];
                  return (
                    <span key={st.key} className={`flex items-center gap-1 text-[10px] font-semibold ${done ? s.text : 'text-slate-300'}`}>
                      <span className={`w-3 h-3 rounded-full ${done ? `bg-gradient-to-br ${s.grad}` : 'bg-slate-200'}`} />{s.label}{done ? ' ✓' : ''}
                    </span>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---- the journey view ----------------------------------------------------------------------------------------------------
// 1. Stage tracker: the 8 stages of a sale with the first date of each and the days it took from the stage before.
// 2. Timeline: every activity in date order on one line (oldest at the top), with the time gap between activities,
//    month markers, and the stages still pending at the end. Click an activity to read it on the right.

const dayDiff = (a: string, b: string) => Math.round((new Date(b).setHours(0, 0, 0, 0) - new Date(a).setHours(0, 0, 0, 0)) / 86400000);
const gapText = (d: number) => (d <= 0 ? '' : d === 1 ? '1 day later' : d < 60 ? `${d} days later` : `${Math.round(d / 30)} months later`);
// who spoke: the customer (enquiry, their order, material sent in, payment, their mails / messages / calls) or us
const CUSTOMER_STEPS = new Set<JourneyStep>(['enquiry', 'order', 'inward', 'payment']);
const fromCustomer = (e: JourneyEvent) => (e.direction ? e.direction === 'in'
  : e.step ? CUSTOMER_STEPS.has(e.step) : e.channel === 'retail' || /^lead\b/i.test(e.title));

function JourneyMap({ levels: allLevels, selected, onSelect, play, lastEvent, customer, shown }: {
  levels: Level[]; selected: number | null; onSelect: (i: number) => void; play: number; lastEvent: number; customer: string; shown: number | null;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  // during a replay only the activities reached so far are on the road (and in the stage tracker)
  const replaying = shown !== null;
  const levels = replaying ? allLevels.slice(0, shown + 1) : allLevels;
  const evLevels = levels.filter((l): l is Extract<Level, { kind: 'event' }> => l.kind === 'event');

  // the stage tracker
  const stages = STEPS.map((s) => {
    const list = evLevels.filter((l) => l.ev.step === s.key);
    return { ...s, count: list.length, first: list[0]?.ev.at as string | undefined, amount: list.reduce((n, l) => n + (l.ev.amount ?? 0), 0) };
  });
  const reachedIdx = stages.reduce((n, s, i) => (s.count ? i : n), -1);
  const done = stages.filter((s) => s.count).length;

  // keep the selected activity in view
  useEffect(() => {
    if (selected === null) return;
    const el = boxRef.current?.querySelector<HTMLElement>(`[data-lv="${selected}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  return (
    <div className="flex-1 min-w-0 flex flex-col gap-2 min-h-0">
      {/* 1. stage tracker */}
      <div key={`t${play}`} className="bg-white rounded-xl border border-slate-200 shadow-sm px-4 pt-3 pb-2 shrink-0">
        <div className="flex items-center justify-between mb-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Sales stages</p>
          <p className="text-[11px] text-slate-500"><b className="text-slate-800">{done}</b> of {STEPS.length} completed</p>
        </div>
        <div className="relative grid" style={{ gridTemplateColumns: `repeat(${STEPS.length}, minmax(0, 1fr))` }}>
          <div className="absolute top-[15px] h-[3px] bg-slate-200 rounded" style={{ left: `${50 / STEPS.length}%`, right: `${50 / STEPS.length}%` }} />
          <motion.div className="absolute top-[15px] h-[3px] rounded bg-gradient-to-r from-blue-500 via-emerald-500 to-indigo-500"
            style={{ left: `${50 / STEPS.length}%` }}
            initial={{ width: 0 }} animate={{ width: reachedIdx <= 0 ? 0 : `${(reachedIdx / STEPS.length) * 100}%` }}
            transition={{ duration: 1, ease: 'easeOut' }} />
          {stages.map((s, i) => {
            const st = STEP_STYLE[s.key];
            const prev = stages.slice(0, i).reverse().find((p) => p.first);
            const took = s.first && prev?.first ? dayDiff(prev.first, s.first) : null;
            return (
              <motion.div key={s.key} className="relative flex flex-col items-center text-center px-1"
                initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.08 }}>
                <span className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center [&_svg]:w-4 [&_svg]:h-4 ${
                  s.count ? `bg-gradient-to-br ${st.grad} text-white shadow` : 'bg-white text-slate-300 border-2 border-slate-200'}`}>
                  {s.count ? <Check className="!w-4 !h-4" strokeWidth={3} /> : st.icon}
                </span>
                <span className={`mt-1 text-[11px] font-bold ${s.count ? 'text-slate-800' : 'text-slate-400'}`}>{st.label}</span>
                <span className="text-[10px] text-slate-500 leading-tight">{s.first ? fullDate(s.first).replace(/^\w+, /, '') : 'Pending'}</span>
                {took !== null && i > 0 && <span className="text-[10px] font-semibold text-slate-400 leading-tight">{took === 0 ? 'same day' : `+${took} d`}</span>}
              </motion.div>
            );
          })}
        </div>
      </div>

      {/* 2. the road: the customer's messages on the left (white), ours on the right (green), like a WhatsApp chat */}
      <div ref={boxRef} className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 shadow-sm bg-[#efeae2]">
        <div className="sticky top-0 z-20 grid grid-cols-[1fr_120px_1fr] text-[10px] font-bold uppercase tracking-wider bg-[#efeae2]/95 backdrop-blur border-b border-slate-200">
          <span className="px-3 py-1 text-right text-slate-600 truncate">{customer || 'Customer'}</span>
          <span />
          <span className="px-3 py-1 text-emerald-700">Our side</span>
        </div>
        {!evLevels.length && <p className="py-10 text-center text-sm text-slate-500">No activity found for this customer.</p>}
        <div key={`l${play}`} className="relative px-2 pb-3">
          {/* the road: asphalt with white edges and a dashed yellow centre line */}
          <motion.div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[120px] origin-top bg-slate-600 border-x-[5px] border-white shadow-[0_0_0_4px_rgba(148,163,184,0.35)]"
            initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.9, ease: 'easeOut' }}>
            <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[3px]"
              style={{ backgroundImage: 'repeating-linear-gradient(to bottom, #facc15 0 18px, transparent 18px 34px)' }} />
          </motion.div>
          {levels.map((lv, i) => {
            const prevEv = i > 0 && levels[i - 1].kind === 'event' ? (levels[i - 1] as any).ev as JourneyEvent : null;
            const delay = replaying ? 0.05 : 0.2 + Math.min(i, 30) * 0.05;
            if (lv.kind === 'locked') {
              const st = STEP_STYLE[lv.step];
              return (
                <motion.div key={`p-${lv.step}`} data-lv={i} className="relative flex justify-center py-1"
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay }}>
                  <span className="relative z-10 text-[10px] font-semibold text-slate-500 border border-dashed border-slate-400 rounded-md px-2.5 py-0.5 bg-white/90 shadow-sm">
                    {st.label} · pending
                  </span>
                </motion.div>
              );
            }
            const e = lv.ev;
            const s = styleOf(e);
            const theirs = fromCustomer(e);
            const isSel = selected === i;
            const newDay = !prevEv || dayDiff(prevEv.at, e.at) !== 0;
            const gap = prevEv ? dayDiff(prevEv.at, e.at) : 0;
            return (
              <div key={e.id} data-lv={i}>
                {newDay && (
                  <div className="relative flex justify-center pt-1 pb-0.5">
                    <span className="relative z-10 text-[10px] font-semibold text-slate-600 bg-white rounded-md px-2.5 py-0.5 shadow-sm">
                      {fullDate(e.at).replace(/^\w+, /, '')}{gap > 0 ? ` · ${gapText(gap)}` : ''}
                    </span>
                  </div>
                )}
                <div className="relative grid grid-cols-[1fr_120px_1fr] items-center py-0.5">
                  {/* the marker on the road */}
                  <motion.span className={`col-start-2 row-start-1 justify-self-center z-10 w-7 h-7 rounded-full border-2 border-white shadow bg-gradient-to-br ${s.grad} text-white flex items-center justify-center [&_svg]:w-3.5 [&_svg]:h-3.5 ${isSel ? 'ring-2 ring-amber-300' : ''}`}
                    initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: delay + 0.05, type: 'spring', stiffness: 400, damping: 20 }}>{s.icon}</motion.span>
                  {/* the message */}
                  <motion.button type="button" onClick={() => onSelect(i)}
                    initial={{ opacity: 0, x: theirs ? -16 : 16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay, duration: 0.35, ease: 'easeOut' }}
                    className={`row-start-1 relative max-w-[96%] text-left rounded-lg px-2 py-1 shadow-sm transition-shadow hover:shadow-md ${
                      theirs ? 'col-start-1 justify-self-end mr-2 bg-white rounded-tr-none' : 'col-start-3 justify-self-start ml-2 bg-[#d9fdd3] rounded-tl-none'} ${
                      isSel ? 'ring-2 ring-indigo-400' : ''}`}>
                    {/* the bubble tail */}
                    <span className={`absolute top-0 w-2.5 h-2.5 ${theirs ? '-right-2 bg-white' : '-left-2 bg-[#d9fdd3]'}`}
                      style={{ clipPath: theirs ? 'polygon(0 0, 100% 0, 0 100%)' : 'polygon(0 0, 100% 0, 100% 100%)' }} />
                    <div className="flex items-baseline gap-1.5 min-w-0">
                      <span className={`text-[10px] font-bold shrink-0 ${s.text}`}>{e.step ? STEP_STYLE[e.step].label : CH_STYLE[e.channel].label}</span>
                      <span className="text-xs font-semibold text-slate-800 min-w-0 truncate">{e.title}</span>
                      {!!e.amount && <span className="text-xs font-bold text-slate-800 tabular-nums shrink-0">{inr(e.amount)}</span>}
                    </div>
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span className="text-[10px] text-slate-600 min-w-0 truncate flex-1">
                        {e.status && <span className="font-semibold">{e.status}</span>}
                        {e.status && e.detail ? ' · ' : ''}{e.detail}{e.who ? ` · ${e.who}` : ''}
                      </span>
                      <span className="text-[9px] text-slate-400 shrink-0 whitespace-nowrap">
                        {timeOf(e) || shortDate(e.at)}{!theirs && <CheckCheck className="inline w-3 h-3 ml-0.5 text-sky-500" />}
                      </span>
                    </div>
                  </motion.button>
                </div>
              </div>
            );
          })}
          {lastEvent >= 0 && <div className="h-2" />}
        </div>
      </div>
    </div>
  );
}
