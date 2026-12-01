# e3-api-server

HTTP server exposing `e3-core` operations as a REST API. The local
self-host counterpart to `e3-cloud` (closed-source, separate repo).

## The wire is beast2

Every request body and every answer that carries data is beast2 of a type
declared in `@elaraai/e3-types`, declared before the route is written — never
JSON. The only JSON on the wire is what `src/json-sites.spec.ts` lists, each
site with its reason (error bodies, the `{ url }` / `{ manifest }` pointer
answers, a JWT's parts, the built-in identity provider's OAuth and OIDC
answers); a new `JSON.stringify(`, `JSON.parse(`, `.json(` or
`application/json` fails that spec until it is listed with why it cannot be
beast2. A change to a route's types follows
[`docs/conventions/WIRE_MIGRATION.md`](../../../../docs/conventions/WIRE_MIGRATION.md):
a reader keeps no decoder for an earlier form, and refuses one it can see,
saying what to do.

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) — e3 lib-level overview.
- [`README.md`](./README.md) — the routes.
- [`../../design/e3-data-architecture.md`](../../design/e3-data-architecture.md) §3.17 — the API's data contracts: dataset transfer, downloads and the budget.
- [`../e3-api-client/CLAUDE.md`](../e3-api-client/CLAUDE.md) — the client this serves.
- [`../e3-core/CLAUDE.md`](../e3-core/CLAUDE.md) — the underlying programmatic API.
