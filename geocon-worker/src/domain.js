export const DISCOUNT_BPS = 1500;

export function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}

export function cents(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('invalid_cents');
  return value;
}

export function cookieCountFor(product) {
  if (Number.isSafeInteger(product.cookieCount) && product.cookieCount > 0) return product.cookieCount;
  const source = `${product.name || ''} ${product.variationName || ''}`;
  const match = source.match(/(?:^|\D)(6|12|18|24)\s*(?:-\s*)?(?:pack|cookies?)(?:\D|$)/i);
  if (match) return Number(match[1]);
  if (/\b(?:xl|single)\b/i.test(source)) return 1;
  throw new Error('unverified_cookie_quantity');
}

export function quote(items, catalog, partnerDiscountBps = DISCOUNT_BPS, maxQuantityPerVariation = 50, maxCookiesPerOrder = Infinity, taxPolicy = {}, publicPromotionFor = () => undefined) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 40) throw new Error('invalid_items');
  const quantities = new Map();
  for (const { variationId, quantity } of items) {
    if (typeof variationId !== 'string' || !Number.isInteger(quantity) || quantity < 1) throw new Error('invalid_line');
    quantities.set(variationId, (quantities.get(variationId) || 0) + quantity);
  }
  const prepared = [...quantities].map(([variationId, quantity]) => {
    if (quantity > maxQuantityPerVariation) throw new Error('variation_quantity_exceeded');
    const product = catalog.find((entry) => entry.variationId === variationId && entry.eligible && entry.available);
    if (!product) throw new Error('unavailable_product');
    const baseCents = cents(product.priceCents) * quantity;
    return { variationId, name: product.name, quantity, product, cookieCount: cookieCountFor(product) * quantity, baseCents };
  });
  const retailCents = prepared.reduce((sum, line) => sum + line.baseCents, 0);
  const lines = prepared.map(({ product, ...line }) => {
    const publicPromotion = publicPromotionFor(product, line.quantity, retailCents);
    const selected = publicPromotion && publicPromotion.discountBps >= partnerDiscountBps ? { discountBps: publicPromotion.discountBps, label: publicPromotion.label, source: 'public_promotion', promotionId: publicPromotion.id, promotionName: publicPromotion.name } : { discountBps: partnerDiscountBps, label: 'GEOCON Partner Savings', source: 'partner' };
    return { ...line, ...selected, discountCents: Math.round(line.baseCents * selected.discountBps / 10000) };
  });
  const discountCents = lines.reduce((sum, line) => sum + line.discountCents, 0);
  const cookieCount = lines.reduce((sum, line) => sum + line.cookieCount, 0);
  if (cookieCount > maxCookiesPerOrder) throw new Error('cookie_capacity_exceeded');
  const subtotalCents = retailCents - discountCents;
  const taxable = taxPolicy.mode === 'taxable';
  const taxCents = taxable ? Math.round(subtotalCents * Number(taxPolicy.rateBps || 0) / 10000) : 0;
  const appliedDiscounts = [...new Map(lines.map((line) => [line.label, { label: line.label, source: line.source, discountBps: line.discountBps, discountCents: 0 }])).values()];
  for (const line of lines) appliedDiscounts.find((discount) => discount.label === line.label).discountCents += line.discountCents;
  return { lines, appliedDiscounts, cookieCount, retailCents, discountCents, subtotalCents, taxCents, totalCents: subtotalCents + taxCents, shippingCents: 0, taxStatus: taxable ? 'taxable' : taxPolicy.approved ? 'exempt_packaged_takeout' : 'tax_policy_not_approved' };
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function quoteConfirmation(input, value) {
  return sha256({ version: 2, items: value.lines.map(({ variationId, quantity, baseCents, discountCents, cookieCount, discountBps, label, source, promotionId }) => ({ variationId, quantity, baseCents, discountCents, cookieCount, discountBps, label, source, promotionId })).sort((a, b) => a.variationId.localeCompare(b.variationId)), retailCents: value.retailCents, discountCents: value.discountCents, subtotalCents: value.subtotalCents, taxCents: value.taxCents, totalCents: value.totalCents, shippingCents: value.shippingCents, taxStatus: value.taxStatus, deliveryDate: input.deliveryDate, deliveryLocation: input.deliveryLocation });
}

export async function orderFingerprint(order) {
  return sha256({ version: 1, order });
}

export function validateOrderInput(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.items) || typeof value.customer?.name !== 'string' || typeof value.customer?.email !== 'string') throw new Error('invalid_order');
  if (value.customer.name.trim().length < 1 || value.customer.name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.customer.email)) throw new Error('invalid_customer');
  if (value.confirmedQuote !== undefined && (typeof value.confirmedQuote !== 'string' || !/^[a-f0-9]{64}$/.test(value.confirmedQuote))) throw new Error('invalid_confirmed_quote');
  return { items: value.items, customer: { name: value.customer.name.trim(), email: value.customer.email.trim().toLowerCase() }, deliveryDate: value.deliveryDate, deliveryLocation: value.deliveryLocation, fulfillmentAcknowledged: value.fulfillmentAcknowledged, notes: typeof value.notes === 'string' ? value.notes.slice(0, 500) : '', confirmedQuote: value.confirmedQuote };
}
