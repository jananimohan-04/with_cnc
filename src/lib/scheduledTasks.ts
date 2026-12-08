// Tasks for a machine or a team member that are not a production job (cleaning, tool preset, training, maintenance ...).
// They live in cnc_scheduled_tasks (one company's tasks are invisible to another: row level security, see the migration).
// Only until that SQL has been run, a task is kept in this browser instead, and the person is told so.
import { supabase } from '@/lib/supabase';
import { ymd } from '@/lib/operationPlans';

export interface ScheduledTask {
  id: string;
  task_name: string;
  member_name: string;
  task_date: string; // YYYY-MM-DD (current date placeholder when unscheduled)
  start_time: string; // HH:mm (24h), '' when unscheduled
  end_time: string; // HH:mm (24h), '' when unscheduled
  machine?: string;
  mode?: 'planned' | 'actual' | 'unscheduled';
  status?: 'Planned' | 'In Progress' | 'Completed' | 'Unscheduled';
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

/** A saved task; `local` is true when it could only be kept in this browser (the SQL has not been run yet). */
export type SavedTask = ScheduledTask & { local?: boolean };

const LOCAL_KEY = 'cnc_scheduled_tasks_v2';
const TABLE = 'cnc_scheduled_tasks';

const tableMissing = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache|could not find the table/i.test(String(e.message ?? '')));

function readLocal(): ScheduledTask[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}
function writeLocal(list: ScheduledTask[]) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(list)); } catch { /* storage restricted */ }
}

export const isUnscheduledTask = (t: Pick<ScheduledTask, 'mode' | 'status'>): boolean =>
  t.mode === 'unscheduled' || t.status === 'Unscheduled';

const inRange = (t: ScheduledTask, r?: { from?: string; to?: string }) => !r || ((!r.from || t.task_date >= r.from) && (!r.to || t.task_date <= r.to));

export const normaliseScheduledTask = (d: Record<string, any>): ScheduledTask => {
  const mode: ScheduledTask['mode'] = d.mode === 'unscheduled' ? 'unscheduled' : d.mode === 'actual' ? 'actual' : 'planned';
  const status: ScheduledTask['status'] =
    d.status === 'Unscheduled' || mode === 'unscheduled'
      ? 'Unscheduled'
      : d.status === 'Completed' || d.status === 'In Progress'
        ? d.status
        : 'Planned';
  const unscheduled = mode === 'unscheduled' || status === 'Unscheduled';
  return {
    id: String(d.id),
    task_name: String(d.task_name ?? ''),
    member_name: String(d.member_name ?? ''),
    task_date: String(d.task_date ?? '').slice(0, 10),
    start_time: unscheduled ? String(d.start_time ?? '').slice(0, 5) : String(d.start_time || '09:00').slice(0, 5),
    end_time: unscheduled ? String(d.end_time ?? '').slice(0, 5) : String(d.end_time || '10:00').slice(0, 5),
    machine: d.machine ? String(d.machine) : undefined,
    mode,
    status,
    notes: d.notes ? String(d.notes) : undefined,
    created_at: d.created_at,
    updated_at: d.updated_at,
  };
};

/** Scheduled tasks only (excludes unscheduled backlog; optionally for a date range). */
export async function fetchScheduledTasks(range?: { from?: string; to?: string }): Promise<ScheduledTask[]> {
  try {
    let q = supabase.from(TABLE as never).select('*').order('task_date' as never).order('start_time' as never);
    if (range?.from) q = q.gte('task_date' as never, range.from as never);
    if (range?.to) q = q.lte('task_date' as never, range.to as never);
    const { data, error } = await q;
    if (error) {
      if (!tableMissing(error)) console.warn('Tasks could not be read:', error.message);
      return tableMissing(error) ? readLocal().map(normaliseScheduledTask).filter((t) => !isUnscheduledTask(t) && inRange(t, range)) : [];
    }
    return ((data ?? []) as Record<string, any>[]).map(normaliseScheduledTask).filter((t) => !isUnscheduledTask(t));
  } catch (e) {
    console.warn('Tasks could not be read:', e);
    return [];
  }
}

/** Unscheduled tasks saved in the backlog, ready to be scheduled onto a timeline later. */
export async function fetchUnscheduledTasks(): Promise<ScheduledTask[]> {
  try {
    const { data, error } = await supabase
      .from(TABLE as never)
      .select('*')
      .or('mode.eq.unscheduled,status.eq.Unscheduled')
      .order('created_at' as never, { ascending: false });
    if (error) {
      if (!tableMissing(error)) console.warn('Unscheduled tasks could not be read:', error.message);
      return tableMissing(error) ? readLocal().map(normaliseScheduledTask).filter(isUnscheduledTask) : [];
    }
    return ((data ?? []) as Record<string, any>[]).map(normaliseScheduledTask).filter(isUnscheduledTask);
  } catch (e) {
    console.warn('Unscheduled tasks could not be read:', e);
    return [];
  }
}

export async function createScheduledTask(task: Omit<ScheduledTask, 'id' | 'created_at' | 'updated_at'>): Promise<SavedTask> {
  const now = new Date().toISOString();
  const unscheduled = task.mode === 'unscheduled' || task.status === 'Unscheduled';
  const row: ScheduledTask = {
    ...task,
    id: crypto.randomUUID(),
    task_date: task.task_date || ymd(new Date()),
    start_time: unscheduled ? (task.start_time ?? '') : (task.start_time || '09:00'),
    end_time: unscheduled ? (task.end_time ?? '') : (task.end_time || '10:00'),
    mode: unscheduled ? 'unscheduled' : (task.mode || 'planned'),
    status: unscheduled ? 'Unscheduled' : (task.status || 'Planned'),
    created_at: now,
    updated_at: now,
  };
  const { error } = await supabase.from(TABLE as never).insert([{
    id: row.id, task_name: row.task_name, member_name: row.member_name || null, task_date: row.task_date,
    start_time: row.start_time, end_time: row.end_time, machine: row.machine || null, mode: row.mode, status: row.status, notes: row.notes || null,
  }] as never);
  if (!error) return row;
  if (!tableMissing(error)) throw new Error(error.message);
  writeLocal([row, ...readLocal()]);
  return { ...row, local: true };
}

export async function updateScheduledTask(id: string, patch: Partial<ScheduledTask>): Promise<SavedTask | null> {
  const dbPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const k of ['task_name', 'task_date', 'start_time', 'end_time', 'mode', 'status'] as const) {
    if (k in patch) dbPatch[k] = (patch as Record<string, unknown>)[k] ?? '';
  }
  for (const k of ['member_name', 'machine', 'notes'] as const) {
    if (k in patch) dbPatch[k] = (patch as Record<string, unknown>)[k] || null;
  }
  const { data, error } = await supabase.from(TABLE as never).update(dbPatch as never).eq('id' as never, id as never).select().maybeSingle();
  if (!error) return data ? normaliseScheduledTask(data as Record<string, any>) : null;
  if (!tableMissing(error)) throw new Error(error.message);
  const list = readLocal();
  const i = list.findIndex((t) => t.id === id);
  if (i < 0) return null;
  list[i] = { ...list[i], ...patch, updated_at: new Date().toISOString() };
  writeLocal(list);
  return { ...list[i], local: true };
}

/** Moves an unscheduled task onto the Planned or Actual timeline with date, time, member and optional machine. */
export async function scheduleTask(
  id: string,
  details: {
    task_name?: string;
    member_name?: string;
    machine?: string;
    task_date: string;
    start_time: string;
    end_time: string;
    mode?: 'planned' | 'actual';
    notes?: string;
  },
): Promise<SavedTask | null> {
  const targetMode = details.mode === 'actual' ? 'actual' : 'planned';
  return updateScheduledTask(id, {
    ...details,
    mode: targetMode,
    status: targetMode === 'actual' ? 'Completed' : 'Planned',
  });
}

export async function deleteScheduledTask(id: string): Promise<boolean> {
  const { error } = await supabase.from(TABLE as never).delete().eq('id' as never, id as never);
  if (!error) return true;
  if (!tableMissing(error)) throw new Error(error.message);
  writeLocal(readLocal().filter((t) => t.id !== id));
  return true;
}
