// Scheduling → Machine Hours: how many hours each machine ran (actual runs) and was planned to run,
// per day of the month: a daily bar chart, a month calendar with each machine's hours, and a per-machine total.
// Filters: machine, man (operator), and planned / actual.

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Cpu, Loader2, RefreshCw, User, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';

type Kind = 'planned' | 'actual';
interface Entry { date: string; machine: string; operator: string; kind: Kind; hours: number }

// validated pair (light surface): planned indigo, actual emerald
const COLOR: Record<Kind, string> = { planned: '#6366f1', actual: '#059669' };
const LABEL: Record<Kind, string> = { planned: 'Planned', actual: 'Actual (ran)' };
const NO_MACHINE = 'No machine';
const NO_MAN = 'No operator';

const pad = (n: number) => String(n).padStart(2, '0');
const ymdOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const h1 = (h: number) => (h >= 10 ? Math.round(h) : Math.round(h * 10) / 10);
const hrs = (h: number) => `${h1(h)} h`;
const toMin = (t: unknown) => { const [a, b] = String(t ?? '').slice(0, 5).split(':').map(Number); return (a || 0) * 60 + (b || 0); };

/** Minutes of [s, e) falling on each calendar day. */
function splitByDay(s: Date, e: Date): { date: string; hours: number }[] {
  const out: { date: string; hours: number }[] = [];
  let cur = new Date(s);
  let guard = 0;
  while (cur < e && guard++ < 62) {
    const next = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
    const end = next < e ? next : e;
    const h = (end.getTime() - cur.getTime()) / 3600000;
    if (h > 0) out.push({ date: ymdOf(cur), hours: h });
    cur = next;
  }
  return out;
}

/** Round axis maximum up to a tidy number of hours. */
function niceMax(v: number) {
  if (v <= 4) return 4;
  for (const s of [8, 12, 16, 24, 36, 48, 72, 96, 120, 160, 200, 300, 400, 500, 800, 1000]) if (v <= s) return s;
  return Math.ceil(v / 500) * 500;
}

export function MachineHoursCalendar() {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [machine, setMachine] = useState('');
  const [man, setMan] = useState('');
  const [show, setShow] = useState<'both' | Kind>('both');
  const [hover, setHover] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    setLoading(true);
    void (async () => {
      const [pl, jc, pr] = await Promise.all([
        supabase.from('cnc_operation_plans').select('*').limit(5000),
        supabase.from('cnc_job_cards').select('*').limit(5000),
        supabase.from('cnc_processes').select('*'),
      ]);
      if (off) return;
      // a run with no machine of its own takes its process's machine
      const procMachine = new Map<string, string>();
      for (const p of (pr.data ?? []) as any[]) {
        const n = String(p.process_name ?? '').trim().toLowerCase();
        if (n && p.machine_type && !procMachine.has(n)) procMachine.set(n, String(p.machine_type).trim());
      }
      const mOf = (m: unknown, proc: unknown) => String(m ?? '').trim() || procMachine.get(String(proc ?? '').trim().toLowerCase()) || NO_MACHINE;
      const out: Entry[] = [];
      for (const p of (pl.error ? [] : (pl.data ?? [])) as any[]) {
        if (!p.plan_date) continue;
        const h = (toMin(p.end_time) - toMin(p.start_time)) / 60;
        if (!(h > 0)) continue;
        out.push({ date: String(p.plan_date).slice(0, 10), machine: mOf(p.machine, p.process_name), operator: String(p.operator ?? '').trim() || NO_MAN, kind: 'planned', hours: h });
      }
      for (const j of (jc.error ? [] : (jc.data ?? [])) as any[]) {
        if (!j.actual_start || !j.actual_end) continue;
        const s = new Date(j.actual_start); const e = new Date(j.actual_end);
        if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e <= s) continue;
        for (const d of splitByDay(s, e)) {
          out.push({ date: d.date, machine: mOf(j.machine, j.operation), operator: String(j.operator ?? '').trim() || NO_MAN, kind: 'actual', hours: d.hours });
        }
      }
      setEntries(out);
      setLoading(false);
    })();
    return () => { off = true; };
  }, [reload]);

  const machines = useMemo(() => [...new Set(entries.map((e) => e.machine))].sort((a, b) => (a === NO_MACHINE ? 1 : b === NO_MACHINE ? -1 : a.localeCompare(b))), [entries]);
  const men = useMemo(() => [...new Set(entries.map((e) => e.operator))].sort((a, b) => (a === NO_MAN ? 1 : b === NO_MAN ? -1 : a.localeCompare(b))), [entries]);

  const y = month.getFullYear(); const mo = month.getMonth();
  const daysIn = new Date(y, mo + 1, 0).getDate();
  const firstDow = new Date(y, mo, 1).getDay();
  const monthKey = `${y}-${pad(mo + 1)}`;
  const todayKey = ymdOf(new Date());

  const kinds: Kind[] = show === 'both' ? ['planned', 'actual'] : [show];
  const inMonth = useMemo(() => entries.filter((e) => e.date.startsWith(monthKey)
    && (!machine || e.machine === machine) && (!man || e.operator === man)), [entries, monthKey, machine, man]);

  // per day: hours by kind, and by machine (actual if shown, else planned)
  const byDay = useMemo(() => {
    const m = new Map<string, { planned: number; actual: number; machines: Map<string, { planned: number; actual: number }>; men: Map<string, { planned: number; actual: number }> }>();
    for (const e of inMonth) {
      const d = m.get(e.date) ?? { planned: 0, actual: 0, machines: new Map(), men: new Map() };
      d[e.kind] += e.hours;
      const mm = d.machines.get(e.machine) ?? { planned: 0, actual: 0 }; mm[e.kind] += e.hours; d.machines.set(e.machine, mm);
      const pp = d.men.get(e.operator) ?? { planned: 0, actual: 0 }; pp[e.kind] += e.hours; d.men.set(e.operator, pp);
      m.set(e.date, d);
    }
    return m;
  }, [inMonth]);

  const totals = useMemo(() => {
    const t = { planned: 0, actual: 0 };
    const perMachine = new Map<string, { planned: number; actual: number }>();
    for (const e of inMonth) {
      t[e.kind] += e.hours;
      const x = perMachine.get(e.machine) ?? { planned: 0, actual: 0 }; x[e.kind] += e.hours; perMachine.set(e.machine, x);
    }
    const rows = [...perMachine.entries()].map(([name, v]) => ({ name, ...v }))
      .sort((a, b) => (b.actual + b.planned) - (a.actual + a.planned));
    return { ...t, rows };
  }, [inMonth]);

  const dayKeys = Array.from({ length: daysIn }, (_, i) => `${monthKey}-${pad(i + 1)}`);
  const chartMax = niceMax(Math.max(0, ...dayKeys.map((k) => Math.max(...kinds.map((kd) => byDay.get(k)?.[kd] ?? 0)))));
  const ticks = [0, chartMax / 4, chartMax / 2, (chartMax * 3) / 4, chartMax];
  const mainKind: Kind = show === 'planned' ? 'planned' : 'actual';
  const busiest = totals.rows.filter((r) => r.name !== NO_MACHINE).sort((a, b) => b[mainKind] - a[mainKind])[0];
  const machinesUsed = totals.rows.filter((r) => r[mainKind] > 0 && r.name !== NO_MACHINE).length;
  const sel = day ? byDay.get(day) : null;
  const panelRows = sel
    ? [...sel.machines.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => (b.actual + b.planned) - (a.actual + a.planned))
    : totals.rows;
  const panelMax = Math.max(1, ...panelRows.map((r) => Math.max(...kinds.map((kd) => r[kd]))));

  const selectCls = 'h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700 focus:border-brand-500 focus:outline-none';
  const step = (n: number) => { setMonth(new Date(y, mo + n, 1)); setDay(null); };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex min-h-[600px]">
      <div className="flex-1 min-w-0 flex flex-col border-r border-slate-200">
        {/* header: month + filters in one row */}
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div className="flex items-center gap-4">
            <h2 className="text-xl font-bold text-slate-800">{month.toLocaleString('default', { month: 'long', year: 'numeric' })}</h2>
            <div className="flex items-center gap-1 bg-white rounded-lg border border-slate-200 p-1">
              <button onClick={() => step(-1)} className="p-1 hover:bg-slate-100 rounded-md text-slate-600" aria-label="Previous month"><ChevronLeft className="w-4 h-4" /></button>
              <button onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setDay(null); }} className="px-3 py-1 text-sm font-medium hover:bg-slate-100 rounded-md text-slate-700">Today</button>
              <button onClick={() => step(1)} className="p-1 hover:bg-slate-100 rounded-md text-slate-600" aria-label="Next month"><ChevronRight className="w-4 h-4" /></button>
            </div>
            <button onClick={() => setReload((v) => v + 1)} className="p-1.5 rounded-md text-slate-500 hover:bg-white" title="Refresh"><RefreshCw className="w-4 h-4" /></button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><Cpu size={14} />
              <select className={selectCls} value={machine} onChange={(e) => setMachine(e.target.value)} aria-label="Machine">
                <option value="">All machines</option>
                {machines.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><User size={14} />
              <select className={selectCls} value={man} onChange={(e) => setMan(e.target.value)} aria-label="Man (operator)">
                <option value="">All men</option>
                {men.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
            <div className="flex bg-white rounded-lg border border-slate-200 p-1">
              {(['both', 'actual', 'planned'] as const).map((k) => (
                <button key={k} onClick={() => setShow(k)} className={`px-3 py-1 text-sm font-semibold rounded-md transition-all ${show === k ? 'bg-brand-50 text-brand-700 shadow-sm' : 'text-slate-600 hover:bg-slate-50'}`}>
                  {k === 'both' ? 'Both' : k === 'actual' ? 'Actual' : 'Planned'}
                </button>
              ))}
            </div>
            {(machine || man) && (
              <button onClick={() => { setMachine(''); setMan(''); }} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-white"><X size={12} /> Clear</button>
            )}
          </div>
        </div>

        <div className="flex-1 p-4 bg-slate-50/50 space-y-4 overflow-y-auto">
          {loading ? (
            <div className="py-16 text-center text-slate-400"><Loader2 className="inline w-5 h-5 animate-spin" /></div>
          ) : (
            <>
              {/* headline numbers */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { k: 'Actual hours run', v: hrs(totals.actual), dot: COLOR.actual },
                  { k: 'Planned hours', v: hrs(totals.planned), dot: COLOR.planned },
                  { k: 'Machines used', v: String(machinesUsed) },
                  { k: 'Busiest machine', v: busiest && busiest[mainKind] > 0 ? `${busiest.name} · ${hrs(busiest[mainKind])}` : '—' },
                ].map((t) => (
                  <div key={t.k} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {t.dot && <span className="inline-block h-2 w-2 rounded-full" style={{ background: t.dot }} />}{t.k}
                    </p>
                    <p className="mt-1 truncate text-xl font-bold text-slate-800 tabular-nums" title={t.v}>{t.v}</p>
                  </div>
                ))}
              </div>

              {/* daily hours chart */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-800">Machine hours per day</h3>
                  <div className="flex items-center gap-3 text-xs text-slate-600">
                    {kinds.map((k) => <span key={k} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COLOR[k] }} />{LABEL[k]}</span>)}
                  </div>
                </div>
                <div className="relative flex gap-2">
                  <div className="flex h-44 flex-col-reverse justify-between pb-5 text-right text-[10px] tabular-nums text-slate-400 w-8 shrink-0">
                    {ticks.map((t) => <span key={t} className="leading-none">{h1(t)}h</span>)}
                  </div>
                  <div className="relative flex-1 min-w-0">
                    <div className="absolute inset-x-0 top-0 h-[calc(11rem-1.25rem)] flex flex-col justify-between pointer-events-none">
                      {ticks.map((t) => <div key={t} className="border-t border-slate-100" />)}
                    </div>
                    <div className="relative flex h-44 items-end">
                      {dayKeys.map((k, i) => {
                        const d = byDay.get(k);
                        const isSel = day === k;
                        return (
                          <button key={k} type="button" className={`relative flex h-full flex-1 min-w-0 flex-col items-center justify-end rounded-md ${isSel ? 'bg-brand-50' : hover === k ? 'bg-slate-50' : ''}`}
                            onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover((h) => (h === k ? null : h))} onFocus={() => setHover(k)} onBlur={() => setHover(null)}
                            onClick={() => setDay((cur) => (cur === k ? null : k))}
                            aria-label={`${k}: ${kinds.map((kd) => `${LABEL[kd]} ${hrs(d?.[kd] ?? 0)}`).join(', ')}`}>
                            <div className="flex h-[calc(100%-1.25rem)] w-full items-end justify-center gap-[2px] px-[1px]">
                              {kinds.map((kd) => {
                                const v = d?.[kd] ?? 0;
                                return <div key={kd} className="rounded-t-[4px]" style={{ width: kinds.length > 1 ? '40%' : '62%', maxWidth: 14, height: `${(v / chartMax) * 100}%`, minHeight: v > 0 ? 2 : 0, background: COLOR[kd] }} />;
                              })}
                            </div>
                            <span className={`h-5 pt-1 text-[10px] tabular-nums ${k === todayKey ? 'font-bold text-brand-700' : 'text-slate-400'}`}>{(i + 1) % 2 === 1 || daysIn <= 16 ? i + 1 : ''}</span>
                            {hover === k && (
                              <div className={`pointer-events-none absolute bottom-full z-20 mb-1 w-44 rounded-lg border border-slate-200 bg-white p-2 text-left text-xs shadow-lg ${i > daysIn - 6 ? 'right-0' : i < 5 ? 'left-0' : 'left-1/2 -translate-x-1/2'}`}>
                                <p className="mb-1 font-bold text-slate-800">{new Date(`${k}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })}</p>
                                {kinds.map((kd) => (
                                  <p key={kd} className="flex items-center justify-between gap-2 text-slate-600">
                                    <span className="flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: COLOR[kd] }} />{LABEL[kd]}</span>
                                    <b className="tabular-nums text-slate-800">{hrs(d?.[kd] ?? 0)}</b>
                                  </p>
                                ))}
                                <p className="mt-1 text-[10px] text-slate-400">Click to see each machine</p>
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* month calendar with each machine's hours */}
              <div className="grid grid-cols-7 gap-px bg-slate-200 rounded-xl overflow-hidden border border-slate-200">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div key={d} className="bg-slate-100 p-2 text-center text-xs font-bold text-slate-500 uppercase tracking-wider">{d}</div>
                ))}
                {Array.from({ length: firstDow }).map((_, i) => <div key={`e${i}`} className="bg-slate-50 min-h-[112px]" />)}
                {dayKeys.map((k, i) => {
                  const d = byDay.get(k);
                  const list = d ? [...d.machines.entries()].map(([name, v]) => ({ name, v: v[mainKind] })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v) : [];
                  const isToday = k === todayKey;
                  return (
                    <button key={k} type="button" onClick={() => setDay((cur) => (cur === k ? null : k))}
                      className={`min-h-[112px] p-2 text-left align-top transition-colors ${day === k ? 'bg-brand-50 ring-2 ring-inset ring-brand-400' : 'bg-white hover:bg-slate-50'}`}>
                      <div className="mb-1 flex items-center justify-between">
                        <span className={`flex h-6 w-6 items-center justify-center rounded-full text-sm font-semibold ${isToday ? 'bg-brand-600 text-white' : 'text-slate-700'}`}>{i + 1}</span>
                        {d && (d.actual > 0 || d.planned > 0) && (
                          <span className="text-right leading-tight">
                            {show !== 'planned' && <span className="block text-xs font-bold tabular-nums text-slate-800">{hrs(d.actual)}</span>}
                            {show !== 'actual' && <span className="block text-[10px] tabular-nums text-slate-500">{show === 'both' ? 'plan ' : ''}{hrs(d.planned)}</span>}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1">
                        {list.slice(0, 3).map((x) => (
                          <div key={x.name} title={`${x.name}: ${hrs(x.v)}`}>
                            <div className="flex justify-between gap-1 text-[10px] text-slate-600"><span className="truncate">{x.name}</span><span className="tabular-nums shrink-0">{h1(x.v)}h</span></div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100"><div className="h-1.5 rounded-full" style={{ width: `${Math.min(100, (x.v / 24) * 100)}%`, background: COLOR[mainKind] }} /></div>
                          </div>
                        ))}
                        {list.length > 3 && <p className="text-[10px] font-semibold text-brand-700">+{list.length - 3} more</p>}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-400">The small bars in each day are out of 24 hours. Actual hours come from the runs' start and end (a run past midnight counts on both days); planned hours from the planned slots.</p>
            </>
          )}
        </div>
      </div>

      {/* side: hours by machine (month, or the chosen day) */}
      <div className="w-80 bg-slate-50 p-5 flex-col hidden lg:flex">
        <div className="flex items-center gap-2 mb-1">
          <Cpu className="w-5 h-5 text-brand-600" />
          <h3 className="font-bold text-slate-800 tracking-wide">HOURS BY MACHINE</h3>
        </div>
        <p className="mb-4 flex items-center gap-2 text-xs text-slate-500">
          {day ? new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'short' }) : 'Whole month'}
          {day && <button onClick={() => setDay(null)} className="font-semibold text-brand-700 hover:underline">Show month</button>}
        </p>
        <div className="space-y-3 flex-1 overflow-y-auto pr-1">
          {panelRows.length === 0 ? (
            <p className="text-sm text-slate-500 text-center italic mt-10">No machine hours {day ? 'on this day' : 'this month'}.</p>
          ) : panelRows.map((r) => (
            <button key={r.name} type="button" onClick={() => setMachine((m) => (m === r.name ? '' : r.name))} title={machine === r.name ? 'Show all machines' : `Show only ${r.name}`}
              className={`w-full rounded-xl border bg-white p-3 text-left shadow-sm transition-all hover:border-brand-300 ${machine === r.name ? 'border-brand-400' : 'border-slate-200'}`}>
              <p className="mb-1.5 truncate text-sm font-semibold text-slate-800">{r.name}</p>
              {kinds.map((kd) => (
                <div key={kd} className="mb-1 flex items-center gap-2">
                  <div className="h-2 flex-1 rounded-full bg-slate-100"><div className="h-2 rounded-full" style={{ width: `${(r[kd] / panelMax) * 100}%`, background: COLOR[kd] }} /></div>
                  <span className="w-20 shrink-0 text-right text-[11px] tabular-nums text-slate-600">{kinds.length > 1 ? (kd === 'actual' ? 'Ran ' : 'Plan ') : ''}{hrs(r[kd])}</span>
                </div>
              ))}
            </button>
          ))}
          {sel && (
            <div className="pt-2">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">Men on this day</p>
              {[...sel.men.entries()].sort((a, b) => b[1][mainKind] - a[1][mainKind]).map(([name, v]) => (
                <p key={name} className="flex justify-between border-b border-slate-100 py-1 text-xs text-slate-700">
                  <span className="truncate">{name}</span><span className="tabular-nums">{hrs(v[mainKind])}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
