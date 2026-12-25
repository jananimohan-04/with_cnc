// Inward cards on the Sales Pipeline: one card per order; open cards of the same product are added together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { groupInwardsByOrder, inwardRaw, mergeOpenInwardCards } from '../../src/lib/inwardCards.ts';

const base = (s) => String(s || '').replace(/-\d{2}[A-Za-z]{3}\d{2}-\d{4}(AM|PM)$/, '');
const name = (s) => String(s || '').replace(/\s*-\s*\d{2}-\d{2}-\d{4}\s+\d{2}:\d{2}/, '').trim();
const orders = { 'SO-1': '1001-02Nov26-1123AM', 'SO-2': '1002-05Nov26-0900AM' };
const orderNo = (ref) => orders[ref] || '';
const group = (rows) => groupInwardsByOrder(rows, orderNo, base).map((g) => g.map((r) => r.id));
const row = (id, o) => ({ id, party_name: 'KOVAI WOODSTAR', product_name: 'M10 WOOD CLAMP SET - 02-11-2026 11:23', part_name: 'P', ...o });
const q = (ordered, good) => ({ soNo: 'x', ordered, good, rejected: 0, delivered: 0, invoiced: 0, remaining: ordered - good, fgAvailable: good, progress: good / ordered,
  products: [{ name: 'M10', ordered, good, rejected: 0, delivered: 0, invoiced: 0, remaining: ordered - good, available: good }], batches: [], deliveries: [], invoices: [], otherDeliveries: [], otherInvoices: [] });
const card = (id, rows, qtyTrack, o) => ({ id, type: 'inward', customer: 'KOVAI WOODSTAR', part: id, qty: 1, value: 590, date: '2026-12-11', raw: inwardRaw(rows), qtyTrack, ...o });

test('the parts of one order are one card, also when the customer is spelled differently', () => {
  assert.deepEqual(group([row(1, { sales_order_ref: 'SO-1', part_name: '20X12X50 MS BLOCK' }), row(2, { sales_order_ref: 'SO-1', part_name: 'M10 ROD', party_name: 'Kovai Woodstar Industries' }),
    row(3, { project_name: '1001-02Nov26-1123AM' }), row(4, { project_name: '1001' })]), [[1, 2, 3, 4]]);
});
test('different orders are grouped apart, and an unlinked number of another customer stays apart', () => {
  assert.deepEqual(group([row(1, { sales_order_ref: 'SO-1' }), row(2, { sales_order_ref: 'SO-2' }), row(3, { project_name: '1001', party_name: 'Other' })]), [[1], [2], [3]]);
});
test('rows without any number do not fall together', () => {
  assert.deepEqual(group([row('a', {}), row('b', {})]), [['a'], ['b']]);
});
test('two open orders of the same product: one card, quantities added', () => {
  const out = mergeOpenInwardCards([card('i1', [row(1), row(2)], q(2500, 500)), { ...card('dc', [row(9)]), type: 'dc' }, card('i2', [row(3)], q(1000, 0))], name);
  assert.deepEqual(out.map((c) => c.id), ['i1', 'dc']);
  assert.equal(out[0].qtyTrack.ordered, 3500); assert.equal(out[0].qtyTrack.remaining, 3000); assert.equal(out[0].qtyTrack.products[0].remaining, 3000);
  assert.equal(out[0].value, 1180); assert.deepEqual(out[0].raw._groupIds, [1, 2, 3]); assert.deepEqual(out[0].raw._cardIds, ['i1', 'i2']);
  assert.ok(Math.abs(out[0].qtyTrack.progress - 500 / 3500) < 1e-9);
});
test('another product or another customer stays its own card', () => {
  const cards = [card('a', [row(1)], q(5, 0)), card('b', [row(2, { product_name: 'JIG' })], q(5, 0)), card('c', [row(3)], q(5, 0), { customer: 'Other' })];
  assert.deepEqual(mergeOpenInwardCards(cards, name), cards);
});
