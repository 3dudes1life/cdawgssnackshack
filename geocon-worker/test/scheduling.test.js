import test from 'node:test';
import assert from 'node:assert/strict';
import { availableDeliveryDates, validateDeliveryDate } from '../src/scheduling.js';

const schedule = { timeZone: 'America/Los_Angeles', minPreparationHours: 72, maxDaysInAdvance: 7, deliveryWeekdays: [1, 2, 3, 4, 5], blackoutDates: ['2026-12-09'] };
const fridayNoon = new Date('2026-12-04T20:00:00Z');

test('offers only Los Angeles weekday dates after preparation time and outside blackout dates', () => {
  assert.deepEqual(availableDeliveryDates(schedule, fridayNoon), ['2026-12-07', '2026-12-08', '2026-12-10', '2026-12-11']);
});
test('rejects too-soon, weekend, blackout, and malformed requested dates', () => {
  assert.equal(validateDeliveryDate('2026-12-08', schedule, fridayNoon), '2026-12-08');
  for (const date of ['2026-12-06', '2026-12-09', '2026-12-12', 'not-a-date']) assert.throws(() => validateDeliveryDate(date, schedule, fridayNoon), /invalid_delivery_date/);
});
