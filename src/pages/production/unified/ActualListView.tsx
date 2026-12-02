import { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, Download, Calendar, Clock, Play, CheckCircle2, Layers, Cpu, Plus, Edit2, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { exportCsv } from '@/lib/reportExport';
import { useGlobalDateFilter } from '@/contexts/DateRangeContext';
import { intersectRange } from '@/lib/globalDate';
import { todayISO } from '@/lib/format';
import { AddRunsModal, defaultActualSlot, readRemarkList, rememberRemarks } from './AddRunsModal';
import { fmtTime24, parseYmd, ymd } from '@/lib/operationPlans';
import { Modal, FormField, inputClass } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Card';
import { Time24 } from '@/components/ui/Time24';
import { useAuth } from '@/contexts/AuthContext';
import { OperatorSelect } from '@/components/ui/OperatorSelect';
import { buildRunPartChoices, ensureRunWorkOrder, workOrdersForPart } from '@/lib/partOrders';
import { processKey, runExceeds, syncWorkOrderCompleted } from '@/lib/workOrderProgress';
import { getProductBaseName } from '@/pages/sales/SalesPipelinePage';
import { dt, dur, jobSpan } from './ComparisonPage';
import { HeaderSelect } from '../../../components/ui/HeaderFilter';
import { ListTodo } from 'lucide-react';
import { AddTaskModal } from '@/components/production/AddTaskModal';
import { deleteScheduledTask, fetchScheduledTasks, type ScheduledTask } from '@/lib/scheduledTasks';
import { TaskNameCell, filterTasks, taskMinutes } from './taskRows';

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const baseKey = (s: unknown) => norm(getProductBaseName(String(s ?? '')));
const runCell = 'h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm focus:border-brand-500 focus:outline-none';
const runCols = 'grid grid-cols-[minmax(200px,2fr)_84px_minmax(110px,1fr)_minmax(100px,1fr)_128px_112px_128px_112px_minmax(150px,1.3fr)_40px] items-center gap-2';

interface JobCard {
  id: string;
  job_no: string;
  work_order: string;
  operation: string;
  part_name?: string;
  op_no?: number;
  machine: string;
  operator?: string;
  actual_start?: string | null;
  actual_end?: string | null;
  completed_at?: string | null;
  status: string;
  qty_planned?: number | null;
  qty_completed?: number | null;
  qty_rejected?: number | null;
  created_at: string;
}

export function ActualListView() {
  const [jobs, setJobs] = useState<JobCard[]>([]);
  const [wos, setWos] = useState<any[]>([]);
  const [salesOrders, setSalesOrders] = useState<any[]>([]);
  const [inwards, setInwards] = useState<any[]>([]);
  const [machines, setMachines] = useState<string[]>([]);
  const [operators, setOperators] = useState<string[]>([]);
  const [processes, setProcesses] = useState<{ name: string; machine: string }[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [fDateFrom, setFDateFrom] = useState('');
  const [fDateTo, setFDateTo] = useState('');
  const [fMachine, setFMachine] = useState('All');
  const [fOperator, setFOperator] = useState('All');
  const [fStatus, setFStatus] = useState('All');
  const [fProduct, setFProduct] = useState('All');

  // Add Run modal state
  const [showAdd, setShowAdd] = useState(false);
  const [slot, setSlot] = useState(defaultActualSlot());

  const { company } = useAuth();
  // Edit Run modal state (identical row format to AddRunsModal)
  const [picked, setPicked] = useState<JobCard | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState({
    partKey: '',
    qty: '1',
    process: '',
    operator: '',
    date: todayISO(),
    start: '08:00',
    endDate: todayISO(),
    end: '09:00',
    remarks: '',
  });

  const today = todayISO();

  // tasks done (Add Task on the Actual timeline or here) show in this list too
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [showTask, setShowTask] = useState(false);
  const [taskToEdit, setTaskToEdit] = useState<ScheduledTask | null>(null);
  const loadTasks = useCallback(() => { void fetchScheduledTasks().then(setTasks); }, []);
  useEffect(() => { loadTasks(); }, [loadTasks]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [j, w, m, so, inw, proc] = await Promise.all([
        supabase.from('cnc_job_cards').select('*').order('created_at', { ascending: false }).limit(2000),
        supabase.from('cnc_work_orders').select('*'),
        supabase.from('cnc_machines').select('code'),
        supabase.from('cnc_sales_orders').select('*'),
        supabase.from('cnc_inwards').select('*').neq('status', 'Deleted'),
        supabase.from('cnc_processes').select('*'),
      ]);
      setSalesOrders(so.error ? [] : (so.data ?? []));
      setInwards(inw.error ? [] : (inw.data ?? []));

      const jobList = j.error ? [] : ((j.data ?? []) as JobCard[]).filter((x) => String(x.status ?? '') !== 'Cancelled');
      setJobs(jobList);
      setWos(w.data ?? []);

      const machSet = new Set<string>();
      [...(m.data ?? []).map((x: any) => x.code), ...jobList.map((x) => x.machine)].forEach((v) => {
        const t = String(v ?? '').trim();
        if (t) machSet.add(t);
      });
      setMachines([...machSet].sort((a, b) => a.localeCompare(b)));

      const opSet = new Map<string, string>();
      jobList.forEach((x) => {
        const n = String(x.operator ?? '').trim();
        if (n && n !== '—' && n !== '-' && !opSet.has(n.toLowerCase())) opSet.set(n.toLowerCase(), n);
      });
      setOperators([...opSet.values()].sort((a, b) => a.localeCompare(b)));

      // outsource processes are not run here, so they are not offered (not even from older runs)
      const outsourced = new Set(((proc.data ?? []) as any[]).filter((x) => /outsource/i.test(String(x.process_category ?? '')))
        .map((x) => String(x.process_name ?? '').trim().toLowerCase()).filter(Boolean));
      const seen = new Set<string>();
      const procList: { name: string; machine: string }[] = ((proc.data ?? []) as any[])
        .filter((x) => !/outsource/i.test(String(x.process_category ?? '')))
        .map((x) => ({ name: String(x.process_name ?? '').trim(), machine: String(x.machine_type ?? '').trim() }))
        .filter((x) => x.name && !seen.has(x.name) && !!seen.add(x.name));
      jobList.forEach((x) => {
        const p = String(x.operation ?? '').trim();
        if (p && !outsourced.has(p.toLowerCase()) && !seen.has(p) && !!seen.add(p)) procList.push({ name: p, machine: x.machine || '' });
      });
      setProcesses(procList.sort((a, b) => a.name.localeCompare(b.name)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const woMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const w of wos) {
      if (w.wo_no) map.set(String(w.wo_no).trim().toLowerCase(), w);
      map.set(String(w.id), w);
    }
    return map;
  }, [wos]);

  const productNames = useMemo(() => {
    const names = new Set<string>();
    jobs.forEach((j) => {
      const wo = woMap.get(String(j.work_order ?? '').trim().toLowerCase());
      const p = wo?.part_name || wo?.product_name || j.part_name;
      if (p) names.add(String(p).trim());
    });
    wos.forEach((w) => {
      if (w.part_name) names.add(String(w.part_name).trim());
      if (w.product_name) names.add(String(w.product_name).trim());
    });
    return Array.from(names).filter(Boolean).sort();
  }, [jobs, wos, woMap]);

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

  const now = new Date();

  // The top-bar global date range narrows the local From/To (All Time leaves them as they are);
  // the list and every KPI below follow the narrowed range.
  const { from: gFrom, to: gTo } = useGlobalDateFilter();
  const { from: effFrom, to: effTo } = intersectRange(fDateFrom, fDateTo, gFrom, gTo);

  // Filtered actual runs
  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((j) => {
      const wo = woMap.get(String(j.work_order ?? '').trim().toLowerCase());
      const span = jobSpan(j, now);
      const runDate = j.actual_start
        ? String(j.actual_start).slice(0, 10)
        : String(j.created_at).slice(0, 10);

      if (effFrom && runDate < effFrom) return false;
      if (effTo && runDate > effTo) return false;
      if (fMachine !== 'All' && j.machine !== fMachine) return false;
      if (fOperator !== 'All' && String(j.operator ?? '').toLowerCase() !== fOperator.toLowerCase()) return false;

      if (fProduct !== 'All') {
        const partName = String(wo?.part_name || j.part_name || '').toLowerCase();
        const productName = String(wo?.product_name ?? '').toLowerCase();
        const filterLower = fProduct.toLowerCase();
        if (!partName.includes(filterLower) && !productName.includes(filterLower)) return false;
      }

      const isRunning = span?.running || ['Running', 'In Progress'].includes(String(j.status));
      const isCompleted = String(j.status) === 'Completed' || !!j.actual_end;
      const isPaused = String(j.status) === 'Paused';

      if (fStatus === 'Running' && !isRunning) return false;
      if (fStatus === 'Completed' && !isCompleted) return false;
      if (fStatus === 'Paused' && !isPaused) return false;

      if (q) {
        const jNo = String(j.job_no ?? '').toLowerCase();
        const woNo = String(j.work_order ?? '').toLowerCase();
        const part = String(wo?.part_name ?? '').toLowerCase();
        const cust = String(wo?.customer ?? '').toLowerCase();
        const oper = String(j.operation ?? '').toLowerCase();
        const mach = String(j.machine ?? '').toLowerCase();
        const op = String(j.operator ?? '').toLowerCase();
        if (!jNo.includes(q) && !woNo.includes(q) && !part.includes(q) && !cust.includes(q) && !oper.includes(q) && !mach.includes(q) && !op.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [jobs, woMap, search, effFrom, effTo, fMachine, fOperator, fStatus, fProduct, now]);

  const filteredTasks = useMemo(() => (fStatus === 'All' || fStatus === 'Completed'
    ? filterTasks(tasks, 'actual', { search, from: effFrom, to: effTo, machine: fMachine, operator: fOperator, product: fProduct })
    : []), [tasks, search, effFrom, effTo, fMachine, fOperator, fProduct, fStatus]);

  const removeTask = async (t: ScheduledTask) => {
    if (!window.confirm(`Delete the task "${t.task_name}"?`)) return;
    try { await deleteScheduledTask(t.id); loadTasks(); }
    catch (err: any) { alert(`Could not delete the task: ${err?.message ?? err}`); }
  };

  // KPIs
  const totalActualHours = useMemo(() => {
    let totalMins = 0;
    for (const j of filteredJobs) {
      const span = jobSpan(j, now);
      if (span) {
        const diffMs = span.end.getTime() - span.start.getTime();
        totalMins += Math.max(0, diffMs / 60000);
      }
    }
    return Math.round((totalMins / 60) * 10) / 10;
  }, [filteredJobs, now]);

  const runningCount = useMemo(() => {
    return filteredJobs.filter((j) => {
      const span = jobSpan(j, now);
      return span?.running || ['Running', 'In Progress'].includes(String(j.status));
    }).length;
  }, [filteredJobs, now]);

  const completedCount = useMemo(() => {
    return filteredJobs.filter((j) => String(j.status) === 'Completed' || !!j.actual_end).length;
  }, [filteredJobs]);

  const totalPartsProduced = useMemo(() => {
    return filteredJobs.reduce((sum, j) => sum + (Number(j.qty_completed) || 0), 0);
  }, [filteredJobs]);

  // Export CSV
  const handleExport = () => {
    if (!filteredJobs.length) return;
    const rows = [
      ['#', 'Product / Part', 'Customer', 'Operation', 'Machine', 'Operator', 'Start Time', 'End Time', 'Duration', 'Qty Completed', 'Qty Planned', 'Qty Rejected', 'Status'],
      ...filteredJobs.map((j, i) => {
        const wo = woMap.get(String(j.work_order ?? '').trim().toLowerCase());
        const span = jobSpan(j, now);
        const durationStr = span ? dur((span.end.getTime() - span.start.getTime()) / 60000) : '—';
        return [
          i + 1,
          wo?.part_name || '',
          wo?.customer || '',
          j.operation || '',
          j.machine || '',
          j.operator || '',
          span ? dt(span.start) : '',
          span ? (span.running ? 'Running' : dt(span.end)) : '',
          durationStr,
          j.qty_completed ?? '',
          j.qty_planned ?? '',
          j.qty_rejected ?? '',
          span?.running ? 'Running' : j.status,
        ];
      }),
    ];
    exportCsv(`actual-runs_${todayISO()}`, rows);
  };

  const parts = useMemo(() => buildRunPartChoices(salesOrders, inwards, wos), [salesOrders, inwards, wos]);

  const displayParts = useMemo(() => {
    if (!picked) return parts;
    if (!editForm.partKey || parts.some((p) => p.key === editForm.partKey)) return parts;
    const wo = woMap.get(String(picked.work_order ?? '').trim().toLowerCase());
    const name = wo?.part_name || picked.part_name || 'Current Part';
    return [{ key: editForm.partKey, label: name, part: name, productName: name, remaining: 0, ordered: 0 } as any, ...parts];
  }, [parts, picked, editForm.partKey, woMap]);

  const openAddModal = () => { setSlot(defaultActualSlot()); setShowAdd(true); };

  const openEdit = (j: JobCard) => {
    setPicked(j);
    const startDate = j.actual_start ? new Date(j.actual_start) : (j.created_at ? new Date(j.created_at) : new Date());
    const endDate = j.actual_end ? new Date(j.actual_end) : startDate;

    const dateStr = !isNaN(startDate.getTime()) ? ymd(startDate) : todayISO();
    const startHhmm = !isNaN(startDate.getTime())
      ? `${String(startDate.getHours()).padStart(2, '0')}:${String(startDate.getMinutes()).padStart(2, '0')}`
      : '08:00';
    const endHhmm = !isNaN(endDate.getTime())
      ? `${String(endDate.getHours()).padStart(2, '0')}:${String(endDate.getMinutes()).padStart(2, '0')}`
      : '09:00';

    const wo = woMap.get(String(j.work_order ?? '').trim().toLowerCase());
    const target = wo?.part_name || wo?.product_name || j.part_name || '';

    const matchingPart = parts.find((p) => {
      if (wo?.is_part_order) {
        return norm(p.part) === norm(wo.part_name) && baseKey(p.productName) === baseKey(wo.product_name);
      }
      return baseKey(p.part) === baseKey(target) || baseKey(p.productName) === baseKey(target);
    });

    setEditForm({
      partKey: matchingPart?.key || (parts[0]?.key ?? (target ? `fallback:${target}` : '')),
      qty: j.qty_completed != null && Number(j.qty_completed) > 0 ? String(j.qty_completed) : '',
      process: j.operation || (processes[0]?.name ?? 'Machining'),
      operator: j.operator || '',
      date: dateStr,
      start: startHhmm,
      endDate: !isNaN(endDate.getTime()) ? ymd(endDate) : dateStr,
      end: endHhmm,
      remarks: String((j as any).remarks ?? ''),
    });
  };

  const saveEdit = async () => {
    if (!picked) return;
    const part = displayParts.find((p) => p.key === editForm.partKey);
    const qty = Math.max(0, Number(editForm.qty) || 0);
    const s = new Date(`${editForm.date}T${editForm.start}:00`);
    const e = new Date(`${editForm.endDate || editForm.date}T${editForm.end}:00`);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return alert('Please set a valid date and times.');
    if (e.getTime() <= s.getTime()) return alert('The end (date and time) must be after the start.');
    if (e.getTime() > Date.now() + 60000) return alert('A run cannot end in the future. Use the Planned Timeline to plan ahead.');

    if (qty > 0 && part && part.ordered > 0) {
      // the part's other runs of the same process add up; pieces finished another way count for every process
      const wosOfPart = workOrdersForPart(part, wos);
      const woNos = new Set(wosOfPart.map((w) => String(w.wo_no)));
      const hasRuns = (w: any) => jobs.some((j: any) => String(j.work_order) === String(w.wo_no));
      const external = wosOfPart.filter((w) => !hasRuns(w)).reduce((t, w) => t + (Number(w.completed) || 0), 0);
      const proc = processKey(editForm.process);
      const others = jobs.filter((j: any) => String(j.id) !== String(picked.id) && woNos.has(String(j.work_order)) && processKey(j.operation) === proc)
        .reduce((t, j: any) => t + (Number(j.qty_completed) || 0), 0);
      const over = runExceeds({ ordered: part.ordered, external, sameProcess: others, qty });
      if (over) return alert(`${part.part} cannot have ${qty} finished${editForm.process ? ` in ${editForm.process}` : ''}: ${part.ordered} ordered, ${external + others} already recorded elsewhere, so at most ${over.left} here.`);
    }

    setSavingEdit(true);
    try {
      const proc = processes.find((p) => p.name === editForm.process);
      const previousWo = woMap.get(String(picked.work_order ?? '').trim().toLowerCase());
      const oldQtyCompleted = Number(picked.qty_completed) || 0;

      let targetWo = woMap.get(String(picked.work_order ?? '').trim().toLowerCase());
      if (part && (!targetWo || (part.part && targetWo.part_name !== part.part))) {
        targetWo = await ensureRunWorkOrder(part, wos, 'In Progress');
      }

      const payload: any = {
        operation: editForm.process || 'Machining',
        machine: proc?.machine || picked.machine || '',
        operator: editForm.operator.trim() || null,
        qty_completed: qty,
        status: 'Completed',
        actual_start: s.toISOString(),
        actual_end: e.toISOString(),
        completed_at: e.toISOString(),
      };

      if (targetWo) {
        payload.work_order = targetWo.wo_no;
        payload.part_name = targetWo.part_name;
      }

      payload.remarks = editForm.remarks.trim() || null;
      let res = await supabase.from('cnc_job_cards').update(payload).eq('id', picked.id);
      if (res.error && /remarks/i.test(String(res.error.message))) {
        // the remarks column is not added yet (migration 20261208000000_job_card_remarks.sql)
        delete payload.remarks;
        res = await supabase.from('cnc_job_cards').update(payload).eq('id', picked.id);
      }
      if (res.error) throw res.error;
      rememberRemarks([editForm.remarks], company?.id);

      // the finished quantity follows the runs (the busiest process); a run moved to another order leaves the old one too
      if (targetWo?.id) await syncWorkOrderCompleted(targetWo);
      if (previousWo?.id && String(previousWo.id) !== String(targetWo?.id ?? '')) await syncWorkOrderCompleted(previousWo, oldQtyCompleted);

      setPicked(null);
      await load();
    } catch (err: any) {
      alert(`Could not save run: ${err?.message ?? err}`);
    } finally {
      setSavingEdit(false);
    }
  };

  const removeJob = async (j: JobCard) => {
    if (!window.confirm(`Delete actual run ${j.job_no || j.work_order || ''}? This will remove the actual run record.`)) return;
    try {
      const res = await supabase.from('cnc_job_cards').delete().eq('id', j.id);
      if (res.error) throw res.error;

      const completedQty = Number(j.qty_completed) || 0;
      if (completedQty > 0 && j.work_order) {
        const wo = woMap.get(String(j.work_order).trim().toLowerCase());
        // runs left: the finished quantity is worked out from them again; none left: what this run had added is taken off
        if (wo?.id) await syncWorkOrderCompleted(wo, completedQty);
      }

      await load();
    } catch (err: any) {
      alert(`Could not delete actual run: ${err?.message ?? err}`);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact KPI Boxes */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Total Actual Runs</span>
            <span className="text-base font-bold tabular-nums text-slate-900 leading-tight">{filteredJobs.length}</span>
          </div>
          <span className="p-1.5 rounded-md bg-blue-50 text-blue-600 shrink-0"><Layers size={15} /></span>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Actual Hours Run</span>
            <span className="text-base font-bold tabular-nums text-indigo-700 leading-tight">{totalActualHours} h</span>
          </div>
          <span className="p-1.5 rounded-md bg-indigo-50 text-indigo-600 shrink-0"><Clock size={15} /></span>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Running Now</span>
            <span className="text-base font-bold tabular-nums text-emerald-600 leading-tight">{runningCount}</span>
          </div>
          <span className="p-1.5 rounded-md bg-emerald-50 text-emerald-600 shrink-0 animate-pulse"><Play size={15} /></span>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Completed Runs</span>
            <span className="text-base font-bold tabular-nums text-emerald-700 leading-tight">{completedCount}</span>
          </div>
          <span className="p-1.5 rounded-md bg-emerald-50 text-emerald-700 shrink-0"><CheckCircle2 size={15} /></span>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 px-3 py-2 shadow-xs flex items-center justify-between gap-2 hover:border-slate-300 transition-colors">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block truncate">Parts Produced</span>
            <span className="text-base font-bold tabular-nums text-purple-700 leading-tight">{totalPartsProduced.toLocaleString()}</span>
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
            <option value="Running">Running Now</option>
            <option value="Completed">Completed</option>
            <option value="Paused">Paused</option>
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
            disabled={!filteredJobs.length}
            className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-bold tracking-wide text-slate-700 hover:text-brand-700 bg-white hover:bg-brand-50 rounded-lg transition-colors border border-slate-200 hover:border-brand-200 shadow-2xs disabled:opacity-40 whitespace-nowrap"
          >
            <Download size={13} />
            EXPORT
          </button>

          {/* Record Run */}
          <button
            type="button"
            onClick={openAddModal}
            className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg shadow-2xs transition cursor-pointer whitespace-nowrap"
          >
            <Plus size={13} />
            Record Run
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
          <table className="w-full text-xs min-w-[1100px]">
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
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">Start Time</th>
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">End Time</th>
                <th className="py-2.5 px-3 bg-slate-100 text-slate-700">Duration</th>
                <th className="py-2.5 px-3 text-right bg-slate-100 text-slate-700">Parts Output</th>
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
                      <option value="Running">Running</option>
                      <option value="Completed">Completed</option>
                      <option value="Paused">Paused</option>
                    </HeaderSelect>
                  </div>
                </th>
                <th className="py-2.5 px-3 text-center bg-slate-100 text-slate-700">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredJobs.map((j, idx) => {
                const wo = woMap.get(String(j.work_order ?? '').trim().toLowerCase());
                const span = jobSpan(j, now);
                const isRunning = span?.running || ['Running', 'In Progress'].includes(String(j.status));
                const durationMins = span ? Math.max(0, (span.end.getTime() - span.start.getTime()) / 60000) : 0;

                return (
                  <tr key={j.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-2.5 px-3 text-center text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900 truncate max-w-[260px]" title={wo?.part_name || j.part_name}>
                        {wo?.part_name || j.part_name || '—'}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[260px]">
                        {wo?.is_part_order === true && wo?.product_name ? `Part of ${wo.product_name}` : ''}{wo?.customer ? `${wo?.is_part_order === true && wo?.product_name ? ' · ' : ''}${wo.customer}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-800">{j.operation || 'Operation'}</div>
                      {j.op_no != null && <div className="text-[10px] text-slate-400">Seq OP {j.op_no}</div>}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                        {j.machine || '—'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 font-medium whitespace-nowrap">
                      {j.operator || '—'}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-700">
                      {span?.start ? dt(span.start) : j.actual_start ? dt(new Date(j.actual_start)) : '—'}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {isRunning ? (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full animate-pulse">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                          Running Now
                        </span>
                      ) : span?.end ? (
                        <span className="text-slate-700">{dt(span.end)}</span>
                      ) : j.actual_end ? (
                        <span className="text-slate-700">{dt(new Date(j.actual_end))}</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                      {durationMins > 0 ? dur(durationMins) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                      <span className="font-bold text-slate-900">{j.qty_completed ?? 0}</span>
                      <span className="text-slate-400"> / {j.qty_planned ?? wo?.quantity ?? '—'} pcs</span>
                      {Number(j.qty_rejected ?? 0) > 0 && (
                        <div className="text-[10px] font-semibold text-red-600">({j.qty_rejected} rejected)</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          isRunning
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : j.status === 'Completed' || j.actual_end
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : j.status === 'Paused'
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {isRunning ? 'Running' : j.status || 'Done'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(j)}
                          title="Edit actual run"
                          className="p-1.5 rounded text-slate-400 hover:text-brand-600 hover:bg-brand-50 transition cursor-pointer"
                        >
                          <Edit2 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeJob(j)}
                          title="Delete actual run"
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
                const mins = taskMinutes(t);
                return (
                  <tr key={`task-${t.id}`} className="bg-indigo-50/30 hover:bg-indigo-50/70 transition">
                    <td className="py-2.5 px-3 text-center text-slate-400 font-mono text-[11px]">{filteredJobs.length + i + 1}</td>
                    <td className="py-2.5 px-3"><TaskNameCell t={t} /></td>
                    <td className="py-2.5 px-3"><div className="font-medium text-slate-800">Task</div></td>
                    <td className="py-2.5 px-3">
                      {t.machine
                        ? <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">{t.machine}</span>
                        : <span className="text-slate-400">—</span>}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 font-medium whitespace-nowrap">{t.member_name || '—'}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-700">{dt(new Date(`${t.task_date}T${t.start_time}:00`))}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-700">{dt(new Date(`${t.task_date}T${t.end_time}:00`))}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">{mins > 0 ? dur(mins) : '—'}</td>
                    <td className="py-2.5 px-3 text-right text-slate-400">—</td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200">Done</span>
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1">
                        <button type="button" onClick={() => { setTaskToEdit(t); setShowTask(true); }} title="Edit task"
                          className="p-1.5 rounded text-slate-400 hover:text-brand-600 hover:bg-brand-50 transition cursor-pointer"><Edit2 size={13} /></button>
                        <button type="button" onClick={() => void removeTask(t)} title="Delete task"
                          className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"><Trash2 size={13} /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {!loading && filteredJobs.length === 0 && filteredTasks.length === 0 && (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    <Calendar size={32} className="mx-auto mb-2 text-slate-300" />
                    <p className="text-sm font-semibold text-slate-600">No actual run records match these filters</p>
                    <p className="text-xs text-slate-400 mt-0.5">Start job cards in Production or log runs in the Actual Timeline</p>
                  </td>
                </tr>
              )}
              {loading && filteredJobs.length === 0 && (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400 text-xs">Loading actual run records…</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Record Actual Run Modal */}
      <AddRunsModal open={showAdd} onClose={() => setShowAdd(false)} initial={slot} mode="actual" onSaved={() => { void load(); }} />
      <AddTaskModal
        open={showTask}
        onClose={() => { setShowTask(false); setTaskToEdit(null); }}
        onSaved={loadTasks}
        initialDate={today}
        initialMode="actual"
        initialTask={taskToEdit}
        machineOptions={machines}
        memberOptions={operators}
      />

      {/* Edit Actual Run Modal - Identical layout to Add Actual Runs popup */}
      <Modal
        open={!!picked}
        onClose={() => setPicked(null)}
        title="Edit actual run"
        size="3xl" width={1500} maxWidth={1800}
        footer={
          <div className="flex items-center justify-between w-full">
            <button
              type="button"
              onClick={() => { if (picked) void removeJob(picked); setPicked(null); }}
              className="text-xs font-semibold text-red-600 hover:text-red-700 px-2 py-1 cursor-pointer"
            >
              Delete Run
            </button>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPicked(null)}>Cancel</Button>
              <Button variant="primary" onClick={() => void saveEdit()} disabled={savingEdit}>
                {savingEdit ? 'Saving…' : 'Save run'}
              </Button>
            </div>
          </div>
        }
      >
        {picked && (
          <div className="space-y-2">
            <div className={`${runCols} px-1 text-[10px] font-bold uppercase tracking-wider text-slate-500`}>
              <span>Part name</span>
              <span title="Pieces finished in this run">Finished qty</span>
              <span>Process</span>
              <span>Operator</span>
              <span>Start date</span>
              <span>Start time</span>
              <span title="The day it ends (later than the start date for a run over midnight)">End date</span>
              <span>End time</span>
              <span>Remarks</span>
              <span />
            </div>
            <datalist id="edit-run-remarks">{readRemarkList(company?.id).map((t) => <option key={t} value={t} />)}</datalist>

            <div className={runCols}>
              <select
                className={runCell}
                value={editForm.partKey}
                title={displayParts.find((p) => p.key === editForm.partKey)?.label ?? ''}
                onChange={(e) => setEditForm((f) => ({ ...f, partKey: e.target.value }))}
              >
                <option value="">Select part…</option>
                {displayParts.map((p) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>

              <input
                type="number"
                min="0"
                inputMode="decimal"
                className={runCell}
                value={editForm.qty}
                onChange={(e) => setEditForm((f) => ({ ...f, qty: e.target.value }))}
                placeholder="Finished"
                aria-label="Finished quantity"
                title={
                  displayParts.find((p) => p.key === editForm.partKey)
                    ? `Finished quantity (${displayParts.find((p) => p.key === editForm.partKey)?.remaining} remaining)`
                    : 'Finished quantity'
                }
              />

              <select
                className={runCell}
                value={editForm.process}
                onChange={(e) => setEditForm((f) => ({ ...f, process: e.target.value }))}
              >
                <option value="">Process…</option>
                {editForm.process && !processes.some((p) => p.name === editForm.process) && <option value={editForm.process}>{editForm.process}</option>}
                {processes.map((p) => (
                  <option key={p.name} value={p.name}>{p.name}</option>
                ))}
              </select>

              <OperatorSelect
                className={runCell}
                options={operators}
                value={editForm.operator}
                onChange={(v) => setEditForm((f) => ({ ...f, operator: v }))}
              />

              <input
                type="date"
                aria-label="Start date"
                className={runCell}
                value={editForm.date}
                onChange={(e) => { const v = e.target.value; setEditForm((f) => ({ ...f, date: v, ...(!f.endDate || f.endDate < v ? { endDate: v } : {}) })); }}
              />

              <div className="inline-flex h-9 w-full min-w-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-sm">
                <Time24 label="Start" value={editForm.start} onChange={(v) => setEditForm((f) => ({ ...f, start: v }))} />
              </div>

              <input
                type="date"
                aria-label="End date"
                className={runCell}
                value={editForm.endDate || editForm.date}
                min={editForm.date}
                onChange={(e) => setEditForm((f) => ({ ...f, endDate: e.target.value }))}
              />

              <div className="inline-flex h-9 w-full min-w-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-sm">
                <Time24 label="End" value={editForm.end} onChange={(v) => setEditForm((f) => ({ ...f, end: v }))} />
              </div>

              <input
                className={runCell}
                list="edit-run-remarks"
                value={editForm.remarks}
                onChange={(e) => setEditForm((f) => ({ ...f, remarks: e.target.value }))}
                placeholder="Remarks (optional)"
                aria-label="Remarks"
                title={editForm.remarks || 'Pick an earlier remark or type a new one'}
              />

              <div className="flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => { if (picked) void removeJob(picked); setPicked(null); }}
                  title="Delete this actual run"
                  aria-label="Delete run"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 transition cursor-pointer"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}