# DinkusKit Signifyd

Check a Signifyd fraud screening decision before shipping an order from
[DinkusKit Commerce](https://github.com/dinkuskit/commerce). Your store
decides whether to fulfill the order. A screening result alone does not
authorize shipment.

**Early preview (alpha).** This plugin targets the EmDash 1.8.0 sandbox and Signifyd API v3.
It needs a Signifyd account for provider screening.

## Try it locally

Build from this repository with Node 24.22.0. The test command builds
`dist/plugin.mjs` for the sandbox. The [plugin tests](https://github.com/dinkuskit/signifyd/blob/main/tests/plugin.test.mjs) cover orders
with and without a screening case. You can run them without submitting a live order.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

## Connect a store

- Select **Off**, **Sandbox** or **Live** in the Signifyd admin page.
  Start in **Sandbox** with test orders and synthetic shopper data.
  The plugin stores the API key in encrypted settings and sends it only to `api.signifyd.com`.
- Deliver `order.paid` and `order.shipped` events with
  [Courier](https://github.com/dinkuskit/courier) through the private
  `courier/inbox` route. The plugin keeps cases in its own storage.
- Forward the original webhook body and Signifyd headers to `webhook/ingest`.
  The plugin checks `SIGNIFYD-SEC-HMAC-SHA256` before applying an update.
  Repeating the same update has no further effect.
- Read `decision/read` from the store’s order workflow. The result can be
  `ACCEPT`, `HOLD`, `REJECT`, `PENDING` or `UNSCREENED`.

The optional [store helper](https://github.com/dinkuskit/signifyd/blob/main/src/store.mjs) supplies device fingerprint
script attributes, session IDs and webhook header extraction.

[DinkusKit](https://github.com/dinkuskit) · [Plugin manifest](https://github.com/dinkuskit/signifyd/blob/main/emdash-plugin.jsonc)
