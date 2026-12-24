# Agent Contract

Public repository for `@dinkuskit/signifyd`, a sandboxed Signifyd API v3 plugin for EmDash. Treat every committed byte as public. Never commit credentials, customer data, or production configuration.

## Verify

Requires Node `>=24.15.0 <25` (`.nvmrc`: `24.22.0`).

```sh
npm install
npm run typecheck
npm test
```

`npm test` builds and validates the EmDash plugin, checks the Registry bundle against the 128 KiB backend limit, and runs all Node test suites.

## Boundaries

- Keep all API traffic on `https://api.signifyd.com`; the plugin manifest declares only `network:request` and that host.
- Keep the Signifyd API key in encrypted plugin settings. Never return it from admin pages, logs, route responses, or errors.
- Receive commerce events only through the private `courier/inbox` route. Do not read or write Commerce-owned order records.
- Verify webhook HMAC signatures over the exact raw request bytes before any state change.
- Do not commit, publish, deploy, or modify a live store without explicit authorization.
