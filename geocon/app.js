/*
 * This public page intentionally knows no Square credentials, catalog IDs, or prices.
 * A future server-side endpoint must return only GEOCON-approved catalog items and
 * calculate checkout totals authoritatively with Square.
 */
const API_ORIGIN = location.hostname === '127.0.0.1' ? 'http://127.0.0.1:8791' : 'https://api.cdawgssnackshack.com';
const CATALOG_ENDPOINT = `${API_ORIGIN}/geocon/api/catalog`;
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const catalog = document.querySelector('#catalog');
const status = document.querySelector('#catalog-status');
const cart = new Map();
const CART_KEY = 'cdawgs-geocon-cart-v1';
const cartItems = document.querySelector('#cart-items');
const cartEmpty = document.querySelector('#cart-empty');
const checkout = document.querySelector('#checkout');
const resumePayment = document.querySelector('#resume-payment');
const deliveryDate = document.querySelector('#delivery-date');
const form = document.querySelector('#checkout-form');
const toast = document.querySelector('#toast');
const accessGate = document.querySelector('#access-gate');
const accessForm = document.querySelector('#access-form');
const ACCESS_KEY = 'cdawgs-geocon-access-session';
let catalogReady = false;
let unresolvedCheckout = false;
function announce(message) { toast.textContent = message; toast.classList.add('show'); setTimeout(() => toast.classList.remove('show'), 3600); }

function updateCart() {
  const items = [...cart.values()];
  const retail = items.reduce((sum, item) => sum + (item.priceCents * item.quantity), 0);
  document.querySelector('#retail-total').textContent = items.length ? currency.format(retail / 100) : '—';
  document.querySelector('#savings-label').textContent = 'Best Available Price';
  document.querySelector('#savings-total').textContent = items.length ? 'Confirm at checkout' : '—';
  document.querySelector('#order-total').textContent = items.length ? 'Confirm at checkout' : '—';
  checkout.disabled = unresolvedCheckout || !catalogReady || !items.length;
  cartEmpty.hidden = Boolean(items.length);
  cartItems.hidden = !items.length;
  cartItems.replaceChildren(...items.map((item) => {
    const row = document.createElement('li');
    row.textContent = `${item.quantity} × ${item.name}`;
    return row;
  }));
  localStorage.setItem(CART_KEY, JSON.stringify(items.map(({ variationId, quantity }) => ({ variationId, quantity }))));
}

function safeImage(url) {
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.origin === window.location.origin || parsed.protocol === 'https:' ? parsed.href : '';
  } catch { return ''; }
}

function renderUnavailable() {
  catalogReady = false; updateCart();
  status.textContent = 'The GEOCON menu will appear once the approved Square catalog connection is activated.';
  catalog.innerHTML = '<div class="catalog-empty"><strong>Menu setup in progress</strong><br>Product availability and prices are not shown until they are verified by Square.</div>';
}
function sessionHeaders() { const session = sessionStorage.getItem(ACCESS_KEY); return session ? { 'x-geocon-session': session } : {}; }
function apiFetch(path, options = {}) { return fetch(`${API_ORIGIN}${path}`, { ...options, headers: { ...sessionHeaders(), ...(options.headers || {}) } }); }
function loadCatalog() {
  apiFetch('/geocon/api/catalog', { headers: { Accept: 'application/json' } })
    .then((response) => { if (response.status === 401) { accessGate.hidden = false; throw new Error('access_required'); } return response.ok ? response.json() : Promise.reject(response.status); })
    .then((payload) => { accessGate.hidden = true; renderDeliveryDates(payload.fulfillment); renderCatalog(payload.items); })
    .catch((error) => { if (error.message !== 'access_required') renderUnavailable(); });
}

function renderDeliveryDates(fulfillment) {
  const dates = Array.isArray(fulfillment?.availableDates) ? fulfillment.availableDates : [];
  deliveryDate.replaceChildren(new Option('Choose an available weekday', ''), ...dates.map((date) => new Option(new Intl.DateTimeFormat('en-US', { timeZone: fulfillment.timeZone || 'America/Los_Angeles', weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`)), date)));
  deliveryDate.disabled = !dates.length;
}

function renderCatalog(items) {
  if (!Array.isArray(items) || !items.length) return renderUnavailable();
  catalogReady = true; updateCart();
  status.textContent = 'Today’s approved GEOCON menu';
  const saved = new Map(JSON.parse(localStorage.getItem(CART_KEY) || '[]').map((line) => [line.variationId, line.quantity]));
  catalog.replaceChildren(...items.filter((item) => Number.isInteger(item.priceCents) && item.priceCents >= 0 && item.name).map((item) => {
    const card = document.createElement('article'); card.className = 'product';
    const image = document.createElement('img'); image.src = safeImage(item.imageUrl); image.alt = '';
    const content = document.createElement('div');
    const title = document.createElement('h3'); title.textContent = item.seasonal ? `Holiday Box · ${item.variationName}` : `${item.name} · ${item.variationName}`;
    const description = document.createElement('p'); description.textContent = item.description || '';
    const price = document.createElement('strong'); price.textContent = `${currency.format(item.priceCents / 100)} retail · Best Available Price at checkout`;
    const add = document.createElement('button'); add.type = 'button'; add.textContent = 'Add to cart';
    add.addEventListener('click', () => {
      const current = cart.get(item.variationId) || { ...item, quantity: 0 };
      current.quantity += 1; cart.set(item.variationId, current); updateCart();
    });
    content.append(title, description, price, document.createElement('br'), add); card.append(image, content);
    if (saved.has(item.variationId)) cart.set(item.variationId, { ...item, quantity: saved.get(item.variationId) });
    return card;
  }));
  updateCart();
}

loadCatalog();

const savedCheckout = JSON.parse(localStorage.getItem('cdawgs-geocon-checkout') || 'null');
if (savedCheckout?.id && savedCheckout?.key) {
  unresolvedCheckout = true;
  apiFetch(`/geocon/api/orders/${encodeURIComponent(savedCheckout.id)}`, { headers: { 'idempotency-key': savedCheckout.key } })
    .then(async (response) => response.ok ? response.json() : null)
    .then((status) => { if (!status) return; if (status.stage === 'PAID') { localStorage.removeItem('cdawgs-geocon-checkout'); unresolvedCheckout = false; updateCart(); announce('Payment confirmed by Square. Your Mira Mesa office delivery request is being scheduled.'); } else if (status.paymentUrl) { resumePayment.hidden = false; resumePayment.dataset.paymentUrl = status.paymentUrl; updateCart(); announce('Your secure Square payment link is still available. Resume payment to finish this checkout.'); } });
}
resumePayment.addEventListener('click', () => { const url = resumePayment.dataset.paymentUrl; if (url) window.location.assign(url); });

accessForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (unresolvedCheckout) { announce('Resume or complete the existing secure payment before starting another checkout.'); return; }
  apiFetch('/geocon/api/access', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: document.querySelector('#access-code').value }) })
    .then(async (response) => ({ ok: response.ok, body: await response.json() }))
    .then(({ ok, body }) => { if (!ok) throw new Error(body.error || 'access_failed'); sessionStorage.setItem(ACCESS_KEY, body.session); loadCatalog(); })
    .catch((error) => announce(`Access needs attention: ${error.message}`));
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!form.reportValidity() || !cart.size) return;
  const draft = { items: [...cart.values()].map(({ variationId, quantity }) => ({ variationId, quantity })), customer: { name: document.querySelector('#customer-name').value, email: document.querySelector('#customer-email').value }, deliveryDate: deliveryDate.value, deliveryLocation: 'GEOCON_MIRA_MESA', fulfillmentAcknowledged: document.querySelector('#fulfillment-acknowledgment').checked, notes: document.querySelector('#order-notes').value };
  const stored = JSON.parse(sessionStorage.getItem('cdawgs-geocon-checkout-draft') || 'null');
  const same = stored && JSON.stringify({ ...stored.payload, confirmedQuote: undefined }) === JSON.stringify(draft);
  const key = same ? stored.key : crypto.randomUUID();
  sessionStorage.setItem('cdawgs-geocon-checkout-draft', JSON.stringify({ key, payload: draft })); checkout.disabled = true;
  apiFetch('/geocon/api/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(draft) })
    .then(async (response) => ({ ok: response.ok, body: await response.json() }))
    .then(({ ok, body }) => {
      if (!ok) throw new Error(body.error || 'quote_failed');
      document.querySelector('#retail-total').textContent = currency.format(body.retailCents / 100);
      const labels = [...new Set((body.appliedDiscounts || []).map((discount) => discount.label))];
      document.querySelector('#savings-label').textContent = labels.length === 1 ? labels[0] : 'Best Available Price';
      document.querySelector('#savings-total').textContent = `−${currency.format(body.discountCents / 100)}`;
      document.querySelector('#order-total').textContent = currency.format(body.totalCents / 100);
      const detail = `Retail ${currency.format(body.retailCents / 100)}\n${labels.length === 1 ? labels[0] : 'Best Available Price'} −${currency.format(body.discountCents / 100)}\nTax ${currency.format(body.taxCents / 100)}\nOffice delivery $0.00\nTotal ${currency.format(body.totalCents / 100)}\nRequested delivery ${body.fulfillment.requestedDeliveryDate}\nPartner discounts cannot be combined with other sales or promotions. Your best eligible price is automatically applied.\nExclusive GEOCON Mira Mesa office delivery.`;
      if (!window.confirm(`Confirm your authoritative order quote:\n\n${detail}`)) throw new Error('quote_not_confirmed');
      const confirmedDraft = { ...draft, confirmedQuote: body.confirmation };
      sessionStorage.setItem('cdawgs-geocon-checkout-draft', JSON.stringify({ key, payload: confirmedDraft }));
      return apiFetch('/geocon/api/orders', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(confirmedDraft) });
    })
    .then(async (response) => ({ ok: response.ok, body: await response.json() }))
    .then(({ ok, body }) => { if (!ok) throw new Error(body.error || 'checkout_failed'); sessionStorage.removeItem('cdawgs-geocon-checkout-draft'); localStorage.setItem('cdawgs-geocon-checkout', JSON.stringify({ id: body.checkoutId, key, paymentUrl: body.paymentUrl })); announce('Order created. Opening Square secure payment…'); window.location.assign(body.paymentUrl); })
    .catch((error) => announce(`Checkout needs attention: ${error.message}`))
    .finally(() => { checkout.disabled = false; });
});
