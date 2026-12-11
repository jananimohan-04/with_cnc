// Sales Pipeline > Cost to Company: losses caused by a person (something broken, work not done properly, scrap, rework,
// material wasted ...). Each entry is typed in with its amount; the board totals them user wise or department wise, so
// the company sees what the loss is and by whom. Table: cnc_cost_to_company (20261223000000_cost_to_company.sql).

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Download, Pencil, Plus, Trash2, TrendingDown } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatINR, todayISO } from '@/lib/format';
import { exportCsv } from '@/lib/reportExport';

export const COST_TO_COMPANY_MIGRATION = '20261223000000_cost_to_company.sql';

const LOSS_TYPES = ['Breakage / Damage', 'Work not done properly', 'Rejection / Scrap', 'Rework', 'Material wasted', 'Tool broken', 'Machine damage', 'Other'];

interface Entry {
  id: string; entry_date: string; person_name: string; employee_id: string | null; department: string;
  loss_type: string; description: string; reference: string; amount: number; created_by: string | null; created_at: string;
}
interface Person { name: string; department: string; employeeId: string | null }
type GroupBy = 'user' | 'department' | 'type';

const blank = () => ({ entry_date: todayISO(), person_name: '', employee_id: null as string | null, department: '', loss_type: LOSS_TYPES[0], description: '', reference: '', amount: '' });
const missingTable = (msg: string) => /cnc_cost_to_company|PGRST205|42P01|schema cache|does not exist/i.test(msg);
const inp = 'h-7 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus:border-rose-500 focus:outline-none focus:ring-1 focus:ring-rose-400';
const lbl = 'block text-[9px] font-bold uppercase tracking-wide text-slate-500 leading-3';

export function CostToCompanyBoard({ onBack, canEdit, userName }: { onBack: () => void; canEdit: boolean; userName: string }) {
  const [rows, setRows] = useState<Entry[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [notSetUp, setNotSetUp] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState(blank());
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [groupBy, setGroupBy] = useState<GroupBy>('user');
  const [picked, setPicked] = useState<string | null>(null);   // a group clicked in the summary: the list shows only it
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const r = await supabase.from('cnc_cost_to_company' as never).select('*').order('entry_date', { ascending: false }).order('created_at', { ascending: false }).limit(5000);
    if (r.error) {
      if (missingTable(r.error.message)) setNotSetUp(true); else setError(r.error.message);
      setRows([]);
    } else {
      setNotSetUp(false);
      setRows(((r.data ?? []) as Entry[]).map((x) => ({ ...x, amount: Number(x.amount) || 0 })));
    }
    setLoading(false);
  }, []);

  // the people to pick from: AI Attendance employees (with their department) and BI team users
  useEffect(() => {
    let off = false;
    (async () => {
      const [emp, users] = await Promise.all([
        supabase.from('bi_attendance_employees').select('id,first_name,last_name,department,is_active').limit(5000),
        supabase.from('company_users').select('full_name,email,status').limit(2000),
      ]);
      if (off) return;
      const list: Person[] = [];
      const seen = new Set<string>();
      for (const e of ((emp.data ?? []) as { id: string; first_name: string; last_name: string; department: string; is_active: boolean }[])) {
        const name = `${e.first_name || ''} ${e.last_name || ''}`.trim();
        if (!name || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        list.push({ name, department: e.department || '', employeeId: e.id });
      }
      for (const u of ((users.data ?? []) as { full_name: string | null; email: string }[])) {
        const name = (u.full_name || '').trim();
        if (!name || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        list.push({ name, department: '', employeeId: null });
      }
      setPeople(list.sort((a, b) => a.name.localeCompare(b.name)));
    })();
    return () => { off = true; };
  }, []);

  useEffect(() => { void load(); }, [load]);

  const departments = useMemo(() => {
    const s = new Set<string>();
    people.forEach((p) => p.department && s.add(p.department));
    rows.forEach((r) => r.department && s.add(r.department));
    return [...s].sort();
  }, [people, rows]);

  const pickPerson = (name: string) => {
    const p = people.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    setForm((f) => ({ ...f, person_name: name, employee_id: p?.employeeId ?? null, department: p?.department ? p.department : f.department }));
  };

  const save = async () => {
    const amount = Number(form.amount);
    if (!form.person_name.trim()) { alert('Enter the person who caused the loss.'); return; }
    if (!form.description.trim()) { alert('Write what happened.'); return; }
    if (!Number.isFinite(amount) || amount <= 0) { alert('Enter the loss amount in ₹.'); return; }
    setBusy(true);
    const row = {
      entry_date: form.entry_date || todayISO(), person_name: form.person_name.trim(), employee_id: form.employee_id,
      department: form.department.trim(), loss_type: form.loss_type, description: form.description.trim(),
      reference: form.reference.trim(), amount, updated_at: new Date().toISOString(),
    };
    const r = editId
      ? await supabase.from('cnc_cost_to_company' as never).update(row as never).eq('id', editId)
      : await supabase.from('cnc_cost_to_company' as never).insert([{ ...row, created_by: userName || null }] as never);
    setBusy(false);
    if (r.error) { alert(missingTable(r.error.message) ? `Cost to Company is not set up yet: run ${COST_TO_COMPANY_MIGRATION} in Supabase.` : `Could not save: ${r.error.message}`); return; }
    setForm(blank()); setEditId(null);
    void load();
  };

  const edit = (e: Entry) => {
    setEditId(e.id);
    setForm({ entry_date: e.entry_date, person_name: e.person_name, employee_id: e.employee_id, department: e.department, loss_type: e.loss_type, description: e.description, reference: e.reference, amount: String(e.amount) });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const remove = async (e: Entry) => {
    if (!confirm(`Delete this loss entry for ${e.person_name} (${formatINR(e.amount)})?`)) return;
    const r = await supabase.from('cnc_cost_to_company' as never).delete().eq('id', e.id);
    if (r.error) { alert(`Could not delete: ${r.error.message}`); return; }
    void load();
  };

  const keyOf = useCallback((e: Entry) => (groupBy === 'user' ? e.person_name : groupBy === 'department' ? (e.department || 'No department') : e.loss_type), [groupBy]);
  const inPeriod = useMemo(() => rows.filter((r) => (!from || r.entry_date >= from) && (!to || r.entry_date <= to)), [rows, from, to]);
  const total = inPeriod.reduce((s, r) => s + r.amount, 0);
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; count: number; amount: number }>();
    inPeriod.forEach((r) => { const k = keyOf(r); const g = m.get(k) ?? { name: k, count: 0, amount: 0 }; g.count += 1; g.amount += r.amount; m.set(k, g); });
    return [...m.values()].sort((a, b) => b.amount - a.amount);
  }, [inPeriod, keyOf]);
  const listed = picked ? inPeriod.filter((r) => keyOf(r) === picked) : inPeriod;
  const groupLabel = groupBy === 'user' ? 'Person' : groupBy === 'department' ? 'Department' : 'Type of loss';

  const exportList = () => exportCsv('cost-to-company', [
    ['Date', 'Person', 'Department', 'Type', 'What happened', 'Reference', 'Amount', 'Entered by'],
    ...listed.map((r) => [r.entry_date, r.person_name, r.department, r.loss_type, r.description, r.reference, r.amount, r.created_by || '']),
  ]);

  return (
    <div className="space-y-2">
      {/* One bar: back, title, the "show loss" view + dates, and the totals */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-gradient-to-r from-rose-50 to-amber-50 px-2 py-1 shadow-sm">
        <button type="button" onClick={onBack} className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-xs font-bold text-slate-700 hover:bg-slate-50"><ArrowLeft size={13} /> Back</button>
        <TrendingDown size={16} className="text-rose-600" />
        <h2 className="text-xs font-black uppercase tracking-wide text-rose-700" title="Losses caused by a person: what was lost and by whom.">Cost to Company</h2>
        <span className="mx-1 h-5 w-px bg-rose-200" />
        <select title="Show loss" className={`${inp} !w-40 font-bold`} value={groupBy} onChange={(e) => { setGroupBy(e.target.value as GroupBy); setPicked(null); }}>
          <option value="user">User wise</option>
          <option value="department">Department wise</option>
          <option value="type">Type of loss wise</option>
        </select>
        <span className="text-[10px] font-bold uppercase text-slate-500">From</span>
        <input type="date" title="From" className={`${inp} !w-32`} value={from} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-[10px] font-bold uppercase text-slate-500">To</span>
        <input type="date" title="To" className={`${inp} !w-32`} value={to} onChange={(e) => setTo(e.target.value)} />
        {(from || to) && <button type="button" onClick={() => { setFrom(''); setTo(''); }} className="text-[11px] font-bold text-slate-500 underline">All dates</button>}
        <div className="ml-auto flex items-baseline gap-3 text-right">
          <span className="text-[10px] font-bold uppercase text-slate-500">Total loss <b className="ml-1 text-base font-black text-rose-700">{formatINR(total)}</b></span>
          <span className="text-[10px] font-bold uppercase text-slate-500">Entries <b className="ml-1 text-base font-black text-slate-800">{inPeriod.length}</b></span>
        </div>
      </div>

      {notSetUp && <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">Cost to Company is not set up yet. Run <b>{COST_TO_COMPANY_MIGRATION}</b> in Supabase, then reload.</div>}
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">{error}</div>}

      {/* The entry form in one row (narrow screens wrap) */}
      {canEdit && !notSetUp && (
        <section className="rounded-lg border border-rose-200 bg-white px-2 py-1.5 shadow-sm">
          <div className="flex flex-wrap items-end gap-1.5">
            <span className="self-center text-[10px] font-black uppercase tracking-wide text-rose-600">{editId ? 'Edit loss' : 'Record a loss'}</span>
            <label className="w-32"><span className={lbl}>Date</span><input type="date" className={inp} value={form.entry_date} onChange={(e) => setForm({ ...form, entry_date: e.target.value })} /></label>
            <label className="w-44"><span className={lbl}>Person *</span>
              <input list="ctc-people" className={inp} placeholder="Pick or type a name" value={form.person_name} onChange={(e) => pickPerson(e.target.value)} />
            </label>
            <label className="w-32"><span className={lbl}>Department</span>
              <input list="ctc-depts" className={inp} placeholder="Department" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
            </label>
            <label className="w-36"><span className={lbl}>Type of loss</span>
              <select className={inp} value={form.loss_type} onChange={(e) => setForm({ ...form, loss_type: e.target.value })}>{LOSS_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
            </label>
            <label className="w-32"><span className={lbl}>Reference</span><input className={inp} placeholder="WO / Job / SO" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></label>
            <label className="w-28"><span className={lbl}>Amount (₹) *</span><input type="number" min="0" step="0.01" className={inp} placeholder="Amount" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
            <label className="min-w-[14rem] flex-1"><span className={lbl}>What happened *</span><input className={inp} placeholder="e.g. Dropped the fixture and broke it / wrong dimension on 20 pcs" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <button type="button" disabled={busy} onClick={() => void save()} className="inline-flex h-7 items-center justify-center gap-1 rounded-md bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60"><Plus size={13} />{busy ? 'Saving…' : editId ? 'Update' : 'Add'}</button>
            {editId && <button type="button" onClick={() => { setEditId(null); setForm(blank()); }} className="h-7 rounded-md border border-slate-300 bg-white px-2 text-xs font-bold text-slate-600">Cancel</button>}
          </div>
          <datalist id="ctc-people">{people.map((p) => <option key={p.name} value={p.name}>{p.department}</option>)}</datalist>
          <datalist id="ctc-depts">{departments.map((d) => <option key={d} value={d} />)}</datalist>
        </section>
      )}

      {/* Totals per person / department / type. With only one group it would just repeat the single entry below, so it is hidden. */}
      {!loading && groups.length > 1 && (
      <section className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 shadow-sm">
        <h3 className="mb-1 text-[11px] font-black uppercase tracking-wider text-slate-600">
          Loss by {groupLabel.toLowerCase()} – totals <span className="font-semibold normal-case text-slate-400">(click a row to see only its entries below)</span>
        </h3>
          <table className="w-full text-xs">
            <thead><tr className="border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
              <th className="py-1.5 text-left">{groupLabel}</th><th className="py-1.5 text-right">Entries</th><th className="py-1.5 text-right">Loss</th><th className="w-1/3 py-1.5 pl-3 text-left">Share</th>
            </tr></thead>
            <tbody>
              {groups.map((g) => {
                const pct = total > 0 ? (g.amount / total) * 100 : 0;
                const on = picked === g.name;
                return (
                  <tr key={g.name} onClick={() => setPicked(on ? null : g.name)} title="Show only these entries below"
                    className={`cursor-pointer border-b border-slate-100 last:border-0 ${on ? 'bg-rose-50' : 'hover:bg-slate-50'}`}>
                    <td className="py-1.5 font-semibold text-slate-800">{g.name}</td>
                    <td className="py-1.5 text-right">{g.count}</td>
                    <td className="py-1.5 text-right font-bold text-rose-700">{formatINR(g.amount)}</td>
                    <td className="py-1.5 pl-3"><div className="flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded bg-slate-100"><div className="h-full bg-rose-500" style={{ width: `${pct}%` }} /></div><span className="w-10 text-right text-[10px] text-slate-500">{pct.toFixed(0)}%</span></div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
      </section>
      )}

      <section className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 shadow-sm">
        <div className="mb-1 flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-600">
            Entries{picked ? `: ${picked}` : ''} <span className="font-semibold normal-case text-slate-400">({listed.length})</span>
            {picked && <button type="button" onClick={() => setPicked(null)} className="ml-2 text-[11px] font-bold normal-case text-rose-600 underline">Show all</button>}
          </h3>
          <button type="button" onClick={exportList} disabled={!listed.length} className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Download size={12} /> Export</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-xs">
            <thead><tr className="border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
              <th className="py-1.5 text-left">Date</th><th className="py-1.5 text-left">Person</th><th className="py-1.5 text-left">Department</th><th className="py-1.5 text-left">Type</th>
              <th className="py-1.5 text-left">What happened</th><th className="py-1.5 text-left">Reference</th><th className="py-1.5 text-right">Amount</th><th className="py-1.5 text-left pl-2">Entered by</th>{canEdit && <th className="py-1.5" />}
            </tr></thead>
            <tbody>
              {listed.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 align-top last:border-0">
                  <td className="whitespace-nowrap py-1.5">{r.entry_date}</td>
                  <td className="py-1.5 font-semibold text-slate-800">{r.person_name}</td>
                  <td className="py-1.5">{r.department || '—'}</td>
                  <td className="py-1.5">{r.loss_type}</td>
                  <td className="py-1.5 text-slate-700">{r.description}</td>
                  <td className="py-1.5">{r.reference || '—'}</td>
                  <td className="py-1.5 text-right font-bold text-rose-700">{formatINR(r.amount)}</td>
                  <td className="py-1.5 pl-2 text-slate-500">{r.created_by || '—'}</td>
                  {canEdit && (
                    <td className="whitespace-nowrap py-1.5 text-right">
                      <button type="button" title="Edit" onClick={() => edit(r)} className="p-1 text-slate-500 hover:text-brand-600"><Pencil size={13} /></button>
                      <button type="button" title="Delete" onClick={() => void remove(r)} className="p-1 text-slate-500 hover:text-rose-600"><Trash2 size={13} /></button>
                    </td>
                  )}
                </tr>
              ))}
              {listed.length === 0 && <tr><td colSpan={9} className="py-4 text-center text-slate-400">{loading ? 'Loading…' : `No losses recorded${from || to ? ' in these dates' : ''}.`}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
