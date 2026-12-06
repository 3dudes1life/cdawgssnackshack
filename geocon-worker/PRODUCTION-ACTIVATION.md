# GEOCON production activation — owner approval required

This document is preparation only. The checked-in `production` environment keeps `ORDER_MODE=production-disabled`; it cannot submit an order until an owner approves a reviewed configuration change and deployment.

## Build 6 evidence

- Dynamic production eligibility reads the public retail channel on every catalog/quote/checkout request. It accepts only visible, non-archived cookie products with sellable fixed-price variations, and excludes `$24.99 DZ` internal/corporate labels. The snapshot count is evidence only, never an activation gate.
- Cookie Partners uses the best eligible non-stacking price: the Worker reads supported active Square Online Catalog pricing rules and selects either the applicable public sale or the configured partner percentage, never both. Active automatic Square Online rules that cannot be evaluated safely make only their affected products unavailable. Square CalculateOrder does not apply Square Online-source rules outside that channel, so invoice-associated orders use one verified explicit line discount with Square automatic discounts disabled.
- The six Christmas pack selections remain in the public channel: `344ZGJCMTMTJRL2FC5IOAMGF`, `AQUYHVFXPG3AFOVURCB6TFXU`, `UBXNDFGXSH6LAOR3SYYIQW7J`, `AQ3DUN5QM6F7E6HPAUSGTGVE`, `R6WIZNZWYAEMRD3QCBU6KP6N`, and `5WQQVLIGQVDGJKVXRW5P4EQW`.
- Production location read-only verification: `L0575AEJH49FF` (C-Dawg's Snack Shack, active, USD).

## Pricing policy evidence

- Read-only production Catalog discovery on 2026-12-06 found one active supported automatic Square Online rule: `HOLIDAYS2026` (`HQUAN6XR3NARWQFSMVJHJEB2`), a 15% line-item discount (`XATKQGLQIFE3MEJTQVAO7U2I`) from 2026-12-06 00:00 through 2026-12-14 00:00, with a $10 minimum subtotal. Its product set currently contains 19 product IDs and covers all 61 purchasable GEOCON variations, including all six Christmas packs.
- Square CalculateOrder intentionally returned no automatic discount for this rule because its enabled pricing source is `SQUARE_ONLINE`; the Worker therefore evaluates this supported public rule from the Catalog graph and sends one explicit, selected line discount with automatic discounts disabled. It does not stack the GEOCON partner benefit.
- Live production quote evidence: Christmas 12-pack `344ZGJCMTMTJRL2FC5IOAMGF` is $24.99 retail, $3.75 Holiday Sale, $0 tax/shipping, $21.24 total. Checkout remained disabled and returned `403 order_submission_disabled`.

## Proposed owner decisions

1. Approve the permanent 15% GEOCON discount, complimentary office delivery, made-to-order availability, 96-cookie aggregate cap, and Caleb escalation for larger orders.
3. Approve the 72-hour post-payment preparation policy, Monday–Friday office delivery, 30-day horizon, and blackout-date procedure.
4. Confirm that qualifying packaged cookies sold to-go receive the proposed exempt treatment. CDTFA notes that home-based bakery cookies sold to-go are generally not taxable, but applicability depends on the transaction facts; retain supporting records and obtain the owner’s tax confirmation before setting `tax-policy.json` active.
5. Approve open storefront access and the exclusive GEOCON Mira Mesa office-delivery acknowledgment. No GEOCON employee access code is installed.

## Secret installation (authorized deployment window only)

Run these interactively from this directory; never pass secret values on a command line or commit them. Each command changes a Worker version, so do this only within the approved activation window.

```sh
./node_modules/.bin/wrangler secret put SQUARE_ACCESS_TOKEN --env production
```

Use a Square production token restricted to the catalog, customer, order, invoice, and payment-status reads/writes required by the Worker. Keep Sandbox credentials separate.

## Controlled activation

1. Confirm the dynamic public-retail eligibility policy and owner-approved tax policy; keep `ORDER_MODE=production-disabled` until all checks pass. Variations without a verified pack quantity are intentionally unavailable until Square's public label or description supplies one.
2. Confirm the target Cloudflare account/profile and configure only the intended `https://api.cdawgssnackshack.com/geocon/api/*` custom-domain route. Keep GitHub Pages and the public site unchanged.
3. Run the project tests and an approved dry run:

```sh
./node_modules/.bin/wrangler deploy --env production --dry-run
```

4. In a separately approved activation commit, change `ORDER_MODE` to `production-enabled`, then deploy conservatively:

```sh
./node_modules/.bin/wrangler deploy --env production --strict --durable-objects-code-update-mode 'deferred 30s'
```

5. Use a single open-access smoke test: verify catalog access, an authoritative quote, an unavailable-date rejection, a residential-location rejection, the required Mira Mesa acknowledgment, the 96-cookie rejection, and a checkout-specific payment-status read. Do not create a live invoice unless explicitly authorized.
6. For a public-sale item and a regular item, verify the quote exposes one selected discount per line and that the best eligible price—not stacked discounts—is confirmed before any order is created.

## Kill switch and rollback

To stop checkout, deploy an owner-reviewed configuration with `ORDER_MODE=production-disabled` and verify `POST /geocon/api/orders` returns `403`. The known production-disabled pricing-policy release is `5f8f41a1-1980-4ca6-a159-c696b8e89ac2`; to roll back to it after identifying a bad enabled deployment:

```sh
./node_modules/.bin/wrangler rollback 5f8f41a1-1980-4ca6-a159-c696b8e89ac2 --env production --durable-objects-code-update-mode 'deferred 30s' --yes --message 'GEOCON checkout emergency disable'
```

Rollbacks do not roll back Durable Object state, Square orders, invoices, payments, or secret versions. Preserve all financial records.

## Sandbox reconciliation

The verified paid Sandbox invoice and its completed order must be preserved. Two diagnostic Sandbox artifacts are unpaid and open: `inv:0-ChDygw-4LWwj-OzVCavaeoPhEJkN` / `JaT9NeXrK1NG9AEeLpbvotDJwZ4F`, and `inv:0-ChA7VYCLQSafExQasCtn468UEJkN` / `bhIsZ1p02bsy7l7tzOSgv1gbYg4F`. Both have $0 paid and are not duplicate charges. Pending owner authorization, cancel or void only those exact Sandbox invoices/orders; never touch the paid record or production data.
