import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { access, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const root = new URL('../../geocon/', import.meta.url);
const date = '2031-01-06';
const catalogItem = { variationId: 'BROWSER-12', name: 'Browser Cookie 12 Pack', variationName: '12 Pack', description: 'Test item', priceCents: 2400, eligible: true, available: true, imageUrl: 'https://images.example.test/cookie.jpg' };
const quote = { lines: [{ variationId: 'BROWSER-12', quantity: 1, baseCents: 2400, discountCents: 360, cookieCount: 12 }], retailCents: 2400, discountCents: 360, subtotalCents: 2040, taxCents: 0, totalCents: 2040, shippingCents: 0, taxStatus: 'exempt_packaged_takeout', fulfillment: { requestedDeliveryDate: date }, confirmation: 'a'.repeat(64) };
const cors = { 'access-control-allow-origin': 'http://127.0.0.1:8790', 'access-control-allow-headers': 'content-type,idempotency-key' };
const api = createServer(async (request, response) => {
  if (request.method === 'OPTIONS') { response.writeHead(204, cors); response.end(); return; }
  const path = new URL(request.url, 'http://127.0.0.1:8791').pathname;
  let body = ''; for await (const chunk of request) body += chunk;
  const send = (status, value) => { response.writeHead(status, { ...cors, 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
  if (path.endsWith('/catalog')) return send(200, { items: [catalogItem], fulfillment: { timeZone: 'America/Los_Angeles', availableDates: [date] } });
  if (path.endsWith('/quote')) return send(200, quote);
  if (path.endsWith('/orders') && request.method === 'POST') { assert.equal(JSON.parse(body).confirmedQuote, quote.confirmation); return send(201, { checkoutId: 'browser-checkout', paymentUrl: 'https://sandbox.squareup.com/pay/browser-checkout', quote }); }
  if (path.endsWith('/orders/browser-checkout')) return send(200, { checkoutId: 'browser-checkout', stage: 'AWAITING_PAYMENT', paymentStatus: 'UNPAID', paymentUrl: 'https://sandbox.squareup.com/pay/browser-checkout' });
  if (path.endsWith('/orders/paid-checkout')) return send(200, { checkoutId: 'paid-checkout', stage: 'PAID', paymentStatus: 'PAID' });
  return send(404, { error: 'not_found' });
});
const web = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1:8790').pathname;
  const file = pathname === '/' || pathname === '/index.html' ? 'index.html' : pathname.slice(1);
  try {
    let content = await readFile(new URL(file, root));
    if (file === 'index.html') content = Buffer.from(content.toString().replace("connect-src 'self' https://api.cdawgssnackshack.com", "connect-src 'self' http://127.0.0.1:8791"));
    response.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html' }); response.end(content);
  } catch { response.writeHead(404); response.end(); }
});
const listen = (server, port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
await Promise.all([listen(api, 8791), listen(web, 8790)]);
const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = await access(localChrome).then(() => localChrome).catch(() => undefined);
const browser = await chromium.launch({ headless: true, executablePath });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('https://sandbox.squareup.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Square test payment</title>' }));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('http://127.0.0.1:8790/');
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await page.locator('#customer-name').fill('Browser Customer');
  await page.locator('#customer-email').fill('browser@example.test');
  await page.locator('#delivery-date').selectOption(date);
  await page.locator('#fulfillment-acknowledgment').check();
  await page.getByRole('button', { name: 'Continue to secure payment' }).click();
  await page.waitForURL('https://sandbox.squareup.com/pay/browser-checkout');
  assert.equal(page.url(), 'https://sandbox.squareup.com/pay/browser-checkout');
  const recovery = await browser.newPage();
  recovery.setDefaultTimeout(5000);
  await recovery.route('https://sandbox.squareup.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Square test payment</title>' }));
  await recovery.addInitScript(() => localStorage.setItem('cdawgs-geocon-checkout', JSON.stringify({ id: 'browser-checkout', key: 'browser-checkout-key' })));
  await recovery.goto('http://127.0.0.1:8790/');
  await recovery.getByRole('button', { name: 'Resume secure payment' }).waitFor();
  await recovery.getByRole('button', { name: 'Resume secure payment' }).click();
  await recovery.waitForURL('https://sandbox.squareup.com/pay/browser-checkout');
  const paid = await browser.newPage();
  paid.setDefaultTimeout(5000);
  await paid.addInitScript(() => localStorage.setItem('cdawgs-geocon-checkout', JSON.stringify({ id: 'paid-checkout', key: 'paid-checkout-key' })));
  await paid.goto('http://127.0.0.1:8790/');
  await paid.getByText('Payment confirmed by Square.').waitFor();
  assert.equal(await paid.evaluate(() => localStorage.getItem('cdawgs-geocon-checkout')), null);
} finally {
  await browser.close();
  await Promise.all([new Promise((resolve) => api.close(resolve)), new Promise((resolve) => web.close(resolve))]);
}
console.log('browser checkout redirect and payment recovery passed');
