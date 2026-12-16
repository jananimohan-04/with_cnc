// PDFs the Assistant attaches to an e-mail: the same invoice / quotation PDF the Invoices and Quotations pages make.

import { supabase } from '@/lib/supabase';
import { financeApi } from '@/lib/finance';
import { buildSalesInvoiceDocument } from '@/lib/brandedDocument';
import { invoicePdfInput } from '@/lib/invoicePdfInput';
import { buildQuotePdf, getQuotePdfFilename, type PdfThemeId } from '@/lib/quotationDocument';
import { loadQuotes, mergeQuotes, type DbQuoteRow } from '@/lib/quotationStore';
import { fillClientDetails } from '@/lib/quoteClients';
import { resolveSeller, syncProfileStore } from '@/lib/companyProfile';

import type { MailAttach } from './attachTypes';
export { attachKindOf, attachLabel, type AttachKind, type MailAttach } from './attachTypes';
/** A file ready for the mail server: base64 content. */
export interface MailFile { name: string; type: string; data: string }

export interface AttachCtx { company: { id?: string; company_name?: string } | null | undefined; email?: string | null }

const norm = (v: string) => String(v || '').trim().toLowerCase().replace(/\s+/g, '');
const fileSafe = (v: string) => String(v || '').replace(/[^a-zA-Z0-9_-]+/g, '_');

const toBase64 = (pdf: any): string => {
  const uri = String(pdf.output('datauristring'));
  return uri.slice(uri.indexOf(',') + 1);
};

async function invoiceFile(no: string, ctx: AttachCtx): Promise<MailFile> {
  const { data, error } = await supabase
    .from('cnc_invoices')
    .select('id,invoice_no,cancelled,customer_id,customer_name')
    .eq('invoice_no', no.trim())
    .limit(5);
  if (error) throw new Error(`Could not look up invoice ${no}: ${error.message}`);
  const rows = (data ?? []) as { id: string; cancelled: boolean | null; customer_id: string | null; customer_name: string | null }[];
  const row = rows.find((r) => !r.cancelled) ?? rows[0];
  if (!row) throw new Error(`Invoice ${no} was not found, so its PDF cannot be attached.`);
  const inv = await financeApi.invoice(row.id);
  const cust = await supabase.from('cnc_customers').select('*').or(
    [row.customer_id ? `id.eq.${row.customer_id}` : '', row.customer_name ? `name.eq.${JSON.stringify(row.customer_name)}` : ''].filter(Boolean).join(',') || 'id.is.null',
  ).limit(3);
  const input = await invoicePdfInput(inv, { company: ctx.company, customers: (cust.data as any[]) ?? [] });
  const pdf = await buildSalesInvoiceDocument(input);
  return { name: `Invoice_${fileSafe(String(inv.invoice_no || no))}.pdf`, type: 'application/pdf', data: toBase64(pdf) };
}

async function quotationFile(no: string, ctx: AttachCtx): Promise<MailFile> {
  const cid = ctx.company?.id ?? null;
  let rows: DbQuoteRow[] = [];
  const cols = 'id,quote_no,customer,phone,email,description,total_value,date,created_at,remarks,gst_percent,part_name';
  let r: { data: unknown[] | null; error: unknown } = await supabase.from('cnc_quotations').select(`${cols},payment_terms`).eq('quote_no', no.trim()).limit(5);
  if (r.error) r = await supabase.from('cnc_quotations').select(cols).eq('quote_no', no.trim()).limit(5);
  if (!r.error) rows = (r.data ?? []) as DbQuoteRow[];
  const all = mergeQuotes(loadQuotes(cid), rows);
  const q = all.find((x) => norm(x.quoteNo) === norm(no)) ?? all.find((x) => norm(x.quoteNo).endsWith(norm(no)) || norm(no).endsWith(norm(x.quoteNo)));
  if (!q) throw new Error(`Quotation ${no} was not found, so its PDF cannot be attached.`);
  let theme: PdfThemeId = 'orange', templateId = 'template-1';
  try {
    theme = (localStorage.getItem('metal-pdf-color') as PdfThemeId) || 'orange';
    templateId = localStorage.getItem('metal-pdf-template') || 'template-1';
  } catch { /* the default look */ }
  const [clients, store] = await Promise.all([
    fillClientDetails(q.clients, cid),
    syncProfileStore(cid, { orgName: ctx.company?.company_name ?? '', email: ctx.email ?? '' }),
  ]);
  const doc = { ...q, clients };
  const pdf = await buildQuotePdf(doc, false, theme, resolveSeller(store, q.sellerRef), templateId);
  return { name: getQuotePdfFilename(doc, false), type: 'application/pdf', data: toBase64(pdf) };
}

/** Builds the PDF for one attachment (throws a plain message when it cannot). */
export function buildMailFile(a: MailAttach, ctx: AttachCtx): Promise<MailFile> {
  return a.kind === 'invoice' ? invoiceFile(a.no, ctx) : quotationFile(a.no, ctx);
}
