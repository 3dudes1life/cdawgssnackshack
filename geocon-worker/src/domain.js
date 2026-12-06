export const DISCOUNT_BPS = 1500;

export function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}

export function cents(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('invalid_cents');
  return value;
}

export function quote(items, catalog, discountBps = DISCOUNT_BPS, maxQuantityPerVariation = 50) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 40) throw new Error('invalid_items');
  const lines = items.map(({ variationId, quantity }) => {
    if (typeof variationId !== 'string' || !Number.isInteger(quantity) || quantity < 1 || quantity > maxQuantityPerVariation) throw new Error('invalid_line');
    const product = catalog.find((entry) => entry.variationId === variationId && entry.eligible && entry.available);
    if (!product) throw new Error('unavailable_product');
    const baseCents = cents(product.priceCents) * quantity;
    return { variationId, name: product.name, quantity, baseCents, discountCents: Math.round(baseCents * discountBps / 10000) };
  });
  const retailCents = lines.reduce((sum, line) => sum + line.baseCents, 0);
  const discountCents = lines.reduce((sum, line) => sum + line.discountCents, 0);
  return { lines, retailCents, discountCents, subtotalCents: retailCents - discountCents, shippingCents: 0, taxStatus: 'requires_square_tax_configuration' };
}

export function orderFingerprint(order) {
  return JSON.stringify(order);
}

export function validateOrderInput(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.items) || typeof value.customer?.name !== 'string' || typeof value.customer?.email !== 'string') throw new Error('invalid_order');
  if (value.customer.name.trim().length < 1 || value.customer.name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.customer.email)) throw new Error('invalid_customer');
  return { items: value.items, customer: { name: value.customer.name.trim(), email: value.customer.email.trim().toLowerCase() }, deliveryDate: value.deliveryDate, notes: typeof value.notes === 'string' ? value.notes.slice(0, 500) : '' };
}
