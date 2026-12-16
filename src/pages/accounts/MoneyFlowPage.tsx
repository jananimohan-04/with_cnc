// Finance › Money Flow, as a chat: the month's money told as messages, day by day.
//   LEFT  (money coming to us)   invoices raised (ticks: ✓ grey not paid, ✓✓ orange part paid, ✓✓ green paid)
//                                money received in the bank (green)
//   RIGHT (money going from us)  payments from the bank (orange), salary paid (purple)
//                                salary not paid yet: a dashed "scheduled" message on the month's last day
// Each message carries its amount as bundles of notes (1 bundle = ₹1,000; green coming in, red going out); tap it for the details.
// Read only: it uses the existing invoice, bank and AI Attendance data and changes nothing. The page refreshes quietly
// every minute; an invoice that gets paid in between turns green once, with bundles flying in.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { ArrowDownLeft, ArrowUpRight, Check, FileText, CheckCheck, ChevronLeft, ChevronRight, Clock, ExternalLink, FastForward, Maximize2, Minimize2, Pause, Play, RefreshCw, Rewind, Square } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { financeApi, type BankRow, type InvoiceRow } from '@/lib/finance';
import { employeeService } from '@/modules/ai-attendance/services/employeeService';
import { paymentService } from '@/modules/ai-attendance/services/paymentService';
import type { AttendanceEmployee } from '@/modules/ai-attendance/types/employee.types';
import type { PaymentRecord } from '@/modules/ai-attendance/types/payment.types';
import { formatINR } from '@/lib/format';

// ================================================================== money bundles
// Every amount is drawn as bundles of notes with a paper band: one bundle = ₹1,000 (₹5,000 = 5 bundles,
// ₹500 = half a bundle). Money coming in is green, money going out is red. All bundles are shown.
const BAR = 1000;
type Flow = 'in' | 'out';
const BUNDLE: Record<Flow, { back: string; top: string; side: string; line: string; ink: string }> = {
  in: { back: '#bbf7d0', top: '#4ade80', side: '#16a34a', line: '#14532d', ink: '#166534' },
  out: { back: '#fecaca', top: '#f87171', side: '#dc2626', line: '#7f1d1d', ink: '#991b1b' },
};
/** ₹38,940 -> 38 whole bundles and one bundle 94% full */
function barsOf(amount: number): { whole: number; part: number } {
  const a = Math.max(0, amount);
  const whole = Math.floor(a / BAR);
  return { whole, part: Math.round(((a - whole * BAR) / BAR) * 100) / 100 };
}
const bundleCount = (amount: number) => { const b = barsOf(amount); return b.whole + (b.part > 0 ? 1 : 0); };
const barsText = (amount: number) => {
  const n = Math.round((Math.max(0, amount) / BAR) * 10) / 10;
  return `${n.toLocaleString('en-IN')} bundle${n === 1 ? '' : 's'} (1 bundle = ₹1,000)`;
};
/** One bundle of notes: a stack bent in the middle by a paper band; fill < 1 draws a part bundle. */
function MoneyBar({ flow, fill = 1, small, tiny, i = 0 }: { flow: Flow; fill?: number; small?: boolean; tiny?: boolean; i?: number }) {
  const c = BUNDLE[flow];
  const w = tiny ? 17 : small ? 30 : 40, h = tiny ? 10 : small ? 18 : 24;
  return (
    <span className="relative inline-block shrink-0 animate-[bundleIn_.35s_ease-out_both]" style={{ width: w, height: h, animationDelay: `${Math.min(i, 30) * 25}ms` }}>
      <svg viewBox="0 0 40 24" width={w} height={h} className="absolute inset-0" style={fill < 1 ? { clipPath: `inset(0 ${Math.round((1 - Math.max(0.15, fill)) * 100)}% 0 0)` } : undefined}>
        {/* notes fanned out behind */}
        <path d="M2 4 Q20 8 38 3 L38 12 Q20 16 2 12 Z" fill={c.back} stroke={c.line} strokeWidth="0.6" transform="rotate(-5 20 12)" />
        <path d="M2 6 Q20 10 38 6 L38 14 Q20 18 2 14 Z" fill={c.back} stroke={c.line} strokeWidth="0.6" transform="rotate(4 20 12)" />
        {/* the thick side of the stack */}
        <path d="M1 12 Q20 16.5 39 12 L39 18.5 Q20 23 1 18.5 Z" fill={c.side} stroke={c.line} strokeWidth="0.6" />
        <path d="M2 14.2 Q20 18.7 38 14.2 M2 16.4 Q20 20.9 38 16.4" fill="none" stroke={c.back} strokeWidth="0.55" opacity="0.8" />
        {/* the top note */}
        <path d="M1 5 Q20 9.5 39 5 L39 12 Q20 16.5 1 12 Z" fill={c.top} stroke={c.line} strokeWidth="0.7" />
        <path d="M3 6.4 Q20 10.7 37 6.4 L37 10.8 Q20 15.1 3 10.8 Z" fill="none" stroke={c.ink} strokeWidth="0.45" />
        <ellipse cx="9" cy="8.9" rx="2.6" ry="1.3" fill={c.ink} />
        <ellipse cx="31" cy="8.9" rx="2.6" ry="1.3" fill={c.ink} />
        {/* the paper band */}
        <path d="M16 8.6 Q20 9.6 24 8.6 L24 21 Q20 22 16 21 Z" fill="#fde7c3" stroke="#e8c48f" strokeWidth="0.4" />
        <path d="M17.6 9 L17.6 21.4 M22.4 9 L22.4 21.4" stroke="#f59e0b" strokeWidth="0.9" />
      </svg>
    </span>
  );
}
/** Bundles pile up on each other: one pile holds up to 10 bundles (₹10,000). */
const PILE = 10;
const pileCount = (amount: number) => Math.ceil(bundleCount(amount) / PILE);
/** All the bundles of an amount, piled up cumulatively: ₹48,970 = four full piles of 10 and a pile of 9. */
function MiniMoney({ amount, flow, big, tiny }: { amount: number; flow: Flow; big?: boolean; tiny?: boolean }) {
  const { whole, part } = barsOf(amount);
  const fills: number[] = [...Array.from({ length: whole }, () => 1), ...(part > 0 ? [part] : [])];
  const piles: number[][] = [];
  for (let k = 0; k < fills.length; k += PILE) piles.push(fills.slice(k, k + PILE));
  const w = tiny ? 17 : big ? 40 : 30, h = tiny ? 10 : big ? 24 : 18, step = tiny ? 2 : big ? 4 : 3;
  return (
    <div className="flex flex-wrap items-end gap-x-1 gap-y-0.5" title={barsText(amount)}>
      {piles.map((pile, p) => (
        <span key={p} className="relative inline-block shrink-0" style={{ width: w, height: h + (pile.length - 1) * step }}>
          {pile.map((f, k) => (
            <span key={k} className="absolute left-0" style={{ bottom: k * step, zIndex: k }}>
              <MoneyBar flow={flow} fill={f} small={!big && !tiny} tiny={tiny} i={p * PILE + k} />
            </span>
          ))}
        </span>
      ))}
    </div>
  );
}
/** Up to this many piles sit in the line itself; more go on rows under it. */
const INLINE_PILES = 8;
/** The small coin that spins while the road is drawn. */
function CoinFace({ value, small }: { value: number; small?: boolean }) {
  return (
    <div className={`grid place-items-center rounded-full border-2 border-yellow-600 bg-gradient-to-br from-yellow-100 to-yellow-500 font-black text-yellow-900 shadow-sm ${small ? 'size-5 text-[8px]' : 'size-7 text-[10px]'}`}>₹{value}</div>
  );
}
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setShown(value); from.current = value; return; }
    let raf = 0;
    const a = from.current;
    const start = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 800);
      setShown(a + (value - a) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(step); else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{formatINR(Math.round(shown))}</>;
}

// ================================================================== messages
type Tone = 'red' | 'orange' | 'green' | 'purple' | 'amber';
const BUBBLE: Record<Tone, { bubble: string; amount: string; tag: string }> = {
  red:    { bubble: 'bg-white border-rose-200',                      amount: 'text-rose-600',    tag: 'bg-rose-100 text-rose-700' },
  orange: { bubble: 'bg-amber-50 border-amber-200',                  amount: 'text-amber-600',   tag: 'bg-amber-100 text-amber-800' },
  green:  { bubble: 'bg-emerald-50 border-emerald-200',              amount: 'text-emerald-600', tag: 'bg-emerald-100 text-emerald-700' },
  amber:  { bubble: 'bg-orange-50 border-orange-200',                amount: 'text-orange-600',  tag: 'bg-orange-100 text-orange-700' },
  purple: { bubble: 'bg-violet-50 border-violet-200',                amount: 'text-violet-600',  tag: 'bg-violet-100 text-violet-700' },
};
/** The box of a line: bright green for money coming in, bright red for money going out. */
const SIDE_BOX: Record<'in' | 'out', string> = {
  in: 'bg-gradient-to-r from-emerald-500 to-green-500 border-emerald-600',
  out: 'bg-gradient-to-r from-rose-500 to-red-500 border-red-600',
};
const AVATAR = ['from-rose-400 to-pink-600', 'from-orange-400 to-amber-600', 'from-lime-400 to-green-600', 'from-emerald-400 to-teal-600',
  'from-cyan-400 to-sky-600', 'from-blue-400 to-indigo-600', 'from-violet-400 to-purple-600', 'from-fuchsia-400 to-pink-600'];
const avatarOf = (name: string) => AVATAR[[...name].reduce((n, ch) => n + ch.charCodeAt(0), 0) % AVATAR.length];
const initials = (name: string) => name.replace(/[^A-Za-z ]/g, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '₹';

interface Msg {
  key: string;
  side: 'in' | 'out';
  date: string;              // yyyy-mm-dd: the day the message sits on
  order: number;             // within a day
  tone: Tone;
  who: string;               // customer / payee / employee
  text: string;              // one plain line
  amount: number;
  tag: string;
  ticks?: 1 | 2;             // invoices: 1 = sent (not paid), 2 = part paid / paid
  ticksColor?: string;
  scheduled?: boolean;       // salary still to pay: dashed
  progress?: { done: number; of: number };
  link?: string;
  details: { label: string; value: ReactNode }[];
}

/** One transaction as a slim chat line: avatar · who · what · notes · amount · status. Tap to open the details. */
function Bubble({ m, i, changed, nearRoad }: { m: Msg; i: number; changed: boolean; /** Road view: the line sits next to the road, not at the page edge */ nearRoad?: boolean }) {
  const [open, setOpen] = useState(false);
  const t = BUBBLE[m.tone];
  const mine = m.side === 'out';
  const toggle = () => setOpen((v) => !v);
  return (
    <motion.div layout="position"
      initial={{ opacity: 0, x: mine ? 30 : -30 }} animate={{ opacity: 1, x: 0 }}
      transition={{ delay: Math.min(i, 16) * 0.025, type: 'spring', stiffness: 320, damping: 28 }}
      className={`flex items-center gap-1.5 ${mine ? 'flex-row-reverse' : ''} ${nearRoad ? 'justify-end' : ''}`}>
      <div className={`grid size-6 shrink-0 place-items-center rounded-full bg-gradient-to-br ${avatarOf(m.who)} text-[9px] font-black text-white shadow-sm`} title={m.who}>{initials(m.who)}</div>
      <motion.div role="button" tabIndex={0} aria-expanded={open} onClick={toggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}
        animate={changed ? { scale: [1, 1.03, 1], boxShadow: ['0 0 0 0 rgba(16,185,129,0)', '0 0 0 5px rgba(16,185,129,.35)', '0 0 0 0 rgba(16,185,129,0)'] } : undefined}
        transition={changed ? { duration: 1.4 } : undefined}
        className={`relative w-full max-w-[min(44rem,78%)] cursor-pointer rounded-xl border px-2.5 py-1 text-white shadow-md transition-shadow hover:shadow-lg ${SIDE_BOX[m.side]}
          ${mine ? 'rounded-br-sm' : 'rounded-bl-sm'} ${m.scheduled ? 'border-2 border-dashed border-white/80 opacity-90' : ''}`}>
        {changed ? (
          <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl">
            {[0, 1, 2].map((k) => (
              <motion.span key={k} className="absolute right-24 top-0" initial={{ y: -24, x: k * -20, opacity: 0, rotate: -15 }}
                animate={{ y: 10, opacity: [0, 1, 0], rotate: 10 }} transition={{ delay: k * 0.15, duration: 1 }}>
                <MoneyBar flow="in" small />
              </motion.span>
            ))}
          </span>
        ) : null}
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 truncate text-[11.5px] leading-5">
            <b className="font-extrabold text-white">{m.who}</b>
            <span className="text-white/85"> · {m.text}</span>
          </div>
          {pileCount(m.amount) <= INLINE_PILES ? <div className="hidden shrink-0 rounded-lg bg-white/95 px-1 py-0.5 shadow-inner md:block"><MiniMoney amount={m.amount} flow={m.side} /></div> : null}
          <div className="w-[5.5rem] shrink-0 text-right text-[13px] font-black tabular-nums text-white drop-shadow-sm">{formatINR(m.amount)}</div>
          <span className="flex w-[7rem] shrink-0 items-center justify-end gap-0.5">
            <span className={`truncate rounded-full px-1.5 py-px text-[9px] font-bold uppercase ${t.tag}`}>{m.scheduled ? <Clock size={9} className="mr-0.5 inline" /> : null}{m.tag}</span>
            {m.ticks ? (m.ticks === 2 ? <CheckCheck size={13} className="shrink-0 text-white" /> : <Check size={13} className="shrink-0 text-white/70" />) : null}
          </span>
        </div>
        {pileCount(m.amount) > INLINE_PILES ? <div className="mb-1 mt-0.5 hidden rounded-lg bg-white/95 px-1 py-0.5 shadow-inner md:block"><MiniMoney amount={m.amount} flow={m.side} /></div> : null}
        {m.progress && m.progress.of > 0 && m.progress.done > 0 && m.progress.done < m.progress.of ? (
          <div className="mb-0.5 h-0.5 overflow-hidden rounded-full bg-white/30">
            <motion.div className="h-full rounded-full bg-white" initial={{ width: 0 }}
              animate={{ width: `${(m.progress.done / m.progress.of) * 100}%` }} transition={{ duration: 0.8 }} />
          </div>
        ) : null}
        <AnimatePresence initial={false}>
          {open ? (
            <motion.div key="d" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden">
              <div className="mb-1 mt-1 space-y-1.5 border-t border-white/30 pt-1.5">
                <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-[11px]">
                  {m.details.map((d) => (
                    <div key={d.label} className="contents">
                      <dt className="font-semibold text-white/75">{d.label}</dt>
                      <dd className="min-w-0 break-words text-white">{d.value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="text-[10px] font-semibold text-white/85">{barsText(m.amount)}</div>
                {m.link ? (
                  <Link to={m.link} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-[11px] font-bold text-white underline-offset-2 hover:underline">
                    Open invoice <ExternalLink size={11} />
                  </Link>
                ) : null}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}

const PILL = {
  in:  { label: 'Received', unit: ['receipt', 'receipts'], cls: 'border-emerald-300 bg-gradient-to-r from-emerald-50 to-green-100 text-emerald-700', icon: <ArrowDownLeft size={12} />, chip: 'bg-emerald-600' },
  out: { label: 'Paid', unit: ['payment', 'payments'], cls: 'border-orange-300 bg-gradient-to-r from-orange-50 to-amber-100 text-orange-700', icon: <ArrowUpRight size={12} />, chip: 'bg-orange-500' },
  inv: { label: 'Invoiced', unit: ['invoice', 'invoices'], cls: 'border-rose-300 bg-gradient-to-r from-rose-50 to-red-100 text-rose-700', icon: <FileText size={12} />, chip: 'bg-rose-600' },
  due: { label: 'Salary due', unit: ['person', 'people'], cls: 'border-violet-300 bg-gradient-to-r from-violet-50 to-purple-100 text-violet-700', icon: <Clock size={12} />, chip: 'bg-violet-600' },
} as const;

/** One kind of money on a calendar day: what it is, how many, the full amount, and (when there is room) its notes. */
function DayPill({ kind, amount, count, roomy, i }: { kind: keyof typeof PILL; amount: number; count: number; roomy: boolean; i: number }) {
  const k = PILL[kind];
  if (!roomy) {
    // month view: one short line, so all four fit in a small day box
    return (
      <motion.div initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.1 + i * 0.05 }}
        title={`${k.label}: ${count} ${k.unit[count === 1 ? 0 : 1]} · ${formatINR(amount)}`}
        className={`w-full min-w-0 rounded-md border-l-[3px] px-1 py-0 leading-4 ${k.cls}`}>
        <div className="flex min-w-0 items-center gap-0.5">
          <span className="shrink-0 [&>svg]:size-[11px]">{k.icon}</span>
          <span className={`shrink-0 rounded-full px-1 text-[9px] font-black leading-[13px] text-white ${k.chip}`}>{count}</span>
          <span className="min-w-0 truncate text-[10.5px] font-black tabular-nums">{formatINR(amount)}</span>
        </div>
        <div className="pb-0.5"><MiniMoney amount={amount} flow={kind === 'out' || kind === 'due' ? 'out' : 'in'} tiny /></div>
      </motion.div>
    );
  }
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.07 }}
      className={`rounded-lg border-l-4 border px-1.5 py-1 shadow-sm ${k.cls}`}>
      <div className="flex items-center gap-1">
        <span className="shrink-0">{k.icon}</span>
        <span className="truncate text-[10px] font-bold uppercase tracking-wide">{k.label}</span>
        <span className={`ml-auto shrink-0 rounded-full px-1.5 text-[9px] font-black text-white ${k.chip}`} title={`${count} ${k.unit[count === 1 ? 0 : 1]}`}>
          {count} {roomy ? k.unit[count === 1 ? 0 : 1] : ''}
        </span>
      </div>
      <div className={`font-black tabular-nums leading-tight ${roomy ? 'text-[15px]' : 'text-[11px]'}`}>{formatINR(amount)}</div>
      {roomy ? <div className="mt-0.5"><MiniMoney amount={amount} flow={kind === 'out' || kind === 'due' ? 'out' : 'in'} /></div> : null}
    </motion.div>
  );
}

type RoadDay = { d: string; due: boolean; day: string; list: Msg[]; bal: number };
const ROAD_SPEEDS = [0.5, 1, 2, 4];

/** The road with its player: Replay draws the road again one day at a time (slower / pause / fast forward / stop),
    and Full screen shows only the road, as on the Product Routing page. */
function RoadStage({ msgs, to, changed }: { msgs: Msg[]; to: string; changed: Set<string> }) {
  const days = useMemo<RoadDay[]>(() => {
    const m = new Map<string, Msg[]>();
    for (const x of msgs) {
      const d = x.scheduled ? `${to}~due` : x.date;
      const list = m.get(d);
      if (list) list.push(x); else m.set(d, [x]);
    }
    let bal = 0;
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, list]) => {
      for (const x of list) {
        if (x.key.startsWith('inv:') || x.scheduled) continue; // invoices / salary due are not cash yet
        bal += x.side === 'in' ? x.amount : -x.amount;
      }
      return { d, due: d.endsWith('~due'), day: d.slice(0, 10), list, bal };
    });
  }, [msgs, to]);

  const [at, setAt] = useState<number | null>(null); // replay: days shown so far (null = everything)
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [full, setFull] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (at === null || paused) return;
    if (at >= days.length - 1) { const t = setTimeout(() => setAt(null), 1500 / speed); return () => clearTimeout(t); }
    const t = setTimeout(() => setAt(at + 1), 1400 / speed);
    return () => clearTimeout(t);
  }, [at, paused, speed, days.length]);
  // follow the newest day while replaying
  useEffect(() => {
    if (at === null) return;
    const el = scrollRef.current?.querySelector(`[data-road-day="${at}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [at]);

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

  const start = () => { if (!days.length) return; setPaused(false); setAt(0); scrollRef.current?.scrollTo({ top: 0 }); };
  const stop = () => { setAt(null); setPaused(false); };
  const slower = () => setSpeed((v) => ROAD_SPEEDS[Math.max(0, ROAD_SPEEDS.indexOf(v) - 1)]);
  const faster = () => setSpeed((v) => ROAD_SPEEDS[Math.min(ROAD_SPEEDS.length - 1, ROAD_SPEEDS.indexOf(v) + 1)]);
  const shownDays = at === null ? days : days.slice(0, at + 1);
  const btn = 'grid h-7 w-7 place-items-center rounded-full hover:bg-white/20 disabled:opacity-40';

  return (
    <div ref={rootRef} className={`flex min-h-0 flex-1 flex-col ${full ? 'fixed inset-0 z-[100]' : ''}`}
      style={{ backgroundColor: '#f0fdf4', backgroundImage: 'linear-gradient(90deg, #ecfdf5 0%, #f8fafc 50%, #fff7ed 100%)' }}>
      <div ref={scrollRef} className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="sticky top-0 z-20 grid grid-cols-[1fr_10rem_1fr] gap-2 bg-white/80 px-2 py-1 text-[10px] font-black uppercase tracking-widest backdrop-blur">
          <div className="text-emerald-700">Money coming in</div><div className="text-center text-slate-500">Day · cash</div><div className="text-right text-orange-700">Money going out</div>
        </div>
        <RoadView days={shownDays} changed={changed} replaying={at !== null} />
      </div>

      {/* the player */}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center">
        <div className="pointer-events-auto flex items-center gap-0.5 rounded-full bg-slate-900/90 px-1.5 py-1 text-xs font-bold text-white shadow-xl backdrop-blur">
          {at === null ? (
            <button type="button" onClick={start} disabled={!days.length} title="Play the road from the first day to the last"
              className="flex h-7 items-center gap-1 rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 px-3 disabled:opacity-40">
              <Play size={13} className="fill-current" /> Replay
            </button>
          ) : (
            <>
              <button type="button" onClick={slower} disabled={speed === ROAD_SPEEDS[0]} title="Slower" className={btn}><Rewind size={14} /></button>
              <button type="button" onClick={() => setPaused((p) => !p)} title={paused ? 'Play' : 'Pause'}
                className="grid h-7 w-7 place-items-center rounded-full bg-emerald-500 hover:bg-emerald-400">
                {paused ? <Play size={13} className="fill-current" /> : <Pause size={13} className="fill-current" />}
              </button>
              <button type="button" onClick={faster} disabled={speed === ROAD_SPEEDS[ROAD_SPEEDS.length - 1]} title="Fast forward" className={btn}><FastForward size={14} /></button>
              <span className="px-1.5 tabular-nums" title="Speed">{speed}x</span>
              <span className="border-l border-white/20 px-2 tabular-nums text-white/70" title="Days shown">{Math.min(at + 1, days.length)} / {days.length}</span>
              <button type="button" onClick={stop} title="Stop and show everything" className="flex h-7 items-center gap-1 rounded-full px-2 hover:bg-white/20">
                <Square size={10} className="fill-current" /> Stop
              </button>
            </>
          )}
          <span className="mx-0.5 h-4 w-px bg-white/20" />
          <button type="button" onClick={() => void toggleFull()} title={full ? 'Exit full screen' : 'Full screen'} className="flex h-7 items-center gap-1 rounded-full px-2 hover:bg-white/20">
            {full ? <Minimize2 size={13} /> : <Maximize2 size={13} />} <span className="hidden sm:inline">{full ? 'Exit' : 'Full screen'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** The period as a money road: a road down the middle (always the full height) with a milestone for every day money
    moved, the cash balance so far on each milestone, money coming in on the left of the road and going out on the right. */
function RoadView({ days, changed, replaying }: { days: RoadDay[]; changed: Set<string>; replaying: boolean }) {
  return (
    <div className="relative flex-1 px-2 pb-16 pt-3">
      {/* the road, from the top to the bottom even when there is little money moving */}
      <div className="pointer-events-none absolute inset-y-0 left-1/2 w-40 -translate-x-1/2 overflow-hidden bg-gradient-to-b from-slate-600 via-slate-700 to-slate-800 shadow-inner">
        <div className="absolute inset-y-0 left-2 w-1.5 rounded bg-white/70" />
        <div className="absolute inset-y-0 right-2 w-1.5 rounded bg-white/70" />
        <motion.div className="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2"
          style={{ backgroundImage: 'repeating-linear-gradient(to bottom, #facc15 0 14px, transparent 14px 28px)', backgroundSize: '6px 28px' }}
          animate={{ backgroundPositionY: ['0px', '28px'] }} transition={{ repeat: Infinity, duration: replaying ? 0.5 : 1, ease: 'linear' }} />
        {/* a coin rolling down the road */}
        <motion.div className="absolute left-1/2 -translate-x-1/2" initial={{ top: '0%' }} animate={{ top: ['0%', '97%'] }}
          transition={{ repeat: Infinity, duration: 9, ease: 'linear' }}>
          <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1.2, ease: 'linear' }}><CoinFace value={1} small /></motion.div>
        </motion.div>
      </div>

      {!days.length ? (
        <div className="relative grid grid-cols-[1fr_10rem_1fr] gap-2 pt-10 text-center text-xs font-semibold text-slate-400">
          <div>No money came in.</div><div /><div>No money went out.</div>
        </div>
      ) : null}
      <div className="relative space-y-3">
        {days.map(({ d, due, day, list, bal }, i) => {
          const ins = list.filter((x) => x.side === 'in');
          const outs = list.filter((x) => x.side === 'out');
          return (
            <motion.div key={d} data-road-day={i} initial={{ opacity: 0, y: 14 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-30px' }}
              transition={{ duration: 0.35, delay: replaying ? 0 : Math.min(i, 6) * 0.03 }}
              className="grid grid-cols-[1fr_10rem_1fr] items-start gap-2">
              <div className="space-y-1 pt-1">{ins.map((m, k) => <Bubble key={m.key} m={m} i={k} changed={changed.has(m.key)} nearRoad />)}</div>
              {/* milestone: the day and the cash balance so far */}
              <div className="z-10 flex flex-col items-center gap-1">
                <motion.div initial={{ scale: 0 }} whileInView={{ scale: 1 }} viewport={{ once: true }} transition={{ type: 'spring', stiffness: 300, damping: 18 }}
                  className={`grid size-14 place-items-center rounded-full border-4 border-white text-center shadow-lg ${due ? 'bg-gradient-to-br from-violet-500 to-fuchsia-600' : 'bg-gradient-to-br from-amber-300 to-yellow-500'}`}>
                  <div className={`leading-none ${due ? 'text-white' : 'text-slate-900'}`}>
                    <div className="text-[15px] font-black">{due ? '⏰' : Number(day.slice(8))}</div>
                    <div className="text-[8px] font-bold uppercase">{due ? 'due' : dayOf(day).toLocaleDateString('en-IN', { weekday: 'short' })}</div>
                  </div>
                </motion.div>
                {!due ? (
                  <div className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-black text-white shadow ${bal >= 0 ? 'bg-emerald-600' : 'bg-rose-600'}`}
                    title="Cash balance so far in this period (money received minus money paid)">
                    {bal >= 0 ? '+' : '−'}{formatINR(Math.abs(bal))}
                  </div>
                ) : null}
              </div>
              <div className="space-y-1 pt-1">{outs.map((m, k) => <Bubble key={m.key} m={m} i={k} changed={changed.has(m.key)} nearRoad />)}</div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}

/** The period as a calendar: each day shows money in (green), out (orange), invoices raised (red) and salary due. */
function CalendarView({ msgs, from, to, picked, onPick }: { msgs: Msg[]; from: string; to: string; picked: string | null; onPick: (d: string) => void }) {
  const days = useMemo(() => {
    const start = dayOf(from); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const end = dayOf(to); end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7)));
    const out: string[] = [];
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) out.push(iso(d));
    return out;
  }, [from, to]);
  const byDay = useMemo(() => {
    const m = new Map<string, { inAmt: number; inN: number; outAmt: number; outN: number; invAmt: number; inv: number; due: number; dueN: number; n: number }>();
    for (const x of msgs) {
      const d = x.scheduled ? to : x.date;
      const v = m.get(d) ?? { inAmt: 0, inN: 0, outAmt: 0, outN: 0, invAmt: 0, inv: 0, due: 0, dueN: 0, n: 0 };
      v.n++;
      if (x.key.startsWith('inv:')) { v.inv++; v.invAmt += x.amount; }
      else if (x.scheduled) { v.due += x.amount; v.dueN++; }
      else if (x.side === 'in') { v.inAmt += x.amount; v.inN++; }
      else { v.outAmt += x.amount; v.outN++; }
      m.set(d, v);
    }
    return m;
  }, [msgs, to]);
  const max = Math.max(1, ...[...byDay.values()].map((v) => Math.max(v.inAmt, v.outAmt)));
  const today = todayIso();
  const weeks = days.length / 7;
  const roomy = weeks <= 2; // a week view has room for the notes on every line
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[10px] font-bold uppercase tracking-wide text-slate-500">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d}>{d}</div>)}
      </div>
      {/* month: each week grows to fit its money bundles, and the calendar scrolls */}
      <div className={`grid min-h-0 flex-1 grid-cols-7 gap-1 ${roomy ? '' : 'overflow-y-auto pr-0.5'}`}
        style={{ gridTemplateRows: roomy ? `repeat(${weeks}, minmax(0, 1fr))` : `repeat(${weeks}, minmax(5.5rem, auto))` }}>
        {days.map((d, i) => {
          const v = byDay.get(d);
          const inside = d >= from && d <= to;
          const sel = picked === d;
          return (
            <motion.button key={d} type="button" disabled={!inside} onClick={() => onPick(d)}
              initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: i * 0.012 }}
              className={`relative flex min-h-[64px] flex-col overflow-hidden rounded-xl border text-left transition ${roomy ? 'p-1.5' : 'p-1'}
                ${!inside ? 'border-transparent bg-slate-50/60 text-slate-300' : sel ? 'border-violet-500 bg-violet-50 ring-2 ring-violet-300' : 'border-slate-200 bg-white hover:border-violet-300 hover:shadow-md'}`}>
              <div className="flex items-center justify-between">
                <span className={`grid place-items-center rounded-full font-black ${roomy ? 'size-5 text-[11px]' : 'size-4 text-[10px]'} ${d === today ? 'bg-violet-600 text-white' : inside ? 'text-slate-700' : ''}`}>{Number(d.slice(8))}</span>
                {v && inside ? <span className="text-[9px] font-bold text-slate-400">{v.n}</span> : null}
              </div>
              {v && inside ? (
                <div className={`min-h-0 flex-1 ${roomy ? 'mt-1 space-y-1 overflow-hidden' : 'mt-0.5 space-y-0.5'}`}>
                  {v.inAmt ? <DayPill kind="in" amount={v.inAmt} count={v.inN} roomy={roomy} i={0} /> : null}
                  {v.outAmt ? <DayPill kind="out" amount={v.outAmt} count={v.outN} roomy={roomy} i={1} /> : null}
                  {v.inv ? <DayPill kind="inv" amount={v.invAmt} count={v.inv} roomy={roomy} i={2} /> : null}
                  {v.due ? <DayPill kind="due" amount={v.due} count={v.dueN} roomy={roomy} i={3} /> : null}
                </div>
              ) : null}
              {v && inside && roomy ? (
                // money in / out as two small bars along the bottom (week view: there is room for them)
                <div className="absolute inset-x-1.5 bottom-1 flex h-1 gap-0.5">
                  <motion.div className="rounded-full bg-emerald-400" initial={{ width: 0 }} animate={{ width: `${(v.inAmt / max) * 50}%` }} transition={{ duration: 0.7, delay: 0.2 }} />
                  <motion.div className="rounded-full bg-orange-400" initial={{ width: 0 }} animate={{ width: `${(v.outAmt / max) * 50}%` }} transition={{ duration: 0.7, delay: 0.3 }} />
                </div>
              ) : null}
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}

// ================================================================== data helpers
const NOT_SALES = /quotation|proforma|estimat|credit/i;
const num = (v: unknown) => Number(v) || 0;
const inr = (v: number) => formatINR(v);
const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });
const fmtDate = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
// ---------------- periods: a week (Monday to Sunday) or a month, around an anchor day
type Period = { kind: 'week' | 'month'; anchor: string };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = () => iso(new Date());
const dayOf = (s: string) => new Date(`${s}T00:00:00`);
function periodRange(p: Period) {
  const a = dayOf(p.anchor);
  if (p.kind === 'week') {
    const mon = new Date(a); mon.setDate(a.getDate() - ((a.getDay() + 6) % 7));
    const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
    const f = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    return { from: iso(mon), to: iso(sun), label: `${f(mon)} – ${f(sun)}` };
  }
  const first = new Date(a.getFullYear(), a.getMonth(), 1);
  const last = new Date(a.getFullYear(), a.getMonth() + 1, 0);
  return { from: iso(first), to: iso(last), label: first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) };
}
function shiftPeriod(p: Period, d: number): Period {
  const a = dayOf(p.anchor);
  if (p.kind === 'week') a.setDate(a.getDate() + 7 * d); else { a.setDate(1); a.setMonth(a.getMonth() + d); }
  return { ...p, anchor: iso(a) };
}
const PRESETS: { label: string; make: () => Period }[] = [
  { label: 'This week', make: () => ({ kind: 'week', anchor: todayIso() }) },
  { label: 'Last week', make: () => { const d = new Date(); d.setDate(d.getDate() - 7); return { kind: 'week', anchor: iso(d) }; } },
  { label: 'This month', make: () => ({ kind: 'month', anchor: todayIso() }) },
  { label: 'Last month', make: () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return { kind: 'month', anchor: iso(d) }; } },
];
/** A month's salary from AI Attendance: monthly as is; daily / hourly estimated over 26 days of 8 h. */
function monthlySalary(e: AttendanceEmployee): { amount: number; basis: string } {
  const x = e as unknown as Record<string, unknown>;
  const type = String(x.salary_type ?? '').toLowerCase();
  if (num(x.monthly_salary) > 0 && (type === 'monthly' || !type)) return { amount: num(x.monthly_salary), basis: 'Monthly salary' };
  if (type === 'hourly' && num(x.hourly_salary) > 0) return { amount: num(x.hourly_salary) * 8 * 26, basis: 'Hourly × 8 h × 26 days (approx.)' };
  if (num(x.day_salary) > 0) return { amount: num(x.day_salary) * 26, basis: 'Daily × 26 days (approx.)' };
  if (num(x.monthly_salary) > 0) return { amount: num(x.monthly_salary), basis: 'Monthly salary' };
  return { amount: 0, basis: '' };
}
const cleanName = (s: string) => ` ${s.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()} `;

type Filter = 'all' | 'in' | 'out' | 'pending';

// ================================================================== page
export function MoneyFlowPage() {
  const { company } = useAuth();
  const [period, setPeriod] = useState<Period>(PRESETS[0].make);
  const range = periodRange(period);
  const upcoming = range.from > todayIso();
  const isMonth = period.kind === 'month';
  const periodKey = `${period.kind}:${range.from}`;
  const activePreset = PRESETS.findIndex((x) => { const q = x.make(); return q.kind === period.kind && periodRange(q).from === range.from; });
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [bank, setBank] = useState<BankRow[]>([]);
  const [staff, setStaff] = useState<AttendanceEmployee[]>([]);
  const [salaryPaid, setSalaryPaid] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState<'chat' | 'calendar' | 'road'>('chat');
  const [picked, setPicked] = useState<string | null>(null);
  const lastStatus = useRef<Map<string, string> | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const scroller = useRef<HTMLDivElement>(null);

  const load = useCallback(async (quiet: boolean) => {
    if (!company?.id) return;
    if (!quiet) { setLoading(true); setError(''); }
    const [inv, bk, emp, pay] = await Promise.allSettled([
      financeApi.invoices({ from: range.from, to: range.to, page: 1, pageSize: 500 }),
      financeApi.bankTransactions({ from: range.from, to: range.to, page: 1, pageSize: 500 }),
      employeeService.getEmployees(company.id),
      paymentService.getPayments(company.id),
    ]);
    if (inv.status === 'fulfilled') setInvoices(inv.value.rows);
    if (bk.status === 'fulfilled') setBank(bk.value.rows);
    if (emp.status === 'fulfilled') setStaff(emp.value);
    if (pay.status === 'fulfilled') setSalaryPaid(pay.value);
    if (!quiet && inv.status === 'rejected' && bk.status === 'rejected') setError('Could not load the accounts. Please try again.');
    setUpdatedAt(new Date());
    if (!quiet) setLoading(false);
  }, [company?.id, range.from, range.to]);

  useEffect(() => {
    lastStatus.current = null;
    setChanged(new Set());
    setInvoices([]); setBank([]);
    void load(false);
    const id = window.setInterval(() => { if (!document.hidden) void load(true); }, 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  const data = useMemo(() => {
    const msgs: Msg[] = [];
    let order = 0;

    // ---------------- invoices raised (left)
    const invNo = new Map(invoices.map((r) => [r.id, r.invoice_no]));
    const sales = invoices.filter((r) => !r.cancelled && !NOT_SALES.test(r.invoice_type || '') && num(r.total) > 0);
    let toReceive = 0, unpaid = 0, part = 0, paid = 0;
    for (const r of sales) {
      const total = num(r.total), received = num(r.received), balance = Math.max(0, num(r.balance));
      const state = balance <= 0.5 ? 'paid' : received > 0 ? 'part' : 'unpaid';
      toReceive += balance;
      if (state === 'paid') paid++; else if (state === 'part') part++; else unpaid++;
      msgs.push({
        key: `inv:${r.id}`, side: 'in', date: (r.invoice_date || range.from).slice(0, 10), order: order++,
        tone: state === 'paid' ? 'green' : state === 'part' ? 'orange' : 'red',
        who: r.customer_name || 'Customer',
        text: state === 'paid' ? `Invoice ${r.invoice_no} · fully paid`
          : state === 'part' ? `Invoice ${r.invoice_no} · paid ${inr(received)} of ${inr(total)}, ${inr(balance)} to come`
          : `Invoice ${r.invoice_no} raised · waiting for payment`,
        amount: state === 'paid' ? total : balance,
        tag: state === 'paid' ? 'Paid' : state === 'part' ? 'Part paid' : 'Yet to be paid',
        ticks: state === 'unpaid' ? 1 : 2,
        ticksColor: state === 'paid' ? 'text-emerald-500' : 'text-amber-500',
        progress: { done: received, of: total },
        link: `/finance/invoices?invoice=${encodeURIComponent(r.id)}`,
        details: [
          { label: 'Invoice', value: r.invoice_no },
          { label: 'Date', value: fmtDate(r.invoice_date) },
          ...(r.due_date ? [{ label: 'Due', value: fmtDate(r.due_date) }] : []),
          { label: 'Total', value: inr(total) },
          { label: 'Received', value: <b className="text-emerald-700">{inr(received)}</b> },
          { label: 'Balance', value: <b className="text-rose-700">{inr(balance)}</b> },
        ],
      });
    }

    // ---------------- bank, every account (transfers between own accounts are not money in or out)
    const seen = new Set<string>();
    const real = bank.filter((b) => !b.transfer_group && !/cancel|void|reject/i.test(b.status || '') && !seen.has(b.id) && seen.add(b.id));
    const isSalary = (b: BankRow) => /salar|wage|payroll/i.test(b.kind || '');
    const bankDetails = (b: BankRow) => [
      { label: 'Account', value: b.account_name },
      { label: b.direction === 'IN' ? 'From' : 'Paid to', value: b.party_name || '—' },
      { label: 'Date', value: fmtDate(b.txn_date) },
      { label: 'Entry', value: `${b.txn_no}${b.kind ? ` · ${b.kind}` : ''}` },
      ...(b.mode ? [{ label: 'Mode', value: b.mode }] : []),
      ...(b.reference_no ? [{ label: 'Reference', value: b.reference_no }] : []),
      ...(b.description ? [{ label: 'Description', value: b.description }] : []),
      ...(b.invoice_id ? [{ label: 'Invoice', value: invNo.get(b.invoice_id) || 'Linked invoice' }] : []),
      { label: 'Status', value: b.status || '—' },
    ];
    let tIn = 0, tOut = 0;
    const accounts = new Set(real.map((b) => b.account_name)).size;
    const people = staff.map((e) => {
      const x = e as unknown as Record<string, unknown>;
      const name = [x.first_name, x.last_name].filter(Boolean).join(' ').trim() || String(x.employee_name ?? x.full_name ?? x.name ?? 'Employee');
      return { e, id: String(x.id), name, key: cleanName(name) };
    });
    const paidBy = new Map<string, number>();
    const addPaid = (id: string, v: number) => paidBy.set(id, (paidBy.get(id) ?? 0) + v);

    for (const b of real) {
      const amt = num(b.amount);
      const who = b.party_name || b.description || b.kind || (b.direction === 'IN' ? 'Receipt' : 'Payment');
      if (b.direction === 'IN') {
        tIn += amt;
        msgs.push({
          key: `bank:${b.id}`, side: 'in', date: b.txn_date.slice(0, 10), order: order++, tone: 'green', who, amount: amt,
          text: `Received in ${b.account_name}${b.mode ? ` · ${b.mode}` : ''}${b.invoice_id ? ` · for ${invNo.get(b.invoice_id) || 'an invoice'}` : ''}`,
          tag: b.kind || 'Received', link: b.invoice_id ? `/finance/invoices?invoice=${encodeURIComponent(b.invoice_id)}` : undefined,
          details: bankDetails(b),
        });
        continue;
      }
      tOut += amt;
      const salary = isSalary(b);
      if (salary) {
        const text = cleanName(`${b.party_name || ''} ${b.description || ''}`);
        const p = people.find((x) => x.key.trim() && (text.includes(x.key) || (x.key.trim().split(' ')[0].length > 2 && text.includes(` ${x.key.trim().split(' ')[0]} `))));
        if (p) addPaid(p.id, amt);
      }
      msgs.push({
        key: `bank:${b.id}`, side: 'out', date: b.txn_date.slice(0, 10), order: order++, tone: salary ? 'purple' : 'amber', who, amount: amt,
        text: `${salary ? 'Salary paid' : 'Paid'} from ${b.account_name}${b.mode ? ` · ${b.mode}` : ''}`,
        tag: salary ? 'Salary' : /clear|post|paid|done|reconcil/i.test(b.status || '') ? 'Paid' : (b.status || 'Pending'),
        details: bankDetails(b),
      });
    }

    // ---------------- salary paid in AI Attendance, and salary still to pay (right)
    const byId = new Map(people.map((p) => [p.id, p]));
    for (const p of salaryPaid) {
      if (String(p.payment_type || 'SALARY').toUpperCase() !== 'SALARY') continue;
      const d = String(p.payment_date || '').slice(0, 10);
      if (d < range.from || d > range.to) continue;
      addPaid(String(p.employee_id), num(p.amount));
      tOut += num(p.amount);
      const name = byId.get(String(p.employee_id))?.name || p.employee_name || 'Employee';
      msgs.push({
        key: `pay:${p.id}`, side: 'out', date: d, order: order++, tone: 'purple', who: name, amount: num(p.amount),
        text: `Salary paid · ${String(p.payment_mode || '').replace(/_/g, ' ').toLowerCase()}`, tag: 'Salary',
        details: [
          { label: 'Employee', value: name }, { label: 'Date', value: fmtDate(d) },
          { label: 'Mode', value: String(p.payment_mode || '—').replace(/_/g, ' ') },
          ...(p.reference_no ? [{ label: 'Reference', value: p.reference_no }] : []),
        ],
      });
    }
    let salaryLeft = 0, salaryExpected = 0;
    // salary still to pay is a month's figure: shown in a month view only
    for (const p of isMonth ? people : []) {
      const s = monthlySalary(p.e);
      if (s.amount <= 0) continue;
      salaryExpected += s.amount;
      const done = paidBy.get(p.id) ?? 0;
      const left = Math.max(0, s.amount - done);
      salaryLeft += left;
      if (left <= 0.5) continue;
      msgs.push({
        key: `due:${p.id}`, side: 'out', date: range.to, order: 1e9 + order++, tone: 'purple', who: p.name, amount: left, scheduled: true,
        text: done > 0 ? `Salary · ${inr(done)} paid, ${inr(left)} still to pay` : upcoming ? 'Salary expected this month' : 'Salary still to pay',
        tag: upcoming ? 'Expected' : done > 0 ? 'Part paid' : 'Due',
        progress: { done, of: s.amount },
        details: [
          { label: 'Expected', value: inr(s.amount) }, { label: 'Paid', value: <b className="text-emerald-700">{inr(done)}</b> },
          { label: 'Remaining', value: <b className="text-rose-700">{inr(left)}</b> }, { label: 'Basis', value: s.basis },
        ],
      });
    }

    msgs.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
    return { msgs, toReceive, unpaid, part, paid, tIn, tOut, salaryLeft, salaryExpected, accounts };
  }, [invoices, bank, staff, salaryPaid, range.from, range.to, upcoming, isMonth]);

  // an invoice / salary that became paid since the last refresh: animate it once
  useEffect(() => {
    if (loading) return;
    const now = new Map(data.msgs.map((m) => [m.key, m.tag]));
    const prev = lastStatus.current;
    if (prev) {
      const ch = new Set<string>();
      for (const [k, st] of now) if (prev.has(k) && prev.get(k) !== st && (st === 'Paid' || st === 'Part paid')) ch.add(k);
      if (ch.size) { setChanged(ch); window.setTimeout(() => setChanged(new Set()), 3000); }
    }
    lastStatus.current = now;
  }, [data, loading]);

  const shown = useMemo(() => data.msgs.filter((m) =>
    filter === 'all' ? true : filter === 'in' ? m.side === 'in' : filter === 'out' ? m.side === 'out'
      : (m.tag === 'Yet to be paid' || m.tag === 'Part paid' || m.scheduled)), [data.msgs, filter]);

  // like a chat: open at the latest message
  useEffect(() => {
    if (loading) return;
    const el = scroller.current;
    if (el) requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }));
  }, [loading, periodKey, filter]);

  const net = data.tIn - data.tOut;
  const flow = Math.max(1, data.tIn + data.tOut);
  const FILTERS: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' }, { key: 'in', label: 'Money in' }, { key: 'out', label: 'Money out' }, { key: 'pending', label: 'Pending' },
  ];

  let lastDay = '';
  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-full min-h-0 flex-col p-1.5">
        <div className="flex min-h-[440px] flex-1 w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg">
          {/* ---------------- one slim bar: period · filter · view (more room for the money below) */}
          <div className="flex flex-wrap items-center gap-1.5 bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 px-2 py-1.5 text-white">
            <span className="px-1 text-[13px] font-black">Money Flow</span>
            <div className="flex items-center gap-0.5 rounded-full bg-black/15 p-0.5">
              {PRESETS.map((x, idx) => (
                <button key={x.label} type="button" onClick={() => setPeriod(x.make())}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${activePreset === idx ? 'bg-amber-300 text-violet-900' : 'hover:bg-white/20'}`}>
                  {x.label}
                </button>
              ))}
              <input type="month" title="Pick a month" value={range.from.slice(0, 7)}
                onChange={(e) => e.target.value && setPeriod({ kind: 'month', anchor: `${e.target.value}-01` })}
                className="h-6 rounded-full border-0 bg-white/90 px-2 text-[11px] font-bold text-violet-800 focus:ring-2 focus:ring-amber-300" />
            </div>
            <div className="flex items-center rounded-full bg-black/15">
              <button type="button" onClick={() => setPeriod((v) => shiftPeriod(v, -1))} className="grid size-6 place-items-center rounded-full hover:bg-white/20" title={`Previous ${period.kind}`}><ChevronLeft size={15} /></button>
              <span className="min-w-[7.5rem] text-center text-[11px] font-bold">{range.label}</span>
              <button type="button" onClick={() => setPeriod((v) => shiftPeriod(v, 1))} className="grid size-6 place-items-center rounded-full hover:bg-white/20" title={`Next ${period.kind}`}><ChevronRight size={15} /></button>
            </div>
            <div className="flex items-center gap-0.5 rounded-full bg-black/15 p-0.5">
              {FILTERS.map((f) => (
                <button key={f.key} type="button" onClick={() => setFilter(f.key)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${filter === f.key ? 'bg-white text-violet-700' : 'hover:bg-white/20'}`}>
                  {f.label}
                </button>
              ))}
            </div>
            {error ? <span className="rounded-full bg-rose-500/90 px-2 py-0.5 text-[11px] font-bold">{error}</span> : null}
            <div className="ml-auto flex items-center gap-0.5 rounded-full bg-black/15 p-0.5">
              {([['chat', 'Chat'], ['calendar', 'Calendar'], ['road', 'Road']] as const).map(([k, label]) => (
                <button key={k} type="button" onClick={() => { setView(k); setPicked(null); }}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${view === k ? 'bg-white text-violet-700' : 'hover:bg-white/20'}`}>
                  {label}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => void load(false)} className="grid size-7 place-items-center rounded-full bg-black/15 hover:bg-white/20"
              title={updatedAt ? `Refresh (updated ${updatedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}; it also refreshes every minute)` : 'Refresh'}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>

          {view === 'road' ? (
            <div key={`road-${periodKey}-${filter}`} className="relative flex min-h-0 flex-1 flex-col">
              <RoadStage msgs={shown} to={range.to} changed={changed} />
            </div>
          ) : null}

          {view === 'calendar' ? (
            <div key={`cal-${periodKey}-${filter}`} className="flex min-h-0 flex-1 gap-2 p-2" style={{ backgroundColor: '#f6f3ff' }}>
              <div className="min-h-0 min-w-0 flex-1">
                <CalendarView msgs={shown} from={range.from} to={range.to} picked={picked} onPick={(d) => setPicked((v) => (v === d ? null : d))} />
              </div>
              <AnimatePresence>
                {picked ? (
                  <motion.div key={picked} initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 30 }}
                    className="flex w-full max-w-md min-h-0 flex-col overflow-hidden rounded-xl border border-violet-200 bg-white shadow-lg">
                    <div className="flex items-center justify-between bg-gradient-to-r from-violet-600 to-fuchsia-600 px-3 py-1.5 text-white">
                      <span className="text-[12px] font-black">{dayLabel(picked)}</span>
                      <button type="button" onClick={() => setPicked(null)} className="rounded-full px-2 text-[11px] font-bold hover:bg-white/20">Close</button>
                    </div>
                    <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
                      {shown.filter((m) => (m.scheduled ? range.to : m.date) === picked).map((m, i) => <Bubble key={m.key} m={m} i={i} changed={changed.has(m.key)} />)}
                      {!shown.some((m) => (m.scheduled ? range.to : m.date) === picked) ? <div className="p-4 text-center text-xs text-slate-400">No money moved on this day.</div> : null}
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          ) : null}

          {/* ---------------- the conversation */}
          <div ref={scroller} key={`${periodKey}-${filter}`} className={`min-h-0 flex-1 space-y-1 overflow-y-auto px-2 py-2 sm:px-4 ${view === 'chat' ? '' : 'hidden'}`}
            style={{ backgroundColor: '#f6f3ff', backgroundImage: 'radial-gradient(rgba(124,58,237,.08) 1px, transparent 1px)', backgroundSize: '18px 18px' }}>
            {loading && !data.msgs.length ? (
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                {[0, 1, 2].map((k) => <motion.span key={k} className="size-2 rounded-full bg-violet-400" animate={{ y: [0, -4, 0] }} transition={{ repeat: Infinity, duration: 0.8, delay: k * 0.15 }} />)}
                <span className="ml-1">fetching the month's money…</span>
              </div>
            ) : null}
            {!loading && !shown.length ? <div className="mx-auto w-fit rounded-full bg-white px-4 py-2 text-xs text-slate-500 shadow">Nothing here for {range.label}.</div> : null}
            {shown.map((m, i) => {
              const day = m.scheduled ? 'due' : m.date;
              const showDay = day !== lastDay;
              lastDay = day;
              return (
                <div key={m.key}>
                  {showDay ? (
                    <div className="mb-1 mt-2 flex justify-center">
                      <span className="rounded-full bg-white/90 px-2.5 py-px text-[9px] font-bold uppercase tracking-wide text-slate-500 shadow-sm ring-1 ring-slate-200">
                        {m.scheduled ? 'End of month · still to pay' : dayLabel(m.date)}
                      </span>
                    </div>
                  ) : null}
                  <Bubble m={m} i={i} changed={changed.has(m.key)} />
                </div>
              );
            })}
          </div>

          {/* ---------------- the month in one line */}
          <div className="border-t border-slate-200 bg-white px-4 py-2.5">
            <div className="mb-1.5 flex h-2.5 overflow-hidden rounded-full bg-slate-100" title="Money in vs money out">
              <motion.div className="h-full bg-gradient-to-r from-emerald-400 to-green-600" initial={{ width: 0 }} animate={{ width: `${(data.tIn / flow) * 100}%` }} transition={{ duration: 1 }} />
              <motion.div className="h-full bg-gradient-to-r from-orange-400 to-rose-500" initial={{ width: 0 }} animate={{ width: `${(data.tOut / flow) * 100}%` }} transition={{ duration: 1 }} />
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-5">
              <div className="flex items-center gap-1.5"><ArrowDownLeft size={14} className="text-emerald-600" /><span className="text-slate-500">In</span><b className="text-emerald-600 tabular-nums"><CountUp value={data.tIn} /></b></div>
              <div className="flex items-center gap-1.5"><ArrowUpRight size={14} className="text-orange-600" /><span className="text-slate-500">Out</span><b className="text-orange-600 tabular-nums"><CountUp value={data.tOut} /></b></div>
              <div className="flex items-center gap-1.5"><span className="text-slate-500">{net >= 0 ? 'Saved' : 'Short'}</span><b className={`tabular-nums ${net >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}><CountUp value={Math.abs(net)} /></b></div>
              <div className="flex items-center gap-1.5"><span className="text-slate-500">To receive</span><b className="text-rose-600 tabular-nums"><CountUp value={data.toReceive} /></b><span className="text-slate-400">({data.unpaid + data.part})</span></div>
              <div className="flex items-center gap-1.5"><span className="text-slate-500">Salary to pay</span>{isMonth ? <b className="text-violet-600 tabular-nums"><CountUp value={data.salaryLeft} /></b> : <span className="text-slate-400">see a month</span>}</div>
            </div>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
