import { afterEach, describe, expect, it, vi } from 'vitest';
import { env, SELF } from 'cloudflare:test';

const origin = 'https://cdawgssnackshack.com';
const request = (path, options = {}) => SELF.fetch(`https://worker.local${path}`, { ...options, headers: { origin, ...(options.headers || {}) } });

describe('Worker runtime routes', () => {
  afterEach(() => vi.unstubAllGlobals());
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
  it('recovers a persisted checkout identity without creating a second lifecycle', async () => {
    const state = env.IDEMPOTENCY.getByName('runtime-recovery-checkout');
    const fingerprint = 'stable-order-fingerprint';
    expect((await state.begin(fingerprint)).state).toBe('new');
    await state.update({ stage: 'ORDER_CREATED', customerId: 'customer-1', squareOrderId: 'order-1' });
    await state.release();
    const resumed = await state.begin(fingerprint);
    expect(resumed).toMatchObject({ state: 'resume', record: { stage: 'ORDER_CREATED', customerId: 'customer-1', squareOrderId: 'order-1' } });
    await state.complete({ checkoutId: 'runtime-recovery-checkout', orderId: 'order-1', invoiceId: 'invoice-1', paymentUrl: 'https://example.test/pay' });
    expect(await state.begin(fingerprint)).toMatchObject({ state: 'complete', result: { orderId: 'order-1', invoiceId: 'invoice-1' } });
  });
  it('serializes concurrent lifecycle claims and rate limits public quote identities', async () => {
    const state = env.IDEMPOTENCY.getByName('runtime-concurrent-checkout');
    expect((await state.begin('same-fingerprint')).state).toBe('new');
    expect((await state.begin('same-fingerprint')).state).toBe('processing');
    await state.release();
    expect((await state.begin('same-fingerprint')).state).toBe('resume');
    const limiter = env.IDEMPOTENCY.getByName('runtime-quote-limiter');
    for (let attempt = 0; attempt < 30; attempt += 1) expect(await limiter.attemptPublic(1000, 60000, 30)).toBe(true);
    expect(await limiter.attemptPublic(1000, 60000, 30)).toBe(false);
  });
  it('fails closed for catalog items with enabled customization until their modifiers are supported', async () => {
    const original = { ORDER_MODE: env.ORDER_MODE, SQUARE_ACCESS_TOKEN: env.SQUARE_ACCESS_TOKEN, SQUARE_API_VERSION: env.SQUARE_API_VERSION, SQUARE_PUBLIC_RETAIL_CHANNEL_ID: env.SQUARE_PUBLIC_RETAIL_CHANNEL_ID };
    Object.assign(env, { ORDER_MODE: 'production-enabled', SQUARE_ACCESS_TOKEN: 'test-only-token', SQUARE_API_VERSION: '2026-11-18', SQUARE_PUBLIC_RETAIL_CHANNEL_ID: 'CHANNEL' });
    const variation = { id: 'CUSTOM-BOX', item_variation_data: { name: 'Regular', channels: ['CHANNEL'], sellable: true, pricing_type: 'FIXED_PRICING', price_money: { amount: 2400 } } };
    const item = { id: 'CUSTOM-ITEM', item_data: { name: 'Build Your Own Cookie Box – 12 Pack', ecom_visibility: 'VISIBLE', channels: ['CHANNEL'], modifier_list_info: [{ modifier_list_id: 'REQUIRED-FLAVORS', enabled: true }], variations: [variation] } };
    vi.stubGlobal('fetch', async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/search-catalog-items')) return Response.json({ items: [item] });
      if (path.endsWith('/catalog/list')) return Response.json({ objects: [] });
      if (path.endsWith('/catalog/batch-retrieve')) return Response.json({ objects: [] });
      throw new Error(`unmocked ${path}`);
    });
    try {
      const catalog = await request('/geocon/api/catalog'); expect(catalog.status).toBe(200); const catalogBody = await catalog.json(); expect(catalogBody.items).toEqual([]);
      const quote = await request('/geocon/api/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ variationId: 'CUSTOM-BOX', quantity: 1 }], customer: { name: 'Test', email: 'test@example.test' }, deliveryDate: catalogBody.fulfillment.availableDates[0], deliveryLocation: 'GEOCON_MIRA_MESA', fulfillmentAcknowledged: true }) });
      expect(quote.status).toBe(400); expect((await quote.json()).error).toBe('unavailable_product');
    } finally { Object.assign(env, original); }
  });
  it('executes a production-enabled checkout once against mocked Square totals', async () => {
    const original = { ORDER_MODE: env.ORDER_MODE, SQUARE_ACCESS_TOKEN: env.SQUARE_ACCESS_TOKEN, SQUARE_API_VERSION: env.SQUARE_API_VERSION, SQUARE_LOCATION_ID: env.SQUARE_LOCATION_ID, SQUARE_PUBLIC_RETAIL_CHANNEL_ID: env.SQUARE_PUBLIC_RETAIL_CHANNEL_ID };
    Object.assign(env, { ORDER_MODE: 'production-enabled', SQUARE_ACCESS_TOKEN: 'test-only-token', SQUARE_API_VERSION: '2026-11-18', SQUARE_LOCATION_ID: 'LTEST', SQUARE_PUBLIC_RETAIL_CHANNEL_ID: 'CHANNEL' });
    const variation = { id: 'TESTVARIATION', item_variation_data: { name: '12 Pack', channels: ['CHANNEL'], sellable: true, pricing_type: 'FIXED_PRICING', price_money: { amount: 2400 } } };
    const item = { id: 'TESTITEM', item_data: { name: 'Test Cookies 12 Pack', ecom_visibility: 'VISIBLE', channels: ['CHANNEL'], variations: [variation] } };
    const amount = 2040;
    let orderWrites = 0;
    let imageBatchReads = 0;
    vi.stubGlobal('fetch', async (url, init = {}) => {
      const path = new URL(url).pathname; const body = init.body ? JSON.parse(init.body) : {};
      if (path.endsWith('/search-catalog-items')) return Response.json({ items: [item] });
      if (path.endsWith('/catalog/list')) return Response.json({ objects: [] });
      if (path.endsWith('/catalog/batch-retrieve')) { imageBatchReads += 1; expect(body.object_ids).toEqual(['ELIGIBLEIMAGE']); return Response.json({ objects: [{ id: 'ELIGIBLEIMAGE', type: 'IMAGE', image_data: { url: 'https://square-cdn.test/eligible.jpg' } }] }); }
      if (path.endsWith('/customers/search')) return Response.json({ customers: [] });
      if (path === '/v2/customers') return Response.json({ customer: { id: 'CUSTOMER' } });
      if (path === '/v2/orders') { orderWrites += 1; expect(body.order.pricing_options.auto_apply_discounts).toBe(false); expect(body.order.discounts).toMatchObject([{ name: 'GEOCON Exclusive', percentage: '15', scope: 'LINE_ITEM' }]); return Response.json({ order: { id: 'ORDER', total_money: { amount, currency: 'USD' } } }); }
      if (path === '/v2/invoices') { expect(body.invoice.payment_requests[0].due_date).toMatch(/^\d{4}-\d{2}-\d{2}$/); return Response.json({ invoice: { id: 'INVOICE', version: 1, payment_requests: [{ request_type: 'BALANCE', computed_amount_money: { amount, currency: 'USD' } }] } }); }
      if (path.endsWith('/publish')) return Response.json({ invoice: { id: 'INVOICE', public_url: 'https://square.test/pay/INVOICE', payment_requests: [{ request_type: 'BALANCE', computed_amount_money: { amount, currency: 'USD' } }] } });
      throw new Error(`unmocked ${path}`);
    });
    try {
      item.item_data.image_ids = ['ELIGIBLEIMAGE'];
      const catalog = await request('/geocon/api/catalog'); const catalogBody = await catalog.json(); const date = catalogBody.fulfillment.availableDates[0];
      expect(catalogBody.items[0].imageUrl).toBe('https://square-cdn.test/eligible.jpg'); expect(catalogBody.items[0].imageUrl).not.toContain('/geocon/api/image/'); expect(imageBatchReads).toBe(1);
      const input = { items: [{ variationId: 'TESTVARIATION', quantity: 1 }], customer: { name: 'Runtime Customer', email: 'runtime@example.test' }, deliveryDate: date, deliveryLocation: 'GEOCON_MIRA_MESA', fulfillmentAcknowledged: true };
      const quote = await request('/geocon/api/quote', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.20' }, body: JSON.stringify(input) });
      expect(quote.status).toBe(200); input.confirmedQuote = (await quote.json()).confirmation;
      const changed = await request('/geocon/api/orders', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'changed-quote-checkout-key', 'cf-connecting-ip': '198.51.100.21' }, body: JSON.stringify({ ...input, confirmedQuote: '0'.repeat(64) }) });
      expect(changed.status).toBe(400); expect(orderWrites).toBe(0);
      const privateImage = await request('/geocon/api/image/NOTELIGIBLEIMAGE');
      expect(privateImage.status).toBe(404);
      const options = { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'mocked-production-checkout-key', 'cf-connecting-ip': '198.51.100.20' }, body: JSON.stringify(input) };
      const [first, second] = await Promise.all([request('/geocon/api/orders', options), request('/geocon/api/orders', options)]);
      expect([first.status, second.status].sort()).toEqual([201, 202]);
      expect(await first.json()).toMatchObject({ paymentUrl: 'https://square.test/pay/INVOICE', quote: { totalCents: amount } });
    } finally { Object.assign(env, original); }
  });
});
