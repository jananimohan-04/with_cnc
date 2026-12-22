import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, Filter, FilterX, X } from 'lucide-react';
import {
  BLANK_VALUE, DATE_OPS, DATE_PERIODS, MONTHS, NUM_OPS, TEXT_OPS, applyRule, columnKind, dateOf, describeRule,
  type ColumnKind, type Condition, type DatePeriod, type Op, type Rule,
} from '@/lib/excelFilter';

/**
 * The Excel-style column menu used by every table in BI, made to work like Excel's AutoFilter:
 *  - Sort (A → Z / Smallest → Largest / Oldest → Newest and back)
 *  - Clear Filter From "<column>"
 *  - Text / Number / Date Filters: equals, begins with, contains, greater than, between, Top 10, above average,
 *    today, this month, last quarter ... and Custom Filter (two conditions with And / Or, * and ? wildcards)
 *  - Search, with "Select all search results" and "Add current selection to filter"
 *  - (Select All) and a tick box for every value; dates grouped by year and month
 *  - OK / Cancel: nothing changes until OK
 * Every rule ends up as the set of values it keeps, so the tables filter exactly as they did with ticked values.
 */

export type SortDirection = 'asc' | 'desc';

const NUM = /^[-+]?[₹$]?\s*[-+]?[\d,]+(\.\d+)?\s*%?$/;
const DMY = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ ,]+(\d{1,2}):(\d{2}))?/;
const NAMED_DATE = /^(\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})/;

/** A sortable key for a cell's text: a number for amounts / quantities / dates, otherwise the text itself. */
export function sortKeyOf(v: string): number | string {
  const t = v.trim();
  const plain = t.replace(/[₹$,\s]/g, '').replace(/%$/, '');
  if (NUM.test(t) && plain !== '' && !Number.isNaN(Number(plain))) return Number(plain);
  const d = DMY.exec(t);
  if (d) {
    const y = d[3].length === 2 ? 2000 + Number(d[3]) : Number(d[3]);
    return new Date(y, Number(d[2]) - 1, Number(d[1]), Number(d[4] ?? 0), Number(d[5] ?? 0)).getTime();
  }
  if (NAMED_DATE.test(t)) {
    const ms = Date.parse(t.replace(/(\d)(st|nd|rd|th)\b/, '$1'));
    if (!Number.isNaN(ms)) return ms;
  }
  return t.toLowerCase();
}

export function compareValues(a: string, b: string): number {
  const ka = sortKeyOf(a);
  const kb = sortKeyOf(b);
  if (typeof ka === 'number' && typeof kb === 'number') return ka - kb;
  if (typeof ka === 'number') return -1;
  if (typeof kb === 'number') return 1;
  return String(ka).localeCompare(String(kb), undefined, { numeric: true, sensitivity: 'base' });
}

/** True when most values in the list are numbers / dates (the sort buttons then read Low → High). */
export function isNumericList(values: string[]): boolean {
  const real = values.filter((v) => v && v !== BLANK);
  if (!real.length) return false;
  return real.filter((v) => typeof sortKeyOf(v) === 'number').length / real.length >= 0.7;
}

export const BLANK = BLANK_VALUE;

/** The rule behind a column's filter (per column title), so the menu can show "Custom filter: contains …" again. */
const rules = new Map<string, { rule: Rule; sig: string }>();
const sigOf = (s: Set<string>) => [...s].sort().join('\u0001');

type Panel = 'list' | 'filters' | 'custom' | 'top';

/** A tick box that can also show "some" (Excel's partly ticked state). */
function Tick({ on, some = false }: { on: boolean; some?: boolean }) {
  return (
    <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded border ${on || some ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white'}`}>
      {on ? <Check size={12} strokeWidth={3} /> : some ? <span className="h-0.5 w-2 rounded bg-white" /> : null}
    </span>
  );
}

export function ColumnFilterMenu({
  anchor,
  title,
  values,
  selected,
  multi = true,
  onChange,
  sortDir,
  onSort,
  onClose,
  search,
  onSearch,
  allLabel = 'All',
  extra,
}: {
  anchor: DOMRect;
  title: string;
  /** Every value in the column (already de-duplicated). */
  values: string[];
  /** The ticked values; null = everything (no filter). */
  selected: Set<string> | null;
  /** Tick several values (Excel style). When false, picking a value selects only it and closes the menu. */
  multi?: boolean;
  onChange: (next: Set<string> | null) => void;
  sortDir?: SortDirection | null;
  onSort?: (dir: SortDirection) => void;
  onClose: () => void;
  /** Controlled search text (when the column filters by typed text); otherwise the menu keeps its own. */
  search?: string;
  onSearch?: (text: string) => void;
  allLabel?: string;
  extra?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [ownQuery, setOwnQuery] = useState('');
  const query = search ?? ownQuery;
  const setQuery = onSearch ?? setOwnQuery;
  const liveSearch = Boolean(onSearch); // typing filters the table straight away (a text-search column)

  const kind: ColumnKind = useMemo(() => columnKind(values), [values]);
  const sorted = useMemo(() => {
    const real = values.filter((v) => v !== BLANK);
    real.sort(compareValues);
    return values.includes(BLANK) ? [...real, BLANK] : real;
  }, [values]);

  // what is ticked before OK (null = everything)
  const [draft, setDraft] = useState<Set<string> | null>(() => (selected ? new Set(selected) : null));
  const [panel, setPanel] = useState<Panel>('list');
  const [err, setErr] = useState('');
  // Excel's search: the found values come ticked; OK keeps only them, or adds them to the filter
  const [searchPick, setSearchPick] = useState<Set<string> | null>(null);
  const [addToCurrent, setAddToCurrent] = useState(false);
  // date groups that are open (year "2026", month "2026-11")
  const [open, setOpen] = useState<Set<string>>(new Set());
  // custom / top 10 forms
  const defaultOp: Op = 'eq';
  const [condA, setCondA] = useState<Condition>({ op: defaultOp, value: '' });
  const [condB, setCondB] = useState<Condition>({ op: defaultOp, value: '' });
  const [join, setJoin] = useState<'and' | 'or'>('and');
  const [top, setTop] = useState<{ which: 'top' | 'bottom'; count: number; by: 'items' | 'percent' }>({ which: 'top', count: 10, by: 'items' });

  const remembered = rules.get(title);
  const activeRule = remembered && selected && remembered.sig === sigOf(selected) ? remembered.rule : null;

  useEffect(() => {
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const scroll = (e: Event) => { if (box.current && e.target instanceof Node && box.current.contains(e.target)) return; onClose(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? sorted.filter((v) => words.every((w) => v.toLowerCase().includes(w))) : sorted;
  }, [sorted, query]);

  // a new search ticks everything it finds (Excel)
  const searching = !liveSearch && query.trim() !== '';
  useEffect(() => { setSearchPick(searching ? new Set(shown) : null); }, [searching, shown]);

  const width = 360;
  const left = Math.min(Math.max(12, anchor.left), window.innerWidth - width - 16);
  // Open where there is more room and never run off the screen: only the value list scrolls,
  // so the title, search and buttons stay in view however low the column header sits.
  const spaceBelow = window.innerHeight - anchor.bottom - 12;
  const spaceAbove = anchor.top - 12;
  const openUp = spaceBelow < 520 && spaceAbove > spaceBelow;
  const pos = openUp ? { bottom: window.innerHeight - anchor.top + 4 } : { top: anchor.bottom + 4 };
  const maxHeight = Math.max(260, (openUp ? spaceAbove : spaceBelow) - 4);

  // ---------------------------------------------------------------- ticking
  const isOn = (v: string) => (searching ? !!searchPick?.has(v) : draft === null || draft.has(v));
  const setMany = (vs: string[], on: boolean) => {
    if (searching) {
      setSearchPick((prev) => { const n = new Set(prev ?? []); vs.forEach((v) => (on ? n.add(v) : n.delete(v))); return n; });
      return;
    }
    setDraft((prev) => {
      const n = new Set(prev ?? values);
      vs.forEach((v) => (on ? n.add(v) : n.delete(v)));
      return n.size === values.length ? null : n;
    });
  };
  const groupState = (vs: string[]) => {
    const c = vs.filter(isOn).length;
    return { on: c === vs.length && c > 0, some: c > 0 && c < vs.length };
  };

  // single-pick columns (a page filter that takes one value) keep the old click-to-pick
  const pickOne = (v: string) => { onChange(new Set([v])); onClose(); };

  const result = (): Set<string> | null => {
    if (searching) {
      const found = searchPick ?? new Set<string>();
      if (!addToCurrent) return found;
      if (draft === null) return null;
      return new Set([...draft, ...found]);
    }
    return draft;
  };
  const out = result();
  const nothing = out !== null && out.size === 0;

  const apply = (next: Set<string> | null) => {
    const norm = next && next.size < values.length ? next : null;
    if (!norm) rules.delete(title);
    onChange(norm);
    onClose();
  };
  const ok = () => {
    if (nothing) return;
    rules.delete(title);
    apply(out);
  };
  const clearFilter = () => { rules.delete(title); if (onSearch) onSearch(''); onChange(null); onClose(); };
  const filtered = selected != null || (liveSearch && query.trim() !== '');

  const runRule = (rule: Rule) => {
    const keep = applyRule(rule, values, kind);
    if (!keep.size) { setErr('No values in this column match. Nothing was changed.'); return; }
    const norm = keep.size < values.length ? keep : null;
    if (norm) rules.set(title, { rule, sig: sigOf(norm) }); else rules.delete(title);
    onChange(norm);
    onClose();
  };

  const openCustom = (a: Op, b?: Op) => {
    setErr('');
    setCondA({ op: a, value: '' });
    setCondB({ op: b ?? a, value: '' });
    setJoin('and');
    setPanel('custom');
  };

  // ---------------------------------------------------------------- pieces
  const row = 'w-full text-left px-2 py-1.5 text-sm rounded-lg flex items-center gap-2 hover:bg-slate-50 transition-colors';
  const menuItem = 'w-full text-left px-3 py-1.5 text-sm rounded-lg hover:bg-blue-50 hover:text-blue-700 text-slate-700';
  const kindWord = kind === 'date' ? 'Date' : kind === 'number' ? 'Number' : 'Text';
  const sortLabel = (d: SortDirection) =>
    kind === 'date' ? (d === 'asc' ? 'Oldest → Newest' : 'Newest → Oldest')
      : kind === 'number' ? (d === 'asc' ? 'Smallest → Largest' : 'Largest → Smallest')
        : d === 'asc' ? 'A → Z' : 'Z → A';

  const valueRow = (v: string, label = v, indent = 0) => (
    <button key={v} type="button" onClick={() => (multi ? setMany([v], !isOn(v)) : pickOne(v))} className={`${row} text-slate-700`} style={{ paddingLeft: 8 + indent * 18 }} title={v}>
      {multi ? <Tick on={isOn(v)} /> : null}
      <span className="truncate">{label}</span>
      {!multi && selected?.has(v) ? <Check size={15} className="ml-auto shrink-0 text-blue-600" /> : null}
    </button>
  );

  // dates: Year ▸ Month ▸ values, as Excel groups them
  const dateTree = useMemo(() => {
    if (kind !== 'date') return null;
    const years = new Map<number, Map<number, string[]>>();
    const rest: string[] = [];
    for (const v of sorted) {
      const d = v === BLANK ? null : dateOf(v);
      if (!d) { rest.push(v); continue; }
      const y = years.get(d.getFullYear()) ?? new Map<number, string[]>();
      const m = y.get(d.getMonth()) ?? [];
      m.push(v); y.set(d.getMonth(), m); years.set(d.getFullYear(), y);
    }
    return { years: [...years.entries()].sort((a, b) => b[0] - a[0]), rest };
  }, [kind, sorted]);
  const toggleOpen = (k: string) => setOpen((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const listBody = () => {
    if (!shown.length) return <div className="px-3 py-2 italic text-slate-400">No matching values</div>;
    if (dateTree && !query.trim() && multi) {
      return (
        <>
          {dateTree.years.map(([y, months]) => {
            const all = [...months.values()].flat();
            const st = groupState(all);
            const yk = String(y);
            return (
              <div key={yk}>
                <div className="flex items-center">
                  <button type="button" onClick={() => toggleOpen(yk)} className="grid size-6 shrink-0 place-items-center rounded text-slate-500 hover:bg-slate-100" aria-label={open.has(yk) ? 'Collapse' : 'Expand'}>
                    {open.has(yk) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                  <button type="button" onClick={() => setMany(all, !st.on)} className={`${row} flex-1 font-semibold text-slate-800`}>
                    <Tick on={st.on} some={st.some} /><span>{y}</span>
                  </button>
                </div>
                {open.has(yk) && [...months.entries()].sort((a, b) => a[0] - b[0]).map(([m, list]) => {
                  const mk = `${y}-${m}`;
                  const ms = groupState(list);
                  return (
                    <div key={mk} className="pl-5">
                      <div className="flex items-center">
                        <button type="button" onClick={() => toggleOpen(mk)} className="grid size-6 shrink-0 place-items-center rounded text-slate-500 hover:bg-slate-100" aria-label={open.has(mk) ? 'Collapse' : 'Expand'}>
                          {open.has(mk) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>
                        <button type="button" onClick={() => setMany(list, !ms.on)} className={`${row} flex-1 text-slate-700`}>
                          <Tick on={ms.on} some={ms.some} /><span>{MONTHS[m]}</span><span className="ml-auto text-[11px] text-slate-400">{list.length}</span>
                        </button>
                      </div>
                      {open.has(mk) && <div className="pl-6">{list.map((v) => valueRow(v))}</div>}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {dateTree.rest.map((v) => valueRow(v))}
        </>
      );
    }
    return shown.map((v) => valueRow(v));
  };

  const allState = searching
    ? { on: (searchPick?.size ?? 0) === shown.length && shown.length > 0, some: (searchPick?.size ?? 0) > 0 && (searchPick?.size ?? 0) < shown.length }
    : { on: draft === null, some: draft !== null && draft.size > 0 };

  const opsFor = kind === 'date' ? DATE_OPS : kind === 'number' ? NUM_OPS : TEXT_OPS;
  const condRow = (c: Condition, set: (c: Condition) => void, id: string) => (
    <div className="flex gap-1.5">
      <select value={c.op} onChange={(e) => set({ ...c, op: e.target.value as Op })} className="h-9 w-[46%] rounded-lg border border-slate-300 bg-white px-1.5 text-sm" aria-label="Condition">
        {opsFor.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
        {kind !== 'text' && TEXT_OPS.filter((o) => !['eq', 'ne'].includes(o.op)).map((o) => <option key={`t-${o.op}`} value={o.op}>{o.label}</option>)}
      </select>
      {kind === 'date' ? (
        <input type="date" value={/^\d{4}-\d{2}-\d{2}$/.test(c.value) ? c.value : ''} onChange={(e) => set({ ...c, value: e.target.value })}
          className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 px-2 text-sm" aria-label="Date" />
      ) : (
        <>
          <input list={id} value={c.value} onChange={(e) => set({ ...c, value: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') runCustom(); }}
            className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 px-2 text-sm" aria-label="Value" placeholder={kind === 'number' ? 'Number' : 'Text'} />
          <datalist id={id}>{sorted.filter((v) => v !== BLANK).slice(0, 300).map((v) => <option key={v} value={v} />)}</datalist>
        </>
      )}
    </div>
  );
  function runCustom() {
    setErr('');
    if (!condA.value.trim() && condA.op !== 'eq' && condA.op !== 'ne') { setErr('Enter a value for the first condition.'); return; }
    runRule({ type: 'custom', a: condA, join, b: condB });
  }

  const back = (
    <button type="button" onClick={() => { setErr(''); setPanel(panel === 'filters' ? 'list' : 'filters'); }} className="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline">
      <ChevronLeft size={14} /> Back
    </button>
  );

  return createPortal(
    <div
      ref={box}
      style={{ left, width, maxHeight, ...pos }}
      className="no-glass fixed z-[9999] flex flex-col bg-white border border-slate-200 rounded-2xl shadow-2xl p-3 text-sm"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="shrink-0 flex items-center justify-between pb-2 mb-2 border-b border-slate-100 text-sm font-bold text-slate-700 uppercase tracking-wider">
        <span className="truncate">{title}</span>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 p-0.5 rounded" title="Close">
          <X size={16} />
        </button>
      </div>

      {panel === 'list' && (
        <>
          {onSort && (
            <div className="shrink-0 mb-2 grid grid-cols-2 gap-1.5">
              {(['asc', 'desc'] as const).map((d) => (
                <button key={d} type="button" onClick={() => { onSort(d); onClose(); }} title={`Sort ${d === 'asc' ? 'ascending' : 'descending'}`}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors ${sortDir === d ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                  {d === 'asc' ? <ArrowUp size={14} className="shrink-0" /> : <ArrowDown size={14} className="shrink-0" />}
                  <span className="truncate">{sortLabel(d)}</span>
                  {sortDir === d && <Check size={13} className="shrink-0" />}
                </button>
              ))}
            </div>
          )}

          <div className="shrink-0 mb-2 space-y-0.5 border-b border-slate-100 pb-2">
            <button type="button" disabled={!filtered} onClick={clearFilter} className={`${row} text-slate-700 disabled:cursor-default disabled:text-slate-300 disabled:hover:bg-transparent`}>
              <FilterX size={15} className="shrink-0" /><span className="truncate">Clear Filter From "{title}"</span>
            </button>
            <button type="button" onClick={() => { setErr(''); setPanel('filters'); }} className={`${row} text-slate-700`}>
              <Filter size={15} className={`shrink-0 ${activeRule ? 'text-blue-600' : ''}`} />
              <span className="min-w-0 flex-1 truncate">
                {kindWord} Filters
                {activeRule ? <span className="ml-1 font-semibold text-blue-700">· {describeRule(activeRule, kind)}</span> : null}
              </span>
              <ChevronRight size={15} className="shrink-0 text-slate-400" />
            </button>
          </div>

          <div className="shrink-0 mb-1.5 px-0.5">
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !liveSearch && multi && !nothing) ok(); }}
              placeholder={`Search ${title.toLowerCase()}...`}
              className="w-full text-sm px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white text-slate-800"
            />
          </div>

          <div className="min-h-[120px] flex-1 overflow-y-auto rounded-lg border border-slate-100 p-1">
            {multi ? (
              <>
                <button type="button" onClick={() => {
                  if (searching) setSearchPick(allState.on ? new Set() : new Set(shown));
                  else setDraft(draft === null ? new Set() : null);
                }} className={`${row} font-semibold text-slate-800`}>
                  <Tick on={allState.on} some={allState.some} />
                  <span>{searching ? '(Select All Search Results)' : `(Select All)${allLabel !== 'All' ? ` · ${allLabel}` : ''}`}</span>
                </button>
                {searching && (
                  <button type="button" onClick={() => setAddToCurrent((x) => !x)} className={`${row} text-slate-700`}>
                    <Tick on={addToCurrent} /><span>Add current selection to filter</span>
                  </button>
                )}
              </>
            ) : (
              <button type="button" onClick={() => { onChange(null); if (onSearch) onSearch(''); onClose(); }} className={`${row} justify-between ${selected == null && !(liveSearch && query) ? 'font-bold text-blue-600 bg-blue-50/70' : 'text-slate-700'}`}>
                <span>{allLabel}</span>
                {selected == null && !(liveSearch && query) && <Check size={15} className="shrink-0 text-blue-600" />}
              </button>
            )}
            {listBody()}
          </div>

          {extra && <div className="shrink-0">{extra}</div>}

          {multi && (
            <div className="shrink-0 mt-2 flex items-center justify-end gap-2">
              {nothing && <span className="mr-auto text-[11px] text-rose-600">Tick at least one value</span>}
              <button type="button" onClick={ok} disabled={nothing} className="h-8 min-w-[72px] rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">OK</button>
              <button type="button" onClick={onClose} className="h-8 min-w-[72px] rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
            </div>
          )}
        </>
      )}

      {panel === 'filters' && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {back}
          <p className="mb-1 px-1 text-xs font-bold uppercase tracking-wide text-slate-500">{kindWord} Filters</p>
          {kind === 'text' && (
            <>
              <button type="button" className={menuItem} onClick={() => openCustom('eq')}>Equals…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('ne')}>Does Not Equal…</button>
              <div className="my-1 border-t border-slate-100" />
              <button type="button" className={menuItem} onClick={() => openCustom('begins')}>Begins With…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('ends')}>Ends With…</button>
              <div className="my-1 border-t border-slate-100" />
              <button type="button" className={menuItem} onClick={() => openCustom('contains')}>Contains…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('not_contains')}>Does Not Contain…</button>
            </>
          )}
          {kind === 'number' && (
            <>
              <button type="button" className={menuItem} onClick={() => openCustom('eq')}>Equals…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('ne')}>Does Not Equal…</button>
              <div className="my-1 border-t border-slate-100" />
              <button type="button" className={menuItem} onClick={() => openCustom('gt')}>Greater Than…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('ge')}>Greater Than Or Equal To…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('lt')}>Less Than…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('le')}>Less Than Or Equal To…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('ge', 'le')}>Between…</button>
              <div className="my-1 border-t border-slate-100" />
              <button type="button" className={menuItem} onClick={() => { setErr(''); setPanel('top'); }}>Top 10…</button>
              <button type="button" className={menuItem} onClick={() => runRule({ type: 'average', which: 'above' })}>Above Average</button>
              <button type="button" className={menuItem} onClick={() => runRule({ type: 'average', which: 'below' })}>Below Average</button>
            </>
          )}
          {kind === 'date' && (
            <>
              <button type="button" className={menuItem} onClick={() => openCustom('eq')}>Equals…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('before')}>Before…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('after')}>After…</button>
              <button type="button" className={menuItem} onClick={() => openCustom('on_after', 'on_before')}>Between…</button>
              {DATE_PERIODS.map((group, gi) => (
                <div key={gi}>
                  <div className="my-1 border-t border-slate-100" />
                  {group.map((p) => <button key={p.key} type="button" className={menuItem} onClick={() => runRule({ type: 'period', period: p.key })}>{p.label}</button>)}
                </div>
              ))}
              <div className="my-1 border-t border-slate-100" />
              <p className="px-3 pb-1 pt-0.5 text-xs font-semibold text-slate-500">All Dates in the Period</p>
              <div className="grid grid-cols-4 gap-1 px-2">
                {[1, 2, 3, 4].map((q) => (
                  <button key={q} type="button" onClick={() => runRule({ type: 'period', period: `q${q}` as DatePeriod })} className="rounded-md border border-slate-200 py-1 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50">Q{q}</button>
                ))}
                {MONTHS.map((m, i) => (
                  <button key={m} type="button" onClick={() => runRule({ type: 'period', period: `m${i}` as DatePeriod })} className="rounded-md border border-slate-200 py-1 text-xs text-slate-700 hover:border-blue-300 hover:bg-blue-50">{m.slice(0, 3)}</button>
                ))}
              </div>
            </>
          )}
          <div className="my-1 border-t border-slate-100" />
          <button type="button" className={`${menuItem} font-semibold`} onClick={() => openCustom(kind === 'text' ? 'contains' : kind === 'number' ? 'ge' : 'on_after')}>Custom Filter…</button>
          {err && <p className="mt-2 px-1 text-xs font-semibold text-rose-600">{err}</p>}
        </div>
      )}

      {panel === 'custom' && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {back}
          <p className="mb-0.5 text-sm font-bold text-slate-800">Custom AutoFilter</p>
          <p className="mb-2 text-xs text-slate-500">Show rows where <b className="text-slate-700">{title}</b>:</p>
          <div className="space-y-2">
            {condRow(condA, setCondA, 'cf-a')}
            <div className="flex items-center gap-4 px-1 text-sm">
              {(['and', 'or'] as const).map((j) => (
                <label key={j} className="flex cursor-pointer items-center gap-1.5">
                  <input type="radio" name="cf-join" checked={join === j} onChange={() => setJoin(j)} /> {j === 'and' ? 'And' : 'Or'}
                </label>
              ))}
            </div>
            {condRow(condB, setCondB, 'cf-b')}
          </div>
          {kind !== 'date' && <p className="mt-2 text-[11px] text-slate-500">Use ? for any single character and * for any series of characters.</p>}
          {err && <p className="mt-2 text-xs font-semibold text-rose-600">{err}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={runCustom} className="h-8 min-w-[72px] rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700">OK</button>
            <button type="button" onClick={onClose} className="h-8 min-w-[72px] rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          </div>
        </div>
      )}

      {panel === 'top' && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {back}
          <p className="mb-2 text-sm font-bold text-slate-800">Top 10 AutoFilter</p>
          <div className="flex gap-1.5">
            <select value={top.which} onChange={(e) => setTop({ ...top, which: e.target.value as 'top' | 'bottom' })} className="h-9 rounded-lg border border-slate-300 px-1.5 text-sm" aria-label="Top or bottom">
              <option value="top">Top</option><option value="bottom">Bottom</option>
            </select>
            <input type="number" min={1} max={top.by === 'percent' ? 100 : 500} value={top.count} onChange={(e) => setTop({ ...top, count: Number(e.target.value) || 1 })}
              className="h-9 w-20 rounded-lg border border-slate-300 px-2 text-sm" aria-label="How many" />
            <select value={top.by} onChange={(e) => setTop({ ...top, by: e.target.value as 'items' | 'percent' })} className="h-9 flex-1 rounded-lg border border-slate-300 px-1.5 text-sm" aria-label="Items or percent">
              <option value="items">Items</option><option value="percent">Percent</option>
            </select>
          </div>
          {err && <p className="mt-2 text-xs font-semibold text-rose-600">{err}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => runRule({ type: 'top', ...top })} className="h-8 min-w-[72px] rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700">OK</button>
            <button type="button" onClick={onClose} className="h-8 min-w-[72px] rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
