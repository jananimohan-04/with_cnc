import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ListTodo,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  User,
} from 'lucide-react';
import { Badge, Button, Card } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Modal';
import { AddTaskModal, QUICK_TASK_NAMES } from '@/components/production/AddTaskModal';
import {
  createScheduledTask,
  deleteScheduledTask,
  fetchUnscheduledTasks,
  type ScheduledTask,
} from '@/lib/scheduledTasks';
import { ymd } from '@/lib/operationPlans';
import { supabase } from '@/lib/supabase';
import { useTimelineData } from './ComparisonPage';

function fmtSavedDate(iso?: string, fallback?: string): string {
  const raw = iso || fallback;
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return fallback || '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function UnscheduledTasksPage({
  onScheduled,
}: {
  onScheduled?: (mode: 'planned' | 'actual') => void;
}) {
  const timeline = useTimelineData();
  const [items, setItems] = useState<ScheduledTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [extraMachines, setExtraMachines] = useState<string[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const [memberFilter, setMemberFilter] = useState('All');
  const [machineFilter, setMachineFilter] = useState('All');

  // Inline quick-add form
  const [quickName, setQuickName] = useState('');
  const [quickMember, setQuickMember] = useState('');
  const [quickMachine, setQuickMachine] = useState('');
  const [quickNotes, setQuickNotes] = useState('');
  const [savingQuick, setSavingQuick] = useState(false);
  const [formErr, setFormErr] = useState('');

  // Modal state (Add Multiple / Edit Unscheduled / Schedule onto Timeline)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<ScheduledTask | null>(null);
  const [schedulingMode, setSchedulingMode] = useState(false);

  // Action feedback
  const [notice, setNotice] = useState<{ message: string; openMode?: 'planned' | 'actual' } | null>(null);

  const taskListId = useId();
  const memberListId = useId();
  const machineListId = useId();

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchUnscheduledTasks();
      setItems(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      supabase.from('cnc_machines').select('code'),
      supabase.from('cnc_processes').select('machine_type'),
    ]).then(([machinesRes, processesRes]) => {
      if (!active) return;
      const found = new Set<string>();
      if (machinesRes.status === 'fulfilled' && !machinesRes.value.error) {
        for (const r of (machinesRes.value.data ?? []) as { code?: string }[]) {
          const v = String(r.code ?? '').trim();
          if (v) found.add(v);
        }
      }
      if (processesRes.status === 'fulfilled' && !processesRes.value.error) {
        for (const r of (processesRes.value.data ?? []) as { machine_type?: string }[]) {
          const v = String(r.machine_type ?? '').trim();
          if (v) found.add(v);
        }
      }
      setExtraMachines([...found]);
    });
    return () => {
      active = false;
    };
  }, []);

  const machineOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of [...timeline.machines, ...extraMachines, ...items.map((t) => t.machine ?? '')]) {
      const v = String(m).trim();
      if (v && !map.has(v.toLowerCase())) map.set(v.toLowerCase(), v);
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b));
  }, [timeline.machines, extraMachines, items]);

  const memberOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of [...timeline.operators, ...items.map((t) => t.member_name)]) {
      const v = String(m ?? '').trim();
      if (v && v !== '—' && v !== '-' && !map.has(v.toLowerCase())) {
        map.set(v.toLowerCase(), v);
      }
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b));
  }, [timeline.operators, items]);

  const taskMembers = useMemo(
    () =>
      [...new Set(items.map((t) => String(t.member_name ?? '').trim()).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [items],
  );

  const taskMachines = useMemo(
    () =>
      [...new Set(items.map((t) => String(t.machine ?? '').trim()).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [items],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((t) => {
      if (memberFilter === '__unassigned__' && String(t.member_name ?? '').trim()) return false;
      if (
        memberFilter !== 'All' &&
        memberFilter !== '__unassigned__' &&
        String(t.member_name ?? '').trim() !== memberFilter
      ) {
        return false;
      }
      if (machineFilter === '__none__' && String(t.machine ?? '').trim()) return false;
      if (
        machineFilter !== 'All' &&
        machineFilter !== '__none__' &&
        String(t.machine ?? '').trim() !== machineFilter
      ) {
        return false;
      }
      if (!q) return true;
      return `${t.task_name} ${t.member_name} ${t.machine ?? ''} ${t.notes ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [items, search, memberFilter, machineFilter]);

  const handleQuickAdd = async (e: FormEvent) => {
    e.preventDefault();
    const taskName = quickName.trim();
    if (!taskName) {
      setFormErr('Enter a task name to save.');
      return;
    }
    setFormErr('');
    setSavingQuick(true);
    try {
      const saved = await createScheduledTask({
        task_name: taskName,
        member_name: quickMember.trim(),
        machine: quickMachine.trim() || undefined,
        task_date: ymd(new Date()),
        start_time: '',
        end_time: '',
        mode: 'unscheduled',
        status: 'Unscheduled',
        notes: quickNotes.trim() || undefined,
      });
      setQuickName('');
      setQuickNotes('');
      await loadTasks();
      setNotice({
        message: saved.local
          ? `Saved "${taskName}" locally as unscheduled. You can schedule it onto any timeline anytime.`
          : `Saved "${taskName}" to Unscheduled Tasks.`,
      });
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Failed to save unscheduled task.');
    } finally {
      setSavingQuick(false);
    }
  };

  const handleDelete = async (task: ScheduledTask) => {
    if (!window.confirm(`Delete unscheduled task "${task.task_name}"?`)) return;
    await deleteScheduledTask(task.id);
    await loadTasks();
    setNotice({ message: `Removed "${task.task_name}" from Unscheduled Tasks.` });
  };

  const openAddMultiple = () => {
    setEditingTask(null);
    setSchedulingMode(false);
    setModalOpen(true);
  };

  const openEditTask = (task: ScheduledTask) => {
    setEditingTask(task);
    setSchedulingMode(false);
    setModalOpen(true);
  };

  const openScheduleTask = (task: ScheduledTask) => {
    setEditingTask(task);
    setSchedulingMode(true);
    setModalOpen(true);
  };

  return (
    <div className="space-y-4">
      {/* Header / filter bar */}
      <div className="head-bar flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-4 py-2.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
            <ListTodo className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Unscheduled Tasks</h2>
              <Badge variant="warning" dot>
                {items.length} unscheduled
              </Badge>
            </div>
            <p className="text-xs text-slate-500">
              Save tasks without a date or time slot now, then click Schedule to place them on Planned or Actual Timeline.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search task, member, machine..."
              className="h-8 pl-8 pr-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 w-52"
            />
          </div>

          <select
            value={memberFilter}
            onChange={(e) => setMemberFilter(e.target.value)}
            aria-label="Filter by employee"
            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
          >
            <option value="All">All employees</option>
            <option value="__unassigned__">Unassigned</option>
            {taskMembers.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={machineFilter}
            onChange={(e) => setMachineFilter(e.target.value)}
            aria-label="Filter by machine"
            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
          >
            <option value="All">All machines</option>
            <option value="__none__">No machine</option>
            {taskMachines.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />}
            onClick={() => {
              void loadTasks();
              void timeline.reload();
            }}
            title="Refresh unscheduled tasks"
          >
            Refresh
          </Button>

          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={openAddMultiple}
          >
            Add Multiple Tasks
          </Button>
        </div>
      </div>

      {notice && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-2.5 text-xs font-medium">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {notice.message}
          </span>
          <div className="flex items-center gap-2">
            {notice.openMode && onScheduled && (
              <button
                type="button"
                onClick={() => onScheduled(notice.openMode!)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 font-semibold transition-colors"
              >
                Open {notice.openMode === 'actual' ? 'Actual' : 'Planned'} Timeline
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-emerald-700 hover:text-emerald-950 px-1.5 py-0.5 rounded"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Quick inline entry bar */}
      <Card className="p-4">
        <form onSubmit={handleQuickAdd} className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Quick Enter Unscheduled Task
            </span>
            <span className="text-[11px] text-slate-400">
              No date or time needed yet — save now and schedule later
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-4">
              <input
                type="text"
                list={taskListId}
                value={quickName}
                onChange={(e) => {
                  setQuickName(e.target.value);
                  if (formErr) setFormErr('');
                }}
                placeholder="Task name (e.g. Deburring batch, Setup CNC-01...)"
                className={inputClass}
              />
            </div>

            <div className="md:col-span-2">
              <input
                type="text"
                list={memberListId}
                value={quickMember}
                onChange={(e) => setQuickMember(e.target.value)}
                placeholder="Employee (optional)"
                className={inputClass}
              />
            </div>

            <div className="md:col-span-2">
              <input
                type="text"
                list={machineListId}
                value={quickMachine}
                onChange={(e) => setQuickMachine(e.target.value)}
                placeholder="Machine (optional)"
                className={inputClass}
              />
            </div>

            <div className="md:col-span-2">
              <input
                type="text"
                value={quickNotes}
                onChange={(e) => setQuickNotes(e.target.value)}
                placeholder="Notes (optional)"
                className={inputClass}
              />
            </div>

            <div className="md:col-span-2 flex justify-end">
              <Button
                type="submit"
                variant="primary"
                className="w-full justify-center"
                disabled={savingQuick}
                icon={<Plus className="w-4 h-4" />}
              >
                {savingQuick ? 'Saving...' : 'Save Unscheduled'}
              </Button>
            </div>
          </div>

          {formErr && <p className="text-xs text-red-600 font-medium">{formErr}</p>}
        </form>

        <datalist id={taskListId}>
          {QUICK_TASK_NAMES.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <datalist id={memberListId}>
          {memberOptions.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <datalist id={machineListId}>
          {machineOptions.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </Card>

      {/* Saved unscheduled tasks list */}
      <Card className="overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading unscheduled tasks...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <ListTodo className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-slate-700">
              {items.length === 0
                ? 'No unscheduled tasks yet'
                : 'No unscheduled tasks match your current filters'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {items.length === 0
                ? 'Use the quick entry bar above or click "Add Multiple Tasks" to save backlog tasks now and schedule them onto Planned or Actual Timeline when ready.'
                : 'Clear the search or dropdown filters to view all saved unscheduled tasks.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-2.5 px-4">Task</th>
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3">Machine</th>
                  <th className="py-2.5 px-3">Saved</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((task) => {
                  const assignee = String(task.member_name ?? '').trim();
                  const machine = String(task.machine ?? '').trim();
                  return (
                    <tr key={task.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 align-top">
                        <div className="font-medium text-slate-900">{task.task_name}</div>
                        {task.notes && (
                          <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">{task.notes}</p>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top">
                        {assignee ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                            <User className="w-3.5 h-3.5 text-slate-400" />
                            {assignee}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400 italic">Unassigned</span>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top">
                        {machine ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 px-2 py-0.5 rounded-md">
                            <Settings2 className="w-3 h-3 text-slate-500" />
                            {machine}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top text-xs text-slate-500 whitespace-nowrap">
                        {fmtSavedDate(task.created_at, task.task_date)}
                      </td>

                      <td className="py-3 px-3 align-top">
                        <Badge variant="warning" dot>
                          Unscheduled
                        </Badge>
                      </td>

                      <td className="py-3 px-4 align-top">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="primary"
                            size="sm"
                            icon={<CalendarClock className="w-3.5 h-3.5" />}
                            onClick={() => openScheduleTask(task)}
                          >
                            Schedule
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            icon={<Pencil className="w-3.5 h-3.5" />}
                            onClick={() => openEditTask(task)}
                            title="Edit unscheduled task"
                          >
                            Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={<Trash2 className="w-3.5 h-3.5 text-red-500" />}
                            onClick={() => void handleDelete(task)}
                            title="Delete task"
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <AddTaskModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingTask(null);
          setSchedulingMode(false);
        }}
        initialDate={ymd(new Date())}
        initialMode={schedulingMode ? 'planned' : 'unscheduled'}
        initialTask={editingTask}
        scheduling={schedulingMode}
        machineOptions={machineOptions}
        memberOptions={memberOptions}
        onSaved={(savedMode) => {
          void loadTasks();
          if (schedulingMode && editingTask && (savedMode === 'planned' || savedMode === 'actual')) {
            setNotice({
              message: `Scheduled "${editingTask.task_name}" onto ${savedMode === 'actual' ? 'Actual' : 'Planned'} Timeline.`,
              openMode: savedMode,
            });
          } else if (!editingTask) {
            setNotice({ message: 'Saved unscheduled task(s).' });
          } else {
            setNotice({ message: `Updated "${editingTask.task_name}".` });
          }
        }}
      />
    </div>
  );
}
