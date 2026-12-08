const API_ORIGIN = location.hostname === '127.0.0.1' ? 'http://127.0.0.1:8791' : 'https://api.cdawgssnackshack.com';
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const CART_KEY = 'cdawgs-geocon-cart-v1';
const CHECKOUT_KEY = 'cdawgs-geocon-checkout';
const DRAFT_KEY = 'cdawgs-geocon-checkout-draft';
const cart = new Map();
const choices = new Map();
const quantities = new Map();
const customizations = new Map();
let catalogItems = [];
let groups = [];
let catalogReady = false;
let unresolvedCheckout = false;
let pendingCheckout;
let quoteTimer;
let partnerPricing = { discountBps: 1500, label: 'GEOCON Exclusive' };

const $ = (selector) => document.querySelector(selector);
const catalog = $('#catalog');
const seasonalCatalog = $('#seasonal-catalog');
const status = $('#catalog-status');
const deliveryDate = $('#delivery-date');
const cartItems = $('#cart-items');
const cartEmpty = $('#cart-empty');
const cartDrawer = $('#cart-drawer');
const drawerBackdrop = $('#drawer-backdrop');
const cartTrigger = $('#cart-trigger');
const checkoutDialog = $('#checkout-dialog');
const checkoutForm = $('#checkout-form');
const checkoutStart = $('#checkout-start');
const checkoutButton = $('#checkout');
const resumePayment = $('#resume-payment');
const toast = $('#toast');
const IMAGE_PLACEHOLDER = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 800 600%22 role=%22img%22 aria-label=%22Product photograph temporarily unavailable%22%3E%3Crect width=%22800%22 height=%22600%22 fill=%22%23e7f0ed%22/%3E%3Cpath d=%22M310 340c32-110 148-150 220-75 45 47 26 133-44 154-85 26-199-1-176-79Z%22 fill=%22%23d85c4a%22 opacity=%22.22%22/%3E%3Ctext x=%22400%22 y=%22350%22 text-anchor=%22middle%22 font-family=%22system-ui,sans-serif%22 font-size=%2227%22 fill=%22%23155d6f%22%3EPhoto loading shortly%3C/text%3E%3C/svg%3E';

function announce(message) {
  toast.textContent = message;
  toast.classList.add('show');
  window.clearTimeout(announce.timeout);
  announce.timeout = window.setTimeout(() => toast.classList.remove('show'), 4200);
}
function apiFetch(path, options = {}) { return fetch(`${API_ORIGIN}${path}`, { ...options, headers: { ...(options.headers || {}) } }); }
async function jsonResponse(response) { try { return { ok: response.ok, body: await response.json() }; } catch { return { ok: response.ok, body: {} }; } }
function safeImage(url) { try { const parsed = new URL(url, window.location.origin); return parsed.protocol === 'https:' || parsed.origin === window.location.origin ? parsed.href : ''; } catch { return ''; } }
function loadProductImage(image, url, name, priority = false) {
  const source = safeImage(url); let retried = false;
  image.loading = priority ? 'eager' : 'lazy'; image.decoding = 'async';
  if ('fetchPriority' in image) image.fetchPriority = priority ? 'high' : 'low';
  image.addEventListener('error', () => {
    if (source && !retried) { retried = true; image.removeAttribute('src'); window.setTimeout(() => { image.src = source; }, 180); return; }
    image.src = IMAGE_PLACEHOLDER; image.alt = `${name} photograph temporarily unavailable`; image.classList.add('image-unavailable');
  });
  image.src = source || IMAGE_PLACEHOLDER;
}
function displayPrice(item) {
  const retail = Number(item.priceCents) || 0;
  const publicPromotion = (item.publicPromotions || []).filter((promotion) => Number(promotion.minimumQuantity || 1) <= 1 && Number(promotion.minimumOrderCents || 0) <= retail).sort((left, right) => Number(right.discountBps || 0) - Number(left.discountBps || 0))[0];
  const partnerBps = Number(partnerPricing.discountBps || 0); const usesPublicPromotion = Number(publicPromotion?.discountBps || 0) > partnerBps;
  const bps = usesPublicPromotion ? Number(publicPromotion.discountBps) : partnerBps;
  const discount = Math.round(retail * bps / 10000);
  return { retail, discount, total: retail - discount, label: usesPublicPromotion ? publicPromotion.label : partnerPricing.label };
}
function groupCatalog(items) {
  const collected = new Map();
  for (const item of items.filter((candidate) => candidate?.variationId && Number.isInteger(candidate.priceCents) && candidate.available !== false && candidate.eligible !== false)) {
    const id = item.itemId || item.variationId;
    const group = collected.get(id) || { id, name: item.name || item.variationName || 'Cookie selection', description: item.description || '', imageUrl: item.imageUrl, seasonal: false, variations: [] };
    group.variations.push(item); group.seasonal ||= Boolean(item.seasonal); group.imageUrl ||= item.imageUrl; group.description ||= item.description || ''; collected.set(id, group);
  }
  return [...collected.values()].map((group) => ({ ...group, variations: group.variations.sort((left, right) => left.priceCents - right.priceCents || left.variationName.localeCompare(right.variationName)) })).sort((left, right) => left.name.localeCompare(right.name));
}
function shortDescription(description) { const clean = String(description || '').replace(/\s+/g, ' ').trim(); if (!clean) return 'Freshly made for your GEOCON office cookie day.'; const first = clean.split(/(?<=[.!?])\s/)[0]; return first.length > 118 ? `${first.slice(0, 115)}…` : first; }
function displayProductName(name) { return String(name || '').replace(/^Christmas Cookie Box\s*\|\s*12 or 24 (?:Assorted )?Cookies\s*\|\s{0,}/i, 'Christmas Cookie Box · '); }
function modifierKey(modifiers = []) { return modifiers.map((modifier) => `${modifier.modifierId}:${modifier.quantity}`).sort().join(','); }
function lineKey(item, unique = false) { return `${item.variationId}|${modifierKey(item.modifiers)}${unique ? `|${crypto.randomUUID()}` : ''}`; }
function savedCart() { try { return JSON.parse(localStorage.getItem(CART_KEY) || '[]'); } catch { return []; } }
function saveCart() { localStorage.setItem(CART_KEY, JSON.stringify([...cart.values()].map(({ lineKey: key, variationId, quantity, modifiers }) => ({ lineKey: key, variationId, quantity, modifiers: modifiers || [] })))); }
function lineTotal(item) { return item.priceCents * item.quantity; }
function lineSummary(item) { const selections = item.modifiers?.length ? ` · ${item.modifiers.map((modifier) => `${modifier.quantity} ${modifier.name}`).join(', ')}` : ''; return `${item.quantity} × ${item.name} · ${item.variationName}${selections}`; }
function setQuoteTotals(quote) {
  const labels = [...new Set((quote.appliedDiscounts || []).map((discount) => discount.label).filter(Boolean))]; const label = labels.length === 1 ? labels[0] : 'Best available price';
  $('#retail-total').textContent = currency.format(quote.retailCents / 100); $('#savings-label').textContent = label; $('#savings-total').textContent = `−${currency.format(quote.discountCents / 100)}`; $('#tax-total').textContent = currency.format(quote.taxCents / 100); $('#order-total').textContent = currency.format(quote.totalCents / 100);
  $('#checkout-retail').textContent = currency.format(quote.retailCents / 100); $('#checkout-savings').textContent = `−${currency.format(quote.discountCents / 100)}`; $('#checkout-tax').textContent = currency.format(quote.taxCents / 100); $('#checkout-total').textContent = currency.format(quote.totalCents / 100);
  checkoutButton.textContent = `Continue to Square — ${currency.format(quote.totalCents / 100)}`;
}
function updateCart() {
  const lines = [...cart.values()]; const retail = lines.reduce((sum, item) => sum + lineTotal(item), 0); const count = lines.reduce((sum, item) => sum + item.quantity, 0);
  $('#cart-count').textContent = String(count); cartEmpty.hidden = Boolean(lines.length); cartItems.hidden = !lines.length; checkoutStart.disabled = unresolvedCheckout || !catalogReady || !lines.length; checkoutButton.disabled = unresolvedCheckout || !catalogReady || !lines.length;
  if (!pendingCheckout?.quote) {
    $('#retail-total').textContent = lines.length ? currency.format(retail / 100) : '—'; $('#savings-label').textContent = 'Best available price'; $('#savings-total').textContent = lines.length ? 'Confirmed in checkout' : '—'; $('#tax-total').textContent = lines.length ? 'Confirmed in checkout' : '—'; $('#order-total').textContent = lines.length ? 'Confirmed in checkout' : '—';
    $('#checkout-retail').textContent = lines.length ? currency.format(retail / 100) : '—'; $('#checkout-savings').textContent = lines.length ? 'Confirmed in checkout' : '—'; $('#checkout-tax').textContent = lines.length ? 'Confirmed in checkout' : '—'; $('#checkout-total').textContent = lines.length ? 'Confirmed in checkout' : '—'; checkoutButton.textContent = 'Continue to Square';
  }
  cartItems.replaceChildren(...lines.map(cartLine)); $('#checkout-summary-items').replaceChildren(...lines.map((item) => { const line = document.createElement('li'); const name = document.createElement('span'); name.textContent = lineSummary(item); const price = document.createElement('span'); price.textContent = currency.format(lineTotal(item) / 100); line.append(name, price); return line; })); saveCart();
}
function quantityControl(quantity, onChange, label) {
  const control = document.createElement('div'); control.className = 'quantity-stepper'; control.setAttribute('aria-label', label);
  const less = document.createElement('button'); less.type = 'button'; less.textContent = '−'; less.setAttribute('aria-label', `Decrease ${label}`);
  const output = document.createElement('output'); output.textContent = String(quantity);
  const more = document.createElement('button'); more.type = 'button'; more.textContent = '+'; more.setAttribute('aria-label', `Increase ${label}`);
  less.addEventListener('click', () => onChange(Math.max(1, quantity - 1))); more.addEventListener('click', () => onChange(Math.min(50, quantity + 1))); control.append(less, output, more); return control;
}
function cartLine(item) {
  const line = document.createElement('li'); line.className = 'cart-line'; const image = document.createElement('img'); image.alt = ''; loadProductImage(image, item.imageUrl, item.name);
  const body = document.createElement('div'); const title = document.createElement('h3'); title.textContent = item.name; const variation = document.createElement('p'); variation.textContent = item.variationName; const price = document.createElement('p'); price.className = 'line-price'; price.textContent = currency.format(lineTotal(item) / 100);
  const selections = item.modifiers?.length ? document.createElement('p') : undefined; if (selections) selections.textContent = item.modifiers.map((modifier) => `${modifier.quantity} × ${modifier.name}`).join(', ');
  if (selections) body.append(selections); if (!item.customization) body.append(quantityControl(item.quantity, (quantity) => { cart.set(item.lineKey, { ...item, quantity }); pendingCheckout = undefined; updateCart(); queueQuote(); }, item.name));
  const remove = document.createElement('button'); remove.className = 'remove-line'; remove.type = 'button'; remove.textContent = item.customization ? 'Edit or remove' : 'Remove'; remove.addEventListener('click', () => { cart.delete(item.lineKey); pendingCheckout = undefined; updateCart(); queueQuote(); });
  line.append(image, body, remove); return line;
}
function productCard(group, priority = false) {
  const selectedId = choices.get(group.id) || group.variations[0].variationId; const selected = group.variations.find((item) => item.variationId === selectedId) || group.variations[0]; const quantity = quantities.get(group.id) || 1; const pricing = displayPrice(selected);
  const card = document.createElement('article'); card.className = 'product'; const imageArea = document.createElement('div'); imageArea.className = 'product-image'; const image = document.createElement('img'); image.alt = group.name; loadProductImage(image, selected.imageUrl || group.imageUrl, group.name, priority); imageArea.append(image);
  if (group.seasonal) { const chip = document.createElement('span'); chip.className = 'seasonal-chip'; chip.textContent = 'Holiday selection'; imageArea.append(chip); }
  const body = document.createElement('div'); body.className = 'product-body'; const title = document.createElement('h3'); title.textContent = displayProductName(group.name); const description = document.createElement('p'); description.className = 'product-description'; description.textContent = shortDescription(group.description);
  const options = document.createElement('div'); options.className = 'pack-options'; options.setAttribute('aria-label', `${group.name} pack options`);
  for (const variation of group.variations) { const option = document.createElement('button'); option.type = 'button'; option.className = 'pack-option'; option.textContent = variation.variationName; option.setAttribute('aria-pressed', String(variation.variationId === selected.variationId)); option.addEventListener('click', () => { choices.set(group.id, variation.variationId); renderGroups(); }); options.append(option); }
  const price = document.createElement('div'); price.className = 'price-row'; const current = document.createElement('span'); current.className = 'current-price'; current.textContent = currency.format(pricing.total / 100); const retail = document.createElement('span'); retail.className = 'retail-price'; retail.textContent = currency.format(pricing.retail / 100); const savings = document.createElement('span'); savings.className = 'savings-copy'; savings.textContent = `${pricing.label} · Save ${currency.format(pricing.discount / 100)}`; price.append(current, retail, savings);
  const actions = document.createElement('div'); actions.className = 'product-actions';
  if (selected.customization) {
    const selectedModifiers = customizations.get(group.id) || new Map(); const builder = document.createElement('div'); builder.className = 'cookie-builder';
    for (const list of selected.customization.lists) { const heading = document.createElement('p'); heading.className = 'builder-heading'; const chosen = [...selectedModifiers.values()].filter((modifier) => modifier.modifierListId === list.modifierListId).reduce((sum, modifier) => sum + modifier.quantity, 0); heading.textContent = `${list.name}: ${chosen}/${list.max} selected`; builder.append(heading); const optionsList = document.createElement('div'); optionsList.className = 'builder-options'; for (const option of list.options) { const current = selectedModifiers.get(option.modifierId)?.quantity || 0; const row = document.createElement('div'); row.className = 'builder-option'; const label = document.createElement('span'); label.textContent = option.name; const less = document.createElement('button'); less.type = 'button'; less.textContent = '−'; less.disabled = !current; const count = document.createElement('output'); count.textContent = String(current); const more = document.createElement('button'); more.type = 'button'; more.textContent = '+'; more.disabled = chosen >= list.max; const set = (nextQuantity) => { const next = new Map(selectedModifiers); if (nextQuantity < 1) next.delete(option.modifierId); else next.set(option.modifierId, { ...option, quantity: nextQuantity, modifierListId: list.modifierListId }); customizations.set(group.id, next); renderGroups(); }; less.addEventListener('click', () => set(current - 1)); more.addEventListener('click', () => set(current + 1)); row.append(label, less, count, more); optionsList.append(row); } builder.append(optionsList); } body.append(builder);
    const add = document.createElement('button'); add.type = 'button'; add.className = 'button button-primary'; const modifiers = [...selectedModifiers.values()]; const valid = selected.customization.lists.every((list) => { const count = modifiers.filter((modifier) => modifier.modifierListId === list.modifierListId).reduce((sum, modifier) => sum + modifier.quantity, 0); return count >= list.min && count <= list.max; }); add.textContent = 'Customize your box'; add.disabled = !valid; add.addEventListener('click', () => { const item = { ...selected, quantity: 1, modifiers, customization: true }; item.lineKey = lineKey(item, true); cart.set(item.lineKey, item); pendingCheckout = undefined; updateCart(); queueQuote(); announce(`${group.name} added with your cookie selections.`); }); actions.append(add);
  } else { actions.append(quantityControl(quantity, (next) => { quantities.set(group.id, next); renderGroups(); }, `${group.name} quantity`)); const add = document.createElement('button'); add.type = 'button'; add.className = 'button button-primary'; add.textContent = 'Add to cart'; add.addEventListener('click', () => { const key = lineKey(selected); const existing = cart.get(key) || { ...selected, lineKey: key, quantity: 0, modifiers: [] }; cart.set(key, { ...existing, quantity: Math.min(50, existing.quantity + quantity) }); pendingCheckout = undefined; updateCart(); queueQuote(); announce(`${group.name} added to your cart.`); }); actions.append(add); }
  const details = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = 'Product details & allergens'; const raw = document.createElement('p'); raw.textContent = `Square catalog name: ${group.name}\n\n${group.description || 'See the Snack Shack for ingredient and allergen details.'}`; details.append(summary, raw);
  body.append(title, description, options, price, actions, details); card.append(imageArea, body); return card;
}
function renderGroups() {
  const seasonal = groups.filter((group) => group.seasonal); const everyday = groups.filter((group) => !group.seasonal);
  seasonalCatalog.replaceChildren(...seasonal.map((group, index) => productCard(group, index === 0))); catalog.replaceChildren(...(everyday.length ? everyday.map((group) => productCard(group)) : [emptyCatalog('No everyday selections are available right now. Please check back soon.')])); $('#holiday').hidden = !seasonal.length;
}
function emptyCatalog(message) { const empty = document.createElement('div'); empty.className = 'catalog-empty'; empty.textContent = message; return empty; }
function renderUnavailable() { catalogReady = false; updateCart(); status.textContent = 'We could not verify the approved Square catalog. Please retry in a moment.'; catalog.replaceChildren(emptyCatalog('The menu is temporarily unavailable. Refresh to retry; no account or access code is needed.')); seasonalCatalog.replaceChildren(); $('#holiday').hidden = true; }
function renderDeliveryDates(fulfillment) {
  const dates = Array.isArray(fulfillment?.availableDates) ? fulfillment.availableDates : []; const formatter = new Intl.DateTimeFormat('en-US', { timeZone: fulfillment?.timeZone || 'America/Los_Angeles', weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
  deliveryDate.replaceChildren(new Option('Choose an available weekday', ''), ...dates.map((date) => new Option(formatter.format(new Date(`${date}T12:00:00Z`)), date))); deliveryDate.disabled = !dates.length;
}
async function loadCatalog() {
  try {
    const { ok, body } = await apiFetch('/geocon/api/catalog', { headers: { Accept: 'application/json' } }).then(jsonResponse); if (!ok || !Array.isArray(body.items)) throw new Error(body.error || 'catalog_unavailable');
    catalogItems = body.items; partnerPricing = { discountBps: Number(body.pricing?.partnerDiscountBps || 1500), label: body.pricing?.partnerLabel || 'GEOCON Exclusive' }; groups = groupCatalog(body.items); if (!groups.length) throw new Error('catalog_empty');
    const saved = savedCart(); for (const line of saved) { const item = catalogItems.find((candidate) => candidate.variationId === line.variationId); if (item) { const cartItem = { ...item, lineKey: line.lineKey || lineKey({ ...item, modifiers: line.modifiers || [] }), quantity: line.quantity, modifiers: line.modifiers || [], customization: Boolean(line.modifiers?.length) }; cart.set(cartItem.lineKey, cartItem); } }
    catalogReady = true; status.textContent = 'Today’s verified GEOCON menu'; renderDeliveryDates(body.fulfillment); renderGroups(); updateCart();
  } catch { renderUnavailable(); }
}
function openCart() { cartDrawer.classList.add('open'); cartDrawer.setAttribute('aria-hidden', 'false'); drawerBackdrop.classList.add('show'); cartTrigger.setAttribute('aria-expanded', 'true'); }
function closeCart() { cartDrawer.classList.remove('open'); cartDrawer.setAttribute('aria-hidden', 'true'); drawerBackdrop.classList.remove('show'); cartTrigger.setAttribute('aria-expanded', 'false'); }
function draftFromForm() { return { items: [...cart.values()].map(({ variationId, quantity, modifiers }) => ({ variationId, quantity, modifiers: (modifiers || []).map(({ modifierId, quantity: modifierQuantity }) => ({ modifierId, quantity: modifierQuantity })) })), customer: { name: $('#customer-name').value, email: $('#customer-email').value }, deliveryDate: deliveryDate.value, deliveryLocation: 'GEOCON_MIRA_MESA', fulfillmentAcknowledged: $('#fulfillment-acknowledgment').checked, notes: $('#order-notes').value }; }
function draftSignature(draft) { return JSON.stringify(draft); }
async function refreshQuote() {
  if (unresolvedCheckout || !cart.size || !checkoutForm.checkValidity()) return;
  const draft = draftFromForm(); const signature = draftSignature(draft);
  try {
    const { ok, body } = await apiFetch('/geocon/api/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(draft) }).then(jsonResponse);
    if (!ok) throw new Error(body.error || 'quote_failed');
    const previous = (() => { try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; } })();
    pendingCheckout = { draft, signature, quote: body, key: previous?.signature === signature ? previous.key : crypto.randomUUID() };
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ key: pendingCheckout.key, signature })); setQuoteTotals(body);
  } catch { pendingCheckout = undefined; updateCart(); }
}
function queueQuote() { window.clearTimeout(quoteTimer); quoteTimer = window.setTimeout(refreshQuote, 250); }
async function submitCheckout(event) {
  event.preventDefault(); if (unresolvedCheckout) return announce('Resume or complete the existing secure payment before starting another checkout.'); if (!checkoutForm.reportValidity() || !cart.size) return;
  const draft = draftFromForm(); if (!pendingCheckout || pendingCheckout.signature !== draftSignature(draft)) await refreshQuote();
  if (!pendingCheckout) return announce('We could not confirm the current quote. Please review your delivery details and try again.');
  checkoutButton.disabled = true;
  try {
    const payload = { ...pendingCheckout.draft, confirmedQuote: pendingCheckout.quote.confirmation };
    const { ok, body } = await apiFetch('/geocon/api/orders', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': pendingCheckout.key }, body: JSON.stringify(payload) }).then(jsonResponse);
    if (!ok) throw new Error(body.error || 'checkout_failed');
    sessionStorage.removeItem(DRAFT_KEY); localStorage.setItem(CHECKOUT_KEY, JSON.stringify({ id: body.checkoutId, key: pendingCheckout.key })); announce('Your order is ready. Opening Square secure payment…'); window.location.assign(body.paymentUrl);
  } catch (error) { announce(`Checkout needs attention: ${error.message || 'checkout_failed'}`); checkoutButton.disabled = false; }
}
async function recoverCheckout() {
  let saved; try { saved = JSON.parse(localStorage.getItem(CHECKOUT_KEY) || 'null'); } catch { return; } if (!saved?.id || !saved?.key) return;
  unresolvedCheckout = true; updateCart();
  try {
    const { ok, body } = await apiFetch(`/geocon/api/orders/${encodeURIComponent(saved.id)}`, { headers: { 'idempotency-key': saved.key } }).then(jsonResponse); if (!ok) return;
    if (body.stage === 'PAID') { localStorage.removeItem(CHECKOUT_KEY); unresolvedCheckout = false; updateCart(); announce('Payment confirmed by Square. Your Mira Mesa office delivery request is being scheduled.'); }
    else if (body.paymentUrl) { resumePayment.hidden = false; resumePayment.dataset.paymentUrl = body.paymentUrl; openCart(); announce('Your secure Square payment link is still available. Resume payment to finish this checkout.'); }
  } catch { announce('We could not refresh your payment status yet. Please try again shortly.'); }
}
cartTrigger.addEventListener('click', openCart); $('#cart-close').addEventListener('click', closeCart); drawerBackdrop.addEventListener('click', closeCart);
checkoutStart.addEventListener('click', () => { closeCart(); window.setTimeout(() => { checkoutDialog.showModal(); queueQuote(); }, 180); });
document.querySelectorAll('.dialog-close').forEach((button) => button.addEventListener('click', () => checkoutDialog.close()));
checkoutForm.addEventListener('input', queueQuote); checkoutForm.addEventListener('change', queueQuote); checkoutForm.addEventListener('submit', submitCheckout);
resumePayment.addEventListener('click', () => { const url = resumePayment.dataset.paymentUrl; if (url) window.location.assign(url); });
loadCatalog().then(recoverCheckout);
