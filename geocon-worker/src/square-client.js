const baseUrl = (mode) => mode === 'sandbox' ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
const internalPrice = /\$\s*24\.99\s*DZ/i;
export function isPublicRetailVariation(item, variation, channel) {
  const itemData = item.item_data || {}; const data = variation.item_variation_data || {};
  const cookieProduct = /cookie|snickerdoodle/i.test(`${itemData.name || ''} ${itemData.description || ''}`);
  return Boolean(channel && cookieProduct && !item.is_deleted && !itemData.is_archived && itemData.ecom_visibility === 'VISIBLE' && itemData.channels?.includes(channel) && !variation.is_deleted && data.channels?.includes(channel) && data.sellable !== false && data.pricing_type === 'FIXED_PRICING' && Number.isSafeInteger(data.price_money?.amount) && data.price_money.amount > 0 && !internalPrice.test(data.name || ''));
}

export class SquareClient {
  constructor(env) { this.env = env; }
  async request(path, method = 'GET', body) {
    if (!this.env.SQUARE_ACCESS_TOKEN || !this.env.SQUARE_API_VERSION) throw new Error('square_credentials_not_configured');
    const response = await fetch(`${baseUrl(this.env.ORDER_MODE)}${path}`, { method, headers: { authorization: `Bearer ${this.env.SQUARE_ACCESS_TOKEN}`, 'square-version': this.env.SQUARE_API_VERSION, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const payload = await response.json();
    if (!response.ok) throw new Error(`square_${response.status}:${payload.errors?.[0]?.code || 'unknown'}`);
    return payload;
  }
  async catalog() {
    const items = []; let cursor;
    do {
      const page = await this.request('/v2/catalog/search-catalog-items', 'POST', { cursor, limit: 100, archived_state: 'ARCHIVED_STATE_NOT_ARCHIVED' });
      items.push(...(page.items || [])); cursor = page.cursor;
    } while (cursor);
    const channel = this.env.SQUARE_PUBLIC_RETAIL_CHANNEL_ID;
    return items.flatMap((item) => (item.item_data?.variations || []).map((variation) => {
      const modifiers = item.item_data.modifier_list_info || [];
      return { variationId: variation.id, itemId: item.id, name: item.item_data.name, variationName: variation.item_variation_data?.name || 'Standard', description: item.item_data.description || '', priceCents: variation.item_variation_data?.price_money?.amount, eligible: isPublicRetailVariation(item, variation, channel), available: isPublicRetailVariation(item, variation, channel), imageId: item.item_data.image_ids?.[0] || null, categories: item.item_data.categories || [], modifiers, requiresCustomization: modifiers.some((modifier) => modifier.enabled) };
    }));
  }
  async promotionObjects() {
    const objects = []; let cursor;
    do {
      const query = new URLSearchParams({ types: 'DISCOUNT,PRICING_RULE,PRODUCT_SET,TIME_PERIOD' }); if (cursor) query.set('cursor', cursor);
      const page = await this.request(`/v2/catalog/list?${query}`); objects.push(...(page.objects || [])); cursor = page.cursor;
    } while (cursor);
    return objects;
  }
  async locations() { return this.request('/v2/locations'); }
  async taxes() { return this.request('/v2/catalog/list?types=TAX'); }
  async inventory(variationIds) { return this.request('/v2/inventory/batch-retrieve-counts', 'POST', { catalog_object_ids: variationIds, location_ids: [this.env.SQUARE_LOCATION_ID] }); }
  async image(imageId) { return this.request(`/v2/catalog/object/${encodeURIComponent(imageId)}`); }
  async images(imageIds) {
    const uniqueIds = [...new Set(imageIds.filter((imageId) => typeof imageId === 'string' && imageId.length > 0))];
    const objects = [];
    for (let offset = 0; offset < uniqueIds.length; offset += 1000) {
      const response = await this.request('/v2/catalog/batch-retrieve', 'POST', { object_ids: uniqueIds.slice(offset, offset + 1000), include_related_objects: false });
      objects.push(...(response.objects || []));
    }
    return new Map(objects
      .filter((object) => object?.type === 'IMAGE' && !object.is_deleted && typeof object.image_data?.url === 'string' && /^https:\/\//.test(object.image_data.url))
      .map((object) => [object.id, object.image_data.url]));
  }
  async modifierLists(modifierListIds) {
    const uniqueIds = [...new Set(modifierListIds.filter((id) => typeof id === 'string' && id.length > 0))];
    const objects = [];
    for (let offset = 0; offset < uniqueIds.length; offset += 1000) {
      const response = await this.request('/v2/catalog/batch-retrieve', 'POST', { object_ids: uniqueIds.slice(offset, offset + 1000), include_related_objects: false });
      objects.push(...(response.objects || []));
    }
    return new Map(objects.filter((object) => object?.type === 'MODIFIER_LIST' && !object.is_deleted).map((object) => [object.id, object]));
  }
  async findOrCreateCustomer({ name, email, idempotencyKey }) {
    const found = await this.request('/v2/customers/search', 'POST', { query: { filter: { email_address: { exact: email } } }, limit: 1 });
    if (found.customers?.[0]) return found.customers[0];
    const [givenName, ...rest] = name.split(/\s+/);
    const created = await this.request('/v2/customers', 'POST', { idempotency_key: idempotencyKey, given_name: givenName, family_name: rest.join(' '), email_address: email, reference_id: 'GEOCON' });
    return created.customer;
  }
  async createOrder({ quote: value, customerId, idempotencyKey, referenceId, tax }) {
    const discounts = value.lines.map((line, index) => ({ uid: `discount-${index}`, name: line.label, percentage: String(line.discountBps / 100), scope: 'LINE_ITEM' }));
    return this.request('/v2/orders', 'POST', { idempotency_key: idempotencyKey, order: { location_id: this.env.SQUARE_LOCATION_ID, reference_id: referenceId, customer_id: customerId, line_items: value.lines.map((line, index) => ({ catalog_object_id: line.variationId, quantity: String(line.quantity), base_price_money: { amount: line.baseCents / line.quantity, currency: 'USD' }, modifiers: line.modifiers?.map((modifier) => ({ catalog_object_id: modifier.modifierId, quantity: String(modifier.quantity) })), applied_discounts: [{ discount_uid: discounts[index].uid }] })), discounts, taxes: tax ? [{ catalog_object_id: tax.squareTaxId, scope: 'ORDER' }] : [], pricing_options: { auto_apply_discounts: false, auto_apply_taxes: false } } });
  }
  async createInvoice({ orderId, customerId, deliveryDate, deliveryLocation, dueDate, idempotencyKey }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate || '')) throw new Error('invalid_invoice_due_date');
    return this.request('/v2/invoices', 'POST', { idempotency_key: idempotencyKey, invoice: { location_id: this.env.SQUARE_LOCATION_ID, order_id: orderId, primary_recipient: { customer_id: customerId }, delivery_method: 'EMAIL', accepted_payment_methods: { card: true }, title: 'GEOCON Employee Order', description: `Requested delivery: ${deliveryDate} to ${deliveryLocation}. Exclusive GEOCON office delivery; no residential or alternate locations. Production scheduling begins after payment; payment delay may require rescheduling.`, payment_requests: [{ request_type: 'BALANCE', due_date: dueDate, automatic_payment_source: 'NONE' }] } });
  }
  async publishInvoice({ invoiceId, version, idempotencyKey }) { return this.request(`/v2/invoices/${invoiceId}/publish`, 'POST', { version, idempotency_key: idempotencyKey }); }
  async invoice(invoiceId) { return this.request(`/v2/invoices/${invoiceId}`); }
}
