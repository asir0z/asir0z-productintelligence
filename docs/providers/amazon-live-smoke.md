# Amazon Sales & Traffic live smoke

Status: Phase 5 / Step 4. The client, the smoke and the offline tests are done. **The live run has not happened yet:** no credentials are configured on the development machine, so the state is `BLOCKED_AUTH_CONFIGURATION` (see [Live result](#live-result)).

| Part | Location |
|---|---|
| Reports API client (4 operations) | `core/src/connectors/amazon-sp-api/reports-client.js` |
| Smoke orchestration | `core/src/application/amazon-sales-traffic-smoke.js` |
| CLI | `node core/src/cli.js amazon-smoke-sales-traffic` |
| Tests (offline fake Amazon, plus 1 gated live test) | `core/test/amazon-sp-api-reports.test.js` |
| Auth and config boundary (Step 3) | `docs/providers/amazon-auth.md` |

## Research (rechecked 2026-10-08)

Official sources:

- Request a report: https://developer-docs.amazon/sp-api/docs/request-a-report
- Verify that report processing is complete: https://developer-docs.amazon/sp-api/docs/verify-that-report-processing-is-complete
- Retrieve a report: https://developer-docs.amazon/sp-api/docs/retrieve-a-report
- Reports API model, which gives the paths, status codes, enums and usage plans: https://github.com/amzn/selling-partner-api-models/blob/main/models/reports-api-model/reports_2021-06-30.json
- Analytics report types (`GET_SALES_AND_TRAFFIC_REPORT`, role, options): https://developer-docs.amazon/sp-api/docs/report-type-values-analytics
- Sales & Traffic schema: https://github.com/amzn/selling-partner-api-models/blob/main/schemas/reports/sellerSalesAndTrafficReport.json
- Connecting (headers), endpoints, marketplace IDs, IAM/SigV4 changelog: see `amazon-auth.md`

What they establish:

| Operation | Request | Success | Usage plan |
|---|---|---|---|
| createReport | `POST /reports/2021-06-30/reports` with `reportType`, `marketplaceIds` (1–25), `dataStartTime`, `dataEndTime`, `reportOptions` | 202 `{ reportId }` | 0.0167 req/s, burst 15 |
| getReport | `GET /reports/2021-06-30/reports/{reportId}` | 200 Report with `processingStatus` | 2 req/s, burst 15 |
| getReportDocument | `GET /reports/2021-06-30/documents/{reportDocumentId}` | 200 `{ reportDocumentId, url, compressionAlgorithm? }` | 0.0167 req/s, burst 15 |
| download | plain `GET` of the pre-signed `url`, which expires after **5 minutes** | bytes, GZIP when `compressionAlgorithm = GZIP` | — |

- **`processingStatus` values:**
  - `IN_QUEUE` and `IN_PROGRESS`: keep polling.
  - `DONE`: a `reportDocumentId` is available.
  - `CANCELLED`: cancelled, which includes "no data to return".
  - `FATAL`: Amazon stopped processing; an error document may exist.
- **`GET_SALES_AND_TRAFFIC_REPORT`:**
  - Sellers only, and requires the **Brand Analytics** role. Output is JSON.
  - `dateGranularity` is `DAY`/`WEEK`/`MONTH` (default DAY). `asinGranularity` is `PARENT`/`CHILD`/`SKU` (default PARENT).
  - `dataStartTime` must be within the last two years. WEEK and MONTH ranges are expanded to that granularity.
  - Amazon advises "up to three times every five minutes" and asks clients to wait before retrying after a 429.
- **Schema dates:** `reportSpecification.dataStartTime` and `dataEndTime` are dates ("the time component is ignored"), and the official example is inclusive.
- **Encryption:** Amazon requires reports to be encrypted at rest and says unencrypted report content must never be stored on disk, even temporarily. The smoke therefore keeps the document **in memory only**.

## Exact bounded scope

- **One** account (opaque `accountRef`) and **one** marketplace: `marketplaceIds: [marketplaceId]`, sent to that marketplace's own regional endpoint.
- **One** child ASIN: `asinGranularity: CHILD`. If the report also contains other ASIN rows, every row is shape-validated, but **only the target row is persisted**. The rest of the seller report is never ingested.
- **One** completed calendar month: `dateGranularity: MONTH`, from `YYYY-MM-01T00:00:00Z` to `YYYY-MM-<last>T23:59:59Z`. The current or a future month and anything older than two years are rejected before any call.
- Read-only: no cancel, no schedules, no other report type, no returns, no write operation of any kind.

## Opt-in and configuration

Nothing happens unless **`LAGRANGE_AMAZON_LIVE_SMOKE=1`**. Any other value, including `true`, means the smoke is skipped. The normal test suite never sets this flag, and no module makes a network call when it is imported.

| Variable | Kind |
|---|---|
| `LAGRANGE_AMAZON_SP_API_CLIENT_ID` | secret |
| `LAGRANGE_AMAZON_SP_API_CLIENT_SECRET` | secret |
| `LAGRANGE_AMAZON_SP_API_REFRESH_TOKEN` | secret |
| `LAGRANGE_AMAZON_SP_API_ACCOUNT_REF` | non-secret, opaque |
| `LAGRANGE_AMAZON_SP_API_MARKETPLACE_ID` | non-secret |
| `LAGRANGE_AMAZON_SMOKE_CHILD_ASIN` | non-secret (or `--asin`) |
| `LAGRANGE_AMAZON_SMOKE_MONTH` | non-secret, `YYYY-MM` (or `--month`) |
| `LAGRANGE_AMAZON_SMOKE_PUBLIC_CAPTURE` | optional, gated live test only (CLI: `--public-capture <path>`) |

There are **no secret CLI flags**. Load secrets from a secret store into the environment of a single shell, so they never appear in shell history. If anything is missing, the smoke stops **before any provider request**. It reports the missing **variable names** only, never values.

```sh
# operator, after exporting the variables above from a secret store
LAGRANGE_AMAZON_LIVE_SMOKE=1 node core/src/cli.js amazon-smoke-sales-traffic --month 2026-09 > smoke-result.json
```

- **stdout** is the sanitized JSON result.
- **stderr** is one line naming the state.
- **Exit code:** `0` for SUCCESS, `3` when skipped (no opt-in), and `1` for any BLOCKED state or TARGET_NOT_PRESENT.

The gated test `LIVE Amazon Sales & Traffic smoke` in `amazon-sp-api-reports.test.js` runs the same function under the same opt-in, and skips otherwise.

## Call sequence and budget

1. **LWA token exchange:** 1 call. The token is then cached for the rest of the run.
2. **`createReport`:** 1 call.
3. **`getReport`:** bounded polling. The interval is 15 s (minimum 1 s) and the deadline is 10 min, which allows at most 41 polls. Polling stops at `DONE`, `CANCELLED`, `FATAL`, the deadline or the cap. Waiting uses an injected `sleep`, never a busy loop.
4. **`getReportDocument`:** 1 call.
5. **Document download:** 1 call. It is sent **without SP-API headers**, so the access token never reaches the storage host. The pre-signed URL is non-enumerable and never serialized.
6. GZIP is decoded in memory with a 50 MB cap.

The result records the actual counts: `calls = { lwa, spApi, createReport, getReport, getReportDocument, documentDownload }`.

**Rate limits:** a 429 maps to `RATE_LIMITED` and ends the run. There are **no automatic retries** of any operation. The operator reruns later, keeping within Amazon's 3-per-5-minutes guidance for this report.

**Timeouts:**
- LWA: 10 s.
- Each SP-API request and the download: 15 s.
- In all cases the request is aborted through `AbortSignal`, and the failure is `PROVIDER_UNAVAILABLE` with `reason: TIMEOUT`.

## Headers (review point resolved)

What the code sends to SP-API: `x-amz-access-token`, `x-amz-date`, `user-agent: Lagrange-ProductIntelligence/0.1 (Language=JavaScript; Platform=Node.js)`, `accept: application/json`, plus `content-type: application/json` on createReport. The result records header **names** only.

The Host header is handled by the runtime. A loopback test on Node 24 confirmed that `fetch` silently replaces a manually set `host` with the URL's host. So Step 3's `requestHeaders()` no longer emits `host`. Because the URL is always the marketplace's regional endpoint, Amazon's Host requirement is still met. Two regression tests cover this:
- `requestHeaders()` does not contain `host`.
- A loopback server receives the URL-derived Host.

No `Authorization` header, IAM credential or SigV4 signature is ever sent.

## Error boundary (review point resolved)

`AmazonSpApiError` (in `config.js`) is a closed vocabulary that is separate from `ConnectorError`:
- Auth and config: `AMAZON_CONFIG_MISSING`, `AMAZON_CONFIG_INVALID`, `AUTH_REQUIRED`, `PERMISSION_DENIED`.
- Provider: `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `INVALID_PROVIDER_RESPONSE`, `INVALID_REQUEST`.
- Report lifecycle: `REPORT_PENDING`, `REPORT_CANCELLED`, `REPORT_FATAL`.

Messages are static. SP-API error codes are surfaced (`providerError`) only from a closed set, so provider messages are never echoed. There is no `cause` chain and no stack in the serialized form.

| SP-API response | Code |
|---|---|
| 401 | `AUTH_REQUIRED` |
| 403 | `PERMISSION_DENIED` (missing role or unauthorized marketplace; SP-API does not distinguish them) |
| 429 | `RATE_LIMITED` |
| 5xx, network failure, timeout | `PROVIDER_UNAVAILABLE` |
| 400, 404, other 4xx | `INVALID_REQUEST` |
| malformed 2xx body or document | `INVALID_PROVIDER_RESPONSE` |

**HTTP mapping is not needed now.** No Amazon operation is reachable from `server.js`; the smoke is programmatic or CLI only. If a provider route is ever exposed over HTTP, `ERROR_STATUS` in `server.js` will need explicit entries for these codes, because unknown codes currently fall back to 500. That is backlog.

## Smoke states

| State | Meaning |
|---|---|
| `SKIPPED_NO_OPT_IN` | the flag is absent; no traffic |
| `BLOCKED_AUTH_CONFIGURATION` | config missing or invalid, or LWA/SP-API rejected the credentials (401) |
| `BLOCKED_PERMISSION` | LWA succeeded, but createReport was denied (403). The smoke records `brandAnalyticsAccess: NOT_AVAILABLE`. It tries no other report type and attempts no escalation. |
| `BLOCKED_PROVIDER` | 429, 5xx, network failure, timeout, `REPORT_PENDING`, `REPORT_CANCELLED` or `REPORT_FATAL` |
| `BLOCKED_SEMANTIC_VALIDATION` | the document is not JSON, its shape differs from Step 2, its period is wrong, the import was rejected, or a secret was found in an output surface |
| `TARGET_NOT_PRESENT` | the target child ASIN is not in the report, which includes an empty report. No other product is substituted. |
| `SUCCESS` | the full boundary was validated |

## Document validation

`describeSalesAndTrafficShape` compares the real document with the Step 2 assumptions. It reports field **names** and **presence** only, never values:
- the top-level keys
- the `reportSpecification` shape
- whether the target row was found
- `childAsin`, `trafficByAsin.sessions`, `trafficByAsin.pageViews`, `salesByAsin.totalOrderItems`, `salesByAsin.unitsOrdered` and `salesByAsin.orderedProductSales`, each reported as `PRESENT`, `MISSING` or `WRONG_TYPE`
- whether B2B fields and precomputed percentages are present
- any field names not seen in the official schema

The whole document then goes through the unchanged Step 2 normalizer. If the shape differs (a missing or renamed field, PARENT grain, a period that isn't one month), the run stops with `BLOCKED_SEMANTIC_VALIDATION` and **nothing is persisted**. The fix is a normalizer change plus a sanitized fixture reproducing the difference. Canonical evidence is never patched by hand.

Mapping (unchanged from Step 2):

| Amazon | Canonical |
|---|---|
| `sessions` | sessions |
| `pageViews` | productViews |
| `totalOrderItems` | purchases |
| `unitsOrdered` | unitsSold |

- Impressions, add-to-cart, checkout starts and return units remain **unknown**: they are absent, not zero.
- An observed zero stays an observation. A missing required field is a malformed document, never a zero.
- Amazon's `*Percentage` fields are never canonical. Lagrange derives its own rates.
- B2B fields are excluded and never added to the base counts.

**Period:** the inclusive Amazon dates are converted to the half-open period `[YYYY-MM-01T00:00Z, next month 00:00Z)`. The smoke asserts that this equals the requested month. Amazon's reporting time zone for these dates is still unconfirmed and should be observed in the first live run.

## orderedProductSales and grossRevenue: still not mapped

- The official schema defines `orderedProductSales` only as "the amount of ordered product sales, calculated by multiplying the price of products and the number of units sold".
- The analytics report page lists it with no definition.
- Neither source mentions tax, VAT, shipping or promotions.
- Marketplace price conventions differ: US prices exclude tax, while EU prices include VAT.

So **`grossRevenue` stays UNKNOWN**. A real report can confirm only the field's *shape*, never its accounting semantics, and numeric values are never used to infer tax treatment. The money value is still validated (amount ≥ 0, ISO-4217 code, one currency per report) and never persisted.

## Persistence and analysis

- **Database:** the smoke always writes to an **isolated** database. By default this is a fresh OS temp directory, deleted afterwards; the CLI cannot point the smoke at the long-lived DB. It writes through the existing `importAmazonSalesAndTraffic`, which feeds the existing operational and funnel import boundaries and the existing evidence table. There is no Amazon-specific table and no SQL in the client.
- **Identity:** the mapping is explicitly `(marketplaceId, childAsin) → listing`. A listing for the target is created in the isolated database if it doesn't exist.
- **Idempotency:** the same document is imported twice, and the second import must be `NOOP` with zero new rows.
- **Provenance fields:** provider, reportType, schema, reportId, reportDocumentId, documentSha256, marketplaceId, accountRef, childAsin, parentAsin, reportRow, fetchedAt. The raw document is never persisted.
- **Analysis:** with a local public capture (`--public-capture`), the existing pipeline runs once as a baseline and then twice in REUSE mode. The first REUSE must do one local re-analysis and the second must not recompute; REUSE never calls Amazon. The smoke reports metric availability and high-level decision deltas: sufficiency, knowledge gaps, classification/priority/confidence changes and causal claims, which must be 0. Without a capture, analysis is skipped honestly, because the smoke never starts a public acquisition.
- `ProductIntelligenceResponse` stays at v1.0, with no Amazon fields, metrics or decision types.

## Security

- The result contains only states, booleans, field names, header names and call counts. It has no tokens, secrets, pre-signed URL, raw rows, business values, account reference or temp paths.
- **Leak scan:** at the end of every run the smoke scans the result, every row of every table in the smoke database, the raw database files and every delivery contract. It looks for the client ID, client secret, refresh token and the actual access token. A hit becomes `SECRET_LEAK_DETECTED` and the run is not reported as SUCCESS.
- The document text is dropped after processing, and the temporary database directory is removed.
- Offline tests drive every failure path with obvious fake secrets echoed in provider bodies and assert that none of them appear in any surface.

## Live result

| Item | Value |
|---|---|
| Date | 2026-10-08 |
| Configuration | `LAGRANGE_AMAZON_LIVE_SMOKE`, `LAGRANGE_AMAZON_SP_API_CLIENT_ID`, `..._CLIENT_SECRET`, `..._REFRESH_TOKEN`, `..._ACCOUNT_REF`, `..._MARKETPLACE_ID`, `LAGRANGE_AMAZON_SMOKE_CHILD_ASIN` and `LAGRANGE_AMAZON_SMOKE_MONTH` are all unset |
| State | `BLOCKED_AUTH_CONFIGURATION`; no live call made |
| Brand Analytics | UNVERIFIED |
| Real document shape, reporting time zone | unverified |

To close Step 4, the operator configures the variables locally and runs the command above. The result JSON answers every remaining question.

## Deferred

Historical backfill, incremental sync, provider revisions, returns reports, multi-marketplace, multi-account, scheduling and any HTTP provider surface.
