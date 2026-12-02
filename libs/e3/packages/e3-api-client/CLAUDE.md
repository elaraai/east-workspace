# e3-api-client

Stateless HTTP client for remote e3 repositories. BEAST2-serialized
over the wire.

## The wire is beast2

Every request body and every answer that carries data is beast2 of a type
declared in `@elaraai/e3-types`, declared before the route is written — never
JSON. The only JSON on the wire is what `src/json-sites.spec.ts` lists, each
site with its reason (error bodies, the `{ url }` / `{ manifest }` pointer
answers, a JWT's parts); a new `JSON.stringify(`, `JSON.parse(`, `.json(` or
`application/json` fails that spec until it is listed with why it cannot be
beast2. A change to a route's types follows
[`docs/conventions/WIRE_MIGRATION.md`](../../../../docs/conventions/WIRE_MIGRATION.md):
a reader keeps no decoder for an earlier form, and refuses one it can see,
saying what to do.

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) — e3 lib-level overview.
- [`../e3-api-server/README.md`](../e3-api-server/README.md) — the routes.
- [`../../design/e3-data-architecture.md`](../../design/e3-data-architecture.md) §3.17 — the API's data contracts: dataset transfer, downloads and the budget.
- [`../e3-api-server/CLAUDE.md`](../e3-api-server/CLAUDE.md) — the server side this client talks to.
- [`../e3-api-tests/CLAUDE.md`](../e3-api-tests/CLAUDE.md) — compliance tests this client must pass.
