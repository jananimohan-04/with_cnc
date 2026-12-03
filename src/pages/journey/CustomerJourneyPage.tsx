// Overview → Customer Journey: pick a customer company and walk its road with us as a level map — every step
// (enquiry, quotation, order, inward, production, delivery, invoice, payment) and every conversation (mail, WhatsApp,
// calls, BI Chat, retail, CRM) is one level, in date order, on a winding road. Steps not reached yet wait as locked
// levels at the end. Click a level to read it on the right.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Route as RouteIcon, Search, RefreshCw, Inbox, FileText, ClipboardCheck, PackageOpen, Factory, Truck, Receipt, IndianRupee,
  Mail, MessageCircle, Phone, MessagesSquare, ShoppingBag, Target, X, Building2, Sparkles, Lock, Play, ChevronLeft, ChevronRight, Star, Flag,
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

const NODE = 54;      // level circle size
const ROW_H = 118;    // distance between two rows of the road
const PAD_X = 56;
const PAD_Y = 52;

/** Fill the window below the element (the page fits the screen; the map scrolls inside). */
function useFitHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [h, setH] = useState<number>(500);
  useLayoutEffect(() => {
    const fit = () => { const el = ref.current; if (!el) return; setH(Math.max(320, window.innerHeight - el.getBoundingClientRect().top - 44)); };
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
  const boxRef = useRef<HTMLDivElement>(null);
  const [fitRef, fitH] = useFitHeight<HTMLDivElement>();
  const mapRef = useRef<HTMLDivElement>(null);
  const [mapW, setMapW] = useState(900);

  useEffect(() => {
    setListLoading(true);
    void listJourneyCustomers().then((c) => { setCustomers(c); setListLoading(false); });
  }, [company?.id]);

  const load = async (name: string) => {
    if (!name) { setData(null); return; }
    setLoading(true); setData(null); setChannels(new Set()); setSelected(null);
    const r = await loadJourney(name, company?.id ?? null);
    setData(r); setLoading(false); setPlay((p) => p + 1);
  };
  useEffect(() => { void load(pick); }, [pick, company?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  useEffect(() => {
    const el = mapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setMapW(el.clientWidth));
    ro.observe(el);
    setMapW(el.clientWidth);
    return () => ro.disconnect();
  }, [data, loading]);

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
  useEffect(() => { if (selected === null && lastEvent >= 0) setSelected(lastEvent); }, [lastEvent, selected]);

  // geometry: a snake road, left → right, then right → left on the next row
  const geo = useMemo(() => {
    const inner = Math.max(240, mapW - PAD_X * 2);
    const cols = Math.max(3, Math.min(10, Math.floor(inner / 128)));
    const cell = inner / cols;
    const pts = levels.map((_, i) => {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const col = r % 2 === 0 ? c : cols - 1 - c;
      const wave = (c % 2 === 0 ? -1 : 1) * 10;   // a gentle up / down so it reads as a path, not a grid
      return { x: PAD_X + cell * (col + 0.5), y: PAD_Y + r * ROW_H + wave, r };
    });
    let d = '';
    pts.forEach((p, i) => {
      if (i === 0) { d = `M ${p.x} ${p.y}`; return; }
      const a = pts[i - 1];
      if (a.r === p.r) {
        const mx = (a.x + p.x) / 2;
        d += ` C ${mx} ${a.y}, ${mx} ${p.y}, ${p.x} ${p.y}`;
      } else {
        const dir = a.r % 2 === 0 ? 1 : -1;     // the row ended on the right (1) or on the left (-1)
        const bulge = Math.min(PAD_X - 6, 46) + cell * 0.25;
        d += ` C ${a.x + dir * bulge} ${a.y}, ${p.x + dir * bulge} ${p.y}, ${p.x} ${p.y}`;
      }
    });
    const rows = pts.length ? pts[pts.length - 1].r + 1 : 1;
    return { pts, d, height: PAD_Y * 2 + (rows - 1) * ROW_H + 40 };
  }, [levels, mapW]);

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
  const delayOf = (i: number) => Math.min(i, 40) * 0.09;
  const roadTime = Math.min(levels.length, 40) * 0.09 + 0.3;
  const toggleChannel = (c: JourneyChannel) => { setChannels((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; }); setSelected(null); setPlay((p) => p + 1); };

  return (
    <div className="px-3 py-2 flex flex-col gap-1.5">
      {/* header: title, customer, summary */}
      <div className="flex flex-wrap items-center gap-2 bg-white rounded-xl border border-slate-200 shadow-sm px-3 py-1.5">
        <motion.span initial={{ rotate: -20, scale: 0.6 }} animate={{ rotate: 0, scale: 1 }} className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-white flex items-center justify-center shadow">
          <RouteIcon size={16} />
        </motion.span>
        <h1 className="text-sm font-extrabold text-slate-800">Customer Journey</h1>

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
            <button type="button" onClick={() => setPlay((p) => p + 1)} title="Play the journey again" className="h-8 px-2 flex items-center gap-1 rounded-lg bg-gradient-to-r from-fuchsia-500 to-indigo-500 text-white text-xs font-bold shadow hover:brightness-110">
              <Play size={13} /> Replay
            </button>
            <button type="button" onClick={() => void load(pick)} title="Reload" className="h-8 w-8 flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </>
        )}
      </div>

      {/* channel filter */}
      {pick && data && !loading && (
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => { setChannels(new Set()); setSelected(null); setPlay((p) => p + 1); }}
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
            <p className="text-xs font-bold text-slate-600 mb-2 flex items-center gap-1.5"><Sparkles size={14} className="text-fuchsia-500" /> Pick a customer to play its journey — the most active ones:</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-2">
              {customers.slice(0, 30).map((c, i) => {
                const g = Object.values(STEP_STYLE)[i % 8].grad;
                return (
                  <motion.button key={c.key} type="button" onClick={() => choose(c.name)}
                    initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: i * 0.03, type: 'spring', stiffness: 260, damping: 18 }}
                    whileHover={{ y: -4, scale: 1.04 }}
                    className={`text-left rounded-xl bg-gradient-to-br ${g} text-white px-3 py-2 shadow-md`}>
                    <p className="text-xs font-extrabold line-clamp-2 drop-shadow">{c.name}</p>
                    <p className="text-[10px] text-white/85 mt-0.5">{c.count} record{c.count === 1 ? '' : 's'}</p>
                  </motion.button>
                );
              })}
              {listLoading && <p className="text-xs text-slate-400">Loading…</p>}
            </div>
          </div>
        )}

        {pick && loading && (
          <div className="flex-1 bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col items-center justify-center gap-3">
            <div className="flex gap-2">
              {Object.values(STEP_STYLE).map((s, i) => (
                <motion.span key={i} className={`w-6 h-6 rounded-full bg-gradient-to-br ${s.grad} shadow`}
                  animate={{ y: [0, -12, 0] }} transition={{ repeat: Infinity, duration: 0.9, delay: i * 0.1 }} />
              ))}
            </div>
            <p className="text-xs text-slate-500">Tracing {pick}'s journey…</p>
          </div>
        )}

        {pick && data && !loading && (
          <>
            {/* the level map */}
            <div ref={mapRef} className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden rounded-xl border border-indigo-100 shadow-sm bg-[radial-gradient(circle_at_20%_10%,theme(colors.sky.100),transparent_40%),radial-gradient(circle_at_80%_60%,theme(colors.fuchsia.100),transparent_45%),linear-gradient(180deg,theme(colors.indigo.50),theme(colors.emerald.50))]">
              {!levels.length && <p className="py-10 text-center text-sm text-slate-500">Nothing found for {pick}.</p>}
              <div key={play} className="relative" style={{ height: geo.height }}>
                <svg className="absolute inset-0 w-full" style={{ height: geo.height }} aria-hidden>
                  {/* road: shadow, body, dashed centre line */}
                  <path d={geo.d} fill="none" stroke="rgba(15,23,42,0.10)" strokeWidth={30} strokeLinecap="round" transform="translate(0,4)" />
                  <motion.path d={geo.d} fill="none" stroke="#fde68a" strokeWidth={26} strokeLinecap="round"
                    initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: roadTime, ease: 'easeInOut' }} />
                  <motion.path d={geo.d} fill="none" stroke="#f59e0b" strokeWidth={3} strokeDasharray="2 12" strokeLinecap="round"
                    initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: roadTime, ease: 'easeInOut' }} />
                </svg>

                {levels.map((lv, i) => {
                  const p = geo.pts[i];
                  if (!p) return null;
                  const isSel = selected === i;
                  if (lv.kind === 'locked') {
                    const s = STEP_STYLE[lv.step];
                    return (
                      <motion.div key={`l-${lv.step}`} className="absolute flex flex-col items-center" style={{ left: p.x - 60, top: p.y - NODE / 2, width: 120 }}
                        initial={{ opacity: 0, scale: 0 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: delayOf(i), type: 'spring', stiffness: 300, damping: 16 }}>
                        <div className="relative rounded-full bg-gradient-to-br from-slate-200 to-slate-400 border-4 border-white shadow-md flex items-center justify-center text-white" style={{ width: NODE - 8, height: NODE - 8 }}>
                          <span className="opacity-40 [&_svg]:w-5 [&_svg]:h-5">{s.icon}</span>
                          <Lock className="absolute w-4 h-4 text-slate-600 -bottom-1 -right-1 bg-white rounded-full p-0.5 shadow" />
                        </div>
                        <span className="mt-1 text-[10px] font-bold text-slate-400 bg-white/70 rounded px-1">{s.label} · not yet</span>
                      </motion.div>
                    );
                  }
                  const e = lv.ev;
                  const s = styleOf(e);
                  const big = !!e.step;
                  const size = big ? NODE : NODE - 14;
                  const isLast = i === lastEvent;
                  return (
                    <motion.button key={e.id} type="button" onClick={() => setSelected(i)}
                      className="absolute flex flex-col items-center group" style={{ left: p.x - 64, top: p.y - size / 2, width: 128 }}
                      initial={{ opacity: 0, scale: 0, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }}
                      transition={{ delay: delayOf(i), type: 'spring', stiffness: 320, damping: 15 }}>
                      <div className="relative">
                        {isLast && (
                          <motion.span className={`absolute inset-0 rounded-full bg-gradient-to-br ${s.grad}`}
                            animate={{ scale: [1, 1.7], opacity: [0.55, 0] }} transition={{ repeat: Infinity, duration: 1.6, delay: roadTime }} />
                        )}
                        <motion.div whileHover={{ scale: 1.15, rotate: -4 }}
                          className={`relative rounded-full bg-gradient-to-br ${s.grad} text-white flex items-center justify-center border-4 border-white shadow-lg ${isSel ? `ring-4 ${s.ring} scale-110` : ''} [&_svg]:drop-shadow`}
                          style={{ width: size, height: size }}>
                          <span className={big ? '[&_svg]:w-6 [&_svg]:h-6' : '[&_svg]:w-4 [&_svg]:h-4'}>{s.icon}</span>
                          <span className="absolute -top-2 -left-2 min-w-[20px] h-5 px-1 rounded-full bg-white text-[10px] font-black text-slate-800 shadow flex items-center justify-center border border-slate-200">{lv.n}</span>
                          {big && <Star className="absolute -top-2 -right-2 w-4 h-4 text-yellow-400 fill-yellow-300 drop-shadow" />}
                        </motion.div>
                      </div>
                      <span className={`mt-1 max-w-[124px] truncate text-[10px] font-extrabold ${s.text} bg-white/85 rounded px-1 shadow-sm`}>{clip(e.title, 22)}</span>
                      <span className="text-[9px] font-semibold text-slate-600">{shortDate(e.at)}{e.amount ? ` · ${inr(e.amount)}` : ''}</span>
                    </motion.button>
                  );
                })}

                {/* start flag */}
                {geo.pts[0] && (
                  <motion.div className="absolute text-[9px] font-black text-emerald-700 flex items-center gap-0.5" style={{ left: Math.max(2, geo.pts[0].x - 60), top: geo.pts[0].y - 46 }}
                    initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
                    <Flag className="w-3.5 h-3.5 fill-emerald-400" /> START
                  </motion.div>
                )}
              </div>
            </div>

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
                            <p className="text-[10px] font-bold uppercase tracking-wider text-white/80">Level {sel.n} · {e.step ? STEP_STYLE[e.step].label : CH_STYLE[e.channel].label}</p>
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
                        <button type="button" disabled={selected === 0} onClick={() => setSelected((v) => Math.max(0, (v ?? 0) - 1))}
                          className="h-7 px-2 rounded-md text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30 flex items-center"><ChevronLeft size={14} /> Back</button>
                        <span className="text-[10px] text-slate-400">{sel.n} of {lastEvent + 1}</span>
                        <button type="button" disabled={selected === null || selected >= lastEvent} onClick={() => setSelected((v) => Math.min(lastEvent, (v ?? 0) + 1))}
                          className="h-7 px-2 rounded-md text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30 flex items-center">Next <ChevronRight size={14} /></button>
                      </div>
                    </motion.div>
                  );
                })() : sel && sel.kind === 'locked' ? (
                  <motion.div key="locked" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-4 text-center text-xs text-slate-500">
                    <Lock className="mx-auto mb-2 w-8 h-8 text-slate-300" /> {STEP_STYLE[sel.step].label} has not happened yet.
                  </motion.div>
                ) : (
                  <motion.div key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-4 text-center text-xs text-slate-500">Click a level on the road to read it.</motion.div>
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
