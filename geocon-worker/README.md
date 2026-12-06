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
- Customer lookup/create, idempotent Square order creation, draft-invoice creation, publication, hosted payment URLs, payment-status lookup, and Durable Object recovery are implemented and Sandbox-validated. Production remains fail-closed.
- Configure and test payment-status webhook signature verification, employee access verification, the approved retail eligibility manifest, and the explicit tax treatment before any production enablement.
- Owner authorization for a Cloudflare account, Worker deployment, route, and production activation.

Square invoices require an Orders API order and cannot use automatically applied pricing rules; the final integration must submit explicit discount/tax treatment and verify final totals from Square.

## Read-only production catalog procedure

Use a production token limited to catalog/location/inventory read scopes and set `ORDER_MODE=production-readonly`. This Worker does not submit orders outside `sandbox`. First run `locations()`, then paginate `catalog()`, `taxes()`, and `inventory()`; copy only product IDs and approval decisions into `config/eligibility.json`. The allowlist is intentionally empty until that owner review occurs.

The adapter includes customer lookup/create, explicit-discount order creation, draft-invoice creation, publish, and invoice-status retrieval for the Sandbox flow. Production invoice/customer operations are neither enabled nor authorized.

## Current Sandbox evidence and blocker

A synthetic GEOCON Sandbox order was created with a 15% explicit discount ($24.00 retail → $20.40 order total), a published invoice, and a hosted payment URL. Payment was completed through Square Sandbox and the application status endpoint reported `PAID`; Square reported the related order `COMPLETED`. No production records were created.

## Partner-ready policy, without partner sprawl

`config/partners.json` contains exactly one active partner: GEOCON. It establishes a server-side policy boundary for slug, permanent discount, fulfillment, invoice label, access-verification mode, and eligibility manifest. It creates no additional route, Square location, Worker, dashboard, product catalog, or shipping integration. Any future partner must be explicitly approved and added to this same policy file.

## Made-to-order and tax gates

`config/availability.json` is the proposed made-to-order policy: items are available by default, quantities are capped at 24 per variation, ordering can be paused, and no delivery date is promised. Production inventory returned no count records.

Each Cookie Partner may configure `fulfillment.deliveryScheduling` in `config/partners.json`. GEOCON currently requires 72 hours preparation, accepts Monday–Friday requested office-delivery dates only, allows no more than 30 days ahead, and supports explicit blackout dates. The Worker calculates valid dates using `America/Los_Angeles` and independently validates the submitted date. A date is a request, not a delivery commitment: production scheduling begins after payment, and a late payment that makes the date unavailable requires rescheduling.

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

### Production launch checklist (preparation only)

1. Record the owner-approved eligible production variation IDs in `config/eligibility.json`; the empty manifest intentionally exposes no production retail catalog.
2. Obtain the owner-approved tax treatment and configure explicit Square tax application. The existing tax policy is deliberately non-operative, so production ordering must remain disabled until this is complete.
3. Select and validate the employee-access mechanism and store its secret only with the deployment platform. CORS and an unlisted URL are not employee authentication.
4. Add production Square and access-verification secrets through the deployment platform's protected secret workflow. Do not put them in `wrangler.jsonc`, `.dev.vars`, source, or command arguments.
5. Use a separately reviewed production Durable Object namespace and route only the intended `/geocon/api/*` path. Confirm the target account and authenticated principal before any remote command.
6. Perform an authorized Sandbox/preview validation before deployment. A deployment, secret change, or rollback must be separately authorized.

For an emergency checkout stop, deploy a reviewed configuration that sets `ORDER_MODE` to a non-ordering value and confirms `POST /geocon/api/orders` returns `403`. Roll back code with `./node_modules/.bin/wrangler rollback`; this does not roll back Durable Object data or Square records.
