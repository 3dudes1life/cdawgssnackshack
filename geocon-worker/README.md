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
