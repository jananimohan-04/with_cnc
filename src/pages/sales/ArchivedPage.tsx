// Archived: enquiries and quotations taken off the Sales Pipeline because the client was not interested.
// Opened from the profile menu (under BI Chat). Each one can be restored to the board.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, ArrowLeft, Loader2, RotateCcw, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { ARCHIVED, restoreRecord, type ArchiveTable } from '@/lib/pipelineArchive';
import { formatLeadProductDisplay } from './SalesPipelinePage';

type Kind = 'enquiry' | 'quotation';
interface Row {
  id: string; kind: Kind; table: ArchiveTable;
  no: string; customer: string; part: string; qty: string; value: number | null;
  date: string; archivedAt: string; archivedFrom: string | null;
}

const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const day = (v: unknown) => { const s = String(v ?? '').slice(0, 10); return s && s !== 'null' ? s : ''; };

export function ArchivedPage() {
  const { canDo } = useAuth();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'all' | Kind>('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [enq, quo] = await Promise.all([
      supabase.from('cnc_enquiries').select('*').eq('status', ARCHIVED),
      supabase.from('cnc_quotations').select('*').eq('status', ARCHIVED),
    ]);
    const out: Row[] = [];
    for (const l of (enq.data ?? []) as any[]) {
      out.push({
        id: String(l.id), kind: 'enquiry', table: 'cnc_enquiries',
        no: String(l.lead_no || l.enquiry_no || ''), customer: String(l.customer || ''), part: formatLeadProductDisplay(l),
        qty: l.quantity != null && l.quantity !== '' ? String(l.quantity) : '', value: Number(l.estimated_value) || null,
        date: day(l.received_date || l.created_at), archivedAt: day(l.archived_at || l.updated_at), archivedFrom: l.archived_from ?? null,
      });
    }
    for (const x of (quo.data ?? []) as any[]) {
      out.push({
        id: String(x.id), kind: 'quotation', table: 'cnc_quotations',
        no: String(x.quote_no || x.lead_no || x.enquiry_no || ''), customer: String(x.customer || x.customer_name || ''), part: formatLeadProductDisplay(x),
        qty: x.quantity != null && x.quantity !== '' ? String(x.quantity) : '', value: Number(x.total_value) || null,
        date: day(x.date || x.quote_date || x.created_at), archivedAt: day(x.archived_at || x.updated_at), archivedFrom: x.archived_from ?? null,
      });
    }
    out.sort((a, b) => (b.archivedAt || b.date).localeCompare(a.archivedAt || a.date));
    setRows(out);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => (tab === 'all' || r.kind === tab)
      && (!s || [r.no, r.customer, r.part].some((v) => v.toLowerCase().includes(s))));
  }, [rows, tab, q]);
  const count = (k: Kind) => rows.filter((r) => r.kind === k).length;

  const restore = async (r: Row) => {
    if (!window.confirm(`Restore ${r.kind} ${r.no || ''} (${r.customer}) to the Sales Pipeline?`)) return;
    setBusy(r.id);
    try {
      await restoreRecord(r.table, r.id, r.archivedFrom);
      setRows((rs) => rs.filter((x) => !(x.id === r.id && x.kind === r.kind)));
    } catch (e: any) {
      alert(`Could not restore: ${e?.message ?? e}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <button onClick={() => navigate('/sales/in-house')} title="Back to the Sales Pipeline (Kanban board)"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:border-brand-300 hover:text-brand-700">
            <ArrowLeft size={15} /> Kanban board
          </button>
          <div className="flex items-center gap-2">
            <Archive className="h-5 w-5 text-brand-600" />
            <h2 className="text-lg font-bold text-slate-800">Archived</h2>
            <span className="text-xs text-slate-500">Enquiries and quotations the client was not interested in</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div className="flex h-9 items-center rounded-lg border border-slate-200 bg-white px-1">
              {([['all', `All (${rows.length})`], ['enquiry', `Enquiries (${count('enquiry')})`], ['quotation', `Quotations (${count('quotation')})`]] as const).map(([k, label]) => (
                <button key={k} onClick={() => setTab(k)} className={`rounded-md px-2.5 py-1 text-sm font-semibold transition-all ${tab === k ? 'bg-brand-50 text-brand-700 shadow-sm' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>
              ))}
            </div>
            <label className="relative">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search no, company, part…" aria-label="Search archived"
                className="h-9 w-56 rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-sm focus:border-brand-500 focus:outline-none" />
            </label>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-2.5">Type</th><th className="px-4 py-2.5">No.</th><th className="px-4 py-2.5">Company</th>
                <th className="px-4 py-2.5">Part</th><th className="px-4 py-2.5 text-right">Qty</th><th className="px-4 py-2.5 text-right">Value</th>
                <th className="px-4 py-2.5">Date</th><th className="px-4 py-2.5">Archived on</th><th className="px-4 py-2.5 text-right" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} className="py-12 text-center text-slate-400"><Loader2 className="inline h-5 w-5 animate-spin" /></td></tr>
              ) : shown.length === 0 ? (
                <tr><td colSpan={9} className="py-12 text-center text-sm italic text-slate-500">
                  {rows.length ? 'Nothing matches the search.' : 'Nothing archived yet. Use the archive button on an Enquiry or Quotation card in the Sales Pipeline.'}
                </td></tr>
              ) : shown.map((r) => {
                const table = r.kind === 'enquiry' ? 'enquiries' : 'quotations';
                return (
                  <tr key={`${r.kind}-${r.id}`} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.kind === 'enquiry' ? 'bg-blue-50 text-blue-700' : 'bg-violet-50 text-violet-700'}`}>
                        {r.kind === 'enquiry' ? 'Enquiry' : 'Quotation'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-700">{r.no || '—'}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{r.customer || '—'}</td>
                    <td className="max-w-[280px] truncate px-4 py-2.5 text-slate-600" title={r.part}>{r.part || '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{r.qty || '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{r.value ? inr(r.value) : '—'}</td>
                    <td className="px-4 py-2.5 tabular-nums text-slate-600">{r.date || '—'}</td>
                    <td className="px-4 py-2.5 tabular-nums text-slate-600">{r.archivedAt || '—'}</td>
                    <td className="px-4 py-2.5 text-right">
                      {canDo(table, 'edit') && (
                        <button onClick={() => void restore(r)} disabled={busy === r.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-brand-300 hover:text-brand-700 disabled:opacity-50">
                          <RotateCcw size={13} className={busy === r.id ? 'animate-spin' : ''} /> Restore
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
