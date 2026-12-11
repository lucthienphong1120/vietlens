# @horsemoon/contracts

This package holds the contracts shared by web (TS), gateway (Go) and Python (docs/02-architecture.md §3, docs/06-upgrade-plan.md R3).

| File | Content |
|---|---|
| `canonical/*.schema.json` | JSON Schema 2020-12: `labels` (enum keys + Vietnamese labels), `meta`, `locked`, `symbol`, `quote`, `ohlcv-bar`, `bars-columnar`, `stock-row`, `stock-view`, `sector-wave`, `news-item`, `market-regime` |
| `bff.openapi.yaml` | OpenAPI 3.1 for the gateway's internal `/internal/v1/*` routes, matching the web `MarketSource` |
| `entitlements.yaml` | Plans (VND prices) and per-tier entitlements from docs/01-product-spec.md §4 |
| `model-params.yaml` | Thresholds for `services/py/analytics` from docs/10-analytics-methodology.md |
| `scripts/gen-ts.mjs` | Generates `gen/ts/gateway.ts` (openapi-typescript); `--check` fails when it is stale |
| `gen/ts/gateway.ts` | Generated TS types, imported as `@horsemoon/contracts/gateway` |
| `fixtures/gateway/*.json` | Gateway `{data, meta}` responses, validated by `check.mjs` and used by web and Go tests |
| `scripts/check.mjs` | Dependency-free check, described below |

Conventions:
- Canonical market types (`quote`, `ohlcv-bar`) use đồng as integers.
- View types (`stock-row`, `stock-view`, `sector-wave`) are UI-shaped. They use display units and Vietnamese labels, the same as `apps/web/src/data/*.json`.

## Check

```bash
pnpm --filter @horsemoon/contracts check     # or: node packages/contracts/scripts/check.mjs
```

The check verifies that:
- every schema parses and declares draft 2020-12;
- every `$id` is unique;
- every `$ref` resolves, including JSON pointers and the `$ref`s in `bff.openapi.yaml`;
- the label enums match `x-labels` and the Go and Python copies;
- every item in `apps/web/src/data/{stocks,sectors,news}.json` and every `data`/`meta` in `fixtures/gateway/*.json` has the schema's required keys, with valid types and enum values.

Those fixtures are the first contract test.

`task gen` generates the TS types (`pnpm --filter @horsemoon/contracts gen`; `pnpm --filter @horsemoon/contracts test` fails when they are stale). Go and Pydantic generation is deferred (ADR 0003): Go keeps hand-written structs, checked against `fixtures/gateway/*.json` by round-trip tests. A fixture changes only together with its schema.
