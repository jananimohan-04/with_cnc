// Product Roadmap: one product, the companies that ordered it, and for one company everything that happened to
// make and deliver that product: enquiry, quotation, order, material in (customer DC / purchase / service / new
// part), purchase orders and goods receipts, every production process step (in-house and outsourced), job cards,
// production batches, delivery, invoice and payment. Built from the same tables as the Customer Roadmap.

import { supabase } from '@/lib/supabase';
import {
  custOf, iso, nameKey, num, rows, sameName, when,
  type JourneyEvent, type JourneyResult,
} from './journeyData';

// ---- product names ---------------------------------------------------------------------------------------------------
// Part names are saved with a date stamp ("PIN GAUGE - 02-11-2026 12:59") and an order with several products keeps
// them in one text ("PIN GAUGE - …, PRESSURE RING - … (2 Products)"). Both are undone here so one product is one name.
const STAMP = /\s*-\s*\d{1,2}[-/]\d{1,2}[-/]\d{2,4}(\s+\d{1,2}:\d{2}(:\d{2})?(\s*[ap]m)?)?\s*$/i;
const COUNT = /\s*\(\s*\d+\s+products?\s*\)\s*$/i;
export const cleanProduct = (s: unknown) => String(s ?? '').replace(COUNT, '').replace(STAMP, '').replace(/\s+/g, ' ').trim();
export const productKey = (s: unknown) => cleanProduct(s).toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Every product named in one text (several when it lists more than one). */
export function productsIn(text: unknown): string[] {
  const raw = String(text ?? '').trim();
  if (!raw) return [];
  const many = COUNT.test(raw) || (raw.match(/\d{1,2}[-/]\d{1,2}[-/]\d{2,4}/g)?.length ?? 0) > 1;
  const parts = many ? raw.replace(COUNT, '').split(/,\s*/) : [raw];
  return parts.map(cleanProduct).filter(Boolean);
}

/** The product names on a row: its part name, and the lines of a multi-product sales order. */
function namesOf(r: any): string[] {
  const out = [...productsIn(r?.part_name), ...productsIn(r?.product_name)];
  if (Array.isArray(r?.items)) {
    r.items.forEach((it: any) => out.push(...productsIn(it?.partName || it?.productName || it?.part_name || it?.description)));
  }
  return out;
}
const hasProduct = (r: any, key: string) => namesOf(r).some((n) => productKey(n) === key);

// ---- the product list ------------------------------------------------------------------------------------------------
export interface RoadmapProduct { name: string; key: string; companies: number; count: number }

export async function listProducts(): Promise<RoadmapProduct[]> {
  const [parts, enq, quo, ord, wos, dcs, inv] = await Promise.all([
    rows('cnc_parts'), rows('cnc_enquiries'), rows('cnc_quotations'), rows('cnc_sales_orders'),
    rows('cnc_work_orders'), rows('cnc_deliveries'), rows('cnc_invoices'),
  ]);
  const map = new Map<string, { name: string; key: string; companies: Set<string>; count: number }>();
  const add = (name: string, company: unknown) => {
    const key = productKey(name);
    if (!key) return;
    const cur = map.get(key) ?? { name: cleanProduct(name), key, companies: new Set<string>(), count: 0 };
    const ck = nameKey(company);
    if (ck) { cur.companies.add(ck); cur.count += 1; }
    map.set(key, cur);
  };
  parts.forEach((p) => add(p.part_name, ''));
  [...enq, ...quo, ...ord, ...wos, ...dcs, ...inv].forEach((r) => namesOf(r).forEach((n) => add(n, custOf(r))));
  return Array.from(map.values())
    .map((p) => ({ name: p.name, key: p.key, companies: p.companies.size, count: p.count }))
    .sort((a, b) => b.companies - a.companies || b.count - a.count || a.name.localeCompare(b.name));
}

// ---- the companies that ordered one product -------------------------------------------------------------------------
export interface ProductCompany { name: string; key: string; count: number; last: string }

export async function listProductCompanies(product: string): Promise<ProductCompany[]> {
  const key = productKey(product);
  const [enq, quo, ord, wos, dcs, inv] = await Promise.all([
    rows('cnc_enquiries'), rows('cnc_quotations'), rows('cnc_sales_orders'), rows('cnc_work_orders'), rows('cnc_deliveries'), rows('cnc_invoices'),
  ]);
  const map = new Map<string, ProductCompany>();
  [...enq, ...quo, ...ord, ...wos, ...dcs, ...inv].filter((r) => hasProduct(r, key)).forEach((r) => {
    const name = String(custOf(r) ?? '').trim();
    const k = nameKey(name);
    if (!k) return;
    const at = iso(r.created_at);
    const cur = map.get(k);
    if (cur) { cur.count += 1; if (at > cur.last) cur.last = at; }
    else map.set(k, { name, key: k, count: 1, last: at });
  });
  return Array.from(map.values()).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
}

// ---- one product for one company --------------------------------------------------------------------------------------
export async function loadProductJourney(product: string, company: string): Promise<JourneyResult> {
  const pkey = productKey(product);
  const ckey = nameKey(company);
  const isCo = (r: any) => sameName(nameKey(custOf(r)), ckey);
  const mine = (r: any) => isCo(r) && hasProduct(r, pkey);
  const events: JourneyEvent[] = [];
  const skipped: string[] = [];

  const [enq, quo, ord, inw, wos, dcs, inv, bank, parts, procs, suppliers, pos, poItems, grns, grnItems, jobCards, batches, mreqs] = await Promise.all([
    rows('cnc_enquiries'), rows('cnc_quotations'), rows('cnc_sales_orders'), rows('cnc_inwards'), rows('cnc_work_orders'),
    rows('cnc_deliveries'), rows('cnc_invoices'), rows('cnc_bank_transactions', 'txn_date'), rows('cnc_parts'), rows('cnc_processes'),
    rows('cnc_suppliers'), rows('cnc_purchase_orders'), rows('cnc_purchase_order_items'), rows('cnc_goods_receipts'), rows('cnc_goods_receipt_items'),
    rows('cnc_job_cards'), rows('cnc_production_batches'), rows('cnc_material_requests'),
  ]);
  const myParts = parts.filter((p) => productKey(p.part_name) === pkey);
  const partIds = new Set(myParts.map((p) => String(p.id)));
  const partNos = new Set(myParts.map((p) => String(p.part_no || '').trim().toLowerCase()).filter(Boolean));

  // ---- sales: enquiry, quotation, order
  enq.filter(mine).forEach((r) => {
    const w = when(r.received_date, r.created_at);
    events.push({ id: `enq-${r.id}`, ...w, channel: 'sales', step: 'enquiry', title: `Enquiry ${r.enquiry_no || r.lead_no || ''}`.trim(),
      detail: [r.part_name, r.material && `material ${r.material}`, r.source && `via ${r.source}`, r.contact_person && `contact ${r.contact_person}`].filter(Boolean).join(' · '),
      ref: r.enquiry_no || r.lead_no, qty: r.quantity, amount: num(r.estimated_value) || undefined, status: r.status });
  });
  quo.filter(mine).forEach((r) => {
    const w = when(r.date, r.created_at);
    events.push({ id: `quo-${r.id}`, ...w, channel: 'sales', step: 'quotation', title: `Quotation ${r.quote_no || ''}`.trim(),
      detail: [r.part_name, r.unit_price && `₹${num(r.unit_price).toLocaleString('en-IN')} each`, r.valid_till && `valid till ${r.valid_till}`, r.salesperson && `by ${r.salesperson}`].filter(Boolean).join(' · '),
      ref: r.quote_no, qty: r.quantity, amount: num(r.total_value) || undefined, status: r.status });
  });
  const myOrders = ord.filter(mine);
  const soNos = new Set(myOrders.map((r) => String(r.order_no || '').trim()).filter(Boolean));
  const soIds = new Set(myOrders.map((r) => String(r.id)));
  myOrders.forEach((r) => {
    const w = when(r.order_date, r.created_at);
    const line = Array.isArray(r.items) ? r.items.find((it: any) => productKey(it?.partName || it?.productName || it?.part_name || it?.description) === pkey) : null;
    events.push({ id: `so-${r.id}`, ...w, channel: 'sales', step: 'order', title: `Sales Order ${r.order_no || ''}`.trim(),
      detail: [cleanProduct(product), r.customer_po_no && `PO ${r.customer_po_no}`, r.delivery_date && `delivery by ${r.delivery_date}`].filter(Boolean).join(' · '),
      ref: r.order_no, qty: line?.quantity ?? r.quantity, amount: num(r.total_value || r.value) || undefined, status: r.status });
  });

  // ---- material in: the customer's material (customer DC), and what we bought / had serviced / made new for this product
  const forMyOrder = (r: any) => soNos.has(String(r.sales_order_ref || r.sales_order_no || '').trim());
  inw.filter((r) => hasProduct(r, pkey) && (isCo(r) || forMyOrder(r))).forEach((r) => {
    const w = when(r.inward_date, r.created_at);
    const cat = String(r.category || 'GOODS PURCHASE').trim();
    const fromCustomer = isCo(r);
    events.push({ id: `inw-${r.id}`, ...w, channel: fromCustomer ? 'production' : 'purchase', step: fromCustomer ? 'inward' : undefined,
      title: `${fromCustomer ? 'Inward' : cat.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\B\w+/g, (s) => s.toLowerCase())} ${r.inward_no || ''}`.trim(),
      detail: [cat, r.party_name && !fromCustomer && `from ${r.party_name}`, r.party_dc_no && `party DC ${r.party_dc_no}`, r.part_number].filter(Boolean).join(' · '),
      ref: r.inward_no, qty: r.quantity, amount: num(r.total_amount) || undefined, status: r.status, direction: fromCustomer ? 'in' : undefined });
  });

  // ---- production: work orders, every process step, material requests, job cards, batches
  const myWos = wos.filter((r) => hasProduct(r, pkey) && (isCo(r) || soNos.has(String(r.sales_order || '').trim())));
  const woIds = new Set(myWos.map((r) => String(r.id)));
  const woNos = new Set(myWos.map((r) => String(r.wo_no || '').trim()).filter(Boolean));
  myWos.forEach((r) => {
    const w = when(r.start_date, r.created_at);
    events.push({ id: `wo-${r.id}`, ...w, channel: 'production', step: 'production', title: `Work Order ${r.wo_no || ''}`.trim(),
      detail: [`${num(r.completed)} of ${num(r.quantity)} finished`, num(r.rejected) ? `${num(r.rejected)} rejected` : '', r.priority && `${r.priority} priority`, r.due_date && `due ${r.due_date}`].filter(Boolean).join(' · '),
      ref: r.wo_no, qty: r.quantity, status: r.status });
  });
  const procCat = new Map<string, string>();
  procs.forEach((p) => { procCat.set(String(p.process_code || '').toLowerCase(), String(p.process_category || '')); procCat.set(String(p.process_name || '').toLowerCase(), String(p.process_category || '')); });
  if (woIds.size || soIds.size) {
    const { data: ops, error } = await supabase.from('cnc_work_order_operations').select('*').limit(5000);
    if (error) skipped.push('Process steps');
    (ops ?? []).filter((o: any) => woIds.has(String(o.work_order_id)) || soIds.has(String(o.sales_order_id))).forEach((o: any) => {
      const cat = procCat.get(String(o.process_code || '').toLowerCase()) || procCat.get(String(o.process_name || '').toLowerCase()) || '';
      const outsourced = /outsource/i.test(cat);
      const at = iso(o.actual_start) || iso(o.planned_start) || iso(o.created_at);
      events.push({ id: `op-${o.id}`, at, channel: outsourced ? 'purchase' : 'production',
        title: `${outsourced ? 'Outsourced' : 'Process'} ${o.operation_sequence ? `${o.operation_sequence}. ` : ''}${o.process_name || o.process_code || 'step'}`,
        detail: [o.machine && `on ${o.machine}`, o.operator && `by ${o.operator}`, `${num(o.completed_qty)} of ${num(o.planned_qty)} done`,
          num(o.actual_minutes) ? `${Math.round(num(o.actual_minutes))} min` : '', o.actual_finish && `finished ${new Date(o.actual_finish).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`, o.notes].filter(Boolean).join(' · '),
        qty: o.planned_qty, status: o.status, who: o.operator || undefined, minutes: num(o.actual_minutes) || undefined });
    });
  }
  mreqs.filter((m) => woIds.has(String(m.work_order_id)) || woNos.has(String(m.work_order_no || '').trim())).forEach((m) => {
    const w = when(m.request_date, m.created_at);
    events.push({ id: `mr-${m.id}`, ...w, channel: 'purchase', title: `Material request ${m.request_no || ''}`.trim(),
      detail: [m.production_qty && `for ${m.production_qty} pcs`, m.priority && `${m.priority} priority`, m.requested_by && `by ${m.requested_by}`, m.remarks].filter(Boolean).join(' · '),
      ref: m.request_no, status: m.status });
  });
  jobCards.filter((j) => woNos.has(String(j.work_order || '').trim()) && (!j.part_name || productKey(j.part_name) === pkey)).forEach((j) => {
    events.push({ id: `jc-${j.id}`, at: iso(j.created_at), channel: 'production', title: `Job card ${j.job_no || ''}`.trim(),
      detail: [j.op_no && `op ${j.op_no}`, j.operation, j.machine && `on ${j.machine}`, j.operator && `by ${j.operator}`, `${num(j.qty_completed)} of ${num(j.qty_planned)} done`, num(j.qty_rejected) ? `${num(j.qty_rejected)} rejected` : '', j.remarks].filter(Boolean).join(' · '),
      ref: j.job_no, qty: j.qty_planned, status: j.status, who: j.operator || undefined });
  });
  batches.filter((b) => woIds.has(String(b.work_order_id)) || woNos.has(String(b.wo_no || '').trim()) || soIds.has(String(b.sales_order_id))).forEach((b) => {
    events.push({ id: `pb-${b.id}`, at: iso(b.created_at), channel: 'production', title: `Production batch ${b.batch_no || ''}`.trim(),
      detail: [b.operation, b.machine && `on ${b.machine}`, `${num(b.good_qty)} good`, num(b.rejected_qty) ? `${num(b.rejected_qty)} rejected${b.rejection_reason ? ` (${b.rejection_reason})` : ''}` : '', num(b.rework_qty) ? `${num(b.rework_qty)} rework` : '', b.operator && `by ${b.operator}`].filter(Boolean).join(' · '),
      ref: b.batch_no, qty: b.gross_qty, who: b.operator || undefined });
  });

  // ---- purchases for this product: purchase orders and goods received, while this company's order was running
  const dates = events.map((e) => e.at).filter(Boolean).sort();
  const from = dates[0] ? new Date(new Date(dates[0]).getTime() - 7 * 86400000).toISOString() : '';
  const supplierName = new Map(suppliers.map((s) => [String(s.id), String(s.name || '')]));
  const isMyItem = (it: any) => (it.part_id && partIds.has(String(it.part_id))) || productKey(it.material_name) === pkey
    || (partNos.size > 0 && partNos.has(String(it.material_code || '').trim().toLowerCase()));
  const poById = new Map(pos.map((p) => [String(p.id), p]));
  const poSeen = new Set<string>();
  poItems.filter(isMyItem).forEach((it) => {
    const po = poById.get(String(it.purchase_order_id));
    if (!po || poSeen.has(String(po.id))) return;
    const w = when(po.order_date, po.created_at);
    if (from && w.at < from) return;
    poSeen.add(String(po.id));
    events.push({ id: `po-${po.id}`, ...w, channel: 'purchase', title: `Purchase Order ${po.po_number || ''}`.trim(),
      detail: [supplierName.get(String(po.supplier_id)) && `from ${supplierName.get(String(po.supplier_id))}`, it.material_name, `${num(it.quantity)} ${it.unit || ''}`.trim(), po.expected_date && `expected ${po.expected_date}`].filter(Boolean).join(' · '),
      ref: po.po_number, qty: it.quantity, amount: num(it.total_amount) || num(po.grand_total) || undefined, status: po.status });
  });
  const grnById = new Map(grns.map((g) => [String(g.id), g]));
  const grnSeen = new Set<string>();
  grnItems.filter(isMyItem).forEach((it) => {
    const g = grnById.get(String(it.goods_receipt_id));
    if (!g || grnSeen.has(String(g.id))) return;
    const w = when(g.receipt_date, g.created_at);
    if (from && w.at < from) return;
    grnSeen.add(String(g.id));
    events.push({ id: `grn-${g.id}`, ...w, channel: 'purchase', title: `Goods received ${g.grn_number || ''}`.trim(),
      detail: [supplierName.get(String(g.supplier_id)) && `from ${supplierName.get(String(g.supplier_id))}`, it.material_name, `${num(it.received_qty)} of ${num(it.ordered_qty)} ${it.unit || ''}`.trim(), it.condition, g.supplier_invoice_no && `bill ${g.supplier_invoice_no}`].filter(Boolean).join(' · '),
      ref: g.grn_number, qty: it.received_qty, status: g.status });
  });

  // ---- delivery, invoice, payment
  const dcGroups = new Map<string, any[]>();
  dcs.filter((r) => hasProduct(r, pkey) && (isCo(r) || soNos.has(String(r.sales_order_no || '').trim()))).forEach((r) => {
    const k = String(r.delivery_no || r.id); dcGroups.set(k, [...(dcGroups.get(k) ?? []), r]);
  });
  dcGroups.forEach((list, no) => {
    const r = list[0];
    const w = when(r.delivery_date, r.created_at);
    const mineLines = list.filter((x) => hasProduct(x, pkey));
    events.push({ id: `dc-${r.id}`, ...w, channel: 'production', step: 'dc', title: `Delivery Challan ${no}`,
      detail: [`${cleanProduct(product)} × ${mineLines.reduce((n, x) => n + num(x.dispatch_qty ?? x.quantity), 0)}`, r.transport && `by ${r.transport}`].filter(Boolean).join(' · '),
      ref: no, qty: mineLines.reduce((n, x) => n + num(x.dispatch_qty ?? x.quantity), 0), status: Array.from(new Set(list.map((x) => x.status).filter(Boolean))).join(' / ') });
  });
  const myInvoices = inv.filter((r) => hasProduct(r, pkey) && (isCo(r) || soIds.has(String(r.sales_order_id))));
  myInvoices.forEach((r) => {
    const w = when(r.invoice_date, r.created_at);
    const type = r.invoice_type || 'Sales Invoice';
    events.push({ id: `inv-${r.id}`, ...w, channel: 'finance', step: type === 'Sales Invoice' || type === 'Estimated' ? 'invoice' : undefined,
      title: `${type} ${r.invoice_no || ''}`.trim(), detail: [r.part_name && cleanProduct(r.part_name), r.dc_no && `DC ${r.dc_no}`, r.cancelled && 'Cancelled'].filter(Boolean).join(' · '),
      ref: r.invoice_no, qty: r.quantity, amount: num(r.amount) || undefined, status: r.cancelled ? 'Cancelled' : r.status });
  });
  const invIds = new Set(myInvoices.map((r) => String(r.id)));
  bank.filter((b) => (b.direction === 'IN' || /receipt/i.test(b.kind)) && invIds.has(String(b.invoice_id))).forEach((b) => {
    const w = when(b.txn_date, b.created_at);
    events.push({ id: `pay-${b.id}`, ...w, channel: 'finance', step: 'payment', title: `Payment received ${b.txn_no || ''}`.trim(),
      detail: [b.mode, b.reference_no && `ref ${b.reference_no}`, b.description].filter(Boolean).join(' · '), ref: b.txn_no, amount: num(b.amount), status: b.status, direction: 'in' });
  });

  events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return { events: events.filter((e) => e.at), phones: [], emails: [], skipped };
}
