import test from 'node:test';
import assert from 'node:assert/strict';
import { cookieCountFor, orderFingerprint, quote, quoteConfirmation, validateOrderInput } from '../src/domain.js';
import { fixtureCatalog } from '../src/fixtures.js';

test('quotes an eligible fixture with a 15 percent integer-cent discount and zero shipping', () => {
  const result = quote([{ variationId: 'fixture-red-velvet-12', quantity: 2 }], fixtureCatalog);
  assert.equal(result.retailCents, 4800); assert.equal(result.discountCents, 720); assert.equal(result.subtotalCents, 4080); assert.equal(result.shippingCents, 0);
});
test('rejects unavailable or malformed lines', () => {
  assert.throws(() => quote([{ variationId: 'not-approved', quantity: 1 }], fixtureCatalog), /unavailable_product/);
  assert.throws(() => quote([{ variationId: 'fixture-red-velvet-12', quantity: 0 }], fixtureCatalog), /invalid_line/);
  assert.throws(() => quote([{ variationId: 'fixture-red-velvet-12', quantity: 25 }], fixtureCatalog, 1500, 24), /variation_quantity_exceeded/);
});
test('requires and preserves authorized cookie-box modifier selections', async () => {
  const custom = { variationId: 'custom-12', name: 'Build Your Own Cookie Box – 12 Pack', variationName: 'Regular', priceCents: 2400, eligible: true, available: true, customization: { lists: [{ modifierListId: 'flavors', name: 'Choose Your 12 Cookies', min: 12, max: 12, allowQuantities: true, options: [{ modifierId: 'chocolate', name: 'Chocolate Chip Cookie', priceCents: 0 }, { modifierId: 'red', name: 'Red Velvet Cookie', priceCents: 0 }] }] } };
  assert.throws(() => quote([{ variationId: 'custom-12', quantity: 1 }], [custom]), /modifier_selection_required/);
  assert.throws(() => quote([{ variationId: 'custom-12', quantity: 1, modifiers: [{ modifierId: 'chocolate', quantity: 11 }] }], [custom]), /modifier_selection_count_invalid/);
  const result = quote([{ variationId: 'custom-12', quantity: 1, modifiers: [{ modifierId: 'chocolate', quantity: 8 }, { modifierId: 'red', quantity: 4 }] }], [custom]);
  assert.deepEqual(result.lines[0].modifiers.map(({ modifierId, quantity }) => ({ modifierId, quantity })), [{ modifierId: 'chocolate', quantity: 8 }, { modifierId: 'red', quantity: 4 }]);
  const input = { deliveryDate: '2030-01-01', deliveryLocation: 'GEOCON_MIRA_MESA' };
  assert.notEqual(await quoteConfirmation(input, result), await quoteConfirmation(input, quote([{ variationId: 'custom-12', quantity: 1, modifiers: [{ modifierId: 'chocolate', quantity: 7 }, { modifierId: 'red', quantity: 5 }] }], [custom])));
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
test('aggregates duplicate variations before applying variation and 96-cookie limits', () => {
  assert.throws(() => quote([{ variationId: 'fixture-red-velvet-12', quantity: 12 }, { variationId: 'fixture-red-velvet-12', quantity: 13 }], fixtureCatalog, 1500, 24, 96), /variation_quantity_exceeded/);
  assert.throws(() => quote([{ variationId: 'fixture-red-velvet-12', quantity: 4 }, { variationId: 'fixture-red-velvet-12', quantity: 5 }], fixtureCatalog, 1500, 24, 96), /cookie_capacity_exceeded/);
});
test('fails closed when a retail variation has no verified pack quantity', () => {
  assert.throws(() => cookieCountFor({ name: 'Ambiguous Cookies', variationName: 'Regular' }), /unverified_cookie_quantity/);
  assert.equal(cookieCountFor({ name: 'Cookies', variationName: '6 - Pack' }), 6);
});
test('uses canonical cryptographic order and quote fingerprints without retaining raw customer data', async () => {
  const input = validateOrderInput({ items: [{ variationId: 'fixture-red-velvet-12', quantity: 1 }], customer: { name: 'Caleb', email: 'caleb@example.com' }, deliveryDate: '2030-01-01', deliveryLocation: 'GEOCON_MIRA_MESA', fulfillmentAcknowledged: true });
  const fingerprint = await orderFingerprint(input);
  assert.match(fingerprint, /^[a-f0-9]{64}$/); assert.equal(fingerprint.includes('caleb'), false);
  const value = quote(input.items, fixtureCatalog);
  assert.equal(await quoteConfirmation(input, value), await quoteConfirmation({ ...input, customer: { name: 'Another Name', email: 'another@example.com' } }, value));
});
