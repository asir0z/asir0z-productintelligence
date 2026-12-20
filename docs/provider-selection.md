# First Real Provider Selection

- **Researched:** 2026-10-08, from official Shopify and Amazon documentation, linked in the source lists below.
- **Decision:** `AMAZON_SP_API_FIRST`.
- **Status:** research and design only. There is no connector, no credentials and no network code. The provider adapts to the canonical contracts (`operational-import.md`, `storefront-analytics-evidence.md`); the contracts do not change for the provider.

## Official sources

**Shopify**

- ShopifyQL in the GraphQL Admin API (`shopifyqlQuery`, `read_reports`): https://shopify.dev/docs/api/admin-graphql/latest/queries/shopifyqlQuery and https://shopify.dev/docs/apps/build/shopifyql/graphql-admin-api
- ShopifyQL schema index: https://shopify.dev/docs/api/shopifyql/latest/schemas
  - `sales`: https://shopify.dev/docs/api/shopifyql/latest/schemas/sales_revenue/sales
  - `returns`: https://shopify.dev/docs/api/shopifyql/latest/schemas/sales_revenue/returns
  - `sessions`: https://shopify.dev/docs/api/shopifyql/latest/schemas/sessions_and_behavior/sessions
- Order object (scopes, 60-day default window, `returns` and `refunds`): https://shopify.dev/docs/api/admin-graphql/latest/objects/Order
- Admin API rate limits: https://shopify.dev/docs/api/admin-graphql/latest and https://shopify.dev/docs/api/usage/rate-limits
- Auth (Dev Dashboard client credentials, access tokens): https://shopify.dev/docs/apps/build/dev-dashboard/get-api-access-tokens and https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens
- Session measurement update (Help Center): https://help.shopify.com/en/manual/reports-and-analytics/discrepancies/session-measurement-update

**Amazon Selling Partner API**

The docs host redirects from `developer-docs.amazon.com` to `developer-docs.amazon`, which is Amazon's own top-level domain.

- Analytics report types (`GET_SALES_AND_TRAFFIC_REPORT`, options, 2-year window, Brand Analytics role): https://developer-docs.amazon/sp-api/docs/report-type-values-analytics
- Sales and Traffic report JSON schema: https://github.com/amzn/selling-partner-api-models/blob/main/schemas/reports/sellerSalesAndTrafficReport.json
- Returns report types (merchant-fulfilled, 60-day range per request, roles): https://developer-docs.amazon/sp-api/docs/report-type-values-returns
- FBA report types (`GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA`): https://developer-docs.amazon/sp-api/docs/report-type-values-fba
- Self-authorization (Login with Amazon refresh token, private app in draft status): https://developer-docs.amazon/sp-api/docs/self-authorization
- Connecting (`x-amz-access-token`, `user-agent`, regional endpoints): https://developer-docs.amazon/sp-api/docs/connecting-to-the-selling-partner-api
- Usage plans and rate limits: https://developer-docs.amazon/sp-api/docs/usage-plans-and-rate-limits
- Registration (Professional selling account, primary user): https://developer-docs.amazon/sp-api/docs/sp-api-registration-overview and https://sell.amazon.com/developers
- Data Kiosk (GraphQL alternative for analytics; not used in the MVP): https://developer-docs.amazon.com/sp-api/docs/data-kiosk-api

## What each provider can actually supply

### Shopify

**Operational data**

The ShopifyQL `sales` schema provides, per `product_id` or `product_variant_id`:

- `gross_sales`: before discounts and returns; excludes taxes, shipping, duties and fees.
- `quantity_ordered`
- `net_items_sold`
- `reversed_quantity`: items removed from orders for *any* reason, including cancellations, edits and refunds.

These come at day or month grain, in the store currency.

The `returns` schema has `returned_quantity` with `return_line_item_reason`. Its time axis is the date the item was added to a return. It identifies the product only by `product_variant_sku_at_time_of_sale` and `line_item_id`, not by `product_id`.

Admin `Order` objects expose `returns` and `refunds`. By default only the last 60 days of orders are readable; more requires `read_all_orders`, which needs approval.

**Funnel data**

The ShopifyQL `sessions` schema has these, **for the whole shop only**:

- `sessions`
- `pageviews`
- `sessions_with_cart_additions`
- `sessions_that_reached_checkout`
- `sessions_that_completed_checkout`

The schema documents **no product dimension**. Session flags (`session_viewed_product`) say that a product was touched, not which one, and `products_viewed` is a distinct-count total. Product-level sessions, views, cart additions and checkouts are **not** constructible. Product impressions exist only for the Shop channel (`shop_product_impressions`), which is a different surface from the storefront.

Shopify also changed how sessions are measured in a September 2026 rollout, so session series are discontinuous across that date.

**Access and auth**

- `shopifyqlQuery` needs the `read_reports` scope and API version 2025-10 or later. The docs mention Level 2 protected-customer-data access for customer fields.
- Auth uses Dev Dashboard client credentials. Each token lasts 24 hours and is renewable, and this only works when the app and store are in the same organization. Stores in other organizations need the authorization-code grant.
- Rate limits use a calculated-cost leaky bucket: about 1000 points available, 50 points/s restore in the documented sample, and at most 1000 cost per query. Bulk operations handle large reads.
- Free development stores make testing easy.

### Amazon SP-API

**`GET_SALES_AND_TRAFFIC_REPORT`** (Brand Analytics role, JSON output)

- `dateGranularity`: DAY, WEEK or MONTH. `asinGranularity`: PARENT, CHILD or SKU.
- `dataStartTime` must be within the last 2 years.
- `salesAndTrafficByAsin` holds totals **over the whole report date range**, with no date per row. So one report request equals one canonical period. Each row has:
  - `salesByAsin`: `unitsOrdered`, `orderedProductSales {amount, currencyCode}` and `totalOrderItems`.
  - `trafficByAsin`: `sessions` (browser + mobile app), `pageViews`, `unitSessionPercentage` (= unitsOrdered / sessions) and `buyBoxPercentage`, plus B2B variants.
- `salesAndTrafficByDate` holds totals for the whole account per date. It includes `unitsRefunded` and `refundRate`, which are refunds, not returns.

**Returns**

- **FBA:** `GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA` gives one row per return: return-date, order-id, sku, asin, quantity, reason, detailed-disposition and status. It is updated daily and requires the Amazon Fulfillment role.
- **Merchant-fulfilled:** `GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE` gives ASIN, SKU, return quantity, reason code and dates, with at most 60 days per request. It requires the Inventory and Order Tracking role.

**Not provided:** add-to-cart, checkout starts and storefront impressions. Brand Analytics search reports carry impressions, but at a search-query grain that does not fit.

**Access and auth**

- You need a Professional selling account and a developer profile.
- A private app can self-authorize while still in draft status. A Login with Amazon refresh token is exchanged for a 1-hour access token sent in `x-amz-access-token`.
- Rate limits are per operation (rate and burst) for each selling partner and app pair. For Sales and Traffic, the docs advise about 3 requests per 5 minutes and 7–30 day ranges.
- The official pages reviewed list no per-call monetary fee. Confirm current pricing before going to production.

## Canonical coverage matrix

| Canonical | Shopify source | Amazon source | Compatibility | Transformation | Known limitation |
|---|---|---|---|---|---|
| unitsSold | `sales.quantity_ordered` (or `net_items_sold`) by product, day | `salesByAsin.unitsOrdered`, one report per period | Good | Sum variants up to the product (Shopify); none (Amazon CHILD) | Amazon counts *ordered* units; later cancellations are not removed. Shopify `net_items_sold` subtracts every kind of reversal. |
| returnUnits | `returns.returned_quantity` (by return date, keyed by variant SKU at sale) | FBA/MFN returns report `quantity` per ASIN, by return date | Medium | Count returns in the period, merged into the same source series as the sales | Dated by return, not by sale. **`reversed_quantity` and `unitsRefunded` are not returns.** |
| grossRevenue | `sales.gross_sales` (excludes tax, shipping, fees) | `salesByAsin.orderedProductSales` | Good (Shopify) / Medium (Amazon) | Amount plus currency, never converted | Whether Amazon's figure includes tax must be checked against a sample in Step 2. Never use `total_sales`, `net_sales`, payouts or profitability. |
| impressions | Not available per product | Not available | n/a | Leave out (unknown) | — |
| sessions | Whole-shop only, **not product** | `trafficByAsin.sessions` | No (Shopify) / Good (Amazon) | Amazon: direct, with an explicit `measurementDefinition` | Amazon sessions are not unique visitors. B2B is reported separately and not added in. |
| productViews | Not available per product | `trafficByAsin.pageViews` (detail-page views) | Amazon: Good | Direct | A page view is not a session. Browser and app views are combined. |
| addToCart | Whole-shop `sessions_with_cart_additions` only | Not available | No / n/a | Leave out | `view_to_cart_rate` stays unavailable. |
| checkoutStarts | Whole-shop only | Not available | No / n/a | Leave out | — |
| purchases | Whole-shop `sessions_that_completed_checkout` | `salesByAsin.totalOrderItems` | No (Shopify) / Medium (Amazon) | Amazon: order items, with the definition labeled | An order item is not a purchasing session or a unit. The derived rate matches Amazon's order-item session percentage, not `unitSessionPercentage`. |

## Semantic mismatches (never map by name)

- **Refund is not a return.** Shopify `reversed_quantity` also counts cancellations and edits. Amazon `unitsRefunded` and `refundRate` cover refunds, including returnless refunds. Neither becomes `returnUnits`.
- **Order is not a purchase event, and units are not order items.** Amazon `unitSessionPercentage` (units / sessions) is not the canonical `session_to_purchase_rate`. Lagrange derives rates from raw numerators and denominators only; precomputed percentages are never imported.
- **A session is not a unique person, and a page view is not a product view** on Shopify. On Amazon, `pageViews` *are* detail-page views of that ASIN.
- **Shop-level is not product-level.** Assigning Shopify shop sessions to a product would invent a grain.
- **Gross figures differ.** Amazon `orderedProductSales` (price × units ordered) is not Shopify `total_sales` (which includes tax and shipping), net sales, payouts or profit.
- **Measurement breaks.** Shopify's September 2026 session change and Amazon's 2022 changes (mobile-app sessions added, B2B split out) create breaks within a series. These belong in `measurementDefinition` or a new series, not stitched together silently.

## Grain mapping

| Surface | Source grain | Canonical target | Safe? |
|---|---|---|---|
| Amazon Sales & Traffic, CHILD, one report per period | ASIN × report window | PRODUCT_PERIOD and PRODUCT_PERIOD_FUNNEL | Yes. Never mix PARENT, CHILD and SKU granularity for the same listing. |
| Amazon Sales & Traffic `byDate` | ACCOUNT_DAY | — | No (not product-level) |
| Amazon returns reports | RETURN_LINE (ASIN, return-date) | Count per period → `returnUnits` | Yes, if summed by return date and merged into the same source series |
| Shopify `sales` by product, day | PRODUCT_DAY or VARIANT_DAY | PRODUCT_PERIOD | Yes |
| Shopify `sessions` | SHOP_DAY | — | **No** |
| Shopify `returns` | RETURN_LINE (variant SKU at sale) | PRODUCT_PERIOD | Only through an explicit SKU → product map |

## Identity and variants

- **Amazon.** The resolver key is `(marketplaceId, childAsin)`. It resolves to the listing whose external id is that ASIN on the same marketplace. Seller SKUs and parent ASINs are never treated as the listing ASIN. The request uses `asinGranularity=CHILD`, so each row maps 1:1 to a listing. Rows that are unmapped or parent-only fail with `IDENTITY_UNMAPPED`. SKU-granularity rows are never summed with CHILD rows.
- **Shopify (future).** `product_id` maps to a Shopify-channel listing through an explicit mapping. Variants are rolled up to the product exactly once, from the variant-level sales query. A Shopify SKU is never treated as an ASIN.

## Decision: AMAZON_SP_API_FIRST

The default hypothesis was Shopify first. It is **rejected**, for these reasons:

1. **Decision value.** The proven lifts come from decisions synthesized from the *Amazon listing's* public reviews. First-party evidence must attach to that same listing. Amazon data does this natively by ASIN and marketplace. Shopify data would describe a different channel listing that Lagrange cannot yet analyze publicly.
2. **Contract coverage.** Amazon gives product-level `sessions`, `productViews` and `purchases` in one series, plus `unitsSold`, `grossRevenue` and (through returns reports) `returnUnits`. This covers both evidence families, so it can narrow both the packaging and the handmade-look gaps. Shopify cannot produce any product-level funnel stage, so the handmade-look gap could not move.
3. **Semantic quality.** Shopify's operational semantics are cleaner (`gross_sales` excludes tax). Amazon's funnel is the only one at the right grain. Both have refund-vs-return traps, handled as described above.
4. **Time to first value.** Shopify is faster: a free dev store, client credentials and GraphQL. Amazon needs a Professional account, a developer profile and role approval. This counts against Amazon but does not outweigh points 1 and 2.
5. **Architectural learning.** Shopify would test channel neutrality sooner. Amazon tests the harder parts first: report polling, per-period windows, restatements and role gating.

**Counter-case taken seriously.** The existing intelligence is built around Amazon, ASIN identity already exists, and Sales & Traffic maps directly onto the funnel contract. These points support the selection.

**Main risk.** Sales & Traffic requires the **Brand Analytics** role, which may depend on Brand Registry. Step 2 is fixture-first and is not blocked by this. Before live work (Step 3), verify role availability for the target seller. If the role cannot be obtained, the funnel coverage argument fails and this decision must be revisited, with Shopify operational-only as the fallback.

## MVP (deliberately narrow)

- **Surfaces:**
  - `GET_SALES_AND_TRAFFIC_REPORT` with `asinGranularity=CHILD`, one report per calendar month.
  - Returns: `GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA`, added in Step 5. Merchant-fulfilled returns come later.
- **Observations:** one `OperationalSalesObservation` and one `StorefrontFunnelObservation` per (listing, month).
- **Fields:**
  - Operational: `unitsSold` = unitsOrdered; `grossRevenue` = orderedProductSales; `returnUnits` = summed returns quantity once returns are in scope, otherwise absent (unknown).
  - Funnel: `sessions`, `productViews` = pageViews, `purchases` = totalOrderItems. `impressions`, `addToCart` and `checkoutStarts` stay absent.
  - B2B fields are excluded.
- **measurementDefinition:** `amazon-sales-traffic:v1:child-asin:browser+app:order-items`.
- **Source label:** one per (seller account, marketplace), for example `amazon-sp-<opaque>-<marketplace>`. Returns counts are merged into the *same* operational observation for the period. If they came under a second source label, analysis would see multiple operational sources and refuse to aggregate (by design).
- **Identity:** explicit `(marketplaceId, childAsin)` → existing listing, as above.
- **History:** up to 24 calendar months, bounded by the provider's 2-year limit.
- **Incremental sync:** re-request the current month and the previous month (still restating) on each sync. Closed months older than the revision window are not re-requested.
- **Permissions:** read-only.
  - Brand Analytics role for Sales & Traffic.
  - Amazon Fulfillment role for FBA returns, needed only from Step 5.
  - No restricted data token, no PII roles and no write operations.
- **Provenance:** stored in the existing evidence row.
  - `source_type = provider_sync`
  - `source_reference = amazon-sp:<opaque account>:<marketplaceId>`
  - `raw_value = { reportType, reportId, reportDocumentId, documentSha256, periodStart, periodEnd, childAsin, marketplaceId, fetchedAt }`

  Tokens, buyer ids, order ids and raw report documents are never stored. Rows are `BUSINESS_INTERNAL`.
- **Failures:** follow the repository's `{ ok:false, error:{ code, message } }` and importer `REJECTED` conventions.
  - `AUTH_REQUIRED`, `AUTH_EXPIRED`, `PERMISSION_DENIED` (role missing)
  - `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`
  - `REPORT_PENDING` (report not yet `DONE`), `INVALID_PROVIDER_RESPONSE`
  - `IDENTITY_UNMAPPED`, `PARTIAL_PROVIDER_DATA`
- **Non-goals:**
  - customer or cohort ingestion, and any PII
  - advertising attribution, A/B testing or causal inference
  - write actions or inventory changes
  - accounting reconciliation or settlement data
  - blending providers, and B2B metrics
  - Shopify; Amazon Data Kiosk

## Sync, idempotency and revisions

- **Pipeline:**

  ```
  provider report (in memory) -> Amazon normalizer -> canonical observations
    -> the existing import boundaries (importOperationalEvidence / importStorefrontFunnelEvidence)
    -> evidence table -> existing analysis
  ```

  There are no provider-specific tables. Raw report documents are **not persisted**; reproducibility comes from `reportId` plus the document SHA-256. Persisting raw documents would bring retention and redaction duties for no analytic gain, because the canonical rows hold every value the analysis uses.
- **Idempotency.** The observation key is (source, listing, period, definition). An exact re-sync is a `NOOP`, the same as local import today.
- **Revisions.** Providers legitimately restate recent data: late orders, cancellations and returns posted later. The policy:
  - Inside a *revision window* (the current and previous month, while the provider marks data provisional), a changed value **supersedes** the earlier observation. A new row is written that cites the row it replaces, and analysis uses only the latest row per key. This keeps an audit trail and keeps the evidence ids that REUSE invalidation relies on.
  - Outside the window, a changed value is a `CONFLICTING_OBSERVATION` and needs operator review.
  - Local file imports keep their current rule: they are immutable and conflicts are errors.

  Superseding is now built, provider-independently, in the import boundaries (`revisionPolicy`; see `docs/evidence-revisions.md`). Choosing the Amazon window and wiring it into the sync remains Step 5.
- **Cost model.** These are external acquisitions. They have no per-call fee (verify), but they cost rate limit and polling latency, since reports are asynchronous: `createReport` → poll `getReport` → `getReportDocument`. A sync is planned as *N period reports* within the rate budget and kept separate from REUSE (local) work. It must never be triggered implicitly by an analysis request.

## Implementation sequence

1. **Step 2 — fixture-first normalizer.** Use an official-shape Sales & Traffic fixture (taken from the schema sample) and the Amazon normalizer to produce canonical observations, then feed them through the existing import boundaries, evidence store and metrics. There is no network code. Tests cover:
   - field mapping; unknown vs zero
   - CHILD-only identity and unmapped ASINs
   - B2B fields excluded; precomputed percentages ignored
   - provenance without secrets
   - period-per-report windows
   - the Step 7 funnel lift reproduced from Amazon-shaped data
2. **Step 3 — auth and config boundary.** Login with Amazon refresh token held outside the repo (environment or secret store) and access-token exchange. Failure mapping. No live call in CI.
3. **Step 4 — live read-only smoke.** Manual and opt-in: one month and one ASIN. Verify the Brand Analytics role, whether `orderedProductSales` includes tax, and that the real document matches the fixture.
4. **Step 5 — history and revisions.** Twenty-four month backfill and incremental sync. Add the supersede policy and merge FBA returns into the operational series. Add a REUSE golden showing packaging and handmade-look lift from Amazon-shaped evidence.

## Test plan (later steps)

| Area | What the tests check |
|---|---|
| Normalization | Report rows → canonical fields; B2B fields ignored; percentages ignored |
| Identity | ASIN plus marketplace mapped; SKU and parent ASIN rejected; no double-counting across granularities |
| Unknown vs zero | `0` sessions → observed zero (rate undefined); absent returns → unknown |
| Partial data | Funnel without add-to-cart or checkout → only `session_to_purchase_rate` |
| Report chunks | One observation per period report; overlapping windows rejected |
| Revisions | Supersede inside the window; conflict outside it; exact re-sync is a `NOOP` |
| Provenance and PII | No tokens, buyer data or order ids in rows or responses |
| Metrics and decisions | Existing metrics derived; lift preserved; causal and cohort eligibility unchanged |
| Failures | Provider errors and 429 responses → structured codes |

## Backlog carried forward (unchanged)

- Funnel forecasting is not wired.
- Cross-source compatibility is not modeled.
- There is no warning for funnel stages that are out of order.
- Some decision-gap text is English-only in the Turkish locale.
- Old history reports are normalized on read, not rewritten.
- The malformed-operational-row edge case remains.
