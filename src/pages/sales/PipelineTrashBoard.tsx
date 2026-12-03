// Sales Pipeline → Trash: everything deleted from the Kanban board or a stage list, shown in the same columns and
// colours as the board, view only. Each card can be viewed, restored or deleted for good; the whole Trash can be
// emptied, and items can be deleted for good automatically after a number of days.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Eye, RotateCcw, Trash2, Search, Clock } from 'lucide-react';
import { MODULE_THEMES } from '@/lib/pageThemes';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Card';
import {
  type TrashItem, listTrash, restoreFromTrash, deleteForever, getRetentionDays, saveRetentionDays,
  purgeExpiredTrash, TRASH_MIGRATION,
} from './pipelineTrash';

const STAGES = ['Enquiry', 'Quotation', 'Sales Order', 'Inward', 'Finished Goods', 'DC', 'Invoice'] as const;
const RETENTION_CHOICES: { v: number | null; l: string }[] = [
  { v: null, l: 'Never (keep until deleted)' }, { v: 1, l: '1 day' }, { v: 7, l: '7 days' }, { v: 15, l: '15 days' },
  { v: 30, l: '30 days' }, { v: 60, l: '60 days' }, { v: 90, l: '90 days' }, { v: 180, l: '180 days' }, { v: 365, l: '1 year' },
];

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const daysLeft = (iso: string, keep: number | null) => {
  if (!keep) return null;
  const left = Math.ceil((new Date(iso).getTime() + keep * 86400000 - Date.now()) / 86400000);
  return Math.max(0, left);
};
const LABELS: Record<string, string> = {
  delivery_no: 'DC No', invoice_no: 'Invoice No', order_no: 'Order No', quote_no: 'Quotation No', enquiry_no: 'Enquiry No',
  lead_no: 'Ref No', inward_no: 'Inward No', wo_no: 'WO No', customer_name: 'Company', part_name: 'Product / Part',
  quantity: 'Quantity', dispatch_qty: 'Dispatch Qty', amount: 'Amount', status: 'Status', po_no: 'PO No',
  delivery_date: 'DC Date', invoice_date: 'Invoice Date', order_date: 'Order Date', created_at: 'Created', invoice_type: 'Type',
};
const HIDDEN = new Set(['id', 'company_id', 'search_vector', 'signature', 'receiver_signature', 'sender_signature', 'auth_signature', 'customer_signature']);
const show = (v: any) => (v == null || v === '' ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function PipelineTrashBoard({ onBack, onChanged, canManage, canSettings, companyId, userName }: {
  onBack: () => void;
  /** Something was restored: the board reloads. */
  onChanged: () => void;
  /** May restore / delete for good this kind of card (the module's delete permission). */
  canManage: (cardType: string) => boolean;
  /** May change the auto-delete setting. */
  canSettings: boolean;
  /** The company the auto-delete setting belongs to (null = all companies view). */
  companyId: string | null;
  userName: string;
}) {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [keepDays, setKeepDays] = useState<number | null>(null);
  const [busy, setBusy] = useState('');
  const [viewing, setViewing] = useState<TrashItem | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    await purgeExpiredTrash();
    const r = await listTrash();
    setItems(r.items);
    setMissing(r.missing);
    setError(r.missing ? '' : r.error || '');
    setKeepDays(await getRetentionDays(companyId));
    setLoading(false);
  }, [companyId]);
  useEffect(() => { void load(); }, [load]);

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = useMemo(() => items.filter((i) => {
    if (!words.length) return true;
    const t = [i.ref_no, i.customer, i.part, i.deleted_by, i.stage, JSON.stringify(i.rows ?? [])].join(' ').toLowerCase();
    return words.every((w) => t.includes(w));
  }), [items, search]); // eslint-disable-line react-hooks/exhaustive-deps

  const restore = async (it: TrashItem) => {
    if (!window.confirm(`Restore ${it.ref_no || 'this record'} to ${it.stage}?`)) return;
    setBusy(it.id);
    const err = await restoreFromTrash(it);
    setBusy('');
    if (err) { alert(err); return; }
    setNotice(`${it.ref_no || 'Record'} restored to ${it.stage}.`);
    setItems((xs) => xs.filter((x) => x.id !== it.id));
    setViewing(null);
    onChanged();
  };
  const removeForever = async (list: TrashItem[], ask: string) => {
    if (!list.length || !window.confirm(ask)) return;
    setBusy('all');
    const err = await deleteForever(list.map((x) => x.id));
    setBusy('');
    if (err) { alert(err); return; }
    const gone = new Set(list.map((x) => x.id));
    setItems((xs) => xs.filter((x) => !gone.has(x.id)));
    setViewing(null);
    setNotice(list.length === 1 ? 'Deleted permanently.' : `${list.length} items deleted permanently.`);
  };
  const changeKeep = async (v: string) => {
    if (!companyId) return;
    const days = v === '' ? null : Number(v);
    const err = await saveRetentionDays(companyId, days, userName);
    if (err) { alert(err); return; }
    setKeepDays(days);
    setNotice(days ? `Items older than ${days} day${days === 1 ? '' : 's'} are now deleted permanently.` : 'Trash items are kept until you delete them.');
    if (days) void load();
  };

  const manageable = visible.filter((i) => canManage(i.card_type));

  return (
    <div className="flex flex-col gap-1.5">
      {/* header */}
      <div className="bg-white/95 rounded-xl shadow-sm border border-rose-200 px-3 py-1.5 flex flex-wrap items-center gap-2">
        <button type="button" onClick={onBack} className="p-1 rounded-md hover:bg-slate-100 text-slate-600" title="Back to the board"><ArrowLeft className="w-4 h-4" /></button>
        <Trash2 className="w-4 h-4 text-rose-600" />
        <h2 className="text-sm font-bold text-slate-800">Trash</h2>
        <span className="text-[11px] font-bold px-2 rounded-full bg-rose-100 text-rose-700">{items.length}</span>
        <span className="text-[11px] text-slate-500 hidden lg:inline">View only · deleted cards wait here until restored or deleted permanently</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600" title={companyId ? '' : 'Pick a company in the top bar to set this'}>
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            Delete permanently after
            <select value={keepDays ?? ''} disabled={!canSettings || !companyId || missing} onChange={(e) => void changeKeep(e.target.value)}
              className="h-7 px-1.5 text-xs border border-slate-300 rounded-md bg-white disabled:opacity-60">
              {RETENTION_CHOICES.map((c) => <option key={c.l} value={c.v ?? ''}>{c.l}</option>)}
            </select>
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search trash..."
              className="h-7 pl-7 pr-2 w-44 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-rose-400" />
          </div>
          <button type="button" disabled={!manageable.length || busy === 'all'}
            onClick={() => void removeForever(manageable, `Delete ${manageable.length} item${manageable.length === 1 ? '' : 's'} permanently? This cannot be undone.`)}
            className="h-7 px-2.5 text-xs font-bold rounded-md bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 flex items-center gap-1">
            <Trash2 className="w-3.5 h-3.5" /> {search ? 'Delete shown permanently' : 'Empty Trash'}
          </button>
        </div>
      </div>

      {notice && <div className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5 flex justify-between"><span>{notice}</span><button type="button" onClick={() => setNotice('')} className="text-emerald-600">×</button></div>}
      {missing && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Trash is not set up yet. Run <b>{TRASH_MIGRATION}</b> in the Supabase SQL Editor; until then a delete removes the record permanently.
        </div>
      )}
      {error && <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>}

      {/* the board */}
      <div className="overflow-x-auto scrollbar-thin pb-1">
        <div className="flex gap-2 items-stretch min-w-max px-0.5" style={{ height: 'max(360px, calc(100dvh - 235px))' }}>
          {STAGES.map((stageKey) => {
            const stage = (MODULE_THEMES as any)[stageKey]?.kanban ?? MODULE_THEMES.Enquiry.kanban;
            const list = visible.filter((i) => (STAGES as readonly string[]).includes(i.stage) ? i.stage === stageKey : stageKey === 'Enquiry');
            return (
              <div key={stageKey} className={`w-[85vw] max-w-[300px] sm:w-[250px] shrink-0 ${stage.bg} rounded-lg p-1.5 sm:p-2 flex flex-col border ${stage.border} shadow-sm h-full`}>
                <div className="flex items-center gap-2 mb-1.5 px-0.5">
                  <h3 className={`min-w-0 flex-1 truncate text-sm font-extrabold leading-tight tracking-wide ${stage.text}`}>{stage.title}</h3>
                  <span className={`${stage.badge} shrink-0 text-xs font-bold px-2 rounded-full shadow-sm`}>{list.length}</span>
                </div>
                <div className="flex-1 overflow-y-auto scrollbar-thin space-y-1.5 pb-1 pr-0.5">
                  {loading && <p className="text-[11px] text-slate-500 px-1">Loading…</p>}
                  {!loading && !list.length && <p className="text-[11px] text-slate-500/80 px-1 py-2 text-center">Nothing deleted</p>}
                  {list.map((it) => {
                    const left = daysLeft(it.deleted_at, keepDays);
                    const may = canManage(it.card_type);
                    return (
                      <div key={it.id} className={`${stage.card} rounded-lg px-2.5 py-2 border shadow-sm opacity-90 cursor-pointer`} onClick={() => setViewing(it)}>
                        <div className="flex justify-between items-start mb-1 gap-1">
                          <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded font-mono break-all ${stage.code}`}>{it.ref_no || '—'}</span>
                          <span className="text-[10px] text-slate-800 font-semibold shrink-0">{it.card_date || ''}</span>
                        </div>
                        <h4 className="font-bold text-[13px] text-slate-900 line-clamp-1">{it.customer || '—'}</h4>
                        <p className="text-xs text-slate-800 mb-1 line-clamp-1">{it.part || ''}</p>
                        <div className="flex justify-between items-baseline text-xs">
                          {Number(it.value) > 0 ? <span className={`font-bold ${stage.amount}`}>₹{Number(it.value).toLocaleString('en-IN')}</span> : <span className="text-slate-700">{it.qty ? `${it.qty} pcs` : ''}</span>}
                          {it.rows?.length > 1 && <span className="text-[10px] text-slate-700">{it.rows.length} lines</span>}
                        </div>
                        <p className="mt-1 text-[10px] text-slate-800/80 leading-tight">
                          Deleted {when(it.deleted_at)}{it.deleted_by ? ` by ${it.deleted_by}` : ''}
                          {left != null && <b className="text-rose-800"> · {left === 0 ? 'deleting today' : `${left} day${left === 1 ? '' : 's'} left`}</b>}
                        </p>
                        <div className="flex items-center justify-end gap-1 mt-1" onClick={(e) => e.stopPropagation()}>
                          <button type="button" title="View" onClick={() => setViewing(it)} className="p-1 rounded hover:bg-white/60 text-slate-800"><Eye className="w-3.5 h-3.5" /></button>
                          {may && <button type="button" title="Restore to the board" disabled={busy === it.id} onClick={() => void restore(it)} className="p-1 rounded hover:bg-white/60 text-emerald-800 disabled:opacity-50"><RotateCcw className="w-3.5 h-3.5" /></button>}
                          {may && <button type="button" title="Delete permanently" onClick={() => void removeForever([it], `Delete ${it.ref_no || 'this record'} permanently? This cannot be undone.`)} className="p-1 rounded hover:bg-white/60 text-rose-700"><Trash2 className="w-3.5 h-3.5" /></button>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* view only details */}
      <Modal open={!!viewing} onClose={() => setViewing(null)} size="xl"
        title={viewing ? `Trash · ${viewing.stage} ${viewing.ref_no || ''}` : ''}
        footer={viewing ? (
          <div className="flex w-full justify-between gap-2">
            <span className="text-xs text-slate-500 self-center">Deleted {when(viewing.deleted_at)}{viewing.deleted_by ? ` by ${viewing.deleted_by}` : ''}</span>
            <div className="flex gap-2">
              {canManage(viewing.card_type) && <Button variant="secondary" onClick={() => void removeForever([viewing], `Delete ${viewing.ref_no || 'this record'} permanently? This cannot be undone.`)} className="!text-rose-600">Delete permanently</Button>}
              {canManage(viewing.card_type) && <Button onClick={() => void restore(viewing)} disabled={busy === viewing.id}>Restore</Button>}
              <Button variant="secondary" onClick={() => setViewing(null)}>Close</Button>
            </div>
          </div>
        ) : null}>
        {viewing && (
          <div className="space-y-3">
            {(viewing.rows ?? []).map((row: any, i: number) => {
              const entries = Object.entries(row).filter(([k, v]) => !HIDDEN.has(k) && show(v) != null && !(typeof v === 'string' && v.startsWith('data:')));
              entries.sort(([a], [b]) => (LABELS[a] ? 0 : 1) - (LABELS[b] ? 0 : 1));
              return (
                <div key={row.id ?? i} className="rounded-lg border border-slate-200">
                  {(viewing.rows?.length ?? 0) > 1 && <p className="px-3 py-1 text-[11px] font-bold text-slate-500 bg-slate-50 border-b border-slate-200">Line {i + 1}</p>}
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1.5 p-3">
                    {entries.map(([k, v]) => (
                      <div key={k} className="min-w-0">
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">{LABELS[k] ?? k.replace(/_/g, ' ')}</p>
                        <p className="text-xs text-slate-800 break-words line-clamp-3">{show(v)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
            {(viewing.child_rows ?? []).length > 0 && (
              <table className="w-full text-xs border border-slate-200 rounded">
                <thead className="bg-slate-50 text-slate-500"><tr><th className="text-left px-2 py-1">Item</th><th className="text-right px-2 py-1">Qty</th><th className="text-right px-2 py-1">Rate</th><th className="text-right px-2 py-1">Amount</th></tr></thead>
                <tbody>
                  {viewing.child_rows.map((c: any, i: number) => (
                    <tr key={c.id ?? i} className="border-t border-slate-100"><td className="px-2 py-1">{c.description}</td><td className="px-2 py-1 text-right">{c.quantity}</td><td className="px-2 py-1 text-right">{c.rate}</td><td className="px-2 py-1 text-right">{c.amount}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
