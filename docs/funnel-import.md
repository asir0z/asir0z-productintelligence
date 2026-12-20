# Local Funnel Import

This import loads first-party storefront funnel evidence from a local file. It is provider-independent: no connector, no OAuth and no network calls.

Data flows like this:

```
local JSON/CSV
  -> parser
  -> importStorefrontFunnelEvidence()        (the one ingestion boundary)
  -> StorefrontFunnelObservation             (PRODUCT_PERIOD_FUNNEL, domain/storefront-funnel.js)
  -> existing evidence table                 (storefront_funnel, BUSINESS_INTERNAL)
  -> analyzeListingSnapshot                  (deriveStorefrontFunnelMetrics — the single metric owner)
  -> DecisionItem                            (praise OPPORTUNITY only)
  -> ProductIntelligenceResponse v1.0
```

- **Programmatic:** `importStorefrontFunnelFile({ filePath, source, mappingPath, dbPath, format?, dryRun? })`
- **CLI:** `node core/src/cli.js import-funnel <file> --source <label> --map <mapping.json> [--format json|csv] [--dry-run] [--json] [--db <path>]`

The CLI exits with 0 when the batch is imported or is a no-op, 1 when it is rejected, and 2 on a usage error. It never prints record values.

## Formats

**JSON** is a top-level array of records:

```json
[{ "externalProductId": "STORE-PRODUCT-77", "measurementDefinition": "store-sessions-def-a",
   "periodStart": "2026-01-01", "periodEnd": "2026-02-01",
   "impressions": 12000, "sessions": 1000, "productViews": 800, "addToCart": 160, "checkoutStarts": 110, "purchases": 80 }]
```

**CSV** uses these exact headers, each at most once:

```
externalProductId,periodStart,periodEnd,measurementDefinition,impressions,sessions,productViews,addToCart,checkoutStarts,purchases
```

`externalProductId`, `periodStart` and `periodEnd` are required. Header matching is exact (no fuzzy names), and unknown columns or fields are rejected.

## Field rules

- **Periods:** ISO-8601 dates or date-times, half-open `[start, end)`.
- **Measures:** at least one, each a non-negative integer.
- **Unknown is not zero.** A missing field or an empty CSV cell means the value is unknown. `0` means the source observed zero.
- **Formulas are never evaluated.** A cell such as `=1+1` stays a string, so it fails count validation.
- **Identity:** an explicit mapping file (`{ "<externalProductId>": "<listing external id>" }`) is required. An unmapped id is rejected before anything is persisted, even if it looks like an ASIN.

## Ingestion rules

The importer shares its result and telemetry contract with the operational import.

- **Atomic.** The whole batch runs in one `BEGIN IMMEDIATE` transaction. One bad record means nothing persists.
- **Observation identity** is source + canonical product + measurementDefinition + period.
  - An exact re-import is a `NOOP`.
  - Same identity with different values gives `CONFLICTING_OBSERVATION`. The import never uses last-write-wins.
- Overlapping periods within one series give `OVERLAPPING_PERIOD`. Adjacent periods are fine.
- A source carries one `measurementDefinition` per product. A different definition, or an absent one, gives `INCOMPATIBLE_SOURCE_SEMANTICS`, so definitions are never stitched. Different sources import independently, but analysis never adds them together (`MULTIPLE_FUNNEL_SOURCES`).
- **Provenance:** `source_reference` is `local-import:<label>`. The raw value holds only the file basename, SHA-256, record ref, external id and canonical listing id.
- **Privacy:** rows are `BUSINESS_INTERNAL` and never projected into consumer evidence. Only derived metrics are delivered.
- **Limits:** the file read is capped at 5 MiB.

Error codes:

| Code | When |
|---|---|
| `INVALID_SOURCE_DATA` | malformed file or record, bad type, period, field or label, or file too large |
| `MISSING_REQUIRED_FIELD` | a required field is missing, or no measure is present |
| `UNMAPPED_PRODUCT_IDENTITY` | no mapping, or the mapped listing is unknown |
| `INCOMPATIBLE_SOURCE_SEMANTICS` | one source would carry two measurement definitions |
| `OVERLAPPING_PERIOD` | periods in one series overlap |
| `CONFLICTING_OBSERVATION` | same identity, different values |
| `TRANSACTION_FAILED` | persistence failed and the batch was rolled back |

## REUSE

A saved analysis is stale when any locally imported evidence set (`operational_sales` or `storefront_funnel`) differs from the evidence ids its metrics cite (`isSavedAnalysisStale`). REUSE then re-analyzes locally, with zero provider and model calls. A second REUSE with no evidence change does not recompute.

# Decision Sufficiency Lift from Funnel Evidence

The golden test is `core/test/golden-funnel-sufficiency-lift.test.js`. It analyzes the V5 fixture product `B0FIXTURE1` and imports six monthly periods from one source with one definition.

| | Before (public only) | After (+ funnel history) |
|---|---|---|
| Handmade-look praise | positive theme exists | positive theme exists |
| Buyer behavior | unknown | session-to-purchase 571/6900 (8.28%), view-to-cart 1145/5520 (20.74%) |
| Feature attribution | unknown | **still unknown** |
| Preference lift | unknown | **still unmeasured** |
| Sufficiency | PARTIAL | **PARTIAL** (lift `MATERIAL`) |
| Confidence / priority / classification | MEDIUM / MEDIUM / OPPORTUNITY | unchanged |
| Packaging WEAKNESS (control) | operational gap | unchanged, lift `NONE` |

Rates are ratios of sums, never averages of monthly rates. The praise item adds `session_to_purchase_rate` and `view_to_cart_rate` (whichever is available), the `storefront` source domain and the funnel evidence ids.

Its gap narrows from "conversion/engagement unavailable" to "funnel behavior observed, but not attributed to this praised theme; preference lift unmeasured". Evidence improves, but the decision stays PARTIAL. Causal eligibility stays INELIGIBLE, there are 0 causal claims, the cohort is ineligible, and forecasting does not use the funnel series.

Negative controls run through the pipeline:

- 0 purchases over 500 sessions is an observed 0%.
- 0 sessions gives `ZERO_DENOMINATOR`, and the gap is unchanged.
- Missing sessions give `MISSING_DENOMINATOR`, and the gap is unchanged.
- A partial funnel narrows the gap with view-to-cart only.
- Two sources leave every funnel metric unavailable, and the gap is unchanged.
