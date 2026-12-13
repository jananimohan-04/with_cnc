// Everything on Inventory > Finished Goods, offered on the delivery challan's product list:
//   - items of the inventory register (the challan line names the item; the database takes the quantity out of it), and
//   - finished production still waiting for delivery (the line carries that order, which is what reduces it).

import { supabase } from '@/lib/supabase';
import { inventoryApi, type ItemKind } from '@/lib/inventory';
import { finishedGoodsStock, type DcLike, type WoLike } from '@/lib/finishedGoodsStock';

export const DC_STOCK_MIGRATION = '20261225000000_dc_from_finished_goods.sql';

export interface DcStockOption {
  key: string;
  label: string;          // the text shown in, and picked from, the list
  name: string;
  code: string;
  unit: string;
  price: number;
  available: number;
  item?: { kind: ItemKind; id: string };          // inventory register item
  order?: { no: string; customer: string };       // finished production of an order
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

async function registerItems(): Promise<DcStockOption[]> {
  const filters = await inventoryApi.filters();
  const cats = (filters.categories || []).filter(c => String(c.code ?? '').toUpperCase() === 'FG' || /finish/i.test(String(c.name)));
  const out: DcStockOption[] = [];
  for (const c of cats) {
    for (let page = 1, seen = 0; ; page++) {
      const r = await inventoryApi.items({ categoryId: c.id, search: null, supplierId: null, status: null, warehouseId: null, page, pageSize: 500 });
      for (const it of r.rows) {
        const name = String(it.name ?? '').trim();
        if (!name || it.item_status === 'Inactive') continue;
        const available = Number(it.current_stock) || 0;
        const unit = it.unit || 'Nos';
        out.push({
          key: `item-${it.kind}-${it.id}`, name, code: it.code ?? '', unit, price: Number(it.rate) || 0, available,
          label: [name, `Stock ${fmt(available)} ${unit}`, it.code].filter(Boolean).join(' - '),
          item: { kind: it.kind, id: String(it.id) },
        });
      }
      seen += r.rows.length;
      if (!r.rows.length || seen >= r.total) break;
    }
  }
  return out;
}

async function productionItems(): Promise<DcStockOption[]> {
  const [wos, parts, dcs] = await Promise.all([
    supabase.from('cnc_work_orders').select('id,wo_no,sales_order,part_name,customer,completed'),
    supabase.from('cnc_work_orders').select('id').eq('is_part_order', true),
    supabase.from('cnc_deliveries').select('sales_order_no,part_name,dispatch_qty,quantity,status,category'),
  ]);
  if (wos.error) throw wos.error;
  if (dcs.error) throw dcs.error;
  const skip = new Set(((parts.error ? [] : parts.data) ?? []).map((r: { id: string }) => String(r.id)));
  return finishedGoodsStock(((wos.data ?? []) as WoLike[]).filter(w => !skip.has(String(w.id))), (dcs.data ?? []) as DcLike[])
    .filter(r => r.product && r.salesOrder)
    .map(r => ({
      key: `order-${r.key}`, name: r.product, code: '', unit: 'Nos', price: 0, available: r.available,
      label: [r.product, `Stock ${fmt(r.available)} Nos`, r.customer, r.salesOrder].filter(Boolean).join(' - '),
      order: { no: r.salesOrder, customer: r.customer },
    }));
}

/** Items with stock first. One source failing (no access, older database) still lists the other. */
export async function loadDcStock(): Promise<DcStockOption[]> {
  const lists = await Promise.all([registerItems, productionItems].map(load => load().catch((e) => {
    console.warn('Finished goods for the delivery challan could not be loaded:', e);
    return [] as DcStockOption[];
  })));
  const seen = new Set<string>();
  return lists.flat()
    .filter(o => { const k = o.label.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => Number(b.available > 0) - Number(a.available > 0) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/** False until the SQL file above has been run: without it a challan cannot reduce an inventory item. */
export async function dcStockReady(): Promise<boolean> {
  const r = await supabase.from('cnc_deliveries').select('stock_item_id').limit(1);
  return !r.error || !/stock_item_id/.test(r.error.message || '');
}
