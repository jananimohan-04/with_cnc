// Editing a saved invoice in the pipeline popup: totals, what counts as a change, and the printed figures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceTotals, isIntraState, lineChange, lineError, linesOf, printedValues, renameInDcList, stateCode } from '../../src/lib/invoiceEdit.ts';

const line = (x = {}) => ({ id: 'a', description: 'Cutter', hsn: '', quantity: '8', unit: 'Nos', rate: '3900', discount_pct: '0', gst_rate: '18', ...x });

test('totals follow the saved invoice: 8 x 3900 + 18%', () => {
  assert.deepEqual(invoiceTotals([line()], true), { basic: 31200, discount: 0, taxable: 31200, cgst: 2808, sgst: 2808, igst: 0, roundOff: 0, total: 36816 });
});
test('another state is IGST', () => {
  const t = invoiceTotals([line()], isIntraState('29', '33'));
  assert.deepEqual([t.cgst, t.sgst, t.igst, t.total], [0, 0, 5616, 36816]);
  assert.ok(isIntraState('', '33') && isIntraState('33', '33') && isIntraState('29', ''));
});
test('discount, mixed GST and round off', () => {
  const t = invoiceTotals([line({ quantity: '3', rate: '33.33', discount_pct: '10' }), line({ quantity: '1', rate: '10', gst_rate: '5' })], true);
  assert.deepEqual([t.basic, t.taxable, t.discount], [109.99, 99.99, 10]);
  assert.equal(Math.round((t.taxable + t.cgst + t.sgst + t.roundOff) * 100) / 100, t.total);
  assert.equal(t.total, 117);
});
test('an empty GST box uses the company default', () => assert.equal(invoiceTotals([line({ gst_rate: '' })], true, 12).cgst, 1872));

test('an old invoice without lines gets one from its header', () => {
  const [l] = linesOf({ part_name: 'Cutter', quantity: 8, taxable_value: 31200, cgst: 2808, sgst: 2808, amount: 36816 });
  assert.deepEqual([l.description, l.quantity, l.rate, l.gst_rate], ['Cutter', '8', '3900', '18']);
});
test('GST only on the header is given to the lines, so an edit does not lose the tax', () => {
  const inv = { taxable_value: 100, cgst: 9, sgst: 9, items: [{ id: 'a', partName: 'X', quantity: 1, rate: 100, gst_rate: 0 }] };
  assert.equal(linesOf(inv)[0].gst_rate, '18');
  assert.equal(linesOf({ ...inv, cgst: 0, sgst: 0 })[0].gst_rate, '0');
});
test('what changed', () => {
  const a = [line()];
  assert.equal(lineChange(a, [line({ quantity: '8.0' })]), 'none');
  assert.equal(lineChange(a, [line({ hsn: '8207' })]), 'hsn');
  assert.equal(lineChange(a, [line({ rate: '4000' })]), 'lines');
  assert.equal(lineChange(a, []), 'lines');
  assert.equal(lineChange([line({ id: undefined })], [line({ id: undefined, hsn: '1' })]), 'lines');
});
test('mistakes are named', () => {
  assert.equal(lineError([line()]), '');
  assert.match(lineError([line({ quantity: '0' })]), /quantity/);
  assert.match(lineError([line({ description: ' ' })]), /product name/);
  assert.match(lineError([line({ gst_rate: '180' })]), /GST/);
});
test('state code', () => {
  assert.deepEqual(['33', '33ABCDE1234F1Z5', 'Tamil Nadu (33)', 'NO.11/3-D, ROAD', '641035', ''].map(stateCode), ['33', '33', '33', '', '', '']);
});
test('renaming a challan in an invoice', () => {
  assert.equal(renameInDcList('2369', '2369', '2400'), '2400');
  assert.equal(renameInDcList('2369, 23690', '2369', '2400'), '2400, 23690');
  assert.equal(renameInDcList('DC/12/26-27', 'DC/12/26-27', 'DC/13/26-27'), 'DC/13/26-27');
  assert.equal(renameInDcList('2369/2370', '2370', '9'), '2369/9');
});
test('printed values: before tax is after the discount', () => {
  assert.deepEqual(printedValues({ basic_value: 1000, discount_amount: 100, taxable_value: 900 }), { subtotal: 1000, discount: 100, taxable: 900 });
  assert.deepEqual(printedValues({ basic_value: 31200, taxable_value: 31200 }), { subtotal: 31200, discount: 0, taxable: 31200 });
});
