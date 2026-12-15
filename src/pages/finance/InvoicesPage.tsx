import { defaultTermsText } from '@/lib/termsLibrary';
import { useEffect, useState, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, Download, Upload, Eye, FileText, Plus, Printer, CreditCard, ChevronLeft, ChevronRight, Trash2, ChevronDown, Search, Check, X, Pencil } from 'lucide-react';
import { Badge, Button, Card, statusToVariant } from '@/components/ui/Card';
import { FormField, inputClass, Modal } from '@/components/ui/Modal';
import { CompanyFilterInput } from '@/components/ui/CompanyFilterInput';
import { financeApi, type InvoiceDetail, type InvoiceRow, type InvoiceSummary } from '@/lib/finance';
import { useGlobalDateFilter } from '@/contexts/DateRangeContext';
import { exportCsv, escapeHtml, printHtml } from '@/lib/reportExport';
import { formatDate, formatINR, todayISO, formatTimestamp } from '@/lib/format';
import { tint } from '@/lib/entryTints';
import { compactInput } from '@/lib/compactFields';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useHeaderKpis } from '@/contexts/HeaderKpiContext';
import { DocumentProfileButton } from '@/components/DocumentProfileButton';
import { useSort, SortLabel } from '@/components/ui/SortHeader';
import { buildSalesInvoiceDocument, downloadSalesInvoice, fetchCompanyPrintDetails, salesInvoicePreviewUrl } from '@/lib/brandedDocument';
import { printBuilt } from '@/lib/printCopies';
import { InvoiceTemplateButton } from '@/components/InvoiceTemplateButton';
import { WhatsAppSendButton } from '@/components/WhatsAppSendButton';
import { splitProductAndRef, combineProductAndRef, formatFullReference } from '@/lib/productLabel';
import { loadTerms } from '@/lib/termsLibrary';
import { HeaderSelect } from '../../components/ui/HeaderFilter';
import { isNonSalesDoc, isSalesInvoiceType, invoiceDocTitle } from '@/lib/invoiceTypes';
import { HsnDatalist } from '@/components/HsnDatalist';
import { useAllCompanyAddresses } from '@/components/AddressPick';
import { addAddress } from '@/lib/companyAddresses';
import { HSN_LIST_ID } from '@/lib/hsnMaster';
import { inventoryApi } from '@/lib/inventory';
import { getInvoiceSeriesState, typeFormatOf, clearInvoiceSeriesManualOverride, formatSeriesPatternLabel, type InvoiceSeriesConfig } from '@/lib/invoiceNumberFormats';
import { RenumberInvoicesModal } from '@/components/sales/RenumberInvoicesModal';
import { ListOrdered } from 'lucide-react';

const PAGE_SIZE_OPTIONS: { value: number; label: string }[] = [
  { value: 10, label: '10' },
  { value: 25, label: '25' },
  { value: 50, label: '50' },
  { value: 100, label: '100' },
  { value: 500, label: 'All' },
];
const cash = (v: string | number | null | undefined) => formatINR(v, { decimals: 'auto' });
// Due Days <-> Due Date helpers (invoice_date is an ISO yyyy-mm-dd string).
const addDaysISO = (iso: string, n: number): string => {
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d.getTime()) || !Number.isFinite(n)) return '';
  d.setDate(d.getDate() + Math.trunc(n));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const diffDaysISO = (from: string, to: string): string => {
  const a = new Date(`${from}T00:00:00`);
  const b = new Date(`${to}T00:00:00`);
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return '';
  return String(Math.round((b.getTime() - a.getTime()) / 86400000));
};
const emptySummary: InvoiceSummary = { total_invoices: 0, total_value: '0', total_received: '0', outstanding: '0', overdue_count: 0, overdue_amount: '0', by_status: {}, ageing: { current: '0', d31_60: '0', d61_90: '0', d90_plus: '0' }, top_customers: [], monthly: [] };

export function InvoicesPage({ onBack, onView, onEdit, onDelete, entryOnly = false, onSaved }: {
  onBack?: () => void; onView?: (record: any) => void; onEdit?: (record: any) => void; onDelete?: (record: any) => void;
  /** Only the new-invoice entry form (used by the Sales Pipeline's "+ Add Invoice" popup): same fields, checks and save. */
  entryOnly?: boolean;
  /** Called with the invoice number after a new invoice is saved. */
  onSaved?: (invoiceNo: string) => void;
} = {}) {
  const { company, canDo, isSuperAdmin, isCompanyAdmin } = useAuth();
  const canCreateInv: boolean = isSuperAdmin || isCompanyAdmin || (typeof canDo === 'function' ? (Boolean(canDo('invoices', 'create')) || Boolean(canDo('menu-invoices', 'create'))) : true);
  const canEditInv: boolean = isSuperAdmin || isCompanyAdmin || (typeof canDo === 'function' ? (Boolean(canDo('invoices', 'edit')) || Boolean(canDo('menu-invoices', 'edit'))) : true);
  const canDeleteInv: boolean = isSuperAdmin || isCompanyAdmin || (typeof canDo === 'function' ? (Boolean(canDo('invoices', 'delete')) || Boolean(canDo('menu-invoices', 'delete'))) : true);
  const canExportInv: boolean = isSuperAdmin || isCompanyAdmin || (typeof canDo === 'function' ? (Boolean(canDo('invoices', 'export')) || Boolean(canDo('menu-invoices', 'export'))) : true);
  const { companyFilter, setCompanyFilter, companyOptions } = useHeaderKpis();
  const [searchParams] = useSearchParams();
  const linkedInvoiceId = searchParams.get('invoice') || '';
  const deliveryId = searchParams.get('delivery') || '';
  const [tab, setTab] = useState('');
  const [filters, setFilters] = useState({ from: '', to: '', customer: '', status: '', search: '' });
  const [draft, setDraft] = useState(filters);
  // Global Topbar date range feeds the invoice date query (server-side). The page's
  // own date inputs were removed, so these are empty and the global range applies.
  const { from: globalFrom, to: globalTo } = useGlobalDateFilter();
  const effFilters = { ...filters, from: filters.from || globalFrom || '', to: filters.to || globalTo || '' };
  const [rows, setRows] = useState<InvoiceRow[]>([]);
  // When each listed invoice was created / last edited (the list function does not return these).
  const [stamps, setStamps] = useState<Record<string, { created_at?: string; updated_at?: string }>>({});
  const [stats, setStats] = useState<InvoiceSummary>(emptySummary);
  const [customers, setCustomers] = useState<any[]>([]);
  // a company with more than one office is listed once per address, so the invoice is billed to the right one
  const officeMap = useAllCompanyAddresses();
  const customerRows = useMemo(() => customers.flatMap((c: any) => {
    let l: string[] = [];
    for (const a of [c.address, [c.city, c.state, c.pincode].filter(Boolean).join(', '), c.city]) l = addAddress(l, a);
    for (const a of officeMap?.get(String(c.name || '').trim().toLowerCase()) || []) l = addAddress(l, a);
    return l.length > 1 ? l.map((a, i) => ({ c, value: `${c.id}::${i}`, label: `${c.name} — ${a}`, address: a })) : [{ c, value: String(c.id), label: String(c.name || ''), address: '' }];
  }), [customers, officeMap]);
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [selected, setSelected] = useState<InvoiceDetail | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // The New Invoice form is always rendered inline at the top of the page, so it starts
  // open. The popup is only used when *editing* an existing invoice (editId set).
  const [formOpen, setFormOpen] = useState(true);
  const [savedNote, setSavedNote] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string>('');
  const [previewPdfLoading, setPreviewPdfLoading] = useState<boolean>(false);
  const [templateVer, setTemplateVer] = useState(0);

  useEffect(() => {
    if (!selected || !previewOpen) {
      if (previewPdfUrl) {
        try { URL.revokeObjectURL(previewPdfUrl); } catch { /* ignore */ }
        setPreviewPdfUrl('');
      }
      return;
    }
    let active = true;
    let url = '';
    setPreviewPdfLoading(true);
    (async () => {
      try {
        const input = await buildInvoicePdfInput(selected);
        if (!active) return;
        url = await salesInvoicePreviewUrl(input);
        if (!active) { try { URL.revokeObjectURL(url); } catch { /* ignore */ } return; }
        setPreviewPdfUrl(url);
      } catch (err) {
        console.error('Failed to generate PDF preview:', err);
      } finally {
        if (active) setPreviewPdfLoading(false);
      }
    })();
    return () => {
      active = false;
      if (url) {
        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
      }
    };
  }, [selected, previewOpen, templateVer]);
  const [payOpen, setPayOpen] = useState(false);
  const [editId, setEditId] = useState('');
  const [form, setForm] = useState<any>({ invoice_type: 'Sales Invoice', invoice_date: todayISO(), customer_name: '', customer_id: '', due_days: '', po_no: '', dc_no: '', delivery_id: '', payment_terms: '' });
  // A new invoice whose document type has its own number format (set in Invoice Number Formats > "For <type>")
  // takes that format's next number when Invoice No is left blank; shown as the box's placeholder.
  const [typeAutoNo, setTypeAutoNo] = useState('');
  // Renumber (Super Admin): give old invoices the right numbers of the format this document type uses
  const [renumberSeries, setRenumberSeries] = useState<InvoiceSeriesConfig | null>(null);
  const openRenumber = async () => {
    const st = await getInvoiceSeriesState(form.customer_name || undefined, undefined, form.invoice_type);
    if (!st.activeSeries || st.activeSeries.isSystemStandard) {
      alert('Renumber works on a number format such as S/##/26/27. Set one up first (Invoice Number Formats in the pipeline invoice), then try again.');
      return;
    }
    setRenumberSeries(st.activeSeries);
  };
  useEffect(() => {
    let cancelled = false;
    if (editId || !typeFormatOf(form.invoice_type)) { setTypeAutoNo(''); return; }
    getInvoiceSeriesState(form.customer_name || undefined, undefined, form.invoice_type)
      .then((st) => { if (!cancelled) setTypeAutoNo(st.suggestedNumber || ''); })
      .catch(() => { if (!cancelled) setTypeAutoNo(''); });
    return () => { cancelled = true; };
  }, [form.invoice_type, form.customer_name, editId]);
  const [lines, setLines] = useState<any[]>([{ description: '', hsn: '', quantity: '', unit: '', rate: '', gst_rate: '', discount_pct: '0' }]);
  const [payment, setPayment] = useState<any>({ account_id: '', amount: '', txn_date: todayISO(), mode: '', reference_no: '' });
  const [partsList, setPartsList] = useState<any[]>([]);
  const [quotesList, setQuotesList] = useState<any[]>([]);
  const [salesOrdersList, setSalesOrdersList] = useState<any[]>([]);
  // Inventory items in the Finished Goods category that have stock (invoiced straight, without a DC)
  const [fgItems, setFgItems] = useState<any[]>([]);
  // Reference boxes typed into (not picked from the list): filled in from the text when the box is left
  const refTyped = useRef<Set<number>>(new Set());
  const [selectedDcNos, setSelectedDcNos] = useState<string[]>([]);
  const [dcDropdownOpen, setDcDropdownOpen] = useState(false);
  const [dcSearch, setDcSearch] = useState('');
  const [showAllCompaniesDc, setShowAllCompaniesDc] = useState(false);
  const dcDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (dcDropdownRef.current && !dcDropdownRef.current.contains(e.target as Node)) {
        setDcDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const reload = async (p = page, f = effFilters, t = tab, sz = pageSize) => {
    setLoading(true); setError('');
    try {
      const [list, summary] = await Promise.all([
        // Empty date inputs must be omitted; Postgres cannot cast '' to a date.
        financeApi.invoices({ type: t || null, status: f.status || null, customer: f.customer || null, search: f.search, from: f.from || undefined, to: f.to || undefined, page: p, pageSize: sz }),
        financeApi.invoiceSummary(f.from || undefined, f.to || undefined),
      ]);
      setRows(list.rows); setTotal(list.total); setStats(summary || emptySummary); setPage(p);
      const ids = list.rows.map((r) => r.id);
      if (ids.length) void supabase.from('cnc_invoices').select('id,created_at,updated_at').in('id', ids).then(({ data }) => setStamps(Object.fromEntries((data ?? []).map((d: any) => [d.id, d]))));
    } catch (e) { setRows([]); setTotal(0); setStats(emptySummary); setError(e instanceof Error ? e.message : 'Unable to load invoices.'); }
    finally { setLoading(false); }
  };

  useEffect(() => { void reload(1, effFilters, tab); }, [company?.id, tab, globalFrom, globalTo]);
  useEffect(() => {
    if (!linkedInvoiceId) return;
    let active = true;
    Promise.all([
      financeApi.invoice(linkedInvoiceId),
      supabase.from('cnc_invoice_items').select('id,description,hsn,quantity,unit,rate,gst_rate,discount_pct,amount').eq('invoice_id', linkedInvoiceId).order('line_no'),
    ]).then(([detail, itemResult]) => {
      if (active) { setSelected({ ...detail, items: itemResult.data?.length ? itemResult.data as InvoiceDetail['items'] : detail.items }); setPreviewOpen(true); }
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Unable to open linked invoice.'); });
    return () => { active = false; };
  }, [linkedInvoiceId, company?.id]);
  useEffect(() => {
    if (!deliveryId) return;
    let active = true;
    (async () => {
      const { data: delivery, error: deliveryError } = await supabase.from('cnc_deliveries')
        .select('*')
        .eq('id', deliveryId).maybeSingle();
      if (deliveryError) throw deliveryError;
      if (!delivery) throw new Error('Delivery challan not found.');

      let allDeliveryLines: any[] = [delivery];
      if (delivery.delivery_no) {
        const { data: siblings } = await supabase.from('cnc_deliveries')
          .select('*')
          .eq('delivery_no', delivery.delivery_no);
        if (siblings && siblings.length > 0) {
          allDeliveryLines = siblings;
        }
      }

      const { data: order } = delivery.sales_order_id
        ? await supabase.from('cnc_sales_orders').select('id,quantity,value').eq('id', delivery.sales_order_id).maybeSingle()
        : { data: null };
      if (!active) return;
      const unitRate = Number(order?.quantity || 0) > 0 ? Number(order?.value || 0) / Number(order?.quantity) : 0;
      let qTerms = '';
      if (delivery.sales_order_id) {
        const { data: so } = await supabase.from('cnc_sales_orders')
          .select('quotation_id,quote_no,payment_terms')
          .eq('id', delivery.sales_order_id).maybeSingle();
        if (so) {
          if (so.quotation_id) {
            const { data: q } = await supabase.from('cnc_quotations').select('payment_terms').eq('id', so.quotation_id).maybeSingle();
            if (q?.payment_terms) qTerms = q.payment_terms;
          }
          if (!qTerms && so.quote_no) {
            const { data: q } = await supabase.from('cnc_quotations').select('payment_terms').eq('quote_no', so.quote_no).maybeSingle();
            if (q?.payment_terms) qTerms = q.payment_terms;
          }
          if (!qTerms && so.payment_terms) qTerms = so.payment_terms;
        }
      }
      if (!qTerms && delivery.customer_name) {
        const { data: q } = await supabase.from('cnc_quotations')
          .select('payment_terms')
          .eq('customer', delivery.customer_name)
          .order('created_at', { ascending: false })
          .limit(1).maybeSingle();
        if (q?.payment_terms) qTerms = q.payment_terms;
      }
      const days = qTerms ? extractDueDays(qTerms) : '';
      setSelected(null);
      setEditId('');
      const dcNo = delivery.delivery_no || '';
      if (dcNo) setSelectedDcNos([dcNo]);
      setForm({
        invoice_type: 'Sales Invoice',
        invoice_date: delivery.delivery_date || todayISO(),
        customer_name: delivery.customer_name || '',
        customer_id: delivery.customer_id || '',
        billing_address: delivery.delivery_address || delivery.billing_address || '',
        due_days: days || '',
        po_no: delivery.po_no || delivery.customer_po_no || '',
        dc_no: dcNo,
        delivery_id: delivery.id,
        sales_order_id: delivery.sales_order_id || '',
        payment_terms: qTerms || ''
      });
      setLines(allDeliveryLines.map(dl => {
        const q = Number(dl.dispatch_qty ?? dl.quantity ?? 1) || 1;
        const r = dl.unit_price ?? dl.price ?? unitRate ?? '';
        return {
          description: dl.part_name || '',
          quantity: String(q),
          unit: dl.unit || 'Nos',
          rate: String(r),
          gst_rate: String(dl.gst_rate || '18'),
          discount_pct: '0',
          hsn: dl.hsn || '',
        };
      }));
      setFormOpen(true);
    })().catch(e => { if (active) setError(e instanceof Error ? e.message : 'Unable to load the delivery challan.'); });
    return () => { active = false; };
  }, [deliveryId, company?.id]);
  useEffect(() => {
    let active = true;
    Promise.all([
      supabase.from('cnc_customers').select('*').order('name'),
      supabase.from('cnc_deliveries').select('*').order('created_at', { ascending: false }),
      financeApi.bankFilters(),
      supabase.from('cnc_parts').select('id,part_no,part_name,hsn,unit,unit_price,stock_qty').order('part_name'),
      supabase.from('cnc_raw_materials').select('id,material_code,name,uom,unit_price,stock_qty').order('name'),
      supabase.from('cnc_quotations').select('id,quote_no,customer,customer_id,part_name,payment_terms,delivery_terms,terms').order('created_at', { ascending: false }),
      supabase.from('cnc_sales_orders').select('id,order_no,customer,quote_no,quotation_id,payment_terms,part_name,items,quantity,status').order('created_at', { ascending: false }),
      supabase.from('cnc_invoices').select('id,sales_order_id,delivery_id,dc_no,quantity,invoice_type,cancelled'),
    ]).then(([c, d, b, p, rm, q, so, inv]) => {
      if (!active) return;
      if (c.data) setCustomers(c.data as any[]);
      // Invoices already raised (not cancelled / proforma): a credit note takes quantity back off.
      const live = ((inv.data as any[]) || []).filter(i => !i.cancelled && !isNonSalesDoc(i.invoice_type));
      const billedDc = new Set<string>();
      const billedQty = new Map<string, number>();
      live.forEach(i => {
        if (i.delivery_id) billedDc.add(String(i.delivery_id).trim().toLowerCase());
        if (i.dc_no) {
          String(i.dc_no).split(/[,;/]+/).forEach((s: string) => {
            const clean = s.trim().toLowerCase();
            if (clean) billedDc.add(clean);
          });
        }
        if (i.sales_order_id) {
          const sign = String(i.invoice_type) === 'Credit Note' ? -1 : 1;
          billedQty.set(String(i.sales_order_id), (billedQty.get(String(i.sales_order_id)) || 0) + sign * (Number(i.quantity) || 0));
        }
      });
      // Challans that are billed, and orders that are fully invoiced, no longer appear in the product list.
      if (d.data) {
        const unbilled = (d.data as any[]).filter(x => {
          const isBilled = String(x.status || '').trim().toLowerCase() === 'billed';
          const isCancelled = String(x.status || '').trim().toLowerCase() === 'cancelled';
          const xId = String(x.id || '').trim().toLowerCase();
          const xNo = String(x.delivery_no || '').trim().toLowerCase();
          return !isBilled && !isCancelled && (!xId || !billedDc.has(xId)) && (!xNo || !billedDc.has(xNo));
        });
        setDeliveries(unbilled);
      }
      setAccounts(b.accounts || []);
      // Items already in stock (not tied to any customer order) can be invoiced straight from inventory.
      const stockParts = ((p.data as any[]) || []).map(x => ({ ...x, part_code: x.part_no, kind: 'Part' }));
      const stockRaw = ((rm.data as any[]) || []).map(x => ({ id: `rm-${x.id}`, part_name: x.name, part_code: x.material_code, unit: x.uom, unit_price: x.unit_price, stock_qty: x.stock_qty, kind: 'Material' }));
      setPartsList([...stockParts, ...stockRaw]);
      if (q.data) setQuotesList(q.data as any[]);
      if (so.data) setSalesOrdersList((so.data as any[]).filter(o => {
        if (['Billed', 'Invoiced', 'Cancelled', 'Closed'].includes(String(o.status))) return false;
        const ordered = Number(o.quantity) || 0;
        return !(ordered > 0 && (billedQty.get(String(o.id)) || 0) >= ordered);
      }));
    }).catch(() => {});
    // Finished Goods category of the Inventory register, only the items with stock
    inventoryApi.filters().then(async (fl) => {
      const fg = (fl.categories || []).filter(c => String(c.code ?? '').toUpperCase() === 'FG' || /finish/i.test(String(c.name)));
      const pages = await Promise.all(fg.map(c => inventoryApi.items({ categoryId: c.id, search: null, supplierId: null, status: null, warehouseId: null, page: 1, pageSize: 500 })));
      if (!active) return;
      setFgItems(pages.flatMap(p => p.rows).filter(r => Number(r.current_stock) > 0 && r.name && r.item_status !== 'Inactive'));
    }).catch(() => { if (active) setFgItems([]); });
    return () => { active = false; };
  }, [company?.id, rows.length]);   // refreshed when an invoice is added, so billed items leave the list

  const view = async (r: InvoiceRow) => {
    setSelected(null);
    try {
      const [detail, itemResult] = await Promise.all([
        financeApi.invoice(r.id),
        supabase.from('cnc_invoice_items').select('id,description,hsn,quantity,unit,rate,gst_rate,discount_pct,amount').eq('invoice_id', r.id).order('line_no'),
      ]);
      setSelected({ ...detail, items: itemResult.data?.length ? itemResult.data as InvoiceDetail['items'] : detail.items });
      setPreviewOpen(true);
    }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to open invoice.'); }
  };
  // the document types the form can create: picking one of these tabs at the top also sets the form's Type
  const tabDocType = (t: string) => (['Sales Invoice', 'Estimated', 'Proforma Invoice', 'Quotation'].includes(t) ? t : 'Sales Invoice');
  const startNew = () => {
    setEditId('');
    setSelectedDcNos([]);
    setDcDropdownOpen(false);
    setDcSearch('');
    setShowAllCompaniesDc(false);
    setForm({ invoice_type: tabDocType(tab), invoice_date: todayISO(), customer_name: '', customer_id: '', due_days: '', po_no: '', dc_no: '', delivery_id: '', payment_terms: '' });
    setLines([{ description: '', hsn: '', quantity: '', unit: '', rate: '', gst_rate: '', discount_pct: '0' }]);
    setFormOpen(true);
  };
  const handleEditRow = async (r: InvoiceRow) => {
    setBusy(true);
    try {
      const detail = await financeApi.invoice(r.id);
      setSelected(detail);
      setEditId(detail.id);
      const parsedDcs = detail.dc_no ? String(detail.dc_no).split(/[,;/]+/).map((s: string) => s.trim()).filter(Boolean) : [];
      setSelectedDcNos(parsedDcs);
      setForm({
        id: detail.id,
        invoice_no: detail.invoice_no,
        invoice_type: detail.invoice_type,
        invoice_date: detail.invoice_date || todayISO(),
        due_date: detail.due_date || '',
        due_days: (detail.invoice_date && detail.due_date) ? diffDaysISO(detail.invoice_date, detail.due_date) : '',
        customer_name: detail.customer_name || '',
        customer_id: detail.customer_id || '',
        po_no: detail.po_no || '',
        dc_no: detail.dc_no || '',
        payment_terms: detail.payment_terms || ''
      });
      const quantity = Math.max(1, Number(detail.quantity || 1));
      const taxable = Number(detail.taxable_value || detail.basic_value || 0);
      const taxRate = taxable > 0 ? (Number(detail.cgst || 0) + Number(detail.sgst || 0) + Number(detail.igst || 0)) * 100 / taxable : 0;
      setLines(detail.items?.length
        ? detail.items.map(item => ({
            description: item.description,
            hsn: item.hsn || '',
            quantity: String(item.quantity ?? ''),
            unit: item.unit || '',
            rate: String(item.rate ?? ''),
            gst_rate: item.gst_rate != null ? String(item.gst_rate) : '',
            discount_pct: String(item.discount_pct || '0')
          }))
        : [{
            description: detail.part_name || '',
            hsn: '',
            quantity: String(quantity),
            unit: '',
            rate: String(taxable / quantity),
            gst_rate: String(taxRate),
            discount_pct: '0'
          }]
      );
      setFormOpen(true);
    } catch (e: any) {
      setError(e instanceof Error ? e.message : 'Unable to load invoice details for editing.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRow = async (r: InvoiceRow) => {
    if (!window.confirm(`Are you sure you want to delete invoice ${r.invoice_no}?`)) return;
    setBusy(true);
    try {
      if (r.dc_no) {
        const dcs = String(r.dc_no).split(/[,;/]+/).map(s => s.trim()).filter(Boolean);
        if (dcs.length) {
          try {
            await supabase.from('cnc_deliveries').update({ status: 'Delivered' }).in('delivery_no', dcs);
          } catch { /* ignore */ }
        }
      }
      if ((r as any)?.delivery_id) {
        try {
          await supabase.from('cnc_deliveries').update({ status: 'Delivered' }).eq('id', (r as any).delivery_id);
        } catch { /* ignore */ }
      }
      await supabase.from('cnc_invoice_items').delete().eq('invoice_id', r.id);
      const { error } = await supabase.from('cnc_invoices').delete().eq('id', r.id);
      if (error) throw error;
      await reload();
    } catch (e: any) {
      setError(e?.message || 'Unable to delete invoice.');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = () => {
    if (!selected || Number(selected.received) !== 0 || selected.cancelled) return;
    const item = selected.items?.[0];
    setEditId(selected.id);
    const parsedDcs = selected.dc_no ? String(selected.dc_no).split(/[,;/]+/).map((s: string) => s.trim()).filter(Boolean) : [];
    setSelectedDcNos(parsedDcs);
    setForm({ id: selected.id, invoice_no: selected.invoice_no, invoice_type: selected.invoice_type, invoice_date: selected.invoice_date || todayISO(), due_date: selected.due_date || '', due_days: (selected.invoice_date && selected.due_date) ? diffDaysISO(selected.invoice_date, selected.due_date) : '', customer_name: selected.customer_name || '', customer_id: selected.customer_id || '', po_no: selected.po_no || '', dc_no: selected.dc_no || '', payment_terms: selected.payment_terms || '' });
    const quantity = Math.max(1, Number(selected.quantity || 1));
    const taxable = Number(selected.taxable_value || selected.basic_value || 0);
    const taxRate = taxable > 0 ? (Number(selected.cgst || 0) + Number(selected.sgst || 0) + Number(selected.igst || 0)) * 100 / taxable : 0;
    setLines(selected.items?.length ? selected.items.map(item => ({ description: item.description, hsn: item.hsn || '', quantity: item.quantity, unit: item.unit || '', rate: item.rate, gst_rate: item.gst_rate, discount_pct: item.discount_pct || '0' })) : [{ description: selected.part_name || '', hsn: '', quantity: String(quantity), unit: '', rate: String(taxable / quantity), gst_rate: String(taxRate), discount_pct: '0' }]);
    setFormOpen(true);
  };
  const save = async (printAfter: boolean | unknown = false) => {
    // 1. Validate Company Name
    if (!form.customer_name?.trim()) {
      const msg = 'Please select or enter a Company Name before saving.';
      setError(msg);
      alert(msg);
      return;
    }

    // 2. Validate Lines Exist
    if (!lines || lines.length === 0) {
      const msg = 'Please add at least one product item.';
      setError(msg);
      alert(msg);
      return;
    }

    // 3. Validate each Line Item
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const partName = String(line.originalName || line.description || line.reference || '').trim();
      if (!partName) {
        const msg = `Please enter a Part Name / Product for item #${i + 1}.`;
        setError(msg);
        alert(msg);
        return;
      }
      const qty = Number(line.quantity);
      if (!line.quantity || isNaN(qty) || qty <= 0) {
        const msg = `Please enter a valid Quantity greater than 0 for item #${i + 1}.`;
        setError(msg);
        alert(msg);
        return;
      }
      const rate = Number(line.rate);
      if (line.rate === '' || line.rate === null || line.rate === undefined || isNaN(rate) || rate < 0) {
        const msg = `Please enter a valid Rate / Price for item #${i + 1}.`;
        setError(msg);
        alert(msg);
        return;
      }
    }

    setBusy(true);
    setError('');
    try {
      const items = lines.map(line => {
        const desc = String(line.originalName || line.description || line.reference || '').trim();
        // HSN: whatever is on the line wins; otherwise look the part up in the parts master
        // (the reference text carries the company / date / qty suffix, so match on the product name).
        const nameKey = String(line.originalName || splitProductAndRef(desc, allCompanies, form.customer_name).original || desc).trim().toLowerCase();
        const partMatch = nameKey ? partsList.find(p =>
          String(p.part_name || '').trim().toLowerCase() === nameKey ||
          String(p.part_code || '').trim().toLowerCase() === nameKey
        ) : undefined;
        return {
          ...line,
          description: desc,
          part_name: desc,
          hsn: String(line.hsn || partMatch?.hsn || '').trim(),
          quantity: Number(line.quantity),
          rate: Number(line.rate),
          gst_rate: line.gst_rate === '' || line.gst_rate == null ? null : Number(line.gst_rate),
          discount_pct: Number(line.discount_pct || 0)
        };
      });

      // Due Days wins when set; otherwise the stored due date (edit flow) is kept as-is.
      const dueDate = String(form.due_days ?? '').trim() !== '' && form.invoice_date
        ? addDaysISO(form.invoice_date, Number(form.due_days))
        : (form.due_date || '');
      const matchedCust = customers.find(x => x.id === form.customer_id || String(x.name || '').trim().toLowerCase() === String(form.customer_name || '').trim().toLowerCase());
      const gstin = form.customer_gstin || matchedCust?.gst || matchedCust?.gstin || matchedCust?.gst_number || '';
      const address = form.billing_address || matchedCust?.address || [matchedCust?.city, matchedCust?.state, matchedCust?.pincode].filter(Boolean).join(', ') || matchedCust?.city || '';
      const customerId = form.customer_id || matchedCust?.id || '';

      const result = await financeApi.saveInvoice({
        ...form,
        invoice_no: String(form.invoice_no || '').trim() || (!editId ? typeAutoNo : '') || form.invoice_no,
        customer_id: customerId || null,
        customer_gstin: gstin || null,
        billing_address: address || null,
        due_date: dueDate,
        quantity: items.reduce((sum, item) => sum + item.quantity, 0),
        part_name: items.map(item => item.description).join(', ')
      }, items);

      // Mark all selected delivery rows as Billed
      const dcNosToBill = selectedDcNos.length > 0
        ? selectedDcNos
        : (form.dc_no ? String(form.dc_no).split(/[,;/]+/).map((s: string) => s.trim()).filter(Boolean) : []);

      if (isNonSalesDoc(form.invoice_type)) {
        // a Quotation / Proforma does not bill the delivery challan
      } else if (dcNosToBill.length > 0) {
        try {
          await supabase.from('cnc_deliveries').update({ status: 'Billed' }).in('delivery_no', dcNosToBill);
        } catch (e) {
          console.warn('Failed to update delivery status to Billed:', e);
        }
      } else if (form.delivery_id) {
        try {
          await supabase.from('cnc_deliveries').update({ status: 'Billed' }).eq('id', form.delivery_id);
        } catch (e) {}
      }
      
      const savedInvoiceRecord = {
        ...form,
        id: result.id,
        invoice_no: result.invoice_no || form.invoice_no || result.id,
        customer_name: form.customer_name,
        customer_id: customerId || null,
        customer_gstin: gstin || null,
        billing_address: address || null,
        due_date: dueDate,
        items,
        total: items.reduce((sum, item) => sum + (item.quantity * item.rate), 0),
      };

      await reload(1);

      if (printAfter === true) {
        try {
          await printInvoice(savedInvoiceRecord);
        } catch (printErr) {
          console.error('Print error:', printErr);
          alert('Invoice saved successfully! Could not trigger automatic print: ' + (printErr instanceof Error ? printErr.message : String(printErr)));
        }
      }

      if (editId) {
        // Editing an existing invoice still happens in the popup, which closes on save.
        setFormOpen(false);
        await view({ id: result.id } as InvoiceRow);
        // ...and the always-visible blank entry form is restored underneath it.
        startNew();
      } else {
        // Creating: keep the inline form on screen, confirm, then reset it for the next one.
        const invNum = result.invoice_no || result.id;
        setSavedNote(invNum);
        alert(`Invoice ${invNum} saved successfully!`);
        startNew();
        onSaved?.(String(invNum));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unable to save invoice.';
      setError(msg);
      alert('Error saving invoice: ' + msg);
    } finally {
      setBusy(false);
    }
  };
  const extractDueDays = (termsText: string): string => {
    const s = String(termsText || '').trim();
    if (!s) return '';
    const m = s.match(/\b(?:net\s*|credit\s*)?(\d{1,3})\s*(?:days?|d\b)/i) || s.match(/\b(\d{1,3})\s*days?\b/i);
    if (m) return m[1];
    if (/advance|immediate|cod|prior to dispatch/i.test(s)) return '0';
    return '';
  };

  const findQuoteTermsForDelivery = (d: any) => {
    if (!d) return '';
    const so = salesOrdersList.find(s =>
      (d.sales_order_id && String(s.id) === String(d.sales_order_id)) ||
      (d.sales_order_no && String(s.order_no) === String(d.sales_order_no))
    );
    if (so) {
      if (so.quotation_id || so.quote_no) {
        const q = quotesList.find(x =>
          (so.quotation_id && String(x.id) === String(so.quotation_id)) ||
          (so.quote_no && String(x.quote_no).trim().toLowerCase() === String(so.quote_no).trim().toLowerCase())
        );
        if (q?.payment_terms) return q.payment_terms;
      }
      if (so.payment_terms) return so.payment_terms;
    }
    const cust = String(d.customer_name || '').trim().toLowerCase();
    const part = String(d.part_name || '').trim().toLowerCase();
    if (cust) {
      const qByCustPart = quotesList.find(x =>
        String(x.customer || '').trim().toLowerCase() === cust &&
        (part && (String(x.part_name || '').trim().toLowerCase() === part || String(x.part_name || '').toLowerCase().includes(part))) &&
        x.payment_terms
      );
      if (qByCustPart?.payment_terms) return qByCustPart.payment_terms;
      const qByCust = quotesList.find(x => String(x.customer || '').trim().toLowerCase() === cust && x.payment_terms);
      if (qByCust?.payment_terms) return qByCust.payment_terms;
    }
    return '';
  };

  const findQuoteTermsForCustomer = (custName: string) => {
    const cust = String(custName || '').trim().toLowerCase();
    if (!cust) return '';
    const q = quotesList.find(x => String(x.customer || '').trim().toLowerCase() === cust && x.payment_terms);
    return q?.payment_terms || '';
  };

  const quotationTermsOptions = useMemo(() => {
    const list: { value: string; label: string }[] = [];
    const seen = new Set<string>();

    quotesList.forEach(q => {
      const pt = String(q.payment_terms || '').trim();
      if (pt && !seen.has(pt.toLowerCase())) {
        seen.add(pt.toLowerCase());
        list.push({ value: pt, label: q.customer ? `${pt} (${q.customer})` : pt });
      }
    });

    salesOrdersList.forEach(so => {
      const pt = String(so.payment_terms || '').trim();
      if (pt && !seen.has(pt.toLowerCase())) {
        seen.add(pt.toLowerCase());
        list.push({ value: pt, label: so.customer ? `${pt} (${so.customer})` : pt });
      }
    });

    try {
      const tl = loadTerms(company?.id);
      (tl.templates || []).forEach(t => {
        const m = t.body.match(/payment\s*terms?\s*:\s*([^\n\r.]+)/i);
        const termVal = m ? m[1].trim() : t.title;
        if (termVal && !seen.has(termVal.toLowerCase())) {
          seen.add(termVal.toLowerCase());
          list.push({ value: termVal, label: `${termVal} · ${t.title}` });
        }
      });
    } catch {}

    const standards = [
      '100% Advance',
      '50% Advance, 50% Before Dispatch',
      'Net 15 Days',
      'Net 30 Days',
      'Net 45 Days',
      'Net 60 Days',
      'Immediate / Against Delivery',
    ];
    standards.forEach(s => {
      if (!seen.has(s.toLowerCase())) {
        seen.add(s.toLowerCase());
        list.push({ value: s, label: s });
      }
    });

    return list;
  }, [quotesList, salesOrdersList, company?.id]);

  // Group all unbilled deliveries by unique DC number
  const dcGroups = useMemo(() => {
    const groups = new Map<string, {
      dcNo: string;
      customerName: string;
      customerId?: string;
      deliveryDate?: string;
      salesOrderId?: string;
      salesOrderNo?: string;
      poNo?: string;
      billingAddress?: string;
      status?: string;
      deliveryIds: string[];
      items: Array<{
        id: string;
        partName: string;
        qty: number;
        unit: string;
        rate: number | string;
        gstRate: number | string;
        hsn?: string;
      }>;
      totalQty: number;
    }>();

    (deliveries || []).forEach((d: any) => {
      const dcNo = String(d.delivery_no || d.id || '').trim();
      if (!dcNo) return;
      const existing = groups.get(dcNo);
      const qty = Number(d.dispatch_qty ?? d.quantity ?? 1) || 1;
      const unit = d.unit || 'Nos';
      const rate = d.unit_price ?? d.price ?? '';
      const gstRate = d.gst_rate ?? '18';
      const hsn = d.hsn ?? '';
      const item = {
        id: String(d.id),
        partName: String(d.part_name || '').trim(),
        qty,
        unit,
        rate,
        gstRate,
        hsn,
      };

      if (!existing) {
        groups.set(dcNo, {
          dcNo,
          customerName: String(d.customer_name || '').trim(),
          customerId: d.customer_id || '',
          deliveryDate: d.delivery_date || '',
          salesOrderId: d.sales_order_id || '',
          salesOrderNo: d.sales_order_no || '',
          poNo: d.po_no || d.customer_po_no || '',
          billingAddress: d.delivery_address || d.billing_address || '',
          status: d.status || 'Pending',
          deliveryIds: [String(d.id)],
          items: [item],
          totalQty: qty,
        });
      } else {
        existing.deliveryIds.push(String(d.id));
        existing.items.push(item);
        existing.totalQty += qty;
        if (!existing.poNo && (d.po_no || d.customer_po_no)) {
          existing.poNo = d.po_no || d.customer_po_no;
        }
        if (!existing.billingAddress && (d.delivery_address || d.billing_address)) {
          existing.billingAddress = d.delivery_address || d.billing_address;
        }
        if (!existing.customerName && d.customer_name) {
          existing.customerName = String(d.customer_name).trim();
        }
      }
    });

    return Array.from(groups.values());
  }, [deliveries]);

  // Filter DC groups based on selected company in form, search, etc.
  const filteredDcGroups = useMemo(() => {
    const q = dcSearch.toLowerCase().trim();
    const custKey = String(form.customer_name || '').trim().toLowerCase();
    const custId = String(form.customer_id || '').trim().toLowerCase();

    return dcGroups.filter(g => {
      if (!showAllCompaniesDc && (custKey || custId)) {
        const gCust = String(g.customerName || '').trim().toLowerCase();
        const gId = String(g.customerId || '').trim().toLowerCase();
        const matchesCompany = (custKey && gCust && (gCust === custKey || gCust.includes(custKey) || custKey.includes(gCust))) ||
          (custId && gId && gId === custId);
        if (!matchesCompany && !selectedDcNos.includes(g.dcNo)) {
          return false;
        }
      }

      if (!q) return true;
      const inDcNo = g.dcNo.toLowerCase().includes(q);
      const inCust = (g.customerName || '').toLowerCase().includes(q);
      const inPo = (g.poNo || '').toLowerCase().includes(q);
      const inParts = g.items.some(it => it.partName.toLowerCase().includes(q));
      return inDcNo || inCust || inPo || inParts;
    });
  }, [dcGroups, dcSearch, form.customer_name, form.customer_id, showAllCompaniesDc, selectedDcNos]);

  const toggleDcSelection = (dcNo: string) => {
    const nextSelected = selectedDcNos.includes(dcNo)
      ? selectedDcNos.filter(n => n !== dcNo)
      : [...selectedDcNos, dcNo];

    setSelectedDcNos(nextSelected);

    const chosen = dcGroups.filter(g => nextSelected.includes(g.dcNo));

    if (chosen.length > 0) {
      const primaryCust = chosen[0]?.customerName || form.customer_name || '';
      const matchedCust = customers.find(c => String(c.id || '') === String(chosen[0]?.customerId || ''))
        || findCustomerByName(primaryCust);
      const primaryCustId = matchedCust?.id || chosen[0]?.customerId || form.customer_id || '';
      const allPos = Array.from(new Set(chosen.map(g => g.poNo).filter(Boolean))).join(', ');
      const bestAddress = chosen.find(g => g.billingAddress)?.billingAddress || (matchedCust as any)?.address || form.billing_address || '';
      const bestSoId = chosen.find(g => g.salesOrderId)?.salesOrderId || form.sales_order_id || '';

      const qTerms = findQuoteTermsForCustomer(primaryCust);
      const days = qTerms ? extractDueDays(qTerms) : '';

      setForm((prev: any) => ({
        ...prev,
        dc_no: chosen.map(g => g.dcNo).join(', '),
        delivery_id: chosen[0]?.deliveryIds[0] || '',
        customer_name: primaryCust,
        customer_id: primaryCustId,
        po_no: allPos || prev.po_no,
        billing_address: bestAddress || prev.billing_address,
        sales_order_id: bestSoId || prev.sales_order_id,
        payment_terms: qTerms || prev.payment_terms,
        due_days: (days && (!prev.due_days || prev.due_days === '0')) ? days : prev.due_days,
      }));

      // Flatten items from all selected DCs into invoice lines
      const allLines = chosen.flatMap(g => g.items.map(it => {
        const partMatch = partsList.find(p =>
          String(p.part_name || '').trim().toLowerCase() === String(it.partName || '').trim().toLowerCase() ||
          String(p.part_code || '').trim().toLowerCase() === String(it.partName || '').trim().toLowerCase()
        );
        const s = splitProductAndRef(it.partName, allCompanies, g.customerName);
        const orig = s.original || it.partName;
        // The reference always names the challan's own company (the invoice company), even when the stored
        // product label still carries another company's name; its date/time stamp and quantity are kept.
        const fullRef = g.customerName
          ? formatFullReference(orig, g.customerName, s.dateTime || g.deliveryDate, s.qty || it.qty)
          : (s.reference || formatFullReference(orig, g.customerName, g.deliveryDate, it.qty));
        const rate = it.rate || partMatch?.unit_price || '';
        return {
          description: combineProductAndRef(orig, fullRef),
          originalName: orig,
          reference: fullRef,
          quantity: String(it.qty || 1),
          unit: it.unit || partMatch?.unit || 'Nos',
          rate: String(rate),
          gst_rate: String(it.gstRate || partMatch?.gst_rate || '18'),
          discount_pct: '0',
          hsn: it.hsn || partMatch?.hsn || '',
        };
      }));

      setLines(allLines.length > 0 ? allLines : [{ description: '', hsn: '', quantity: '', unit: '', rate: '', gst_rate: '', discount_pct: '0' }]);
    } else {
      setForm((prev: any) => ({
        ...prev,
        dc_no: '',
        delivery_id: '',
      }));
      setLines([{ description: '', hsn: '', quantity: '', unit: '', rate: '', gst_rate: '', discount_pct: '0' }]);
    }
  };

  const clearSelectedDcs = () => {
    setSelectedDcNos([]);
    setForm((prev: any) => ({
      ...prev,
      dc_no: '',
      delivery_id: '',
    }));
    setLines([{ description: '', hsn: '', quantity: '', unit: '', rate: '', gst_rate: '', discount_pct: '0' }]);
  };

  const chooseDelivery = (id: string) => {
    const d = deliveries.find(x => String(x.id) === id);
    if (!d) return;
    const dcNo = String(d.delivery_no || d.id || '').trim();
    if (dcNo) {
      if (!selectedDcNos.includes(dcNo)) {
        toggleDcSelection(dcNo);
      }
    }
  };
  const recordReceipt = async () => {
    if (!selected) return;
    try {
      const f = await financeApi.bankFilters();
      if (!f.accounts?.length) { setError('No bank or cash accounts are configured.'); return; }
      setAccounts(f.accounts);
      setPayment({ account_id: f.accounts[0].id, amount: selected.balance, txn_date: todayISO(), mode: '', reference_no: selected.invoice_no });
      setPayOpen(true);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load accounts.'); }
  };
  const saveReceipt = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await financeApi.addBankEntry({ direction: 'IN', account_id: payment.account_id, amount: payment.amount, txn_date: payment.txn_date, mode: payment.mode, reference_no: payment.reference_no, description: 'Receipt against ' + selected.invoice_no, party_type: 'Customer', party_name: selected.customer_name, customer_id: selected.customer_id, invoice_id: selected.id });
      setPayOpen(false); await reload(); setSelected(await financeApi.invoice(selected.id));
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to record receipt.'); }
    finally { setBusy(false); }
  };
  const exportRows = async () => {
    setBusy(true);
    try {
      const out: InvoiceRow[] = [];
      for (let p = 1; p <= Math.max(1, Math.ceil(total / 500)); p++) {
        const r = await financeApi.invoices({ type: tab || null, status: effFilters.status || null, customer: effFilters.customer || null, search: effFilters.search, from: effFilters.from || undefined, to: effFilters.to || undefined, page: p, pageSize: 500 });
        out.push(...r.rows); if (out.length >= r.total) break;
      }
      exportCsv('Invoices_' + todayISO(), [['Invoice No','Date','Company','PO No','DC No','Basic Value','CGST','SGST','IGST','Total','Received','Balance','Status'], ...out.map(r => [r.invoice_no,r.invoice_date||'',r.customer_name||'',r.po_no||'',r.dc_no||'',r.basic_value,r.cgst,r.sgst,r.igst,r.total,r.received,r.balance,r.status])]);
    } catch (e) { setError(e instanceof Error ? e.message : 'Export failed.'); }
    finally { setBusy(false); }
  };
  // The invoice as the PDF layout (same document as Download), built from a saved invoice record.
  const buildInvoicePdfInput = async (inv: any) => {
    const comp = await fetchCompanyPrintDetails((company as any)?.id);
    const basic = Number(inv.basic_value ?? inv.taxable_value ?? 0) || 0;
    const disc = Number(inv.discount_amount ?? inv.discount ?? 0) || 0;
    const sub = Number(inv.subtotal) || (basic + disc);
    const cg = Number(inv.cgst) || 0;
    const sg = Number(inv.sgst) || 0;
    const ig = Number(inv.igst) || 0;
    const rateOf = (a: number) => (basic > 0 && a > 0 ? Math.round((a / basic) * 10000) / 100 : null);
    let dcDate: string | null = null;
    if (inv.dc_no) {
      try {
        const firstDc = String(inv.dc_no).split(/[,;/]+/)[0]?.trim();
        const dr = await supabase.from('cnc_deliveries').select('delivery_date').eq('delivery_no', firstDc || inv.dc_no).order('created_at').limit(1).maybeSingle();
        if (!dr.error && dr.data) dcDate = (dr.data as any).delivery_date || null;
      } catch { /* date stays empty */ }
    }
    const custMatch: any = (customers || []).find((x: any) =>
      String(x.name || '').trim().toLowerCase() === String(inv.customer_name || '').trim().toLowerCase() ||
      String(x.id || '') === String(inv.customer_id || '')
    ) || {};
    const partyAddress = inv.billing_address || custMatch.address || [custMatch.city, custMatch.state, custMatch.pincode].filter(Boolean).join(', ') || custMatch.city || '';
    const partyGstin = inv.customer_gstin || custMatch.gst || custMatch.gstin || custMatch.gst_number || '';
    const partyCode = String(custMatch.id || inv.customer_id || '');
    return {
      companyName: company?.company_name || 'ARGUS CNC',
      companyGstin: comp.gstin,
      title: invoiceDocTitle(inv.invoice_type),
      docType: inv.invoice_type || 'Sales Invoice',
      docNo: inv.invoice_no,
      invDate: inv.invoice_date,
      partyName: inv.customer_name || '',
      partyAddress,
      partyCode,
      partyGstin,
      dcNo: inv.dc_no || '',
      dcDate,
      poNo: inv.po_no || '',
      items: (inv.items || []).map((item: any) => {
        const q = Number(item.quantity) || 0;
        const r = Number(item.rate) || 0;
        return { description: item.description || '', hsn: item.hsn || '', qty: q, unit: item.unit || '', price: r, amount: Number(item.amount ?? q * r) || 0 };
      }),
      subtotal: sub,
      discountAmount: disc,
      basicValue: basic,
      cgstRate: rateOf(cg), cgstAmt: cg,
      sgstRate: rateOf(sg), sgstAmt: sg,
      igstRate: rateOf(ig), igstAmt: ig,
      roundOff: Number(inv.round_off) || 0,
      grandTotal: Number(inv.total ?? inv.grand_total ?? inv.total_amount ?? inv.amount ?? 0) || Math.round((basic + cg + sg + ig + (Number(inv.round_off) || 0)) * 100) / 100,
      bankLines: comp.bankLines,
      terms: defaultTermsText((company as any)?.id),
    };
  };
  // Print opens the browser's print box on the real invoice PDF (not a plain table).
  const printInvoice = async (invToPrint?: any) => {
    let inv = invToPrint || selected;
    if (!inv) { setError('Select an invoice to print.'); return; }
    try {
      // A just-saved record only has what the form held; read it back so the tax and totals are the stored ones.
      if (inv.id && (inv.basic_value == null || inv.total == null || !(inv.items || []).length)) {
        try { inv = await financeApi.invoice(inv.id); } catch { /* print what we have */ }
      }
      const input = await buildInvoicePdfInput(inv);
      await printBuilt('invoice', (copyLabel, into) => buildSalesInvoiceDocument({ ...input, copyLabel: copyLabel || undefined }, into), String(inv.invoice_no || 'Invoice'));
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to print the invoice.'); }
  };
  const downloadInvoice = async () => {
    if (!selected) { setError('Select an invoice first.'); return; }
    try {
      await downloadSalesInvoice(await buildInvoicePdfInput(selected));
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to generate the invoice PDF.'); }
  };
  const cancelInvoice = async () => {
    if (!selected) return; const reason = window.prompt('Reason for cancellation:'); if (!reason?.trim()) return;
    setBusy(true); try { await financeApi.cancelInvoice(selected.id, reason); await reload(); setSelected(await financeApi.invoice(selected.id)); } catch (e) { setError(e instanceof Error ? e.message : 'Unable to cancel invoice.'); } finally { setBusy(false); }
  };
  const createCreditNote = async () => {
    if (!selected) return; const reason = window.prompt('Reason for credit note:'); if (!reason?.trim()) return;
    setBusy(true); try { const r = await financeApi.creditNote(selected.id, reason); await reload(); setSelected(await financeApi.invoice(r.id)); } catch (e) { setError(e instanceof Error ? e.message : 'Unable to create credit note.'); } finally { setBusy(false); }
  };
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const [tableStatusFilter, setTableStatusFilter] = useState('All');

  // Customer master lookups by name, tolerant of case, dots and spacing ("TRU AXIS PRECISION." = "Tru Axis Precision").
  const normCo = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const findCustomerByName = (name: unknown) => {
    const n = normCo(name);
    if (!n) return undefined;
    return customers.find(c => normCo(c.name) === n)
      || (n.length >= 6 ? customers.find(c => { const cn = normCo(c.name); return cn.length >= 6 && (cn.startsWith(n) || n.startsWith(cn)); }) : undefined);
  };
  /** A customer whose full name appears in the text (longest name wins). */
  const customerNamedIn = (text: unknown): string => {
    const t = ` ${normCo(text)} `;
    const hit = [...customers].filter(c => normCo(c.name).length >= 4)
      .sort((a, b) => normCo(b.name).length - normCo(a.name).length)
      .find(c => t.includes(` ${normCo(c.name)} `));
    return hit ? String(hit.name) : '';
  };

  const allCompanies = useMemo(() => {
    const set = new Set<string>();
    rows.forEach(r => {
      const c = (r.customer_name || '').trim();
      if (c) set.add(c);
    });
    customers.forEach(c => {
      if (c?.name) set.add(String(c.name).trim());
    });
    companyOptions.forEach(c => {
      if (c && c !== 'All Companies') set.add(c);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rows, customers, companyOptions]);
  /** What the Reference box offers: open delivery challans, every item of open sales orders (invoice without a DC),
   *  and Finished Goods in stock. */
  const refOptions = useMemo(() => {
    const out: { key: string; value: string; label: string }[] = [];
    const seen = new Set<string>();
    const add = (key: string, value: string, label: string) => {
      const v = value.trim();
      if (!v || seen.has(v)) return;
      seen.add(v); out.push({ key, value: v, label });
    };
    deliveries.forEach((d: any) => {
      const sp = splitProductAndRef(d.part_name || '', allCompanies, d.customer_name);
      const dt = sp.dateTime || (d.delivery_date ? formatDate(d.delivery_date) : '');
      const disp = formatFullReference(sp.original, d.customer_name, dt || d.delivery_no, d.dispatch_qty ?? d.quantity);
      add(`dlv-${d.id}`, disp, `DC ${d.delivery_no || ''}`.trim());
    });
    salesOrdersList.forEach((so: any) => {
      let items: any[] = [];
      try { items = typeof so.items === 'string' ? JSON.parse(so.items) : (so.items || []); } catch { items = []; }
      const named = Array.isArray(items) ? items.filter((it: any) => String(it?.partName || it?.productName || it?.part_name || it?.description || '').trim()) : [];
      if (named.length) {
        named.forEach((it: any, i: number) => {
          const nm = String(it.partName || it.productName || it.part_name || it.description).trim();
          const sp = splitProductAndRef(nm, allCompanies, so.customer);
          add(`so-${so.id}-${i}`, formatFullReference(sp.original, so.customer, so.order_no, it.quantity ?? it.qty ?? ''), `Sales order ${so.order_no || ''} (no DC needed)`);
        });
      } else {
        const sp = splitProductAndRef(so.part_name || '', allCompanies, so.customer);
        add(`so-${so.id}`, formatFullReference(sp.original, so.customer, sp.dateTime || so.order_no, so.quantity), `Sales order ${so.order_no || ''} (no DC needed)`);
      }
    });
    fgItems.forEach((it: any) => add(`fg-${it.kind}-${it.id}`, String(it.name), `Finished Goods · in stock: ${Number(it.current_stock)} ${it.unit || ''}`.trim()));
    return out;
  }, [deliveries, salesOrdersList, fgItems, allCompanies]);
  const refOptionValues = useMemo(() => new Set(refOptions.map(o => o.value)), [refOptions]);

  const allStatuses = ['Paid', 'Partially Paid', 'Overdue', 'Pending', 'Proforma', 'Credit Note', 'Cancelled'];

  const filteredRows = useMemo(() => {
    return rows.filter(r => {
      const matchesCompany = !companyFilter || companyFilter === 'All Companies' ||
        (r.customer_name || '').trim().toLowerCase() === companyFilter.trim().toLowerCase();
      const matchesStatus = !tableStatusFilter || tableStatusFilter === 'All' ||
        (r.status || '').trim().toLowerCase() === tableStatusFilter.trim().toLowerCase();
      return matchesCompany && matchesStatus;
    });
  }, [rows, companyFilter, tableStatusFilter]);

  // Sorts the invoices on this page (the list is loaded ten at a time).
  const sort = useSort<InvoiceRow>({
    ts: (r) => stamps[r.id]?.updated_at || stamps[r.id]?.created_at || String(r.invoice_date || ''),
    date: (r) => String(r.invoice_date || ''),
    invoice_no: (r) => String(r.invoice_no || ''),
    company: (r) => String(r.customer_name || '').toLowerCase(),
    po: (r) => String(r.po_no || '').toLowerCase(),
    basic: (r) => Number(String(r.basic_value ?? '').replace(/[^0-9.-]/g, '')) || 0,
    cgst: (r) => Number(String(r.cgst ?? '').replace(/[^0-9.-]/g, '')) || 0,
    sgst: (r) => Number(String(r.sgst ?? '').replace(/[^0-9.-]/g, '')) || 0,
    igst: (r) => Number(String(r.igst ?? '').replace(/[^0-9.-]/g, '')) || 0,
    total: (r) => Number(String(r.total ?? '').replace(/[^0-9.-]/g, '')) || 0,
    received: (r) => Number(String(r.received ?? '').replace(/[^0-9.-]/g, '')) || 0,
    balance: (r) => Number(String(r.balance ?? '').replace(/[^0-9.-]/g, '')) || 0,
    status: (r) => String(r.status || '').toLowerCase(),
  });
  const displayedRows = useMemo(() => sort.apply(filteredRows), [filteredRows, sort.key, sort.dir, stamps]);

  const invInput = 'h-6 px-1.5 py-0 text-[11px] font-medium rounded border border-[color:var(--entry-border)] bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-brand-500 shadow-none';
  const invLbl = 'whitespace-nowrap text-[9px] font-bold text-slate-600 uppercase tracking-tight';

  const renderInvField = (label: string, children: React.ReactNode, required?: boolean) => (
    <div className="inline-flex items-center gap-1 shrink-0">
      <span className={invLbl}>
        {label}{required && <span className="text-red-500 ml-0.5">*</span>}
      </span>
      {children}
    </div>
  );

  // The invoice fields live in exactly one place: rendered by the always-visible
  // New Invoice card above the table, and by the popup used when editing a record.
  const invoiceFormBody = (<>
      {/* Row 1: Header Fields */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {renderInvField("Type", (
          <select className={`${invInput} w-[6.5rem]`} value={form.invoice_type} onChange={e=>setForm({...form,invoice_type:e.target.value})}>
            <option>Sales Invoice</option>
            <option>Estimated</option>
            <option>Proforma Invoice</option>
            <option>Quotation</option>
          </select>
        ))}
        {renderInvField("Invoice No", (
          <input className={`${invInput} w-[6.5rem]`} value={form.invoice_no||''} onChange={e=>setForm({...form,invoice_no:e.target.value})} placeholder={typeAutoNo || "Auto if blank"} title={typeAutoNo ? `Left blank, this ${form.invoice_type} gets ${typeAutoNo} (its own number format)` : undefined}/>
        ))}
        {isSuperAdmin && !editId && (
          <button type="button" onClick={() => void openRenumber()}
            title="Renumber old invoices in date order (Super Admin)"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-orange-300 bg-white px-2 text-[11px] font-bold text-orange-700 hover:bg-orange-50">
            <ListOrdered size={12} /> Renumber
          </button>
        )}
        {renderInvField("Delivery Challan", (
          <div className="relative inline-flex items-center" ref={dcDropdownRef}>
            <div
              onClick={() => setDcDropdownOpen(!dcDropdownOpen)}
              className={`${invInput} w-[9.5rem] sm:w-[11.5rem] flex items-center justify-between gap-1 cursor-pointer select-none bg-white hover:bg-slate-50`}
              title={form.dc_no ? `Selected: ${form.dc_no}` : "Click to select Delivery Challan(s)"}
            >
              <span className="truncate text-[11px] font-medium text-slate-800">
                {selectedDcNos.length > 0
                  ? `${selectedDcNos.length} DC${selectedDcNos.length > 1 ? 's' : ''}: ${selectedDcNos.join(', ')}`
                  : (form.dc_no ? form.dc_no : (dcGroups.length > 0 ? `Pick DC (${dcGroups.length})` : 'Type or pick DC no'))}
              </span>
              <div className="flex items-center gap-1 shrink-0 text-slate-400">
                {selectedDcNos.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); clearSelectedDcs(); }}
                    className="hover:text-rose-600 px-0.5 rounded cursor-pointer font-bold text-[10px] text-slate-400"
                    title="Clear DC selection"
                  >
                    ✕
                  </button>
                )}
                <ChevronDown className={`w-3.5 h-3.5 transition-transform text-slate-500 ${dcDropdownOpen ? 'rotate-180' : ''}`} />
              </div>
            </div>

            {dcDropdownOpen && (
              <div
                className="absolute top-full left-0 mt-1 w-[22rem] sm:w-[26rem] bg-white rounded-lg shadow-2xl border border-slate-300 p-2 z-[9999] text-xs space-y-1.5"
                onClick={e => e.stopPropagation()}
              >
                {/* Search & scope header */}
                <div className="space-y-1">
                  <div className="relative flex items-center">
                    <Search className="w-3.5 h-3.5 absolute left-2 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Search DC no, company, part..."
                      value={dcSearch}
                      onChange={e => setDcSearch(e.target.value)}
                      className="w-full pl-7 pr-2 py-1 text-xs border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-brand-500"
                      autoFocus
                    />
                  </div>
                  {form.customer_name && (
                    <div className="flex items-center justify-between text-[10px] text-slate-600 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                      <span className="truncate max-w-[15rem]">Company: <strong className="text-brand-700">{form.customer_name}</strong></span>
                      <button
                        type="button"
                        onClick={() => setShowAllCompaniesDc(!showAllCompaniesDc)}
                        className="text-brand-600 hover:text-brand-800 font-semibold underline shrink-0 cursor-pointer ml-1"
                      >
                        {showAllCompaniesDc ? "Filter by company" : "Show all companies"}
                      </button>
                    </div>
                  )}
                </div>

                {/* DC List with Checkboxes */}
                <div className="max-h-60 overflow-y-auto space-y-1 pr-0.5">
                  {filteredDcGroups.length === 0 ? (
                    <div className="text-center py-5 text-slate-400 text-xs">
                      No unbilled delivery challans found.
                    </div>
                  ) : (
                    filteredDcGroups.map((g) => {
                      const isChecked = selectedDcNos.includes(g.dcNo);
                      return (
                        <label
                          key={g.dcNo}
                          className={`flex items-start gap-2 p-1.5 rounded border transition-colors cursor-pointer select-none ${isChecked ? 'bg-purple-50/80 border-purple-300 ring-1 ring-purple-200' : 'bg-slate-50/60 border-slate-200 hover:bg-slate-100/80'}`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleDcSelection(g.dcNo)}
                            className="mt-0.5 h-3.5 w-3.5 accent-purple-600 rounded cursor-pointer shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono font-bold text-slate-800 text-[11px]">{g.dcNo}</span>
                              <span className="text-[10px] text-slate-500 font-medium">{g.deliveryDate || ''}</span>
                            </div>
                            <div className="font-semibold text-brand-700 text-[11px] truncate">{g.customerName || 'No Company'}</div>
                            <div className="text-[10px] text-slate-600 line-clamp-1 mt-0.5" title={g.items.map(it => `${it.partName} (${it.qty} ${it.unit})`).join(' · ')}>
                              {g.items.map(it => `${it.partName} (${it.qty} ${it.unit})`).join(' · ')}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[9px] text-slate-500">
                              <span className="font-bold text-slate-700">Total: {g.totalQty} pcs</span>
                              {g.poNo && <span className="bg-slate-200/80 text-slate-700 px-1 rounded font-medium">PO: {g.poNo}</span>}
                              {g.items.length > 1 && <span className="text-purple-700 font-semibold">{g.items.length} items</span>}
                            </div>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-between pt-1 border-t border-slate-200 text-[11px]">
                  <span className="text-slate-600 font-medium">
                    {selectedDcNos.length} DC{selectedDcNos.length !== 1 ? 's' : ''} selected
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedDcNos.length > 0 && (
                      <button
                        type="button"
                        onClick={clearSelectedDcs}
                        className="text-rose-600 hover:underline text-[11px] font-medium"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDcDropdownOpen(false)}
                      className="px-2 py-0.5 text-[11px] font-bold rounded bg-brand-600 text-white hover:bg-brand-700 shadow-xs"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ))}
        {renderInvField("Company", (
          <select className={`${invInput} w-[8.5rem]`} title={form.billing_address || ''} value={(() => {
            const mine = customerRows.filter(r => String(r.c.id) === String(form.customer_id || ''));
            const k = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
            return (mine.find(r => r.address && k(r.address) === k(String(form.billing_address || ''))) || mine[0])?.value || '';
          })()} onChange={e=>{
            const row = customerRows.find(r => r.value === e.target.value);
            const c = row?.c;
            const cName = c?.name || '';
            const qTerms = findQuoteTermsForCustomer(cName);
            const days = qTerms ? extractDueDays(qTerms) : '';
            const cGst = c?.gst || c?.gstin || c?.gst_number || '';
            const cAddr = row?.address || c?.address || [c?.city, c?.state, c?.pincode].filter(Boolean).join(', ') || c?.city || '';
            setForm({
              ...form,
              customer_id: c ? String(c.id) : '',
              customer_name: cName,
              customer_gstin: cGst,
              billing_address: cAddr,
              payment_terms: qTerms || form.payment_terms,
              due_days: (days && (!form.due_days || form.due_days === '0')) ? days : form.due_days,
            });
          }}>
            <option value="">Select company</option>
            {customerRows.map(r=><option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        ), true)}
        {renderInvField("Date", (
          <input type="date" className={`${invInput} w-[6.5rem]`} value={form.invoice_date} onChange={e=>setForm({...form,invoice_date:e.target.value})}/>
        ))}
        {renderInvField("Due Days", (
          <div className="inline-flex items-center gap-1">
            <input type="number" min={0} className={`${invInput} w-[2.75rem]`} value={form.due_days||''} onChange={e=>setForm({...form,due_days:e.target.value})} placeholder="Days"/>
            {form.due_days !== '' && form.invoice_date && addDaysISO(form.invoice_date, Number(form.due_days)) ? <span className="text-[9px] text-slate-500 whitespace-nowrap">due {addDaysISO(form.invoice_date, Number(form.due_days)).split('-').reverse().join('-')}</span> : null}
          </div>
        ))}
        {renderInvField("PO No", (
          <input className={`${invInput} w-[5rem]`} placeholder="PO No" value={form.po_no||''} onChange={e=>setForm({...form,po_no:e.target.value})}/>
        ))}
        {renderInvField("Payment Terms", (
          <select
            className={`${invInput} w-[9.5rem] sm:w-[11.5rem]`}
            value={form.payment_terms || ''}
            onChange={e => {
              const val = e.target.value;
              if (val === '__custom__') {
                const custom = window.prompt('Enter custom payment terms:', form.payment_terms || '');
                if (custom !== null) {
                  const days = extractDueDays(custom);
                  setForm({
                    ...form,
                    payment_terms: custom,
                    due_days: (days && (!form.due_days || form.due_days === '0')) ? days : form.due_days,
                  });
                }
                return;
              }
              const days = extractDueDays(val);
              setForm({
                ...form,
                payment_terms: val,
                due_days: (days && (!form.due_days || form.due_days === '0')) ? days : form.due_days,
              });
            }}
          >
            <option value="">Select terms…</option>
            {form.payment_terms && !quotationTermsOptions.some(o => o.value.toLowerCase() === String(form.payment_terms).toLowerCase()) && (
              <option value={form.payment_terms}>★ {form.payment_terms}</option>
            )}
            <optgroup label="Quotation Terms">
              {quotationTermsOptions.map((opt, i) => (
                <option key={`term-${i}`} value={opt.value}>
                  {opt.label || opt.value}
                </option>
              ))}
            </optgroup>
            <option value="__custom__">+ Enter Custom Terms…</option>
          </select>
        ))}
      </div>

      {/* Row 2: Product Line(s) */}
      <div className="space-y-1">
        {lines.map((line,index)=>{
          const q = Number(line.quantity) || 0;
          const r = Number(line.rate) || 0;
          const disc = Number(line.discount_pct) || 0;
          const gst = Number(line.gst_rate) || 0;
          const baseAmt = q * r * (1 - disc / 100);
          const totalAmt = baseAmt * (1 + gst / 100);
          /** Fills the line (and the header) from a reference: a picked list entry, or text typed and then left. */
          const resolveReference = (val: string, picked: boolean) => {
                  // read the reference on its own: the Company already on the form (from an earlier pick)
                  // must not be taken as the company of this reference
                  const split = splitProductAndRef(val, allCompanies, '', line.quantity);
                  const orig = split.original;
                  const key = orig.trim().toLowerCase();
                  // the company written in the reference: a known customer named in the text, else the parsed one
                  const textCust = customerNamedIn(val) || split.company || '';
                  const compKey = (textCust || form.customer_name || '').trim().toLowerCase();

                  // Look up matching delivery
                  const dMatch = deliveries.find(d => {
                    const dCust = String(d.customer_name || '').trim().toLowerCase();
                    const dPart = String(d.part_name || '').trim().toLowerCase();
                    const dOrig = splitProductAndRef(d.part_name || '').original.toLowerCase();
                    const dNo = String(d.delivery_no || '').trim().toLowerCase();
                    const custMatches = !compKey || dCust === compKey;
                    return custMatches && (dPart === key || dOrig === key || dNo === key || (picked && dPart.includes(key)));
                  }) || deliveries.find(d => {
                    const dPart = String(d.part_name || '').trim().toLowerCase();
                    const dOrig = splitProductAndRef(d.part_name || '').original.toLowerCase();
                    return dPart === key || dOrig === key;
                  });

                  // Look up matching sales order
                  const soMatch = salesOrdersList.find(s => {
                    const sCust = String(s.customer || s.customer_name || '').trim().toLowerCase();
                    const custMatches = !compKey || sCust === compKey;
                    if (!custMatches) return false;
                    let items: any[] = [];
                    try { items = typeof s.items === 'string' ? JSON.parse(s.items) : (s.items || []); } catch {}
                    const inItems = Array.isArray(items) && items.some((it: any) => {
                      const itName = String(it.partName || it.productName || it.part_name || it.description || '').trim().toLowerCase();
                      const itOrig = splitProductAndRef(itName).original.toLowerCase();
                      return itName === key || itOrig === key;
                    });
                    const sPart = String(s.part_name || '').trim().toLowerCase();
                    const sOrig = splitProductAndRef(s.part_name || '').original.toLowerCase();
                    return inItems || sPart === key || sOrig === key;
                  });

                  // Look up matching quotation
                  const qMatch = quotesList.find(q => {
                    const qCust = String(q.customer || '').trim().toLowerCase();
                    const custMatches = !compKey || qCust === compKey;
                    const qPart = String(q.part_name || '').trim().toLowerCase();
                    const qOrig = splitProductAndRef(q.part_name || '').original.toLowerCase();
                    return custMatches && (qPart === key || qOrig === key || (picked && qPart.includes(key)));
                  });

                  // Look up matching parts master
                  const pMatch = partsList.find(p =>
                    String(p.part_name || '').trim().toLowerCase() === key ||
                    String(p.part_code || '').trim().toLowerCase() === key
                  );

                  const targetCustRaw = textCust || dMatch?.customer_name || soMatch?.customer || soMatch?.customer_name || qMatch?.customer || form.customer_name || '';
                  // match the customer master loosely (case, dots, extra spaces) so the Company dropdown fills in
                  const custMatch = findCustomerByName(targetCustRaw)
                    || (dMatch?.customer_id ? customers.find(c => String(c.id) === String(dMatch.customer_id)) : undefined);
                  const targetCust = String(custMatch?.name || targetCustRaw);

                  const dtRef = split.dateTime || (dMatch?.delivery_date ? formatDate(dMatch.delivery_date) : '');
                  // The product name alone: a company name left on the end of it (the customer is known now) is dropped.
                  const tail = ` - ${targetCust.trim()}`.toLowerCase();
                  const prodName = targetCust.trim() && orig.toLowerCase().endsWith(tail) ? orig.slice(0, orig.length - tail.length).trim() : orig;
                  const fullRef = (split.company && split.reference) || formatFullReference(prodName, targetCust, dtRef, split.qty || dMatch?.dispatch_qty || dMatch?.quantity || soMatch?.quantity);
                  const combined = combineProductAndRef(prodName, fullRef);

                  // Resolve quantity
                  let resolvedQty = '';
                  if (split.qty) resolvedQty = split.qty;
                  else if (dMatch?.dispatch_qty != null && Number(dMatch.dispatch_qty) > 0) resolvedQty = String(dMatch.dispatch_qty);
                  else if (dMatch?.quantity != null && Number(dMatch.quantity) > 0) resolvedQty = String(dMatch.quantity);
                  else if (soMatch?.quantity != null && Number(soMatch.quantity) > 0) resolvedQty = String(soMatch.quantity);
                  else if (qMatch?.quantity != null && Number(qMatch.quantity) > 0) resolvedQty = String(qMatch.quantity);

                  const fgMatch = !pMatch ? fgItems.find(it => String(it.name || '').trim().toLowerCase() === key || String(it.code || '').trim().toLowerCase() === key) : undefined;
                  const resolvedUnit = pMatch?.unit || fgMatch?.unit || dMatch?.unit || soMatch?.unit || 'Nos';
                  const resolvedHsn = pMatch?.hsn || pMatch?.hsn_code || dMatch?.hsn || (soMatch as any)?.hsn || '';

                  // Resolve unit price / rate
                  let resolvedRate = '';
                  if (dMatch?.unit_price != null && Number(dMatch.unit_price) > 0) resolvedRate = String(dMatch.unit_price);
                  else if (dMatch?.price != null && Number(dMatch.price) > 0) resolvedRate = String(dMatch.price);
                  else if (pMatch?.unit_price != null && Number(pMatch.unit_price) > 0) resolvedRate = String(pMatch.unit_price);
                  else if (fgMatch && Number(fgMatch.rate) > 0) resolvedRate = String(fgMatch.rate);
                  else if (qMatch?.unit_price != null && Number(qMatch.unit_price) > 0) resolvedRate = String(qMatch.unit_price);
                  else if (soMatch?.value && soMatch?.quantity && Number(soMatch.quantity) > 0) resolvedRate = String((Number(soMatch.value) / Number(soMatch.quantity)).toFixed(2));

                  const resolvedGst = pMatch?.gst_rate != null ? String(pMatch.gst_rate) : (dMatch?.gst_rate != null ? String(dMatch.gst_rate) : (qMatch?.gst_percent != null ? String(qMatch.gst_percent) : '18'));

                  // Resolve payment terms & due days from quotation / order
                  const qTerms = dMatch ? findQuoteTermsForDelivery(dMatch) : (soMatch?.payment_terms || qMatch?.payment_terms || findQuoteTermsForCustomer(targetCust));
                  const days = qTerms ? extractDueDays(qTerms) : '';

                  // Update line items
                  setLines(lines.map((x, i) => i === index ? {
                    ...x,
                    originalName: prodName,
                    reference: fullRef,
                    description: combined,
                    hsn: resolvedHsn || x.hsn || '',
                    quantity: resolvedQty || x.quantity || '1',
                    unit: resolvedUnit || x.unit || 'Nos',
                    rate: resolvedRate || x.rate || '',
                    gst_rate: resolvedGst || x.gst_rate || '18',
                  } : x));

                  // Update header form with all DB details
                  setForm((prev: any) => ({
                    ...prev,
                    customer_name: targetCust || prev.customer_name,
                    customer_id: custMatch?.id || prev.customer_id,
                    customer_gstin: custMatch ? ((custMatch as any).gst || (custMatch as any).gstin || (custMatch as any).gst_number || prev.customer_gstin) : prev.customer_gstin,
                    delivery_id: dMatch ? String(dMatch.id) : prev.delivery_id,
                    dc_no: dMatch?.delivery_no || prev.dc_no,
                    sales_order_id: dMatch?.sales_order_id || soMatch?.id || prev.sales_order_id,
                    po_no: dMatch?.po_no || dMatch?.customer_po_no || soMatch?.po_no || soMatch?.customer_po_no || prev.po_no,
                    billing_address: dMatch?.delivery_address || dMatch?.billing_address || (custMatch as any)?.address || (custMatch as any)?.billing_address || prev.billing_address,
                    payment_terms: qTerms || prev.payment_terms,
                    due_days: (days && (!prev.due_days || prev.due_days === '0')) ? days : prev.due_days,
                  }));
          };
          return (
            <div key={index} className="flex flex-wrap items-center gap-1.5 rounded border border-slate-200/90 bg-white/70 px-1.5 py-0.5">
              <span className={invLbl}>Reference:</span>
              <input
                autoComplete="off"
                className={`${invInput} flex-1 min-w-[24rem] sm:min-w-[30rem]`}
                list="inv-product-list"
                placeholder="Product - Company - Date/Time - Qty"
                title={line.reference || "Full Reference (Product - Company - Date/Time - Qty)"}
                value={line.reference ?? (splitProductAndRef(line.description || '', allCompanies, form.customer_name, line.quantity).reference || '')}
                onChange={e => {
                  const val = e.target.value;
                  // typing only filters the list; the line is filled when an entry is picked (or the box is left)
                  if (!refOptionValues.has(val.trim())) {
                    refTyped.current.add(index);
                    setLines(lines.map((x, i) => i === index ? { ...x, reference: val } : x));
                    return;
                  }
                  refTyped.current.delete(index);
                  resolveReference(val, true);
                }}
                onBlur={e => {
                  if (!refTyped.current.has(index)) return;
                  refTyped.current.delete(index);
                  if (e.target.value.trim()) resolveReference(e.target.value, false);
                }}
              />
              <span className={invLbl}>Part Name:</span>
              <input
                autoComplete="off"
                className={`${invInput} w-[16rem] sm:w-[18rem] min-w-[15rem]`}
                placeholder="Part Name (e.g. mt4 c-nut)"
                title={line.originalName ?? (splitProductAndRef(line.description || '', allCompanies, form.customer_name).original || line.description || '')}
                value={line.originalName ?? (splitProductAndRef(line.description || '', allCompanies, form.customer_name).original || line.description || '')}
                onChange={e => {
                  const orig = e.target.value;
                  const ref = line.reference || (splitProductAndRef(line.description || '', allCompanies, form.customer_name, line.quantity).reference || '');
                  const combined = combineProductAndRef(orig, ref);
                  // Pick the HSN up from the parts master as soon as the part is known.
                  const key = orig.trim().toLowerCase();
                  const pm = key ? partsList.find(p =>
                    String(p.part_name || '').trim().toLowerCase() === key ||
                    String(p.part_code || '').trim().toLowerCase() === key
                  ) : undefined;
                  setLines(lines.map((x, i) => i === index ? { ...x, originalName: orig, description: combined, hsn: pm?.hsn || x.hsn || '' } : x));
                }}
              />
              <span className={invLbl}>HSN/SAC:</span>
              <input
                autoComplete="off"
                className={`${invInput} w-[4.5rem]`}
                list={HSN_LIST_ID}
                placeholder="HSN"
                title="HSN / SAC code (printed on the invoice)"
                value={line.hsn || ''}
                onChange={e => setLines(lines.map((x, i) => i === index ? { ...x, hsn: e.target.value } : x))}
              />
              <span className={invLbl}>Qty:</span>
              <input type="number" min="0" className={`${invInput} w-[3.75rem]`} placeholder="Qty" value={line.quantity} onChange={e=>setLines(lines.map((x,i)=>i===index?{...x,quantity:e.target.value}:x))}/>
              <span className={invLbl}>Unit:</span>
              <input className={`${invInput} w-[3.25rem]`} placeholder="Unit" value={line.unit} onChange={e=>setLines(lines.map((x,i)=>i===index?{...x,unit:e.target.value}:x))}/>
              <span className={invLbl}>Rate:</span>
              <input type="number" min="0" className={`${invInput} w-[4.5rem]`} placeholder="Rate" value={line.rate} onChange={e=>setLines(lines.map((x,i)=>i===index?{...x,rate:e.target.value}:x))}/>
              <span className={invLbl}>GST %:</span>
              <input type="number" min="0" className={`${invInput} w-[3.5rem]`} placeholder="GST" value={line.gst_rate} onChange={e=>setLines(lines.map((x,i)=>i===index?{...x,gst_rate:e.target.value}:x))}/>
              <span className={invLbl}>Disc %:</span>
              <input type="number" min="0" className={`${invInput} w-[3rem]`} placeholder="0" value={line.discount_pct} onChange={e=>setLines(lines.map((x,i)=>i===index?{...x,discount_pct:e.target.value}:x))}/>
              <span className="text-[11px] font-bold text-slate-700 tabular-nums min-w-[3.5rem] text-right">₹{totalAmt ? totalAmt.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : 0}</span>
              {lines.length > 1 && (
                <button type="button" aria-label="Remove item" onClick={()=>setLines(lines.filter((_,i)=>i!==index))} className="text-slate-400 hover:text-rose-600 px-0.5 font-bold text-xs">✕</button>
              )}
            </div>
          );
        })}
      </div>

      <datalist id="inv-product-list">
        {refOptions.map(o => <option key={o.key} value={o.value}>{o.label}</option>)}
      </datalist>
      <HsnDatalist />

      {/* Row 3: Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-slate-200/50 pt-1">
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={()=>setLines([...lines,{description:'',hsn:'',quantity:'',unit:'',rate:'',gst_rate:'',discount_pct:'0'}])}
            className="inline-flex items-center gap-0.5 rounded border border-brand-200 bg-brand-50/70 px-1.5 py-0.5 text-[10px] font-bold text-brand-600 hover:bg-brand-100 hover:text-brand-800 transition-colors shrink-0"
          >
            <span className="text-xs leading-none">+</span> Add Product
          </button>
        </div>

        {!editId && (
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            {error && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded mr-1">
                ⚠️ {error}
              </span>
            )}
            <button
              type="button"
              onClick={() => { startNew(); setSavedNote(''); setError(''); }}
              className="h-6 px-2 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Clear / Reset
            </button>
            <button
              type="button"
              onClick={() => {
                if (!canCreateInv) {
                  alert('You do not have permission to create invoices.');
                  return;
                }
                void save(true);
              }}
              disabled={busy}
              title={!canCreateInv ? 'Invoice create permission is required' : 'Save invoice and print'}
              className={`h-6 px-2.5 text-[11px] font-bold rounded text-white bg-brand-700 hover:bg-brand-800 shadow-sm transition-colors flex items-center gap-1 shrink-0 cursor-pointer ${busy ? 'opacity-60 cursor-not-allowed' : ''}`}
            >
              <Printer size={12} /> {busy ? 'Saving...' : 'Save & Print'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!canCreateInv) {
                  alert('You do not have permission to create invoices.');
                  return;
                }
                void save(false);
              }}
              disabled={busy}
              title={!canCreateInv ? 'Invoice create permission is required' : undefined}
              className={`h-6 px-3 text-[11px] font-bold rounded text-white bg-brand-600 hover:bg-brand-700 shadow-sm transition-colors cursor-pointer ${busy ? 'opacity-60 cursor-not-allowed' : ''}`}
            >
              {busy ? 'Saving...' : 'Save Invoice'}
            </button>
          </div>
        )}
      </div>
  </>);
 
  if (entryOnly) {
    return (
      <section className={`rounded-lg border shadow-sm ${tint('Invoice').panel} p-2 text-xs`} data-testid="invoice-entry-form">
        <div className="space-y-1.5">
          {error && <div className="rounded border border-rose-200 bg-rose-50 p-2 text-sm text-rose-700">{error}</div>}
          {invoiceFormBody}
        </div>
      </section>
    );
  }

  return <div className="p-3 sm:p-4 lg:px-4 lg:pt-2 lg:pb-4 space-y-2.5 bg-slate-50 min-h-full">
    {/* Line 1: Back, Title, Tabs, and Export/Print buttons */}
    <div className="head-bar flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
      <div className="flex items-center gap-3 min-w-0">
        {onBack && <Button variant="secondary" size="sm" icon={<ArrowLeft size={14}/>} onClick={onBack}>Back</Button>}
        <h1 className="text-lg font-bold text-slate-800 whitespace-nowrap">Invoices</h1>
        <div className="h-4 w-px bg-slate-300 hidden sm:block" />
        <div className="flex items-center gap-1 overflow-x-auto">
          {[['','All Invoices'],['Sales Invoice','Sales Invoice'],['Estimated','Estimated'],['Proforma Invoice','Proforma Invoice'],['Quotation','Quotation'],['Credit Note','Credit Note'],['Cancelled','Cancelled']].map(([v,l]) => (
            <button
              key={v}
              type="button"
              onClick={() => {
                setTab(v); setPage(1);
                // a new document follows the tab (Sales Invoice / Estimated / Proforma / Quotation); an invoice being edited keeps its type
                if (!editId && tabDocType(v) === v) setForm((f: any) => ({ ...f, invoice_type: v }));
              }}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${tab === v ? 'bg-brand-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200/60'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0 ml-auto">
        <DocumentProfileButton kind="invoice" />
        <Button variant="secondary" size="sm" icon={<Upload size={13}/>} onClick={() => void exportRows()} disabled={busy || !canExportInv} title={!canExportInv ? 'Invoice export permission is required' : undefined} className="h-7 py-1 text-xs px-2.5 shadow-xs">
          Export
        </Button>
        <Button variant="secondary" size="sm" icon={<Printer size={13}/>} onClick={() => {
          if (form.customer_name?.trim() && lines.some(l => (l.originalName || l.description || l.reference)?.trim())) {
            void save(true);
          } else if (selected) {
            printInvoice();
          } else {
            const msg = 'Please enter company and product details to Save & Print, or select an invoice to print.';
            setError(msg);
            alert(msg);
          }
        }} className="h-7 py-1 text-xs px-2.5 shadow-xs">
          Save & Print
        </Button>
      </div>
    </div>
    {error && <div className="rounded border border-rose-200 bg-rose-50 p-2 text-sm text-rose-700">{error}</div>}

    {/* Line 2: Small compact metric boxes on a single line */}
    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2">
      <Metric title="Total Invoices" value={String(stats.total_invoices)} color="emerald"/>
      <Metric title="Total Invoice Value" value={cash(stats.total_value)} color="blue"/>
      <Metric title="Total Received" value={cash(stats.total_received)} color="amber"/>
      <Metric title="Outstanding Amount" value={cash(stats.outstanding)} color="rose"/>
      <Metric title="Overdue Invoices" value={String(stats.overdue_count)} color="violet"/>
    </div>
    {/* New Invoice entry form. Refactored out of the popup so it is visible as soon as
        the page opens, directly above the invoice table. Fields, validation, the item
        rows and save() are the same code as before - only the modal chrome is gone. */}
    {formOpen && !editId && (
      <section className={`rounded-lg border shadow-sm ${tint('Invoice').panel} p-2 text-xs`} data-testid="invoice-entry-form">
        <div className="space-y-1.5">
          {savedNote && (
            <div role="status" data-testid="invoice-saved-note" className="flex items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
              <span>&#10003; Invoice {savedNote} saved. The table below has been refreshed.</span>
              <button type="button" onClick={() => setSavedNote('')} className="font-bold underline hover:text-emerald-900">Dismiss</button>
            </div>
          )}
          {invoiceFormBody}
        </div>
      </section>
    )}
 
        <div className="w-full">
      <Card className="overflow-hidden">
        {/* The page fits the screen: the entry form above stays put and only the rows scroll, inside this box, under
            column headings that stay visible (the page-fit script gives the box the height left on screen). */}
        <div className="overflow-auto">
          <table className="inv-list-fit w-full min-w-[1000px] text-left">
            <thead>
              <tr className="bg-slate-50 border-b text-[10px] uppercase text-slate-500">
                <th className="px-2 py-2">#</th>
                <th className="px-2 py-2" title="When this invoice was last edited"><SortLabel label="Timestamp" col="ts" sort={sort} /></th>
                <th className="px-2 py-2"><SortLabel label="Invoice Date" col="date" sort={sort} /></th>
                <th className="px-2 py-2"><SortLabel label="Invoice No" col="invoice_no" sort={sort} /></th>
                <th className="px-2 py-2">
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <SortLabel label="Company" col="company" sort={sort} />
                    <CompanyFilterInput
                      variant="header"
                      value={companyFilter || 'All Companies'}
                      onChange={setCompanyFilter}
                      options={allCompanies}
                    />
                  </div>
                </th>
                <th className="px-2 py-2"><SortLabel label="PO No" col="po" sort={sort} /></th>
                <th className="px-2 py-2 text-right"><SortLabel label="Basic" col="basic" sort={sort} /></th>
                <th className="px-2 py-2 text-right"><SortLabel label="CGST" col="cgst" sort={sort} /></th>
                <th className="px-2 py-2 text-right"><SortLabel label="SGST" col="sgst" sort={sort} /></th>
                <th className="px-2 py-2 text-right"><SortLabel label="IGST" col="igst" sort={sort} /></th>
                <th className="px-2 py-2 text-right"><SortLabel label="Total" col="total" sort={sort} /></th>
                <th className="px-2 py-2 text-right"><SortLabel label="Received" col="received" sort={sort} /></th>
                <th className="px-2 py-2 text-right"><SortLabel label="Balance" col="balance" sort={sort} /></th>
                <th className="px-2 py-2">
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <SortLabel label="Status" col="status" sort={sort} />
                    <HeaderSelect
                      aria-label="Filter by Status"
                      title="Filter by Status"
                      value={tableStatusFilter}
                      onChange={e => setTableStatusFilter(e.target.value)}
                      className="text-[10px] font-semibold text-slate-800 bg-white border border-slate-300 rounded px-1.5 py-0.5 normal-case focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer max-w-[100px] truncate shadow-xs"
                    >
                      <option value="All">All</option>
                      {allStatuses.map(s => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </HeaderSelect>
                  </div>
                </th>
                <th className="px-2 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={15} className="p-10 text-center">Loading invoices...</td></tr>
              ) : displayedRows.map((r, i) => (
                <tr key={r.id} onClick={() => (onView ? onView(r) : void view(r))} className="border-b hover:bg-blue-50/50 cursor-pointer text-xs">
                  <td className="px-2 py-2">{(page - 1) * pageSize + i + 1}</td>
                  <td className="px-2 py-2 text-slate-600 whitespace-nowrap font-mono">{formatTimestamp(stamps[r.id]?.updated_at || stamps[r.id]?.created_at || r.invoice_date)}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{formatDate(r.invoice_date) || '—'}</td>
                  <td className="px-2 py-2 font-semibold text-blue-700">{r.invoice_no}</td>
                  <td className="px-2 py-2">{r.customer_name || '-'}</td>
                  <td className="px-2 py-2">{r.po_no || '-'}</td>
                  <td className="px-2 py-2 text-right">{cash(r.basic_value)}</td>
                  <td className="px-2 py-2 text-right">{cash(r.cgst)}</td>
                  <td className="px-2 py-2 text-right">{cash(r.sgst)}</td>
                  <td className="px-2 py-2 text-right">{cash(r.igst)}</td>
                  <td className="px-2 py-2 text-right font-semibold">{cash(r.total)}</td>
                  <td className="px-2 py-2 text-right">{cash(r.received)}</td>
                  <td className="px-2 py-2 text-right">{cash(r.balance)}</td>
                  <td className="px-2 py-2"><Badge variant={statusToVariant(r.status)}>{r.status}</Badge></td>
                  <td className="px-2 py-2">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onView) { onView(r); } else { void view(r); }
                        }}
                        className="p-1 rounded text-slate-400 hover:text-brand-600 hover:bg-slate-100 transition-colors"
                        title="View"
                      >
                        <Eye size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onEdit) { onEdit(r); } else { void handleEditRow(r); }
                        }}
                        disabled={!canEditInv}
                        className={`p-1 rounded transition-colors ${canEditInv ? 'text-slate-400 hover:text-blue-600 hover:bg-blue-50' : 'text-slate-300 cursor-not-allowed'}`}
                        title={canEditInv ? 'Edit' : 'Invoice edit permission is required'}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onDelete) { onDelete(r); } else { void handleDeleteRow(r); }
                        }}
                        disabled={!canDeleteInv}
                        className={`p-1 rounded transition-colors ${canDeleteInv ? 'text-slate-400 hover:text-red-600 hover:bg-red-50' : 'text-slate-300 cursor-not-allowed'}`}
                        title={canDeleteInv ? 'Delete' : 'Invoice delete permission is required'}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && !displayedRows.length && (
                <tr><td colSpan={15} className="p-6 text-center text-slate-500">No invoices found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 p-2 border-t text-xs text-slate-500">
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 font-medium text-slate-600">
              Show
              <select aria-label="Rows per page" value={pageSize} onChange={e => { const sz = Number(e.target.value); setPageSize(sz); void reload(1, effFilters, tab, sz); }}
                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700">
                {PAGE_SIZE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
              per page
            </label>
            <span>{total ? ((page - 1) * pageSize + 1) : 0}-{Math.min(page * pageSize, total)} of {total}</span>
          </div>
          <div className="flex items-center gap-2">
            <button disabled={page <= 1} onClick={() => void reload(page - 1)} className="p-1 hover:bg-slate-100 rounded disabled:opacity-40"><ChevronLeft size={16} /></button>
            <span className="font-semibold">{page} / {pageCount}</span>
            <button disabled={page >= pageCount} onClick={() => void reload(page + 1)} className="p-1 hover:bg-slate-100 rounded disabled:opacity-40"><ChevronRight size={16} /></button>
          </div>
        </div>
      </Card>
    </div>

        {/* Original Invoice Preview Popup Modal */}
    <Modal
      open={previewOpen && !!selected}
      onClose={() => setPreviewOpen(false)}
      title={
        selected ? (
          <div className="flex items-center justify-between w-full pr-6">
            <div className="flex items-center gap-2">
              <span className="font-bold text-base text-slate-800">
                {selected.invoice_type || 'Sales Invoice'} #{selected.invoice_no}
              </span>
              <Badge variant={statusToVariant(selected.status)}>{selected.status}</Badge>
            </div>
            <span className="text-xs text-slate-500 font-normal">
              {formatDate(selected.invoice_date)}
            </span>
          </div>
        ) : ''
      }
      size="2xl"
      width={1100}
      maxWidth={1400}
      tall={true}
      footer={
        selected ? (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void downloadInvoice()}
                disabled={!canExportInv}
                title={!canExportInv ? 'Invoice export permission is required' : undefined}
                className="flex items-center gap-1"
              >
                <Download size={13} /> Download PDF
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={printInvoice}
                className="flex items-center gap-1"
              >
                <Printer size={13} /> Print
              </Button>
              <InvoiceTemplateButton onChanged={() => setTemplateVer((v) => v + 1)} />
              <WhatsAppSendButton
                defaultCaption={`Please find invoice ${selected.invoice_no || ''} attached.`}
                getPdf={async () => { const input = await buildInvoicePdfInput(selected); return { blob: (await buildSalesInvoiceDocument(input)).output('blob'), filename: `Invoice_${String(selected.invoice_no || '').replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf` }; }}
                getPhone={async () => { const name = String((selected as any).customer_name || (selected as any).party_name || '').trim(); if (!name) return ''; const { data } = await supabase.from('cnc_customers').select('phone').ilike('name', name).limit(1); return String((data && data[0] && (data[0] as { phone?: string }).phone) || ''); }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                onClick={() => void recordReceipt()}
                disabled={Number(selected.balance) <= 0 || selected.cancelled}
                className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <CreditCard size={13} /> Record Receipt
              </Button>

              <Button
                size="sm"
                variant="secondary"
                onClick={() => { setPreviewOpen(false); startEdit(); }}
                disabled={Number(selected.received) !== 0 || selected.cancelled || selected.invoice_type === 'Credit Note' || !canEditInv}
                title={!canEditInv ? 'Invoice edit permission is required' : undefined}
              >
                Edit
              </Button>

              {isSalesInvoiceType(selected.invoice_type) && !selected.cancelled && (
                <>
                  <Button size="sm" variant="secondary" onClick={() => void createCreditNote()}>
                    Credit Note
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void cancelInvoice()}>
                    Cancel
                  </Button>
                </>
              )}

              <Button size="sm" variant="secondary" onClick={() => setPreviewOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        ) : null
      }
    >
      <div className="flex flex-col h-[75vh] min-h-[500px]">
        {previewPdfLoading ? (
          <div className="flex flex-1 flex-col items-center justify-center text-slate-500 gap-2">
            <div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
            <span className="text-sm font-medium">Generating invoice PDF preview...</span>
          </div>
        ) : previewPdfUrl ? (
          <iframe
            title="Invoice PDF Preview"
            src={`${previewPdfUrl}#navpanes=0&view=Fit`}
            className="w-full h-full rounded-lg border border-slate-200 bg-slate-100"
          />
        ) : (
          <div className="flex flex-1 items-center justify-center text-slate-500 text-sm">
            Unable to load PDF preview. Use the &quot;Download PDF&quot; or &quot;Print&quot; buttons below.
          </div>
        )}
      </div>
    </Modal>

    <Modal open={formOpen && !!editId} onClose={()=>!busy&&setFormOpen(false)} title="Edit Invoice" subtitle="Tax totals and ledger postings are calculated by the database." size="2xl" footer={<><Button variant="secondary" onClick={()=>setFormOpen(false)}>Cancel</Button><Button variant="secondary" onClick={()=>{ if (!canEditInv) { alert('You do not have permission to edit invoices.'); return; } void save(true); }} disabled={busy} title={!canEditInv ? 'Invoice edit permission is required' : 'Save invoice and print'}><Printer size={13}/> Save & Print</Button><Button onClick={()=>{ if (!canEditInv) { alert('You do not have permission to edit invoices.'); return; } void save(false); }} disabled={busy} title={!canEditInv ? 'Invoice edit permission is required' : undefined}>{busy?'Saving...':'Save Invoice'}</Button></>}>
      {invoiceFormBody}
    </Modal>
    {renumberSeries && (
      <RenumberInvoicesModal
        open={!!renumberSeries}
        onClose={() => setRenumberSeries(null)}
        onDone={() => { clearInvoiceSeriesManualOverride(renumberSeries.id); setRenumberSeries(null); void reload(1); }}
        prefix={renumberSeries.prefix}
        suffix={renumberSeries.suffix}
        padding={renumberSeries.padding || 1}
        formatLabel={formatSeriesPatternLabel(renumberSeries.prefix, renumberSeries.suffix)}
      />
    )}
    <Modal open={payOpen} onClose={()=>!busy&&setPayOpen(false)} title="Record Company Receipt" subtitle={selected?.invoice_no} footer={<><Button variant="secondary" onClick={()=>setPayOpen(false)}>Cancel</Button><Button onClick={()=>void saveReceipt()} disabled={busy}>Record Receipt</Button></>}>
      <div className="grid md:grid-cols-2 gap-3"><FormField label="Bank / Cash Account"><select className={inputClass} value={payment.account_id} onChange={e=>setPayment({...payment,account_id:e.target.value})}>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></FormField><FormField label="Amount"><input type="number" min="0.01" max={selected?.balance} className={inputClass} value={payment.amount} onChange={e=>setPayment({...payment,amount:e.target.value})}/></FormField><FormField label="Date"><input type="date" className={inputClass} value={payment.txn_date} onChange={e=>setPayment({...payment,txn_date:e.target.value})}/></FormField><FormField label="Mode"><input className={inputClass} value={payment.mode} onChange={e=>setPayment({...payment,mode:e.target.value})}/></FormField><FormField label="Reference"><input className={inputClass} value={payment.reference_no} onChange={e=>setPayment({...payment,reference_no:e.target.value})}/></FormField></div>
    </Modal>
  </div>;
}

function Metric({title,value,color}:{title:string;value:string;color:string}) {
  const styles:Record<string, { bg: string; text: string; label: string; border: string }> = {
    emerald: { bg: 'bg-emerald-50/70', text: 'text-emerald-950', label: 'text-emerald-700', border: 'border-emerald-200' },
    blue: { bg: 'bg-blue-50/70', text: 'text-blue-950', label: 'text-blue-700', border: 'border-blue-200' },
    amber: { bg: 'bg-amber-50/70', text: 'text-amber-950', label: 'text-amber-700', border: 'border-amber-200' },
    rose: { bg: 'bg-rose-50/70', text: 'text-rose-950', label: 'text-rose-700', border: 'border-rose-200' },
    violet: { bg: 'bg-violet-50/70', text: 'text-violet-950', label: 'text-violet-700', border: 'border-violet-200' },
  };
  const s = styles[color] || styles.blue;
  return (
    <div className={`flex items-center justify-between px-3 py-1.5 rounded-lg border shadow-xs ${s.bg} ${s.border}`}>
      <span className={`text-[10px] font-bold uppercase tracking-wider ${s.label}`}>{title}</span>
      <span className={`text-sm font-black tabular-nums ${s.text}`}>{value}</span>
    </div>
  );
}
function Total({label,value,bold=false}:{label:string;value:string;bold?:boolean}) { return <div className={'flex justify-between py-1 text-xs '+(bold?'font-bold text-slate-900':'text-slate-600')}><span>{label}</span><span>{value}</span></div>; }
