// Finance > Budget Planning: write what a month should earn and spend, and see it beside what BI really recorded.
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Copy, Loader2, Save, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useHeaderKpis } from '@/contexts/HeaderKpiContext';
import { Modal } from '@/components/ui/Modal';
import { addCategory, budgetCustomers, listPlans, monthActuals, savePlan } from '@/lib/budget';
import { addMonths, CATEGORIES, categoriesOf, cleanAmount, compareMonth, fromPaise, isMonth, linesToSave, minus, monthName, planByCategory, sum, type ActualLine, type BudgetKey, type BudgetSide, type BudgetSource, type Compared, type Mood, type MonthCompared, type PlanLine } from '@/lib/budgetMath';
import { formatINR, todayISO, toPaise } from '@/lib/format';

type View = 'plan' | 'compare';
type Draft = Record<BudgetKey, { amount: string; note: string }>;

const SIDES: { key: BudgetSide; title: string }[] = [{ key: 'INCOME', title: 'Income' }, { key: 'EXPENSE', title: 'Expenses' }];
const btn = 'inline-flex h-9 sm:h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-medium transition-colors disabled:opacity-50';
const primary = `${btn} bg-brand-600 text-white hover:bg-brand-700`;
const secondary = `${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
const input = 'h-8 w-full sm:h-6 rounded-md border border-slate-300 bg-white px-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:border-transparent disabled:bg-transparent disabled:text-slate-700';
const th = 'whitespace-nowrap px-2 sm:px-3 py-1.5 sm:py-1 text-xs font-semibold';
const td = 'px-2 py-1 align-middle text-[13px] sm:px-3 sm:py-0.5 sm:text-sm sm:leading-5';
const num = 'text-right tabular-nums whitespace-nowrap';
const card = 'no-height-cap overflow-hidden rounded-xl border border-slate-200 bg-white';
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const money = (v: string | number) => formatINR(v);
const size = (v: string) => { const p = toPaise(v); return money(fromPaise(p < 0n ? -p : p)); };
const blank = { amount: '', note: '' };
/** 150000 -> "1,50,000" in the boxes; what is not an amount stays as typed. */
const grouped = (v: string) => { const a = cleanAmount(v); return a ? formatINR(a, { symbol: false }) : a ?? v; };
const withCommas = (d: Draft): Draft => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, { ...v, amount: grouped(v.amount) }]));

export function BudgetPage({ view }: { view: View }) {
  const { company, canDo, isSuperAdmin, setActiveCompany } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const thisMonth = todayISO().slice(0, 7);
  const asked = params.get('month');
  const month = isMonth(asked) ? asked : thisMonth;
  const customerId = params.get('customer');
  const forCustomer = params.get('plan') === 'customer' || !!customerId;
  const [customers, setCustomers] = useState<{ id: string; name: string }[] | null>(null);
  const [problem, setProblem] = useState('');
  const companyId = company?.id;
  useEffect(() => {
    if (!forCustomer || !companyId) return;
    let off = false;
    setCustomers(null); setProblem('');
    budgetCustomers(companyId).then((c) => { if (!off) setCustomers(c); }).catch((e) => { if (!off) setProblem(errorText(e)); });
    return () => { off = true; };
  }, [forCustomer, companyId]);
  const customer = customers?.find((c) => c.id === customerId) ?? null;
  const dirty = useRef(false);
  /** Leaving a month with unsaved amounts asks first. */
  const leave = () => !dirty.current || window.confirm('You have changes that are not saved. Leave without saving?');
  const goMonth = (m: string) => { if (isMonth(m) && m !== month && leave()) setParams((p) => { p.set('month', m); return p; }, { replace: true }); };
  const goPlan = (plan: 'company' | 'customer', id?: string) => { if (leave()) setParams({ month, ...(plan === 'customer' ? { plan, ...(id ? { customer: id } : {}) } : {}) }, { replace: true }); };
  const goView = (v: View) => { if (v !== view && leave()) navigate(`/finance/${v === 'plan' ? 'budget' : 'budget-compare'}?${new URLSearchParams({ ...Object.fromEntries(params), month })}`); };

  /** Tabs, month, plan type and customer: in the top bar on a computer (`top`), above the page on a phone. */
  const controls = (top: boolean) => {
    const box = top ? 'h-7 rounded-md border border-slate-300 bg-white px-1.5 text-xs font-semibold text-slate-800' : 'h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm font-medium text-slate-800 sm:h-8';
    const small = top ? '!h-7 !rounded-md !px-2 !text-xs' : '';
    return (
      <>
        <div className="flex shrink-0 gap-1" role="tablist" aria-label="Budget pages">
          {([['plan', 'Monthly Plan'], ['compare', 'Planned vs Actual']] as [View, string][]).map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => goView(v)} className={`${view === v ? primary : secondary} ${small}`}>{label}</button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" className={`${secondary} ${small} !px-1.5`} aria-label="Month before" onClick={() => goMonth(addMonths(month, -1))}><ChevronLeft size={16} /></button>
          <input type="month" aria-label="Month" className={box} value={month} onChange={(e) => goMonth(e.target.value)} />
          <button type="button" className={`${secondary} ${small} !px-1.5`} aria-label="Next month" onClick={() => goMonth(addMonths(month, 1))}><ChevronRight size={16} /></button>
        </div>
        <select aria-label="Plan type" className={`${box} shrink-0`} value={forCustomer ? 'customer' : 'company'} onChange={(e) => goPlan(e.target.value as 'company' | 'customer')}>
          <option value="company">Company-wide</option><option value="customer">Customer-wise</option>
        </select>
        {top && isSuperAdmin && company && (
          <button type="button" title={`Viewing as ${company.company_name}. Click to go back to all companies.`} aria-label="Back to all companies" onClick={() => { if (leave()) void setActiveCompany(null); }}
            className="flex h-7 min-w-[5rem] max-w-[10rem] items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100"><span className="truncate">{company.company_name}</span><X size={13} className="shrink-0" /></button>
        )}
      </>
    );
  };
  const { setHeader, setHeaderCenter } = useHeaderKpis();
  useEffect(() => { setHeader({ title: 'Budget Planning' }); return () => { setHeader(null); setHeaderCenter(null); }; }, [setHeader, setHeaderCenter]);
  // every value shown in `controls` is in this list
  useEffect(() => { setHeaderCenter(companyId ? <div className="hidden min-w-0 items-center gap-1.5 min-[1340px]:flex">{controls(true)}</div> : null); },
    [setHeaderCenter, params, view, month, companyId, company?.company_name, isSuperAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!company?.id) return <div className="p-6 text-sm text-slate-500">Choose a company first.</div>;
  const customerBox = forCustomer && (
    <select aria-label="Customer" className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm font-medium text-slate-800 sm:h-8 sm:w-56" value={customer?.id ?? ''} disabled={!customers?.length} onChange={(e) => { if (e.target.value) goPlan('customer', e.target.value); }}>
      <option value="">{customers ? 'Choose a customer' : 'Loading customers…'}</option>
      {customers?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
  /** The second line: the customer, the totals of the plan and its two buttons. */
  const bar = (actions: ReactNode, totals?: ReactNode) => (
    <>
      <div className="flex flex-wrap items-center gap-2 min-[1340px]:hidden">{controls(false)}</div>
      {(actions || totals || customerBox) && <div className="flex flex-wrap items-center gap-2"><div className="-order-2 w-full empty:hidden sm:w-auto lg:order-none">{customerBox}</div><div className="w-full empty:hidden lg:w-auto lg:flex-1">{totals}</div><div className="-order-1 flex flex-wrap items-center gap-2 empty:hidden lg:order-none">{actions}</div></div>}
    </>
  );
  const key = `${company.id}:${month}:${customerId ?? ''}`;
  return (
    <div className="budget-page w-full space-y-2 p-3 sm:space-y-1.5 sm:px-3 sm:py-1.5">
      {forCustomer && !customer ? (
        <>
          {bar(null)}
          {problem ? <Problem text={problem} /> : !customers ? <Waiting /> : <p className="rounded-xl border border-slate-200 bg-white px-3 py-8 text-center text-sm text-slate-600">{customers.length ? 'Choose a customer above to see that customer\'s plan.' : 'There are no customers in this company yet.'}</p>}
        </>
      ) : view === 'plan'
        ? <PlanView key={key} customerId={customer?.id ?? null} companyId={company.id} month={month} thisMonth={thisMonth} bar={bar} dirtyRef={dirty} canEdit={canDo('budget-planning', 'edit')} />
        : <CompareView key={key} customerId={customer?.id ?? null} companyId={company.id} month={month} thisMonth={thisMonth} bar={bar} onPlan={() => goView('plan')} />}
    </div>
  );
}

const Problem = ({ text }: { text: string }) => <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{text}</p>;
const Waiting = () => <div className="flex justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div>;
/** Two headings, one for phones: a hidden column that a heading still spans would keep its width. */
const SectionRow = ({ title, phone, children }: { title: string; phone: number; children?: ReactNode }) => (
  <tr className="!bg-brand-50">{[[phone, 'sm:hidden'], [4, 'hidden sm:table-cell']].map(([span, when]) => (
    <td key={when} colSpan={Number(span)} className={`${when} px-2 py-1 sm:px-3 sm:py-0.5 text-xs font-bold uppercase tracking-wide text-brand-800`}><span className="flex items-center gap-3">{title}{children}</span></td>
  ))}</tr>
);

// ---------------------------------------------------------------- Monthly Plan
function PlanView({ companyId, customerId, month, thisMonth, bar, dirtyRef, canEdit }: {
  companyId: string; customerId: string | null; month: string; thisMonth: string; bar: (actions: ReactNode, totals?: ReactNode) => ReactNode; dirtyRef: { current: boolean }; canEdit: boolean;
}) {
  const before = addMonths(month, -1);
  const [last, setLast] = useState<ActualLine[]>([]);
  /** categories chosen from the dropdown, which have no amount yet */
  const [picked, setPicked] = useState<BudgetKey[]>([]);
  const [adding, setAdding] = useState<BudgetSide | null>(null);
  const [plans, setPlans] = useState<PlanLine[]>([]);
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
        const [actuals, lines] = await Promise.all([monthActuals(companyId, before, customerId), listPlans(companyId, [before, month], customerId)]);
        if (off) return;
        const now = withCommas(planByCategory(actuals, lines.filter((p) => p.month === month)));
        setLast(actuals); setPlans(lines); setSaved(now); setDraft(now);
      } catch (e) { if (!off) setError(errorText(e)); }
      if (!off) setLoading(false);
    })();
    return () => { off = true; };
  }, [companyId, customerId, month, before]);

  const at = (d: Draft, k: BudgetKey) => d[k] ?? blank;
  const all = categoriesOf(last);
  /** In the table: what is planned, what had transactions last month, Sales Revenue, and what was just chosen. */
  const rows = all.filter(({ key: k }) => k === 'sales' || saved[k] || at(draft, k).amount || at(draft, k).note || picked.includes(k) || last.find((a) => a.key === k)?.entries);
  const changed = all.filter(({ key: k }) => grouped(at(draft, k).amount) !== at(saved, k).amount || at(draft, k).note.trim() !== at(saved, k).note);
  const wrong = all.filter(({ key: k }) => cleanAmount(at(draft, k).amount) === null);
  const noAmount = all.filter(({ key: k }) => cleanAmount(at(draft, k).amount) === '' && at(draft, k).note.trim());
  const isDirty = changed.length > 0;
  dirtyRef.current = isDirty;
  useEffect(() => {
    if (!isDirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty]);
  useEffect(() => () => { dirtyRef.current = false; }, [dirtyRef]);

  const put = (k: BudgetKey, part: Partial<{ amount: string; note: string }>) => { setNote(''); setDraft((d) => ({ ...d, [k]: { ...at(d, k), ...part } })); };

  /** Last month's planned amounts (not its notes) into the lines that are still empty, so nothing typed is lost. */
  const copyLast = () => {
    const from = withCommas(planByCategory(last, plans.filter((p) => p.month === before)));
    const empty = all.filter(({ key: k }) => from[k] && !at(draft, k).amount.trim());
    setDraft((d) => ({ ...d, ...Object.fromEntries(empty.map(({ key: k }) => [k, { ...at(d, k), amount: from[k]!.amount }])) }));
    setNote(empty.length ? `${empty.length} amount${empty.length === 1 ? '' : 's'} copied from ${monthName(before)}. Check them, then press Save Plan.`
      : Object.keys(from).length ? 'Nothing was copied: every line planned last month already has an amount here.' : `There is no plan saved for ${monthName(before)}.`);
  };

  const save = async () => {
    if (saving || !isDirty || wrong.length || noAmount.length) return;
    if (month < thisMonth && !window.confirm(`${monthName(month)} is over. Change its plan anyway?`)) return;
    setSaving(true); setError(''); setNote('');
    try {
      const mine = plans.filter((p) => p.month === month);
      await savePlan(companyId, month, changed.flatMap(({ key: k }) => {
        const line = last.find((a) => a.key === k);
        return line ? linesToSave(line, mine, cleanAmount(at(draft, k).amount) || null, at(draft, k).note.trim()) : [];
      }), customerId);
      const lines = await listPlans(companyId, [before, month], customerId);
      const now = withCommas(planByCategory(last, lines.filter((p) => p.month === month)));
      setPlans(lines); setSaved(now); setDraft(now);
      setNote(`The plan for ${monthName(month)} is saved.`);
    } catch (e) { setError(errorText(e)); }
    setSaving(false);
  };

  const choose = (side: BudgetSide, k: string) => {
    if (k === 'new') setAdding(side);
    else if (k) { setPicked((p) => [...p, k]); focusAmount(all.find((c) => c.key === k)?.name); }
  };
  /** An own category is saved at once; the amounts typed so far stay as they are. */
  const addOwn = async (name: string, side: BudgetSide) => {
    const id = await addCategory(companyId, name, side);
    setLast(await monthActuals(companyId, before, customerId));
    setPicked((p) => [...p, `c:${id}`]); setAdding(null); setNote(''); focusAmount(name.trim().replace(/\s+/g, ' '));
  };

  const planned = (side: BudgetSide) => sum(all.filter((c) => c.side === side).map((c) => cleanAmount(at(draft, c.key).amount) || 0));
  const income = planned('INCOME'), expense = planned('EXPENSE'), profit = minus(income, expense);
  const lastTotal = (side: BudgetSide) => sum(all.filter((c) => c.side === side).map((c) => last.find((a) => a.key === c.key)?.amount ?? 0));
  const ready = !loading && last.length > 0;

  return (
    <>
      {bar(ready && canEdit && (
        <>
          <button type="button" className={secondary} onClick={copyLast}><Copy size={15} />Copy Last Month's Plan</button>
          <button type="button" className={primary} disabled={!isDirty || wrong.length > 0 || noAmount.length > 0 || saving} onClick={() => void save()}>{saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}Save Plan</button>
        </>
      ), ready && (
          <div className="grid grid-cols-3 gap-2">
            <Total label="Expected Income" value={income} />
            <Total label="Expected Expenses" value={expense} />
            <Total label={toPaise(profit) < 0n ? 'Expected Loss' : 'Expected Profit'} value={profit} tone={toPaise(profit) < 0n ? 'text-red-700' : 'text-emerald-700'} />
          </div>
      ))}
      {error && <Problem text={error} />}
      {note && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{note}</p>}
      {wrong.length > 0 && <Problem text={`Write a correct amount for: ${wrong.map((c) => c.name).join(', ')}.`} />}
      {noAmount.length > 0 && <Problem text={`Write an amount, or clear the note, for: ${noAmount.map((c) => c.name).join(', ')}.`} />}
      {loading ? <Waiting /> : ready && (
        <>
          <div className={card}>
            <table className="no-stripe no-autofilter w-full table-fixed text-slate-800">
              <thead><tr>
                <th className={`${th} text-left`}>Category</th>
                <th className={`${th} hidden w-[18%] text-right sm:table-cell`}>{monthName(before)} actual</th>
                <th className={`${th} w-32 text-right sm:w-[18%]`}>Planned (₹)</th>
                <th className={`${th} hidden w-[36%] text-left sm:table-cell`}>Note</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {SIDES.map((s) => (
                  <Fragment key={s.key}>
                    <SectionRow title={s.title} phone={2}>
                      {canEdit && (
                        <select aria-label={`Add ${s.title} category`} className="h-7 max-w-[15rem] rounded-md border border-brand-300 bg-white px-1.5 text-xs font-semibold normal-case tracking-normal text-brand-700 sm:h-5 sm:py-0" value="" onChange={(e) => choose(s.key, e.target.value)}>
                          <option value="">+ Add category</option>
                          {all.filter((c) => c.side === s.key && !rows.includes(c)).map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
                          <option value="new">+ Add New Category…</option>
                        </select>
                      )}
                    </SectionRow>
                    {rows.filter((c) => c.side === s.key).map((c) => {
                      const a = last.find((x) => x.key === c.key);
                      const x = at(draft, c.key);
                      const off = !canEdit || !(a?.account_id || a?.category_id);
                      const was = a?.entries ? money(a.amount) : '—';
                      const noteBox = <input className={input} maxLength={300} aria-label={`Note for ${c.name}`} placeholder={off ? '' : 'Note (optional)'} disabled={off} value={x.note} onChange={(e) => put(c.key, { note: e.target.value })} />;
                      return (
                        <tr key={c.key} data-category={c.key}>
                          <td className={`${td} font-medium`}>{c.name}
                            {!(a?.account_id || a?.category_id) && <span className="block text-xs font-normal text-amber-700">No ledger account for this. Add one in Ledger Statement.</span>}
                            <span className="block text-xs font-normal text-slate-500 sm:hidden">{monthName(before)}: {was}</span>
                            <span className="mt-1 block sm:hidden">{noteBox}</span>
                          </td>
                          <td className={`${td} ${num} hidden text-slate-500 sm:table-cell`}>{was}</td>
                          <td className={td}><input className={`${input} text-right font-semibold tabular-nums ${wrong.includes(c) ? '!border-red-500' : ''}`} inputMode="decimal" aria-label={`Planned amount for ${c.name}`} placeholder={off ? '' : '0'} disabled={off} value={x.amount} onChange={(e) => put(c.key, { amount: e.target.value })} onBlur={() => { if (x.amount !== grouped(x.amount)) setDraft((d) => ({ ...d, [c.key]: { ...at(d, c.key), amount: grouped(x.amount) } })); }} /></td>
                          <td className={`${td} hidden sm:table-cell`}>{noteBox}</td>
                        </tr>
                      );
                    })}
                    <PlanTotal label={`Total Planned ${s.title}`} last={customerId && s.key === 'EXPENSE' ? null : lastTotal(s.key)} value={s.key === 'INCOME' ? income : expense} />
                  </Fragment>
                ))}
                <PlanTotal label="Expected Profit (Income − Expenses)" last={customerId ? null : minus(lastTotal('INCOME'), lastTotal('EXPENSE'))} value={profit} tone={toPaise(profit) < 0n ? 'text-red-700' : 'text-emerald-700'} />
              </tbody>
            </table>
          </div>
        </>
      )}
      {adding && <NewCategory side={adding} onClose={() => setAdding(null)} onSave={addOwn} />}
    </>
  );
}

/** The amount box of a category that was just put in the table. */
function focusAmount(name?: string) {
  setTimeout(() => [...document.querySelectorAll<HTMLInputElement>('.budget-page input')].find((i) => i.getAttribute('aria-label') === `Planned amount for ${name}`)?.focus(), 50);
}

function NewCategory({ side: first, onClose, onSave }: { side: BudgetSide; onClose: () => void; onSave: (name: string, side: BudgetSide) => Promise<void> }) {
  const [name, setName] = useState('');
  const [side, setSide] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true); setError('');
    try { await onSave(name, side); } catch (x) { setError(errorText(x)); setBusy(false); }
  };
  const field = 'h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm focus:border-brand-500 focus:outline-none';
  return (
    <Modal open onClose={onClose} title="Add New Category" width={400} maxWidth={400}>
      <form className="space-y-3" onSubmit={(e) => void submit(e)}>
        {error && <Problem text={error} />}
        <label className="block text-sm font-medium text-slate-700">Category Name<input autoFocus className={field} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="block text-sm font-medium text-slate-700">Category Type
          <select className={field} value={side} onChange={(e) => setSide(e.target.value as BudgetSide)}><option value="INCOME">Income</option><option value="EXPENSE">Expense</option></select>
        </label>
        <div className="flex justify-end"><button type="submit" className={primary} disabled={busy || !name.trim()}>{busy && <Loader2 size={15} className="animate-spin" />}Save Category</button></div>
      </form>
    </Modal>
  );
}

function PlanTotal({ label, last, value, tone = '' }: { label: string; last: string | null; value: string; tone?: string }) {
  return (
    <tr className="!bg-slate-50 font-bold">
      <td className={`${td}`}>{label}</td><td className={`${td} ${num} hidden text-slate-500 sm:table-cell`}>{last === null ? '—' : money(last)}</td>
      <td className={`${td} ${num} !pr-5 ${tone}`}>{money(value)}</td><td className="hidden sm:table-cell" />
    </tr>
  );
}

function Total({ label, value, tone = 'text-slate-900' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 sm:flex sm:items-center sm:justify-between sm:gap-3 sm:py-1">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className={`break-words text-sm font-bold tabular-nums sm:text-lg sm:leading-6 ${tone}`}>{money(value)}</p>
    </div>
  );
}

// ---------------------------------------------------------------- Planned vs Actual
const TONE: Record<Mood, string> = { good: 'text-emerald-700', bad: 'text-red-700', none: 'text-slate-500' };
const FILL: Record<Mood, string> = { good: 'bg-emerald-500', bad: 'bg-red-500', none: 'bg-slate-300' };
const SOURCE: Record<BudgetSource, string> = { books: 'Books', bank: 'Bank Entry', bills: 'Inward bills', attendance: 'AI Attendance' };
/** "₹500 over", "₹500 left" (expenses); "₹500 more", "₹500 short" (income and profit). */
function result(side: BudgetSide, r: Compared): string {
  if (!r.known) return 'Not recorded per customer';
  if (r.mood === 'none') return 'No transactions yet';
  const v = toPaise(r.diff);
  if (v === 0n) return 'As planned';
  return `${size(r.diff)} ${side === 'EXPENSE' ? (v > 0n ? 'over' : 'left') : (v > 0n ? 'more' : 'short')}`;
}

function CompareView({ companyId, customerId, month, thisMonth, bar, onPlan }: { companyId: string; customerId: string | null; month: string; thisMonth: string; bar: (actions: ReactNode, totals?: ReactNode) => ReactNode; onPlan: () => void }) {
  const [m, setM] = useState<MonthCompared | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let off = false;
    Promise.all([monthActuals(companyId, month, customerId), listPlans(companyId, [month], customerId)])
      .then(([a, p]) => { if (!off) { setM(compareMonth(a, p)); setError(''); } })
      .catch((e) => { if (!off) setError(errorText(e)); });
    return () => { off = true; };
  }, [companyId, customerId, month]);

  return (
    <>
      {bar(null)}
      {error ? <Problem text={error} /> : !m ? <Waiting /> : (
        <>
          <div className="grid gap-2 md:grid-cols-3">
            <Summary title="Income" side="INCOME" r={m.income} bar />
            <Summary title="Expenses" side="EXPENSE" r={m.expense} bar />
            <Summary title="Profit" side="INCOME" r={m.profit}>
              {!m.hasPlan ? <span className="text-amber-800">No plan for {monthName(month)} yet. <button type="button" className="font-semibold underline" onClick={onPlan}>Write the plan</button></span>
                : month > thisMonth ? `${monthName(month)} has not started.` : month === thisMonth && 'This month is not finished.'}
            </Summary>
          </div>
          <div className={card}>
            <table className="no-stripe no-autofilter w-full table-fixed text-slate-800">
              <thead><tr>
                <th className={`${th} text-left`}>Category</th><th className={`${th} w-[7.5rem] text-right sm:w-[20%]`}>Planned</th>
                <th className={`${th} w-[7.5rem] text-right sm:w-[20%]`}>Actual</th><th className={`${th} hidden w-[24%] text-right sm:table-cell`}>Difference</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {SIDES.map((s) => (
                  <Fragment key={s.key}>
                    <SectionRow title={s.title} phone={3} />
                    {m.rows.filter((r) => r.side === s.key).map((r) => (
                      <tr key={r.key} data-category={r.key}>
                        <td className={`${td} font-medium`}>{r.name}
                          {r.sources.length > 0 && <span className="ml-2 hidden text-xs font-normal text-slate-400 lg:inline">{r.sources.map((x) => SOURCE[x]).join(' + ')}</span>}
                          <span className={`block text-xs font-semibold sm:hidden ${TONE[r.mood]}`}>{result(s.key, r)}</span></td>
                        <td className={`${td} ${num} !text-xs sm:!text-sm`}>{r.planned === null ? <span className="text-slate-400">—</span> : money(r.planned)}</td>
                        <td className={`${td} ${num} !text-xs sm:!text-sm`}>{r.known ? money(r.actual) : <span className="text-slate-400">—</span>}</td>
                        <td className={`${td} ${num} !text-xs sm:!text-sm hidden font-semibold sm:table-cell ${TONE[r.mood]}`}>{result(s.key, r)}</td>
                      </tr>
                    ))}
                    <CompareTotal label={`Total ${s.title}`} side={s.key} r={s.key === 'INCOME' ? m.income : m.expense} />
                  </Fragment>
                ))}
                <CompareTotal label="Profit" side="INCOME" r={m.profit} />
              </tbody>
            </table>
          </div>
          <details className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm sm:py-1 text-slate-700">
            <summary className="cursor-pointer font-semibold">Where do the actual figures come from?</summary>
            {customerId ? <p className="mt-2">Sales Revenue is the total of this customer's invoices by invoice date, without GST, less credit notes. BI does not record which customer an expense belongs to, so actual expenses and profit are shown only in the company-wide plan.</p> : (
              <ul className="mt-2 space-y-1">{CATEGORIES.map((c) => <li key={c.key}><b>{c.name}:</b> {c.from}</li>)}
                <li><b>Your own categories:</b> the ledger with the same name, and expense inwards and bank types that contain the name. These amounts are then not counted in the standard category.</li></ul>
            )}
            <p className="mt-2 text-slate-500">Quotations, sales orders, purchase orders, delivery challans and goods purchases are never counted. A bank payment of a bill that is already counted is not counted again.</p>
          </details>
        </>
      )}
    </>
  );
}

function CompareTotal({ label, side, r }: { label: string; side: BudgetSide; r: Compared }) {
  return (
    <tr className="!bg-slate-50 font-bold">
      <td className={`${td}`}>{label}<span className={`block text-xs sm:hidden ${TONE[r.mood]}`}>{result(side, r)}</span></td>
      <td className={`${td} ${num} !text-xs sm:!text-sm`}>{money(r.planned ?? 0)}</td><td className={`${td} ${num} !text-xs sm:!text-sm`}>{r.known ? money(r.actual) : <span className="text-slate-400">—</span>}</td>
      <td className={`${td} ${num} !text-xs sm:!text-sm hidden sm:table-cell ${TONE[r.mood]}`}>{result(side, r)}</td>
    </tr>
  );
}

function Summary({ title, side, r, bar = false, children }: { title: string; side: BudgetSide; r: Compared; bar?: boolean; children?: ReactNode }) {
  const line = (label: string, value: ReactNode, tone = 'text-slate-900') => <div className="flex items-baseline justify-between gap-2 text-sm sm:leading-5"><span className="text-slate-600">{label}</span><b className={`tabular-nums ${tone}`}>{value}</b></div>;
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 sm:py-1">
      {line(`Planned ${title}`, money(r.planned ?? 0))}
      {line(`Actual ${title}`, r.known ? money(r.actual) : '—')}
      {line(`${title === 'Expenses' ? 'Expense' : title} Variance`, result(side, r), TONE[r.mood])}
      {children && <p className="mt-1 text-xs text-slate-500 sm:mt-0.5">{children}</p>}
      {bar && (
        <div className="mt-1.5 flex sm:mt-0.5 items-center gap-2">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label={`${title}: actual against plan`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, r.used ?? 0))}>
            <div className={`h-full rounded-full ${FILL[r.mood]}`} style={{ width: `${Math.max(0, Math.min(100, r.used ?? 0))}%` }} />
          </div>
          <span className="text-xs tabular-nums text-slate-600">{!r.known ? 'No actual figure' : r.used === null ? 'No plan' : `${r.used}% of plan`}</span>
        </div>
      )}
    </div>
  );
}
