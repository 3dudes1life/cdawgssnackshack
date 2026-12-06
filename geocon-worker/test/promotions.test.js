import test from 'node:test';
import assert from 'node:assert/strict';
import { quote, quoteConfirmation } from '../src/domain.js';
import { bestPublicPromotion, decorateCatalogWithPromotions, publicPromotionPolicy } from '../src/promotions.js';

const regular = { variationId: 'regular-12', itemId: 'regular-item', name: 'Regular Cookies 12 Pack', variationName: '12 Pack', priceCents: 2499, eligible: true, available: true };
const holiday = { variationId: 'holiday-12', itemId: 'holiday-item', name: 'Holiday Cookies 12 Pack', variationName: '12 Pack', priceCents: 2499, eligible: true, available: true };
const input = (items) => items;
const quoteWith = (catalog, items) => quote(input(items), catalog, 1500, 24, 96, { mode: 'exempt', approved: true }, bestPublicPromotion);
function objects({ percentage = '15', start = '2030-01-01', end = '2030-12-31', products = ['holiday-item'], minimum = 1000, extra = {} } = {}) {
  return [
    { type: 'DISCOUNT', id: 'discount', discount_data: { name: 'HOLIDAY SALE', discount_type: 'FIXED_PERCENTAGE', percentage } },
    { type: 'PRODUCT_SET', id: 'set', product_set_data: { product_ids_any: products } },
    { type: 'PRICING_RULE', id: 'rule', pricing_rule_data: { discount_id: 'discount', match_products_id: 'set', application_mode: 'AUTOMATIC', enabled_pricing_sources: ['SQUARE_ONLINE'], discount_target_scope: 'LINE_ITEM', valid_from_date: start, valid_from_local_time: '00:00:00', valid_until_date: end, valid_until_local_time: '00:00:00', minimum_order_subtotal_money: { amount: minimum, currency: 'USD' }, ...extra } }
  ];
}
function catalogWithPromotion(options) { return decorateCatalogWithPromotions([regular, holiday], publicPromotionPolicy(objects(options), Date.parse('2030-06-01T12:00:00Z'))); }

test('applies the 15 percent partner price when no public sale is active', () => {
  const result = quoteWith([regular], [{ variationId: regular.variationId, quantity: 1 }]);
  assert.equal(result.totalCents, 2124); assert.equal(result.lines[0].label, 'GEOCON Partner Savings');
});
test('selects the best non-stacking public or partner percentage', () => {
  for (const [percentage, expectedBps, expectedLabel] of [['10', 1500, 'GEOCON Partner Savings'], ['15', 1500, 'Holiday Sale'], ['20', 2000, 'Holiday Sale']]) {
    const catalog = catalogWithPromotion({ percentage }); const result = quoteWith(catalog, [{ variationId: holiday.variationId, quantity: 1 }]);
    assert.equal(result.lines[0].discountBps, expectedBps); assert.equal(result.lines[0].label, expectedLabel); assert.equal(result.discountCents, Math.round(2499 * expectedBps / 10000));
  }
});
test('does not apply expired or future public promotions', () => {
  for (const dates of [{ end: '2030-05-01' }, { start: '2030-07-01' }]) {
    const catalog = catalogWithPromotion(dates); const result = quoteWith(catalog, [{ variationId: holiday.variationId, quantity: 1 }]);
    assert.equal(result.lines[0].label, 'GEOCON Partner Savings');
  }
});
test('honors product and quantity or subtotal eligibility in mixed carts', () => {
  const catalog = catalogWithPromotion({ percentage: '20', minimum: 5000, extra: { minimum_quantity: 2 } });
  const oneHoliday = quoteWith(catalog, [{ variationId: holiday.variationId, quantity: 1 }]);
  assert.equal(oneHoliday.lines[0].discountBps, 1500);
  const mixed = quoteWith(catalog, [{ variationId: holiday.variationId, quantity: 2 }, { variationId: regular.variationId, quantity: 1 }]);
  assert.equal(mixed.lines.find((line) => line.variationId === holiday.variationId).discountBps, 2000);
  assert.equal(mixed.lines.find((line) => line.variationId === regular.variationId).discountBps, 1500);
});
test('fails closed for active unsupported automatic public promotion rules', () => {
  for (const promotion of [objects({ extra: { customer_group_ids_any: ['group'] } }), objects({ extra: { discount_target_scope: 'WHOLE_PURCHASE' } }), objects({ extra: { minimum_quantity_exact: 2 } }), objects({ extra: { max_applications_per_attachment: 2 } })]) {
    const policy = publicPromotionPolicy(promotion, Date.parse('2030-06-01T12:00:00Z'));
    assert.equal(decorateCatalogWithPromotions([holiday], policy)[0].ambiguousPromotion, true);
  }
});
test('fails closed for every product when an active promotion has an unresolved product set', () => {
  const unresolved = objects().filter((object) => object.type !== 'PRODUCT_SET');
  const policy = publicPromotionPolicy(unresolved, Date.parse('2030-06-01T12:00:00Z'));
  assert.equal(policy.ambiguousAll, true);
  assert.equal(decorateCatalogWithPromotions([regular, holiday], policy).every((item) => item.ambiguousPromotion), true);
});
test('binds selected promotion and cent rounding into the confirmed quote', async () => {
  const catalog = catalogWithPromotion({ percentage: '15' }); const value = quoteWith(catalog, [{ variationId: holiday.variationId, quantity: 1 }]);
  assert.equal(value.totalCents, 2124);
  const order = { deliveryDate: '2030-06-03', deliveryLocation: 'GEOCON_MIRA_MESA' };
  const confirmation = await quoteConfirmation(order, value);
  value.lines[0].label = 'GEOCON Partner Savings';
  assert.notEqual(await quoteConfirmation(order, value), confirmation);
});
