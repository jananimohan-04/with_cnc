// Overview → Customer Journey: pick a customer company and see its whole road with us — first enquiry, quotation,
// order, inward, production, delivery, invoice, payment — and every mail, WhatsApp, call, BI Chat message, retail
// order and CRM note on the way, day by day, as an animated road map and timeline.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Route as RouteIcon, Search, RefreshCw, Inbox, FileText, ClipboardCheck, PackageOpen, Factory, Truck, Receipt, IndianRupee,
  Mail, MessageCircle, Phone, MessagesSquare, ShoppingBag, Target, ArrowDownUp, X, Building2, CalendarDays, Sparkles,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  STEPS, listJourneyCustomers, loadJourney, nameKey,
  type JourneyChannel, type JourneyCustomer, type JourneyEvent, type JourneyStep, type JourneyResult,
} from './journeyData';

const CHANNELS: Record<JourneyChannel, { label: string; icon: ReactNode; dot: string; chip: string; card: string }> = {
  sales:      { label: 'Sales',      icon: <FileText size={14} />,       dot: 'bg-blue-500',    chip: 'bg-blue-100 text-blue-800 border-blue-300',       card: 'border-l-blue-500' },
  production: { label: 'Production', icon: <Factory size={14} />,        dot: 'bg-amber-500',   chip: 'bg-amber-100 text-amber-800 border-amber-300',    card: 'border-l-amber-500' },
  finance:    { label: 'Billing',    icon: <IndianRupee size={14} />,    dot: 'bg-emerald-500', chip: 'bg-emerald-100 text-emerald-800 border-emerald-300', card: 'border-l-emerald-500' },
  mail:       { label: 'Mail',       icon: <Mail size={14} />,           dot: 'bg-sky-500',     chip: 'bg-sky-100 text-sky-800 border-sky-300',          card: 'border-l-sky-500' },
  whatsapp:   { label: 'WhatsApp',   icon: <MessageCircle size={14} />,  dot: 'bg-green-500',   chip: 'bg-green-100 text-green-800 border-green-300',    card: 'border-l-green-500' },
  call:       { label: 'Calls',      icon: <Phone size={14} />,          dot: 'bg-violet-500',  chip: 'bg-violet-100 text-violet-800 border-violet-300', card: 'border-l-violet-500' },
  chat:       { label: 'BI Chat',    icon: <MessagesSquare size={14} />, dot: 'bg-orange-500',  chip: 'bg-orange-100 text-orange-800 border-orange-300', card: 'border-l-orange-500' },
  retail:     { label: 'Retail',     icon: <ShoppingBag size={14} />,    dot: 'bg-pink-500',    chip: 'bg-pink-100 text-pink-800 border-pink-300',       card: 'border-l-pink-500' },
  crm:        { label: 'Leads CRM',  icon: <Target size={14} />,         dot: 'bg-teal-500',    chip: 'bg-teal-100 text-teal-800 border-teal-300',       card: 'border-l-teal-500' },
};
const STEP_ICON: Record<JourneyStep, ReactNode> = {
  enquiry: <Inbox size={16} />, quotation: <FileText size={16} />, order: <ClipboardCheck size={16} />, inward: <PackageOpen size={16} />,
  production: <Factory size={16} />, dc: <Truck size={16} />, invoice: <Receipt size={16} />, payment: <IndianRupee size={16} />,
};

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const monthLabel = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const timeLabel = (e: JourneyEvent) => (e.dateOnly ? '' : new Date(e.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' });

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
  const [stepFilter, setStepFilter] = useState<JourneyStep | null>(null);
  const [newestFirst, setNewestFirst] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setListLoading(true);
    void listJourneyCustomers().then((c) => { setCustomers(c); setListLoading(false); });
  }, [company?.id]);

  const load = async (name: string) => {
    if (!name) { setData(null); return; }
    setLoading(true);
    setData(null);
    setChannels(new Set());
    setStepFilter(null);
    const r = await loadJourney(name, company?.id ?? null);
    setData(r);
    setLoading(false);
  };
  useEffect(() => { void load(pick); }, [pick, company?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const choose = (name: string) => {
    setPick(name);
    setQuery('');
    setOpen(false);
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
  const stepInfo = useMemo(() => STEPS.map((s) => {
    const list = events.filter((e) => e.step === s.key);
    return { ...s, count: list.length, first: list[0]?.at, amount: list.reduce((n, e) => n + (e.amount ?? 0), 0) };
  }), [events]);
  const reached = stepInfo.reduce((n, s, i) => (s.count ? i : n), -1);

  const shown = useMemo(() => {
    let list = events;
    if (channels.size) list = list.filter((e) => channels.has(e.channel));
    if (stepFilter) list = list.filter((e) => e.step === stepFilter);
    return newestFirst ? [...list].reverse() : list;
  }, [events, channels, stepFilter, newestFirst]);

  // grouped: month → day
  const grouped = useMemo(() => {
    const out: { month: string; days: { day: string; items: JourneyEvent[] }[] }[] = [];
    shown.forEach((e) => {
      const m = monthLabel(e.at);
      const d = dayLabel(e.at);
      let mg = out[out.length - 1];
      if (!mg || mg.month !== m) { mg = { month: m, days: [] }; out.push(mg); }
      let dg = mg.days[mg.days.length - 1];
      if (!dg || dg.day !== d) { dg = { day: d, items: [] }; mg.days.push(dg); }
      dg.items.push(e);
    });
    return out;
  }, [shown]);

  const kpi = useMemo(() => {
    const first = events[0]?.at;
    const last = events[events.length - 1]?.at;
    const ordered = events.filter((e) => e.step === 'order').reduce((n, e) => n + (e.amount ?? 0), 0);
    const invoiced = events.filter((e) => e.step === 'invoice' && e.status !== 'Cancelled').reduce((n, e) => n + (e.amount ?? 0), 0);
    const received = events.filter((e) => e.step === 'payment').reduce((n, e) => n + (e.amount ?? 0), 0);
    const talks = events.filter((e) => ['mail', 'whatsapp', 'call', 'chat', 'crm'].includes(e.channel)).length;
    const days = first ? Math.max(0, Math.round((Date.now() - new Date(first).getTime()) / 86400000)) : 0;
    return { first, last, ordered, invoiced, received, talks, days };
  }, [events]);

  const toggleChannel = (c: JourneyChannel) => setChannels((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });

  return (
    <div className="px-3 py-2 flex flex-col gap-2 min-h-full bg-gradient-to-br from-slate-50 via-white to-indigo-50/40">
      {/* header */}
      <div className="flex flex-wrap items-center gap-2 bg-white rounded-xl border border-slate-200 shadow-sm px-3 py-1.5">
        <motion.span initial={{ rotate: -20, scale: 0.6 }} animate={{ rotate: 0, scale: 1 }} className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-white flex items-center justify-center shadow">
          <RouteIcon size={16} />
        </motion.span>
        <h1 className="text-sm font-extrabold text-slate-800">Customer Journey</h1>
        <span className="text-[11px] text-slate-500 hidden md:inline">Every step and every conversation with a customer, day by day</span>

        <div ref={boxRef} className="relative ml-auto w-full sm:w-80">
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
          <button type="button" onClick={() => void load(pick)} title="Refresh" className="h-8 w-8 flex items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        )}
      </div>

      {/* nothing picked yet: the busiest customers */}
      {!pick && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-3">
          <p className="text-xs font-bold text-slate-600 mb-2 flex items-center gap-1.5"><Sparkles size={14} className="text-fuchsia-500" /> Pick a customer to see its journey — the most active ones:</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-2">
            {customers.slice(0, 24).map((c, i) => (
              <motion.button key={c.key} type="button" onClick={() => choose(c.name)}
                initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.025 }}
                whileHover={{ y: -3, scale: 1.02 }}
                className="text-left rounded-lg border border-indigo-100 bg-gradient-to-br from-white to-indigo-50 px-3 py-2 shadow-sm hover:shadow-md hover:border-indigo-300">
                <p className="text-xs font-bold text-slate-800 line-clamp-2">{c.name}</p>
                <p className="text-[10px] text-indigo-600 mt-0.5">{c.count} record{c.count === 1 ? '' : 's'}</p>
              </motion.button>
            ))}
            {listLoading && <p className="text-xs text-slate-400">Loading…</p>}
          </div>
        </div>
      )}

      {pick && loading && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-8 flex flex-col items-center gap-3">
          <div className="relative w-64 h-2 rounded-full bg-slate-100 overflow-hidden">
            <motion.div className="absolute inset-y-0 w-1/3 rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500"
              animate={{ x: ['-100%', '300%'] }} transition={{ repeat: Infinity, duration: 1.2, ease: 'easeInOut' }} />
          </div>
          <p className="text-xs text-slate-500">Tracing {pick}'s journey across sales, mail, WhatsApp, calls and retail…</p>
        </div>
      )}

      {pick && data && !loading && (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
            {[
              { l: 'First contact', v: kpi.first ? shortDate(kpi.first) : '—', s: kpi.first ? `${kpi.days} days ago` : '' },
              { l: 'Last activity', v: kpi.last ? shortDate(kpi.last) : '—', s: `${events.length} events` },
              { l: 'Ordered', v: inr(kpi.ordered), s: `${stepInfo[2].count} order${stepInfo[2].count === 1 ? '' : 's'}` },
              { l: 'Invoiced', v: inr(kpi.invoiced), s: `${stepInfo[6].count} invoice${stepInfo[6].count === 1 ? '' : 's'}` },
              { l: 'Received', v: inr(kpi.received), s: kpi.invoiced ? `${inr(Math.max(0, kpi.invoiced - kpi.received))} to come` : '' },
              { l: 'Conversations', v: String(kpi.talks), s: 'mail · WhatsApp · calls · chat' },
            ].map((k, i) => (
              <motion.div key={k.l} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
                className="bg-white rounded-lg border border-slate-200 shadow-sm px-3 py-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{k.l}</p>
                <p className="text-base font-black text-slate-800 leading-tight">{k.v}</p>
                {k.s && <p className="text-[10px] text-slate-400">{k.s}</p>}
              </motion.div>
            ))}
          </div>

          {/* the road */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm px-4 pt-3 pb-2 overflow-x-auto">
            <div className="relative min-w-[760px]">
              <div className="absolute left-[6%] right-[6%] top-[22px] h-2 rounded-full bg-slate-200" />
              <div className="absolute left-[6%] right-[6%] top-[25px] h-0.5 bg-[repeating-linear-gradient(90deg,white_0_10px,transparent_10px_22px)] opacity-80" />
              <motion.div className="absolute left-[6%] top-[22px] h-2 rounded-full bg-gradient-to-r from-blue-500 via-amber-500 to-emerald-500"
                initial={{ width: 0 }} animate={{ width: reached < 0 ? 0 : `${(reached / (STEPS.length - 1)) * 88}%` }} transition={{ duration: 1.4, ease: 'easeOut' }} />
              {reached >= 0 && (
                <motion.div className="absolute top-[8px] -ml-4 w-8 h-8 rounded-full bg-white border-2 border-indigo-500 shadow-lg flex items-center justify-center text-indigo-600 z-10"
                  initial={{ left: '6%' }} animate={{ left: `${6 + (reached / (STEPS.length - 1)) * 88}%` }} transition={{ duration: 1.4, ease: 'easeOut' }}>
                  <Truck size={15} />
                </motion.div>
              )}
              <div className="relative grid grid-cols-8">
                {stepInfo.map((s, i) => {
                  const done = s.count > 0;
                  const active = stepFilter === s.key;
                  return (
                    <motion.button key={s.key} type="button" onClick={() => setStepFilter(active ? null : s.key)}
                      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.12 }}
                      className="flex flex-col items-center text-center px-1 group" title={done ? `Show only ${s.label}` : `No ${s.label} yet`}>
                      <span className={`w-11 h-11 rounded-full flex items-center justify-center border-4 transition-all ${
                        active ? 'bg-indigo-600 text-white border-indigo-200 scale-110' : done ? 'bg-white text-indigo-700 border-indigo-400 group-hover:scale-110' : 'bg-slate-50 text-slate-300 border-slate-200'}`}>
                        {STEP_ICON[s.key]}
                      </span>
                      <span className={`mt-1 text-[11px] font-bold ${done ? 'text-slate-800' : 'text-slate-400'}`}>{s.label}</span>
                      <span className="text-[10px] text-slate-500 leading-tight">
                        {done ? <>{s.count}× · {shortDate(s.first!)}</> : 'not yet'}
                      </span>
                      {done && s.amount > 0 && <span className="text-[10px] font-semibold text-emerald-700 leading-tight">{inr(s.amount)}</span>}
                    </motion.button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* filters */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => { setChannels(new Set()); setStepFilter(null); }}
              className={`h-7 px-2.5 text-[11px] font-bold rounded-full border ${!channels.size && !stepFilter ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'}`}>
              Everything · {events.length}
            </button>
            {(Object.keys(CHANNELS) as JourneyChannel[]).map((c) => {
              const n = counts.get(c) ?? 0;
              const on = channels.has(c);
              return (
                <button key={c} type="button" disabled={!n} onClick={() => toggleChannel(c)}
                  className={`h-7 px-2.5 text-[11px] font-bold rounded-full border flex items-center gap-1 transition-all disabled:opacity-40 ${on ? `${CHANNELS[c].chip} ring-2 ring-offset-1 ring-current` : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`}>
                  {CHANNELS[c].icon}{CHANNELS[c].label} · {n}
                </button>
              );
            })}
            {stepFilter && (
              <span className="h-7 px-2.5 text-[11px] font-bold rounded-full bg-indigo-600 text-white flex items-center gap-1">
                {STEPS.find((s) => s.key === stepFilter)?.label} only
                <button type="button" onClick={() => setStepFilter(null)}><X size={12} /></button>
              </span>
            )}
            <button type="button" onClick={() => setNewestFirst((v) => !v)}
              className="ml-auto h-7 px-2.5 text-[11px] font-bold rounded-full border border-slate-300 bg-white text-slate-600 flex items-center gap-1 hover:bg-slate-50">
              <ArrowDownUp size={12} /> {newestFirst ? 'Newest first' : 'From the start'}
            </button>
          </div>
          {!!data.skipped.length && (
            <p className="text-[11px] text-slate-400">Not included (not set up or no access): {data.skipped.join(', ')}.</p>
          )}

          {/* the timeline */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm px-3 py-2">
            {!shown.length && <p className="py-8 text-center text-sm text-slate-400">Nothing found for {pick}{channels.size || stepFilter ? ' with these filters' : ''}.</p>}
            {grouped.map((m) => (
              <div key={m.month} className="mb-2">
                <div className="sticky top-0 z-10 -mx-3 px-3 py-1 bg-white/95 backdrop-blur border-b border-slate-100 flex items-center gap-1.5">
                  <CalendarDays size={13} className="text-indigo-500" />
                  <span className="text-xs font-extrabold text-indigo-700 uppercase tracking-wider">{m.month}</span>
                </div>
                {m.days.map((d) => (
                  <div key={d.day} className="grid grid-cols-[92px_1fr] gap-2 pt-2">
                    <div className="text-right pr-1">
                      <p className="text-[11px] font-bold text-slate-700 leading-tight">{d.day.split(',')[0]}</p>
                      <p className="text-[10px] text-slate-400 leading-tight">{d.day.split(',').slice(1).join(',').trim()}</p>
                    </div>
                    <div className="relative border-l-2 border-dashed border-slate-200 pl-4 space-y-1.5 pb-1">
                      {d.items.map((e, i) => {
                        const ch = CHANNELS[e.channel];
                        return (
                          <motion.div key={e.id}
                            initial={{ opacity: 0, x: -14 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true, margin: '-20px' }}
                            transition={{ duration: 0.35, delay: Math.min(i, 6) * 0.04 }}
                            className="relative">
                            <span className={`absolute -left-[27px] top-2 w-5 h-5 rounded-full ${ch.dot} text-white flex items-center justify-center ring-4 ring-white shadow [&_svg]:w-3 [&_svg]:h-3`}>
                              {e.step ? STEP_ICON[e.step] : ch.icon}
                            </span>
                            <div className={`rounded-lg border border-slate-200 border-l-4 ${ch.card} bg-white hover:shadow-md transition-shadow px-3 py-1.5`}>
                              <div className="flex flex-wrap items-baseline gap-x-2">
                                <span className="text-[13px] font-bold text-slate-800">{e.title}</span>
                                {e.direction && <span className={`text-[10px] font-bold ${e.direction === 'in' ? 'text-sky-600' : 'text-emerald-600'}`}>{e.direction === 'in' ? '← from customer' : '→ to customer'}</span>}
                                {e.status && <span className="text-[10px] font-semibold px-1.5 rounded bg-slate-100 text-slate-600">{e.status}</span>}
                                <span className={`ml-auto text-[10px] font-semibold px-1.5 rounded-full border ${ch.chip}`}>{ch.label}</span>
                                {timeLabel(e) && <span className="text-[10px] text-slate-400 tabular-nums">{timeLabel(e)}</span>}
                              </div>
                              {(e.detail || e.amount || e.qty) && (
                                <p className="text-xs text-slate-600 mt-0.5">
                                  {e.amount ? <b className="text-slate-800 mr-1.5">{inr(e.amount)}</b> : null}
                                  {e.qty !== undefined && e.qty !== null && e.qty !== '' && !e.amount ? <b className="text-slate-800 mr-1.5">{e.qty} pcs</b> : null}
                                  {e.detail}
                                </p>
                              )}
                              {e.who && <p className="text-[10px] text-slate-400 mt-0.5">{e.who}</p>}
                            </div>
                          </motion.div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
