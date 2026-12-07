import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { access, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright';

const root = new URL('../../geocon/', import.meta.url);
const date = '2031-01-06';
const catalogItem = { itemId: 'BROWSER-COOKIE', variationId: 'BROWSER-12', name: 'Brown Butter Chocolate Chip', variationName: '12 Pack', description: 'Brown butter, dark chocolate, and a soft-centered classic made for the office.', priceCents: 2400, eligible: true, available: true, imageUrl: 'http://127.0.0.1:8790/browncookiechoc.webp', publicPromotions: [] };
const catalogItems = [
  { itemId: 'HOLIDAY-RED-MINT', variationId: 'HOLIDAY-RED-MINT-12', name: 'Red Velvet, White Chocolate Macadamia & Mint Chocolate', variationName: '12 Pack', description: 'A festive assortment of red velvet, white chocolate macadamia, and mint chocolate cookies.', priceCents: 2499, eligible: true, available: true, seasonal: true, imageUrl: 'http://127.0.0.1:8790/cookieredvelet.webp', publicPromotions: [] },
  { itemId: 'HOLIDAY-RED-MINT', variationId: 'HOLIDAY-RED-MINT-24', name: 'Red Velvet, White Chocolate Macadamia & Mint Chocolate', variationName: '24 Pack', description: 'A festive assortment of red velvet, white chocolate macadamia, and mint chocolate cookies.', priceCents: 4599, eligible: true, available: true, seasonal: true, imageUrl: 'http://127.0.0.1:8790/cookieredvelet.webp', publicPromotions: [] },
  { itemId: 'HOLIDAY-MINT-MAC', variationId: 'HOLIDAY-MINT-MAC-12', name: 'Mint Chocolate & White Chocolate Macadamia', variationName: '12 Pack', description: 'A cool mint chocolate and white chocolate macadamia pairing for holiday gifting.', priceCents: 2499, eligible: true, available: true, seasonal: true, imageUrl: 'http://127.0.0.1:8790/cookiemacadamia.webp', publicPromotions: [] },
  { itemId: 'HOLIDAY-MINT-MAC', variationId: 'HOLIDAY-MINT-MAC-24', name: 'Mint Chocolate & White Chocolate Macadamia', variationName: '24 Pack', description: 'A cool mint chocolate and white chocolate macadamia pairing for holiday gifting.', priceCents: 4599, eligible: true, available: true, seasonal: true, imageUrl: 'http://127.0.0.1:8790/cookiemacadamia.webp', publicPromotions: [] },
  { itemId: 'HOLIDAY-RED-MAC', variationId: 'HOLIDAY-RED-MAC-12', name: 'Red Velvet & White Chocolate Macadamia', variationName: '12 Pack', description: 'A red velvet and white chocolate macadamia cookie box with a bright holiday finish.', priceCents: 2499, eligible: true, available: true, seasonal: true, imageUrl: 'http://127.0.0.1:8790/cookieredvelet.webp', publicPromotions: [] },
  { itemId: 'HOLIDAY-RED-MAC', variationId: 'HOLIDAY-RED-MAC-24', name: 'Red Velvet & White Chocolate Macadamia', variationName: '24 Pack', description: 'A red velvet and white chocolate macadamia cookie box with a bright holiday finish.', priceCents: 4599, eligible: true, available: true, seasonal: true, imageUrl: 'http://127.0.0.1:8790/cookieredvelet.webp', publicPromotions: [] },
  catalogItem,
  { itemId: 'BROWSER-SUGAR', variationId: 'BROWSER-SUGAR-12', name: 'Classic Sugar Cookie', variationName: '12 Pack', description: 'A buttery, bright, classic sugar cookie for a simple crowd favorite.', priceCents: 2200, eligible: true, available: true, imageUrl: 'http://127.0.0.1:8790/cookiesugar.webp', publicPromotions: [] }
];
const previewLiveCatalog = process.env.GEOCON_PREVIEW_LIVE_CATALOG === '1'
  ? await fetch('https://api.cdawgssnackshack.com/geocon/api/catalog', { headers: { Origin: 'https://cdawgssnackshack.com', Accept: 'application/json' } }).then(async (response) => {
    if (!response.ok) throw new Error(`live_catalog_${response.status}`);
    const catalog = await response.json();
    const imageUrls = [...new Set(catalog.items.map((item) => item.imageUrl).filter(Boolean))];
    const resolved = new Map();
    for (const imageUrl of imageUrls) if (!imageUrl.includes('/geocon/api/image/')) resolved.set(imageUrl, imageUrl);
    for (let offset = 0; offset < imageUrls.length; offset += 2) {
      await Promise.all(imageUrls.slice(offset, offset + 2).filter((imageUrl) => !resolved.has(imageUrl)).map(async (imageUrl) => {
        try {
          const image = await fetch(imageUrl, { headers: { Origin: 'https://cdawgssnackshack.com' }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
          const location = image.headers.get('location');
          if (image.status >= 300 && image.status < 400 && location?.startsWith('https://')) resolved.set(imageUrl, location);
        } catch { /* The published legacy proxy may stall; the preview must not wait indefinitely. */ }
      }));
    }
    if (resolved.size !== imageUrls.length) throw new Error(`live_image_resolution_incomplete:${resolved.size}/${imageUrls.length}`);
    return { ...catalog, items: catalog.items.map((item) => ({ ...item, imageUrl: resolved.get(item.imageUrl) || item.imageUrl })) };
  })
  : undefined;
const quote = { lines: [{ variationId: 'HOLIDAY-MINT-MAC-12', quantity: 1, baseCents: 2499, discountCents: 375, cookieCount: 12 }], retailCents: 2499, discountCents: 375, subtotalCents: 2124, taxCents: 0, totalCents: 2124, shippingCents: 0, taxStatus: 'exempt_packaged_takeout', appliedDiscounts: [{ label: 'GEOCON Exclusive', discountCents: 375 }], fulfillment: { requestedDeliveryDate: date }, confirmation: 'a'.repeat(64) };
function isolatedPreviewQuote(input) {
  const eligible = new Map((previewLiveCatalog?.items || []).filter((item) => item.eligible && item.available).map((item) => [item.variationId, item]));
  const quantities = new Map();
  for (const line of input.items || []) quantities.set(line.variationId, (quantities.get(line.variationId) || 0) + line.quantity);
  const lines = [...quantities].map(([variationId, quantity]) => {
    const item = eligible.get(variationId);
    if (!item || !Number.isInteger(quantity) || quantity < 1) throw new Error('unavailable_preview_item');
    const baseCents = item.priceCents * quantity;
    const discountCents = Math.round(baseCents * 0.15);
    return { variationId, quantity, baseCents, discountCents, cookieCount: item.cookieCount * quantity };
  });
  const retailCents = lines.reduce((sum, line) => sum + line.baseCents, 0);
  const discountCents = lines.reduce((sum, line) => sum + line.discountCents, 0);
  return { lines, retailCents, discountCents, subtotalCents: retailCents - discountCents, taxCents: 0, totalCents: retailCents - discountCents, shippingCents: 0, taxStatus: 'exempt_packaged_takeout', appliedDiscounts: [{ label: 'GEOCON Exclusive', discountCents }], fulfillment: { requestedDeliveryDate: input.deliveryDate }, confirmation: 'a'.repeat(64) };
}
const cors = { 'access-control-allow-origin': 'http://127.0.0.1:8790', 'access-control-allow-headers': 'content-type,idempotency-key' };
const api = createServer(async (request, response) => {
  if (request.method === 'OPTIONS') { response.writeHead(204, cors); response.end(); return; }
  const path = new URL(request.url, 'http://127.0.0.1:8791').pathname;
  let body = ''; for await (const chunk of request) body += chunk;
  const send = (status, value) => { response.writeHead(status, { ...cors, 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
  if (path.endsWith('/catalog')) return send(200, previewLiveCatalog || { items: catalogItems, fulfillment: { timeZone: 'America/Los_Angeles', availableDates: [date] } });
  if (path.endsWith('/quote')) {
    try { return send(200, previewLiveCatalog ? isolatedPreviewQuote(JSON.parse(body)) : quote); }
    catch (error) { return send(400, { error: error.message || 'preview_quote_failed' }); }
  }
  if (previewLiveCatalog && path.endsWith('/orders') && request.method === 'POST') return send(503, { error: 'visual_preview_checkout_disabled' });
  if (path.endsWith('/orders') && request.method === 'POST') { assert.equal(JSON.parse(body).confirmedQuote, quote.confirmation); return send(201, { checkoutId: 'browser-checkout', paymentUrl: 'https://sandbox.squareup.com/pay/browser-checkout', quote }); }
  if (path.endsWith('/orders/browser-checkout')) return send(200, { checkoutId: 'browser-checkout', stage: 'AWAITING_PAYMENT', paymentStatus: 'UNPAID', paymentUrl: 'https://sandbox.squareup.com/pay/browser-checkout' });
  if (path.endsWith('/orders/paid-checkout')) return send(200, { checkoutId: 'paid-checkout', stage: 'PAID', paymentStatus: 'PAID' });
  return send(404, { error: 'not_found' });
});
const web = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1:8790').pathname;
  const file = pathname === '/' || pathname === '/index.html' ? 'index.html' : pathname.slice(1);
  try {
    let content = await readFile(new URL(/^(browncookiechoc|cookiemacadamia|cookieredvelet|cookiesugar|cdsnackshacklogo2)\.webp$/.test(file) ? `../${file}` : file, root));
    if (file === 'index.html') content = Buffer.from(content.toString().replace("connect-src 'self' https://api.cdawgssnackshack.com", "connect-src 'self' http://127.0.0.1:8791"));
    response.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html' }); response.end(content);
  } catch { response.writeHead(404); response.end(); }
});
const listen = (server, port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
await Promise.all([listen(api, 8791), listen(web, 8790)]);
if (process.env.GEOCON_PREVIEW_ONLY === '1') {
  console.log('GEOCON local preview ready at http://127.0.0.1:8790/');
  await new Promise(() => {});
}
const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = await access(localChrome).then(() => localChrome).catch(() => undefined);
const browserEngine = process.env.GEOCON_BROWSER_ENGINE || 'chromium';
if (!['chromium', 'webkit'].includes(browserEngine)) throw new Error(`unsupported_browser_engine:${browserEngine}`);
const browser = await (browserEngine === 'webkit' ? webkit : chromium).launch({ headless: true, executablePath: browserEngine === 'chromium' ? executablePath : undefined });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.route('https://sandbox.squareup.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Square test payment</title>' }));
  await page.goto('http://127.0.0.1:8790/');
  if (process.env.GEOCON_SCREENSHOT_DIR) {
    await mkdir(process.env.GEOCON_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(process.env.GEOCON_SCREENSHOT_DIR, 'premium-desktop.png'), fullPage: true });
    await page.locator('#holiday').screenshot({ path: join(process.env.GEOCON_SCREENSHOT_DIR, 'premium-desktop-holiday.png') });
    await page.locator('#everyday').screenshot({ path: join(process.env.GEOCON_SCREENSHOT_DIR, 'premium-desktop-everyday.png') });
    await page.locator('footer').screenshot({ path: join(process.env.GEOCON_SCREENSHOT_DIR, 'premium-footer.png') });
  }
  assert.equal(await page.locator('#access-gate, #access-form, #access-code').count(), 0);
  assert.deepEqual(await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } })), { local: { 'cdawgs-geocon-cart-v1': '[]' }, session: {} });
  await page.getByRole('button', { name: 'Add to cart' }).first().click();
  await page.getByRole('button', { name: /^Cart/ }).click();
  await page.waitForFunction(() => document.querySelector('#cart-drawer')?.getBoundingClientRect().left < window.innerWidth - 5);
  await page.locator('#toast').evaluate((element) => element.classList.remove('show'));
  if (process.env.GEOCON_SCREENSHOT_DIR) await page.locator('#cart-drawer').screenshot({ path: join(process.env.GEOCON_SCREENSHOT_DIR, 'premium-desktop-cart.png') });
  await page.getByRole('button', { name: 'Checkout' }).click();
  assert.equal(await page.locator('.checkout-columns').evaluate((element) => getComputedStyle(element).display), 'grid');
  await page.locator('#customer-name').fill('Browser Customer');
  await page.locator('#customer-email').fill('browser@example.test');
  await page.locator('#delivery-date').selectOption(previewLiveCatalog ? { index: 1 } : date);
  await page.locator('#fulfillment-acknowledgment').check();
  await page.waitForFunction(() => /Continue to Square — \$/.test(document.querySelector('#checkout')?.textContent || ''));
  if (process.env.GEOCON_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.GEOCON_SCREENSHOT_DIR, 'premium-desktop-checkout.png') });
  if (!previewLiveCatalog) {
    await page.getByRole('button', { name: /^Continue to Square/ }).click();
    await page.waitForURL('https://sandbox.squareup.com/pay/browser-checkout');
    assert.equal(page.url(), 'https://sandbox.squareup.com/pay/browser-checkout');
  }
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
  for (const width of [320, 375, 390, 430]) {
    const mobileContext = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
    const mobile = await mobileContext.newPage();
    mobile.setDefaultTimeout(10000);
    await mobile.route('**/*', async (route) => { if (route.request().resourceType() === 'image') await new Promise((resolve) => setTimeout(resolve, 80)); await route.continue(); });
    await mobile.goto('http://127.0.0.1:8790/');
    assert.deepEqual(await mobile.evaluate(() => [window.innerWidth, window.matchMedia('(max-width: 620px)').matches]), [width, true]);
    assert.equal(await mobile.locator('#seasonal-catalog').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length), 1);
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    const firstCard = mobile.locator('.product').first();
    assert.equal(await firstCard.evaluate((element) => getComputedStyle(element).flexDirection), 'column');
    assert.equal(await firstCard.locator('.product-image').evaluate((element) => Math.abs(element.getBoundingClientRect().width - element.parentElement.getBoundingClientRect().width) <= 2), true);
    const productImages = mobile.locator('.product-image img');
    for (let index = 0; index < await productImages.count(); index += 1) {
      const productImage = productImages.nth(index);
      await productImage.scrollIntoViewIfNeeded();
      await productImage.evaluate((image) => new Promise((resolve, reject) => {
        if (image.complete) { image.naturalWidth > 0 ? resolve() : reject(new Error('broken_product_image')); return; }
        image.addEventListener('load', () => resolve(), { once: true });
        image.addEventListener('error', () => reject(new Error('broken_product_image')), { once: true });
      }));
    }
    if (process.env.GEOCON_SCREENSHOT_DIR) await mobile.screenshot({ path: join(process.env.GEOCON_SCREENSHOT_DIR, `premium-mobile-${width}-storefront.png`), fullPage: true });
    if (width === 390) {
      await mobile.getByRole('button', { name: 'Add to cart' }).first().click();
      await mobile.getByRole('button', { name: /^Cart/ }).click();
      assert.equal(await mobile.locator('#cart-drawer.open').count(), 1);
      await mobile.waitForFunction(() => document.querySelector('#cart-drawer')?.getBoundingClientRect().left < window.innerWidth - 5);
      await mobile.locator('#toast').evaluate((element) => element.classList.remove('show'));
      if (process.env.GEOCON_SCREENSHOT_DIR) await mobile.locator('#cart-drawer').screenshot({ path: join(process.env.GEOCON_SCREENSHOT_DIR, 'premium-mobile-cart.png') });
      await mobile.getByRole('button', { name: 'Checkout' }).click();
      await mobile.locator('#customer-name').fill('Mobile Customer');
      await mobile.locator('#customer-email').fill('mobile@example.test');
      await mobile.locator('#delivery-date').selectOption(previewLiveCatalog ? { index: 1 } : date);
      await mobile.locator('#fulfillment-acknowledgment').check();
      await mobile.waitForFunction(() => /Continue to Square — \$/.test(document.querySelector('#checkout')?.textContent || ''));
      if (process.env.GEOCON_SCREENSHOT_DIR) await mobile.screenshot({ path: join(process.env.GEOCON_SCREENSHOT_DIR, 'premium-mobile-checkout.png') });
    }
    await mobileContext.close();
  }
} finally {
  await browser.close();
  await Promise.all([new Promise((resolve) => api.close(resolve)), new Promise((resolve) => web.close(resolve))]);
}
console.log('browser checkout redirect and payment recovery passed');
