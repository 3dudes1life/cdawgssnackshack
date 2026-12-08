import { cookieCountFor, json, orderFingerprint, quote, quoteConfirmation, validateOrderInput } from './domain.js';
import { fixtureCatalog } from './fixtures.js';
import { SquareClient } from './square-client.js';
import { bestPublicPromotion, decorateCatalogWithPromotions, publicPromotionPolicy } from './promotions.js';
import eligibility from '../config/eligibility.json' with { type: 'json' };
import availability from '../config/availability.json' with { type: 'json' };
import taxPolicy from '../config/tax-policy.json' with { type: 'json' };
import partners from '../config/partners.json' with { type: 'json' };
import { DurableObject } from 'cloudflare:workers';
import { availableDeliveryDates, validateDeliveryDate } from './scheduling.js';

function allowed(request, env) { return new URL(request.url).origin === env.PUBLIC_ORIGIN || request.headers.get('origin') === env.PUBLIC_ORIGIN; }
function cors(request, env) { return allowed(request, env) ? { 'access-control-allow-origin': env.PUBLIC_ORIGIN, vary: 'Origin' } : {}; }
function idempotencyKey(request) { const key = request.headers.get('idempotency-key'); if (!key || key.length < 16 || key.length > 128) throw new Error('missing_idempotency_key'); return key; }
const encoder = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64 = (value) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
function accessRequired(env) { return env.GEOCON_ACCESS_REQUIRED === 'true'; }
async function sessionKey(env) { if (!env.GEOCON_ACCESS_SESSION_SECRET) throw new Error('access_secret_not_configured'); return crypto.subtle.importKey('raw', encoder.encode(env.GEOCON_ACCESS_SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']); }
async function issueSession(env) { const payload = b64(encoder.encode(JSON.stringify({ exp: Date.now() + Number(env.GEOCON_ACCESS_SESSION_TTL_MS || 28800000), nonce: crypto.randomUUID() }))); const signature = b64(new Uint8Array(await crypto.subtle.sign('HMAC', await sessionKey(env), encoder.encode(payload)))); return `${payload}.${signature}`; }
async function requireSession(request, env) { if (!accessRequired(env)) return; const token = request.headers.get('x-geocon-session'); const [payload, signature] = token?.split('.') || []; if (!payload || !signature || !(await crypto.subtle.verify('HMAC', await sessionKey(env), unb64(signature), encoder.encode(payload)))) throw new Error('employee_access_required'); const claims = JSON.parse(new TextDecoder().decode(unb64(payload))); if (!Number.isSafeInteger(claims.exp) || claims.exp <= Date.now()) throw new Error('employee_access_expired'); }
async function codeMatches(code, env) { if (typeof code !== 'string' || !env.GEOCON_ACCESS_CODE) return false; const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', encoder.encode(code)), crypto.subtle.digest('SHA-256', encoder.encode(env.GEOCON_ACCESS_CODE))]); const left = new Uint8Array(a); const right = new Uint8Array(b); let difference = left.length ^ right.length; for (let index = 0; index < Math.max(left.length, right.length); index += 1) difference |= (left[index] || 0) ^ (right[index] || 0); return difference === 0; }
async function squareReferenceId(key) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return `GEOCON:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 32)}`;
}
function customizationFor(item, modifierLists) {
  const assigned = (item.modifiers || []).filter((info) => info.enabled);
  if (!assigned.length) return undefined;
  const lists = assigned.map((info) => {
    const source = modifierLists.get(info.modifier_list_id)?.modifier_list_data;
    if (!source || source.modifier_type !== 'LIST' || !Array.isArray(source.modifiers)) return undefined;
    const overrides = new Map((info.modifier_overrides || []).map((override) => [override.modifier_id, override]));
    const options = source.modifiers.filter((modifier) => !modifier.is_deleted).map((modifier) => {
      const data = modifier.modifier_data || {}; const override = overrides.get(modifier.id) || {};
      return { modifierId: modifier.id, name: data.name, available: !data.hidden_online && !override.hidden_online, default: override.on_by_default ?? data.on_by_default ?? false, priceCents: override.price_money?.amount ?? data.price_money?.amount ?? 0 };
    }).filter((option) => option.available && typeof option.name === 'string' && Number.isSafeInteger(option.priceCents) && option.priceCents >= 0);
    const min = info.min_selected_modifiers >= 0 ? info.min_selected_modifiers : source.min_selected_modifiers;
    const max = info.max_selected_modifiers >= 0 ? info.max_selected_modifiers : source.max_selected_modifiers;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < min || !options.length) return undefined;
    return { modifierListId: info.modifier_list_id, name: source.name, min, max, allowQuantities: info.allow_quantities === 'NOT_SET' ? Boolean(source.allow_quantities) : info.allow_quantities === 'true' || info.allow_quantities === true, options };
  });
  return lists.some((list) => !list) ? undefined : { lists };
}
async function catalog(env, square = new SquareClient(env)) {
  const [all, promotionObjects] = env.ORDER_MODE === 'fixture' ? [fixtureCatalog, []] : await Promise.all([square.catalog(), square.promotionObjects()]);
  const modifierLists = env.ORDER_MODE === 'fixture' ? new Map() : await square.modifierLists(all.flatMap((item) => (item.modifiers || []).filter((info) => info.enabled).map((info) => info.modifier_list_id)));
  const promoted = decorateCatalogWithPromotions(all, publicPromotionPolicy(promotionObjects));
  return promoted.map((item) => {
    let cookieCount;
    try { cookieCount = cookieCountFor(item); } catch { cookieCount = undefined; }
    const customization = customizationFor(item, modifierLists);
    return { ...item, cookieCount, customization, eligible: env.ORDER_MODE === 'sandbox' ? true : item.eligible, available: item.available && cookieCount !== undefined && !item.ambiguousPromotion && (!item.requiresCustomization || Boolean(customization)), customizationBlocked: Boolean(item.requiresCustomization && !customization), seasonal: eligibility.featuredCollection.variationIds.includes(item.variationId) };
  });
}
function imageMetadataRequest(imageId) { return new Request(`https://geocon-image-metadata.internal/v1/${encodeURIComponent(imageId)}`); }
async function rememberImageUrls(urls) {
  await Promise.all([...urls].map(async ([imageId, imageUrl]) => {
    await caches.default.put(imageMetadataRequest(imageId), new Response(imageUrl, { headers: { 'cache-control': 'public, max-age=120', 'content-type': 'text/plain; charset=utf-8' } }));
  }));
}
async function authorizedImageUrls(square, inventory) {
  const imageIds = [...new Set(inventory.filter((item) => item.eligible && item.available && item.imageId).map((item) => item.imageId))];
  if (!imageIds.length) return new Map();
  const urls = await square.images(imageIds);
  await rememberImageUrls(urls);
  return urls;
}
async function cachedImageUrl(imageId) {
  const response = await caches.default.match(imageMetadataRequest(imageId));
  return response?.ok ? response.text() : undefined;
}
function taxForQuote() { return { mode: taxPolicy.active && taxPolicy.geoconTreatment === 'taxable' ? 'taxable' : 'exempt', rateBps: taxPolicy.taxableTestRateBps, approved: taxPolicy.active && taxPolicy.status === 'owner-approved-exempt-packaged-takeout' }; }
function approvedTax() { return taxPolicy.active && taxPolicy.geoconTreatment === 'taxable' ? taxPolicy : undefined; }
function quoted(input, inventory, partner) { return quote(input.items, inventory, Number(partner.discountBps || 1500), availability.maxQuantityPerVariation, availability.maxCookiesPerOrder, taxForQuote(), bestPublicPromotion); }
function partnerFor(pathname) {
  const slug = pathname.split('/')[1];
  return partners.partners.find((partner) => partner.slug === slug && partner.active);
}
function fulfillmentFor(partner) {
  const schedule = partner.fulfillment?.deliveryScheduling;
  if (!schedule) throw new Error('delivery_schedule_not_configured');
  return { ...schedule, availableDates: availableDeliveryDates(schedule) };
}
function requireExclusiveFulfillment(input, partner) { const location = partner.fulfillment?.exclusiveLocation; if (!location || input.deliveryLocation !== location.id || input.fulfillmentAcknowledged !== true) throw new Error('exclusive_delivery_acknowledgment_required'); return location; }
function clientAddress(request) { return (request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim(); }
function dueDateFrom(now = Date.now()) { return new Date(now + 7 * 86400000).toISOString().slice(0, 10); }
function squareAmount(value) { const amount = value?.amount; return Number.isSafeInteger(amount) ? amount : undefined; }
function invoiceAmount(invoice) { return squareAmount(invoice?.payment_requests?.find((request) => request.request_type === 'BALANCE')?.computed_amount_money); }

export class OrderIdempotency extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.ctx = ctx; }
  async begin(fingerprint, now = Date.now()) {
    const existing = await this.ctx.storage.get('record');
    if (existing && existing.fingerprint !== fingerprint) throw new Error('idempotency_key_reused');
    if (existing?.result) return { state: 'complete', result: existing.result };
    if (existing?.processingUntil > now) return { state: 'processing', record: existing };
    const record = { ...existing, fingerprint, createdAt: existing?.createdAt || now, processingUntil: now + 120000 };
    await this.ctx.storage.put('record', record);
    return { state: existing ? 'resume' : 'new', record };
  }
  async complete(result) { const record = await this.ctx.storage.get('record'); await this.ctx.storage.put('record', { ...record, result, processingUntil: undefined, completedAt: Date.now() }); }
  async release() { const record = await this.ctx.storage.get('record'); if (record && !record.result) await this.ctx.storage.put('record', { ...record, processingUntil: undefined, updatedAt: Date.now() }); }
  async update(fields) { const record = await this.ctx.storage.get('record'); await this.ctx.storage.put('record', { ...record, ...fields, updatedAt: Date.now() }); return await this.ctx.storage.get('record'); }
  async read() { return this.ctx.storage.get('record'); }
  async attemptAccess(now, windowMs, limit) { const record = await this.ctx.storage.get('access') || { startedAt: now, attempts: 0 }; const current = now - record.startedAt >= windowMs ? { startedAt: now, attempts: 0 } : record; if (current.attempts >= limit) return false; await this.ctx.storage.put('access', { ...current, attempts: current.attempts + 1 }); return true; }
  async attemptPublic(now, windowMs, limit) { return this.attemptAccess(now, windowMs, limit); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url); const headers = cors(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { headers: { ...headers, 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type,idempotency-key,x-geocon-session' } });
    const publicImage = request.method === 'GET' && /^\/geocon\/api\/image\/[A-Z0-9]+$/.test(url.pathname);
    if (!allowed(request, env) && !publicImage) return json(403, { error: 'origin_not_allowed' }, headers);
    try {
      const partner = partnerFor(url.pathname);
      if (!partner && url.pathname.startsWith('/geocon/api/')) return json(404, { error: 'partner_not_found' }, headers);
      if (request.method === 'POST' && url.pathname === '/geocon/api/access') {
        const client = clientAddress(request);
        if (!await env.IDEMPOTENCY.getByName(`access:${client}`).attemptAccess(Date.now(), 900000, 5)) return json(429, { error: 'access_rate_limited' }, headers);
        if (!await codeMatches((await request.json()).code, env)) return json(401, { error: 'access_code_invalid' }, headers);
        return json(200, { session: await issueSession(env), expiresInSeconds: Number(env.GEOCON_ACCESS_SESSION_TTL_MS || 28800000) / 1000 }, headers);
      }
      if (url.pathname.startsWith('/geocon/api/')) await requireSession(request, env);
      if (request.method === 'GET' && url.pathname === '/geocon/api/catalog') {
        const square = new SquareClient(env);
        const inventory = await catalog(env, square);
        const imageUrls = await authorizedImageUrls(square, inventory);
        const items = inventory.filter((item) => item.eligible && item.available).map((item) => ({ ...item, imageUrl: imageUrls.get(item.imageId) || null }));
        return json(200, { items, fulfillment: fulfillmentFor(partner), pricing: { partnerDiscountBps: Number(partner.discountBps || 1500), partnerLabel: `${partner.businessName} Exclusive` } }, { ...headers, 'cache-control': 'private, max-age=120, stale-while-revalidate=60' });
      }
      if (request.method === 'POST' && url.pathname === '/geocon/api/quote') {
        if (!await env.IDEMPOTENCY.getByName(`quote:${clientAddress(request)}`).attemptPublic(Date.now(), 60000, 30)) return json(429, { error: 'quote_rate_limited' }, headers);
        const input = validateOrderInput(await request.json()); input.deliveryDate = validateDeliveryDate(input.deliveryDate, fulfillmentFor(partner)); requireExclusiveFulfillment(input, partner);
        const value = quoted(input, await catalog(env), partner);
        value.fulfillment = { requestedDeliveryDate: input.deliveryDate, status: 'REQUESTED_NOT_GUARANTEED', schedulingBeginsAfterPayment: true };
        return json(200, { ...value, confirmation: await quoteConfirmation(input, value) }, headers);
      }
      if (request.method === 'POST' && url.pathname === '/geocon/api/orders') {
        if (!['sandbox', 'production-enabled'].includes(env.ORDER_MODE)) return json(403, { error: 'order_submission_disabled' }, headers);
        if (!await env.IDEMPOTENCY.getByName(`order-rate:${clientAddress(request)}`).attemptPublic(Date.now(), 900000, 5)) return json(429, { error: 'order_rate_limited' }, headers);
        const input = validateOrderInput(await request.json()); input.deliveryDate = validateDeliveryDate(input.deliveryDate, fulfillmentFor(partner)); const deliveryLocation = requireExclusiveFulfillment(input, partner); const key = idempotencyKey(request);
        if (availability.orderingPaused) return json(409, { error: 'ordering_paused' }, headers);
        const fingerprint = await orderFingerprint(input); const state = env.IDEMPOTENCY.getByName(`order:${key}`); const begun = await state.begin(fingerprint);
        if (begun.state === 'complete') return json(200, begun.result, headers);
        if (begun.state === 'processing') return json(202, { checkoutId: key, stage: 'PROCESSING' }, headers);
        let record = begun.record;
        try {
          if (begun.state === 'new') {
            const value = quoted(input, await catalog(env), partner);
            value.fulfillment = { requestedDeliveryDate: input.deliveryDate, status: 'REQUESTED_NOT_GUARANTEED', schedulingBeginsAfterPayment: true };
            if (input.confirmedQuote !== await quoteConfirmation(input, value)) throw new Error('quote_confirmation_required');
            if (!['taxable', 'exempt_packaged_takeout'].includes(value.taxStatus) && env.ORDER_MODE !== 'sandbox') throw new Error('square_tax_configuration_required');
            record = await state.update({ stage: 'QUOTE_CONFIRMED', quote: value, quoteConfirmation: input.confirmedQuote, invoiceDueDate: dueDateFrom(), deliveryLocation: deliveryLocation.label });
          }
          if (!record.quote || !record.quoteConfirmation || !record.invoiceDueDate) throw new Error('checkout_recovery_record_invalid');
          const square = new SquareClient(env);
          if (!record.customerId) {
            const customer = await square.findOrCreateCustomer({ ...input.customer, idempotencyKey: `${key}:customer` });
            record = await state.update({ stage: 'CUSTOMER_RESOLVED', customerId: customer.id });
          }
          if (!record.squareOrderId) {
            const order = await square.createOrder({ quote: record.quote, customerId: record.customerId, idempotencyKey: `${key}:order`, referenceId: await squareReferenceId(key), tax: approvedTax() });
            if (squareAmount(order.order?.total_money) !== record.quote.totalCents) throw new Error('square_order_total_mismatch');
            record = await state.update({ stage: 'ORDER_CREATED', squareOrderId: order.order.id, squareOrderTotalCents: record.quote.totalCents });
          }
          if (!record.squareInvoiceId) {
            const draft = await square.createInvoice({ orderId: record.squareOrderId, customerId: record.customerId, deliveryDate: record.quote.fulfillment.requestedDeliveryDate, deliveryLocation: record.deliveryLocation, dueDate: record.invoiceDueDate, idempotencyKey: `${key}:invoice` });
            if (invoiceAmount(draft.invoice) !== record.quote.totalCents) throw new Error('square_invoice_total_mismatch');
            record = await state.update({ stage: 'INVOICE_CREATED', squareInvoiceId: draft.invoice.id, invoiceVersion: draft.invoice.version, squareInvoiceTotalCents: record.quote.totalCents });
          }
          if (!record.paymentUrl) {
            const published = await square.publishInvoice({ invoiceId: record.squareInvoiceId, version: record.invoiceVersion, idempotencyKey: `${key}:publish` });
            if (invoiceAmount(published.invoice) !== record.quote.totalCents || !published.invoice.public_url) throw new Error('square_published_invoice_mismatch');
            record = await state.update({ stage: 'INVOICE_PUBLISHED', paymentUrl: published.invoice.public_url });
          }
          const result = { checkoutId: key, stage: 'AWAITING_PAYMENT', orderId: record.squareOrderId, invoiceId: record.squareInvoiceId, paymentUrl: record.paymentUrl, quote: record.quote };
          await state.complete(result);
          return json(201, result, headers);
        } catch (error) { await state.release(); throw error; }
      }
      if (request.method === 'GET' && url.pathname.startsWith('/geocon/api/orders/')) {
        if (env.ORDER_MODE === 'fixture') return json(403, { error: 'status_lookup_disabled' }, headers);
        const key = url.pathname.split('/').pop(); const supplied = request.headers.get('idempotency-key');
        if (supplied !== key) return json(403, { error: 'checkout_authorization_required' }, headers);
        const record = await env.IDEMPOTENCY.getByName(`order:${key}`).read();
        if (!record?.result) return json(404, { error: 'checkout_not_found' }, headers);
        const invoice = await new SquareClient(env).invoice(record.result.invoiceId);
        const paid = invoice.invoice.status === 'PAID';
        const requestedDeliveryDate = record.result.quote?.fulfillment?.requestedDeliveryDate;
        const deliveryStatus = paid ? (requestedDeliveryDate && availableDeliveryDates(fulfillmentFor(partner)).includes(requestedDeliveryDate) ? 'SCHEDULING_PENDING_CONFIRMATION' : 'RESCHEDULING_REQUIRED') : 'SCHEDULING_BEGINS_AFTER_PAYMENT';
        return json(200, { checkoutId: key, stage: paid ? 'PAID' : record.result.stage, paymentStatus: invoice.invoice.status, paymentUrl: paid ? undefined : invoice.invoice.public_url, orderId: record.result.orderId, requestedDeliveryDate, deliveryStatus }, headers);
      }
      if (request.method === 'GET' && /^\/geocon\/api\/image\/[A-Z0-9]+$/.test(url.pathname)) {
        const imageId = url.pathname.split('/').pop();
        let imageUrl = await cachedImageUrl(imageId);
        if (!imageUrl) {
          const square = new SquareClient(env);
          const inventory = await catalog(env, square);
          if (!inventory.some((item) => item.eligible && item.available && item.imageId === imageId)) return json(404, { error: 'catalog_image_not_found' }, headers);
          imageUrl = (await authorizedImageUrls(square, inventory)).get(imageId);
        }
        if (!imageUrl) return json(404, { error: 'catalog_image_not_found' }, headers);
        return Response.redirect(imageUrl, 302);
      }
      return json(404, { error: 'not_found' }, headers);
    } catch (error) {
      console.error(JSON.stringify({ message: 'geocon_request_failed', path: url.pathname, error: error instanceof Error ? error.message : 'unknown' }));
      const message = error instanceof Error ? error.message : 'invalid_request';
      return json(message.startsWith('employee_access') ? 401 : 400, { error: message }, headers);
    }
  }
};
