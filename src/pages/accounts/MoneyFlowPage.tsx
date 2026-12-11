// Finance › Money Flow: the month's money as animated rupee notes. MONEY IN on the left (invoices to receive, money
// received in the bank), MONEY OUT on the right (paid out from the bank, salary), the balance in the middle.
//   red     To receive: the month's invoices (unpaid red, part paid orange, paid green: from the real receipts)
//   green   Received in bank: money that came into any bank / cash account (Bank Entry)
//   orange  Paid out from bank: money that went out of any bank / cash account
//   purple  Salary this month: expected salary per employee (AI Attendance) against the salary paid that month
// Read only: it uses the existing invoice, bank and attendance APIs and changes nothing. The notes only picture an
// amount (₹1,000 = two ₹500 notes); they are not cash-denomination records.
//
// Animations run when a card first appears, when an invoice / salary changes status after a refresh (red -> green with
// money flying in), and when a card is opened. The page refreshes quietly every minute so new bank entries show up.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  ArrowDownCircle, ArrowUpCircle, Banknote, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock, ExternalLink,
  FileText, RefreshCw, Wallet,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { financeApi, type BankRow, type InvoiceRow } from '@/lib/finance';
import { employeeService } from '@/modules/ai-attendance/services/employeeService';
import { paymentService } from '@/modules/ai-attendance/services/paymentService';
import type { AttendanceEmployee } from '@/modules/ai-attendance/types/employee.types';
import type { PaymentRecord } from '@/modules/ai-attendance/types/payment.types';
import { formatINR } from '@/lib/format';

// ================================================================== notes
const NOTES = [500, 200, 100, 50, 20, 10] as const;
const COINS = [5, 2, 1] as const;
/** close to the real note colours */
const NOTE_STYLE: Record<number, string> = {
  500: 'from-stone-200 via-stone-300 to-stone-400 text-stone-800 border-stone-400',
  200: 'from-amber-200 via-amber-300 to-orange-400 text-orange-950 border-orange-400',
  100: 'from-violet-200 via-violet-300 to-purple-400 text-purple-950 border-purple-400',
  50: 'from-cyan-100 via-cyan-200 to-teal-400 text-teal-950 border-teal-400',
  20: 'from-lime-100 via-lime-200 to-green-400 text-green-950 border-green-500',
  10: 'from-amber-500 via-amber-600 to-yellow-800 text-amber-50 border-amber-800',
};

type Stack = { value: number; count: number; coin: boolean };
/** ₹1,700 -> 3 × ₹500, 1 × ₹200 (paise are left out: notes picture whole rupees) */
function breakdown(amount: number): Stack[] {
  let left = Math.round(Math.max(0, amount));
  const out: Stack[] = [];
  for (const d of [...NOTES, ...COINS]) {
    const n = Math.floor(left / d);
    if (n > 0) out.push({ value: d, count: n, coin: (COINS as readonly number[]).includes(d) });
    left -= n * d;
  }
  return out;
}

function NoteFace({ value, small }: { value: number; small?: boolean }) {
  return (
    <div className={`relative flex items-center justify-between overflow-hidden rounded-[3px] border bg-gradient-to-br px-1 shadow-sm ${NOTE_STYLE[value]} ${small ? 'h-5 w-10' : 'h-7 w-14'}`}>
      <span className={`${small ? 'text-[8px]' : 'text-[10px]'} font-black leading-none`}>₹{value}</span>
      <span className={`rounded-full border border-current/30 bg-white/45 ${small ? 'size-2.5' : 'size-4'}`} />
      <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/40" />
    </div>
  );
}

function CoinFace({ value, small }: { value: number; small?: boolean }) {
  return (
    <div className={`grid place-items-center rounded-full border-2 border-yellow-600 bg-gradient-to-br from-yellow-100 to-yellow-500 font-black text-yellow-900 shadow-sm ${small ? 'size-5 text-[8px]' : 'size-7 text-[10px]'}`}>
      ₹{value}
    </div>
  );
}

/** One denomination as a neat stack (up to 3 layers) with its count; flies in (or out for payments). */
function NoteStack({ s, i, small, out }: { s: Stack; i: number; small?: boolean; out?: boolean }) {
  const layers = Math.min(3, s.count);
  return (
    <motion.div
      initial={out ? { opacity: 1, x: 0 } : { opacity: 0, y: -26, rotate: -10, scale: 0.8 }}
      animate={out ? { opacity: 1, x: 0 } : { opacity: 1, y: 0, rotate: 0, scale: 1 }}
      transition={{ delay: 0.06 * i, type: 'spring', stiffness: 280, damping: 20 }}
      className="relative flex items-center"
      title={`${s.count} × ₹${s.value} ${s.coin ? 'coin' : 'note'}${s.count > 1 ? 's' : ''} = ₹${(s.count * s.value).toLocaleString('en-IN')}`}
    >
      {/* the front note, with up to two more peeking out behind it (up and to the right) */}
      <div className="relative" style={{ paddingTop: (layers - 1) * 2, paddingRight: (layers - 1) * 2 }}>
        {Array.from({ length: layers - 1 }).map((_, j) => (
          <div key={j} className="absolute opacity-80" style={{ top: (layers - 2 - j) * 2, left: (j + 1) * 2 }}>
            {s.coin ? <CoinFace value={s.value} small={small} /> : <NoteFace value={s.value} small={small} />}
          </div>
        )).reverse()}
        <div className="relative">
          {s.coin ? <CoinFace value={s.value} small={small} /> : <NoteFace value={s.value} small={small} />}
        </div>
      </div>
      {s.count > 1 ? (
        <span className={`ml-0.5 rounded-full bg-slate-800 px-1 font-black text-white ${small ? 'text-[8px]' : 'text-[10px]'}`}>×{s.count.toLocaleString('en-IN')}</span>
      ) : null}
      {out ? (
        // a note leaving the card, once
        <motion.div className="pointer-events-none absolute left-0 top-0" initial={{ x: 0, opacity: 0.9 }} animate={{ x: 46, y: -8, opacity: 0, rotate: 14 }} transition={{ delay: 0.3 + 0.08 * i, duration: 0.9, ease: 'easeOut' }}>
          {s.coin ? <CoinFace value={s.value} small={small} /> : <NoteFace value={s.value} small={small} />}
        </motion.div>
      ) : null}
    </motion.div>
  );
}

function MiniMoney({ amount, out }: { amount: number; out?: boolean }) {
  const stacks = useMemo(() => breakdown(amount), [amount]);
  const shown = stacks.slice(0, 4);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.map((s, i) => <NoteStack key={s.value} s={s} i={i} small out={out} />)}
      {stacks.length > shown.length ? <span className="text-[10px] font-bold text-slate-400">+{stacks.length - shown.length}</span> : null}
    </div>
  );
}

function Breakdown({ amount, out }: { amount: number; out?: boolean }) {
  const stacks = useMemo(() => breakdown(amount), [amount]);
  if (!stacks.length) return null;
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {stacks.map((s, i) => (
        <div key={s.value} className="flex items-center justify-between gap-1 rounded-lg bg-white/80 px-1.5 py-1 ring-1 ring-slate-200">
          <NoteStack s={s} i={i} out={out} />
          <span className="text-[10px] font-bold text-slate-600">₹{(s.value * s.count).toLocaleString('en-IN')}</span>
        </div>
      ))}
    </div>
  );
}

// ================================================================== count-up
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { setShown(value); from.current = value; return; }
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

// ================================================================== themes
type Tone = 'red' | 'orange' | 'green' | 'purple';
const THEME: Record<Tone, { grad: string; soft: string; border: string; text: string; chip: string; ring: string }> = {
  red:    { grad: 'from-rose-500 via-red-500 to-red-600',         soft: 'bg-red-50',    border: 'border-l-red-500',    text: 'text-red-600',    chip: 'bg-red-100 text-red-700',       ring: 'ring-red-200' },
  orange: { grad: 'from-amber-400 via-orange-500 to-orange-600',  soft: 'bg-orange-50', border: 'border-l-orange-500', text: 'text-orange-600', chip: 'bg-orange-100 text-orange-700', ring: 'ring-orange-200' },
  green:  { grad: 'from-emerald-400 via-green-500 to-green-600',  soft: 'bg-green-50',  border: 'border-l-green-500',  text: 'text-green-600',  chip: 'bg-green-100 text-green-700',   ring: 'ring-green-200' },
  purple: { grad: 'from-violet-500 via-purple-500 to-fuchsia-600', soft: 'bg-violet-50', border: 'border-l-violet-500', text: 'text-violet-600', chip: 'bg-violet-100 text-violet-700', ring: 'ring-violet-200' },
};

// ================================================================== cards
interface Card {
  key: string;
  tone: Tone;
  status: string;            // shown as a chip; a change between refreshes plays the "paid" animation
  title: string;
  titleLink?: string;
  sub: string;
  amount: number;            // the amount the notes picture
  amountLabel?: string;
  out?: boolean;             // money leaving (payments)
  settled?: boolean;         // payments: recorded / cleared
  details: { label: string; value: ReactNode }[];
  progress?: { done: number; of: number };
}

function TxCard({ c, i, changed, isNew }: { c: Card; i: number; changed: boolean; isNew: boolean }) {
  const [open, setOpen] = useState(false);
  const t = THEME[c.tone];
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, x: -18 }}
      animate={changed
        ? { opacity: 1, x: 0, backgroundColor: ['#fee2e2', '#dcfce7', '#ffffff'] }
        : { opacity: 1, x: 0 }}
      transition={changed ? { duration: 1.6 } : { delay: Math.min(i, 10) * 0.035 }}
      className={`group relative overflow-hidden rounded-xl border border-slate-200 border-l-4 ${t.border} bg-white shadow-sm transition-shadow hover:shadow-md ${isNew ? `ring-2 ${t.ring}` : ''}`}
    >
      {changed ? (
        // money received: a burst of notes flying into the card, once
        <div className="pointer-events-none absolute inset-0 z-10">
          {[0, 1, 2, 3].map((k) => (
            <motion.div key={k} className="absolute right-6 top-1" initial={{ y: -40, x: 30 - k * 18, opacity: 0, rotate: -20 }}
              animate={{ y: 18, opacity: [0, 1, 0], rotate: 8 }} transition={{ delay: k * 0.12, duration: 1.1 }}>
              <NoteFace value={500} small />
            </motion.div>
          ))}
        </div>
      ) : null}
      <button type="button" onClick={() => setOpen((v) => !v)} className="block w-full p-2 text-left" aria-expanded={open}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-bold text-slate-800">{c.title}</div>
            <div className="truncate text-[11px] text-slate-500">{c.sub}</div>
          </div>
          <div className="shrink-0 text-right">
            <div className={`text-[14px] font-black tabular-nums ${t.text}`}>{formatINR(c.amount)}</div>
            <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-px text-[9px] font-bold uppercase ${t.chip}`}>
              {c.settled ? <CheckCircle2 size={10} className="text-green-600" /> : null}{c.status}
            </span>
          </div>
        </div>
        {c.progress && c.progress.of > 0 ? (
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <motion.div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-green-600" initial={{ width: 0 }}
              animate={{ width: `${Math.min(100, (c.progress.done / c.progress.of) * 100)}%` }} transition={{ duration: 0.8 }} />
          </div>
        ) : null}
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <MiniMoney amount={c.amount} out={c.out} />
          <ChevronDown size={14} className={`shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </div>
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div key="d" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} className="overflow-hidden">
            <div className={`space-y-2 border-t border-slate-100 ${t.soft} p-2`}>
              <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-[11px]">
                {c.details.map((d) => (
                  <div key={d.label} className="contents">
                    <dt className="font-semibold text-slate-500">{d.label}</dt>
                    <dd className="min-w-0 truncate text-slate-800">{d.value}</dd>
                  </div>
                ))}
              </dl>
              <div>
                <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">{c.amountLabel ?? 'Amount'} in notes</div>
                <Breakdown amount={c.amount} out={c.out} />
              </div>
              {c.titleLink ? (
                <Link to={c.titleLink} className={`inline-flex items-center gap-1 text-[11px] font-bold ${t.text} hover:underline`}>
                  Open <ExternalLink size={11} />
                </Link>
              ) : null}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.div>
  );
}

/** One list inside a side: a coloured heading (sticky while scrolling) and its cards. */
function Section({ tone, icon, title, total, cards, empty, chips, changed, fresh }: {
  tone: Tone; icon: ReactNode; title: string; total: number; cards: Card[]; empty: string; chips?: ReactNode;
  changed: Set<string>; fresh: Set<string>;
}) {
  const t = THEME[tone];
  return (
    <div>
      <div className={`sticky top-0 z-20 mb-1.5 flex items-center gap-2 rounded-xl bg-gradient-to-r ${t.grad} px-2.5 py-1.5 text-white shadow`}>
        <span className="grid size-7 place-items-center rounded-lg bg-white/20 [&>svg]:size-4">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] font-extrabold leading-tight">{title}</div>
          <div className="flex flex-wrap gap-1 text-[10px] opacity-95">{chips ?? <span>{cards.length} transaction{cards.length === 1 ? '' : 's'}</span>}</div>
        </div>
        <div className="text-right text-[15px] font-black tabular-nums"><CountUp value={total} /></div>
      </div>
      <div className="space-y-1.5">
        {!cards.length ? <div className="rounded-xl border border-dashed border-slate-200 p-3 text-center text-[11px] text-slate-400">{empty}</div> : null}
        {cards.map((c, i) => <TxCard key={c.key} c={c} i={i} changed={changed.has(c.key)} isNew={fresh.has(c.key)} />)}
      </div>
    </div>
  );
}

/** A side of the page: MONEY IN (left) or MONEY OUT (right). */
function Side({ tone, title, icon, total, totalLabel, children }: { tone: 'in' | 'out'; title: string; icon: ReactNode; total: number; totalLabel: string; children: ReactNode }) {
  const grad = tone === 'in' ? 'from-emerald-500 via-teal-500 to-cyan-600' : 'from-orange-500 via-rose-500 to-fuchsia-600';
  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className={`relative overflow-hidden bg-gradient-to-r ${grad} px-3 py-2 text-white`}>
        <div className="pointer-events-none absolute -right-8 -top-10 size-28 rounded-full bg-white/15" />
        <div className="relative flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-xl bg-white/20 [&>svg]:size-5">{icon}</span>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-black tracking-wide">{title}</div>
            <div className="text-[11px] opacity-90">{totalLabel}</div>
          </div>
          <div className="text-right text-xl font-black tabular-nums"><CountUp value={total} /></div>
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-2">{children}</div>
    </section>
  );
}

/** The middle strip: what came in, what went out, and what is left. */
function NetStrip({ inAmt, outAmt, toReceive, salaryLeft }: { inAmt: number; outAmt: number; toReceive: number; salaryLeft: number }) {
  const net = inAmt - outAmt;
  const Row = ({ label, value, cls }: { label: string; value: number; cls: string }) => (
    <div className="rounded-xl bg-white/80 px-2 py-1.5 text-center shadow-sm ring-1 ring-slate-200">
      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`text-[13px] font-black tabular-nums ${cls}`}><CountUp value={value} /></div>
    </div>
  );
  return (
    <aside className="flex flex-col items-stretch gap-2 rounded-2xl border border-slate-200 bg-gradient-to-b from-indigo-50 via-white to-violet-50 p-2 shadow-sm lg:w-44">
      <div className="text-center text-[11px] font-black uppercase tracking-widest text-indigo-700">Balance</div>
      <Row label="Came in" value={inAmt} cls="text-green-600" />
      {/* notes flowing: in from the left, out to the right */}
      <div className="relative h-12 overflow-hidden" aria-hidden>
        {[0, 1, 2].map((k) => (
          <motion.div key={`i${k}`} className="absolute top-1" initial={{ x: -60, opacity: 0 }} animate={{ x: 70, opacity: [0, 1, 0] }}
            transition={{ repeat: Infinity, duration: 2.4, delay: k * 0.8, ease: 'easeInOut' }}>
            <NoteFace value={500} small />
          </motion.div>
        ))}
        {[0, 1, 2].map((k) => (
          <motion.div key={`o${k}`} className="absolute bottom-1" initial={{ x: 40, opacity: 0 }} animate={{ x: 170, opacity: [0, 1, 0] }}
            transition={{ repeat: Infinity, duration: 2.4, delay: 0.4 + k * 0.8, ease: 'easeInOut' }}>
            <NoteFace value={200} small />
          </motion.div>
        ))}
      </div>
      <Row label="Went out" value={outAmt} cls="text-orange-600" />
      <div className={`rounded-xl px-2 py-2 text-center text-white shadow-md bg-gradient-to-br ${net >= 0 ? 'from-emerald-500 to-green-600' : 'from-rose-500 to-red-600'}`}>
        <div className="text-[10px] font-bold uppercase tracking-wide opacity-90">{net >= 0 ? 'Saved this month' : 'Short this month'}</div>
        <div className="text-base font-black tabular-nums"><CountUp value={Math.abs(net)} /></div>
      </div>
      <div className="mt-auto space-y-2">
        <Row label="Still to receive" value={toReceive} cls="text-red-600" />
        <Row label="Salary still to pay" value={salaryLeft} cls="text-violet-600" />
      </div>
    </aside>
  );
}

const Chip = ({ children }: { children: ReactNode }) => <span className="rounded-full bg-white/25 px-1.5 font-bold">{children}</span>;

// ================================================================== data helpers
const NOT_SALES = /quotation|proforma|estimat|credit/i;
/** list order: what needs attention first */
const INV_ORDER: Record<Tone, number> = { red: 0, orange: 1, green: 2, purple: 3 };
const SAL_ORDER: Record<Tone, number> = { red: 0, orange: 1, purple: 2, green: 3 };
const num = (v: unknown) => Number(v) || 0;
const inr = (v: number) => formatINR(v);
const fmtDate = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

function monthRange(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}`, label: new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) };
}
const shiftMonth = (ym: string, d: number) => {
  const [y, m] = ym.split('-').map(Number);
  const x = new Date(y, m - 1 + d, 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`;
};
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** A month's salary from the employee's salary set in AI Attendance: monthly as is; daily / hourly estimated over 26 days of 8 h. */
function monthlySalary(e: AttendanceEmployee): { amount: number; basis: string } {
  const x = e as unknown as Record<string, unknown>;
  const type = String(x.salary_type ?? '').toLowerCase();
  if (num(x.monthly_salary) > 0 && (type === 'monthly' || !type)) return { amount: num(x.monthly_salary), basis: 'Monthly salary' };
  if (type === 'hourly' && num(x.hourly_salary) > 0) return { amount: num(x.hourly_salary) * 8 * 26, basis: 'Hourly × 8 h × 26 days (approx.)' };
  if (num(x.day_salary) > 0) return { amount: num(x.day_salary) * 26, basis: 'Daily × 26 days (approx.)' };
  if (num(x.monthly_salary) > 0) return { amount: num(x.monthly_salary), basis: 'Monthly salary' };
  return { amount: 0, basis: '' };
}

// ================================================================== page
export function MoneyFlowPage() {
  const { company } = useAuth();
  const [ym, setYm] = useState(thisMonth);
  const range = monthRange(ym);
  const upcoming = ym > thisMonth();
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [bank, setBank] = useState<BankRow[]>([]);
  const [staff, setStaff] = useState<AttendanceEmployee[]>([]);
  const [salaryPaid, setSalaryPaid] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  // status of every card at the last load: a change (or a new card) after a refresh is animated once
  const lastStatus = useRef<Map<string, string> | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [fresh, setFresh] = useState<Set<string>>(new Set());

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

  // month change: a fresh start (no "changed" animations), then a quiet refresh every minute while the tab is visible
  useEffect(() => {
    lastStatus.current = null;
    setChanged(new Set());
    setFresh(new Set());
    setInvoices([]); setBank([]);
    void load(false);
    const id = window.setInterval(() => { if (!document.hidden) void load(true); }, 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  const data = useMemo(() => {
    // ---------------- invoices of the month
    const sales = invoices.filter((r) => !r.cancelled && !NOT_SALES.test(r.invoice_type || '') && num(r.total) > 0);
    const invNo = new Map(invoices.map((r) => [r.id, r.invoice_no]));
    const invCards: Card[] = sales.map((r): Card => {
      const total = num(r.total), received = num(r.received), balance = num(r.balance);
      const state = balance <= 0.5 ? 'paid' : received > 0 ? 'part' : 'unpaid';
      return {
        key: `inv:${r.id}`,
        tone: state === 'paid' ? 'green' : state === 'part' ? 'orange' : 'red',
        status: state === 'paid' ? 'Paid' : state === 'part' ? 'Part paid' : 'Not paid',
        title: r.customer_name || 'Customer',
        titleLink: `/finance/invoices?invoice=${encodeURIComponent(r.id)}`,
        sub: `${r.invoice_no} · ${fmtDate(r.invoice_date)}`,
        amount: state === 'paid' ? total : balance,
        amountLabel: state === 'paid' ? 'Invoice total' : 'Balance to receive',
        progress: { done: received, of: total },
        details: [
          { label: 'Invoice', value: r.invoice_no },
          { label: 'Date', value: fmtDate(r.invoice_date) },
          ...(r.due_date ? [{ label: 'Due', value: fmtDate(r.due_date) }] : []),
          { label: 'Invoice total', value: inr(total) },
          { label: 'Received', value: <span className="font-bold text-green-700">{inr(received)}</span> },
          { label: 'Balance', value: <span className="font-bold text-red-700">{inr(balance)}</span> },
        ],
      };
    }).sort((a, b) => INV_ORDER[a.tone] - INV_ORDER[b.tone] || b.amount - a.amount);
    const unpaid = invCards.filter((c) => c.tone === 'red').length;
    const part = invCards.filter((c) => c.tone === 'orange').length;
    const paid = invCards.filter((c) => c.tone === 'green').length;
    const tReceive = sales.reduce((n, r) => n + Math.max(0, num(r.balance)), 0);

    // ---------------- bank, every account (transfers between own accounts left out: they are not money in or out)
    const seen = new Set<string>();
    const real = bank.filter((b) => !b.transfer_group && !/cancel|void|reject/i.test(b.status || '') && !seen.has(b.id) && seen.add(b.id));
    const bankCard = (b: BankRow, out: boolean): Card => {
      const settled = /clear|post|paid|done|reconcil/i.test(b.status || '');
      return {
        key: `bank:${b.id}`,
        tone: out ? 'orange' : 'green',
        status: out ? (settled ? 'Paid' : b.status || 'Pending') : (b.kind || 'Received'),
        settled: out && settled,
        out,
        title: b.party_name || b.description || b.kind || (out ? 'Payment' : 'Receipt'),
        titleLink: b.invoice_id ? `/finance/invoices?invoice=${encodeURIComponent(b.invoice_id)}` : undefined,
        sub: `${b.account_name} · ${fmtDate(b.txn_date)}`,
        amount: num(b.amount),
        details: [
          { label: 'Account', value: b.account_name },
          { label: out ? 'Paid to' : 'From', value: b.party_name || '—' },
          { label: 'Date', value: fmtDate(b.txn_date) },
          { label: 'Entry', value: `${b.txn_no}${b.kind ? ` · ${b.kind}` : ''}` },
          ...(b.mode ? [{ label: 'Mode', value: b.mode }] : []),
          ...(b.reference_no ? [{ label: 'Reference', value: b.reference_no }] : []),
          ...(b.description ? [{ label: 'Description', value: b.description }] : []),
          ...(b.invoice_id ? [{ label: 'Invoice', value: invNo.get(b.invoice_id) || 'Linked invoice' }] : []),
          { label: 'Status', value: b.status || '—' },
        ],
      };
    };
    // bank payments of the kind "Salary" belong to the salary side (not listed twice under paid out)
    const isSalary = (b: BankRow) => /salar|wage|payroll/i.test(b.kind || '');
    const inCards = real.filter((b) => b.direction === 'IN').map((b) => bankCard(b, false));
    const outCards = real.filter((b) => b.direction === 'OUT' && !isSalary(b)).map((b) => bankCard(b, true));
    const salaryBank = real.filter((b) => b.direction === 'OUT' && isSalary(b));
    const tIn = inCards.reduce((n, c) => n + c.amount, 0);
    const tOut = outCards.reduce((n, c) => n + c.amount, 0);
    const accounts = new Set(real.map((b) => b.account_name)).size;

    // ---------------- salary: expected (AI Attendance) against the salary paid in the month
    //   paid = AI Attendance SALARY payments dated in the month + bank "Salary" payments matched to the employee by name
    const paidBy = new Map<string, number>();
    const addPaid = (id: string, v: number) => paidBy.set(id, (paidBy.get(id) ?? 0) + v);
    for (const p of salaryPaid) {
      if (String(p.payment_type || 'SALARY').toUpperCase() !== 'SALARY') continue;
      const d = String(p.payment_date || '').slice(0, 10);
      if (d < range.from || d > range.to) continue;
      addPaid(String(p.employee_id), num(p.amount));
    }
    const people = staff.map((e) => {
      const x = e as unknown as Record<string, unknown>;
      const name = [x.first_name, x.last_name].filter(Boolean).join(' ').trim() || String(x.employee_name ?? x.full_name ?? x.name ?? 'Employee');
      return { e, id: String(x.id), name, key: name.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim() };
    });
    const unmatched: BankRow[] = [];
    for (const b of salaryBank) {
      const text = ` ${(b.party_name || '')} ${(b.description || '')} `.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ');
      const who = people.find((p) => p.key && (text.includes(` ${p.key} `) || (p.key.split(' ')[0].length > 2 && text.includes(` ${p.key.split(' ')[0]} `))));
      if (who) addPaid(who.id, num(b.amount)); else unmatched.push(b);
    }
    type SalCard = Card & { _expected: number; _paid: number };
    const salCards: SalCard[] = people.map(({ e, id, name }): SalCard => {
      const s = monthlySalary(e);
      const paidAmt = paidBy.get(id) ?? 0;
      const remaining = Math.max(0, s.amount - paidAmt);
      const state = s.amount > 0 && paidAmt >= s.amount - 0.5 ? 'paid' : paidAmt > 0 ? 'part' : upcoming ? 'upcoming' : 'unpaid';
      return {
        key: `sal:${id}`,
        tone: state === 'paid' ? 'green' : state === 'part' ? 'orange' : state === 'upcoming' ? 'purple' : 'red',
        status: state === 'paid' ? 'Paid' : state === 'part' ? 'Part paid' : state === 'upcoming' ? 'Expected' : 'Not paid',
        title: name,
        sub: s.basis || 'No salary set',
        amount: state === 'paid' ? Math.max(s.amount, paidAmt) : remaining,
        amountLabel: state === 'paid' ? 'Salary' : 'Remaining salary',
        progress: { done: paidAmt, of: s.amount },
        details: [
          { label: 'Expected', value: inr(s.amount) },
          { label: 'Paid', value: <span className="font-bold text-green-700">{inr(paidAmt)}</span> },
          { label: 'Remaining', value: <span className="font-bold text-red-700">{inr(remaining)}</span> },
          { label: 'Basis', value: s.basis || '—' },
        ],
        _expected: s.amount,
        _paid: paidAmt,
      };
    }).filter((c) => c._expected > 0 || c._paid > 0)
      .sort((a, b) => SAL_ORDER[a.tone] - SAL_ORDER[b.tone] || b.amount - a.amount);
    // salary paid from the bank to someone not set up in AI Attendance: still shown, as paid
    for (const b of unmatched) {
      const c = bankCard(b, true);
      salCards.push({ ...c, key: `salbank:${b.id}`, tone: 'green', status: 'Salary paid', amountLabel: 'Salary paid', _expected: 0, _paid: num(b.amount) });
    }
    const sExpected = salCards.reduce((n, c) => n + c._expected, 0);
    const sPaid = salCards.reduce((n, c) => n + c._paid, 0);

    return {
      invCards, unpaid, part, paid, tReceive, inCards, outCards, tIn, tOut, accounts, salCards, sExpected, sPaid,
      sRemaining: Math.max(0, salCards.reduce((n, c) => n + Math.max(0, c._expected - c._paid), 0)),
    };
  }, [invoices, bank, staff, salaryPaid, range.from, range.to, upcoming]);

  // what changed since the last load (not on the first load of a month)
  useEffect(() => {
    const all = [...data.invCards, ...data.inCards, ...data.outCards, ...data.salCards];
    if (!all.length && loading) return;
    const now = new Map(all.map((c) => [c.key, c.status]));
    const prev = lastStatus.current;
    if (prev) {
      const ch = new Set<string>();
      const nw = new Set<string>();
      for (const [k, st] of now) {
        if (!prev.has(k)) nw.add(k);
        else if (prev.get(k) !== st && (st === 'Paid' || st === 'Part paid')) ch.add(k);
      }
      if (ch.size || nw.size) {
        setChanged(ch);
        setFresh(nw);
        window.setTimeout(() => { setChanged(new Set()); setFresh(new Set()); }, 4000);
      }
    }
    if (!loading) lastStatus.current = now;
  }, [data, loading]);

  const outTotal = data.tOut + data.sPaid;

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-full min-h-0 flex-col gap-2 bg-gradient-to-br from-slate-50 via-white to-indigo-50/40 p-3">
        {/* ---------------- one header: title, month, refresh */}
        <div className="flex flex-wrap items-center gap-2">
          <motion.span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-white shadow-md" animate={{ rotate: [0, -8, 8, 0] }} transition={{ repeat: Infinity, repeatDelay: 3, duration: 0.8 }}>
            <Banknote size={20} />
          </motion.span>
          <div className="mr-2 text-base font-black text-slate-800">Money Flow</div>
          <div className="flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white p-0.5 shadow-sm">
            <button type="button" onClick={() => setYm((v) => shiftMonth(v, -1))} className="grid size-8 place-items-center rounded-lg hover:bg-slate-100" title="Previous month"><ChevronLeft size={18} /></button>
            <input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} className="h-8 rounded-lg border-0 px-2 text-sm font-bold text-slate-800 focus:ring-0" />
            <button type="button" onClick={() => setYm((v) => shiftMonth(v, 1))} className="grid size-8 place-items-center rounded-lg hover:bg-slate-100" title="Next month"><ChevronRight size={18} /></button>
          </div>
          {upcoming ? <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-700">Upcoming month</span> : null}
          <button type="button" onClick={() => void load(false)} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 shadow-sm hover:bg-slate-50" title="Refresh (it also refreshes by itself every minute)">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
          <div className="flex items-center gap-1 text-[11px] text-slate-400">
            <Clock size={12} /> {updatedAt ? `Updated ${updatedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : 'Loading…'}
            {data.accounts ? <span> · {data.accounts} account{data.accounts === 1 ? '' : 's'}</span> : null}
          </div>
          {error ? <div className="rounded-lg bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">{error}</div> : null}
        </div>

        {/* ---------------- MONEY IN (left) · balance (middle) · MONEY OUT (right) */}
        <div key={ym} className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[1fr_auto_1fr] lg:h-[calc(100dvh-215px)] lg:min-h-[440px]">
          <Side tone="in" title="MONEY IN" icon={<ArrowDownCircle />} total={data.tIn} totalLabel={`Received in bank · ${inr(data.tReceive)} still to receive`}>
            <Section tone="red" icon={<FileText />} title="To receive · invoices" total={data.tReceive} cards={data.invCards}
              empty="No invoices this month." changed={changed} fresh={fresh}
              chips={<><Chip>{data.unpaid} not paid</Chip><Chip>{data.part} part paid</Chip><Chip>{data.paid} paid</Chip></>} />
            <Section tone="green" icon={<ArrowDownCircle />} title="Received in bank" total={data.tIn} cards={data.inCards}
              empty="No money received this month." changed={changed} fresh={fresh} />
          </Side>
          <NetStrip inAmt={data.tIn} outAmt={outTotal} toReceive={data.tReceive} salaryLeft={data.sRemaining} />
          <Side tone="out" title="MONEY OUT" icon={<ArrowUpCircle />} total={outTotal} totalLabel={`Paid from bank + salary paid · ${inr(data.sRemaining)} salary still to pay`}>
            <Section tone="orange" icon={<ArrowUpCircle />} title="Paid out from bank" total={data.tOut} cards={data.outCards}
              empty="Nothing paid out this month." changed={changed} fresh={fresh} />
            <Section tone="purple" icon={<Wallet />} title="Salary this month" total={data.sExpected || data.sPaid} cards={data.salCards}
              empty="No salary set in AI Attendance and no bank entry of type Salary this month." changed={changed} fresh={fresh}
              chips={<><Chip>{data.salCards.length} people</Chip><Chip>Paid {inr(data.sPaid)}</Chip><Chip>Left {inr(data.sRemaining)}</Chip></>} />
          </Side>
        </div>
      </div>
    </MotionConfig>
  );
}
