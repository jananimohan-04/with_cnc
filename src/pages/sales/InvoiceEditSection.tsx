// Invoice Details panel of the pipeline popup: every detail the invoice PDF prints, in one form.
// View locks it, Enable Inline Editing opens it, and Done Editing saves everything together (through `saveRef`).
//   * lines / GST / place of supply -> erp_save_invoice, which recalculates the totals and the ledger entry
//   * other details                 -> the invoice row
//   * DC Date                       -> the delivery challan it is printed from

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { financeApi } from '@/lib/finance';
import { CustomerAutocomplete } from '@/components/ui/CustomerAutocomplete';
import { AddressPick } from '@/components/AddressPick';
import { HSN_LIST_ID } from '@/lib/hsnMaster';
import { GST_STATES } from '@/lib/quotationDocument';
import { fetchPartyDcInwards } from '@/lib/brandedDocument';
import { invoiceTotals, isIntraState, lineChange, lineError, lineTaxable, linesOf, stateCode, type InvoiceEditLine } from '@/lib/invoiceEdit';

const DOC_TYPES = ['Sales Invoice', 'Estimated', 'Proforma Invoice', 'Quotation', 'Credit Note'];
const s = (v: unknown) => String(v ?? '');
const input = 'w-full min-w-0 text-sm font-medium text-slate-800 border border-slate-300 rounded px-2 py-1 bg-white focus:outline-none focus:border-brand-500 disabled:bg-slate-50 disabled:text-slate-700 disabled:cursor-default';
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Cell({ label, extra, className = '', children }: { label: string; extra?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <span className="mb-0.5 flex items-center justify-between gap-1 text-[10px] font-bold uppercase text-slate-500">{label}{extra}</span>
      {children}
    </div>
  );
}

export function InvoiceEditSection({ invoice, dc, editing, saveRef, companyId, customers, companies, invoiceNoCell, onSaveHsn, onSaved }: {
  invoice: any;
  /** The delivery challan this invoice was raised from, if any. */
  dc?: any;
  editing: boolean;
  saveRef: { current: (() => Promise<boolean>) | null };
  companyId?: string;
  customers: any[];
  companies: any[];
  invoiceNoCell: ReactNode;
  /** HSN typed while only viewing is saved at once. */
  onSaveHsn: (lineIndex: number, hsn: string) => void;
  /** Reload the popup and the board; awaited, so the form never shows the old values again. */
  onSaved: () => Promise<void>;
}) {
  const firstLines = useRef(linesOf(invoice)).current;
  const savedPos = stateCode(invoice.place_of_supply);
  const first = useRef({
    invoice_type: s(invoice.invoice_type) || 'Sales Invoice',
    invoice_date: s(invoice.invoice_date).slice(0, 10),
    due_date: s(invoice.due_date).slice(0, 10),
    po_no: s(invoice.po_no || dc?.po_no),
    dc_no: s(invoice.dc_no),
    customer_name: s(invoice.customer_name || invoice.customer),
    customer_id: s(invoice.customer_id || invoice.customer_code),
    customer_gstin: s(invoice.customer_gstin),
    billing_address: s(invoice.billing_address),
    payment_terms: s(invoice.payment_terms),
    notes: s(invoice.notes),
  }).current;
  const [head, setHead] = useState(first);
  const [pos, setPos] = useState(savedPos);
  const [lines, setLines] = useState<InvoiceEditLine[]>(firstLines);
  const [roundOff, setRoundOff] = useState<string | null>(null);   // null = worked out by itself
  const [dcDate, setDcDate] = useState(s(dc?.delivery_date).slice(0, 10));
  const [party, setParty] = useState<{ value: string; ids: string[]; mixed: boolean }>({ value: '', ids: [], mixed: false });
  const [partyDc, setPartyDc] = useState(s(invoice.party_dc_no));
  // Party DC No / Date and Process Code are columns of the invoice; until 20270118000000 is run they are not there.
  const hasOwn = 'party_dc_date' in invoice;
  const ownPartyDc = hasOwn && invoice.party_dc_no != null;
  const firstPartyDate = s(invoice.party_dc_date).slice(0, 10);
  const [partyDcDate, setPartyDcDate] = useState(firstPartyDate);
  const [processCode, setProcessCode] = useState(s(invoice.process_code));
  const [co, setCo] = useState({ state: '', gst: 18 });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let off = false;
    void fetchPartyDcInwards(s(invoice.dc_no || invoice.delivery_no)).then((p) => { if (!off) { setParty(p); if (!ownPartyDc) setPartyDc((v) => v || p.value); } });
    if (companyId) {
      void supabase.from('companies').select('state_code,default_gst_rate').eq('id', companyId).maybeSingle().then(({ data }) => {
        const r = data as { state_code?: string | null; default_gst_rate?: number | null } | null;
        if (!off && r) setCo({ state: s(r.state_code).trim(), gst: Number(r.default_gst_rate ?? 18) });
      });
    }
    return () => { off = true; };
  }, [invoice.dc_no, invoice.delivery_no, ownPartyDc, companyId]);

  const put = (patch: Partial<typeof head>) => setHead((h) => ({ ...h, ...patch }));
  const putLine = (i: number, patch: Partial<InvoiceEditLine>) => setLines((l) => l.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  const posChanged = pos !== savedPos;
  const change = lineChange(firstLines, lines);
  const recalc = change === 'lines' || posChanged;
  // An invoice already taxed with IGST but saved without its state keeps IGST: the state then comes from the GSTIN.
  const posToSave = pos || (Number(invoice.igst) > 0 ? stateCode(head.customer_gstin) : '');
  const saved = {
    taxable: Number(invoice.taxable_value) || Number(invoice.basic_value) || 0, discount: Number(invoice.discount_amount) || 0,
    cgst: Number(invoice.cgst) || 0, sgst: Number(invoice.sgst) || 0, igst: Number(invoice.igst) || 0,
    roundOff: Number(invoice.round_off) || 0, total: Number(invoice.amount) || 0,
  };
  const totals = recalc ? invoiceTotals(lines, isIntraState(posToSave, co.state), co.gst) : saved;
  const manualRound = roundOff !== null && roundOff.trim() !== '' && Number.isFinite(Number(roundOff)) && Number(roundOff) !== totals.roundOff;
  const beforeRound = totals.taxable + totals.cgst + totals.sgst + totals.igst;
  const total = manualRound ? Math.round((beforeRound + Number(roundOff)) * 100) / 100 : totals.total;

  // one challan: its date can be changed from here; several: each has its own date
  const dcNo = s(dc?.delivery_no).trim();
  const dcDateLocked = !dcNo || /[,;]/.test(s(invoice.dc_no));

  const fail = (what: string, e: { message: string } | null) => { if (e) throw new Error(`${what}: ${e.message}`); };

  const save = async (): Promise<boolean> => {
    if (saving) return false;
    if (!head.customer_name.trim()) { setError('Enter the company name.'); return false; }
    if (!head.invoice_date) { setError('Enter the invoice date.'); return false; }
    const bad = recalc ? lineError(lines) : '';
    if (bad) { setError(bad); return false; }
    if (roundOff !== null && roundOff.trim() !== '' && !Number.isFinite(Number(roundOff))) { setError('Round off must be a number.'); return false; }
    setSaving(true); setError('');
    try {
      const patch: Record<string, unknown> = {};
      for (const k of Object.keys(head) as (keyof typeof head)[]) {
        if (head[k].trim() !== first[k].trim()) patch[k] = head[k].trim() || (k === 'customer_name' ? '' : null);
      }
      let touched = Object.keys(patch).length > 0;
      if (recalc) {
        await financeApi.saveInvoice({
          id: invoice.id, invoice_no: invoice.invoice_no,
          ...Object.fromEntries(Object.entries(head).map(([k, v]) => [k, v.trim() || null])),
          place_of_supply: posToSave || null,
          part_name: change === 'lines' ? lines.map((l) => l.description.trim()).join(', ') : invoice.part_name,
          quantity: lines.reduce((a, l) => a + (Number(l.quantity) || 0), 0),
        }, lines.map((l) => ({
          description: l.description.trim(), hsn: l.hsn.trim(), quantity: Number(l.quantity) || 0, unit: l.unit.trim() || 'Nos',
          rate: Number(l.rate) || 0, discount_pct: Number(l.discount_pct) || 0, gst_rate: l.gst_rate.trim() === '' ? null : Number(l.gst_rate),
        })));
        touched = true;
      } else {
        if (Object.keys(patch).length) {
          const { error: e } = await supabase.from('cnc_invoices').update(patch).eq('id', invoice.id);
          fail('The invoice could not be saved', e);
        }
        if (change === 'hsn') {
          for (const [i, l] of lines.entries()) {
            if (l.hsn.trim() === firstLines[i].hsn.trim()) continue;
            const { error: e } = await supabase.rpc('erp_set_invoice_item_hsn', { p_item_id: l.id, p_hsn: l.hsn.trim() });
            fail('The HSN code could not be saved', e);
          }
          touched = true;
        }
      }
      if (manualRound) {
        const { error: e } = await supabase.from('cnc_invoices').update({ round_off: Number(roundOff), amount: total }).eq('id', invoice.id);
        fail('The round off could not be saved', e);
        touched = true;
      }
      if (!dcDateLocked && dcDate && dcDate !== s(dc?.delivery_date).slice(0, 10)) {
        const { error: e } = await supabase.from('cnc_deliveries').update({ delivery_date: dcDate }).eq('delivery_no', dcNo);
        fail('The DC date could not be saved', e);
        touched = true;
      }
      const own: Record<string, unknown> = {};
      if (hasOwn) {
        // '' = left blank on purpose; null (never typed) = the number on the inward
        if (partyDc.trim() !== (ownPartyDc ? s(invoice.party_dc_no) : party.value)) own.party_dc_no = partyDc.trim();
        if (partyDcDate !== firstPartyDate) own.party_dc_date = partyDcDate || null;
        if (processCode.trim() !== s(invoice.process_code)) own.process_code = processCode.trim() || null;
      }
      if (Object.keys(own).length) {
        const { error: e } = await supabase.from('cnc_invoices').update(own).eq('id', invoice.id);
        fail('The party DC / process code could not be saved', e);
        touched = true;
      }
      if (!hasOwn && party.ids.length && !party.mixed && partyDc.trim() !== party.value) {
        const { error: e } = await supabase.from('cnc_inwards').update({ party_dc_no: partyDc.trim() || null }).in('id', party.ids);
        fail('The party DC number could not be saved', e);
        touched = true;
      }
      if (touched) await onSaved();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : s(e));
      return false;
    } finally { setSaving(false); }
  };
  useEffect(() => {
    saveRef.current = save;
    return () => { if (saveRef.current === save) saveRef.current = null; };
  });

  const off = !editing || saving;
  const ownHint = hasOwn ? undefined : 'Run the SQL file 20270118000000_invoice_party_dc_process_code.sql in Supabase first';
  const text = (label: string, k: keyof typeof head, type = 'text') => (
    <Cell label={label}>
      <input type={type} aria-label={label} disabled={off} className={input} value={head[k]} onChange={(e) => put({ [k]: e.target.value })} />
    </Cell>
  );
  const pickCustomer = (c: any) => {
    const name = s(c.company || c.name);
    const m = customers.find((x: any) => s(x.name).trim().toLowerCase() === name.trim().toLowerCase()) || {};
    const address = c.chosenAddress || c.address || m.address || m.billing_address || '';
    const gst = c.gst || c.gstin || m.gst || m.gstin || m.gst_number || '';
    put({ customer_name: name, customer_id: s(m.id || c.id), ...(address ? { billing_address: s(address) } : {}), ...(gst ? { customer_gstin: s(gst) } : {}) });
  };
  const cols = 'grid grid-cols-[minmax(8rem,1fr)_5rem_3.6rem_3.6rem_5rem_3.4rem_3.4rem_5.5rem_1.5rem] gap-1.5 items-center min-w-[41rem]';
  const figure = (label: string, v: number, strong = false) => (
    <Cell label={label}><input readOnly tabIndex={-1} aria-label={label} title="Worked out from the products below" className={`${input} !bg-slate-50 tabular-nums ${strong ? '!font-bold !text-brand-700' : ''}`} value={money(v)} /></Cell>
  );

  return (
    <div className="mb-6" data-testid="invoice-edit">
      <h4 className="mb-3 border-b border-brand-100 pb-2 text-sm font-bold uppercase text-brand-800">Invoice Details</h4>
      <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-100 bg-slate-50 p-4 md:grid-cols-4">
        <Cell label="Document Type">
          <select aria-label="Document Type" disabled={off} className={input} value={head.invoice_type} onChange={(e) => put({ invoice_type: e.target.value })}>
            {DOC_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </Cell>
        <div className="min-w-0 md:col-span-2">{invoiceNoCell}</div>
        {text('Invoice Date', 'invoice_date', 'date')}
        {text('Due Date', 'due_date', 'date')}
        {text('PO No', 'po_no')}
        {text('DC No', 'dc_no')}
        <Cell label="DC Date">
          <input type="date" aria-label="DC Date" disabled={off || dcDateLocked} title={dcDateLocked ? 'No single delivery challan is linked to this invoice' : 'Also changes the date on the delivery challan'} className={input} value={dcDate} onChange={(e) => setDcDate(e.target.value)} />
        </Cell>
        <fieldset disabled={off} className="col-span-2 m-0 min-w-0 border-0 p-0">
          <CustomerAutocomplete label="Company Name" required value={head.customer_name} onChange={(v) => put({ customer_name: v })} onSelectCustomer={pickCustomer} companies={companies} inputClass={input} />
        </fieldset>
        <Cell label="Company Code">
          {/* an internal record id is not a customer code: it is kept, but not shown (the PDF leaves it out too) */}
          <input aria-label="Company Code" disabled={off} className={input} value={/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(head.customer_id) ? '' : head.customer_id} onChange={(e) => put({ customer_id: e.target.value })} />
        </Cell>
        {text('Company GSTIN', 'customer_gstin')}
        <Cell label="Billing Address" className="col-span-2" extra={editing ? <AddressPick name={head.customer_name} value={head.billing_address} onPick={(v) => put({ billing_address: v })} /> : null}>
          <textarea aria-label="Billing Address" rows={2} disabled={off} className={input} value={head.billing_address} onChange={(e) => put({ billing_address: e.target.value })} />
        </Cell>
        <Cell label="Place of Supply">
          <select aria-label="Place of Supply" disabled={off} className={input} value={pos} onChange={(e) => setPos(e.target.value)}>
            <option value="">{(() => { const g = stateCode(head.customer_gstin); return GST_STATES[g] ? `From GSTIN: ${GST_STATES[g]} (${g})` : 'Not set'; })()}</option>
            {Object.entries(GST_STATES).map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}
          </select>
        </Cell>
        <Cell label="Party DC No">
          <input aria-label="Party DC No" disabled={off || (!hasOwn && (!party.ids.length || party.mixed))} className={input} value={partyDc} onChange={(e) => setPartyDc(e.target.value)} />
        </Cell>
        <Cell label="Party DC Date">
          <input type="date" aria-label="Party DC Date" disabled={off || !hasOwn} title={ownHint} className={input} value={partyDcDate} onChange={(e) => setPartyDcDate(e.target.value)} />
        </Cell>
        <Cell label="Process Code">
          <input aria-label="Process Code" disabled={off || !hasOwn} title={ownHint} className={input} value={processCode} onChange={(e) => setProcessCode(e.target.value)} />
        </Cell>
      </div>

      <div className="mt-4 rounded-lg border border-slate-200 bg-white">
        <h4 className="rounded-t-lg border-b border-slate-200 bg-slate-50 p-2.5 text-xs font-bold uppercase text-brand-800">Items Breakdown</h4>
        <div className="overflow-x-auto p-2">
          <div className={`${cols} mb-1`}>
            {['Product Name', 'HSN/SAC', 'Qty', 'Unit', 'Unit Price', 'Disc %', 'GST %', 'Amount', ''].map((h) => <span key={h} className="text-[10px] font-bold uppercase text-slate-500">{h}</span>)}
          </div>
          {lines.map((l, i) => {
            const name = l.description || `item ${i + 1}`;
            const box = (k: keyof InvoiceEditLine, label: string, number = true) => (
              <input aria-label={`${label} of ${name}`} disabled={off} {...(number ? { type: 'number', min: 0, step: 'any' } : {})} className={`${input} ${number ? 'tabular-nums' : ''}`} value={s(l[k])} onChange={(e) => putLine(i, { [k]: e.target.value })} />
            );
            return (
              <div key={l.id || i} className={`${cols} mb-1.5`}>
                <textarea aria-label={`Product name ${i + 1}`} rows={2} disabled={off} className={input} value={l.description} onChange={(e) => putLine(i, { description: e.target.value })} />
                {/* the HSN code can be filled in without opening the edit mode */}
                <input aria-label={`HSN / SAC code of ${name}`} list={HSN_LIST_ID} placeholder="HSN / SAC" disabled={saving} className={input} value={l.hsn}
                  onChange={(e) => putLine(i, { hsn: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                  onBlur={() => { if (!editing) onSaveHsn(i, l.hsn); }} />
                {box('quantity', 'Quantity')}
                {box('unit', 'Unit', false)}
                {box('rate', 'Unit price')}
                {box('discount_pct', 'Discount %')}
                {box('gst_rate', 'GST %')}
                <span className="text-right text-sm font-bold tabular-nums text-brand-600">{money(lineTaxable(l))}</span>
                {editing && lines.length > 1 ? (
                  <button type="button" disabled={off} title="Remove product" aria-label={`Remove ${name}`} onClick={() => setLines((x) => x.filter((_, k) => k !== i))} className="rounded p-0.5 text-red-500 hover:bg-red-50"><Trash2 size={14} /></button>
                ) : <span />}
              </div>
            );
          })}
          {editing && (
            <button type="button" disabled={off} onClick={() => setLines((x) => [...x, { description: '', hsn: '', quantity: '1', unit: 'Nos', rate: '', discount_pct: '0', gst_rate: x[x.length - 1]?.gst_rate ?? '' }])} className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline"><Plus size={13} /> Add product</button>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-slate-100 bg-slate-50 p-4 md:grid-cols-4">
        {figure('Taxable Value', totals.taxable)}
        {figure('CGST', totals.cgst)}
        {figure('SGST', totals.sgst)}
        {figure('IGST', totals.igst)}
        {figure('Discount Amount', totals.discount)}
        <Cell label="Round Off">
          <input aria-label="Round Off" disabled={off} inputMode="decimal" className={`${input} tabular-nums`} value={roundOff ?? s(totals.roundOff)} onChange={(e) => setRoundOff(e.target.value)} />
        </Cell>
        {figure('Total Amount', total, true)}
        {text('Payment Terms', 'payment_terms')}
        <Cell label="Notes" className="col-span-2 md:col-span-4">
          <input aria-label="Notes" disabled={off} className={input} value={head.notes} onChange={(e) => put({ notes: e.target.value })} />
        </Cell>
      </div>
      {editing && <p className="mt-2 text-[11px] text-slate-500">Your company details, bank details, terms and signature on the PDF come from Settings.</p>}
      {error && <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</p>}
    </div>
  );
}
