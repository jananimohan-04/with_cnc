// Scheduling → Calendar: planned operations and actual runs on a Month / Week / Day calendar,
// in the same layout as the Sales Pipeline calendar, with a Today / Upcoming list on the side.

import { useEffect, useMemo, useState } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Clock, Loader2, RefreshCw, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';

type Kind = 'planned' | 'actual';
interface CalEvent {
  id: string;
  kind: Kind;
  start: Date;
  end: Date | null;
  part: string;
  customer: string;
  process: string;
  machine: string;
  operator: string;
  qty: number;
  workOrder: string;
  remarks: string;
}

const KIND_STYLE: Record<Kind, { chip: string; label: string; dot: string }> = {
  planned: { chip: 'bg-indigo-100 text-indigo-800 border-indigo-200', label: 'Planned', dot: 'bg-indigo-500' },
  actual: { chip: 'bg-emerald-100 text-emerald-800 border-emerald-200', label: 'Actual', dot: 'bg-emerald-500' },
};
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const hm = (d: Date | null) => (d ? d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
const dmy = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const at = (date: string, time: string) => new Date(`${String(date).slice(0, 10)}T${String(time || '00:00').slice(0, 5)}:00`);

export function SchedulingCalendarView() {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [mode, setMode] = useState<'month' | 'week' | 'day'>('month');
  const [show, setShow] = useState<{ planned: boolean; actual: boolean }>({ planned: true, actual: true });
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [picked, setPicked] = useState<CalEvent | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let off = false;
    setLoading(true);
    void (async () => {
      const [pl, wo, jc] = await Promise.all([
        supabase.from('cnc_operation_plans').select('*').order('plan_date', { ascending: false }).limit(3000),
        supabase.from('cnc_work_orders').select('*'),
        supabase.from('cnc_job_cards').select('*').order('created_at', { ascending: false }).limit(3000),
      ]);
      if (off) return;
      const woById = new Map<string, any>();
      const woByNo = new Map<string, any>();
      for (const w of (wo.data ?? []) as any[]) { woById.set(String(w.id), w); if (w.wo_no) woByNo.set(String(w.wo_no), w); }
      const out: CalEvent[] = [];
      for (const p of (pl.error ? [] : (pl.data ?? [])) as any[]) {
        if (!p.plan_date) continue;
        const w = woById.get(String(p.work_order_id)) || {};
        out.push({
          id: `p-${p.id}`, kind: 'planned',
          start: at(p.plan_date, p.start_time), end: at(p.plan_date, p.end_time),
          part: String(w.part_name || w.product_name || 'Part'), customer: String(w.customer || ''),
          process: String(p.process_name || ''), machine: String(p.machine || ''), operator: String(p.operator || ''),
          qty: Number(p.quantity) || 0, workOrder: String(w.wo_no || ''), remarks: String(p.notes || ''),
        });
      }
      for (const j of (jc.error ? [] : (jc.data ?? [])) as any[]) {
        const s = j.actual_start || j.created_at;
        if (!s) continue;
        const w = woByNo.get(String(j.work_order)) || {};
        out.push({
          id: `j-${j.id}`, kind: 'actual',
          start: new Date(s), end: j.actual_end ? new Date(j.actual_end) : null,
          part: String(j.part_name || w.part_name || w.product_name || 'Part'), customer: String(w.customer || ''),
          process: String(j.operation || ''), machine: String(j.machine || ''), operator: String(j.operator || ''),
          qty: Number(j.qty_completed) || 0, workOrder: String(j.work_order || ''), remarks: String(j.remarks || ''),
        });
      }
      setEvents(out.filter((e) => !Number.isNaN(e.start.getTime())).sort((a, b) => a.start.getTime() - b.start.getTime()));
      setErr(pl.error && jc.error ? 'The schedule could not be loaded.' : '');
      setLoading(false);
    })();
    return () => { off = true; };
  }, [reload]);

  const visible = useMemo(() => events.filter((e) => show[e.kind]), [events, show]);
  const forDay = (d: Date) => visible.filter((e) => sameDay(e.start, d));
  const todayStart = new Date(new Date().setHours(0, 0, 0, 0));
  const upcoming = visible.filter((e) => e.start >= todayStart).slice(0, 8);

  const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const firstDayOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1).getDay();
  const step = (dir: 1 | -1) => {
    if (mode === 'month') setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + dir, 1));
    else setCurrentDate(new Date(currentDate.getTime() + dir * (mode === 'week' ? 7 : 1) * 86400000));
  };
  const label = (e: CalEvent) => `${hm(e.start)} ${e.process || e.part}`;

  const Chip = ({ e, big = false }: { e: CalEvent; big?: boolean }) => (
    <button type="button" onClick={() => setPicked(e)} title={`${KIND_STYLE[e.kind].label}: ${e.part} · ${e.process} · ${hm(e.start)}–${hm(e.end)}${e.operator ? ` · ${e.operator}` : ''}`}
      className={`block w-full text-left rounded border cursor-pointer hover:shadow-sm transition-all font-medium ${KIND_STYLE[e.kind].chip} ${big ? 'text-xs p-2' : 'text-[10px] p-1.5 truncate'}`}>
      {big ? (
        <>
          <div className="font-bold">{hm(e.start)}–{hm(e.end)} · {e.process || 'Operation'}</div>
          <div className="truncate">{e.part}</div>
          {e.operator && <div className="opacity-80 truncate">{e.operator}</div>}
        </>
      ) : label(e)}
    </button>
  );

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex h-full min-h-[600px]">
      <div className="flex-1 flex flex-col border-r border-slate-200 min-w-0">
        <div className="p-4 border-b border-slate-200 flex flex-wrap justify-between items-center gap-3 bg-slate-50">
          <div className="flex items-center gap-4">
            <h2 className="text-xl font-bold text-slate-800">
              {mode === 'day'
                ? currentDate.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
                : currentDate.toLocaleString('default', { month: 'long', year: 'numeric' })}
            </h2>
            <div className="flex items-center gap-1 bg-white rounded-lg border border-slate-200 p-1">
              <button onClick={() => step(-1)} className="p-1 hover:bg-slate-100 rounded-md text-slate-600" aria-label="Previous"><ChevronLeft className="w-4 h-4" /></button>
              <button onClick={() => setCurrentDate(new Date())} className="px-3 py-1 text-sm font-medium hover:bg-slate-100 rounded-md text-slate-700">Today</button>
              <button onClick={() => step(1)} className="p-1 hover:bg-slate-100 rounded-md text-slate-600" aria-label="Next"><ChevronRight className="w-4 h-4" /></button>
            </div>
            <button onClick={() => setReload((v) => v + 1)} className="p-1.5 rounded-md text-slate-500 hover:bg-white" title="Refresh"><RefreshCw className="w-4 h-4" /></button>
          </div>
          <div className="flex items-center gap-3">
            {(['planned', 'actual'] as Kind[]).map((k) => (
              <label key={k} className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer">
                <input type="checkbox" checked={show[k]} onChange={(e) => setShow((s) => ({ ...s, [k]: e.target.checked }))} />
                <span className={`w-2.5 h-2.5 rounded-full ${KIND_STYLE[k].dot}`} />{KIND_STYLE[k].label}
              </label>
            ))}
            <div className="flex bg-white rounded-lg border border-slate-200 p-1">
              {(['month', 'week', 'day'] as const).map((m) => (
                <button key={m} onClick={() => setMode(m)} className={`px-4 py-1.5 text-sm font-semibold rounded-md shadow-sm transition-all ${mode === m ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'}`}>{m[0].toUpperCase() + m.slice(1)}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex-1 p-4 bg-slate-50/50 overflow-y-auto">
          {loading && <div className="py-16 text-center text-slate-400"><Loader2 className="inline w-5 h-5 animate-spin" /></div>}
          {err && <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{err}</div>}

          {!loading && mode === 'month' && (
            <div className="grid grid-cols-7 gap-px bg-slate-200 rounded-xl overflow-hidden border border-slate-200 shadow-sm min-h-[500px]">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                <div key={d} className="bg-slate-100 p-2 text-center text-xs font-bold text-slate-500 uppercase tracking-wider">{d}</div>
              ))}
              {Array.from({ length: firstDayOfMonth }).map((_, i) => <div key={`e-${i}`} className="bg-slate-50 p-2 min-h-[100px]" />)}
              {Array.from({ length: daysInMonth }).map((_, i) => {
                const d = new Date(currentDate.getFullYear(), currentDate.getMonth(), i + 1);
                const isToday = sameDay(d, new Date());
                const list = forDay(d);
                return (
                  <div key={i} className={`bg-white p-2 min-h-[100px] hover:bg-slate-50 ${isToday ? 'bg-blue-50/30' : ''}`}>
                    <button type="button" onClick={() => { setCurrentDate(d); setMode('day'); }}
                      className={`text-sm font-semibold w-7 h-7 flex items-center justify-center rounded-full mb-1 ${isToday ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100'}`}>{i + 1}</button>
                    <div className="space-y-1">
                      {list.slice(0, 3).map((e) => <Chip key={e.id} e={e} />)}
                      {list.length > 3 && (
                        <button type="button" onClick={() => { setCurrentDate(d); setMode('day'); }} className="text-[10px] font-semibold text-brand-700 hover:underline">+{list.length - 3} more</button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!loading && mode === 'week' && (
            <div className="grid grid-cols-7 gap-px bg-slate-200 rounded-xl overflow-hidden border border-slate-200 shadow-sm min-h-[500px]">
              {Array.from({ length: 7 }).map((_, i) => {
                const d = new Date(currentDate);
                d.setDate(currentDate.getDate() - currentDate.getDay() + i);
                const isToday = sameDay(d, new Date());
                return (
                  <div key={i} className={`bg-white min-h-[500px] flex flex-col ${isToday ? 'bg-blue-50/30' : ''}`}>
                    <div className={`p-2 text-center text-xs font-bold uppercase tracking-wider border-b border-slate-100 ${isToday ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                      {d.toLocaleDateString('en-US', { weekday: 'short' })} {d.getDate()}
                    </div>
                    <div className="flex-1 p-2 space-y-2">{forDay(d).map((e) => <Chip key={e.id} e={e} big />)}</div>
                  </div>
                );
              })}
            </div>
          )}

          {!loading && mode === 'day' && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm min-h-[500px] p-6">
              <h3 className="text-lg font-bold text-slate-800 border-b border-slate-200 pb-4 mb-4">
                Schedule for {currentDate.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric' })}
              </h3>
              <div className="space-y-3">
                {forDay(currentDate).length === 0 ? (
                  <p className="text-slate-500 italic py-8 text-center">Nothing planned or run on this day.</p>
                ) : forDay(currentDate).map((e) => (
                  <button key={e.id} type="button" onClick={() => setPicked(e)}
                    className={`w-full text-left p-4 rounded-lg border hover:shadow-md transition-all flex justify-between items-center ${KIND_STYLE[e.kind].chip}`}>
                    <div className="min-w-0">
                      <div className="font-bold text-sm mb-1">{hm(e.start)}–{hm(e.end)} · {e.process || 'Operation'}{e.machine ? ` · ${e.machine}` : ''}</div>
                      <div className="font-semibold text-base truncate">{e.part}</div>
                      <div className="text-sm opacity-80 mt-1">{[e.customer, e.operator, e.qty ? `${e.qty} pcs` : ''].filter(Boolean).join(' • ')}</div>
                      {e.remarks && <div className="text-xs opacity-80 mt-1 italic">{e.remarks}</div>}
                    </div>
                    <span className="text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white/60 shrink-0">{KIND_STYLE[e.kind].label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="w-80 bg-slate-50 p-5 flex-col hidden lg:flex">
        <div className="flex items-center gap-2 mb-6">
          <CalendarIcon className="w-5 h-5 text-brand-600" />
          <h3 className="font-bold text-slate-800 tracking-wide">TODAY / UPCOMING</h3>
        </div>
        <div className="space-y-4 flex-1 overflow-y-auto pr-1">
          {upcoming.length === 0 ? (
            <p className="text-sm text-slate-500 text-center italic mt-10">Nothing planned from today.</p>
          ) : upcoming.map((e) => (
            <button key={e.id} type="button" onClick={() => setPicked(e)} className="w-full text-left bg-white p-4 rounded-xl border border-slate-200 shadow-sm hover:border-brand-300 hover:shadow-md transition-all group">
              <div className="flex items-start justify-between mb-2">
                <span className="text-xs font-bold text-brand-600 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  {sameDay(e.start, new Date()) ? 'Today' : e.start.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} · {hm(e.start)}
                </span>
                <span className={`text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${KIND_STYLE[e.kind].chip}`}>{KIND_STYLE[e.kind].label}</span>
              </div>
              <h4 className="font-semibold text-slate-800 text-sm mb-1 group-hover:text-brand-600 truncate">{e.process || 'Operation'} · {e.part}</h4>
              <p className="text-xs text-slate-500 font-medium truncate">{[e.customer, e.operator].filter(Boolean).join(' · ')}</p>
              {e.workOrder && <p className="text-[10px] text-slate-400 font-mono mt-1 pt-2 border-t border-slate-100">Ref: {e.workOrder}</p>}
            </button>
          ))}
        </div>
      </div>

      {picked && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) setPicked(null); }}>
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="flex items-center gap-2 font-bold text-slate-800">
                <span className={`w-2.5 h-2.5 rounded-full ${KIND_STYLE[picked.kind].dot}`} />{KIND_STYLE[picked.kind].label} operation
              </div>
              <button onClick={() => setPicked(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="Close"><X size={16} /></button>
            </div>
            <dl className="grid grid-cols-[110px_1fr] gap-y-2 px-4 py-4 text-sm">
              {([
                ['Part', picked.part], ['Company', picked.customer], ['Work order', picked.workOrder],
                ['Process', picked.process], ['Machine', picked.machine], ['Operator', picked.operator],
                ['Start', `${dmy(picked.start)} ${hm(picked.start)}`], ['End', picked.end ? `${dmy(picked.end)} ${hm(picked.end)}` : '—'],
                [picked.kind === 'planned' ? 'Planned qty' : 'Finished qty', picked.qty ? `${picked.qty} pcs` : '—'], ['Remarks', picked.remarks],
              ] as [string, string][]).map(([k, v]) => (
                <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="font-medium text-slate-800 break-words">{v || '—'}</dd></div>
              ))}
            </dl>
            <p className="px-4 pb-4 text-[11px] text-slate-400">To change it, use {picked.kind === 'planned' ? 'Planned (List View)' : 'Actual (List View)'}.</p>
          </div>
        </div>
      )}
    </div>
  );
}
