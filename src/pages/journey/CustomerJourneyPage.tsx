// Overview → Customer Journey: pick a customer company and walk its road with us as a level map — every step
// (enquiry, quotation, order, inward, production, delivery, invoice, payment) and every conversation (mail, WhatsApp,
// calls, BI Chat, retail, CRM) is one level, in date order, on a winding road. Steps not reached yet wait as locked
// levels at the end. Click a level to read it on the right.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Route as RouteIcon, Search, RefreshCw, Inbox, FileText, ClipboardCheck, PackageOpen, Factory, Truck, Receipt, IndianRupee,
  Mail, MessageCircle, Phone, MessagesSquare, ShoppingBag, Target, X, Building2, Sparkles, Lock, Play, ChevronLeft, ChevronRight, Star, Flag, Trophy,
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
            {/* the level map: from the first enquiry at the bottom, climbing level by level */}
            <JourneyMap levels={levels} selected={selected} onSelect={setSelected} play={play} lastEvent={lastEvent} customer={pick} />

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

// ---- the climbing map --------------------------------------------------------------------------------------------------
// Start at the bottom with the first enquiry; the road winds upward level by level, date by date. Each new stage of the
// sale opens a new zone (banner + scenery); the customer's marker stands on the latest level; steps still to come wait
// locked above it, with the goal flag at the top.

const ZONE_NAME: Record<JourneyStep, string> = {
  enquiry: 'Enquiry Gate', quotation: 'Quotation Valley', order: 'Order Harbour', inward: 'Inward Station',
  production: 'Production Works', dc: 'Delivery Highway', invoice: 'Invoice Square', payment: 'Payment Summit',
};
const ZONE_BG: Record<JourneyStep, string> = {
  enquiry: '#dbeafe', quotation: '#ede9fe', order: '#d1fae5', inward: '#fef9c3',
  production: '#ccfbf1', dc: '#fae8ff', invoice: '#e0e7ff', payment: '#ecfccb',
};
const SP = 96;        // vertical distance between two levels
const TOP = 170;      // room above the last level (goal flag)
const BOTTOM = 120;   // room below the first level (start)
const rnd = (i: number) => { const x = Math.sin(i * 9301 + 49297) * 233280; return x - Math.floor(x); };

function JourneyMap({ levels, selected, onSelect, play, lastEvent, customer }: {
  levels: Level[]; selected: number | null; onSelect: (i: number) => void; play: number; lastEvent: number; customer: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const H = TOP + BOTTOM + Math.max(0, levels.length - 1) * SP;
  const cx = w / 2;
  const amp = Math.max(60, Math.min(w * 0.28, 230));
  const pts = levels.map((_, i) => ({ x: cx + amp * Math.sin(i * 0.9), y: H - BOTTOM - i * SP }));

  // a smooth road through every level (Catmull-Rom → Bézier), starting below the first one
  const road = useMemo(() => {
    if (!pts.length) return '';
    const all = [{ x: pts[0].x - amp * 0.35, y: H - 20 }, ...pts];
    let d = `M ${all[0].x} ${all[0].y}`;
    for (let i = 0; i < all.length - 1; i++) {
      const p0 = all[i - 1] ?? all[i], p1 = all[i], p2 = all[i + 1], p3 = all[i + 2] ?? p2;
      d += ` C ${p1.x + (p2.x - p0.x) / 6} ${p1.y + (p2.y - p0.y) / 6}, ${p2.x - (p3.x - p1.x) / 6} ${p2.y - (p3.y - p1.y) / 6}, ${p2.x} ${p2.y}`;
    }
    return d;
  }, [pts, H, amp]); // eslint-disable-line react-hooks/exhaustive-deps

  // zones: a banner where the sale moves into a new stage (and one for what is still to come)
  const zones = useMemo(() => {
    const out: { i: number; step: JourneyStep; locked: boolean }[] = [];
    let cur: JourneyStep | null = null;
    levels.forEach((lv, i) => {
      const st = lv.kind === 'locked' ? lv.step : lv.ev.step;
      if (!st || st === cur) return;
      if (lv.kind === 'locked' && out.some((z) => z.locked)) return;
      cur = st;
      out.push({ i, step: st, locked: lv.kind === 'locked' });
    });
    return out;
  }, [levels]);

  const delayOf = (i: number) => 0.3 + Math.min(i, 45) * 0.11;
  const roadTime = 0.3 + Math.min(levels.length, 45) * 0.11;

  // the camera: start at the bottom, then climb to the latest level
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    const target = lastEvent >= 0 ? Math.max(0, H - BOTTOM - lastEvent * SP - el.clientHeight / 2) : el.scrollHeight;
    const t = window.setTimeout(() => el.scrollTo({ top: target, behavior: 'smooth' }), 450);
    return () => window.clearTimeout(t);
  }, [play, H, lastEvent]);

  const initials = customer.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]).join('').toUpperCase();

  return (
    <div ref={boxRef} className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden rounded-xl border-2 border-white shadow-md scroll-smooth"
      style={{ background: 'linear-gradient(to top, #86efac 0%, #bbf7d0 18%, #d9f99d 40%, #a5f3fc 72%, #c7d2fe 92%, #e0e7ff 100%)' }}>
      {!levels.length && <p className="py-10 text-center text-sm text-slate-600">Nothing found for {customer}.</p>}
      <div key={play} className="relative" style={{ height: H }}>
        {/* clouds */}
        {Array.from({ length: Math.max(3, Math.round(H / 420)) }).map((_, k) => (
          <motion.div key={`cl${k}`} className="absolute pointer-events-none"
            style={{ top: 30 + k * 420 + rnd(k) * 120, left: `${(rnd(k + 7) * 70 + 5).toFixed(1)}%` }}
            animate={{ x: [0, 40, 0] }} transition={{ repeat: Infinity, duration: 14 + k * 3, ease: 'easeInOut' }}>
            <div className="relative w-28 h-8 opacity-80">
              <span className="absolute left-0 bottom-0 w-16 h-6 rounded-full bg-white" />
              <span className="absolute left-6 bottom-1 w-14 h-8 rounded-full bg-white" />
              <span className="absolute left-14 bottom-0 w-14 h-6 rounded-full bg-white" />
            </div>
          </motion.div>
        ))}

        {/* zone scenery: a soft hill and the stage's landmark on the open side of the road */}
        {zones.map((z, k) => {
          const p = pts[z.i];
          if (!p) return null;
          const left = p.x > cx;
          const s = STEP_STYLE[z.step];
          return (
            <div key={`sc${k}`} className="absolute pointer-events-none" style={{ top: p.y - 70, [left ? 'left' : 'right']: 8 } as any}>
              <div className="relative w-40 h-28">
                <span className="absolute bottom-0 left-0 w-40 h-14 rounded-[50%]" style={{ background: z.locked ? '#e2e8f0' : ZONE_BG[z.step] }} />
                <motion.span initial={{ scale: 0, y: 20 }} animate={{ scale: 1, y: 0 }} transition={{ delay: delayOf(z.i), type: 'spring', stiffness: 200, damping: 12 }}
                  className={`absolute bottom-6 left-12 w-14 h-14 rounded-2xl rotate-[-6deg] flex items-center justify-center text-white shadow-lg bg-gradient-to-br ${z.locked ? 'from-slate-300 to-slate-400' : s.grad} [&_svg]:w-7 [&_svg]:h-7`}>
                  {s.icon}
                </motion.span>
                <span className="absolute bottom-3 left-2 text-emerald-600/70"><svg width="22" height="30" viewBox="0 0 22 30"><path d="M11 0 L22 20 H0 Z" fill="currentColor" /><rect x="9" y="20" width="4" height="10" fill="#92400e" /></svg></span>
                <span className="absolute bottom-2 right-3 text-emerald-700/60"><svg width="16" height="24" viewBox="0 0 22 30"><path d="M11 0 L22 20 H0 Z" fill="currentColor" /><rect x="9" y="20" width="4" height="10" fill="#92400e" /></svg></span>
              </div>
            </div>
          );
        })}

        {/* road */}
        <svg className="absolute inset-0 w-full" style={{ height: H }} aria-hidden>
          <path d={road} fill="none" stroke="rgba(15,23,42,0.12)" strokeWidth={30} strokeLinecap="round" transform="translate(0,5)" />
          <motion.path d={road} fill="none" stroke="#ffffff" strokeWidth={26} strokeLinecap="round"
            initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: roadTime, ease: 'easeInOut' }} />
          <motion.path d={road} fill="none" stroke="#60a5fa" strokeWidth={12} strokeDasharray="14 10" strokeLinecap="butt"
            initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: roadTime, ease: 'easeInOut' }} />
        </svg>

        {/* zone banners */}
        {zones.map((z, k) => {
          const p = pts[z.i];
          if (!p) return null;
          const s = STEP_STYLE[z.step];
          const y = p.y + SP / 2 - 4;
          return (
            <motion.div key={`zb${k}`} className="absolute z-10 flex justify-center pointer-events-none" style={{ top: y - 13, left: 0, right: 0 }}
              initial={{ opacity: 0, scaleX: 0.2 }} animate={{ opacity: 1, scaleX: 1 }} transition={{ delay: delayOf(z.i) - 0.1, duration: 0.4 }}>
              <span className={`px-4 py-1 text-[11px] font-black uppercase tracking-wider text-white rounded-md shadow-md bg-gradient-to-r ${z.locked ? 'from-slate-400 to-slate-500' : s.grad}`}
                style={{ clipPath: 'polygon(0 0, 100% 0, 96% 50%, 100% 100%, 0 100%, 4% 50%)' }}>
                {z.locked ? 'Coming up' : ZONE_NAME[z.step]}
              </span>
            </motion.div>
          );
        })}

        {/* start */}
        {pts[0] && (
          <motion.div className="absolute z-10 flex flex-col items-center" style={{ left: pts[0].x - amp * 0.35 - 30, top: H - 58, width: 60 }}
            initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
            <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black shadow flex items-center gap-1"><Flag className="w-3 h-3 fill-white" /> START</span>
          </motion.div>
        )}

        {/* goal */}
        {pts.length > 0 && (
          <motion.div className="absolute z-10 flex flex-col items-center" style={{ left: cx - 60, top: 24, width: 120 }}
            initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: roadTime }}>
            <span className="w-12 h-12 rounded-full bg-gradient-to-br from-yellow-300 to-amber-500 border-4 border-white shadow-lg flex items-center justify-center"><Trophy className="w-6 h-6 text-white" /></span>
            <span className="mt-1 text-[10px] font-black text-amber-700 bg-white/80 rounded px-1.5">GOAL · PAID IN FULL</span>
          </motion.div>
        )}

        {/* levels */}
        {levels.map((lv, i) => {
          const p = pts[i];
          const tagLeft = p.x < cx;    // the label sits on the outer side, away from the road
          if (lv.kind === 'locked') {
            const s = STEP_STYLE[lv.step];
            return (
              <motion.div key={`lk-${lv.step}`} className="absolute z-20" style={{ left: p.x - 24, top: p.y - 24 }}
                initial={{ opacity: 0, scale: 0 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: delayOf(i), type: 'spring', stiffness: 300, damping: 15 }}>
                <button type="button" onClick={() => onSelect(i)} className="relative w-12 h-12 rounded-full bg-gradient-to-b from-slate-200 to-slate-400 border-4 border-white flex items-center justify-center"
                  style={{ boxShadow: '0 5px 0 rgba(15,23,42,.2), inset 0 -4px 0 rgba(0,0,0,.12)' }}>
                  <Lock className="w-5 h-5 text-white drop-shadow" />
                </button>
                <span className={`absolute top-3 whitespace-nowrap text-[10px] font-bold text-slate-500 bg-white/80 rounded-full px-2 py-0.5 ${tagLeft ? 'right-14' : 'left-14'}`}>{s.label} · not yet</span>
              </motion.div>
            );
          }
          const e = lv.ev;
          const s = styleOf(e);
          const main = !!e.step;
          const size = main ? 56 : 42;
          const isSel = selected === i;
          const isLast = i === lastEvent;
          return (
            <motion.div key={e.id} className="absolute z-20" style={{ left: p.x - size / 2, top: p.y - size / 2 }}
              initial={{ opacity: 0, scale: 0, y: 24 }} animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ delay: delayOf(i), type: 'spring', stiffness: 330, damping: 14 }}>
              {isLast && (
                <motion.span className={`absolute inset-0 rounded-full bg-gradient-to-br ${s.grad}`}
                  animate={{ scale: [1, 1.8], opacity: [0.6, 0] }} transition={{ repeat: Infinity, duration: 1.6, delay: roadTime }} />
              )}
              <motion.button type="button" onClick={() => onSelect(i)} whileHover={{ scale: 1.15 }} whileTap={{ scale: 0.92 }}
                className={`relative rounded-full bg-gradient-to-b ${s.grad} border-4 ${isSel ? 'border-yellow-300' : 'border-white'} text-white flex items-center justify-center`}
                style={{ width: size, height: size, boxShadow: '0 6px 0 rgba(15,23,42,.22), inset 0 -5px 0 rgba(0,0,0,.15), inset 0 4px 0 rgba(255,255,255,.35)' }}
                title={`${e.title} · ${shortDate(e.at)}`}>
                <span className={`font-black drop-shadow ${main ? 'text-lg' : 'text-sm'}`}>{lv.n}</span>
                <span className={`absolute -top-2 -right-2 rounded-full bg-white shadow flex items-center justify-center ${s.text} ${main ? 'w-6 h-6 [&_svg]:w-3.5 [&_svg]:h-3.5' : 'w-5 h-5 [&_svg]:w-3 [&_svg]:h-3'}`}>{s.icon}</span>
              </motion.button>
              {main && (
                <div className="absolute left-1/2 -translate-x-1/2 -bottom-4 flex gap-0.5">
                  {[0, 1, 2].map((k) => (
                    <motion.span key={k} initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} transition={{ delay: delayOf(i) + 0.15 + k * 0.08 }}>
                      <Star className={`w-3.5 h-3.5 ${k === 1 ? '-mt-1' : ''} text-yellow-400 fill-yellow-300 drop-shadow`} />
                    </motion.span>
                  ))}
                </div>
              )}
              <motion.div initial={{ opacity: 0, x: tagLeft ? 10 : -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: delayOf(i) + 0.1 }}
                onClick={() => onSelect(i)}
                className={`absolute top-1/2 -translate-y-1/2 cursor-pointer whitespace-nowrap rounded-xl bg-white/90 shadow px-2 py-0.5 border ${isSel ? 'border-yellow-400' : 'border-white'} ${tagLeft ? 'right-full mr-3 text-right' : 'left-full ml-3'}`}>
                <p className={`text-[11px] font-extrabold leading-tight ${s.text}`}>{clip(e.title, 26)}</p>
                <p className="text-[10px] font-semibold text-slate-500 leading-tight">{shortDate(e.at)}{e.amount ? ` · ${inr(e.amount)}` : ''}</p>
              </motion.div>
              {isLast && (
                <motion.div className="absolute left-1/2 -translate-x-1/2 flex flex-col items-center" style={{ bottom: size + 4 }}
                  initial={{ opacity: 0, y: -30 }} animate={{ opacity: 1, y: [0, -6, 0] }}
                  transition={{ opacity: { delay: roadTime }, y: { delay: roadTime, repeat: Infinity, duration: 1.2 } }}>
                  <span className="w-9 h-9 rounded-full bg-gradient-to-br from-fuchsia-500 to-indigo-600 border-[3px] border-white shadow-lg text-white text-xs font-black flex items-center justify-center">{initials || '★'}</span>
                  <span className="w-0 h-0 border-l-[6px] border-r-[6px] border-t-[8px] border-l-transparent border-r-transparent border-t-white -mt-0.5" />
                </motion.div>
              )}
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
