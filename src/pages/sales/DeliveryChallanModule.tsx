import { useState, useEffect, useMemo, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase';
import { Search, ArrowLeft, FileText, Eye } from 'lucide-react';
import { Modal, FormField, inputClass } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Card';
import { PagerFooter, usePager } from '@/components/ui/TablePager';
import { formatTimestamp, formatDate, lastEditedAt } from '@/lib/format';
import { useSort, SortLabel } from '@/components/ui/SortHeader';
import { DocumentProfileButton } from '@/components/DocumentProfileButton';
import { useHeaderKpis } from '@/contexts/HeaderKpiContext';
import { useGlobalDateFilter } from '@/contexts/DateRangeContext';
import { recordDateOf } from '@/lib/globalDate';
import { HeaderSelect } from '../../components/ui/HeaderFilter';

export function DeliveryChallanModule({ onBack, onEdit, onDelete, refreshSignal, onView, entryForm }: { onBack: () => void; onEdit?: (record: any) => void; onDelete?: (record: any) => void; refreshSignal?: number; onView?: (record: any) => void; entryForm?: ReactNode | ((props: { onBack: () => void; searchSlot: ReactNode }) => ReactNode) }) {
  const { companyFilter, setCompanyFilter, companyOptions } = useHeaderKpis();
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All Status');

  const [selectedRecord, setSelectedRecord] = useState<any | null>(null);

  useEffect(() => {
    fetchRecords();
  }, [refreshSignal]);

  const fetchRecords = async () => {
    setLoading(true);
    const { data, error } = await supabase.from('cnc_deliveries').select('*').order('created_at', { ascending: false });
    if (error) console.error('Error fetching delivery challans:', error);
    if (data) setRecords(data);
    setLoading(false);
  };

  const openRecord = async (record: any) => {
    setSelectedRecord(record);
  };

  const companies = useMemo(() => {
    const set = new Set<string>();
    records.forEach(r => {
      const c = (r.customer_name || '').trim();
      if (c) set.add(c);
    });
    companyOptions.forEach(c => {
      if (c && c !== 'All Companies') set.add(c);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [records, companyOptions]);

  const isDcCancelled = (r: any) =>
    String(r?.category || '').trim().toUpperCase() === 'CANCELLED' ||
    String(r?.status || '').trim().toLowerCase() === 'cancelled';

  const statuses = useMemo(() => {
    const set = new Set<string>();
    records.forEach(r => {
      const s = (r.status || '').trim();
      if (s) set.add(s);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [records]);

  // One row per order/job: a DC with several products is saved as one database row per product,
  // and partial dispatches go under different DC numbers (8 pcs + 2 pcs), so rows of the same
  // order (and company) are merged - products listed together, quantities added, one row shown.
  // _groupIds carries every line, so View / Edit open all the challans and Delete removes them all.
  const mergedRecords = useMemo(() => {
    const groups = new Map<string, any[]>();
    const order: string[] = [];
    for (const r of records) {
      const no = String(r.delivery_no || r.dc_no || '').trim();
      const orderKey = String(r.sales_order_no || r.sales_order_ref || '').trim()
        || String(r.project_name || '').trim().replace(/-\d{2}[A-Za-z]{3}\d{2}-\d{4}(AM|PM)$/i, '')
        || no;
      const returnKey = String(r.category || '').toUpperCase().replace(/[^A-Z]/g, '') === 'TOBERETURNED' ? 'return' : 'normal';
      const key = orderKey ? `${orderKey.toLowerCase()}||${String(r.customer_name || '').trim().toLowerCase()}||${returnKey}` : `id:${r.id}`;
      if (!groups.has(key)) { groups.set(key, []); order.push(key); }
      groups.get(key)!.push(r);
    }
    return order.map((key) => {
      const rows = groups.get(key)!;
      if (rows.length === 1) return rows[0];
      const latest = [...rows].sort((a, b) =>
        new Date(lastEditedAt(b, 'delivery_date') || 0).getTime() - new Date(lastEditedAt(a, 'delivery_date') || 0).getTime())[0];
      const uniq = (xs: any[]) => Array.from(new Set(xs.map((x) => String(x ?? '').trim()).filter(Boolean)));
      const qty = rows.reduce((n, r) => n + (Number(r.dispatch_qty ?? r.quantity) || 0), 0);
      return {
        ...latest,
        delivery_no: uniq(rows.map((r) => r.delivery_no || r.dc_no)).join(', ') || latest.delivery_no,
        _dcNos: uniq(rows.map((r) => r.delivery_no || r.dc_no)),
        _groupIds: rows.map((r) => r.id),
        _groupRows: rows,
        _lines: rows.map((r) => ({ id: r.id, product: r.part_name || '-', qty: r.dispatch_qty ?? r.quantity ?? '' })),
        part_name: uniq(rows.map((r) => r.part_name)).join(', '),
        dispatch_qty: qty,
        quantity: qty,
        status: uniq(rows.map((r) => r.status)).join(' / ') || latest.status,
        category: rows.every((r) => String(r.category || '').trim().toUpperCase() === 'CANCELLED') ? latest.category : (rows.find((r) => String(r.category || '').trim().toUpperCase() !== 'CANCELLED')?.category ?? latest.category),
      };
    });
  }, [records]);

  const { from: globalFrom, to: globalTo, inRange: inDateRange } = useGlobalDateFilter();
  const filteredRecords = mergedRecords.filter(r => {
    const dcNoStr = String(r.delivery_no || r.dc_no || '');
    const matchesSearch = dcNoStr.toLowerCase().includes(search.toLowerCase()) ||
      (r.customer_name || '').toLowerCase().includes(search.toLowerCase()) ||
      (r.part_name || '').toLowerCase().includes(search.toLowerCase());
    const matchesCompany = !companyFilter || companyFilter === 'All Companies' ||
      (r.customer_name || '').trim().toLowerCase() === companyFilter.trim().toLowerCase();
    const matchesStatus = !statusFilter || statusFilter === 'All Status' ||
      (r.status || '').trim().toLowerCase() === statusFilter.trim().toLowerCase();
    // Global date filter uses the delivery date.
    const matchesDate = inDateRange(recordDateOf(r, ['delivery_date', 'created_at']));
    return matchesSearch && matchesCompany && matchesStatus && matchesDate;
  });

  const sortedRecords = useMemo(() => {
    return [...filteredRecords].sort((a, b) => {
      const bTime = new Date(lastEditedAt(b, 'delivery_date') || 0).getTime();
      const aTime = new Date(lastEditedAt(a, 'delivery_date') || 0).getTime();
      return bTime - aTime;
    });
  }, [filteredRecords]);

  const sort = useSort<any>({
    ts: (r) => lastEditedAt(r, 'delivery_date'),
    date: (r) => String(r.delivery_date || r.created_at || ''),
    dc_no: (r) => String(r.delivery_no || r.dc_no || ''),
    company: (r) => String(r.customer_name || '').toLowerCase(),
    product: (r) => String(r.part_name || '').toLowerCase(),
    quantity: (r) => Number(r.dispatch_qty ?? r.quantity) || 0,
    status: (r) => String(r.status || '').toLowerCase(),
  });
  const viewRecords = useMemo(() => sort.apply(sortedRecords), [sortedRecords, sort.key, sort.dir]);

  const pager = usePager(viewRecords, `${search}||${companyFilter}||${statusFilter}||${globalFrom}||${globalTo}`);

  const searchInput = (
    <div className="flex shrink-0 items-center gap-1.5">
      <DocumentProfileButton kind="dc" />
      <div className="relative shrink-0">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          placeholder="Search DC..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="pl-8 pr-2.5 py-1 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-brand-500 bg-white shadow-sm w-36 sm:w-44"
        />
      </div>
    </div>
  );

  const renderedEntry = typeof entryForm === 'function' ? entryForm({ onBack, searchSlot: searchInput }) : entryForm;

  return (
    <div className="flex flex-col gap-2.5">
      {renderedEntry ? (
        renderedEntry
      ) : (
        <div className="bg-white/95 backdrop-blur-md rounded-xl shadow-2xl border border-fuchsia-400/30 px-3 py-2 flex flex-wrap justify-between items-center gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button onClick={onBack} className="p-1 hover:bg-slate-200 rounded-md transition-colors text-slate-600 shrink-0">
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h2 className="text-sm font-bold text-slate-800 shrink-0">Delivery Challans</h2>
          </div>
          {searchInput}
        </div>
      )}

      <div className="bg-white/95 backdrop-blur-md rounded-xl shadow-2xl border border-fuchsia-400/30 overflow-hidden flex flex-col">
      <div className="overflow-x-auto">
        {loading ? (
          <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin"></div></div>
        ) : (
          <table className="erp-table erp-table-plum w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-xs uppercase tracking-wider border-b border-slate-200">
                <th className="p-3 font-semibold w-8">#</th>
                <th className="p-3 font-semibold" title="When this challan was last edited"><SortLabel label="Timestamp" col="ts" sort={sort} /></th>
                <th className="p-3 font-semibold"><SortLabel label="DC Date" col="date" sort={sort} /></th>
                <th className="p-3 font-semibold"><SortLabel label="DC No" col="dc_no" sort={sort} /></th>
                <th className="p-3 font-semibold">
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <SortLabel label="Company" col="company" sort={sort} />
                    <HeaderSelect
                      aria-label="Filter by Company"
                      title="Filter by Company"
                      value={companyFilter || 'All Companies'}
                      onChange={e => setCompanyFilter(e.target.value)}
                      className="text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 rounded px-1.5 py-0.5 normal-case focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer max-w-[125px] truncate shadow-xs"
                    >
                      <option value="All Companies">All</option>
                      {companies.map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </HeaderSelect>
                  </div>
                </th>
                <th className="p-3 font-semibold"><SortLabel label="Product Name" col="product" sort={sort} /></th>
                <th className="p-3 font-semibold"><SortLabel label="Quantity" col="quantity" sort={sort} /></th>
                <th className="p-3 font-semibold">
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <SortLabel label="Status" col="status" sort={sort} />
                    <HeaderSelect
                      aria-label="Filter by Status"
                      title="Filter by Status"
                      value={statusFilter}
                      onChange={e => setStatusFilter(e.target.value)}
                      className="text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 rounded px-1.5 py-0.5 normal-case focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer max-w-[110px] truncate shadow-xs"
                    >
                      <option value="All Status">All</option>
                      {statuses.map(s => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </HeaderSelect>
                  </div>
                </th>
                <th className="p-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pager.pageItems.map((record, idx) => (
                <tr key={record.id} className="border-b border-slate-100 hover:bg-slate-50 transition-colors">
                  <td className="p-3 text-xs text-slate-400 font-mono">{pager.start + idx + 1}</td>
                  <td className="p-3 text-sm text-slate-600 whitespace-nowrap font-mono">{formatTimestamp(lastEditedAt(record, 'delivery_date'))}</td>
                  <td className="p-3 text-sm text-slate-700 whitespace-nowrap">{formatDate(String(record.delivery_date || record.created_at || '').slice(0, 10)) || '—'}</td>
                  <td className="p-3 text-sm font-bold text-slate-900 whitespace-nowrap font-mono">
                    <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200">
                      {record.delivery_no || record.dc_no || '—'}
                    </span>
                  </td>
                  <td className="p-3 text-sm font-semibold text-brand-700">{record.customer_name || '-'}</td>
                  <td className="p-3 text-sm text-slate-700">
                    {Array.isArray(record._lines) ? (
                      <div className="space-y-0.5">
                        {record._lines.map((l: any) => (
                          <div key={l.id} className="flex items-baseline gap-2">
                            <span>{l.product}</span>
                            <span className="text-[11px] text-slate-400 tabular-nums">× {l.qty}</span>
                          </div>
                        ))}
                      </div>
                    ) : (record.part_name || '-')}
                  </td>
                  <td className="p-3 text-sm text-slate-700">{record.dispatch_qty ?? record.quantity ?? '-'}</td>
                  <td className="p-3 text-sm text-slate-700">
                    {isDcCancelled(record) ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                        Cancelled
                      </span>
                    ) : (
                      record.status || 'Pending'
                    )}
                  </td>
                  <td className="p-3">
                    <div className="flex flex-nowrap gap-2 whitespace-nowrap"><Button variant="secondary" size="sm" icon={<Eye size={13} />} onClick={() => (onView ? onView(record) : openRecord(record))}>View</Button>{onEdit && <Button variant="secondary" size="sm" onClick={() => onEdit(record)}>Edit</Button>}{onDelete && <Button variant="secondary" size="sm" className="!text-red-600 hover:!bg-red-50" onClick={() => {
                      if (Array.isArray(record._groupIds) && record._groupIds.length > 1
                        && !window.confirm(Array.isArray(record._dcNos) && record._dcNos.length > 1
                          ? `${record._dcNos.length} challans (${record._dcNos.join(', ')}) are merged in this row. Delete all of them (${record._groupIds.length} lines)?`
                          : `DC ${record.delivery_no || record.dc_no} has ${record._groupIds.length} products. Delete the whole challan (all ${record._groupIds.length} lines)?`)) return;
                      onDelete(record);
                    }}>Delete</Button>}</div>
                  </td>
                </tr>
              ))}
              {filteredRecords.length === 0 && (
                <tr><td colSpan={9} className="text-center py-8 text-slate-500">No records found.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
      <PagerFooter pager={pager} />
      </div>

      <Modal open={!!selectedRecord} onClose={() => setSelectedRecord(null)} title={'Delivery Challans Details: ' + (selectedRecord?.delivery_no || 'Pending')} size="xl" footer={
        <div className="flex justify-between w-full">
          <div>
             <Button onClick={() => alert('Development Note: Conversion logic will go here.')} className="bg-emerald-600 hover:bg-emerald-700 text-white">Create Invoice</Button>
          </div>
          <Button onClick={() => setSelectedRecord(null)}>Close</Button>
        </div>
      }>
        {selectedRecord && (
          <div className="flex gap-6">
            <div className="flex-1 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <FormField label="DC No"><input className={inputClass} value={selectedRecord.delivery_no || ''} disabled /></FormField>
                <FormField label="Company"><input className={inputClass} value={selectedRecord.customer_name || ''} disabled /></FormField>
                <FormField label="Product Name"><input className={inputClass} value={selectedRecord.part_name || ''} disabled /></FormField>
                <FormField label="Quantity"><input className={inputClass} value={selectedRecord.dispatch_qty ?? selectedRecord.quantity ?? ''} disabled /></FormField>
                <FormField label="Status"><input className={inputClass} value={selectedRecord.status || ''} disabled /></FormField>
              </div>
            </div>

            <div className="w-64 bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col h-full">
              <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2 border-b border-slate-200 pb-2"><FileText className="w-4 h-4 text-brand-600"/> DOCUMENT FLOW</h3>

              <div className="flex flex-col space-y-0 relative pl-4">
                <div className="absolute left-6 top-4 bottom-4 w-0.5 bg-slate-200 z-0"></div>

                <FlowStep active={false} title="ENQUIRY" subtitle="Linked" />
                <FlowStep active={false} title="QUOTATION" subtitle="Linked" />
                <FlowStep active={false} title="SALES ORDER" subtitle={selectedRecord.sales_order_no || 'Linked'} />
                <FlowStep active={false} title="INWARD" subtitle="Linked" />
                <FlowStep active={false} title="PRODUCTION" subtitle="Linked" />
                <FlowStep active={false} title="FINISHED GOODS" subtitle="Linked" />
                <FlowStep active highlight title="DELIVERY CHALLAN" subtitle={selectedRecord.delivery_no} />
                <FlowStep active={false} title="INVOICE" subtitle="Linked" />
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function FlowStep({ active, highlight, title, subtitle }: { active: boolean, highlight?: boolean, title: string, subtitle: string }) {
  return (
    <div className="relative z-10 flex items-start gap-3 py-3">
      <div className={"mt-1 w-4 h-4 rounded-full border-2 flex-shrink-0 " + (highlight ? 'bg-brand-500 border-brand-500' : (active ? 'bg-white border-brand-400' : 'bg-white border-slate-300'))}></div>
      <div>
        <div className={"font-bold text-[11px] uppercase tracking-wider " + (highlight ? 'text-brand-700' : (active ? 'text-slate-600' : 'text-slate-400'))}>{title}</div>
        <div className={"text-[10px] font-mono " + (highlight ? 'text-slate-700' : 'text-slate-400')}>{subtitle}</div>
      </div>
    </div>
  );
}
