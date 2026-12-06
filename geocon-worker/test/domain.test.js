import test from 'node:test';
import assert from 'node:assert/strict';
import { quote, validateOrderInput } from '../src/domain.js';
import { fixtureCatalog } from '../src/fixtures.js';

test('quotes an eligible fixture with a 15 percent integer-cent discount and zero shipping', () => {
  const result = quote([{ variationId: 'fixture-red-velvet-12', quantity: 2 }], fixtureCatalog);
  assert.equal(result.retailCents, 4800); assert.equal(result.discountCents, 720); assert.equal(result.subtotalCents, 4080); assert.equal(result.shippingCents, 0);
});
test('rejects unavailable or malformed lines', () => {
  assert.throws(() => quote([{ variationId: 'not-approved', quantity: 1 }], fixtureCatalog), /unavailable_product/);
  assert.throws(() => quote([{ variationId: 'fixture-red-velvet-12', quantity: 0 }], fixtureCatalog), /invalid_line/);
  assert.throws(() => quote([{ variationId: 'fixture-red-velvet-12', quantity: 25 }], fixtureCatalog, 1500, 24), /invalid_line/);
});
test('minimizes and validates customer data', () => {
  assert.deepEqual(validateOrderInput({ items: [], customer: { name: ' Caleb ', email: 'CALEB@example.com' }, notes: 'x' }).customer, { name: 'Caleb', email: 'caleb@example.com' });
  assert.throws(() => validateOrderInput({ customer: { name: '', email: 'bad' }, items: [] }), /invalid_customer/);
});
test('calculates proposed exempt and taxable totals explicitly', () => {
  const exempt = quote([{ variationId: 'fixture-red-velvet-12', quantity: 1 }], fixtureCatalog, 1500, 24, 96, { mode: 'exempt' });
  const taxable = quote([{ variationId: 'fixture-red-velvet-12', quantity: 1 }], fixtureCatalog, 1500, 24, 96, { mode: 'taxable', rateBps: 775 });
  assert.equal(exempt.taxCents, 0); assert.equal(exempt.totalCents, 2040);
  assert.equal(taxable.taxCents, 158); assert.equal(taxable.totalCents, 2198);
});
test('enforces total cookie capacity across pack lines', () => {
  assert.throws(() => quote([{ variationId: 'fixture-red-velvet-12', quantity: 9 }], fixtureCatalog, 1500, 24, 96), /cookie_capacity_exceeded/);
});
