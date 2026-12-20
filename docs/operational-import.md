# Local Operational Evidence Import

`LOCAL_OPERATIONAL_IMPORT` loads first-party seller operational data (units sold, returned units, gross revenue) from a local JSON or CSV file into the existing evidence store as `operational_sales` evidence. The existing deterministic analysis derives the `units_sold`, `gross_revenue` and `return_rate` metrics from that evidence. The import never writes metrics, analyses or decisions, and it never calls a provider (Apify, OpenAI or a seller API).

- Application entry: `importOperationalEvidence()` in `core/src/application/import-operational-evidence.js` is the only ingestion boundary.
- File adapters: `core/src/connectors/operational-import/operational-file.js` (thin parsers) and `core/src/application/import-operational-file.js` (file → importer).
- Grain: `PRODUCT_PERIOD`, meaning one product over one period. It is not an order, a customer, a session or an experiment unit.
- PII required: **no**. Do not include customer names, emails, phones or addresses. Unknown fields are rejected.

## Commands

```sh
# validate everything against the database, persist nothing
node core/src/cli.js import-operational sales.json --source seller-central --map mapping.json --dry-run

# import
node core/src/cli.js import-operational sales.csv --source seller-central --map mapping.json [--db <path>] [--json]
```

- `--format json|csv`: optional. By default the format comes from the file extension.
- `--json`: stdout carries only the structured result. Records are never printed.
- Exit codes: `0` = imported or no-op, `1` = rejected, `2` = usage error.

The products must already exist locally, i.e. they have been analyzed at least once. After an import, a normal `REUSE` analysis picks up the new evidence. The saved analysis is recomputed locally from stored evidence, without any provider call and without `REFRESH`/`FORCE`.

## Canonical JSON

The file is a top-level array. No other layouts are accepted.

```json
[
  {
    "externalProductId": "SELLER-SKU-001",
    "periodStart": "2026-01-01T00:00:00.000Z",
    "periodEnd": "2026-02-01T00:00:00.000Z",
    "unitsSold": 500,
    "returnUnits": 65,
    "grossRevenue": { "amount": 15950, "currency": "USD" }
  }
]
```

## Canonical CSV

The header row must contain exact, case-sensitive column names, each at most once. Unknown columns are rejected.

`externalProductId,periodStart,periodEnd,unitsSold,returnUnits,grossRevenueAmount,grossRevenueCurrency`

- `externalProductId`, `periodStart` and `periodEnd` are required columns.
- Format rules: comma separator, `"`-quoted fields with `""` escapes, LF or CRLF line endings, UTF-8 (a BOM is allowed).
- An empty cell means **unknown**, never zero.
- Cell values are never evaluated. A cell such as `=SUM(...)`, `+1`, `-1` or `@x` stays a string and is rejected wherever a number is expected.

## Field semantics

| Field | Rule |
|---|---|
| `externalProductId` | Required. Seller-side identity (SKU, variant id, …). It is **not** assumed to be an ASIN or a listing id. |
| `periodStart`, `periodEnd` | Required. `YYYY-MM-DD` (UTC midnight) or an ISO-8601 date-time with a zone. The period is half-open `[start, end)`, so `periodStart < periodEnd`. Jan 1→Jan 8 and Jan 8→Jan 15 are adjacent, not overlapping. |
| `unitsSold` | Non-negative integer, or absent (unknown). |
| `returnUnits` | Non-negative integer count of **returned units**, or absent (unknown). `0` means zero returns were observed. Refund money and cancellations are not returns and must not be converted into returned units. `return_rate` requires `returnUnits` for every period that has sales. |
| `grossRevenue` | `{ amount ≥ 0, currency: ISO-4217 code }`. Gross revenue is not net revenue, profit or margin. The currency must be explicit; there is no implicit currency and no FX conversion. |

At least one of `unitsSold`, `returnUnits` or `grossRevenue` is required.

Import time is stored as the evidence capture time. It is never confused with the observation period.

## Identity mapping

`--map` is required. It takes a flat JSON object that maps each `externalProductId` to the listing's external id (ASIN):

```json
{ "SELLER-SKU-001": "B012345678" }
```

A record whose id is missing from the map, or whose mapped listing does not exist locally, is rejected with `UNMAPPED_PRODUCT_IDENTITY`.

## Batch semantics

- **Atomic:** if any record fails, nothing from the batch is persisted. The checks and the writes run in one `BEGIN IMMEDIATE` transaction.
- **Idempotency key:** `source` + `externalProductId` + `periodStart` + `periodEnd`, after normalization.
  - Re-importing an exact semantic duplicate, including a duplicate within the same file, is skipped and counted in `recordsSkippedIdempotent`. If the whole batch is duplicates, `batchStatus` is `NOOP`.
  - Exact duplicates are a normal no-op, so `DUPLICATE_OBSERVATION` is not used as an error.
- **Conflict:** the same key with different values gives `CONFLICTING_OBSERVATION`. Nothing is overwritten. A missing `returnUnits` and `returnUnits: 0` count as different values.
- **Overlap:** for the same source and product, overlapping periods give `OVERLAPPING_PERIOD`. Adjacent periods are allowed.
- **Currency:** one source's revenue series for a product must use one currency. A mismatch, within the batch or against stored rows, gives `CURRENCY_MISMATCH`.
- **Several sources:** another `--source` may import the same product and period, because the evidence may legitimately coexist. However, analysis never adds sources together.
  - When a product has operational evidence from more than one source, `units_sold`, `gross_revenue` and `return_rate` become `UNAVAILABLE`.
  - The reason is `MULTIPLE_OVERLAPPING_OPERATIONAL_SOURCES` if the sources' periods overlap, otherwise `MULTIPLE_OPERATIONAL_SOURCES`.
  - Analysis never sums the sources and never picks one by insertion order.
- **Dry run:** runs parsing, normalization, identity, idempotency, conflict, overlap and currency checks against the real database, then rolls back. `recordsPlanned` reports what would be written.

## Limits and provenance

- File size limit: **5 MiB** (`DEFAULT_MAX_IMPORT_BYTES`), mapping file limit 1 MiB. The file is read through a bounded buffer, so larger files are rejected (`INVALID_SOURCE_DATA`) without being loaded.
- Each evidence row stores:

  | Column | Content |
  |---|---|
  | `source_type` | `manual_import` |
  | `source_reference` | `local-import:<source>` |
  | `source_method` | `local-operational-import-v1:<format>` |
  | `captured_at` | import time |
  | `sensitivity` | `BUSINESS_INTERNAL` |

- Each row's `raw_value` also holds a provenance trace:
  - `recordRef` (`row N` or `index N`)
  - file **basename** (never the absolute path)
  - SHA-256 of the file content (provenance only, not the observation identity)
  - the original `externalProductId`
  - the canonical listing id
- `BUSINESS_INTERNAL` evidence is not projected into the public evidence list of the delivery response.

## Result and error codes

```json
{ "status": "SUCCESS|REJECTED", "error": null, "errors": [{ "code", "message", "recordIndex", "recordRef", "field" }],
  "telemetry": { "recordsRead", "recordsValidated", "recordsImported", "recordsSkippedIdempotent", "recordsRejected",
                 "recordsPlanned", "batchStatus": "IMPORTED|NOOP|REJECTED", "dryRun", "providerCalls": 0 },
  "provenance": { "source", "sourceFile", "contentSha256", "format", "importedAt" } }
```

Error messages never echo record values or stack traces.

| Code | When |
|---|---|
| `INVALID_SOURCE_DATA` | Malformed file, wrong type or format, bad period, bad currency code, unknown field, file too large |
| `MISSING_REQUIRED_FIELD` | A required field is absent |
| `UNMAPPED_PRODUCT_IDENTITY` | No mapping, or the mapped listing is unknown |
| `CURRENCY_MISMATCH` | A source series would mix currencies. At analysis time this also appears as the reason prefix of `gross_revenue` |
| `OVERLAPPING_PERIOD` | Same source and product with overlapping periods |
| `CONFLICTING_OBSERVATION` | Same key with different values |
| `TRANSACTION_FAILED` | Persistence failed; the whole batch was rolled back |

## What this does not do

It has no HTTP import endpoint, no seller API, OAuth or connector, no order/customer/cohort semantics, no forecasting special case and no causal claims. A known return rate narrows the packaging-complaint knowledge gap, but returns are not attributed by reason, so the decision stays `PARTIAL`.
