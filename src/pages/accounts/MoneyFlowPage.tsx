// Finance › Money Flow: the month's money as real-looking rupee notes, in simple coloured lanes.
//   red    invoices still waiting for payment (they turn green once the bank entry pays them)
//   green  money that came into the bank
//   amber  money paid out of the bank             violet salary expected this month (one card per employee)
// Every amount is drawn as notes: ₹500 is one ₹500 note; big amounts use ₹1 lakh bundles so the cards stay small.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { ArrowDownCircle, ArrowUpCircle, Banknote, ChevronLeft, ChevronRight, FileText, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { financeApi, type BankRow, type InvoiceRow } from '@/lib/finance';
import { employeeService } from '@/modules/ai-attendance/services/employeeService';
import type { AttendanceEmployee } from '@/modules/ai-attendance/types/employee.types';
import { formatINR } from '@/lib/format';

// ------------------------------------------------------------------ notes
type Piece = { value: number; kind: 'bundle' | 'note' | 'coin' };
/** Indian note colours (close to the real ones) */
const NOTE_STYLE: Record<number, string> = {
  100000: 'from-stone-300 to-stone-500 text-stone-900',
  500: 'from-stone-200 to-stone-400 text-stone-800',
  200: 'from-amber-300 to-orange-400 text-orange-950',
  100: 'from-violet-200 to-purple-400 text-purple-950',
  50: 'from-cyan-200 to-teal-400 text-teal-950',
  20: 'from-lime-200 to-green-400 text-green-950',
  10: 'from-amber-600 to-yellow-800 text-amber-50',
};
const DENOMS = [100000, 500, 200, 100, 50, 20, 10];

/** ₹3,00,269 -> 3 lakh bundles, one ₹200, one ₹50, one ₹10 and a ₹9 coin */
function toPieces(amount: number): Piece[] {
  let left = Math.round(Math.max(0, amount));
  const out: Piece[] = [];
  for (const d of DENOMS) {
    const n = Math.floor(left / d);
    for (let i = 0; i < n; i++) out.push({ value: d, kind: d === 100000 ? 'bundle' : 'note' });
    left -= n * d;
  }
  if (left > 0) out.push({ value: left, kind: 'coin' });
  return out;
}

const MAX_SHOWN = 9;

function Note({ p, i }: { p: Piece; i: number }) {
  const anim = {
    initial: { y: -40, opacity: 0, rotate: -12 },
    animate: { y: 0, opacity: 1, rotate: (i % 3) * 3 - 3 },
    transition: { delay: 0.05 * i, type: 'spring' as const, stiffness: 260, damping: 18 },
  };
  if (p.kind === 'coin') {
    return (
      <motion.div {...anim} title={`₹${p.value} in coins`}
        className="grid size-7 place-items-center rounded-full border-2 border-yellow-600 bg-gradient-to-br from-yellow-200 to-yellow-500 text-[9px] font-black text-yellow-900 shadow">
        ₹{p.value}
      </motion.div>
    );
  }
  if (p.kind === 'bundle') {
    return (
      <motion.div {...anim} title="₹1,00,000 bundle (200 × ₹500)" className="relative h-9 w-16">
        <div className="absolute inset-x-0 top-1.5 h-7 rounded-sm bg-stone-400 shadow" />
        <div className="absolute inset-x-0 top-0.5 h-7 rounded-sm bg-stone-300" />
        <div className={`absolute inset-x-0 top-0 grid h-7 place-items-center rounded-sm bg-gradient-to-br ${NOTE_STYLE[100000]} shadow`}>
          <span className="text-[10px] font-black">₹1 Lakh</span>
        </div>
        <div className="absolute inset-y-0 left-1/2 top-0 h-7 w-2.5 -translate-x-1/2 bg-rose-500/90" />
      </motion.div>
    );
  }
  return (
    <motion.div {...anim} title={`₹${p.value} note`}
      className={`relative flex h-7 w-14 items-center justify-between rounded-sm border border-black/10 bg-gradient-to-br px-1 shadow ${NOTE_STYLE[p.value]}`}>
      <span className="text-[10px] font-black leading-none">₹{p.value}</span>
      <span className="size-4 rounded-full border border-current/40 bg-white/40" />
    </motion.div>
  );
}

function Money({ amount }: { amount: number }) {
  const pieces = useMemo(() => toPieces(amount), [amount]);
  const shown = pieces.slice(0, MAX_SHOWN);
  const more = pieces.length - shown.length;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.map((p, i) => <Note key={i} p={p} i={i} />)}
      {more > 0 ? <span className="text-[11px] font-bold text-slate-500">+{more} more</span> : null}
    </div>
  );
}

// ------------------------------------------------------------------ count-up total
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 900);
      setShown(value * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{formatINR(Math.round(shown))}</>;
}

// ------------------------------------------------------------------ lanes
type Tone = 'red' | 'green' | 'amber' | 'violet';
const TONE: Record<Tone, { grad: string; card: string; text: string; chip: string }> = {
  red:    { grad: 'from-rose-500 to-red-600',       card: 'border-l-red-500 bg-red-50/70',       text: 'text-red-700',     chip: 'bg-red-100 text-red-700' },
  green:  { grad: 'from-emerald-500 to-green-600',  card: 'border-l-green-500 bg-green-50/70',   text: 'text-green-700',   chip: 'bg-green-100 text-green-700' },
  amber:  { grad: 'from-amber-400 to-orange-500',   card: 'border-l-orange-500 bg-orange-50/70', text: 'text-orange-700',  chip: 'bg-orange-100 text-orange-700' },
  violet: { grad: 'from-violet-500 to-purple-600',  card: 'border-l-violet-500 bg-violet-50/70', text: 'text-violet-700',  chip: 'bg-violet-100 text-violet-700' },
};

interface Item { key: string; tone: Tone; title: string; sub: string; amount: number; badge?: string }

function Lane({ tone, icon, title, total, items, empty }: { tone: Tone; icon: ReactNode; title: string; total: number; items: Item[]; empty: string }) {
  const t = TONE[tone];
  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className={`flex items-center gap-2 bg-gradient-to-r ${t.grad} px-3 py-2.5 text-white`}>
        <span className="[&>svg]:size-5">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-extrabold leading-tight">{title}</div>
          <div className="text-[11px] opacity-90">{items.length} item{items.length === 1 ? '' : 's'}</div>
        </div>
        <div className="text-right text-base font-black"><CountUp value={total} /></div>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
        {!items.length ? <div className="p-6 text-center text-xs text-slate-400">{empty}</div> : null}
        {items.map((it, i) => {
          const c = TONE[it.tone];
          return (
            <motion.div key={it.key} initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i, 12) * 0.04 }}
              className={`rounded-xl border border-slate-200 border-l-4 ${c.card} p-2`}>
              <div className="mb-1.5 flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-bold text-slate-800">{it.title}</div>
                  <div className="truncate text-[11px] text-slate-500">{it.sub}</div>
                </div>
                <div className="text-right">
                  <div className={`text-[13px] font-black ${c.text}`}>{formatINR(it.amount)}</div>
                  {it.badge ? <span className={`rounded px-1.5 py-px text-[9px] font-bold uppercase ${c.chip}`}>{it.badge}</span> : null}
                </div>
              </div>
              <Money amount={it.amount} />
            </motion.div>
          );
        })}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ data
const NOT_SALES = /quotation|proforma|estimat|credit/i;
const num = (v: unknown) => Number(v) || 0;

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

/** Salary for one month: monthly as is; daily / hourly as an estimate over 26 working days of 8 hours. */
function monthlySalary(e: AttendanceEmployee): { amount: number; basis: string } {
  const x = e as unknown as Record<string, unknown>;
  const type = String(x.salary_type ?? '').toLowerCase();
  if (num(x.monthly_salary) > 0 && (type === 'monthly' || !type)) return { amount: num(x.monthly_salary), basis: 'Monthly' };
  if (type === 'hourly' && num(x.hourly_salary) > 0) return { amount: num(x.hourly_salary) * 8 * 26, basis: 'Hourly × 8 h × 26 days (approx.)' };
  if (num(x.day_salary) > 0) return { amount: num(x.day_salary) * 26, basis: 'Daily × 26 days (approx.)' };
  if (num(x.monthly_salary) > 0) return { amount: num(x.monthly_salary), basis: 'Monthly' };
  return { amount: 0, basis: '' };
}

export function MoneyFlowPage() {
  const { company } = useAuth();
  const [ym, setYm] = useState(() => new Date().toISOString().slice(0, 7));
  const range = monthRange(ym);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [bank, setBank] = useState<BankRow[]>([]);
  const [staff, setStaff] = useState<AttendanceEmployee[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!company?.id) return;
    let live = true;
    setLoading(true);
    setError('');
    Promise.allSettled([
      financeApi.invoices({ from: range.from, to: range.to, page: 1, pageSize: 500 }),
      financeApi.bankTransactions({ from: range.from, to: range.to, page: 1, pageSize: 500 }),
      employeeService.getEmployees(company.id),
    ]).then(([inv, bk, emp]) => {
      if (!live) return;
      setInvoices(inv.status === 'fulfilled' ? inv.value.rows : []);
      setBank(bk.status === 'fulfilled' ? bk.value.rows : []);
      setStaff(emp.status === 'fulfilled' ? emp.value : []);
      if (inv.status === 'rejected' && bk.status === 'rejected') setError('Could not load the accounts. Please try again.');
    }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [company?.id, ym]); // eslint-disable-line react-hooks/exhaustive-deps

  const lanes = useMemo(() => {
    const sales = invoices.filter((r) => !r.cancelled && !NOT_SALES.test(r.invoice_type || ''));
    const waiting: Item[] = sales.filter((r) => num(r.balance) > 0.5).map((r) => ({
      key: r.id, tone: 'red', title: r.customer_name || 'Customer', amount: num(r.balance),
      sub: `${r.invoice_no} · ${r.invoice_date ?? ''}${num(r.received) > 0 ? ` · ₹${num(r.received).toLocaleString('en-IN')} already paid` : ''}`,
      badge: num(r.received) > 0 ? 'Part paid' : 'Not paid',
    }));
    const paidInv: Item[] = sales.filter((r) => num(r.balance) <= 0.5 && num(r.total) > 0).map((r) => ({
      key: `p${r.id}`, tone: 'green', title: r.customer_name || 'Customer', amount: num(r.total),
      sub: `${r.invoice_no} · ${r.invoice_date ?? ''}`, badge: 'Invoice paid',
    }));
    const real = bank.filter((b) => !b.transfer_group && !/cancel|void/i.test(b.status || ''));
    const inItems: Item[] = real.filter((b) => b.direction === 'IN').map((b) => ({
      key: b.id, tone: 'green', title: b.party_name || b.description || b.kind || 'Money in', amount: num(b.amount),
      sub: `${b.txn_date} · ${b.account_name}${b.mode ? ` · ${b.mode}` : ''}`, badge: b.kind || 'Received',
    }));
    const outItems: Item[] = real.filter((b) => b.direction === 'OUT').map((b) => ({
      key: b.id, tone: 'amber', title: b.party_name || b.description || b.kind || 'Money out', amount: num(b.amount),
      sub: `${b.txn_date} · ${b.account_name}${b.mode ? ` · ${b.mode}` : ''}`, badge: b.kind || 'Paid',
    }));
    const salary: Item[] = staff.map((e) => {
      const x = e as unknown as Record<string, unknown>;
      const s = monthlySalary(e);
      const name = [x.first_name, x.last_name].filter(Boolean).join(' ') || String(x.full_name ?? x.name ?? 'Employee');
      return { key: String(x.id), tone: 'violet' as Tone, title: name, amount: s.amount, sub: s.basis || 'No salary set', badge: 'Expected' };
    }).filter((s) => s.amount > 0).sort((a, b) => b.amount - a.amount);
    const sum = (l: Item[]) => l.reduce((n, i) => n + i.amount, 0);
    return {
      invoiceItems: [...waiting, ...paidInv], received: inItems, outItems, salary, paidCount: paidInv.length,
      tWaiting: sum(waiting), tIn: sum(inItems), tOut: sum(outItems), tSalary: sum(salary),
    };
  }, [invoices, bank, staff]);

  const tiles: { tone: Tone; label: string; value: number; icon: ReactNode }[] = [
    { tone: 'red', label: 'To receive (invoices)', value: lanes.tWaiting, icon: <FileText /> },
    { tone: 'green', label: 'Received in bank', value: lanes.tIn, icon: <ArrowDownCircle /> },
    { tone: 'amber', label: 'Paid out from bank', value: lanes.tOut, icon: <ArrowUpCircle /> },
    { tone: 'violet', label: 'Salary this month', value: lanes.tSalary, icon: <Users /> },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 bg-slate-50 p-3">
      {/* month + totals */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
          <button type="button" onClick={() => setYm((v) => shiftMonth(v, -1))} className="grid size-8 place-items-center rounded-lg hover:bg-slate-100" title="Previous month"><ChevronLeft size={18} /></button>
          <input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} className="h-8 rounded-lg border-0 px-2 text-sm font-bold text-slate-800 focus:ring-0" />
          <button type="button" onClick={() => setYm((v) => shiftMonth(v, 1))} className="grid size-8 place-items-center rounded-lg hover:bg-slate-100" title="Next month"><ChevronRight size={18} /></button>
        </div>
        <div className="flex items-center gap-1.5 text-sm font-bold text-slate-700"><Banknote className="text-emerald-600" size={20} /> {range.label}{loading ? <span className="text-xs font-medium text-slate-400"> · loading…</span> : null}</div>
        {error ? <div className="rounded-lg bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">{error}</div> : null}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t, i) => (
          <motion.div key={t.label} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.08 }}
            className={`flex items-center gap-3 rounded-2xl bg-gradient-to-br ${TONE[t.tone].grad} p-3 text-white shadow-md`}>
            <span className="grid size-10 place-items-center rounded-xl bg-white/20 [&>svg]:size-6">{t.icon}</span>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide opacity-90">{t.label}</div>
              <div className="text-xl font-black"><CountUp value={t.value} /></div>
            </div>
          </motion.div>
        ))}
      </div>

      {/* lanes */}
      <div key={ym} className="grid min-h-[420px] flex-1 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Lane tone="red" icon={<FileText />} title="Invoices · red = waiting, green = paid" total={lanes.tWaiting} items={lanes.invoiceItems} empty="No invoices this month." />
        <Lane tone="green" icon={<ArrowDownCircle />} title="Money received" total={lanes.tIn} items={lanes.received} empty="No money received this month." />
        <Lane tone="amber" icon={<ArrowUpCircle />} title="Money paid out" total={lanes.tOut} items={lanes.outItems} empty="Nothing paid out this month." />
        <Lane tone="violet" icon={<Users />} title="Salary expected" total={lanes.tSalary} items={lanes.salary} empty="No salaries set in AI Attendance." />
      </div>
    </div>
  );
}
