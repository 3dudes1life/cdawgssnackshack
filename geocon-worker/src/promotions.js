function localDateTime(now = Date.now(), timeZone = 'America/Los_Angeles') {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
  const value = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}T${value.hour}:${value.minute}:${value.second}`;
}

function active(rule, now) {
  const current = localDateTime(now);
  const start = rule.valid_from_date ? `${rule.valid_from_date}T${rule.valid_from_local_time || '00:00:00'}` : undefined;
  const end = rule.valid_until_date ? `${rule.valid_until_date}T${rule.valid_until_local_time || '23:59:59'}` : undefined;
  return (!start || current >= start) && (!end || current < end);
}

function productMatcher(productSet) {
  if (productSet?.all_products === true) return () => true;
  if (Array.isArray(productSet?.product_ids_any)) { const ids = new Set(productSet.product_ids_any); return (itemId) => ids.has(itemId); }
  return undefined;
}

function unsupportedRule(rule, discount, match) {
  if (!match || discount?.discount_type !== 'FIXED_PERCENTAGE' || !Number.isFinite(Number(discount.percentage)) || Number(discount.percentage) <= 0 || Number(discount.percentage) > 100 || rule.discount_target_scope !== 'LINE_ITEM') return true;
  if (rule.minimum_quantity_exact !== undefined) return true;
  if (rule.max_applications_per_attachment !== undefined && Number(rule.max_applications_per_attachment) !== 1) return true;
  if (rule.minimum_quantity !== undefined && (!Number.isSafeInteger(Number(rule.minimum_quantity)) || Number(rule.minimum_quantity) < 1)) return true;
  const allowed = new Set(['name', 'discount_id', 'match_products_id', 'valid_from_date', 'valid_from_local_time', 'valid_until_date', 'valid_until_local_time', 'application_mode', 'enabled_pricing_sources', 'discount_target_scope', 'minimum_order_subtotal_money', 'minimum_quantity', 'minimum_quantity_exact', 'max_applications_per_attachment', 'exclude_products_id', 'exclude_products_all', 'exclude_products_any']);
  return Object.keys(rule).some((key) => !allowed.has(key)) || Boolean(rule.exclude_products_id || rule.exclude_products_all || rule.exclude_products_any);
}

export function publicPromotionPolicy(objects = [], now = Date.now()) {
  const discounts = new Map(objects.filter((object) => object.type === 'DISCOUNT').map((object) => [object.id, object.discount_data]));
  const sets = new Map(objects.filter((object) => object.type === 'PRODUCT_SET').map((object) => [object.id, object.product_set_data]));
  const supported = []; const ambiguousMatchers = []; let ambiguousAll = false;
  for (const object of objects.filter((candidate) => candidate.type === 'PRICING_RULE')) {
    const rule = object.pricing_rule_data || {}; const discount = discounts.get(rule.discount_id); const match = productMatcher(sets.get(rule.match_products_id));
    if (rule.application_mode !== 'AUTOMATIC' || !rule.enabled_pricing_sources?.includes('SQUARE_ONLINE') || !active(rule, now)) continue;
    if (unsupportedRule(rule, discount, match)) { if (match) ambiguousMatchers.push(match); else ambiguousAll = true; continue; }
    supported.push({ id: object.id, discountId: rule.discount_id, name: discount.name || 'Public Sale', label: /holiday/i.test(discount.name || '') ? 'Holiday Sale' : 'Public Sale', discountBps: Math.round(Number(discount.percentage) * 100), match, minimumOrderCents: rule.minimum_order_subtotal_money?.amount || 0, minimumQuantity: Number(rule.minimum_quantity || rule.minimum_quantity_exact || 1), maxApplications: Number(rule.max_applications_per_attachment || 1) });
  }
  return { supported, ambiguousMatchers, ambiguousAll };
}

export function decorateCatalogWithPromotions(catalog, policy) {
  return catalog.map((item) => ({ ...item, publicPromotions: policy.supported.filter((promotion) => promotion.match(item.itemId)).map(({ match, ...promotion }) => promotion), ambiguousPromotion: policy.ambiguousAll || policy.ambiguousMatchers.some((match) => match(item.itemId)) }));
}

export function bestPublicPromotion(product, quantity, retailCents) {
  return (product.publicPromotions || []).filter((promotion) => quantity >= promotion.minimumQuantity && retailCents >= promotion.minimumOrderCents).sort((left, right) => right.discountBps - left.discountBps || left.id.localeCompare(right.id))[0];
}
