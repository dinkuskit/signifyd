# @dinkuskit/signifyd

Signifyd API v3 fraud screening and chargeback guarantee for DinkusKit Commerce stores running EmDash 1.8.0. The plugin sends sale or checkout events directly from its sandbox to Signifyd, stores decisions in its own collection, and records fulfillment events before shipment workflows proceed.

## How it works

- Commerce sends `order.paid` and `order.shipped` events to the private `courier/inbox` route. Screening can be disabled, set to sandbox, or set to live in the Signifyd admin page.
- The merchant's Signifyd API key is stored as an encrypted plugin secret and sent only to `api.signifyd.com` using HTTP Basic authentication.
- A store can forward the exact raw bytes and Signifyd webhook headers to the private `webhook/ingest` route. The plugin verifies `SIGNIFYD-SEC-HMAC-SHA256` before applying an idempotent decision update.
- The private `decision/read` route returns the current `ACCEPT`, `HOLD`, `REJECT`, `PENDING`, or `UNSCREENED` state for order workflows.
- The optional `@dinkuskit/signifyd/store` helper provides Signifyd device-fingerprint script attributes, random session IDs, and webhook header extraction without inline script execution.

The package targets `emdash@1.8.0` and the EmDash sandbox. It does not require an intermediary service.

## Development

Requires Node `24.22.0`.

```sh
npm install
npm run typecheck
npm test
```
