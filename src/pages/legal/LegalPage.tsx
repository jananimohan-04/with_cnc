// The four Legal pages: agreements, documents and licences, due dates, cases and notices.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ListPlus, Loader2, Paperclip, Pencil, Plus, Search, Trash2, Undo2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Modal } from '@/components/ui/Modal';
import { addDueDates, deleteLegal, LEGAL_AREAS, listLegal, markDue, type LegalRecord } from '@/lib/legal';
import { daysLeft, dueLines, leftText, nextDue, showDate, urgencyOf, USUAL_FILINGS, type DueLine, type LegalArea, type LegalRow } from '@/lib/legalDates';
import { errorText, field, LegalForm, primary, secondary } from './LegalForm';

const pick = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-brand-500 focus:outline-none';
const th = 'whitespace-nowrap px-3 py-2 text-left text-xs font-semibold text-slate-600';
const td = 'px-3 py-2 align-middle text-sm text-slate-700';
const icon = 'rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800';
const AREAS = Object.keys(LEGAL_AREAS) as LegalArea[];

const STATUS: Record<string, string> = {
  Draft: 'bg-slate-100 text-slate-700', Sent: 'bg-sky-50 text-sky-800', Signed: 'bg-emerald-50 text-emerald-800', Ended: 'bg-slate-100 text-slate-500',
  Open: 'bg-red-50 text-red-700', Replied: 'bg-sky-50 text-sky-800', 'In court': 'bg-amber-50 text-amber-800', Closed: 'bg-slate-100 text-slate-500',
};
const LEFT = { past: 'text-red-700 font-semibold', soon: 'text-amber-700 font-semibold', later: 'text-slate-500' };

/** A date with how long is left; closed records show the date only. */
function Until({ date, quiet }: { date: unknown; quiet?: boolean }) {
  if (typeof date !== 'string' || !date) return null;
  const days = daysLeft(date);
  return (
    <span className="whitespace-nowrap">{showDate(date)}
      {!quiet && <span className={`ml-1.5 text-xs ${LEFT[urgencyOf(days)]}`}>{leftText(days)}</span>}
    </span>
  );
}

export function LegalPage({ area }: { area: LegalArea }) {
  const def = LEGAL_AREAS[area];
  const { company, profile, canDo, canView } = useAuth();
  const companyId = company?.id ?? profile?.active_company_id ?? profile?.company_id ?? null;
  const may = { create: canDo(def.module, 'create'), edit: canDo(def.module, 'edit'), remove: canDo(def.module, 'delete') };
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<LegalRecord[]>([]);
  const [others, setOthers] = useState<Partial<Record<LegalArea, LegalRow[]>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [show, setShow] = useState(area === 'due-dates' ? 'todo' : '');
  const [form, setForm] = useState<{ record: LegalRecord | null } | null>(null);
  const [deleting, setDeleting] = useState<LegalRecord | null>(null);
  const [usual, setUsual] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // the other Legal pages a person may see also bring their dates to Due Dates
  const seen = area === 'due-dates' ? AREAS.filter((a) => a !== area && canView(LEGAL_AREAS[a].module)).join() : '';
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!companyId) return;
    const mine = ++seq.current;
    try {
      const extra = seen ? (seen.split(',') as LegalArea[]) : [];
      const [own, ...rest] = await Promise.all([listLegal(companyId, area), ...extra.map((a) => listLegal(companyId, a))]);
      if (mine !== seq.current) return;
      setRows(own); setOthers(Object.fromEntries(extra.map((a, i) => [a, rest[i]]))); setError(null);
    } catch (e) { if (mine === seq.current) { setRows([]); setOthers({}); setError(errorText(e)); } }
    if (mine === seq.current) setLoading(false);
  }, [companyId, area, seen]);
  useEffect(() => { setLoading(true); void load(); }, [load]);

  // a line on Due Dates opens its agreement, document or case here
  const wanted = params.get('open');
  useEffect(() => {
    if (!wanted || loading) return;
    const r = rows.find((x) => x.id === wanted);
    if (r) setForm({ record: r });
    setParams((p) => { p.delete('open'); return p; }, { replace: true });
  }, [wanted, loading, rows, setParams]);

  const q = search.trim().toLowerCase();
  const hit = (r: LegalRow) => !q || def.fields.some((f) => String(r[f.key] ?? '').toLowerCase().includes(q));
  const list = useMemo(() => rows.filter((r) => hit(r) && (!kind || r.kind === kind) && (!show || r.status === show)), [rows, q, kind, show]); // eslint-disable-line react-hooks/exhaustive-deps
  const lines = useMemo(() => (area === 'due-dates' ? dueLines({ ...others, 'due-dates': rows }) : []), [area, others, rows]);
  const dueList = useMemo(() => {
    const l = lines.filter((x) => (!q || `${x.name} ${x.what} ${LEGAL_AREAS[x.area].title}`.toLowerCase().includes(q)) && (!kind || x.what === kind)
      && (show === 'todo' ? !x.done_on : show === 'done' ? !!x.done_on : true));
    return show === 'done' ? [...l].reverse() : l;
  }, [lines, q, kind, show]);
  const open = lines.filter((x) => !x.done_on);
  const late = open.filter((x) => daysLeft(x.date) < 0).length;
  const soon = open.filter((x) => urgencyOf(daysLeft(x.date)) === 'soon').length;
  const kinds = [...new Set(area === 'due-dates' ? lines.map((x) => x.what) : rows.map((r) => String(r.kind ?? '')))].filter(Boolean).sort();
  const statuses = def.fields.find((f) => f.key === 'status')?.options ?? [];

  async function done(l: DueLine, on: boolean) {
    setBusy(l.key); setError(null); setNote(null);
    try {
      const next = await markDue(l.id, on);
      setNote(on ? `${l.name} is done.${next ? ` The next one is on ${showDate(next)}.` : ''}` : `${l.name} is back in the list.`);
      await load();
    } catch (e) { setError(errorText(e)); }
    setBusy(null);
  }

  if (!companyId) return <div className="p-6 text-sm text-slate-500">Choose a company first.</div>;

  const actions = (r: LegalRecord) => (
    <span className="flex justify-end gap-0.5">
      {may.edit && <button type="button" className={icon} title="Edit" aria-label={`Edit ${r.name}`} onClick={(e) => { e.stopPropagation(); setForm({ record: r }); }}><Pencil size={15} /></button>}
      {may.remove && <button type="button" className={`${icon} hover:text-red-600`} title="Delete" aria-label={`Delete ${r.name}`} onClick={(e) => { e.stopPropagation(); setDeleting(r); }}><Trash2 size={15} /></button>}
    </span>
  );
  const clip = (r: LegalRecord) => r.files.length > 0 && <span className="inline-flex items-center gap-0.5 text-xs text-slate-500" title={`${r.files.length} file${r.files.length === 1 ? '' : 's'}`}><Paperclip size={13} />{r.files.length}</span>;
  const openButton = (r: LegalRecord) => <button type="button" className="text-left font-medium text-slate-900 hover:text-brand-700 hover:underline" onClick={() => setForm({ record: r })}>{r.name}</button>;
  const shownCount = area === 'due-dates' ? dueList.length : list.length;
  const total = area === 'due-dates' ? lines.length : rows.length;

  return (
    <div className="space-y-3 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        <h1 className="text-xl font-bold text-slate-800">{def.title}</h1>
        {late > 0 && <span className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700">{late} late</span>}
        {soon > 0 && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">{soon} in 30 days</span>}
        <label className="relative min-w-[180px] flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-slate-400" />
          <input className={`${field} pl-9`} placeholder="Search…" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <select className={pick} aria-label="Filter by type" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All types</option>
          {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        {area === 'due-dates' ? (
          <select className={pick} aria-label="Filter by state" value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="todo">To do</option><option value="done">Done</option><option value="">To do and done</option>
          </select>
        ) : statuses.length > 0 && (
          <select className={pick} aria-label="Filter by status" value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="">All statuses</option>
            {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        {may.create && area === 'due-dates' && <button type="button" className={secondary} disabled={!!error && !rows.length} onClick={() => setUsual(true)}><ListPlus size={16} />Usual filings</button>}
        {may.create && <button type="button" className={primary} disabled={!!error && !rows.length} onClick={() => setForm({ record: null })}><Plus size={16} />New {def.one}</button>}
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {note && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{note}</p>}

      {loading ? <div className="flex justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div>
        : shownCount === 0 ? (!error && (
          <div className="rounded-xl border border-dashed border-slate-300 px-4 py-12 text-center text-sm text-slate-500">
            {total === 0 ? def.empty : area === 'due-dates' && show === 'todo' && !q && !kind ? 'Nothing to do. Every due date is done.' : 'Nothing matches the search and filters.'}
          </div>
        )) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            {area === 'due-dates' ? (
              <table className="w-full min-w-[640px]">
                <thead className="border-b border-slate-200 bg-slate-50"><tr>
                  <th className={th}>Due date</th><th className={th}>What</th><th className={th}>Type</th><th className={th}>Repeats</th><th className={th} aria-label="Actions" />
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {dueList.map((l) => {
                    const r = l.row as LegalRecord;
                    const own = l.area === 'due-dates';
                    return (
                      <tr key={l.key} data-due={l.name} className="hover:bg-slate-50">
                        <td className={td}>{l.done_on ? <span className="whitespace-nowrap">{showDate(l.date)}<span className="ml-1.5 text-xs text-emerald-700">Done {showDate(l.done_on)}</span></span> : <Until date={l.date} />}</td>
                        <td className={td}><span className="flex items-center gap-2">{own ? openButton(r)
                          : <Link className="font-medium text-slate-900 hover:text-brand-700 hover:underline" to={`/legal/${l.area}?open=${l.id}`}>{l.name}</Link>}{clip(r)}</span></td>
                        <td className={td}>{l.what}</td>
                        <td className={td}>{own && r.repeat_every !== 'None' ? String(r.repeat_every) : ''}</td>
                        <td className={`${td} text-right`}><span className="flex items-center justify-end gap-1">
                          {own && may.edit && (l.done_on
                            ? <button type="button" className={icon} title="Not done" aria-label={`${l.name} not done`} disabled={!!busy} onClick={() => void done(l, false)}><Undo2 size={15} /></button>
                            : <button type="button" className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-emerald-200 px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50" disabled={!!busy} onClick={() => void done(l, true)}>{busy === l.key ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}Done</button>)}
                          {own && actions(r)}
                        </span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <table className="w-full min-w-[760px]">
                <thead className="border-b border-slate-200 bg-slate-50"><tr>
                  <th className={th}>Name</th>
                  {def.columns.map((c) => <th key={c.key} className={`${th} ${c.kind === 'money' ? 'text-right' : ''}`}>{c.label}</th>)}
                  <th className={th} aria-label="Actions" />
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {list.map((r) => {
                    const over = r.status === 'Ended' || r.status === 'Closed';
                    return (
                      <tr key={r.id} data-legal={r.name} className="hover:bg-slate-50">
                        <td className={td}><span className="flex items-center gap-2">{openButton(r)}{clip(r)}</span></td>
                        {def.columns.map((c) => {
                          const v = r[c.key];
                          return (
                            <td key={c.key} className={`${td} ${c.kind === 'money' ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>
                              {c.kind === 'status' ? <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[String(v)] ?? ''}`}>{String(v ?? '')}</span>
                                : c.kind === 'until' ? <Until date={v} quiet={over || (c.key === 'reply_by' && r.status !== 'Open')} />
                                : c.kind === 'date' ? <span className="whitespace-nowrap">{showDate(v)}</span>
                                : c.kind === 'money' ? (v == null ? '' : `₹${Number(v).toLocaleString('en-IN')}`)
                                : String(v ?? '')}
                            </td>
                          );
                        })}
                        <td className={td}>{actions(r)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

      {form && (
        <LegalForm area={area} companyId={companyId} record={form.record} canEdit={form.record ? may.edit : may.create}
          onClose={() => setForm(null)} onSaved={() => { setForm(null); void load(); }} onChanged={() => void load()} />
      )}
      {deleting && <DeleteModal area={area} record={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); void load(); }} />}
      {usual && <UsualFilings companyId={companyId} have={open.filter((l) => l.area === 'due-dates').map((l) => l.name)} onClose={() => setUsual(false)} onDone={() => { setUsual(false); void load(); }} />}
    </div>
  );
}

function DeleteModal({ area, record, onClose, onDone }: { area: LegalArea; record: LegalRecord; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = record.files.length;
  return (
    <Modal open onClose={onClose} title={`Delete ${record.name}?`} size="sm"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className={`${primary} !bg-red-600 hover:!bg-red-700`} disabled={busy}
            onClick={() => { setBusy(true); deleteLegal(area, record).then(onDone).catch((e) => { setError(errorText(e)); setBusy(false); }); }}>{busy && <Loader2 size={16} className="animate-spin" />}Delete</button>
        </div>
      )}>
      <p className="text-sm text-slate-600">
        {n ? `The record and its ${n} file${n === 1 ? '' : 's'} are deleted for good.` : 'The record is deleted for good.'}
        {area === 'due-dates' && record.repeat_every !== 'None' && !record.done_on && ' It also stops repeating.'}
      </p>
      {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </Modal>
  );
}

function UsualFilings({ companyId, have, onClose, onDone }: { companyId: string; have: string[]; onClose: () => void; onDone: () => void }) {
  const [on, setOn] = useState<string[]>(() => USUAL_FILINGS.filter((f) => !have.includes(f.name) && f.repeat_every === 'Monthly').map((f) => f.name));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function add() {
    setBusy(true); setError(null);
    try {
      await addDueDates(companyId, USUAL_FILINGS.filter((f) => on.includes(f.name)).map((f) => ({ name: f.name, kind: f.kind, due_date: nextDue(f), repeat_every: f.repeat_every })));
      onDone();
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="Add usual filings" size="md"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className={primary} disabled={busy || !on.length} onClick={() => void add()}>{busy && <Loader2 size={16} className="animate-spin" />}Add {on.length || ''}</button>
        </div>
      )}>
      <p className="mb-2 text-sm text-slate-600">These are the usual dates. Check with your accountant which ones your company needs; you can change any date later.</p>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
        {USUAL_FILINGS.map((f) => {
          const there = have.includes(f.name);
          return (
            <li key={f.name}>
              <label className={`flex items-center gap-3 px-3 py-2 text-sm ${there ? 'text-slate-400' : 'cursor-pointer text-slate-700'}`}>
                <input type="checkbox" className="h-4 w-4 accent-brand-600" disabled={there} checked={on.includes(f.name)} onChange={(e) => setOn((p) => (e.target.checked ? [...p, f.name] : p.filter((x) => x !== f.name)))} />
                <span className="flex-1 font-medium">{f.name}</span>
                <span className="text-xs text-slate-500">{there ? 'Already in the list' : `${f.repeat_every}, next on ${showDate(nextDue(f))}`}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    </Modal>
  );
}
