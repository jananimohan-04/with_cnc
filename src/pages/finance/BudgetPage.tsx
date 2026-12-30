// Finance > Budget Planning: write the plan of a month, and see it beside what the books say was really earned and spent.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Copy, Download, Loader2, Printer, Save } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { accountingApi, type Account, type ProfitAndLoss } from '@/lib/accounting';
import { listPlans, savePlan } from '@/lib/budget';
import { addMonths, cleanAmount, compareSide, fromPaise, isMonth, monthEnd, monthName, monthsFrom, monthStart, sum, yearStart, type BudgetSide, type CompareRow, type CompareSide, type PlanLine } from '@/lib/budgetMath';
import { formatINR, todayISO, toPaise } from '@/lib/format';
import { exportCsv, printGrid } from '@/lib/reportExport';

type View = 'plan' | 'compare';
type Draft = Record<string, { amount: string; note: string }>;

const SIDES: { key: BudgetSide; title: string }[] = [{ key: 'INCOME', title: 'Income' }, { key: 'EXPENSE', title: 'Expenses' }];
const btn = 'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-medium transition-colors disabled:opacity-50';
const primary = `${btn} bg-brand-600 text-white hover:bg-brand-700`;
const secondary = `${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
const input = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:border-transparent disabled:bg-transparent disabled:text-slate-700';
const th = 'whitespace-nowrap px-3 py-2 text-xs font-semibold text-slate-600';
const td = 'px-3 py-2 align-middle text-sm text-slate-700';
const num = 'text-right tabular-nums whitespace-nowrap';
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const money = (v: string | number) => formatINR(v);
const draftOf = (rows: PlanLine[]): Draft => Object.fromEntries(rows.map((r) => [r.account_id, { amount: String(Number(r.amount)), note: r.note ?? '' }]));
const blank = { amount: '', note: '' };

export function BudgetPage({ view }: { view: View }) {
  const { company, canDo } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const thisMonth = todayISO().slice(0, 7);
  const asked = params.get('month');
  const month = isMonth(asked) ? asked : thisMonth;
  const dirty = useRef(false);
  /** Leaving a month with unsaved amounts asks first. */
  const leave = () => !dirty.current || window.confirm('You have changes that are not saved. Leave without saving?');
  const goMonth = (m: string) => { if (isMonth(m) && m !== month && leave()) setParams({ month: m }, { replace: true }); };
  const goView = (v: View) => { if (v !== view && leave()) navigate(`/finance/${v === 'plan' ? 'budget' : 'budget-compare'}?month=${month}`); };

  if (!company?.id) return <div className="p-6 text-sm text-slate-500">Choose a company first.</div>;
  const bar = (actions: ReactNode) => (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
      <h1 className="text-xl font-bold text-slate-800">Budget Planning</h1>
      <div className="flex gap-1" role="tablist" aria-label="Budget pages">
        {([['plan', 'Plan'], ['compare', 'Planned vs Actual']] as [View, string][]).map(([v, label]) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => goView(v)}
            className={`${btn} ${view === v ? 'bg-brand-600 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>{label}</button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <button type="button" className={`${secondary} !px-2`} aria-label="Month before" onClick={() => goMonth(addMonths(month, -1))}><ChevronLeft size={16} /></button>
        <input type="month" aria-label="Month" className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm font-medium text-slate-800" value={month} onChange={(e) => goMonth(e.target.value)} />
        <button type="button" className={`${secondary} !px-2`} aria-label="Next month" onClick={() => goMonth(addMonths(month, 1))}><ChevronRight size={16} /></button>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:ml-auto">{actions}</div>
    </div>
  );
  const key = `${company.id}:${month}`;
  return (
    <div className="space-y-3 p-4 sm:p-6">
      {view === 'plan'
        ? <PlanView key={key} companyId={company.id} month={month} bar={bar} dirtyRef={dirty} canEdit={canDo('budget-planning', 'edit')} onCompare={() => goView('compare')} />
        : <CompareView key={key} companyId={company.id} month={month} thisMonth={thisMonth} bar={bar} canExport={canDo('budget-planning', 'export')} />}
    </div>
  );
}

const Problem = ({ text }: { text: string }) => <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{text}</p>;
const Waiting = () => <div className="flex justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div>;

// ---------------------------------------------------------------- Plan
function PlanView({ companyId, month, bar, dirtyRef, canEdit, onCompare }: {
  companyId: string; month: string; bar: (actions: ReactNode) => ReactNode; dirtyRef: { current: boolean }; canEdit: boolean; onCompare: () => void;
}) {
  const before = addMonths(month, -1);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [lastActual, setLastActual] = useState<Map<string, string>>(new Map());
  const [lastPlan, setLastPlan] = useState<Draft>({});
  const [saved, setSaved] = useState<Draft>({});
  const [draft, setDraft] = useState<Draft>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const [chart, plans, pl] = await Promise.all([
          accountingApi.chartOfAccounts(), listPlans(companyId, before, month), accountingApi.profitAndLoss(monthStart(before), monthEnd(before)),
        ]);
        if (off) return;
        const now = draftOf(plans.filter((p) => p.month === month));
        setAccounts(chart.filter((a) => !a.is_group && (a.account_type === 'INCOME' || a.account_type === 'EXPENSE') && (a.status === 'Active' || now[a.id])));
        setLastActual(new Map(pl.rows.filter((r) => !r.is_group).map((r) => [r.id, r.amount])));
        setLastPlan(draftOf(plans.filter((p) => p.month === before)));
        setSaved(now); setDraft(now);
      } catch (e) { if (!off) setError(errorText(e)); }
      if (!off) setLoading(false);
    })();
    return () => { off = true; };
  }, [companyId, month, before]);

  const at = (d: Draft, id: string) => d[id] ?? blank;
  const changed = accounts.filter((a) => {
    const x = at(draft, a.id), y = at(saved, a.id);
    // a note without an amount is not a plan line, but typing one still counts as something to save
    return (cleanAmount(x.amount) ?? x.amount) !== y.amount || x.note.trim() !== y.note;
  });
  const bad = accounts.filter((a) => cleanAmount(at(draft, a.id).amount) === null || (!cleanAmount(at(draft, a.id).amount) && at(draft, a.id).note.trim()));
  const isDirty = changed.length > 0;
  dirtyRef.current = isDirty;
  useEffect(() => {
    if (!isDirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty]);
  useEffect(() => () => { dirtyRef.current = false; }, [dirtyRef]);

  const put = (id: string, part: Partial<{ amount: string; note: string }>) => { setNote(''); setDraft((d) => ({ ...d, [id]: { ...at(d, id), ...part } })); };
  /** Fills only the accounts that are still empty, so nothing already typed is lost. */
  const fill = (from: (id: string) => { amount: string; note: string } | null, what: string) => {
    let n = 0;
    const next = { ...draft };
    for (const a of accounts) {
      if (at(draft, a.id).amount.trim()) continue;
      const v = from(a.id);
      if (v) { next[a.id] = { amount: v.amount, note: at(draft, a.id).note || v.note }; n += 1; }
    }
    setDraft(next);
    setNote(n ? `${n} empty line${n === 1 ? '' : 's'} filled from ${what}. Check the amounts, then press Save.` : `Nothing to fill from ${what}.`);
  };

  const save = async () => {
    if (saving || !changed.length || bad.length) return;
    setSaving(true); setError(''); setNote('');
    try {
      await savePlan(companyId, month, changed.map((a) => ({ account_id: a.id, amount: cleanAmount(at(draft, a.id).amount) || null, note: at(draft, a.id).note.trim() })));
      const now: Draft = {};
      for (const a of accounts) { const x = at(draft, a.id); const v = cleanAmount(x.amount); if (v) now[a.id] = { amount: String(Number(v)), note: x.note.trim() }; }
      setSaved(now); setDraft(now);
      setNote(`The plan for ${monthName(month)} is saved.`);
    } catch (e) { setError(errorText(e)); }
    setSaving(false);
  };

  const planned = (side: BudgetSide) => sum(accounts.filter((a) => a.account_type === side).map((a) => cleanAmount(at(draft, a.id).amount) || 0));
  const income = planned('INCOME'), expense = planned('EXPENSE');
  const profit = fromPaise(toPaise(income) - toPaise(expense));

  return (
    <>
      {bar(canEdit && !loading && accounts.length > 0 && (
        <>
          <button type="button" className={secondary} onClick={() => fill((id) => lastPlan[id] ?? null, `the plan of ${monthName(before)}`)}><Copy size={15} />Copy last plan</button>
          <button type="button" className={secondary} onClick={() => fill((id) => { const v = lastActual.get(id); return v && toPaise(v) > 0n ? { amount: String(Number(v)), note: '' } : null; }, `the actual of ${monthName(before)}`)}><Copy size={15} />Copy last actual</button>
          <button type="button" className={primary} disabled={!isDirty || bad.length > 0 || saving} onClick={() => void save()}>{saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}Save</button>
        </>
      ))}
      {error && <Problem text={error} />}
      {note && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{note}{/saved/.test(note) && <button type="button" className="ml-2 font-semibold underline" onClick={onCompare}>See planned vs actual</button>}</p>}
      {loading ? <Waiting /> : accounts.length === 0 ? (!error && <p className="rounded-xl border border-dashed border-slate-300 px-4 py-12 text-center text-sm text-slate-500">There are no Income or Expense accounts yet. Add them in Ledger Statement.</p>) : (
        <>
          <div className="grid gap-2 sm:grid-cols-3">
            <Box label="Planned income" value={money(income)} />
            <Box label="Planned expenses" value={money(expense)} />
            <Box label={toPaise(profit) < 0n ? 'Planned loss' : 'Planned profit'} value={money(profit)} tone={toPaise(profit) < 0n ? 'text-red-700' : 'text-emerald-700'} />
          </div>
          {bad.length > 0 && <Problem text={`Write a correct amount for: ${bad.map((a) => a.name).join(', ')}.`} />}
          <div className="grid items-start gap-3 xl:grid-cols-2">
            {SIDES.map((s) => (
              <div key={s.key} className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full min-w-[520px]">
                  <thead className="border-b border-slate-200 bg-slate-50"><tr>
                    <th className={`${th} text-left`}>{s.title}</th>
                    <th className={`${th} text-right`}>Actual, {monthName(before)}</th>
                    <th className={`${th} w-36 text-right`}>Plan (₹)</th>
                    <th className={`${th} text-left`}>Note</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {accounts.filter((a) => a.account_type === s.key).map((a) => {
                      const x = at(draft, a.id);
                      return (
                        <tr key={a.id} data-account={a.name}>
                          <td className={`${td} font-medium text-slate-800`}>{a.name}</td>
                          <td className={`${td} ${num} text-slate-500`}>{money(lastActual.get(a.id) ?? 0)}</td>
                          <td className={td}><input className={`${input} text-right tabular-nums ${bad.includes(a) ? '!border-red-500' : ''}`} inputMode="decimal" aria-label={`Plan for ${a.name}`} placeholder={canEdit ? '0' : ''} disabled={!canEdit} value={x.amount} onChange={(e) => put(a.id, { amount: e.target.value })} /></td>
                          <td className={td}><input className={input} maxLength={300} aria-label={`Note for ${a.name}`} disabled={!canEdit} value={x.note} onChange={(e) => put(a.id, { note: e.target.value })} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">These are the Income and Expense accounts of your books. To plan something else, add an account in Ledger Statement and post its entries there.</p>
        </>
      )}
    </>
  );
}

function Box({ label, value, tone = 'text-slate-900', children }: { label: string; value: string; tone?: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className={`text-xl font-bold tabular-nums ${tone}`}>{value}</p>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- Planned vs Actual
/** "₹ 500 left", "₹ 500 over" (expenses); "₹ 500 more", "₹ 500 short" (income). */
function resultText(side: BudgetSide, r: { diff: string; good: boolean }): string {
  const v = toPaise(r.diff);
  if (v === 0n) return 'As planned';
  const amount = money(fromPaise(v < 0n ? -v : v));
  return side === 'EXPENSE' ? `${amount} ${v > 0n ? 'over' : 'left'}` : `${amount} ${v > 0n ? 'more' : 'short'}`;
}
const tone = (good: boolean) => (good ? 'text-emerald-700' : 'text-red-700');

function CompareView({ companyId, month, thisMonth, bar, canExport }: {
  companyId: string; month: string; thisMonth: string; bar: (actions: ReactNode) => ReactNode; canExport: boolean;
}) {
  const navigate = useNavigate();
  const [period, setPeriod] = useState<'month' | 'year'>('month');
  const [data, setData] = useState<{ from: string; pl: ProfitAndLoss; plans: PlanLine[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (off: () => boolean) => {
    setLoading(true); setError('');
    try {
      let from = month;
      if (period === 'year') from = yearStart(month, (await accountingApi.financialYears()).company.fy_start_month || 4);
      const plans = await listPlans(companyId, from, month);
      // months before the first plan of the year have nothing to compare with, so they are left out
      from = plans[0]?.month ?? from;
      const pl = await accountingApi.profitAndLoss(monthStart(from), monthEnd(month));
      if (off()) return;
      setData({ from, pl, plans });
    } catch (e) { if (!off()) { setData(null); setError(errorText(e)); } }
    if (!off()) setLoading(false);
  }, [companyId, month, period]);
  useEffect(() => { let gone = false; void load(() => gone); return () => { gone = true; }; }, [load]);

  const sides = useMemo(() => (data ? { INCOME: compareSide('INCOME', data.pl.rows, data.plans), EXPENSE: compareSide('EXPENSE', data.pl.rows, data.plans) } : null), [data]);
  const months = data ? monthsFrom(data.from, month) : [];
  const without = data ? months.filter((m) => !data.plans.some((p) => p.month === m)) : [];
  const title = data && data.from !== month ? `${monthName(data.from)} to ${monthName(month)}` : monthName(month);
  const profitPlan = sides ? fromPaise(toPaise(sides.INCOME.planned) - toPaise(sides.EXPENSE.planned)) : '0';
  const profitActual = sides ? fromPaise(toPaise(sides.INCOME.actual) - toPaise(sides.EXPENSE.actual)) : '0';
  const profitDiff = { diff: fromPaise(toPaise(profitActual) - toPaise(profitPlan)), good: toPaise(profitActual) >= toPaise(profitPlan) };
  const empty = !!sides && !sides.INCOME.rows.length && !sides.EXPENSE.rows.length;

  const grid = (): unknown[][] => {
    const line = (side: BudgetSide, name: string, r: Pick<CompareRow, 'planned' | 'actual' | 'diff' | 'used' | 'good'>) =>
      [name, r.planned ?? 'Not planned', r.actual, r.diff, r.used == null ? '' : `${r.used}%`, r.planned == null ? '' : resultText(side, r)];
    return [
      ['Account', 'Planned', 'Actual', 'Difference', 'Actual % of plan', 'Result'],
      ...SIDES.flatMap(({ key, title: t }) => [...sides![key].rows.map((r) => line(key, r.name, r)), line(key, `Total ${t}`, sides![key])]),
      ['Profit', profitPlan, profitActual, profitDiff.diff, '', resultText('INCOME', profitDiff)],
    ];
  };

  return (
    <>
      {bar(
        <>
          <select aria-label="Period" className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700" value={period} onChange={(e) => setPeriod(e.target.value as 'month' | 'year')}>
            <option value="month">One month</option><option value="year">Financial year so far</option>
          </select>
          {canExport && <button type="button" className={secondary} disabled={!sides || empty} onClick={() => exportCsv(`Budget_${data!.from}_${month}`, grid())}><Download size={15} />Export</button>}
          {canExport && <button type="button" className={secondary} disabled={!sides || empty} onClick={() => printGrid(`Planned vs Actual, ${title}`, grid(), data!.pl.company)}><Printer size={15} />Print</button>}
        </>,
      )}
      {error && <Problem text={error} />}
      {loading ? <Waiting /> : sides && (empty ? (
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-12 text-center text-sm text-slate-500">Nothing is planned or booked for {title}.</p>
      ) : (
        <>
          {without.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{months.length === 1 ? `There is no plan for ${title} yet. Write it in the Plan tab.` : `No plan is saved for ${without.map(monthName).join(', ')}, so only the actual of ${without.length === 1 ? 'that month' : 'those months'} is counted.`}</p>}
          {month >= thisMonth && <p className="text-xs text-slate-500">{month > thisMonth ? 'This month has not started.' : 'This month is not finished, so the actual figures will still change.'}</p>}
          <div className="grid gap-2 lg:grid-cols-3">
            <Summary label="Income" side="INCOME" s={sides.INCOME} />
            <Summary label="Expenses" side="EXPENSE" s={sides.EXPENSE} />
            <Summary label="Profit" side="INCOME" s={{ planned: profitPlan, actual: profitActual, used: null, ...profitDiff }} />
          </div>
          {SIDES.map((s) => sides[s.key].rows.length > 0 && (
            <div key={s.key} className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full table-fixed sm:min-w-[680px]">
                <thead className="border-b border-slate-200 bg-slate-50"><tr>
                  <th className={`${th} text-left`}>{s.title}</th><th className={`${th} w-28 text-right sm:w-36`}>Planned</th><th className={`${th} w-28 text-right sm:w-36`}>Actual</th>
                  <th className={`${th} hidden w-44 text-left sm:table-cell`}>Actual against plan</th><th className={`${th} hidden w-40 text-right sm:table-cell`}>Difference</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {sides[s.key].rows.map((r) => (
                    <tr key={r.id} data-account={r.name} className="hover:bg-slate-50">
                      <td className={`${td} break-words font-medium text-slate-800`}>{r.name}<span className={`block text-xs sm:hidden ${tone(r.good)}`}>{resultText(s.key, r)}</span></td>
                      <td className={`${td} ${num}`}>{r.planned == null ? <span className="text-slate-400">Not planned</span> : money(r.planned)}</td>
                      <td className={`${td} ${num}`}><button type="button" className="hover:text-brand-700 hover:underline" title="Open the entries in Ledger Statement"
                        onClick={() => navigate(`/accounts/ledger?tab=ledger&account=${r.id}&from=${monthStart(data!.from)}&to=${monthEnd(month)}`)}>{money(r.actual)}</button></td>
                      <td className={`${td} hidden sm:table-cell`}><Bar used={r.used} good={r.good} /></td>
                      <td className={`${td} ${num} hidden font-semibold sm:table-cell`}><span className={tone(r.good)}>{resultText(s.key, r)}</span></td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td className={td}>Total {s.title}<span className={`block text-xs sm:hidden ${tone(sides[s.key].good)}`}>{resultText(s.key, sides[s.key])}</span></td><td className={`${td} ${num}`}>{money(sides[s.key].planned)}</td><td className={`${td} ${num}`}>{money(sides[s.key].actual)}</td>
                    <td className={`${td} hidden sm:table-cell`}><Bar used={sides[s.key].used} good={sides[s.key].good} /></td><td className={`${td} ${num} hidden sm:table-cell`}><span className={tone(sides[s.key].good)}>{resultText(s.key, sides[s.key])}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
          <p className="text-xs text-slate-500">Actual comes from the books, the same figures as Profit &amp; Loss. Press an actual amount to see its entries.</p>
        </>
      ))}
    </>
  );
}

function Bar({ used, good }: { used: number | null; good: boolean }) {
  if (used == null) return null;
  return (
    <span className="flex items-center gap-2">
      <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200"><span className={`block h-full rounded-full ${good ? 'bg-emerald-500' : 'bg-red-500'}`} style={{ width: `${Math.max(0, Math.min(100, used))}%` }} /></span>
      <span className="w-12 text-right text-xs tabular-nums">{used}%</span>
    </span>
  );
}

function Summary({ label, side, s }: { label: string; side: BudgetSide; s: Pick<CompareSide, 'planned' | 'actual' | 'used' | 'diff' | 'good'> }) {
  return (
    <Box label={`${label}, actual`} value={money(s.actual)}>
      <p className="text-sm text-slate-600">Planned {money(s.planned)} · <span className={`font-semibold ${tone(s.good)}`}>{resultText(side, s)}</span></p>
    </Box>
  );
}
