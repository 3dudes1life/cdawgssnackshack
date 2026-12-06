import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const port = 4173;
const publicRetailChannel = 'CH_MWZibv89GC1ETPB1NCtgbsx9sCW6ZZQqepAonVR29945o';
const tokenResult = spawnSync('security', ['find-generic-password', '-a', 'williamzakrajshek', '-s', 'cdawgs-geocon-square-production-token', '-w'], { encoding: 'utf8' });
if (tokenResult.status !== 0) throw new Error('production_keychain_read_failed');
const token = tokenResult.stdout.trim();
const headers = { authorization: `Bearer ${token}`, 'square-version': '2026-11-18', accept: 'application/json', 'content-type': 'application/json' };
const square = async (path, body) => { const response = await fetch(`https://connect.squareup.com${path}`, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }); const json = await response.json(); if (!response.ok) throw new Error(json.errors?.[0]?.code || 'square_error'); return json; };
let catalogPromise;
async function catalog() {
  if (catalogPromise) return catalogPromise;
  catalogPromise = (async () => {
    const items = []; let cursor;
    do { const page = await square('/v2/catalog/search-catalog-items', { cursor, limit: 100 }); items.push(...(page.items || [])); cursor = page.cursor; } while (cursor);
    return items.filter((item) => /cookie/i.test(`${item.item_data?.name || ''} ${item.item_data?.description || ''}`) && item.item_data?.channels?.includes(publicRetailChannel)).flatMap((item) => (item.item_data.variations || []).filter((variation) => variation.item_variation_data?.channels?.includes(publicRetailChannel)).map((variation) => {
      const data = variation.item_variation_data || {}; const seasonal = /christmas cookie box/i.test(item.item_data.name || '');
      return { variationId: variation.id, name: item.item_data.name, variationName: data.name || 'Standard', description: (item.item_data.description || '').split('\n').filter(Boolean)[0] || '', priceCents: data.price_money?.amount, imageUrl: item.item_data.image_ids?.[0] ? `/geocon/api/image/${item.item_data.image_ids[0]}` : null, eligible: true, available: true, seasonal };
    })).filter((item) => Number.isSafeInteger(item.priceCents));
  })();
  return catalogPromise;
}
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png' };
createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname === '/geocon/api/catalog') return response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ items: await catalog(), preview: true }));
    if (url.pathname.startsWith('/geocon/api/image/')) { const image = await square(`/v2/catalog/image/${url.pathname.split('/').pop()}`); return response.writeHead(302, { location: image.image?.url || '/' }).end(); }
    const pathname = (url.pathname === '/' || url.pathname === '/geocon/') ? '/geocon/index.html' : url.pathname;
    const safe = normalize(pathname).replace(/^([/\\])+/, ''); const file = join(root, safe);
    const data = await readFile(file); response.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream' }).end(data);
  } catch (error) { response.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'preview_not_found' })); }
}).listen(port, '127.0.0.1', () => console.log(`GEOCON local preview: http://127.0.0.1:${port}/geocon/`));
