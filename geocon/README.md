# GEOCON storefront foundation

`/geocon/` is deliberately excluded from indexing through both HTML meta directives and its local `robots.txt`. It is not authentication; protect the eventual order API with rate limiting and employee verification as appropriate.

## Secure integration contract

GitHub Pages cannot safely call Square because it provides no server-side secret storage. Before enabling live orders, add a server-side endpoint behind the site domain (for example, a Cloudflare Worker) with these routes:

- `GET /geocon/api/catalog` — returns only current GEOCON-approved Square catalog variations, including server-approved image URLs and integer-cent prices.
- `POST /geocon/api/orders` — validates item variation IDs, availability, price, customer name/email and quantities; creates an idempotent Square order with one explicit best-eligible non-stacking line discount (public sale or partner benefit); then creates/publishes the invoice and returns only Square's hosted payment URL.
- `POST /geocon/api/webhooks/square` — validates Square webhook signatures and records invoice/payment state.

Keep Square access tokens and webhook signatures in encrypted server-side secrets. Do not put catalog IDs requiring privileges, credentials, invoice URLs, or customer data in this static repository.

## Required owner inputs before activation

1. Square application ID, production and Sandbox access tokens, location ID, and permission to use Catalog, Orders, Customers, Invoices, Inventory, and Webhooks APIs.
2. Explicit list or Square metadata/tag identifying GEOCON-eligible products and Christmas feature membership/order.
3. Confirmed Square tax treatment and invoice email behavior for the existing business location.
4. A Cloudflare account/zone with authority to add the secure Worker and route; GitHub Pages alone cannot implement the required invoice flow.
