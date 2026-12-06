# `cdawgs-geocon-api` — local Build 2 backend

This isolated Worker is **not deployed**. It has one SQLite-backed Durable Object per client idempotency key, avoiding a global coordination bottleneck. It ships in `sandbox` mode and refuses live order submission. Catalog response is strictly eligibility-filtered; it never treats an unlisted URL as employee authentication.

## Cost and resources

The planned binding is one SQLite-backed Durable Object namespace, supported on Workers Free. No database, queue, paid service, DNS record, route, or Worker was provisioned. Confirm current account limits before activation; pricing/limits can change.

## Credential onboarding (do not send values in chat)

1. Owner stores each token locally in Keychain, for example: `security add-generic-password -a "$USER" -s cdawgs-square-sandbox-token -w` (the prompt accepts the secret without adding it to shell history).
2. Create the ignored `./.dev.vars` from `.dev.vars.example` and enter values locally. Keep Sandbox and production files/accounts separate.
3. With an authenticated Sandbox token, call `GET /v2/locations` through the adapter and record the existing authorized location ID. Then pin the owner-approved `Square-Version` date in `SQUARE_API_VERSION`.
4. Before any deploy, use interactive secret entry (`wrangler secret put`); never place tokens in `wrangler.jsonc`. Secret changes create deployments, so obtain approval first.

## Activation gates

- Owner-approved GEOCON eligibility metadata and Christmas collection ordering.
- Square Sandbox credentials, location, tax mapping, and invoice-email behavior verified.
- Implement and test customer lookup/create, invoice draft/publish, payment-status webhook signature verification, Turnstile verification, and employee eligibility policy. The current Worker intentionally stops before Square order creation because tax mapping and invoice configuration are unknown.
- Owner authorization for a Cloudflare account, Worker deployment, route, and production activation.

Square invoices require an Orders API order and cannot use automatically applied pricing rules; the final integration must submit explicit discount/tax treatment and verify final totals from Square.

## Read-only production catalog procedure

Use a production token limited to catalog/location/inventory read scopes and set `ORDER_MODE=production-readonly`. This Worker does not submit orders outside `sandbox`. First run `locations()`, then paginate `catalog()`, `taxes()`, and `inventory()`; copy only product IDs and approval decisions into `config/eligibility.json`. The allowlist is intentionally empty until that owner review occurs.

The adapter includes customer lookup/create, explicit-discount order creation, draft-invoice creation, publish, and invoice-status retrieval for the Sandbox flow. Production invoice/customer operations are neither enabled nor authorized.

## Current Sandbox evidence and blocker

A synthetic GEOCON Sandbox order was created with a 15% explicit discount ($24.00 retail → $20.40 order total) and a published, unpaid Square invoice with a hosted payment URL. The installed Sandbox token returned `403 FORBIDDEN` for `POST /v2/payments`; add the Square Payments API write permission before attempting the authorized Sandbox payment verification. No production records were created.

## Partner-ready policy, without partner sprawl

`config/partners.json` contains exactly one active partner: GEOCON. It establishes a server-side policy boundary for slug, permanent discount, fulfillment, invoice label, access-verification mode, and eligibility manifest. It creates no additional route, Square location, Worker, dashboard, product catalog, or shipping integration. Any future partner must be explicitly approved and added to this same policy file.

## Made-to-order and tax gates

`config/availability.json` is the proposed made-to-order policy: items are available by default, quantities are capped at 24 per variation, ordering can be paused, and no delivery date is promised. Production inventory returned no count records.

`config/tax-policy.json` is deliberately non-operative. Every discovered cookie item currently has Square's 7.75% San Diego County tax assignment. Owner confirmation is required before GEOCON can either retain or explicitly omit that tax treatment.

## Owner-authorized activation and rollback

Wrangler is pinned locally in `package-lock.json`. Do not run these commands until the owner separately authorizes deployment and Cloudflare account access. Set secret values interactively; do not pass them on command lines.

```sh
cd '/Volumes/OutAt Mac Mini/Development & Production/ChatGPT Projects/cdawgssnackshack/geocon-worker'
./node_modules/.bin/wrangler secret put SQUARE_ACCESS_TOKEN
./node_modules/.bin/wrangler secret put TURNSTILE_SECRET
./node_modules/.bin/wrangler deploy
```

Before activation, set the approved production location, API version, access-code secret, explicit tax policy, and frontend API origin in a reviewed environment configuration. Attach the Worker only to the intended `/geocon/api/*` backend path; retain GitHub Pages for the storefront.

For an emergency checkout stop, deploy a reviewed configuration that sets `ORDER_MODE` to a non-ordering value and confirms `POST /geocon/api/orders` returns `403`. Roll back code with `./node_modules/.bin/wrangler rollback`; this does not roll back Durable Object data or Square records.
