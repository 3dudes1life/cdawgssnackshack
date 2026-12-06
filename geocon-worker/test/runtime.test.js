import { describe, expect, it } from 'vitest';
import { SELF } from 'cloudflare:test';

const origin = 'https://cdawgssnackshack.com';
const request = (path, options = {}) => SELF.fetch(`https://worker.local${path}`, { ...options, headers: { origin, ...(options.headers || {}) } });

describe('Worker runtime routes', () => {
  it('rejects a caller outside the configured origin', async () => {
    const response = await SELF.fetch('https://worker.local/geocon/api/catalog');
    expect(response.status).toBe(403);
  });
  it('fails closed when its isolated runtime lacks a Square secret', async () => {
    const response = await request('/geocon/api/catalog');
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('square_credentials_not_configured');
  });
  it('rejects unauthorised checkout status access', async () => {
    const response = await request('/geocon/api/orders/a-very-long-checkout-key', { headers: { 'idempotency-key': 'different-long-checkout-key' } });
    expect(response.status).toBe(403);
  });
  it('rejects production-style order execution in the local configured mode when quote policy is incomplete', async () => {
    const response = await request('/geocon/api/orders', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'checkout-key-123456789' }, body: JSON.stringify({ items: [{ variationId: 'fixture-red-velvet-12', quantity: 1 }], customer: { name: 'Runtime Test', email: 'runtime@example.invalid' } }) });
    expect([400, 409]).toContain(response.status);
  });
});
