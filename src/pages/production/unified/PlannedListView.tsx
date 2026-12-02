import { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, Download, Trash2, Edit2, Calendar, Clock, Layers, Users, Cpu, CheckCircle2, AlertCircle, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { exportCsv } from '@/lib/reportExport';
import { useGlobalDateFilter } from '@/contexts/DateRangeContext';
import { intersectRange } from '@/lib/globalDate';
import { todayISO } from '@/lib/format';
import { formatWorkOrderOption } from '@/lib/workOrderFormat';
import { fmtTime24, parseYmd, toMinutes, ymd } from '@/lib/operationPlans';
import { Modal, FormField, inputClass } from '@/components/ui/Modal';
import { AddRunsModal, daySlots, defaultPlanSlot, readRemarkList, rememberRemarks } from './AddRunsModal';
import { Time24 } from '@/components/ui/Time24';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Card';
import { HeaderSelect } from '../../../components/ui/HeaderFilter';
import { ListTodo } from 'lucide-react';
import { AddTaskModal } from '@/components/production/AddTaskModal';
import { deleteScheduledTask, fetchScheduledTasks, type ScheduledTask } from '@/lib/scheduledTasks';
import { TaskNameCell, filterTasks, taskMinutes } from './taskRows';

interface PlanRow {
  id: string;
  work_order_id: string;
  operation_sequence: number;
  process_name: string;
  machine: string;
  operator?: string;
  plan_date: string;
  start_time: string;
  end_time: string;
  quantity?: number | null;
}

const hh = (t: unknown) => String(t ?? '').slice(0, 5);

export function PlannedListView() {
  const { company } = useAuth();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [wos, setWos] = useState<any[]>([]);
  const [operations, setOperations] = useState<any[]>([]);
  const [salesOrders, setSalesOrders] = useState<any[]>([]);
  const [jobCards, setJobCards] = useState<any[]>([]);
  const [inwards, setInwards] = useState<any[]>([]);
  const [machines, setMachines] = useState<string[]>([]);
  const [operators, setOperators] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [fDateFrom, setFDateFrom] = useState('');
  const [fDateTo, setFDateTo] = useState('');
  const [fMachine, setFMachine] = useState('All');
  const [fOperator, setFOperator] = useState('All');
  const [fStatus, setFStatus] = useState('All');
  const [fProduct, setFProduct] = useState('All');

  // Edit / Delete modal state
  const [picked, setPicked] = useState<PlanRow | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState({
    date: '',
    startTime: '',
    endDate: '',
    endTime: '',
    remarks: '',
    machine: '',
    operator: '',
    qty: '',
    applyToAll: false,
  });

  // Add Plan modal state
  const [showAdd, setShowAdd] = useState(false);
  const [slot, setSlot] = useState(defaultPlanSlot());
  const [savingAdd, setSavingAdd] = useState(false);
  const [addForm, setAddForm] = useState({
    woId: '',
    operationSeq: '1',
    processName: 'Machining',
    machine: '',
    operator: '',
    planDate: todayISO(),
    startTime: '08:00',
    endTime: '10:00',
    qty: '',
  });

  // planned tasks (Add Task on the Planned timeline or here) show in this list too
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [showTask, setShowTask] = useState(false);
  const [taskToEdit, setTaskToEdit] = useState<ScheduledTask | null>(null);
  const loadTasks = useCallback(() => { void fetchScheduledTasks().then(setTasks); }, []);
  useEffect(() => { loadTasks(); }, [loadTasks]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, w, m, pr, jc, opRes, soRes, inwRes] = await Promise.all([
        supabase.from('cnc_operation_plans').select('*').order('plan_date', { ascending: false }).order('start_time', { ascending: true }),
        supabase.from('cnc_work_orders').select('*'),
        supabase.from('cnc_machines').select('code'),
        supabase.from('cnc_processes').select('machine_type'),
        supabase.from('cnc_job_cards').select('*'),
        supabase.from('cnc_work_order_operations').select('*'),
        supabase.from('cnc_sales_orders').select('*'),
        supabase.from('cnc_inwards').select('*').neq('status', 'Deleted'),
      ]);

      const planList = p.error ? [] : ((p.data ?? []) as PlanRow[]);
      setPlans(planList);
      setWos(w.data ?? []);
      setOperations(opRes.error ? [] : (opRes.data ?? []));
      setJobCards(jc.error ? [] : (jc.data ?? []));
      setSalesOrders(soRes.error ? [] : (soRes.data ?? []));
      setInwards(inwRes.error ? [] : (inwRes.data ?? []));

      const machineSet = new Set<string>();
      [...(m.data ?? []).map((x: any) => x.code), ...(pr.data ?? []).map((x: any) => x.machine_type)].forEach((v) => {
        const t = String(v ?? '').trim();
        if (t) machineSet.add(t);
      });
      setMachines([...machineSet].sort((a, b) => a.localeCompare(b)));

      const opSet = new Map<string, string>();
      [...(jc.data ?? []).map((x: any) => x.operator), ...planList.map((x) => x.operator)].forEach((v) => {
        const t = String(v ?? '').trim();
        if (t && t !== '—' && t !== '-' && !opSet.has(t.toLowerCase())) opSet.set(t.toLowerCase(), t);
      });
      setOperators([...opSet.values()].sort((a, b) => a.localeCompare(b)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Map work orders by both UUID (id) and wo_no for flexible lookups
  // Also map by lowercase to handle case differences
  const woMap = useMemo(() => {
    const map = new Map<string, any>();
    wos.forEach((w) => {
      const id = String(w.id ?? '').trim();
      map.set(id, w);
      map.set(id.toLowerCase(), w);
      if (w.wo_no) {
        map.set(String(w.wo_no), w);
        map.set(String(w.wo_no).toLowerCase(), w);
      }
    });
    return map;
  }, [wos]);
  
  // Comprehensive multi-source resolver for plans
  const findWo = useCallback((workOrderId: string | null | undefined) => {
    if (!workOrderId) return null;
    const id = String(workOrderId).trim();
    const idLower = id.toLowerCase();

    // 1. Direct match on work orders
    const directWo = woMap.get(id) || woMap.get(idLower);
    if (directWo) return directWo;

    // 2. Match via operations table
    const op = operations.find((o) =>
      String(o.id).toLowerCase() === idLower ||
      String(o.work_order_id).toLowerCase() === idLower
    );
    if (op) {
      const linkedWo = woMap.get(String(op.work_order_id).toLowerCase()) || (op.sales_order_no ? woMap.get(String(op.sales_order_no).toLowerCase()) : null);
      if (linkedWo) return linkedWo;
      if (op.sales_order_no || op.sales_order_id) {
        const so = salesOrders.find((s) =>
          (op.sales_order_no && String(s.order_no).toLowerCase() === String(op.sales_order_no).toLowerCase()) ||
          (op.sales_order_id && String(s.id).toLowerCase() === String(op.sales_order_id).toLowerCase())
        );
        if (so) {
          return {
            id: so.id,
            wo_no: so.order_no,
            part_name: so.part_name || so.product_name,
            product_name: so.product_name,
            customer: so.customer,
            quantity: so.quantity,
          };
        }
      }
    }

    // 3. Match via sales orders
    const so = salesOrders.find((s) =>
      String(s.id).toLowerCase() === idLower ||
      String(s.order_no).toLowerCase() === idLower
    );
    if (so) {
      return {
        id: so.id,
        wo_no: so.order_no,
        part_name: so.part_name || so.product_name,
        product_name: so.product_name,
        customer: so.customer,
        quantity: so.quantity,
      };
    }

    // 4. Match via job cards
    const jc = jobCards.find((j) =>
      String(j.id).toLowerCase() === idLower ||
      String(j.job_no).toLowerCase() === idLower ||
      String(j.work_order).toLowerCase() === idLower
    );
    if (jc) {
      return {
        id: jc.id,
        wo_no: jc.work_order || jc.job_no,
        part_name: jc.part_name || jc.operation,
        customer: jc.customer,
        quantity: jc.qty_planned,
      };
    }

    // 5. Match via inwards
    const inw = inwards.find((i) =>
      String(i.id).toLowerCase() === idLower ||
      String(i.inward_no).toLowerCase() === idLower
    );
    if (inw) {
      return {
        id: inw.id,
        wo_no: inw.inward_no,
        part_name: inw.part_name || inw.material_name,
        customer: inw.customer || inw.supplier,
        quantity: inw.quantity,
      };
    }

    return null;
  }, [woMap, operations, salesOrders, jobCards, inwards]);
  
  // Get unique product/part names from work orders for filtering
  const productNames = useMemo(() => {
    const names = new Set<string>();
    wos.forEach((w) => {
      if (w.part_name) names.add(w.part_name);
      if (w.product_name) names.add(w.product_name);
    });
    return Array.from(names).sort();
  }, [wos]);
  
  const today = todayISO();

  // Quick range helpers
  const setQuickRange = (type: 'today' | 'week' | 'month' | 'all') => {
    const now = new Date();
    if (type === 'today') {
      setFDateFrom(today);
      setFDateTo(today);
    } else if (type === 'week') {
      const day = now.getDay();
      const diffToMon = day === 0 ? -6 : 1 - day;
      const mon = new Date(now);
      mon.setDate(now.getDate() + diffToMon);
      const sun = new Date(mon);
      sun.setDate(mon.getDate() + 6);
      setFDateFrom(ymd(mon));
      setFDateTo(ymd(sun));
    } else if (type === 'month') {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      setFDateFrom(ymd(first));
      setFDateTo(ymd(last));
    } else {
      setFDateFrom('');
      setFDateTo('');
    }
  };

  const getStatus = (planDate: string) => {
    const d = String(planDate).slice(0, 10);
    if (d === today) return 'Today';
    if (d > today) return 'Upcoming';
    return 'Past';
  };

  const calcDurationMins = (start: string, end: string) => {
    const s = toMinutes(hh(start));
    const e = toMinutes(hh(end));
    return e > s ? e - s : 24 * 60 - s + e;
  };

  const formatDuration = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  };

  // The top-bar global date range narrows the local From/To (All Time leaves them as they are);
  // the list and every KPI below follow the narrowed range.
  const { from: gFrom, to: gTo } = useGlobalDateFilter();
  const { from: effFrom, to: effTo } = intersectRange(fDateFrom, fDateTo, gFrom, gTo);

  const filteredPlans = useMemo(() => {
    const q = search.trim().toLowerCase();
    return plans.filter((p) => {
      const wo = findWo(p.work_order_id);
      const pDate = String(p.plan_date).slice(0, 10);
      const status = getStatus(pDate);

      if (effFrom && pDate < effFrom) return false;
      if (effTo && pDate > effTo) return false;
      if (fMachine !== 'All' && p.machine !== fMachine) return false;
      if (fOperator !== 'All' && String(p.operator ?? '').toLowerCase() !== fOperator.toLowerCase()) return false;
      if (fStatus !== 'All' && status !== fStatus) return false;
      
      // Product/Part filter
      if (fProduct !== 'All') {
        const partName = String(wo?.part_name ?? '').toLowerCase();
        const productName = String(wo?.product_name ?? '').toLowerCase();
        const filterLower = fProduct.toLowerCase();
        if (!partName.includes(filterLower) && !productName.includes(filterLower)) return false;
      }

      if (q) {
        const woNo = String(wo?.wo_no ?? '').toLowerCase();
        const part = String(wo?.part_name ?? '').toLowerCase();
        const cust = String(wo?.customer ?? '').toLowerCase();
        const proc = String(p.process_name ?? '').toLowerCase();
        const mach = String(p.machine ?? '').toLowerCase();
        const op = String(p.operator ?? '').toLowerCase();
        if (!woNo.includes(q) && !part.includes(q) && !cust.includes(q) && !proc.includes(q) && !mach.includes(q) && !op.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [plans, woMap, search, effFrom, effTo, fMachine, fOperator, fStatus, fProduct]);

  const filteredTasks = useMemo(() => filterTasks(tasks, 'planned', { search, from: effFrom, to: effTo, machine: fMachine, operator: fOperator, product: fProduct })
    .filter((t) => fStatus === 'All' || getStatus(t.task_date) === fStatus),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [tasks, search, effFrom, effTo, fMachine, fOperator, fProduct, fStatus]);

  const removeTask = async (t: ScheduledTask) => {
    if (!window.confirm(`Delete the task "${t.task_name}"?`)) return;
    try { await deleteScheduledTask(t.id); loadTasks(); }
    catch (err: any) { alert(`Could not delete the task: ${err?.message ?? err}`); }
  };

  // KPIs
  const totalPlannedHours = useMemo(() => {
    const totalMins = filteredPlans.reduce((sum, p) => sum + calcDurationMins(p.start_time, p.end_time), 0);
    return Math.round((totalMins / 60) * 10) / 10;
  }, [filteredPlans]);

  const todayCount = useMemo(() => filteredPlans.filter((p) => String(p.plan_date).slice(0, 10) === today).length, [filteredPlans, today]);
  const upcomingCount = useMemo(() => filteredPlans.filter((p) => String(p.plan_date).slice(0, 10) > today).length, [filteredPlans, today]);
  const activeMachinesCount = useMemo(() => new Set(filteredPlans.map((p) => p.machine).filter(Boolean)).size, [filteredPlans]);

  // Export CSV
  const handleExport = () => {
    if (!filteredPlans.length) return;
    const rows = [
      ['#', 'Product / Part', 'Customer', 'Operation', 'Process', 'Machine', 'Operator', 'Plan Date', 'Start Time', 'End Time', 'Duration (Hours)', 'Planned Qty', 'Status'],
      ...filteredPlans.map((p, i) => {
        const wo = findWo(p.work_order_id);
        const pDate = String(p.plan_date).slice(0, 10);
        const mins = calcDurationMins(p.start_time, p.end_time);
        return [
          i + 1,
          wo?.part_name || '',
          wo?.customer || '',
          p.operation_sequence ? `OP ${p.operation_sequence}` : '',
          p.process_name || '',
          p.machine || '',
          p.operator || '',
          pDate,
          fmtTime24(hh(p.start_time)),
          fmtTime24(hh(p.end_time)),
          (Math.round((mins / 60) * 100) / 100).toFixed(2),
          p.quantity ?? wo?.quantity ?? '',
          getStatus(pDate),
        ];
      }),
    ];
    exportCsv(`planned-operations_${todayISO()}`, rows);
  };

  const openEdit = (p: PlanRow) => {
    setPicked(p);
    setEditForm({
      date: String(p.plan_date).slice(0, 10),
      startTime: hh(p.start_time),
      endDate: String(p.plan_date).slice(0, 10),
      endTime: hh(p.end_time),
      remarks: String((p as any).notes ?? ''),
      machine: p.machine || '',
      operator: p.operator || '',
      qty: p.quantity != null ? String(p.quantity) : '',
      applyToAll: false,
    });
  };

  const saveEdit = async () => {
    if (!picked) return;
    setSavingEdit(true);
    try {
      const qtyNum = editForm.qty.trim() === '' ? null : Number(editForm.qty) || 0;
      if (editForm.applyToAll) {
        let res = await supabase
          .from('cnc_operation_plans')
          .update({
            machine: editForm.machine.trim(),
            operator: editForm.operator.trim(),
            quantity: qtyNum,
          })
          .eq('work_order_id', picked.work_order_id)
          .eq('operation_sequence', picked.operation_sequence);

        if (res.error && /'quantity' column/.test(String(res.error.message))) {
          await supabase
            .from('cnc_operation_plans')
            .update({ machine: editForm.machine.trim(), operator: editForm.operator.trim() })
            .eq('work_order_id', picked.work_order_id)
            .eq('operation_sequence', picked.operation_sequence);
        }
      }

      // A slot running past midnight / over several days is kept as one slot per day (as when adding);
      // this slot becomes the first day and the later days are added as new slots.
      const lastDay = editForm.endDate && editForm.endDate > editForm.date ? editForm.endDate : editForm.date;
      if (lastDay === editForm.date && editForm.endTime <= editForm.startTime) { alert('The end time must be after the start time.'); return; }
      const days = daySlots({ date: editForm.date, endDate: lastDay, start: editForm.startTime, end: editForm.endTime }, qtyNum ?? 0);
      if (!days.length) { alert('The end (date and time) must be after the start.'); return; }
      const first = days[0];
      const remarks = editForm.remarks.trim();
      const payload: any = {
        machine: editForm.machine.trim(),
        operator: editForm.operator.trim(),
        plan_date: first.date,
        start_time: first.start,
        end_time: first.end,
        quantity: qtyNum == null ? null : (days.length > 1 ? first.qty : qtyNum),
        notes: remarks || null,
      };

      let r = await supabase.from('cnc_operation_plans').update(payload).eq('id', picked.id);
      if (r.error && /'quantity' column/.test(String(r.error.message))) {
        delete payload.quantity;
        r = await supabase.from('cnc_operation_plans').update(payload).eq('id', picked.id);
      }
      if (r.error && /'operator' column/.test(String(r.error.message))) {
        delete payload.operator;
        r = await supabase.from('cnc_operation_plans').update(payload).eq('id', picked.id);
      }
      if (r.error && /'notes' column/.test(String(r.error.message))) {
        delete payload.notes;
        r = await supabase.from('cnc_operation_plans').update(payload).eq('id', picked.id);
      }
      if (r.error) throw r.error;

      if (days.length > 1) {
        const base: any = { ...(picked as any) };
        for (const k of ['id', 'created_at', 'updated_at', 'plan_date', 'start_time', 'end_time', 'quantity']) delete base[k];
        const extra = days.slice(1).map((d) => ({
          ...base, ...payload, id: crypto.randomUUID(),
          plan_date: d.date, start_time: d.start, end_time: d.end, quantity: qtyNum == null ? null : d.qty,
        }));
        const ins = await supabase.from('cnc_operation_plans').insert(extra);
        if (ins.error) throw ins.error;
      }
      rememberRemarks([remarks], company?.id);

      setPicked(null);
      await load();
    } catch (e: any) {
      alert(`Could not update plan slot: ${e?.message ?? e}`);
    } finally {
      setSavingEdit(false);
    }
  };

  const removeSlot = async (p: PlanRow) => {
    if (!window.confirm('Delete this planned operation slot?')) return;
    try {
      const res = await supabase.from('cnc_operation_plans').delete().eq('id', p.id);
      if (res.error) throw res.error;
      await load();
    } catch (e: any) {
      alert(`Could not delete: ${e?.message ?? e}`);
    }
  };

  const openAddModal = () => { setSlot(defaultPlanSlot()); setShowAdd(true); };

  const onAddWoChange = (woId: string) => {
    const selWo = wos.find((w) => String(w.id) === String(woId));
    const woOps = operations.filter((o) => String(o.work_order_id) === String(woId)).sort((a, b) => (a.operation_sequence ?? 0) - (b.operation_sequence ?? 0));
    const firstOp = woOps[0];
    setAddForm((f) => ({
      ...f,
      woId,
      operationSeq: firstOp ? String(firstOp.operation_sequence) : '1',
      processName: firstOp ? (firstOp.process_name || firstOp.process_code || 'Machining') : 'Machining',
      machine: firstOp?.machine || f.machine || machines[0] || '',
      operator: firstOp?.operator || f.operator,
      qty: selWo?.quantity != null ? String(selWo.quantity) : f.qty,
    }));
  };

  const onAddOpChange = (seq: string) => {
    const op = operations.find((o) => String(o.work_order_id) === String(addForm.woId) && String(o.operation_sequence) === seq);
    setAddForm((f) => ({
      ...f,
      operationSeq: seq,
      processName: op ? (op.process_name || op.process_code || f.processName) : f.processName,
      machine: op?.machine || f.machine,
      operator: op?.operator || f.operator,
    }));
  };

  const saveAddPlan = async () => {
    if (!addForm.woId) return alert('Please select a Work Order.');
    if (!addForm.machine.trim()) return alert('Please specify a Machine.');
    if (!addForm.planDate) return alert('Please specify a Plan Date.');
    if (!addForm.startTime || !addForm.endTime) return alert('Please specify Start and End times.');

    setSavingAdd(true);
    try {
      const qtyNum = addForm.qty.trim() === '' ? null : Number(addForm.qty) || 0;
      const opSeq = Number(addForm.operationSeq) || 1;
      const newRow = {
        id: crypto.randomUUID(),
        work_order_id: addForm.woId,
        operation_sequence: opSeq,
        process_name: addForm.processName.trim() || 'Machining',
        machine: addForm.machine.trim(),
        operator: addForm.operator.trim(),
        plan_date: addForm.planDate,
        start_time: addForm.startTime,
        end_time: addForm.endTime,
        quantity: qtyNum,
      };

      let res = await supabase.from('cnc_operation_plans').insert([newRow]);
      if (res.error && /'quantity' column/.test(String(res.error.message))) {
        const { quantity: _q, ...rest } = newRow;
        res = await supabase.from('cnc_operation_plans').insert([rest]);
      }
      if (res.error && /'operator' column/.test(String(res.error.message))) {
        const { operator: _o, ...rest } = newRow;
        res = await supabase.from('cnc_operation_plans').insert([rest]);
      }
      if (res.error) throw res.error;

      setShowAdd(false);
      await load();
    } catch (e: any) {
      alert(`Could not save plan: ${e?.message ?? e}`);
    } finally {
      setSavingAdd(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact KPI Boxes */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Total Planned</span>
            <span className="text-base font-bold tabular-nums text-slate-900 leading-tight">{filteredPlans.length}</span>
          </div>
          <span className="p-1.5 rounded-md bg-blue-50 text-blue-600 shrink-0"><Layers size={15} /></span>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Planned Hours</span>
            <span className="text-base font-bold tabular-nums text-indigo-700 leading-tight">{totalPlannedHours} h</span>
          </div>
          <span className="p-1.5 rounded-md bg-indigo-50 text-indigo-600 shrink-0"><Clock size={15} /></span>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Today's Plans</span>
            <span className="text-base font-bold tabular-nums text-amber-600 leading-tight">{todayCount}</span>
          </div>
          <span className="p-1.5 rounded-md bg-amber-50 text-amber-600 shrink-0"><Calendar size={15} /></span>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Upcoming</span>
            <span className="text-base font-bold tabular-nums text-emerald-600 leading-tight">{upcomingCount}</span>
          </div>
          <span className="p-1.5 rounded-md bg-emerald-50 text-emerald-600 shrink-0"><CheckCircle2 size={15} /></span>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Active Machines</span>
            <span className="text-base font-bold tabular-nums text-purple-700 leading-tight">{activeMachinesCount}</span>
          </div>
          <span className="p-1.5 rounded-md bg-purple-50 text-purple-600 shrink-0"><Cpu size={15} /></span>
        </div>
      </div>

      {/* Filter and Action Bar - Consistent with DataTable style */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 p-2 border-b border-slate-100 bg-slate-50/50">
          {/* Search Input */}
          <div className="relative !w-44 max-w-[180px]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-full pl-7 pr-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-1 focus:ring-brand-500 placeholder:text-slate-400"
            />
          </div>

          {/* Date Range */}
          <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg px-2 h-8">
            <Calendar size={13} className="text-slate-400 shrink-0" />
            <input
              type="date"
              value={fDateFrom}
              onChange={(e) => setFDateFrom(e.target.value)}
              className="h-7 text-xs bg-transparent border-0 p-0 focus:outline-none !w-28 text-slate-700"
              title="From date"
            />
            <span className="text-slate-400 text-[11px]">to</span>
            <input
              type="date"
              value={fDateTo}
              onChange={(e) => setFDateTo(e.target.value)}
              className="h-7 text-xs bg-transparent border-0 p-0 focus:outline-none !w-28 text-slate-700"
              title="To date"
            />
          </div>

          {/* Product/Part Filter */}
          <select
            value={fProduct}
            onChange={(e) => setFProduct(e.target.value)}
            className="h-8 !w-36 max-w-[144px] text-xs font-medium bg-white border border-slate-200 rounded-lg px-2 text-slate-700 truncate focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer"
          >
            <option value="All">All Products</option>
            {productNames.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>

          {/* Machine Filter */}
          <select
            value={fMachine}
            onChange={(e) => setFMachine(e.target.value)}
            className="h-8 !w-36 max-w-[144px] text-xs font-medium bg-white border border-slate-200 rounded-lg px-2 text-slate-700 truncate focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer"
          >
            <option value="All">All Machines</option>
            {machines.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>

          {/* Operator Filter */}
          <select
            value={fOperator}
            onChange={(e) => setFOperator(e.target.value)}
            className="h-8 !w-36 max-w-[144px] text-xs font-medium bg-white border border-slate-200 rounded-lg px-2 text-slate-700 truncate focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer"
          >
            <option value="All">All Operators</option>
            {operators.map((op) => (
              <option key={op} value={op}>{op}</option>
            ))}
          </select>

          {/* Status Filter */}
          <select
            value={fStatus}
            onChange={(e) => setFStatus(e.target.value)}
            className="h-8 !w-32 max-w-[130px] text-xs font-medium bg-white border border-slate-200 rounded-lg px-2 text-slate-700 truncate focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer"
          >
            <option value="All">All Status</option>
            <option value="Today">Today</option>
            <option value="Upcoming">Upcoming</option>
            <option value="Past">Past</option>
          </select>

          {/* Quick Date Buttons */}
          <div className="flex items-center border border-slate-200 rounded-lg overflow-hidden bg-white h-8">
            {(['all', 'today', 'week', 'month'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setQuickRange(r)}
                className={`px-2.5 h-full text-xs font-semibold transition border-r border-slate-200 last:border-r-0 ${
                  (r === 'all' && !fDateFrom && !fDateTo) ||
                  (r === 'today' && fDateFrom === today && fDateTo === today)
                    ? 'bg-brand-600 text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {r === 'all' ? 'All' : r === 'today' ? 'Today' : r === 'week' ? 'Week' : 'Month'}
              </button>
            ))}
          </div>

          <span className="flex-1 min-w-0" />

          {/* Export CSV */}
          <button
            type="button"
            onClick={handleExport}
            disabled={!filteredPlans.length}
            className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-bold tracking-wide text-slate-700 hover:text-brand-700 bg-white hover:bg-brand-50 rounded-lg transition-colors border border-slate-200 hover:border-brand-200 shadow-2xs disabled:opacity-40 whitespace-nowrap"
          >
            <Download size={13} />
            EXPORT
          </button>

          {/* Add Plan */}
          <button
            type="button"
            onClick={openAddModal}
            className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg shadow-2xs transition cursor-pointer whitespace-nowrap"
          >
            <Plus size={13} />
            Add Plan
          </button>

          {/* Add Task */}
          <button
            type="button"
            onClick={() => { setTaskToEdit(null); setShowTask(true); }}
            className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg shadow-2xs transition cursor-pointer whitespace-nowrap"
          >
            <ListTodo size={13} />
            Add Task
          </button>
        </div>
      </div>

      {/* List Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto max-h-[640px]">
          <table className="w-full text-xs min-w-[1050px]">
            <thead className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[11px] sticky top-0 z-10 shadow-xs border-b border-slate-200">
              <tr className="text-left">
                <th className="py-2.5 px-3 w-12 text-center bg-slate-100 text-slate-700">#</th>
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <span className="whitespace-nowrap">Product / Part</span>
                    <HeaderSelect
                      aria-label="Filter by Product"
                      title="Filter by Product"
                      value={fProduct}
                      onChange={(e) => setFProduct(e.target.value)}
                      className="text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 rounded px-1.5 py-0.5 normal-case focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer max-w-[120px] truncate shadow-xs"
                    >
                      <option value="All">All</option>
                      {productNames.map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </HeaderSelect>
                  </div>
                </th>
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">Operation / Process</th>
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">Plan Date</th>
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">Time Window</th>
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">Duration</th>
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <span className="whitespace-nowrap">Machine</span>
                    <HeaderSelect
                      aria-label="Filter by Machine"
                      title="Filter by Machine"
                      value={fMachine}
                      onChange={(e) => setFMachine(e.target.value)}
                      className="text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 rounded px-1.5 py-0.5 normal-case focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer max-w-[90px] truncate shadow-xs"
                    >
                      <option value="All">All</option>
                      {machines.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </HeaderSelect>
                  </div>
                </th>
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <span className="whitespace-nowrap">Operator</span>
                    <HeaderSelect
                      aria-label="Filter by Operator"
                      title="Filter by Operator"
                      value={fOperator}
                      onChange={(e) => setFOperator(e.target.value)}
                      className="text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 rounded px-1.5 py-0.5 normal-case focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer max-w-[90px] truncate shadow-xs"
                    >
                      <option value="All">All</option>
                      {operators.map((op) => (
                        <option key={op} value={op}>{op}</option>
                      ))}
                    </HeaderSelect>
                  </div>
                </th>
                <th className="py-2.5 px-3 text-right bg-slate-100 text-slate-700">Qty</th>
                <th className="py-2.5 px-3 text-center bg-slate-100 text-slate-700">
                  <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                    <span className="whitespace-nowrap">Status</span>
                    <HeaderSelect
                      aria-label="Filter by Status"
                      title="Filter by Status"
                      value={fStatus}
                      onChange={(e) => setFStatus(e.target.value)}
                      className="text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 rounded px-1.5 py-0.5 normal-case focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer max-w-[80px] truncate shadow-xs"
                    >
                      <option value="All">All</option>
                      <option value="Today">Today</option>
                      <option value="Upcoming">Upcoming</option>
                      <option value="Past">Past</option>
                    </HeaderSelect>
                  </div>
                </th>
                <th className="py-2.5 px-3 text-center bg-slate-100 text-slate-700">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPlans.map((p, idx) => {
                const wo = findWo(p.work_order_id);
                const pDate = String(p.plan_date).slice(0, 10);
                const status = getStatus(pDate);
                const durationMins = calcDurationMins(p.start_time, p.end_time);

                return (
                  <tr key={p.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-2.5 px-3 text-center text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900 truncate max-w-[260px]" title={wo?.part_name || wo?.product_name || p.process_name || 'Production Order'}>
                        {wo?.part_name || wo?.product_name || (p.process_name ? p.process_name : (wo?.wo_no ? 'WO: ' + wo.wo_no : 'Production Order'))}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[260px]">
                        {wo?.customer
                          ? (wo?.is_part_order === true && wo?.product_name ? `${wo.customer} · Part of ${wo.product_name}` : wo.customer)
                          : (wo?.wo_no ? `WO: ${wo.wo_no}` : (p.machine ? `Machine: ${p.machine}` : 'Scheduled Plan'))}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-800">
                        {p.operation_sequence != null ? `OP ${p.operation_sequence}: ` : ''}{p.process_name || 'Process'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="font-medium text-slate-800">
                        {pDate ? parseYmd(pDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px] text-slate-700">
                      {fmtTime24(hh(p.start_time))} – {fmtTime24(hh(p.end_time))}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-700 whitespace-nowrap">
                      {formatDuration(durationMins)}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                        {p.machine || '—'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 font-medium whitespace-nowrap">
                      {p.operator || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-800">
                      {p.quantity != null ? `${p.quantity} pcs` : wo?.quantity ? `${wo.quantity} pcs` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          status === 'Today'
                            ? 'bg-amber-50 text-amber-700 border-amber-200 animate-pulse'
                            : status === 'Upcoming'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          title="Edit slot"
                          className="p-1.5 rounded text-slate-400 hover:text-brand-600 hover:bg-brand-50 transition cursor-pointer"
                        >
                          <Edit2 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeSlot(p)}
                          title="Delete slot"
                          className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredTasks.map((t, i) => {
                const status = getStatus(t.task_date);
                return (
                  <tr key={`task-${t.id}`} className="bg-indigo-50/30 hover:bg-indigo-50/70 transition">
                    <td className="py-2.5 px-3 text-center text-slate-400 font-mono text-[11px]">{filteredPlans.length + i + 1}</td>
                    <td className="py-2.5 px-3"><TaskNameCell t={t} /></td>
                    <td className="py-2.5 px-3"><div className="font-medium text-slate-800">Task</div></td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="font-medium text-slate-800">{parseYmd(t.task_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px] text-slate-700">{fmtTime24(t.start_time)} – {fmtTime24(t.end_time)}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-700 whitespace-nowrap">{formatDuration(taskMinutes(t))}</td>
                    <td className="py-2.5 px-3">
                      {t.machine
                        ? <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-purple-50 text-purple-700 border border-purple-200">{t.machine}</span>
                        : <span className="text-slate-400">—</span>}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 font-medium whitespace-nowrap">{t.member_name || '—'}</td>
                    <td className="py-2.5 px-3 text-right text-slate-400">—</td>
                    <td className="py-2.5 px-3 text-center">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        status === 'Today' ? 'bg-amber-50 text-amber-700 border-amber-200' : status === 'Upcoming' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>{status}</span>
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button type="button" onClick={() => { setTaskToEdit(t); setShowTask(true); }} title="Edit task"
                          className="p-1.5 rounded text-slate-400 hover:text-brand-600 hover:bg-brand-50 transition cursor-pointer"><Edit2 size={13} /></button>
                        <button type="button" onClick={() => void removeTask(t)} title="Delete task"
                          className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"><Trash2 size={13} /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {!loading && filteredPlans.length === 0 && filteredTasks.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    <Calendar size={32} className="mx-auto mb-2 text-slate-300" />
                    <p className="text-sm font-semibold text-slate-600">No planned operations match these filters</p>
                    <p className="text-xs text-slate-400 mt-0.5">Use the Planned Timeline tab to schedule operations</p>
                  </td>
                </tr>
              )}
              {loading && filteredPlans.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400 text-xs">Loading planned operations…</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Slot Modal */}
      <Modal
        open={!!picked}
        onClose={() => setPicked(null)}
        title="Edit Planned Slot"
        size="lg"
        footer={
          <div className="flex items-center justify-between w-full">
            <button
              type="button"
              onClick={() => { if (picked) void removeSlot(picked); setPicked(null); }}
              className="text-xs font-semibold text-red-600 hover:text-red-700 px-2 py-1"
            >
              Delete Slot
            </button>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPicked(null)}>Cancel</Button>
              <Button onClick={() => void saveEdit()} disabled={savingEdit}>
                {savingEdit ? 'Saving…' : 'Save Changes'}
              </Button>
            </div>
          </div>
        }
      >
        {picked && (
          <div className="space-y-3.5 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="font-bold text-slate-900">{findWo(picked.work_order_id)?.part_name || findWo(picked.work_order_id)?.wo_no || 'Unknown'}</div>
              <div className="text-slate-600 font-medium">{picked.process_name}</div>
            </div>

            <div className="grid grid-cols-4 gap-3">
              <FormField label="Start Date" required>
                <input
                  type="date"
                  className={inputClass}
                  value={editForm.date}
                  onChange={(e) => { const v = e.target.value; setEditForm((f) => ({ ...f, date: v, ...(!f.endDate || f.endDate < v ? { endDate: v } : {}) })); }}
                />
              </FormField>
              <FormField label="Start Time" required>
                <div className="inline-flex h-[38px] w-full items-center justify-center rounded-lg border border-slate-300 bg-white text-sm">
                  <Time24 label="Start" value={editForm.startTime} onChange={(v) => setEditForm((f) => ({ ...f, startTime: v }))} />
                </div>
              </FormField>
              <FormField label="End Date" required>
                <input
                  type="date"
                  className={inputClass}
                  value={editForm.endDate || editForm.date}
                  min={editForm.date}
                  onChange={(e) => setEditForm((f) => ({ ...f, endDate: e.target.value }))}
                />
              </FormField>
              <FormField label="End Time" required>
                <div className="inline-flex h-[38px] w-full items-center justify-center rounded-lg border border-slate-300 bg-white text-sm">
                  <Time24 label="End" value={editForm.endTime} onChange={(v) => setEditForm((f) => ({ ...f, endTime: v }))} />
                </div>
              </FormField>
            </div>
            {editForm.endDate > editForm.date && (
              <p className="-mt-1.5 text-[11px] text-slate-500">Runs over several days: saved as one slot per day, with the quantity shared by time.</p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Planned Qty">
                <input
                  type="number"
                  min="0"
                  className={inputClass}
                  value={editForm.qty}
                  placeholder="Leave blank for all"
                  onChange={(e) => setEditForm((f) => ({ ...f, qty: e.target.value }))}
                />
              </FormField>
              <FormField label="Remarks">
                <input
                  className={inputClass}
                  list="edit-plan-remarks"
                  value={editForm.remarks}
                  placeholder="Remarks (optional)"
                  onChange={(e) => setEditForm((f) => ({ ...f, remarks: e.target.value }))}
                />
                <datalist id="edit-plan-remarks">{readRemarkList(company?.id).map((t) => <option key={t} value={t} />)}</datalist>
              </FormField>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Machine" required>
                <input
                  className={inputClass}
                  list="edit-machines-list"
                  value={editForm.machine}
                  onChange={(e) => setEditForm((f) => ({ ...f, machine: e.target.value }))}
                />
                <datalist id="edit-machines-list">
                  {machines.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </FormField>

              <FormField label="Operator">
                <input
                  className={inputClass}
                  list="edit-operators-list"
                  value={editForm.operator}
                  onChange={(e) => setEditForm((f) => ({ ...f, operator: e.target.value }))}
                />
                <datalist id="edit-operators-list">
                  {operators.map((o) => (
                    <option key={o} value={o} />
                  ))}
                </datalist>
              </FormField>
            </div>

            <label className="flex items-center gap-2 pt-1 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={editForm.applyToAll}
                onChange={(e) => setEditForm((f) => ({ ...f, applyToAll: e.target.checked }))}
                className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <span>Apply machine & operator to all slots of this operation</span>
            </label>
          </div>
        )}
      </Modal>

      {/* Add Plan Modal */}
      <AddRunsModal open={showAdd} onClose={() => setShowAdd(false)} initial={slot} mode="plan" onSaved={() => { void load(); }} />
      <AddTaskModal
        open={showTask}
        onClose={() => { setShowTask(false); setTaskToEdit(null); }}
        onSaved={loadTasks}
        initialDate={today}
        initialMode="planned"
        initialTask={taskToEdit}
        machineOptions={machines}
        memberOptions={operators}
      />
    </div>
  );
}
