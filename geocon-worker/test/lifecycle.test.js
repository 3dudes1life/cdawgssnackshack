import test from 'node:test';
import assert from 'node:assert/strict';
import { advance, newLifecycle, stageKeys } from '../src/lifecycle.js';

test('uses stable distinct idempotency keys for every Square operation', () => {
  assert.deepEqual(stageKeys('request-1234567890'), { customer: 'request-1234567890:customer', order: 'request-1234567890:order', invoice: 'request-1234567890:invoice', publish: 'request-1234567890:publish' });
});
test('persists minimal recoverable lifecycle milestones', () => {
  const quoted = newLifecycle('fingerprint', { subtotalCents: 4080 });
  const ordered = advance(quoted, 'order_created', { squareOrderId: 'order-1' });
  const published = advance(ordered, 'invoice_published', { squareInvoiceId: 'invoice-1', paymentStatus: 'UNPAID' });
  assert.equal(published.squareOrderId, 'order-1'); assert.equal(published.squareInvoiceId, 'invoice-1'); assert.equal(published.paymentStatus, 'UNPAID');
});
