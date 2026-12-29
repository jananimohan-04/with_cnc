// Products (price list) and the quotations / sales invoices (kind 'proforma') made for leads.
// Tables: crm_products, crm_quotes (supabase/migrations/20270112000000_crm_products_quotes.sql), under row security.
//
//   GET    /products        -> { ready, message?, data: CrmProduct[] }
//   POST   /products        PATCH /products/:id        DELETE /products/:id
//   GET    /quotes          ?lead_id=  -> { ready, message?, data: CrmQuoteRow[] } (newest first)
//   GET    /quotes/:id      -> CrmQuote
//   POST   /quotes          PATCH /quotes/:id          DELETE /quotes/:id
import { calcTotals, calcLine, validateQuote, QUOTE_UNITS, type QuoteLine } from '@/lib/quotationCalc';
import { PERMISSIONS, can } from '../lib/permissions';
import { dbError, fail, forbidden, invalid, must, notFound, type Ctx, type Req, type Route } from './core';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SETUP = 'Products and quotations are not set up in the database yet. Please run the SQL file 20270112000000_crm_products_quotes.sql in Supabase, then refresh this page.';
const LIST = 'id, lead_id, kind, doc_no, doc_date, client, total, created_by, created_at';
const missing = (e: { code?: string; message?: string }) => ['42P01', 'PGRST205'].includes(e.code ?? '') || /does not exist|schema cache/i.test(e.message ?? '');
const text = (v: unknown, n: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, n) : '');

const mayWriteProducts = (ctx: Ctx) => { if (!['owner', 'admin', 'manager'].includes(ctx.role)) forbidden('Products are changed by owners, admins and managers.'); };
const mayWriteQuotes = (ctx: Ctx) => { if (!can(ctx.role, PERMISSIONS.LEAD_CREATE)) forbidden('Your CRM role can look at quotations but not make them.'); };
const stop = (error: { code?: string; message?: string }): never => (missing(error) ? fail(503, 'setup_needed', SETUP) : dbError(error));

function productBody(b: Row) {
  const name = text(b.name, 200);
  if (!name) invalid('Enter the product name.');
  const price = Number(String(b.price ?? '').replace(/[,\s₹]/g, ''));
  if (String(b.price ?? '').trim() === '' || !Number.isFinite(price) || price < 0) invalid('Enter the amount.');
  const unit = text(b.unit, 20) || 'Nos';
  return { name, description: text(b.description, 1000) || null, hsn: text(b.hsn, 20) || null, unit, price: Math.round(price * 100) / 100 };
}
const productError = (e: { code?: string; message?: string }): never => (e.code === '23505' ? fail(409, 'conflict', 'A product with this name is already in the list.') : stop(e));

async function listProducts(ctx: Ctx) {
  const res = await ctx.db.from('crm_products').select('id, name, description, hsn, unit, price').eq('company_id', ctx.companyId).order('name').limit(1000);
  if (res.error) { if (missing(res.error)) return { ready: false, message: SETUP, data: [] }; dbError(res.error); }
  return { ready: true, data: (res.data ?? []).map((p: Row) => ({ ...p, price: Number(p.price) })) };
}
async function saveProduct(ctx: Ctx, req: Req) {
  mayWriteProducts(ctx);
  const row = productBody(req.body ?? {});
  const t = ctx.db.from('crm_products');
  const res = req.params.id
    ? await t.update(row).eq('company_id', ctx.companyId).eq('id', req.params.id).select('id')
    : await t.insert({ ...row, company_id: ctx.companyId }).select('id');
  if (res.error) productError(res.error);
  if (!res.data?.length) notFound('Product');
  return { id: (res.data as Row[])[0].id };
}
async function deleteProduct(ctx: Ctx, req: Req) {
  mayWriteProducts(ctx);
  const rows = must(await ctx.db.from('crm_products').delete().eq('company_id', ctx.companyId).eq('id', req.params.id).select('id'));
  if (!rows.length) notFound('Product');
  return { deleted: true };
}

async function listQuotes(ctx: Ctx, req: Req) {
  let q = ctx.db.from('crm_quotes').select(LIST).eq('company_id', ctx.companyId);
  const lead = req.query.get('lead_id');
  if (lead) q = q.eq('lead_id', lead);
  const res = await q.order('created_at', { ascending: false }).limit(1000);
  if (res.error) { if (missing(res.error)) return { ready: false, message: SETUP, data: [] }; dbError(res.error); }
  return { ready: true, data: (res.data ?? []).map((r: Row) => ({ ...r, total: Number(r.total) })) };
}
async function getQuote(ctx: Ctx, req: Req) {
  const res = await ctx.db.from('crm_quotes').select('*').eq('company_id', ctx.companyId).eq('id', req.params.id).maybeSingle();
  if (res.error) stop(res.error);
  if (!res.data) notFound('Quotation');
  return { ...(res.data as Row), total: Number((res.data as Row).total) };
}
/** The document as it is stored; the total is worked out here from the lines, never taken from the page. */
export function quoteBody(b: Row) {
  const c = b.client ?? {};
  const client = { name: text(c.name, 200), contact: text(c.contact, 200), phone: text(c.phone, 60), email: text(c.email, 200), address: text(c.address, 600), gstin: text(c.gstin, 15).toUpperCase() };
  if (!client.name) invalid('Enter the customer name.');
  const lines: QuoteLine[] = (Array.isArray(b.lines) ? b.lines : []).slice(0, 200).map((l: Row, i: number) => ({
    id: `l${i + 1}`, hsn: text(l.hsn, 20), description: text(l.description, 1200), qty: text(l.qty, 20), unit: text(l.unit, 20) || QUOTE_UNITS[0],
    unitPrice: text(l.unitPrice, 20), discount: text(l.discount, 10),
  })).filter((l: QuoteLine) => calcLine(l).active);
  const issue = validateQuote(1, lines)[0];
  if (issue) invalid(issue.message);
  if (lines.some((l) => !l.description)) invalid('Every item needs a product name.');
  const t = b.tax ?? {};
  const tax = { cgst: text(t.cgst, 10), sgst: text(t.sgst, 10), igst: text(t.igst, 10) };
  const doc_date = text(b.doc_date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(doc_date)) invalid('Choose the date.');
  return { client, lines, tax, doc_date, terms: text(b.terms, 8000) || null, notes: text(b.notes, 4000) || null, total: calcTotals(lines, tax).total };
}
async function saveQuote(ctx: Ctx, req: Req) {
  mayWriteQuotes(ctx);
  const b = req.body ?? {};
  const row = quoteBody(b);
  const t = ctx.db.from('crm_quotes');
  if (!req.params.id && !['quotation', 'proforma'].includes(b.kind)) invalid('Choose Quotation or Sales Invoice.');
  const res = req.params.id
    ? await t.update(row).eq('company_id', ctx.companyId).eq('id', req.params.id).select('*')
    : await t.insert({ ...row, kind: b.kind, lead_id: b.lead_id || null, company_id: ctx.companyId, created_by: ctx.userId }).select('*');
  if (res.error) stop(res.error);
  if (!res.data?.length) forbidden('This quotation can be changed only by the person who made it, a manager or an admin.');
  const saved = (res.data as Row[])[0];
  return { ...saved, total: Number(saved.total) };
}
async function deleteQuote(ctx: Ctx, req: Req) {
  if (!['owner', 'admin', 'manager'].includes(ctx.role)) forbidden('Quotations are deleted by owners, admins and managers.');
  const rows = must(await ctx.db.from('crm_quotes').delete().eq('company_id', ctx.companyId).eq('id', req.params.id).select('id'));
  if (!rows.length) notFound('Quotation');
  return { deleted: true };
}

export const quoteRoutes: Route[] = [
  { method: 'GET', path: '/products', handler: (ctx) => listProducts(ctx) },
  { method: 'POST', path: '/products', handler: saveProduct },
  { method: 'PATCH', path: '/products/:id', handler: saveProduct },
  { method: 'DELETE', path: '/products/:id', handler: deleteProduct },
  { method: 'GET', path: '/quotes', handler: listQuotes },
  { method: 'POST', path: '/quotes', handler: saveQuote },
  { method: 'GET', path: '/quotes/:id', handler: getQuote },
  { method: 'PATCH', path: '/quotes/:id', handler: saveQuote },
  { method: 'DELETE', path: '/quotes/:id', handler: deleteQuote },
];
