import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button } from '@/components/ui/Card';
import { ListTodo, Plus } from 'lucide-react';
import { AddTaskModal } from '@/components/production/AddTaskModal';
import { fetchScheduledTasks, type ScheduledTask } from '@/lib/scheduledTasks';
import { Modal, FormField, inputClass } from '@/components/ui/Modal';
import { Time24 } from '@/components/ui/Time24';
import { supabase } from '@/lib/supabase';
import { insertTolerant } from '@/lib/partRouting';
import { generateJobNo } from '@/lib/jobCards';
import { fmtTime24, ymd } from '@/lib/operationPlans';
import { CalendarNav, TimelineGrid, colorForMachine, minToHhmm, useCalendarNav, type GridBlock } from './TimelineGrid';
import { dt, dur, jobSpan, splitByDay, useTimelineData } from './ComparisonPage';
import { AddRunsModal, defaultActualSlot } from './AddRunsModal';

// Actual timeline: when each job card really ran (actual start to actual end), on the same calendar as the plan,
// with the machine and the man (operator) on every block and filters for both.

const man = (j: any) => { const v = String(j.operator ?? '').trim(); return v && v !== '—' && v !== '-' ? v : ''; };

export function ActualTimeline() {
  const data = useTimelineData();
  const nav = useCalendarNav();
  const [machine, setMachine] = useState('All');
  const [operator, setOperator] = useState('All');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<any | null>(null);
  const [signal, setSignal] = useState(0);
  const q = search.trim().toLowerCase();

  // Add actual runs line by line (Add runs button, or drag a time range on the calendar to start from that slot).
  const [showAdd, setShowAdd] = useState(false);
  const [slot, setSlot] = useState(defaultActualSlot());
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [showAddTask, setShowAddTask] = useState(false);
  const [taskToEdit, setTaskToEdit] = useState<ScheduledTask | null>(null);
  const openRun = useCallback((r: { date: string; start: string; end: string }) => {
    setSlot(r);
    setShowAdd(true);
  }, []);
  useEffect(() => {
    void fetchScheduledTasks().then(setTasks);
  }, [signal]);

  // The first line starts on the last whole hour (a run cannot end in the future); just after midnight it uses yesterday evening.
  const openAddButton = () => { setSlot(defaultActualSlot()); setShowAdd(true); };

  const blocks: GridBlock[] = useMemo(() => {
    const out: GridBlock[] = [];
    const now = new Date();
    for (const j of data.jobs) {
      if (machine !== 'All' && j.machine !== machine) continue;
      if (operator !== 'All' && man(j) !== operator) continue;
      const wo = data.woByNo.get(String(j.work_order));
      if (q && !`${j.work_order} ${j.part_name ?? ''} ${wo?.customer ?? ''} ${j.operation ?? ''} ${j.machine ?? ''} ${man(j)}`.toLowerCase().includes(q)) continue;
      const span = jobSpan(j, now); if (!span) continue;
      splitByDay(span.start, span.end).forEach((s, i) => out.push({
        id: `${j.id}-${i}`, date: s.date, startMin: s.startMin, endMin: s.endMin,
        className: colorForMachine(j.machine ?? '', data.machines), ring: span.running,
        title: `${j.part_name || j.work_order} · ${wo?.customer ?? ''} · ${j.operation ?? ''} · ${j.machine ?? ''}${man(j) ? ` · ${man(j)}` : ''}${Number(j.qty_completed) ? ` · ${j.qty_completed} pcs` : ''}`,
        lines: [
          `${j.part_name || j.work_order}${Number(j.qty_completed) ? ` · ${j.qty_completed} pcs` : ''}`,
          `${man(j) || 'No operator'}`,
          `${fmtTime24(minToHhmm(s.startMin))}–${span.running && s.date === ymd(now) ? 'now' : fmtTime24(minToHhmm(Math.min(s.endMin, 24 * 60 - 1)))}${span.running ? ' · Running' : ''}`,
        ],
        tag: j.machine || '—',
        onClick: () => setPicked(j),
      }));
    }
    // Include member / machine tasks
    for (const t of tasks) {
      if (t.mode !== 'actual') continue;   // planned tasks are on the Planned timeline
      if (operator !== 'All' && t.member_name && t.member_name !== operator) continue;
      if (machine !== 'All' && t.machine && t.machine !== machine) continue;
      const [sh, sm] = String(t.start_time || '09:00').split(':').map(Number);
      const [eh, em] = String(t.end_time || '10:00').split(':').map(Number);
      const sMin = Math.max(0, Math.min(24 * 60 - 1, (sh || 0) * 60 + (sm || 0)));
      const eMin = Math.max(sMin + 15, Math.min(24 * 60, (eh || 0) * 60 + (em || 0)));
      out.push({
        id: `task-${t.id}`,
        date: t.task_date,
        startMin: sMin,
        endMin: eMin,
        className: 'bg-indigo-600 border-indigo-800 text-white shadow-sm hover:bg-indigo-700',
        title: `[Task] ${t.task_name} · ${t.member_name || ''} · ${fmtTime24(t.start_time)}–${fmtTime24(t.end_time)}`,
        lines: [
          `📋 ${t.task_name}`,
          `${t.member_name || 'Member'}${t.machine ? ` · ${t.machine}` : ''}`,
          `${fmtTime24(t.start_time)}–${fmtTime24(t.end_time)}${t.status === 'Completed' ? ' · Done' : ''}`
        ],
        onClick: () => { setTaskToEdit(t); setShowAddTask(true); }
      });
    }
    return out;
  }, [data.jobs, data.woByNo, machine, operator, q, tasks]);

  const hoursInView = blocks.filter(b => nav.days.includes(b.date)).reduce((n, b) => n + (b.endMin - b.startMin) / 60, 0);
  const anyActual = data.jobs.some(j => j.actual_start);
  const runningNow = data.jobs.filter(j => jobSpan(j, new Date())?.running).length;

  return (
    <div className="space-y-4" data-testid="actual-timeline">
      <div className="head-bar flex flex-wrap items-center gap-2 rounded-xl px-2.5 py-2">
        <CalendarNav nav={nav} onToday={() => { nav.setAnchor(ymd(new Date())); setSignal(s => s + 1); }} loading={data.loading} />
        <select aria-label="Machine filter" value={machine} onChange={e => setMachine(e.target.value)} className="h-8 !w-36 max-w-[144px] rounded-lg border border-slate-200 bg-white px-2 text-xs truncate shadow-2xs">
          <option value="All">All machines</option>
          {data.machines.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <select aria-label="Operator filter" value={operator} onChange={e => setOperator(e.target.value)} className="h-8 !w-36 max-w-[144px] rounded-lg border border-slate-200 bg-white px-2 text-xs truncate shadow-2xs">
          <option value="All">All operators</option>
          {data.operators.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <input aria-label="Search" placeholder="Search work order, product…" value={search} onChange={e => setSearch(e.target.value)} className="h-8 !w-40 max-w-[160px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs shadow-2xs" />
        <Badge variant="neutral" className="text-xs py-0.5 px-2">{Math.round(hoursInView * 10) / 10} h run</Badge>
        {runningNow > 0 && <Badge variant="success" dot className="text-xs py-0.5 px-2">{runningNow} running</Badge>}
        <span className="flex-1 min-w-0" />
        <Button variant="primary" size="sm" onClick={openAddButton} className="h-8 px-2.5 text-xs bg-brand-500 hover:bg-brand-600 text-white border-0 shadow-sm whitespace-nowrap" aria-label="Add runs"><Plus size={14} /> Add runs</Button>
        <Button variant="secondary" size="sm" className="h-8 px-2.5 text-xs bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100 shadow-sm flex items-center gap-1 whitespace-nowrap" onClick={() => { setTaskToEdit(null); setShowAddTask(true); }}><ListTodo size={14} /> Add Task</Button>
      </div>
      <TimelineGrid key={signal} days={nav.days} blocks={blocks} testId="actual-grid" onDragRange={openRun} />
      {!data.loading && !anyActual && (
        <p className="text-sm text-slate-500">Nothing has run yet. A job shows here from the moment it is started in Production → Job Cards until it is completed. Press Add runs (or drag on the calendar) to add a run, or save tasks under Unscheduled Tasks to schedule them onto a timeline later.</p>
      )}
      <AddRunsModal open={showAdd} onClose={() => setShowAdd(false)} initial={slot} mode="actual" onSaved={(firstDate) => { void data.reload(); nav.setAnchor(firstDate); }} />
      <AddTaskModal
        open={showAddTask}
        onClose={() => { setShowAddTask(false); setTaskToEdit(null); }}
        onSaved={() => { void data.reload(); void fetchScheduledTasks().then(setTasks); }}
        initialDate={nav.anchor}
        initialMode="actual"
        initialTask={taskToEdit}
        machineOptions={data.machines}
        memberOptions={data.operators}
      />

      <Modal open={!!picked} onClose={() => setPicked(null)} title="Actual run" size="sm" footer={<Button variant="secondary" onClick={() => setPicked(null)}>Close</Button>}>
        {picked && (() => {
          const span = jobSpan(picked, new Date());
          const wo = data.woByNo.get(String(picked.work_order));
          return (
            <div className="space-y-1.5 text-sm">
              <p><b>{picked.part_name}</b> {wo?.customer ? `(${wo.customer})` : ''}</p>
              <p>{picked.operation || '—'}</p>
              <p>Machine {picked.machine || '—'} · Operator {man(picked) || '—'}</p>
              <p>Started {dt(span?.start ?? null)} · {span?.running ? 'still running' : `ended ${dt(span?.end ?? null)}`}</p>
              <p>Run time {span ? dur((span.end.getTime() - span.start.getTime()) / 60000) : '—'}</p>
              <p>Qty: planned {picked.qty_planned ?? 0} · completed {picked.qty_completed ?? 0} · rejected {picked.qty_rejected ?? 0}</p>
              <p>Status: {picked.status}</p>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
