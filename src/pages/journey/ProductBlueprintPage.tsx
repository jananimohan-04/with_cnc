// Overview → Product Blueprint: for every product, the plan of how to make it — what to buy (item, quantity, supplier,
// cost), which process / machine and for how many hours, outside work, inspection and delivery, each on a planned day.
// The Product Roadmap shows this plan on the left of the road and what actually happened on the right.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ClipboardList, Search, Package, ShoppingCart, Factory, Truck, ShieldCheck, Wrench, Circle, Plus, Trash2, Copy, ChevronUp, ChevronDown,
  Save, Route as RouteIcon, Clock, IndianRupee, CalendarDays, Sparkles, X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { listProducts, productKey, type RoadmapProduct } from './productData';
import { KIND_LABEL, deletePlan, listPlans, newStep, planHours, savePlan, type PlanKind, type PlanStep, type ProductPlan } from './planData';

export const KIND_STYLE: Record<PlanKind, { icon: ReactNode; grad: string; border: string; text: string; bg: string }> = {
  purchase:   { icon: <ShoppingCart />, grad: 'from-amber-400 to-orange-600',   border: 'border-l-orange-500',  text: 'text-orange-700',  bg: 'bg-orange-50' },
  process:    { icon: <Factory />,      grad: 'from-teal-400 to-cyan-600',      border: 'border-l-teal-500',    text: 'text-teal-700',    bg: 'bg-teal-50' },
  outsource:  { icon: <Wrench />,       grad: 'from-violet-400 to-purple-600',  border: 'border-l-violet-500',  text: 'text-violet-700',  bg: 'bg-violet-50' },
  inspection: { icon: <ShieldCheck />,  grad: 'from-sky-400 to-blue-600',       border: 'border-l-sky-500',     text: 'text-sky-700',     bg: 'bg-sky-50' },
  delivery:   { icon: <Truck />,        grad: 'from-fuchsia-400 to-pink-600',   border: 'border-l-fuchsia-500', text: 'text-fuchsia-700', bg: 'bg-fuchsia-50' },
  other:      { icon: <Circle />,       grad: 'from-slate-400 to-slate-600',    border: 'border-l-slate-500',   text: 'text-slate-700',   bg: 'bg-slate-50' },
};
const KINDS = Object.keys(KIND_LABEL) as PlanKind[];
// bright product tiles, a different colour for each (same colours as the roadmap pickers)
const TILE_COLORS = [
  'from-rose-500 to-pink-600', 'from-orange-500 to-amber-500', 'from-amber-400 to-yellow-500', 'from-lime-500 to-green-600',
  'from-emerald-500 to-teal-600', 'from-cyan-500 to-sky-600', 'from-blue-500 to-indigo-600', 'from-violet-500 to-purple-600',
  'from-fuchsia-500 to-pink-600', 'from-red-500 to-rose-600', 'from-teal-400 to-cyan-600', 'from-indigo-500 to-violet-600',
];
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const numOrNull = (v: string) => (v.trim() === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

const inputCls = 'w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-50';
function F({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-0.5">{label}</span>
      {children}
    </label>
  );
}

export function ProductBlueprintPage() {
  const { company, profile, canDo } = useAuth();
  const canCreate = canDo('product-blueprint', 'create');
  const canEdit = canDo('product-blueprint', 'edit');
  const canDelete = canDo('product-blueprint', 'delete');
  const [products, setProducts] = useState<RoadmapProduct[]>([]);
  const [plans, setPlans] = useState<ProductPlan[]>([]);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'planned' | 'open'>('all');
  const [plan, setPlan] = useState<ProductPlan | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [lists, setLists] = useState<{ processes: string[]; machines: string[]; suppliers: string[]; materials: string[] }>({ processes: [], machines: [], suppliers: [], materials: [] });

  const reload = async () => {
    setLoading(true);
    const [p, l] = await Promise.all([listProducts(), listPlans()]);
    setProducts(p); setPlans(l.plans); setMissing(l.missing); setLoading(false);
  };
  useEffect(() => { void reload(); setPlan(null); setDirty(false); }, [company?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // suggestions for the step fields
  useEffect(() => {
    const names = (r: { data: any[] | null }, ...keys: string[]) => Array.from(new Set((r.data ?? []).map((x) => keys.map((k) => x?.[k]).find(Boolean)).filter(Boolean).map(String))).sort();
    void Promise.all([
      supabase.from('cnc_processes').select('process_name,process_code'),
      supabase.from('cnc_machines').select('name,code'),
      supabase.from('cnc_suppliers').select('name'),
      supabase.from('cnc_raw_materials').select('name'),
      supabase.from('cnc_parts').select('part_name'),
    ]).then(([pr, ma, su, rm, pa]) => setLists({
      processes: names(pr, 'process_name', 'process_code'), machines: names(ma, 'name', 'code'), suppliers: names(su, 'name'),
      materials: Array.from(new Set([...names(rm, 'name'), ...names(pa, 'part_name')])).sort(),
    })).catch(() => undefined);
  }, [company?.id]);

  const planByKey = useMemo(() => new Map(plans.map((p) => [p.product_key, p])), [plans]);
  const list = useMemo(() => {
    const k = productKey(q);
    const all = [...products];
    plans.forEach((p) => { if (!all.some((x) => x.key === p.product_key)) all.push({ name: p.product_name, key: p.product_key, companies: 0, count: 0 }); });
    return all.filter((p) => (!k || p.key.includes(k)) && (filter === 'all' || (filter === 'planned') === planByKey.has(p.key)));
  }, [products, plans, q, filter, planByKey]);

  const open = (p: { name: string; key: string }) => {
    if (dirty && !window.confirm('The blueprint has changes that are not saved. Leave them?')) return;
    const existing = planByKey.get(p.key);
    setPlan(existing ? JSON.parse(JSON.stringify({ ...existing, steps: Array.isArray(existing.steps) ? existing.steps : [] })) : { product_key: p.key, product_name: p.name, target_days: null, notes: '', steps: [] });
    setDirty(false); setMsg(null);
  };

  const writable = plan?.id ? canEdit : canCreate;
  const change = (fn: (p: ProductPlan) => ProductPlan) => { setPlan((p) => (p ? fn(p) : p)); setDirty(true); setMsg(null); };
  const setStep = (id: string, patch: Partial<PlanStep>) => change((p) => ({ ...p, steps: p.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const addStep = (kind: PlanKind) => change((p) => ({ ...p, steps: [...p.steps, newStep(kind, p.steps[p.steps.length - 1])] }));
  const move = (i: number, d: -1 | 1) => change((p) => { const s = [...p.steps]; const j = i + d; if (j < 0 || j >= s.length) return p; [s[i], s[j]] = [s[j], s[i]]; return { ...p, steps: s }; });
  const dup = (i: number) => change((p) => { const s = [...p.steps]; s.splice(i + 1, 0, { ...s[i], id: crypto.randomUUID() }); return { ...p, steps: s }; });
  const remove = (i: number) => change((p) => ({ ...p, steps: p.steps.filter((_, j) => j !== i) }));

  const totals = useMemo(() => {
    const st = plan?.steps ?? [];
    return {
      hours: st.reduce((n, s) => n + planHours(s), 0),
      buy: st.filter((s) => s.kind === 'purchase').reduce((n, s) => n + (Number(s.cost) || 0), 0),
      cost: st.reduce((n, s) => n + (Number(s.cost) || 0), 0),
      days: st.reduce((n, s) => Math.max(n, (Number(s.day) || 0) + (Number(s.days) || 0)), 0),
    };
  }, [plan]);

  const save = async () => {
    if (!plan) return;
    const bad = plan.steps.findIndex((s) => !String(s.title || s.item || '').trim());
    if (bad >= 0) { setMsg({ ok: false, text: `Step ${bad + 1} needs a name.` }); return; }
    setSaving(true);
    try {
      const saved = await savePlan(plan, profile?.full_name);
      const next = { ...plan, id: saved.id, updated_at: saved.updated_at };
      setPlan(next); setDirty(false);
      setPlans((l) => [...l.filter((x) => x.product_key !== next.product_key), next].sort((a, b) => a.product_name.localeCompare(b.product_name)));
      setMissing(false);
      setMsg({ ok: true, text: 'Blueprint saved. The Product Roadmap now shows it on the left of the road.' });
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? String(e) }); }
    finally { setSaving(false); }
  };
  const del = async () => {
    if (!plan?.id || !window.confirm(`Delete the blueprint of ${plan.product_name}?`)) return;
    try { await deletePlan(plan.id); setPlans((l) => l.filter((x) => x.id !== plan.id)); setPlan(null); setDirty(false); }
    catch (e: any) { setMsg({ ok: false, text: e?.message ?? String(e) }); }
  };

  return (
    <div className="px-3 py-2 flex flex-col gap-2 h-[calc(100vh-7.5rem)] min-h-[520px]">
      <datalist id="bp-processes">{lists.processes.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="bp-machines">{lists.machines.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="bp-suppliers">{lists.suppliers.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="bp-materials">{lists.materials.map((x) => <option key={x} value={x} />)}</datalist>

      <div className="flex flex-wrap items-center gap-2 bg-white rounded-xl border border-slate-200 shadow-sm px-3 py-1.5">
        <motion.span initial={{ rotate: -20, scale: 0.6 }} animate={{ rotate: 0, scale: 1 }} className="w-7 h-7 rounded-lg bg-gradient-to-br from-teal-500 to-indigo-500 text-white flex items-center justify-center shadow">
          <ClipboardList size={16} />
        </motion.span>
        <h1 className="text-sm font-extrabold text-slate-800">Product Blueprint</h1>
        <span className="text-[11px] text-slate-500">The plan for making each product — the Product Roadmap compares it with what really happened.</span>
        <span className="ml-auto text-[11px] font-semibold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200">{plans.length} blueprint{plans.length === 1 ? '' : 's'}</span>
      </div>

      {missing && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          The blueprint table is not in the database yet. Run <b>supabase/migrations/20261219000000_product_plans.sql</b> in the Supabase SQL editor, then reload.
        </p>
      )}

      <div className="flex gap-2 flex-1 min-h-0">
        {/* products */}
        <div className="w-64 xl:w-72 shrink-0 bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col min-h-0">
          <div className="p-2 border-b border-slate-100 space-y-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={loading ? 'Loading products…' : 'Search products…'} className="w-full h-8 pl-8 pr-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-teal-500" />
            </div>
            <div className="flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
              {([['all', 'All'], ['planned', 'With plan'], ['open', 'No plan']] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setFilter(k)} className={`flex-1 rounded-md py-1 ${filter === k ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{l}</button>
              ))}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
            {list.map((p, i) => {
              const pl = planByKey.get(p.key);
              const on = plan?.product_key === p.key;
              return (
                <button key={p.key} type="button" onClick={() => open(p)}
                  className={`w-full text-left rounded-lg px-2.5 py-1.5 bg-gradient-to-br ${TILE_COLORS[i % TILE_COLORS.length]} shadow-sm transition hover:brightness-110 hover:shadow-md ${on ? 'ring-[3px] ring-slate-800 ring-offset-1' : ''}`}>
                  <p className="text-xs font-bold text-white truncate drop-shadow-sm" title={p.name}>{p.name}</p>
                  <p className="text-[10px] text-white/85 flex items-center gap-1.5">
                    {pl ? <span className="font-bold text-white px-1 rounded bg-white/25">✓ Plan · {(pl.steps ?? []).length} steps</span> : <span>No plan yet</span>}
                    {p.companies ? <span>· {p.companies} compan{p.companies === 1 ? 'y' : 'ies'}</span> : null}
                  </p>
                </button>
              );
            })}
            {!loading && !list.length && <p className="px-2 py-3 text-xs text-slate-400">No product found.</p>}
          </div>
        </div>

        {/* the blueprint */}
        <div className="flex-1 min-w-0 bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col min-h-0">
          {!plan ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6 gap-3">
              <Sparkles className="w-10 h-10 text-teal-400" />
              <p className="text-sm font-bold text-slate-700">Pick a product on the left to plan how it is made.</p>
              <p className="text-xs text-slate-500 max-w-md">Add the steps in order: what to <b>buy</b>, which <b>process / machine</b> and how many <b>hours</b>, <b>outside work</b>, <b>inspection</b> and <b>delivery</b>, each with the day it should start (day 0 = the sales order) and how many days it takes.</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-100">
                <span className="flex items-center gap-1.5 text-sm font-extrabold text-slate-800 min-w-0"><Package size={15} className="text-teal-600 shrink-0" /><span className="truncate">{plan.product_name}</span></span>
                {dirty && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Not saved</span>}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="px-2 py-0.5 rounded-full border bg-violet-50 text-violet-800 border-violet-200 font-semibold">{plan.steps.length} steps</span>
                  <span className="px-2 py-0.5 rounded-full border bg-teal-50 text-teal-800 border-teal-200 font-semibold flex items-center gap-1"><Clock size={11} /> {+totals.hours.toFixed(2)} h</span>
                  <span className="px-2 py-0.5 rounded-full border bg-blue-50 text-blue-800 border-blue-200 font-semibold flex items-center gap-1"><CalendarDays size={11} /> {totals.days} days</span>
                  <span className="px-2 py-0.5 rounded-full border bg-orange-50 text-orange-800 border-orange-200 font-semibold">Buy {inr(totals.buy)}</span>
                  <span className="px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-800 border-emerald-200 font-semibold flex items-center gap-1"><IndianRupee size={11} /> {inr(totals.cost)} total</span>
                </div>
                <div className="ml-auto flex items-center gap-1.5">
                  <Link to={`/product-roadmap?p=${encodeURIComponent(plan.product_name)}`} className="h-8 px-2.5 flex items-center gap-1 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"><RouteIcon size={13} /> Roadmap</Link>
                  {plan.id && canDelete && <button type="button" onClick={() => void del()} className="h-8 px-2.5 flex items-center gap-1 rounded-lg border border-rose-200 bg-white text-rose-600 text-xs font-semibold hover:bg-rose-50"><Trash2 size={13} /> Delete</button>}
                  <button type="button" onClick={() => void save()} disabled={!writable || saving || (!dirty && !!plan.id)}
                    title={writable ? undefined : 'Your access does not allow changing blueprints'}
                    className="h-8 px-3 flex items-center gap-1 rounded-lg bg-teal-600 text-white text-xs font-bold hover:bg-teal-700 disabled:opacity-50"><Save size={13} /> {saving ? 'Saving…' : 'Save blueprint'}</button>
                </div>
              </div>
              {msg && <p className={`mx-3 mt-2 rounded-lg px-3 py-1.5 text-xs ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>{msg.text}</p>}

              <div className="flex-1 overflow-y-auto px-3 py-2 space-y-3">
                <div className="grid gap-2 sm:grid-cols-[160px_1fr]">
                  <F label="Target lead time (days)"><input className={inputCls} inputMode="numeric" disabled={!writable} value={plan.target_days ?? ''} onChange={(e) => change((p) => ({ ...p, target_days: numOrNull(e.target.value) }))} placeholder={String(totals.days || '')} /></F>
                  <F label="Notes for the team"><input className={inputCls} disabled={!writable} value={plan.notes ?? ''} onChange={(e) => change((p) => ({ ...p, notes: e.target.value }))} placeholder="Drawing revision, special care, packing…" /></F>
                </div>

                {/* the plan at a glance: one bar per step on a day scale */}
                {plan.steps.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Plan at a glance (day 0 = sales order)</p>
                    <div className="space-y-1">
                      {plan.steps.map((s, i) => {
                        const span = Math.max(totals.days, Number(plan.target_days) || 0, 1);
                        const left = ((Number(s.day) || 0) / span) * 100;
                        const width = Math.max(2, ((Math.max(0.3, Number(s.days) || 0)) / span) * 100);
                        const st = KIND_STYLE[s.kind];
                        return (
                          <div key={s.id} className="flex items-center gap-2">
                            <span className="w-40 shrink-0 truncate text-[10px] text-slate-600" title={s.title || s.item}>{i + 1}. {s.title || s.item || KIND_LABEL[s.kind]}</span>
                            <div className="relative flex-1 h-4 rounded bg-white border border-slate-200">
                              <motion.div initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: i * 0.03 }} style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}
                                className={`absolute inset-y-0 origin-left rounded bg-gradient-to-r ${st.grad}`} title={`Day ${s.day} · ${s.days} day(s)`} />
                            </div>
                            <span className="w-16 shrink-0 text-right text-[10px] tabular-nums text-slate-500">d{s.day}–{(Number(s.day) || 0) + (Number(s.days) || 0)}</span>
                          </div>
                        );
                      })}
                      {plan.target_days ? <p className="text-[10px] text-slate-500 text-right">Target: {plan.target_days} days{totals.days > plan.target_days ? <b className="text-rose-600"> · plan is {totals.days - plan.target_days} day(s) over</b> : ''}</p> : null}
                    </div>
                  </div>
                )}

                {/* the steps */}
                <AnimatePresence initial={false}>
                  {plan.steps.map((s, i) => {
                    const st = KIND_STYLE[s.kind];
                    const isBuy = s.kind === 'purchase';
                    const isRun = s.kind === 'process' || s.kind === 'inspection';
                    const isOut = s.kind === 'outsource';
                    return (
                      <motion.div key={s.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }}
                        className={`rounded-xl border border-slate-200 border-l-4 ${st.border} bg-white shadow-sm`}>
                        <div className={`flex items-center gap-2 px-2.5 py-1.5 rounded-tr-xl ${st.bg}`}>
                          <span className={`w-6 h-6 rounded-full bg-gradient-to-br ${st.grad} text-white flex items-center justify-center [&_svg]:w-3.5 [&_svg]:h-3.5`}>{st.icon}</span>
                          <span className="text-xs font-extrabold text-slate-700">Step {i + 1}</span>
                          <select className="h-7 px-1.5 text-xs font-semibold border border-slate-300 rounded-md bg-white" disabled={!writable} value={s.kind} onChange={(e) => setStep(s.id, { kind: e.target.value as PlanKind })}>
                            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                          </select>
                          <span className={`text-[11px] font-semibold ${st.text}`}>Day {s.day} → {(Number(s.day) || 0) + (Number(s.days) || 0)}{planHours(s) ? ` · ${+planHours(s).toFixed(2)} h` : ''}{s.cost ? ` · ${inr(Number(s.cost))}` : ''}</span>
                          {writable && (
                            <div className="ml-auto flex items-center gap-0.5 text-slate-500">
                              <button type="button" title="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="p-1 rounded hover:bg-white disabled:opacity-30"><ChevronUp size={14} /></button>
                              <button type="button" title="Move down" disabled={i === plan.steps.length - 1} onClick={() => move(i, 1)} className="p-1 rounded hover:bg-white disabled:opacity-30"><ChevronDown size={14} /></button>
                              <button type="button" title="Duplicate" onClick={() => dup(i)} className="p-1 rounded hover:bg-white"><Copy size={13} /></button>
                              <button type="button" title="Remove" onClick={() => remove(i)} className="p-1 rounded hover:bg-white hover:text-rose-600"><X size={14} /></button>
                            </div>
                          )}
                        </div>
                        <div className="grid gap-2 p-2.5 grid-cols-2 md:grid-cols-4 xl:grid-cols-6">
                          <F label="Step name" className="col-span-2">
                            <input className={inputCls} disabled={!writable} value={s.title} onChange={(e) => setStep(s.id, { title: e.target.value })}
                              placeholder={isBuy ? 'e.g. Buy EN8 round bar' : isRun ? 'e.g. CNC turning op 10' : isOut ? 'e.g. Hardening' : s.kind === 'delivery' ? 'e.g. Dispatch to customer' : 'What happens'} />
                          </F>
                          {(isBuy || isOut) && (
                            <F label={isBuy ? 'Material / part to buy' : 'Process'} className="col-span-2">
                              <input className={inputCls} disabled={!writable} list={isBuy ? 'bp-materials' : 'bp-processes'} value={s.item ?? ''} onChange={(e) => setStep(s.id, { item: e.target.value })} />
                            </F>
                          )}
                          {isRun && (
                            <F label="Process" className="col-span-2">
                              <input className={inputCls} disabled={!writable} list="bp-processes" value={s.item ?? ''} onChange={(e) => setStep(s.id, { item: e.target.value })} />
                            </F>
                          )}
                          {(isBuy || isOut) && (
                            <F label={isBuy ? 'Supplier' : 'Vendor'} className="col-span-2">
                              <input className={inputCls} disabled={!writable} list="bp-suppliers" value={s.supplier ?? ''} onChange={(e) => setStep(s.id, { supplier: e.target.value })} />
                            </F>
                          )}
                          {isRun && (
                            <F label="Machine" className="col-span-2">
                              <input className={inputCls} disabled={!writable} list="bp-machines" value={s.machine ?? ''} onChange={(e) => setStep(s.id, { machine: e.target.value })} />
                            </F>
                          )}
                          {(isBuy || isOut) && (
                            <>
                              <F label="Quantity"><input className={inputCls} inputMode="decimal" disabled={!writable} value={s.qty ?? ''} onChange={(e) => setStep(s.id, { qty: numOrNull(e.target.value) })} /></F>
                              <F label="Unit"><input className={inputCls} disabled={!writable} value={s.unit ?? ''} onChange={(e) => setStep(s.id, { unit: e.target.value })} placeholder="Nos / kg / m" /></F>
                            </>
                          )}
                          {isRun && (
                            <>
                              <F label="Setup hours"><input className={inputCls} inputMode="decimal" disabled={!writable} value={s.setup_hrs ?? ''} onChange={(e) => setStep(s.id, { setup_hrs: numOrNull(e.target.value) })} /></F>
                              <F label="Run hours (batch)"><input className={inputCls} inputMode="decimal" disabled={!writable} value={s.run_hrs ?? ''} onChange={(e) => setStep(s.id, { run_hrs: numOrNull(e.target.value) })} /></F>
                            </>
                          )}
                          <F label="Starts on day"><input className={inputCls} inputMode="numeric" disabled={!writable} value={s.day} onChange={(e) => setStep(s.id, { day: Math.max(0, Number(e.target.value) || 0) })} /></F>
                          <F label="Takes (days)"><input className={inputCls} inputMode="decimal" disabled={!writable} value={s.days} onChange={(e) => setStep(s.id, { days: Math.max(0, Number(e.target.value) || 0) })} /></F>
                          <F label="Planned cost (₹)"><input className={inputCls} inputMode="decimal" disabled={!writable} value={s.cost ?? ''} onChange={(e) => setStep(s.id, { cost: numOrNull(e.target.value) })} /></F>
                          <F label="Responsible"><input className={inputCls} disabled={!writable} value={s.owner ?? ''} onChange={(e) => setStep(s.id, { owner: e.target.value })} /></F>
                          <F label="Notes" className="col-span-2 md:col-span-4 xl:col-span-6"><input className={inputCls} disabled={!writable} value={s.notes ?? ''} onChange={(e) => setStep(s.id, { notes: e.target.value })} placeholder="Tooling, drawing, tolerance, packing…" /></F>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>

                {writable && (
                  <div className="rounded-xl border-2 border-dashed border-slate-200 p-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Add a step</p>
                    <div className="flex flex-wrap gap-1.5">
                      {KINDS.map((k) => (
                        <button key={k} type="button" onClick={() => addStep(k)}
                          className={`h-8 pl-1.5 pr-2.5 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold hover:shadow-sm ${KIND_STYLE[k].text}`}>
                          <span className={`w-5 h-5 rounded-full bg-gradient-to-br ${KIND_STYLE[k].grad} text-white flex items-center justify-center [&_svg]:w-3 [&_svg]:h-3`}>{KIND_STYLE[k].icon}</span>
                          <Plus size={12} /> {KIND_LABEL[k]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
