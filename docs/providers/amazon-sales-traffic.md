# Amazon Sales & Traffic Adapter (fixture-first)

Status: Phase 5 / Step 2. This adapter has no network code, no auth and no credentials.

| Piece | File |
|---|---|
| Normalizer (pure) | `core/src/connectors/amazon-sp-api/sales-traffic-normalizer.js` |
| Persistence (existing canonical import boundaries) | `core/src/application/import-amazon-sales-traffic.js` |
| Fixtures | `core/test/fixtures/amazon-sp-api/` |
| Tests | `core/test/amazon-sales-traffic.test.js`, `core/test/golden-amazon-sales-traffic.test.js` |

## Official source

- Report type: `GET_SALES_AND_TRAFFIC_REPORT`.
- Schema: [`sellerSalesAndTrafficReport.json`](https://github.com/amzn/selling-partner-api-models/blob/main/schemas/reports/sellerSalesAndTrafficReport.json), rechecked 2026-10-08.
- Report options: https://developer-docs.amazon/sp-api/docs/report-type-values-analytics

The fixtures are synthetic in their values but follow the official structure:

- top-level `reportSpecification`, `salesAndTrafficByDate` and `salesAndTrafficByAsin`
- every required `salesByAsin` and `trafficByAsin` field, plus `salesByDate` and `trafficByDate`
- non-zero B2B fields and a deliberately misleading `unitSessionPercentage`

One discrepancy: the schema's own example uses `mobilePageViews`, but the defined property is `mobileAppPageViews`. The fixtures follow the property definitions.

| Fixture | Contents |
|---|---|
| `sales-traffic-2026-01-us.json` | January, US (`ATVPDKIKX0DER`); child ASINs `B0FIXTURE1` and `B0SIBLING2`; 120 units vs 100 order items |
| `sales-traffic-2026-02-us-zero.json` | February (28 days), all activity zero |
| `sales-traffic-2026-01-uk.json` | The same ASIN in the UK (`A1F83G8C2ARO7P`), in GBP |

Malformed, unmapped, parent, SKU and period-boundary cases are built in the tests as mutations of these fixtures.

## Grain and period

- **Grain.** Only `reportOptions.asinGranularity = CHILD` is supported. The schema default is PARENT, which is rejected.
  - A row without `childAsin` (a parent aggregate) gives `UNSUPPORTED_REPORT_GRAIN`.
  - A row with `sku` gives `UNSUPPORTED_REPORT_GRAIN`, since SKU rows would double-count a child ASIN.
  - `salesAndTrafficByDate` is account-level and is ignored.
- **One report = one period.** `salesAndTrafficByAsin` rows hold totals over the whole report range.
  - Amazon `dataStartTime` and `dataEndTime` are inclusive `YYYY-MM-DD` dates. They become the half-open period `[start 00:00Z, end + 1 day 00:00Z)`.
  - The MVP accepts exactly one calendar month per report; anything else gives `UNSUPPORTED_REPORT_PERIOD`.
  - Dates are treated as UTC midnights, like date-only local imports. Amazon's reporting time zone for these dates still needs confirming in the live smoke.

## Mapping

| Amazon | Canonical | Note |
|---|---|---|
| `salesByAsin.unitsOrdered` | operational `unitsSold` | Units ordered |
| `trafficByAsin.sessions` | funnel `sessions` | Browser + mobile app; not unique people |
| `trafficByAsin.pageViews` | funnel `productViews` | Detail-page views of this ASIN |
| `salesByAsin.totalOrderItems` | funnel `purchases` | Order items, **not** units (120 units ≠ 100 order items) |
| `salesByAsin.orderedProductSales` | — (`grossRevenue` left unknown) | Validated as money (`amount ≥ 0`, ISO-4217 code, one currency per report), never persisted |

The following are **ignored:**

- every `*Percentage` field, including `unitSessionPercentage`. Lagrange derives `session_to_purchase_rate` as purchases ÷ sessions.
- every `*B2B` field, which is not added to the base counts
- the browser and mobileApp splits, and `buyBoxPercentage`
- all of `salesAndTrafficByDate`, including `unitsRefunded` and `refundRate`, which are refunds and not returns

The following are **unknown,** left absent and never set to zero: `impressions`, `addToCart`, `checkoutStarts` and `returnUnits`.

Resulting metrics come only from the existing analyzers. No Amazon-specific metric keys exist.

| Family | Available | Unavailable, with a coded reason |
|---|---|---|
| Operational | `units_sold` | `gross_revenue`, `return_rate` |
| Storefront funnel | `storefront_sessions`, `product_view_count`, `purchase_count`, `session_to_purchase_rate` | impressions, add-to-cart, checkout and the other three rates |

## Money and gross revenue

The schema describes `orderedProductSales` only as "price of products × units sold". It says nothing about tax, shipping or promotions. Marketplace price conventions also differ: US prices exclude tax, while EU prices include VAT. The canonical operational contract has no definition label that could carry that difference.

So **`grossRevenue` is deliberately not mapped in Step 2.** Confirming tax treatment per marketplace is a required check in the live smoke (Step 4). Mapping it later means adding `grossRevenue: { amount, currency: currencyCode }`, with no FX conversion and no summing across currencies.

## Identity and source

- **Identity.** The explicit resolver maps `"<marketplaceId>:<childAsin>"` to a listing external id (`createExplicitAmazonIdentityResolver`).
  - The same ASIN in another marketplace never resolves implicitly.
  - Seller SKUs and parent ASINs are never used as listing identity.
  - Any unmapped supported row rejects the whole document with `IDENTITY_UNMAPPED`, and nothing persists.
- **Source series.**
  - `source = amazon-sp-api.<opaqueAccountRef>.<marketplaceId>`
  - `source_reference = amazon-sp-api:<opaqueAccountRef>:<marketplaceId>`
  - `source_type = official_api` (from the existing evidence vocabulary)
- **Funnel measurement definition:** `amazon-sales-traffic:v1:child-asin:browser-and-app:order-items`. It contains no volatile ids. A future change in how Amazon measures these counts becomes a new definition and therefore a new series.

## Persistence, provenance and privacy

- **Persistence.** The adapter calls `importOperationalEvidence` and `importStorefrontFunnelEvidence` (with provider source options) inside **one** transaction per report document. The adapter writes no SQL.
  - An exact repeat of the same report is a `NOOP`.
  - A changed value for the same period is a `CONFLICTING_OBSERVATION` and rolls back both families.
  - Provider revisions (superseding within a revision window): the generic mechanism exists (`docs/evidence-revisions.md`), but this adapter does not pass a `revisionPolicy` yet. Wiring it is deferred to the sync step.
- **Provenance.** Each row's `raw_value` holds: provider, reportType, schema, reportId, reportDocumentId, documentSha256, marketplaceId, the opaque accountRef, childAsin, parentAsin, the report row and fetchedAt. `captured_at` is the fetch time.
- **Never stored:** raw report documents, tokens, buyer data, order ids or file paths.
- **Privacy.** Rows are `BUSINESS_INTERNAL`, and delivery projects only `PUBLIC` evidence. No PII is required.

## Normalization errors

| Code | When |
|---|---|
| `INVALID_PROVIDER_RESPONSE` | Malformed or missing required field, wrong reportType, duplicate childAsin, empty report, non-opaque account ref |
| `UNSUPPORTED_REPORT_GRAIN` | Not CHILD, a parent-only row or a SKU row |
| `UNSUPPORTED_REPORT_PERIOD` | Not exactly one calendar month |
| `UNSUPPORTED_MARKETPLACE` | Malformed marketplace, or the report's marketplace differs from the requested one |
| `INVALID_MONEY` | Malformed `orderedProductSales`, or mixed currencies |
| `IDENTITY_UNMAPPED` | No explicit mapping for (marketplaceId, childAsin) |

Messages never echo provider values.

## Decision effect (golden)

The golden imports January plus a zero-activity February for `B0FIXTURE1`.

- **Handmade-look OPPORTUNITY:** the lift is `MATERIAL`. It adds `session_to_purchase_rate` (100/1500 = 6.67%) and the `storefront` domain. It stays PARTIAL, MEDIUM/MEDIUM, with no attribution and no preference lift.
- **Packaging WEAKNESS:** the lift is `NONE`. Sales & Traffic has no returns, so the return-incidence gap stays open.
- **Completeness:** `quality.dataCompleteness` moves from 14/16 to 19/29.

## Next

- **Step 3:** auth and config boundary (Login with Amazon refresh token outside the repo, access-token exchange, failure mapping).
- **Later:** a live read-only smoke, which also confirms tax treatment, the reporting time zone and the Brand Analytics role. After that come returns reports, backfill, incremental sync and revisions.
