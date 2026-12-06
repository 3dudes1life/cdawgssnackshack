import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const evidence = new URL('../evidence/', import.meta.url);
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({ headless: true });
for (const [name, viewport] of Object.entries({ desktop: { width: 1440, height: 1080 }, mobile: { width: 390, height: 844 } })) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(8000);
  await page.goto('http://127.0.0.1:4173/geocon/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.product');
  await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
  await page.screenshot({ path: fileURLToPath(new URL(`${name}-storefront.png`, evidence)), fullPage: true });
  await page.locator('.product button').first().click();
  await page.locator('#customer-name').fill('GEOCON Preview');
  await page.locator('#customer-email').fill('preview@example.invalid');
  await page.locator('.order-card').screenshot({ path: fileURLToPath(new URL(`${name}-checkout.png`, evidence)) });
  await page.locator('footer a').scrollIntoViewIfNeeded();
  await page.screenshot({ path: fileURLToPath(new URL(`${name}-footer.png`, evidence)) });
  console.log(`${name}: ${await page.locator('.product').count()} real product variations rendered`);
}
await browser.close();
