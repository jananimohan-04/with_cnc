// Inward cards on the Sales Pipeline: which inward rows share one card.
//
//   1. One card per order. An order's product is often inwarded as several parts (raw material blocks, rods ...); every
//      row of the same sales order belongs to that one card, whatever the part is called.
//   2. Open cards of the same customer and the same product(s), booked under different numbers, are then shown as one card
//      with their quantities ADDED. This runs only on cards still on the board, so a finished order can never hide a
//      new order of the same product.
import type { OrderQtySummary } from './orderQuantities';

const text = (v: unknown) => String(v ?? '').trim();
const low = (v: unknown) => text(v).toLowerCase();

/** Groups inward rows per order. `orderNo` turns a stored order reference into the order's unique number ('' when unknown). */
export function groupInwardsByOrder(rows: any[], orderNo: (ref: string) => string, baseNo: (no: string) => string): any[][] {
  const groups = new Map<string, any[]>();
  const loose: { row: any; base: string; customer: string }[] = [];
  const put = (key: string, row: any) => { const g = groups.get(key); if (g) g.push(row); else groups.set(key, [row]); };
  for (const row of rows) {
    const no = orderNo(text(row.sales_order_ref)) || text(row.sales_order_ref) || orderNo(text(row.project_name)) || text(row.project_name);
    const base = baseNo(no);
    // a full unique number (1001-02Nov26-1123AM) names one order; a short one (1001) is matched below
    if (no && (base !== no || text(row.sales_order_ref))) put(`order|${low(no)}`, row);
    else loose.push({ row, base: base || baseNo(text(row.inward_no)) || text(row.id), customer: low(row.party_name) });
  }
  const keys = [...groups.keys()];
  for (const l of loose) {
    const home = keys.find((k) => low(baseNo(text(groups.get(k)![0].project_name) || orderNo(text(groups.get(k)![0].sales_order_ref)))) === low(l.base)
      && low(groups.get(k)![0].party_name) === l.customer);
    put(home ?? `no|${low(l.base)}|${l.customer}`, l.row);
  }
  return [...groups.values()];
}

/** The rows of a card: the grouped ones, or the single row itself. */
export const inwardRows = (raw: any): any[] => (Array.isArray(raw?._groupRows) && raw._groupRows.length ? raw._groupRows : [raw]);

/** The `raw` of a card made of these rows. */
export function inwardRaw(list: any[]): any {
  if (list.length < 2) return list[0];
  return {
    ...list[0], _groupIds: list.map((x) => x.id), _groupCount: list.length, _groupRows: list,
    _inwardNos: [...new Set(list.map((x) => text(x.inward_no)).filter(Boolean))],
  };
}

/** Quantities of several orders added up; products of the same name (without the date stamp) are one line. */
export function addQuantities(list: OrderQtySummary[], baseName: (n: string) => string): OrderQtySummary {
  const sum = (k: keyof OrderQtySummary) => list.reduce((s, q) => s + (Number(q[k]) || 0), 0);
  const products = new Map<string, OrderQtySummary['products'][number]>();
  for (const p of list.flatMap((q) => q.products ?? [])) {
    const k = low(baseName(p.name));
    const cur = products.get(k);
    if (!cur) { products.set(k, { ...p }); continue; }
    for (const f of ['ordered', 'good', 'rejected', 'delivered', 'invoiced', 'remaining', 'available'] as const) cur[f] += p[f];
  }
  const ordered = sum('ordered');
  const good = sum('good');
  return {
    ...list[0], ordered, good, products: [...products.values()],
    grossProduced: sum('grossProduced'), rejected: sum('rejected'), rework: sum('rework'), remaining: sum('remaining'), excess: sum('excess'),
    fgAvailable: sum('fgAvailable'), delivered: sum('delivered'), invoiced: sum('invoiced'), invoiceable: sum('invoiceable'),
    // each order's own progress, weighted by its size
    progress: ordered > 0 ? list.reduce((s, q) => s + q.progress * q.ordered, 0) / ordered : list[0].progress,
    hasProduction: list.some((q) => q.hasProduction), batchesTracked: list.some((q) => q.batchesTracked),
    batches: list.flatMap((q) => q.batches), deliveries: list.flatMap((q) => q.deliveries), invoices: list.flatMap((q) => q.invoices),
    otherDeliveries: list.flatMap((q) => q.otherDeliveries), otherInvoices: list.flatMap((q) => q.otherInvoices),
  };
}

interface Card { id: string; type: string; customer: string; part: string; qty: any; value: any; date: string; raw: any; qtyTrack?: OrderQtySummary | null }

/** Step 2 above. Cards that are not inwards pass through untouched, in the same order. */
export function mergeOpenInwardCards<T extends Card>(cards: T[], baseName: (n: string) => string): T[] {
  const groups = new Map<string, T[]>();
  const keyOf = (c: T): string => {
    if (c.type !== 'inward') return '';
    const names = [...new Set(inwardRows(c.raw).map((x) => low(baseName(text(x?.product_name || x?.part_name)))))].sort();
    return names.some((n) => !n) || !low(c.customer) ? '' : `${low(c.customer)}|${names.join('|')}`;
  };
  const keys = cards.map(keyOf);
  cards.forEach((c, i) => { if (keys[i]) groups.set(keys[i], [...(groups.get(keys[i]) ?? []), c]); });
  return cards.flatMap((c, i) => {
    const g = keys[i] ? groups.get(keys[i])! : [c];
    if (g.length < 2) return [c];
    if (g[0] !== c) return [];
    const tracks = g.map((x) => x.qtyTrack).filter((q): q is OrderQtySummary => !!q);
    const prod = new Map<string, { name: string; recv: number; done: number; left: number }>();
    for (const p of g.flatMap((x) => x.raw?._inwardProd ?? [])) {
      const cur = prod.get(low(p.name));
      if (cur) { cur.recv += p.recv; cur.done += p.done; cur.left += p.left; } else prod.set(low(p.name), { ...p });
    }
    return [{
      ...c, qty: g.reduce((s, x) => s + (Number(x.qty) || 0), 0), value: g.reduce((s, x) => s + (Number(x.value) || 0), 0),
      part: [...new Set(g.map((x) => x.part))].join(', '), date: g.map((x) => x.date).filter(Boolean).sort().reverse()[0] || c.date,
      raw: { ...inwardRaw(g.flatMap((x) => inwardRows(x.raw))), _inwardProd: [...prod.values()], _cardIds: g.map((x) => x.id) },
      qtyTrack: tracks.length ? addQuantities(tracks, baseName) : c.qtyTrack,
    }];
  });
}
