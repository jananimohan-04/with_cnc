// The products still in the Sales Order or Inward column of the Sales Pipeline: what a new inward can be booked for.
// It reads the cards of the board itself, so a product is offered exactly while its card is there. A product whose
// quantity is already finished (moved to Finished Goods) is left out, also when the rest of its order is still open.
import { inwardRows } from './inwardCards.ts';
import type { OrderQtySummary } from './orderQuantities';

const text = (v: unknown) => String(v ?? '').trim();
const low = (v: unknown) => text(v).toLowerCase();

interface Card { stage: string; type: string; customer: string; part: string; raw: any; qtyTrack?: OrderQtySummary | null }
export interface OpenJob { product: string; quantity: number | string; customer: string; order: any | null; row: any | null }

/** The product lines of a sales order. */
function orderLines(o: any): { name: string; quantity: any }[] {
  let items: any[] = [];
  try {
    const raw = typeof o?.items === 'string' ? JSON.parse(o.items) : o?.items;
    if (Array.isArray(raw)) items = raw;
  } catch { /* an old order with one product and no lines */ }
  const lines = items.map((it) => ({ name: text(it?.partName || it?.productName || it?.product_name || it?.part_name), quantity: it?.quantity ?? it?.qty ?? '' })).filter((l) => l.name);
  if (lines.length) return lines;
  const name = text(o?.part_name).replace(/\s*\(\d+\s*products?\)\s*$/i, '');
  return name && !/^multiple products/i.test(name) ? [{ name, quantity: o?.quantity ?? '' }] : [];
}

export function openJobs(cards: Card[], orders: any[], baseName: (n: string) => string, baseNo: (no: string) => string): OpenJob[] {
  const same = (a: unknown, b: unknown) => low(baseName(text(a))) === low(baseName(text(b)));
  const out: OpenJob[] = [];
  const seen = new Set<string>();
  const add = (job: OpenJob) => {
    const key = `${job.order ? low(job.order.order_no || job.order.id) : low(baseNo(text(job.row?.project_name)) || job.row?.id)}|${low(baseName(job.product))}`;
    if (!text(job.product) || seen.has(key)) return;
    seen.add(key);
    out.push(job);
  };
  /** true = every ordered piece of it is finished (or rejected, or already sent). */
  const finished = (track: OrderQtySummary | null | undefined, product: string) => {
    const p = (track?.products ?? []).find((x) => same(x.name, product));
    if (p && p.ordered > 0) return p.remaining <= 0;
    return !!track && track.ordered > 0 && track.remaining <= 0;
  };

  for (const c of cards) {
    if (c.stage !== 'Sales Order' || c.type !== 'order') continue;
    for (const l of orderLines(c.raw)) {
      if (!finished(c.qtyTrack, l.name)) add({ product: l.name, quantity: l.quantity, customer: text(c.customer), order: c.raw, row: null });
    }
  }
  for (const c of cards) {
    if (c.stage !== 'Inward' || c.type !== 'inward') continue;
    const made = (c.raw?._inwardProd ?? []) as { name: string; recv: number; left: number }[];
    const rows = inwardRows(c.raw).filter(Boolean);
    for (const r of rows) {
      const product = text(r.product_name || r.part_name);
      const ref = text(r.sales_order_ref);
      const no = text(r.project_name);
      const order = (ref && orders.find((o) => text(o.order_no) === ref))
        || (no && (orders.find((o) => text(o.lead_no) === no) ?? orders.find((o) => text(o.lead_no) && baseNo(text(o.lead_no)) === baseNo(no)))) || null;
      if (order || c.qtyTrack) {
        if (finished(c.qtyTrack, product)) continue;
      } else {
        // no sales order behind it: finished when nothing is left of any part received for this product
        const parts = new Set(rows.filter((x) => same(x.product_name || x.part_name, product)).map((x) => low(x.part_name || x.product_name)));
        const mine = made.filter((m) => parts.has(low(m.name)));
        if (mine.length && mine.some((m) => m.recv > 0) && mine.every((m) => m.left <= 0)) continue;
      }
      const line = order ? orderLines(order).find((l) => same(l.name, product)) : null;
      add({ product, quantity: line?.quantity ?? '', customer: text(order?.customer || order?.customer_name || c.customer), order, row: r });
    }
  }
  return out;
}
