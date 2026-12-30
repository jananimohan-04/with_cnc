// The figures printed on an invoice PDF, from a saved invoice. Used by the Invoices page and by the Assistant
// (which attaches the same PDF to an e-mail), so both print exactly the same invoice.

import { supabase } from '@/lib/supabase';
import { fetchCompanyPrintDetails, type SalesInvoiceInput } from '@/lib/brandedDocument';
import { invoiceDocTitle } from '@/lib/invoiceTypes';
import { defaultTermsText } from '@/lib/termsLibrary';
import { placeOfSupplyFromGstin } from '@/lib/quotationDocument';
import { printedValues, stateCode } from '@/lib/invoiceEdit';

export async function invoicePdfInput(
  inv: any,
  ctx: { company: { id?: string; company_name?: string } | null | undefined; customers?: any[] },
): Promise<SalesInvoiceInput> {
  const company = ctx.company as any;
  const customers = ctx.customers ?? [];
  const comp = await fetchCompanyPrintDetails(company?.id);
  // the invoice list's own reader leaves these out, so they are read from the invoice row
  let own: any = inv;
  if (inv.id) {
    const { data } = await supabase.from('cnc_invoices').select('*').eq('id', inv.id).maybeSingle();
    if (data) own = data;
  }
  const { subtotal: sub, discount: disc, taxable: basic } = printedValues(inv);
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
    placeOfSupply: placeOfSupplyFromGstin(stateCode(own.place_of_supply)),
    partyDcNos: own.party_dc_no ?? undefined,
    partyDcDate: own.party_dc_date || null,
    processCode: String(own.process_code || ''),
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
    terms: defaultTermsText(company?.id),
  };
}
