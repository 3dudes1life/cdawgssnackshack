import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicRetailVariation } from '../src/square-client.js';

const channel = 'retail';
const item = { is_deleted: false, item_data: { name: 'Brown Butter Chia Snickerdoodle', ecom_visibility: 'VISIBLE', channels: [channel] } };
const variation = (name, amount = 2499) => ({ is_deleted: false, item_variation_data: { name, channels: [channel], sellable: true, pricing_type: 'FIXED_PRICING', price_money: { amount } } });

test('accepts a visible public fixed-price Chia Snickerdoodle retail variation', () => assert.equal(isPublicRetailVariation(item, variation('Regular'), channel), true));
test('excludes internal $24.99 DZ labels without excluding legitimate $24.99 retail pricing', () => {
  assert.equal(isPublicRetailVariation(item, variation('$24.99 DZ'), channel), false);
  assert.equal(isPublicRetailVariation(item, variation('Regular', 2499), channel), true);
});
test('excludes hidden, unavailable, and non-fixed-price variations', () => {
  assert.equal(isPublicRetailVariation({ ...item, item_data: { ...item.item_data, ecom_visibility: 'UNAVAILABLE' } }, variation('Regular'), channel), false);
  assert.equal(isPublicRetailVariation(item, { ...variation('Regular'), item_variation_data: { ...variation('Regular').item_variation_data, sellable: false } }, channel), false);
});
