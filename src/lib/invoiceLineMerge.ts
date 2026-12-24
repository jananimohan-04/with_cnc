// One invoice line per product across all the delivery challans billed together.
//
// A sales order can be dispatched on several challans (e.g. 8 pcs on one DC, 2 pcs on
// the next). The challans stay separate on the DC board and on every DC printout, but
// when they are billed on one invoice the same product + rate + unit + HSN merges into
// a single line (10 pcs), never two lines for the same product.
//
// Lines with different rates/units/HSNs stay apart: silently averaging two prices on one
// invoice line would change the billed value.

import { sameProduct } from '@/lib/productMatch';
import { splitProductAndRef } from '@/lib/productLabel';

export interface MergeableInvoiceLine {
  description: string;
  quantity: number | string;
  unit?: string | null;
  rate: number | string;
  gst_rate?: number | string | null;
  hsn?: string | null;
  discount_pct?: number | string | null;
}

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

/** Identity of the product on an invoice line: the product name alone, without
 *  the company/date/qty reference stamped on the DC line. */
export function invoiceProductName(line: { description?: unknown; originalName?: unknown }): string {
  const raw = String(line.originalName || line.description || '').trim();
  const split = splitProductAndRef(raw);
  return (split.original || raw).trim();
}

function sameLineProduct(a: string, b: string): boolean {
  if (!a || !b) return false;
  const x = norm(a);
  const y = norm(b);
  return x === y || sameProduct(x, y);
}

/** Merge invoice lines that are the same product at the same rate/unit/HSN/tax/discount,
 *  adding their quantities in first-seen order. Numbers stay numeric so totals are exact. */
export function mergeInvoiceLines<T extends MergeableInvoiceLine>(lines: T[]): T[] {
  const out: T[] = [];
  for (const line of lines) {
    const qty = Number(line.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const name = invoiceProductName(line);
    const unit = norm(line.unit);
    const hsn = norm(line.hsn);
    const rate = Number(line.rate) || 0;
    const gst = line.gst_rate === '' || line.gst_rate == null ? '' : String(line.gst_rate);
    const disc = line.discount_pct === '' || line.discount_pct == null ? '0' : String(line.discount_pct);
    const hit = out.find((o) =>
      sameLineProduct(invoiceProductName(o), name)
      && norm(o.unit) === unit
      && norm(o.hsn) === hsn
      && (Number(o.rate) || 0) === rate
      && (o.gst_rate === '' || o.gst_rate == null ? '' : String(o.gst_rate)) === gst
      && (o.discount_pct === '' || o.discount_pct == null ? '0' : String(o.discount_pct)) === disc
    );
    if (hit) {
      const target = hit as Record<string, any>;
      const extra = line as Record<string, any>;
      target.quantity = (Number(target.quantity) || 0) + qty;
      // Callers that track a max/editable quantity or originating DC row ids keep
      // them summed/merged too, so no billed challan is left behind.
      if (extra.maxQty != null) target.maxQty = (Number(target.maxQty) || 0) + (Number(extra.maxQty) || 0);
      if (Array.isArray(extra.dcIds) && extra.dcIds.length) {
        target.dcIds = Array.from(new Set([...(target.dcIds || []), ...extra.dcIds]));
      }
      // A reference label like "... - Qty 8" must show the merged quantity, not the first DC's.
      if (typeof target.reference === 'string') {
        target.reference = target.reference.replace(/Qty\s*[\d.]+/i, `Qty ${target.quantity}`);
      }
    } else {
      out.push({ ...line, quantity: qty });
    }
  }
  return out;
}
