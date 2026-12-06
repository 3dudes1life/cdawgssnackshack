import { json, orderFingerprint, quote, validateOrderInput } from './domain.js';
import { fixtureCatalog } from './fixtures.js';
import { SquareClient } from './square-client.js';
import eligibility from '../config/eligibility.json' with { type: 'json' };
import partners from '../config/partners.json' with { type: 'json' };
import { DurableObject } from 'cloudflare:workers';

function allowed(request, env) { return new URL(request.url).origin === env.PUBLIC_ORIGIN || request.headers.get('origin') === env.PUBLIC_ORIGIN; }
function cors(request, env) { return allowed(request, env) ? { 'access-control-allow-origin': env.PUBLIC_ORIGIN, vary: 'Origin' } : {}; }
function idempotencyKey(request) { const key = request.headers.get('idempotency-key'); if (!key || key.length < 16 || key.length > 128) throw new Error('missing_idempotency_key'); return key; }
async function catalog(env) {
  const all = env.ORDER_MODE === 'fixture' ? fixtureCatalog : await new SquareClient(env).catalog();
  const approved = new Set(eligibility.eligibleVariationIds);
  return all.map((item) => ({ ...item, eligible: env.ORDER_MODE === 'sandbox' ? true : env.ORDER_MODE === 'fixture' ? item.eligible : approved.has(item.variationId), seasonal: eligibility.featuredCollection.variationIds.includes(item.variationId) }));
}
function partnerFor(pathname) {
  const slug = pathname.split('/')[1];
  return partners.partners.find((partner) => partner.slug === slug && partner.active);
}

export class OrderIdempotency extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.ctx = ctx; }
  async begin(fingerprint) {
    const existing = await this.ctx.storage.get('record');
    if (existing && existing.fingerprint !== fingerprint) throw new Error('idempotency_key_reused');
    if (existing?.result) return { state: 'complete', result: existing.result };
    if (existing) return { state: 'in_progress' };
    await this.ctx.storage.put('record', { fingerprint, createdAt: Date.now() });
    return { state: 'new' };
  }
  async complete(result) { const record = await this.ctx.storage.get('record'); await this.ctx.storage.put('record', { ...record, result, completedAt: Date.now() }); }
  async update(fields) { const record = await this.ctx.storage.get('record'); await this.ctx.storage.put('record', { ...record, ...fields, updatedAt: Date.now() }); return await this.ctx.storage.get('record'); }
  async read() { return this.ctx.storage.get('record'); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url); const headers = cors(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { headers: { ...headers, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type,idempotency-key' } });
    if (!allowed(request, env)) return json(403, { error: 'origin_not_allowed' }, headers);
    try {
      const partner = partnerFor(url.pathname);
      if (!partner && url.pathname.startsWith('/geocon/api/')) return json(404, { error: 'partner_not_found' }, headers);
      if (request.method === 'GET' && url.pathname === '/geocon/api/catalog') {
        const items = (await catalog(env)).filter((item) => item.eligible && item.available);
        return json(200, { items }, { ...headers, 'cache-control': 'private, max-age=60' });
      }
      if (request.method === 'POST' && url.pathname === '/geocon/api/quote') {
        const input = validateOrderInput(await request.json());
        return json(200, quote(input.items, await catalog(env), Number(env.GEOCON_DISCOUNT_BPS || 1500)), headers);
      }
      if (request.method === 'POST' && url.pathname === '/geocon/api/orders') {
        if (env.ORDER_MODE !== 'sandbox') return json(403, { error: 'order_submission_disabled' }, headers);
        const input = validateOrderInput(await request.json()); const key = idempotencyKey(request);
        const value = quote(input.items, await catalog(env), Number(env.GEOCON_DISCOUNT_BPS || 1500));
        if (value.taxStatus !== 'configured' && env.ORDER_MODE !== 'sandbox') return json(409, { error: 'square_tax_configuration_required', quote: value }, headers);
        const fingerprint = orderFingerprint(input); const state = env.IDEMPOTENCY.getByName(`order:${key}`); const begun = await state.begin(fingerprint);
        if (begun.state === 'complete') return json(200, begun.result, headers);
        if (begun.state === 'in_progress') return json(409, { error: 'order_in_progress' }, headers);
        await state.update({ stage: 'QUOTE_VALIDATED', quote: value });
        const square = new SquareClient(env);
        const customer = await square.findOrCreateCustomer({ ...input.customer, idempotencyKey: `${key}:customer` });
        await state.update({ stage: 'CUSTOMER_RESOLVED', customerId: customer.id });
        const order = await square.createOrder({ quote: value, customerId: customer.id, idempotencyKey: `${key}:order`, referenceId: `GEOCON:${key}` });
        await state.update({ stage: 'ORDER_CREATED', squareOrderId: order.order.id });
        const draft = await square.createInvoice({ orderId: order.order.id, customerId: customer.id, idempotencyKey: `${key}:invoice` });
        await state.update({ stage: 'INVOICE_CREATED', squareInvoiceId: draft.invoice.id, invoiceVersion: draft.invoice.version });
        const published = await square.publishInvoice({ invoiceId: draft.invoice.id, version: draft.invoice.version, idempotencyKey: `${key}:publish` });
        const result = { checkoutId: key, stage: 'AWAITING_PAYMENT', orderId: order.order.id, invoiceId: published.invoice.id, paymentUrl: published.invoice.public_url, quote: value };
        await state.complete(result);
        return json(201, result, headers);
      }
      if (request.method === 'GET' && url.pathname.startsWith('/geocon/api/orders/')) {
        if (env.ORDER_MODE !== 'sandbox') return json(403, { error: 'status_lookup_disabled' }, headers);
        const key = url.pathname.split('/').pop(); const supplied = request.headers.get('idempotency-key');
        if (supplied !== key) return json(403, { error: 'checkout_authorization_required' }, headers);
        const record = await env.IDEMPOTENCY.getByName(`order:${key}`).read();
        if (!record?.result) return json(404, { error: 'checkout_not_found' }, headers);
        const invoice = await new SquareClient(env).invoice(record.result.invoiceId);
        const paid = invoice.invoice.status === 'PAID';
        return json(200, { checkoutId: key, stage: paid ? 'PAID' : record.result.stage, paymentStatus: invoice.invoice.status, paymentUrl: paid ? undefined : invoice.invoice.public_url, orderId: record.result.orderId }, headers);
      }
      return json(404, { error: 'not_found' }, headers);
    } catch (error) {
      console.error(JSON.stringify({ message: 'geocon_request_failed', path: url.pathname, error: error instanceof Error ? error.message : 'unknown' }));
      return json(400, { error: error instanceof Error ? error.message : 'invalid_request' }, headers);
    }
  }
};
