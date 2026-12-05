// Overview → Customer Roadmap: pick a customer company and walk its road with us as a level map — every step
// (enquiry, quotation, order, inward, production, delivery, invoice, payment) and every conversation (mail, WhatsApp,
// calls, BI Chat, retail, CRM) is one level, in date order, on a winding road. Steps not reached yet wait as locked
// levels at the end. Click a level to read it on the right.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Route as RouteIcon, Search, RefreshCw, Inbox, FileText, ClipboardCheck, PackageOpen, Factory, Truck, Receipt, IndianRupee,
  Mail, MessageCircle, Phone, MessagesSquare, ShoppingBag, Target, X, Building2, Sparkles, Lock, Play, ChevronLeft, ChevronRight, CheckCheck, Maximize2, Minimize2, Square, Pause, Rewind, FastForward, ArrowUp, ArrowDown, ShoppingCart, Package,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  STEPS, listJourneyCustomers, loadJourney, nameKey,
  type JourneyChannel, type JourneyCustomer, type JourneyEvent, type JourneyStep, type JourneyResult,
} from './journeyData';
import { listProducts, listProductCompanies, loadProductJourney, productKey, type RoadmapProduct, type ProductCompany } from './productData';
import { KIND_LABEL, loadPlan, matchPlan, planHours, type PlanMatch, type PlanStep, type ProductPlan } from './planData';
import { KIND_STYLE } from './ProductBlueprintPage';
import { Link } from 'react-router-dom';
import { ClipboardList } from 'lucide-react';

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
  purchase:   { label: 'Purchase & Service', icon: <ShoppingCart />, grad: 'from-amber-400 to-orange-600', ring: 'ring-orange-200', text: 'text-orange-700' },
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

// bright tiles for the product / customer pickers, a different colour for each tile
const TILE_COLORS = [
  'from-rose-500 to-pink-600', 'from-orange-500 to-amber-500', 'from-amber-400 to-yellow-500', 'from-lime-500 to-green-600',
  'from-emerald-500 to-teal-600', 'from-cyan-500 to-sky-600', 'from-blue-500 to-indigo-600', 'from-violet-500 to-purple-600',
  'from-fuchsia-500 to-pink-600', 'from-red-500 to-rose-600', 'from-teal-400 to-cyan-600', 'from-indigo-500 to-violet-600',
];
const tileCls = (i: number) => `text-left rounded-xl bg-gradient-to-br ${TILE_COLORS[i % TILE_COLORS.length]} px-3 py-2 shadow-md hover:shadow-lg hover:brightness-110 transition`;

type Level = { kind: 'event'; ev: JourneyEvent; n: number } | { kind: 'locked'; step: JourneyStep; n: number }
  | { kind: 'plan'; step: PlanStep; m: PlanMatch; at: string; n: number };
const levelAt = (l: Level) => (l.kind === 'event' ? l.ev.at : l.kind === 'plan' ? l.at : '');
const PLAN_STATE: Record<PlanMatch['state'], { label: string; cls: string }> = {
  done:     { label: 'Done on time', cls: 'bg-emerald-100 text-emerald-800' },
  late:     { label: 'Done late',    cls: 'bg-amber-100 text-amber-800' },
  overdue:  { label: 'Overdue',      cls: 'bg-rose-100 text-rose-700' },
  due:      { label: 'Due now',      cls: 'bg-sky-100 text-sky-800' },
  upcoming: { label: 'Upcoming',     cls: 'bg-slate-100 text-slate-600' },
};
const hrs = (min: number) => `${+(min / 60).toFixed(1)} h`;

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

export function CustomerJourneyPage() { return <RoadmapPage key="customer" mode="customer" />; }
/** Overview → Product Roadmap: a product, the companies that ordered it, then how that product was made for one company. */
export function ProductRoadmapPage() { return <RoadmapPage key="product" mode="product" />; }

function RoadmapPage({ mode }: { mode: 'customer' | 'product' }) {
  const isProduct = mode === 'product';
  const { company } = useAuth();
  const [params, setParams] = useSearchParams();
  // product mode: the product picked first, then one of the companies that ordered it
  const [product, setProduct] = useState(isProduct ? params.get('p') || '' : '');
  const [products, setProducts] = useState<RoadmapProduct[]>([]);
  const [prodCompanies, setProdCompanies] = useState<ProductCompany[]>([]);
  const [prodCoLoading, setProdCoLoading] = useState(false);
  const [customers, setCustomers] = useState<JourneyCustomer[]>([]);
  // product mode: the product's blueprint (Overview > Product Blueprint), shown on the left of the road against what happened
  const [plan, setPlan] = useState<ProductPlan | null>(null);
  const [planOn, setPlanOn] = useState(true);
  useEffect(() => {
    setPlan(null);
    if (!isProduct || !product) return;
    void loadPlan(product).then(setPlan).catch(() => setPlan(null));
  }, [isProduct, product, company?.id]);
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
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);   // 0.5 = slow, 1 = normal, 2 / 4 = fast forward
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
    if (isProduct) void listProducts().then((p) => { setProducts(p); setListLoading(false); });
    else void listJourneyCustomers().then((c) => { setCustomers(c); setListLoading(false); });
  }, [company?.id, isProduct]);
  // product mode: the companies that ordered the picked product
  useEffect(() => {
    if (!isProduct) return;
    setProdCompanies([]);
    if (!product) return;
    setProdCoLoading(true);
    void listProductCompanies(product).then((c) => { setProdCompanies(c); setProdCoLoading(false); });
  }, [product, isProduct, company?.id]);

  const load = async (name: string) => {
    if (!name || (isProduct && !product)) { setData(null); return; }
    setLoading(true); setData(null); setChannels(new Set()); setSelected(null); setReplayAt(null);
    const r = isProduct ? await loadProductJourney(product, name) : await loadJourney(name, company?.id ?? null);
    setData(r); setLoading(false); setPlay((p) => p + 1);
  };
  useEffect(() => { void load(pick); }, [pick, product, company?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const chooseProduct = (name: string) => {
    setProduct(name); setPick(''); setQuery(''); setOpen(false); setData(null);
    const p = new URLSearchParams(params);
    if (name) p.set('p', name); else p.delete('p');
    p.delete('c');
    setParams(p, { replace: true });
  };

  // the picker lists customers, or (product mode) products until one is picked
  const pickingProduct = isProduct && !product;
  const matches = useMemo(() => {
    if (pickingProduct) {
      const q = productKey(query);
      return (q ? products.filter((p) => p.key.includes(q)) : products).slice(0, 80)
        .map((p) => ({ key: p.key, name: p.name, note: `${p.companies} compan${p.companies === 1 ? 'y' : 'ies'}` }));
    }
    const list = isProduct ? prodCompanies.map((c) => ({ key: c.key, name: c.name, count: c.count })) : customers;
    const q = nameKey(query);
    return (q ? list.filter((c) => c.key.includes(q)) : list).slice(0, 60)
      .map((c) => ({ key: c.key, name: c.name, note: `${c.count} record${c.count === 1 ? '' : 's'}` }));
  }, [customers, products, prodCompanies, query, pickingProduct, isProduct]);
  const pickName = pickingProduct ? '' : pick;
  const onPick = (name: string) => (pickingProduct ? chooseProduct(name) : choose(name));

  const events = data?.events ?? [];
  const counts = useMemo(() => {
    const m = new Map<JourneyChannel, number>();
    events.forEach((e) => m.set(e.channel, (m.get(e.channel) ?? 0) + 1));
    return m;
  }, [events]);
  const shown = useMemo(() => (channels.size ? events.filter((e) => channels.has(e.channel)) : events), [events, channels]);

  // the levels: every event in date order, then the steps not reached yet, locked
  const planMatch = useMemo(() => (plan && plan.steps.length ? matchPlan(plan, events) : null), [plan, events]);
  const planMode = !!(isProduct && planOn && plan && planMatch && planMatch.size);
  const levels = useMemo<Level[]>(() => {
    if (planMode && plan && planMatch) {
      // the plan (left) and what happened (right) together, in date order; a planned step comes before what happened that day
      const all: Level[] = [
        ...plan.steps.filter((st) => planMatch.has(st.id)).map((st) => ({ kind: 'plan' as const, step: st, m: planMatch.get(st.id)!, at: planMatch.get(st.id)!.plannedAt, n: 0 })),
        ...shown.map((ev) => ({ kind: 'event' as const, ev, n: 0 })),
      ];
      all.sort((a, b) => { const x = levelAt(a); const y = levelAt(b); return x < y ? -1 : x > y ? 1 : a.kind === 'plan' ? -1 : 1; });
      return all.map((l, i) => ({ ...l, n: i + 1 }));
    }
    const out: Level[] = shown.map((ev, i) => ({ kind: 'event', ev, n: i + 1 }));
    if (!channels.size || channels.has('sales') || channels.has('production') || channels.has('finance')) {
      const reached = STEPS.reduce((n, s, i) => (events.some((e) => e.step === s.key) ? i : n), -1);
      STEPS.slice(reached + 1).forEach((s) => out.push({ kind: 'locked', step: s.key, n: out.length + 1 }));
    }
    return out;
  }, [shown, events, channels, planMode, plan, planMatch]);
  const lastEvent = levels.reduce((n, l, i) => (l.kind !== 'locked' ? i : n), -1);
  const planKpi = useMemo(() => {
    if (!planMatch) return null;
    const v = Array.from(planMatch.values());
    return { total: v.length, done: v.filter((m) => m.state === 'done' || m.state === 'late').length, late: v.filter((m) => m.state === 'late').length, overdue: v.filter((m) => m.state === 'overdue').length };
  }, [planMatch]);
  useEffect(() => { if (selected === null && lastEvent >= 0 && replayAt === null) setSelected(lastEvent); }, [lastEvent, selected, replayAt]);
  // the replay: the next activity every 1.2 seconds at normal speed, each one opened on the right as it arrives
  useEffect(() => {
    if (replayAt === null || paused) return;
    if (replayAt >= levels.length - 1) { const t = setTimeout(() => setReplayAt(null), 800); return () => clearTimeout(t); }
    const t = setTimeout(() => {
      const n = replayAt + 1;
      setReplayAt(n);
      if (levels[n]?.kind !== 'locked') setSelected(n);
    }, 1200 / speed);
    return () => clearTimeout(t);
  }, [replayAt, levels, paused, speed]);
  const startReplay = () => {
    if (!levels.length) return;
    setPlay((p) => p + 1);
    setPaused(false);
    setReplayAt(0);
    setSelected(levels[0].kind !== 'locked' ? 0 : null);
  };
  const stopReplay = () => { setReplayAt(null); setPaused(false); };
  const SPEEDS = [0.5, 1, 2, 4];
  const slower = () => setSpeed((v) => SPEEDS[Math.max(0, SPEEDS.indexOf(v) - 1)]);
  const faster = () => setSpeed((v) => SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(v) + 1)]);
  const pickLevel = (i: number) => { setReplayAt(null); setSelected(i); };

  const kpi = useMemo(() => {
    const first = events[0]?.at;
    const ordered = events.filter((e) => e.step === 'order').reduce((n, e) => n + (e.amount ?? 0), 0);
    const invoiced = events.filter((e) => e.step === 'invoice' && e.status !== 'Cancelled').reduce((n, e) => n + (e.amount ?? 0), 0);
    const received = events.filter((e) => e.step === 'payment').reduce((n, e) => n + (e.amount ?? 0), 0);
    const talks = events.filter((e) => ['mail', 'whatsapp', 'call', 'chat', 'crm'].includes(e.channel)).length;
    const days = first ? Math.max(0, Math.round((Date.now() - new Date(first).getTime()) / 86400000)) : 0;
    const stepsDone = STEPS.filter((s) => events.some((e) => e.step === s.key)).length;
    const processes = events.filter((e) => e.id.startsWith('op-')).length;
    const purchases = events.filter((e) => e.channel === 'purchase').length;
    return { first, ordered, invoiced, received, talks, days, stepsDone, processes, purchases };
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
        <h1 className="text-sm font-extrabold text-slate-800">{isProduct ? 'Product Roadmap' : 'Customer Roadmap'}</h1>
        {isProduct && product && (
          <span className="flex items-center gap-1 h-7 pl-2 pr-1 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-xs font-bold">
            <Package size={13} /> {product}
            <button type="button" onClick={() => chooseProduct('')} title="Pick another product" className="w-5 h-5 rounded-full hover:bg-teal-100 flex items-center justify-center"><X size={12} /></button>
          </span>
        )}

        {pick && data && !loading && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {[
              { l: 'Since', v: kpi.first ? `${shortDate(kpi.first)} · ${kpi.days}d`  : '—', c: 'bg-blue-50 text-blue-800 border-blue-200' },
              { l: 'Steps', v: `${kpi.stepsDone} / ${STEPS.length}`, c: 'bg-violet-50 text-violet-800 border-violet-200' },
              { l: 'Ordered', v: inr(kpi.ordered), c: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
              { l: 'Invoiced', v: inr(kpi.invoiced), c: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
              { l: 'Received', v: inr(kpi.received), c: 'bg-lime-50 text-green-800 border-lime-200' },
              ...(isProduct
                ? [{ l: 'Process steps', v: String(kpi.processes), c: 'bg-teal-50 text-teal-800 border-teal-200' },
                   { l: 'Purchase & service', v: String(kpi.purchases), c: 'bg-orange-50 text-orange-800 border-orange-200' }]
                : [{ l: 'Talks', v: String(kpi.talks), c: 'bg-orange-50 text-orange-800 border-orange-200' }]),
            ].map((k, i) => (
              <motion.span key={k.l} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
                className={`px-2 py-0.5 rounded-full border font-semibold ${k.c}`}>
                <span className="opacity-70">{k.l}</span> <b>{k.v}</b>
              </motion.span>
            ))}
          </div>
        )}

        {isProduct && product && pick && data && !loading && (plan && planKpi ? (
          <span className="flex items-center gap-1 text-[11px]">
            <button type="button" onClick={() => { setPlanOn((v) => !v); setSelected(null); setReplayAt(null); setPlay((p) => p + 1); }}
              title={planOn ? 'Show only what happened' : 'Show the blueprint on the left of the road'}
              className={`h-6 px-2 rounded-full border font-bold flex items-center gap-1 ${planOn ? 'bg-lime-600 text-white border-lime-600' : 'bg-white text-lime-700 border-lime-300'}`}>
              <ClipboardList size={12} /> Plan vs actual
            </button>
            <span className="px-2 py-0.5 rounded-full border font-semibold bg-lime-50 text-lime-800 border-lime-200">Plan <b>{planKpi.done}/{planKpi.total}</b> done{planKpi.late ? ` · ${planKpi.late} late` : ''}{planKpi.overdue ? <b className="text-rose-600"> · {planKpi.overdue} overdue</b> : ''}</span>
          </span>
        ) : (
          <Link to="/product-blueprint" className="h-6 px-2 rounded-full border border-dashed border-lime-400 text-[11px] font-bold text-lime-700 flex items-center gap-1 hover:bg-lime-50" title="Plan how this product is made, to compare with what happened">
            <ClipboardList size={12} /> Add a blueprint
          </Link>
        ))}

        <div ref={boxRef} className="relative ml-auto w-full sm:w-72">
          {pickingProduct ? <Package className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" /> : <Building2 className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />}
          <input
            value={open ? query : (pickName || query)}
            onFocus={() => setOpen(true)}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            placeholder={pickingProduct ? (listLoading ? 'Loading products…' : 'Pick a product…')
              : isProduct ? (prodCoLoading ? 'Loading companies…' : 'Pick a company that ordered it…')
              : (listLoading ? 'Loading customers…' : 'Pick a customer company…')}
            className="w-full h-8 pl-8 pr-8 text-sm border border-indigo-300 rounded-lg bg-indigo-50/50 focus:outline-none focus:border-indigo-500 focus:bg-white"
          />
          {pickName ? (
            <button type="button" onClick={() => choose('')} title="Clear" className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"><X size={14} /></button>
          ) : <Search className="w-3.5 h-3.5 absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />}
          <AnimatePresence>
            {open && (
              <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
                className="absolute z-30 mt-1 w-full max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-xl">
                {!matches.length && <p className="px-3 py-2 text-xs text-slate-400">{pickingProduct ? 'No product found' : isProduct ? 'No company ordered this product' : 'No customer found'}</p>}
                {matches.map((c) => (
                  <button key={c.key} type="button" onClick={() => onPick(c.name)}
                    className={`w-full text-left px-3 py-1.5 text-sm hover:bg-indigo-50 flex justify-between gap-2 ${c.name === pickName ? 'bg-indigo-50 font-semibold' : ''}`}>
                    <span className="truncate">{c.name}</span>
                    <span className="text-[10px] text-slate-400 shrink-0">{c.note}</span>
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
              <div className="h-8 flex items-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-semibold overflow-hidden">
                <button type="button" onClick={slower} disabled={speed === SPEEDS[0]} title="Slower" className="h-full px-2 hover:bg-indigo-100 disabled:opacity-40"><Rewind size={13} /></button>
                <button type="button" onClick={() => setPaused((p) => !p)} title={paused ? 'Play' : 'Pause'} className="h-full px-2 hover:bg-indigo-100">
                  {paused ? <Play size={13} /> : <Pause size={13} />}
                </button>
                <button type="button" onClick={faster} disabled={speed === SPEEDS[SPEEDS.length - 1]} title="Fast forward" className="h-full px-2 hover:bg-indigo-100 disabled:opacity-40"><FastForward size={13} /></button>
                <span className="px-1.5 tabular-nums" title="Speed">{speed}x</span>
                <span className="px-1.5 tabular-nums text-indigo-500 border-l border-indigo-200">{Math.min(replayAt + 1, levels.length)} / {levels.length}</span>
                <button type="button" onClick={stopReplay} title="Stop and show everything" className="h-full px-2 flex items-center gap-1 border-l border-indigo-200 hover:bg-indigo-100">
                  <Square size={11} className="fill-current" /> Stop
                </button>
              </div>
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
        {/* product mode: the products, then the companies that ordered the picked one */}
        {isProduct && !pick && (
          <div className="flex-1 overflow-y-auto bg-white rounded-xl border border-slate-200 shadow-sm p-3">
            <p className="text-xs font-bold text-slate-600 mb-2 flex items-center gap-1.5">
              <Sparkles size={14} className="text-teal-500" />
              {product ? <>Companies that ordered <b className="text-teal-700">{product}</b>. Pick one to see how it was made for them:</> : 'Select a product to see the companies that ordered it:'}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-2">
              {(product
                ? prodCompanies.map((c) => ({ key: c.key, name: c.name, note: `${c.count} record${c.count === 1 ? '' : 's'}${c.last ? ` · last ${shortDate(c.last)}` : ''}`, go: () => choose(c.name) }))
                : products.map((p) => ({ key: p.key, name: p.name, note: p.companies ? `${p.companies} compan${p.companies === 1 ? 'y' : 'ies'} · ${p.count} record${p.count === 1 ? '' : 's'}` : 'not ordered yet', go: () => chooseProduct(p.name) }))
              ).map((c, i) => {
                return (
                  <motion.button key={c.key} type="button" onClick={c.go}
                    initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 40) * 0.015 }}
                    whileHover={{ y: -2 }}
                    className={tileCls(i)}>
                    <p className="text-xs font-bold text-white line-clamp-2 drop-shadow-sm">{c.name}</p>
                    <p className="text-[10px] text-white/85 mt-0.5">{c.note}</p>
                  </motion.button>
                );
              })}
              {(listLoading || prodCoLoading) && <p className="text-xs text-slate-400">Loading…</p>}
              {product && !prodCoLoading && !prodCompanies.length && <p className="text-xs text-slate-400 col-span-full">No company has ordered this product yet.</p>}
            </div>
          </div>
        )}

        {/* no customer yet: the busiest ones */}
        {!isProduct && !pick && (
          <div className="flex-1 overflow-y-auto bg-white rounded-xl border border-slate-200 shadow-sm p-3">
            <p className="text-xs font-bold text-slate-600 mb-2 flex items-center gap-1.5"><Sparkles size={14} className="text-indigo-500" /> Select a customer to view its journey. Most active customers:</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-2">
              {customers.slice(0, 30).map((c, i) => {
                return (
                  <motion.button key={c.key} type="button" onClick={() => choose(c.name)}
                    initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.02 }}
                    whileHover={{ y: -2 }}
                    className={tileCls(i)}>
                    <p className="text-xs font-bold text-white line-clamp-2 drop-shadow-sm">{c.name}</p>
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
            <div className="w-7 h-7 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-slate-500">{isProduct ? `Loading how ${product} was made for ${pick}…` : `Loading ${pick}'s history…`}</p>
          </div>
        )}

        {pick && data && !loading && (
          <>
            {/* stage tracker + timeline */}
            <JourneyMap levels={levels} selected={selected} onSelect={pickLevel} play={play} lastEvent={lastEvent} customer={pick} shown={replayAt} planMode={planMode} />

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
                })() : sel && sel.kind === 'plan' ? (() => {
                  const st = sel.step; const m = sel.m; const ks = KIND_STYLE[st.kind]; const ps = PLAN_STATE[m.state];
                  return (
                    <motion.div key={`plan-${st.id}`} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="flex flex-col h-full">
                      <div className={`bg-gradient-to-br ${ks.grad} text-white px-3 py-2.5`}>
                        <div className="flex items-center gap-2">
                          <span className="w-9 h-9 rounded-full bg-white/25 flex items-center justify-center [&_svg]:w-5 [&_svg]:h-5">{ks.icon}</span>
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-white/80">Plan · {KIND_LABEL[st.kind]}</p>
                            <p className="text-sm font-extrabold leading-tight">{st.title || st.item}</p>
                          </div>
                        </div>
                        <p className="mt-1.5 text-[11px] text-white/90">Planned {fullDate(m.plannedAt)} → {shortDate(m.plannedEnd)} (day {st.day}, {st.days} day{st.days === 1 ? '' : 's'})</p>
                      </div>
                      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2 text-xs">
                        <p><b className={`px-1.5 py-0.5 rounded ${ps.cls}`}>{ps.label}</b>{m.lateDays && m.lateDays > 0 ? <span className="ml-1.5 text-rose-600 font-semibold">{m.lateDays} day{m.lateDays === 1 ? '' : 's'} {m.state === 'late' ? 'late' : 'past the plan'}</span> : null}</p>
                        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
                          {st.item ? <><dt className="text-slate-400">{st.kind === 'purchase' ? 'Buy' : 'Process'}</dt><dd className="font-semibold text-slate-700">{st.item}</dd></> : null}
                          {st.qty ? <><dt className="text-slate-400">Quantity</dt><dd className="font-semibold text-slate-700">{st.qty} {st.unit}</dd></> : null}
                          {st.supplier ? <><dt className="text-slate-400">{st.kind === 'purchase' ? 'Supplier' : 'Vendor'}</dt><dd className="font-semibold text-slate-700">{st.supplier}</dd></> : null}
                          {st.machine ? <><dt className="text-slate-400">Machine</dt><dd className="font-semibold text-slate-700">{st.machine}</dd></> : null}
                          {planHours(st) ? <><dt className="text-slate-400">Hours</dt><dd className="font-semibold text-slate-700">{+planHours(st).toFixed(2)} h planned{m.actualMinutes ? <span className={m.actualMinutes / 60 > planHours(st) ? 'text-rose-600' : 'text-emerald-700'}> · {hrs(m.actualMinutes)} actual</span> : ''}</dd></> : null}
                          {st.cost ? <><dt className="text-slate-400">Cost</dt><dd className="font-semibold text-slate-700">{inr(Number(st.cost))} planned</dd></> : null}
                          {st.owner ? <><dt className="text-slate-400">By</dt><dd className="font-semibold text-slate-700">{st.owner}</dd></> : null}
                        </dl>
                        {st.notes && <p className="text-slate-600 whitespace-pre-line">{st.notes}</p>}
                        <div className="pt-1 border-t border-slate-100">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">What happened</p>
                          {m.actual && m.actual.length ? m.actual.slice(0, 8).map((e) => (
                            <p key={e.id} className="text-[11px] text-slate-700"><span className="text-slate-400">{shortDate(e.at)}</span> · {e.title}{e.status ? ` · ${e.status}` : ''}</p>
                          )) : <p className="text-[11px] text-slate-400">Nothing recorded for this step yet.</p>}
                        </div>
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

function JourneyMap({ levels: allLevels, selected, onSelect, play, lastEvent, customer, shown, planMode = false }: {
  levels: Level[]; selected: number | null; onSelect: (i: number) => void; play: number; lastEvent: number; customer: string; shown: number | null; planMode?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  // during a replay only the activities reached so far are on the road (and in the stage tracker)
  const replaying = shown !== null;
  const levels = replaying ? allLevels.slice(0, shown + 1) : allLevels;
  const evLevels = levels.filter((l): l is Extract<Level, { kind: 'event' }> => l.kind === 'event');

  // keep the selected activity in view
  useEffect(() => {
    if (selected === null) return;
    const el = boxRef.current?.querySelector<HTMLElement>(`[data-lv="${selected}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  // arrows to jump to the top / bottom of the road: up when not at the top, down when not at the bottom
  const [edge, setEdge] = useState({ up: false, down: false });
  const checkEdge = () => {
    const el = boxRef.current;
    if (!el) return;
    const up = el.scrollTop > 40;
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - 40;
    setEdge((o) => (o.up === up && o.down === down ? o : { up, down }));
  };
  useEffect(() => { const t = setTimeout(checkEdge, 400); return () => clearTimeout(t); });
  const jump = (to: 'top' | 'bottom') => boxRef.current?.scrollTo({ top: to === 'top' ? 0 : boxRef.current.scrollHeight, behavior: 'smooth' });

  return (
    <div className="relative flex-1 min-w-0 flex flex-col gap-2 min-h-0">
      {(edge.up || edge.down) && (
        <div className="absolute right-4 bottom-4 z-30 flex flex-col gap-1.5">
          {edge.up && (
            <button type="button" onClick={() => jump('top')} title="Go to the top" className="w-9 h-9 rounded-full bg-white/95 text-slate-700 shadow-lg border border-slate-200 flex items-center justify-center hover:bg-white">
              <ArrowUp size={16} />
            </button>
          )}
          {edge.down && (
            <button type="button" onClick={() => jump('bottom')} title="Go to the bottom" className="w-9 h-9 rounded-full bg-white/95 text-slate-700 shadow-lg border border-slate-200 flex items-center justify-center hover:bg-white">
              <ArrowDown size={16} />
            </button>
          )}
        </div>
      )}
      {/* 2. the road: the customer's messages on the left (white), ours on the right (green), like a WhatsApp chat */}
      <div ref={boxRef} onScroll={checkEdge} className="flex-1 min-h-0 overflow-y-auto flex flex-col rounded-xl border border-slate-200 shadow-sm bg-[#efeae2]">
        <div className="sticky top-0 z-20 shrink-0 grid grid-cols-[minmax(0,1fr)_96px_minmax(0,1fr)] text-[10px] font-bold uppercase tracking-wider bg-[#efeae2]/95 backdrop-blur border-b border-slate-200">
          <span className={`px-3 py-1 text-right truncate ${planMode ? 'text-lime-700' : 'text-slate-600'}`}>{planMode ? 'The plan (blueprint)' : customer || 'Customer'}</span>
          <span />
          <span className="px-3 py-1 text-emerald-700">{planMode ? `What actually happened · ${customer}` : 'Our side'}</span>
        </div>
        {!evLevels.length && <p className="py-10 text-center text-sm text-slate-500">No activity found for this customer.</p>}
        <div key={`l${play}`} className="relative flex-1 shrink-0 px-2 pb-3">
          {/* the road: asphalt with white edges and lane lines */}
          <motion.div style={{ left: 'calc(50% - 150px)' }} className="absolute top-0 bottom-0 w-[300px] origin-top bg-slate-600 border-x-[6px] border-white shadow-[0_0_0_4px_rgba(148,163,184,0.35)]"
            initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.9, ease: 'easeOut' }}>
            {/* lane lines: white dashes between the lanes, a double yellow line in the middle */}
            {['25%', '75%'].map((x) => (
              <div key={x} className="absolute inset-y-0 -translate-x-1/2 w-[3px]" style={{ left: x, backgroundImage: 'repeating-linear-gradient(to bottom, rgba(255,255,255,0.9) 0 22px, transparent 22px 44px)' }} />
            ))}
            <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[11px] border-x-[3px] border-yellow-400" />
          </motion.div>
          {levels.map((lv, i) => {
            const prevAt = i > 0 ? levelAt(levels[i - 1]) : '';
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
            const lvAt = levelAt(lv);
            const newDay = !prevAt || dayDiff(prevAt, lvAt) !== 0;
            const gap = prevAt ? dayDiff(prevAt, lvAt) : 0;
            const dayBadge = newDay && (
              <div className="relative flex justify-center pt-1 pb-0.5">
                <span className="relative z-10 text-[10px] font-semibold text-slate-600 bg-white rounded-md px-2.5 py-0.5 shadow-sm">
                  {fullDate(lvAt).replace(/^\w+, /, '')}{gap > 0 ? ` · ${gapText(gap)}` : ''}
                </span>
              </div>
            );
            if (lv.kind === 'plan') {
              const st = lv.step; const ks = KIND_STYLE[st.kind]; const ps = PLAN_STATE[lv.m.state];
              const isSelP = selected === i;
              return (
                <div key={`plan-${st.id}`} data-lv={i}>
                  {dayBadge}
                  <div className="relative grid grid-cols-[minmax(0,1fr)_96px_minmax(0,1fr)] items-center py-0.5">
                    <motion.span className={`col-start-2 row-start-1 justify-self-center z-10 w-7 h-7 rounded-md rotate-45 border-[3px] border-white shadow bg-gradient-to-br ${ks.grad} text-white flex items-center justify-center [&_svg]:w-3.5 [&_svg]:h-3.5 [&_svg]:-rotate-45 ${isSelP ? 'ring-2 ring-amber-300' : ''}`}
                      initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: delay + 0.05, type: 'spring', stiffness: 400, damping: 20 }}>{ks.icon}</motion.span>
                    <motion.button type="button" onClick={() => onSelect(i)}
                      initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay, duration: 0.35, ease: 'easeOut' }}
                      className={`row-start-1 col-start-1 justify-self-end mr-2 relative max-w-[96%] text-left rounded-lg rounded-tr-none px-2 py-1 shadow-sm border border-dashed border-lime-400 bg-lime-50/95 hover:shadow-md ${isSelP ? 'ring-2 ring-indigo-400' : ''}`}>
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <span className={`text-[10px] font-bold shrink-0 ${ks.text}`}>Plan · {KIND_LABEL[st.kind]}</span>
                        <span className="text-xs font-semibold text-slate-800 min-w-0 truncate">{st.title || st.item}</span>
                        <span className={`text-[9px] font-bold px-1 rounded shrink-0 ${ps.cls}`}>{ps.label}</span>
                      </div>
                      <div className="text-[10px] text-slate-600 truncate">
                        {[st.item && st.item !== st.title ? st.item : '', st.qty ? `${st.qty} ${st.unit ?? ''}`.trim() : '', st.supplier, st.machine && `on ${st.machine}`,
                          planHours(st) ? `${+planHours(st).toFixed(2)} h planned${lv.m.actualMinutes ? ` · ${hrs(lv.m.actualMinutes)} actual` : ''}` : '',
                          `day ${st.day}–${(Number(st.day) || 0) + (Number(st.days) || 0)}`,
                          lv.m.actualAt ? `done ${shortDate(lv.m.actualAt)}${lv.m.lateDays && lv.m.lateDays > 0 ? ` (+${lv.m.lateDays}d)` : ''}` : ''].filter(Boolean).join(' · ')}
                      </div>
                    </motion.button>
                  </div>
                </div>
              );
            }
            const e = lv.ev;
            const s = styleOf(e);
            const theirs = planMode ? false : fromCustomer(e);
            const isSel = selected === i;
            return (
              <div key={e.id} data-lv={i}>
                {dayBadge}
                <div className="relative grid grid-cols-[minmax(0,1fr)_96px_minmax(0,1fr)] items-center py-0.5">
                  {/* the marker on the road */}
                  <motion.span className={`col-start-2 row-start-1 justify-self-center z-10 w-9 h-9 rounded-full border-[3px] border-white shadow bg-gradient-to-br ${s.grad} text-white flex items-center justify-center [&_svg]:w-4 [&_svg]:h-4 ${isSel ? 'ring-2 ring-amber-300' : ''}`}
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
