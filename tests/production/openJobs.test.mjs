// The product list of a new inward: only what is in the Sales Order and Inward columns now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openJobs } from '../../src/lib/openJobs.ts';

const baseNo = (s) => String(s || '').replace(/-\d{2}[A-Za-z]{3}\d{2}-\d{4}(AM|PM)$/, '');
const name = (s) => String(s || '').replace(/\s*-\s*\d{2}-\d{2}-\d{4}\s+\d{2}:\d{2}/, '').trim();
const track = (...p) => {
  const products = p.map(([n, ordered, good]) => ({ name: n, ordered, good, remaining: ordered - good }));
  const sum = (k) => products.reduce((s, x) => s + x[k], 0);
  return { ordered: sum('ordered'), good: sum('good'), remaining: sum('remaining'), products };
};
const so = (n, items, extra) => ({ id: `o${n}`, order_no: `SO-${n}`, lead_no: `${n}-02Nov26-1123AM`, customer: 'Demo Works', items, ...extra });
const soCard = (o, qtyTrack) => ({ stage: 'Sales Order', type: 'order', customer: o.customer, part: '', raw: o, qtyTrack });
const inCard = (raw, qtyTrack) => ({ stage: 'Inward', type: 'inward', customer: raw.party_name ?? 'Demo Works', part: '', raw, qtyTrack });
const names = (cards, orders = []) => openJobs(cards, orders, name, baseNo).map((j) => `${name(j.product)}|${j.order?.order_no ?? ''}|${j.quantity}`);

test('sales orders and inwards on the board are offered, other columns are not', () => {
  const a = so(1, [{ partName: 'Clamp', quantity: 5 }]); const b = so(2, JSON.stringify([{ productName: 'Cutter', qty: 3 }]));
  const fg = { stage: 'Finished Goods', type: 'finished_goods', customer: 'Demo Works', part: 'Gear', raw: { part_name: 'Gear', sales_order: 'SO-3' } };
  assert.deepEqual(names([soCard(a, track(['Clamp', 5, 0])), inCard({ id: 1, sales_order_ref: 'SO-2', product_name: 'Cutter - 02-11-2026 11:23', part_name: 'Rod' }, track(['Cutter', 3, 1])), fg], [a, b, so(3, [{ partName: 'Gear', quantity: 1 }])]),
    ['Clamp|SO-1|5', 'Cutter|SO-2|3']);
});
test('a finished product is left out while the rest of its order stays', () => {
  const a = so(1, [{ partName: 'Clamp', quantity: 5 }, { partName: 'Bolt', quantity: 2 }]);
  assert.deepEqual(names([inCard({ id: 1, _groupRows: [{ id: 1, sales_order_ref: 'SO-1', product_name: 'Clamp' }, { id: 2, sales_order_ref: 'SO-1', product_name: 'Bolt' }] }, track(['Clamp', 5, 5], ['Bolt', 2, 0]))], [a]), ['Bolt|SO-1|2']);
  assert.deepEqual(names([soCard(so(4, [{ partName: 'Clamp', quantity: 5 }]), track(['Clamp', 5, 5]))]), []);
});
test('two open orders of the same product are both offered; one order on two cards is offered once', () => {
  const a = so(1, [{ partName: 'Clamp', quantity: 5 }]); const b = so(2, [{ partName: 'Clamp', quantity: 9 }]);
  assert.deepEqual(names([soCard(a), soCard(b), inCard({ id: 1, sales_order_ref: 'SO-1', product_name: 'Clamp' })], [a, b]), ['Clamp|SO-1|5', 'Clamp|SO-2|9']);
});
test('an inward found by its number, and one with no order at all', () => {
  const a = so(7, [{ partName: 'Clamp', quantity: 5 }]);
  assert.deepEqual(names([inCard({ id: 1, project_name: '7', product_name: 'Clamp' })], [a]), ['Clamp|SO-7|5']);
  const loose = (left) => inCard({ id: 2, project_name: '', product_name: 'Plate', part_name: 'Raw plate', _inwardProd: [{ name: 'Raw plate', recv: 4, left }] });
  assert.deepEqual(names([loose(4)]), ['Plate||']);
  assert.deepEqual(names([loose(0)]), []);
});
test('an old order with only a part name', () => {
  assert.deepEqual(names([soCard(so(1, null, { part_name: 'Clamp', quantity: 4 }))]), ['Clamp|SO-1|4']);
});
