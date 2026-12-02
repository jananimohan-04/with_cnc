import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Card';
import { Time24 } from '@/components/ui/Time24';
import { useAuth } from '@/contexts/AuthContext';
import { OperatorSelect, addOperatorName } from '@/components/ui/OperatorSelect';
import { supabase } from '@/lib/supabase';
import { insertTolerant } from '@/lib/partRouting';
import { generateJobNo } from '@/lib/jobCards';
import { parseYmd, ymd } from '@/lib/operationPlans';
import { buildRunPartChoices, ensureRunWorkOrder, workOrdersForPart } from '@/lib/partOrders';
import { processKey, runExceeds, syncWorkOrderCompleted } from '@/lib/workOrderProgress';

// One entry window for the four add popups (Actual / Planned, timeline and list). Line by line: Part, Qty, Process,
// Operator, Start date, End date, Start, End, Remarks. A line can end on a later date (a plan over several days is
// saved as one slot per day). Remarks default to the last one saved and offer every earlier one in a dropdown. The "+" on a line adds the next line straight after it: same part / qty / process /
// operator, starting when this one ends and running for the same time (09:00-10:00 gives 10:00-11:00).
//   mode "actual": records runs that really happened (finished qty, job cards, the part's finished total).
//   mode "plan":   plans future slots (planned qty, operation plans).

interface RunRow { key: string; partKey: string; qty: string; process: string; operator: string; date: string; endDate: string; start: string; end: string; remarks: string }
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `r-${Date.now()}-${Math.random()}`);
const toMin = (hhmm: string) => { const [h, m] = (hhmm || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const toHhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const cell = 'h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm focus:border-brand-500 focus:outline-none';
const same = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm || '00:00'}:00`);
const hhmmOf = (d: Date) => toHhmm(d.getHours() * 60 + d.getMinutes());

/** The line that follows `r`: same work, starting when it ends and running for the same length (any number of days). */
function nextRow(r: RunRow): RunRow {
  const s = at(r.date, r.start);
  const e = at(r.endDate || r.date, r.end);
  const len = e.getTime() > s.getTime() ? e.getTime() - s.getTime() : 60 * 60000;
  const ns = e.getTime() > s.getTime() ? e : new Date(s.getTime() + 60 * 60000);
  const ne = new Date(ns.getTime() + len);
  return { ...r, key: newKey(), date: ymd(ns), start: hhmmOf(ns), endDate: ymd(ne), end: hhmmOf(ne) };
}

/** A plan from one date to a later one, as one slot per day (the timelines show one day per slot); quantity shared by time. */
export function daySlots(r: { date: string; endDate?: string; start: string; end: string }, qty: number): { date: string; start: string; end: string; qty: number }[] {
  const out: { date: string; start: string; end: string; mins: number }[] = [];
  const last = r.endDate || r.date;
  for (let d = parseYmd(r.date); ymd(d) <= last; d.setDate(d.getDate() + 1)) {
    const day = ymd(d);
    const start = day === r.date ? r.start : '00:00';
    const end = day === last ? r.end : '23:59';
    const mins = toMin(end) - toMin(start);
    if (mins > 0) out.push({ date: day, start, end, mins });
    if (out.length > 62) break;   // safety: two months at most
  }
  const total = out.reduce((t, x) => t + x.mins, 0) || 1;
  let left = qty;
  return out.map((x, i) => {
    const q = i === out.length - 1 ? left : Math.round((qty * x.mins / total) * 100) / 100;
    left = Math.round((left - q) * 100) / 100;
    return { date: x.date, start: x.start, end: x.end, qty: q };
  });
}

// remarks: the last one saved comes first on every new line; earlier ones are offered in the dropdown
// Kept per company, so one company's remarks are never offered in another.
type Cid = string | null | undefined;
const REMARKS_LAST = (cid: Cid) => `run-remarks-last.${cid || 'all'}`;
const REMARKS_LIST = (cid: Cid) => `run-remarks-list.${cid || 'all'}`;
const readLast = (cid: Cid) => { try { return localStorage.getItem(REMARKS_LAST(cid)) || ''; } catch { return ''; } };
export const readRemarkList = (cid: Cid): string[] => readList(cid);
const readList = (cid: Cid): string[] => { try { const v = JSON.parse(localStorage.getItem(REMARKS_LIST(cid)) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
export function rememberRemarks(used: string[], cid: Cid) {
  const clean = used.map((x) => x.trim()).filter(Boolean);
  if (!clean.length) return;
  try {
    localStorage.setItem(REMARKS_LAST(cid), clean[clean.length - 1]);
    const list = [...[...clean].reverse(), ...readList(cid)];
    localStorage.setItem(REMARKS_LIST(cid), JSON.stringify(list.filter((x, i) => list.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).slice(0, 200)));
  } catch { /* not kept */ }
}

interface RefData {
  salesOrders: any[]; inwards: any[]; wos: any[]; jobs: any[];
  processes: { name: string; machine: string }[]; operators: string[];
}
const EMPTY_REF: RefData = { salesOrders: [], inwards: [], wos: [], jobs: [], processes: [], operators: [] };

export function AddRunsModal({ open, onClose, initial, mode = 'actual', onSaved }: {
  open: boolean;
  onClose: () => void;
  initial: { date: string; start: string; end: string };
  mode?: 'actual' | 'plan';
  /** Called after saving, with the first line's date, so the page can reload and jump to it. */
  onSaved: (firstDate: string) => void;
}) {
  const plan = mode === 'plan';
  const { company } = useAuth();
  const cid = company?.id ?? null;
  const [lastRemark, setLastRemark] = useState(() => readLast(cid));
  const [remarkList, setRemarkList] = useState<string[]>(() => readList(cid));
  const blank = (): RunRow => ({ key: newKey(), partKey: '', qty: '', process: '', operator: '', date: initial.date, endDate: initial.date, start: initial.start, end: initial.end, remarks: readLast(cid) });
  const [rows, setRows] = useState<RunRow[]>([blank()]);
  const [saving, setSaving] = useState(false);
  const [newOp, setNewOp] = useState<string | null>(null); // the one "add operator" box, shared by all lines
  const [ref, setRef] = useState<RefData>(EMPTY_REF);

  // Everything the lines choose from is read fresh each time the window opens.
  useEffect(() => {
    if (!open) return;
    setLastRemark(readLast(cid));
    setRows([blank()]);
    let off = false;
    void (async () => {
      // earlier remarks of this company only
      const scoped = (q: any) => (cid ? q.eq('company_id', cid) : q);
      const [rp, rj] = await Promise.all([
        scoped(supabase.from('cnc_operation_plans').select('notes,created_at').not('notes', 'is', null)).order('created_at', { ascending: false }).limit(300),
        scoped(supabase.from('cnc_job_cards').select('remarks,created_at').not('remarks', 'is', null)).order('created_at', { ascending: false }).limit(300),
      ]);
      if (off) return;
      const fromDb = [...(rp.error ? [] : (rp.data ?? [])).map((x: any) => ({ t: String(x.notes ?? ''), at: String(x.created_at ?? '') })),
                      ...(rj.error ? [] : (rj.data ?? [])).map((x: any) => ({ t: String(x.remarks ?? ''), at: String(x.created_at ?? '') }))]
        .filter((x) => x.t.trim()).sort((a, b) => b.at.localeCompare(a.at)).map((x) => x.t.trim());
      const merged = [...readList(cid), ...fromDb];
      setRemarkList(merged.filter((x, i) => merged.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).slice(0, 200));
      if (!readLast(cid) && fromDb[0]) { setLastRemark(fromDb[0]); setRows((rs) => rs.map((r) => (r.remarks ? r : { ...r, remarks: fromDb[0] }))); }
    })();
    void (async () => {
      const [so, inw, w, p, jc, pl] = await Promise.all([
        supabase.from('cnc_sales_orders').select('id,order_no,customer,part_name,part_no,part_number,quantity,items,status,created_at,order_date'),
        supabase.from('cnc_inwards').select('*').neq('status', 'Deleted'),
        supabase.from('cnc_work_orders').select('*'),
        supabase.from('cnc_processes').select('*'),
        supabase.from('cnc_job_cards').select('work_order,op_no,operator,operation,qty_completed'),
        supabase.from('cnc_operation_plans').select('operator'),
      ]);
      if (off) return;
      const seen = new Set<string>();
      const names = new Map<string, string>();
      [...(jc.data ?? []), ...(pl.error ? [] : (pl.data ?? []))].forEach((x: any) => {
        const t = String(x.operator ?? '').trim();
        if (t && t !== '—' && t !== '-' && !names.has(t.toLowerCase())) names.set(t.toLowerCase(), t);
      });
      setRef({
        salesOrders: so.error ? [] : (so.data ?? []),
        inwards: inw.error ? [] : (inw.data ?? []),
        wos: w.error ? [] : (w.data ?? []),
        jobs: jc.error ? [] : (jc.data ?? []),
        // outsource processes are not run here, so they are not offered
        processes: ((p.data ?? []) as any[]).filter((x) => !/outsource/i.test(String(x.process_category ?? '')))
          .map((x) => ({ name: String(x.process_name ?? '').trim(), machine: String(x.machine_type ?? '').trim() }))
          .filter((x) => x.name && !seen.has(x.name) && !!seen.add(x.name)).sort((a, b) => a.name.localeCompare(b.name)),
        operators: [...names.values()].sort((a, b) => a.localeCompare(b)),
      });
    })();
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial.date, initial.start, initial.end]);

  const parts = useMemo(() => buildRunPartChoices(ref.salesOrders, ref.inwards, ref.wos), [ref.salesOrders, ref.inwards, ref.wos]);
  const upd = (key: string, patch: Partial<RunRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addAfter = (key: string) => setRows((rs) => {
    const i = rs.findIndex((r) => r.key === key);
    return i < 0 ? rs : [...rs.slice(0, i + 1), nextRow(rs[i]), ...rs.slice(i + 1)];
  });
  const remove = (key: string) => setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.key !== key) : rs));

  const save = async () => {
    // Check every line first, so a mistake on line 5 does not leave lines 1-4 half-saved.
    for (const [i, r] of rows.entries()) {
      const n = i + 1;
      if (!parts.find((p) => p.key === r.partKey)) return alert(`Line ${n}: select the part.`);
      if (r.qty !== '' && !Number.isFinite(Number(r.qty))) return alert(`Line ${n}: enter a valid quantity.`);
      if (Number(r.qty) < 0) return alert(`Line ${n}: quantity cannot be negative.`);
      const s = at(r.date, r.start);
      const e = at(r.endDate || r.date, r.end);
      if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return alert(`Line ${n}: set a valid date and times.`);
      if (e.getTime() <= s.getTime()) return alert(`Line ${n}: the end (end date and time) must be after the start.`);
      if (plan && (e.getTime() - s.getTime()) > 62 * 86400000) return alert(`Line ${n}: a plan can run for two months at most.`);
      if (!plan && e.getTime() > Date.now() + 60000) return alert(`Line ${n}: a run cannot end in the future. Use the Planned Timeline to plan ahead.`);
    }
    if (!plan) {
      // The same pieces pass through several processes, so only the SAME process adds up. Pieces already finished another way
      // (the Finished Goods form) count as done for every process. Nothing can be recorded beyond the ordered quantity.
      const pending = new Map<string, number>();
      for (const [i, r] of rows.entries()) {
        const part = parts.find((p) => p.key === r.partKey)!;
        const wosOfPart = workOrdersForPart(part, ref.wos);
        const woNos = new Set(wosOfPart.map((w) => String(w.wo_no)));
        const hasRuns = (w: any) => ref.jobs.some((j) => String(j.work_order) === String(w.wo_no));
        const external = wosOfPart.filter((w) => !hasRuns(w)).reduce((t, w) => t + (Number(w.completed) || 0), 0);
        const proc = processKey(r.process);
        const saved = ref.jobs.filter((j) => woNos.has(String(j.work_order)) && processKey(j.operation) === proc).reduce((t, j) => t + (Number(j.qty_completed) || 0), 0);
        const k = `${part.key}|${proc}`;
        const same = saved + (pending.get(k) ?? 0);
        const rowQty = Math.max(0, Number(r.qty) || 0);
        const over = rowQty > 0 ? runExceeds({ ordered: part.ordered, external, sameProcess: same, qty: rowQty }) : null;
        if (over) {
          return alert(`Line ${i + 1}: ${part.part} cannot have ${rowQty} more finished${r.process ? ` in ${r.process}` : ''}. ${part.ordered} ordered, ${external + same} already recorded, so ${over.left} can still be added.\n\nTo change a run you saved earlier, open it in the Actual list and edit its quantity.`);
        }
        pending.set(k, (pending.get(k) ?? 0) + rowQty);
      }
    }
    setSaving(true);
    try {
      const localWos = [...ref.wos]; // orders started during this save are reused by the lines after them
      const woByPart = new Map<string, any>();
      const opByWo = new Map<string, number>();
      const seqState = new Map<string, { ops: any[]; maxSeq: number; bySeq: Map<string, number> }>();
      for (const r of rows) {
        const part = parts.find((p) => p.key === r.partKey)!;
        let wo = woByPart.get(part.key);
        if (!wo) {
          wo = await ensureRunWorkOrder(part, localWos, plan ? 'Planned' : 'In Progress');
          if (!localWos.includes(wo)) localWos.push(wo);
          woByPart.set(part.key, wo);
          opByWo.set(wo.wo_no, Math.max(0, ...ref.jobs.filter((j) => String(j.work_order) === String(wo.wo_no)).map((j) => Number(j.op_no) || 0)));
        }
        const qty = Math.max(0, Number(r.qty) || 0);
        const s = at(r.date, r.start);
        const e = at(r.endDate || r.date, r.end);
        const remarks = r.remarks.trim();
        const proc = ref.processes.find((p) => p.name === r.process);

        if (plan) {
          // The operation this slot belongs to: the order's own operation for that process, else the next free number.
          let st = seqState.get(wo.id);
          if (!st) {
            const [ops, pls] = await Promise.all([
              supabase.from('cnc_work_order_operations').select('id,operation_sequence,process_name,process_code').eq('work_order_id', wo.id),
              supabase.from('cnc_operation_plans').select('operation_sequence,process_name').eq('work_order_id', wo.id),
            ]);
            const opRows = ops.error ? [] : (ops.data ?? []);
            const bySeq = new Map<string, number>();
            opRows.forEach((o: any) => bySeq.set(String(o.process_name || o.process_code || '').toLowerCase(), Number(o.operation_sequence) || 0));
            (pls.error ? [] : (pls.data ?? [])).forEach((x: any) => { const k = String(x.process_name || '').toLowerCase(); if (k && !bySeq.has(k)) bySeq.set(k, Number(x.operation_sequence) || 0); });
            st = { ops: opRows, maxSeq: Math.max(0, ...bySeq.values()), bySeq };
            seqState.set(wo.id, st);
          }
          const key = r.process.toLowerCase();
          let seq = r.process ? st.bySeq.get(key) : 0;
          if (seq === undefined) { st.maxSeq += 1; seq = st.maxSeq; st.bySeq.set(key, seq); }
          const opId = st.ops.find((o: any) => Number(o.operation_sequence) === seq)?.id ?? null;
          // one slot per day when the plan runs over several dates
          await insertTolerant('cnc_operation_plans', daySlots(r, qty).map((d) => ({
            id: crypto.randomUUID(), work_order_id: wo.id, operation_id: opId,
            operation_sequence: seq || 0, process_name: r.process, machine: proc?.machine || '', operator: r.operator.trim(),
            plan_date: d.date, start_time: d.start, end_time: d.end, quantity: d.qty, notes: remarks || null,
          })));
        } else {
          const opNo = (opByWo.get(wo.wo_no) ?? 0) + 10;
          opByWo.set(wo.wo_no, opNo);
          await insertTolerant('cnc_job_cards', [{
            id: crypto.randomUUID(), job_no: await generateJobNo(), work_order: wo.wo_no, part_name: wo.part_name,
            op_no: opNo, operation: r.process || 'Machining', machine: proc?.machine || '', operator: r.operator.trim() || null,
            qty_planned: part.ordered, qty_completed: qty, qty_rejected: 0, cycle_time: 0, setup_time: 0,
            status: 'Completed', actual_start: s.toISOString(), actual_end: e.toISOString(), completed_at: e.toISOString(), created_at: s.toISOString(),
            remarks: remarks || null,
          }]);
          // the finished quantity follows the runs (the busiest process), so the same pieces through two processes are not counted twice
          const synced = await syncWorkOrderCompleted(wo);
          if (synced) { wo.completed = synced.completed; wo.status = synced.status; }
        }
      }
      rememberRemarks(rows.map((r) => r.remarks), cid);
      onSaved(rows[0].date);
      onClose();
    } catch (err: any) {
      const msg = String(err?.message ?? err);
      alert(plan && /cnc_operation_plans|relation|schema cache/.test(msg) && /does not exist|Could not find the table/.test(msg)
        ? 'Saving plans is not ready yet. Please ask your administrator to finish the planning setup.'
        : /'(actual_start|actual_end|completed_at)' column/.test(msg)
          ? 'Saving actual start / end times is not ready yet. Please ask your administrator to finish the job card setup.'
          : `Could not save the ${plan ? 'plans' : 'runs'}: ${msg}`);
    } finally {
      setSaving(false);
    }
  };

  const qtyHead = plan ? 'Planned qty' : 'Finished qty';
  const cols = 'grid grid-cols-[minmax(200px,2fr)_84px_minmax(110px,1fr)_minmax(100px,1fr)_128px_112px_128px_112px_minmax(150px,1.3fr)_36px] items-center gap-2';
  const noun = plan ? 'plan' : 'run';
  return (
    <Modal open={open} onClose={onClose} title={plan ? 'Add planned operations' : 'Add actual runs'} size="3xl" width={1500} maxWidth={1800}
      headerExtra={
        <button type="button" onClick={() => addAfter(rows[rows.length - 1].key)} title="Add the next line (starts when the last one ends)"
          className="inline-flex items-center gap-1.5 rounded-lg border-2 border-dashed border-brand-300 px-3 py-1 text-xs font-semibold normal-case tracking-normal text-brand-700 hover:bg-brand-50">
          <Plus size={14} /> Add another line
        </button>
      }
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : `Save ${rows.length} ${noun}${rows.length > 1 ? 's' : ''}`}</Button></>}>
      <div className="space-y-2">
        <div className={`${cols} px-1 text-[10px] font-bold uppercase tracking-wider text-slate-500`}>
          <span>Part name</span><span title={plan ? 'Pieces planned for this slot' : 'Pieces finished in this run'}>{qtyHead}</span><span>Process</span><span className="flex items-center gap-1">Operator<button type="button" onClick={() => setNewOp((v) => (v === null ? '' : null))} title="Add a new operator" aria-label="Add a new operator" className="inline-flex h-4 w-4 items-center justify-center rounded border border-slate-300 bg-white text-slate-500 hover:border-indigo-300 hover:text-indigo-600"><Plus size={11} /></button></span><span>Start date</span><span>Start time</span><span title="The day it ends (later than the start date for a job running over days)">End date</span><span>End time</span><span title="Defaults to the last remark saved; earlier ones are in the dropdown">Remarks</span><span />
        </div>
        {newOp !== null && (() => {
          const addOp = () => {
            const n = addOperatorName(newOp);
            if (n) setRows((rs) => rs.map((r) => (r.operator ? r : { ...r, operator: n })));
            setNewOp(null);
          };
          return (
            <div className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/60 px-2 py-1.5">
              <span className="text-xs font-semibold text-indigo-800">New operator</span>
              <input autoFocus className={`${cell} !h-8 max-w-[260px]`} placeholder="Operator name" value={newOp}
                onChange={(e) => setNewOp(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOp(); } if (e.key === 'Escape') setNewOp(null); }} />
              <Button variant="primary" size="sm" className="h-8" onClick={addOp}>Add</Button>
              <Button variant="secondary" size="sm" className="h-8" onClick={() => setNewOp(null)}>Cancel</Button>
              <span className="text-[11px] text-slate-500">It is filled in on the lines with no operator and can be picked on every line.</span>
            </div>
          );
        })()}
        <datalist id="run-remarks-options">{remarkList.map((t) => <option key={t} value={t} />)}</datalist>
        {rows.map((r) => {
          const part = parts.find((p) => p.key === r.partKey);
          return (
            <div key={r.key} className={cols}>
              <select className={cell} value={r.partKey} title={part?.label ?? ''} onChange={(e) => upd(r.key, { partKey: e.target.value })}>
                <option value="">Select part…</option>
                {parts.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
              <input type="number" min="0" inputMode="decimal" className={cell} value={r.qty} onChange={(e) => upd(r.key, { qty: e.target.value })}
                placeholder={plan ? 'Planned' : 'Finished'} aria-label={plan ? 'Planned quantity' : 'Finished quantity'}
                title={part ? `${plan ? 'Planned' : 'Finished'} quantity (${part.remaining} remaining)` : `${plan ? 'Planned' : 'Finished'} quantity`} />
              <select className={cell} value={r.process} onChange={(e) => upd(r.key, { process: e.target.value })}>
                <option value="">Process…</option>
                {ref.processes.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
              </select>
              <OperatorSelect hideAdd className={cell} options={ref.operators} value={r.operator} onChange={(v) => upd(r.key, { operator: v })} />
              <input type="date" aria-label="Start date" className={cell} value={r.date}
                onChange={(e) => { const v = e.target.value; upd(r.key, { date: v, ...(!r.endDate || r.endDate < v ? { endDate: v } : {}) }); }} />
              <div className="inline-flex h-9 w-full min-w-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-sm"><Time24 label="Start" value={r.start} onChange={(v) => upd(r.key, { start: v })} /></div>
              <input type="date" aria-label="End date" className={cell} value={r.endDate || r.date} min={r.date}
                onChange={(e) => upd(r.key, { endDate: e.target.value })} />
              <div className="inline-flex h-9 w-full min-w-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-sm"><Time24 label="End" value={r.end} onChange={(v) => upd(r.key, { end: v })} /></div>
              <input className={cell} list="run-remarks-options" value={r.remarks} onChange={(e) => upd(r.key, { remarks: e.target.value })}
                placeholder={lastRemark ? 'Remarks' : 'Remarks (optional)'} aria-label="Remarks" title={r.remarks || 'Pick an earlier remark or type a new one'} />
              <div className="flex items-center">
                {rows.length > 1 && (
                  <button type="button" onClick={() => remove(r.key)} title="Remove this line" aria-label="Remove line"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={15} /></button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

/** First line of an actual run: the last whole hour (a run cannot end in the future); just after midnight, yesterday evening. */
export function defaultActualSlot(): { date: string; start: string; end: string } {
  const now = new Date();
  const h = now.getHours();
  if (h >= 1) return { date: ymd(now), start: `${String(h - 1).padStart(2, '0')}:00`, end: `${String(h).padStart(2, '0')}:00` };
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  return { date: ymd(y), start: '22:00', end: '23:00' };
}

/** First line of a plan: the day shown (or today), 08:00-09:00. */
export const defaultPlanSlot = (date?: string): { date: string; start: string; end: string } => ({ date: date || ymd(new Date()), start: '08:00', end: '09:00' });
