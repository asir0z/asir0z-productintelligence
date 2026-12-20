# Amazon SP-API auth and configuration boundary

Status: Phase 5 / Step 3. This module exchanges a Login with Amazon (LWA) refresh token for an access token and builds an authenticated request context. It makes **no report request**, reads no seller data and creates no evidence. Nothing here has been run against the real Amazon endpoints; every test uses a fake transport.

| Part | Location |
|---|---|
| Config, secrets, regions, errors | `core/src/connectors/amazon-sp-api/config.js` |
| LWA token exchange, cache, request context | `core/src/connectors/amazon-sp-api/auth.js` |
| Tests (offline, fake transport and clock) | `core/test/amazon-sp-api-auth.test.js` |

## Research

Rechecked on **2026-10-08** against the official Amazon documentation:

- Connecting to the SP-API (LWA token request and response, required headers): https://developer-docs.amazon/sp-api/docs/connecting-to-the-selling-partner-api
- Self-authorization: https://developer-docs.amazon/sp-api/docs/self-authorization
- SP-API endpoints: https://developer-docs.amazon/sp-api/docs/sp-api-endpoints
- Marketplace IDs: https://developer-docs.amazon/sp-api/docs/marketplace-ids
- IAM / SigV4 removal: https://developer-docs.amazon/sp-api/changelog/sp-api-will-no-longer-require-aws-iam-or-aws-signature-version-4
- Analytics report roles (Brand Analytics): https://developer-docs.amazon/sp-api/docs/report-type-values-analytics

## Current auth model

- **LWA is required.** Every SP-API request carries an LWA access token in the `x-amz-access-token` header.
- **AWS IAM is not required.** Since **2023-10-02**, Amazon has not required IAM users or roles for SP-API, in any region.
- **AWS Signature Version 4 is not required.** Since the same date Amazon ignores SigV4 signatures and authorizes with the LWA token alone. The official "Connecting" example sends no signing information.
- So no IAM credential, no SigV4 signer and no `Authorization` header exist in this code. The `awsRegion` value in `SP_API_REGIONS` is descriptive only.

Required headers on every SP-API request, per the "Connecting" page. `AmazonRequestContext.requestHeaders()` produces all of them except `host`:

| Header | Value |
|---|---|
| `host` | the regional endpoint host. **Set by the runtime, not by us** (Step 4 review): Node's `fetch` derives Host from the request URL and silently replaces a manual value. Because the URL is always the regional endpoint, the requirement is still met. |
| `x-amz-access-token` | the LWA access token |
| `x-amz-date` | request time, `YYYYMMDDTHHMMSSZ` |
| `user-agent` | `Lagrange-ProductIntelligence/<version> (Language=JavaScript; Platform=Node.js)` |

## Configuration

Secrets come **only from the environment**. They are never read from arguments, CLI flags, files in the repository or fixtures. Non-secret values may come from the environment or be passed structurally; passed values take precedence.

| Field | Kind | Environment variable | Validation |
|---|---|---|---|
| `clientId` | secret | `LAGRANGE_AMAZON_SP_API_CLIENT_ID` | printable ASCII, no spaces, 1–2048 bytes |
| `clientSecret` | secret | `LAGRANGE_AMAZON_SP_API_CLIENT_SECRET` | same |
| `refreshToken` | secret | `LAGRANGE_AMAZON_SP_API_REFRESH_TOKEN` | same |
| `accountRef` | non-secret | `LAGRANGE_AMAZON_SP_API_ACCOUNT_REF` | opaque `[A-Za-z0-9][A-Za-z0-9_-]{0,47}`, so no email address or legal name |
| `marketplaceId` | non-secret | `LAGRANGE_AMAZON_SP_API_MARKETPLACE_ID` | must be an official marketplace ID |
| `region` | non-secret, optional | (argument only) | `NA`, `EU` or `FE`, and must match the marketplace |

The client ID is not a secret by OAuth's definition. It is still handled as one: it never appears in errors, logs or introspection.

Placeholder example (not real values):

```sh
export LAGRANGE_AMAZON_SP_API_CLIENT_ID='amzn1.application-oa2-client.<placeholder>'
export LAGRANGE_AMAZON_SP_API_CLIENT_SECRET='<placeholder>'
export LAGRANGE_AMAZON_SP_API_REFRESH_TOKEN='Atzr|<placeholder>'
export LAGRANGE_AMAZON_SP_API_ACCOUNT_REF='acct-main'
export LAGRANGE_AMAZON_SP_API_MARKETPLACE_ID='ATVPDKIKX0DER'
```

Do not commit a `.env` file containing these.

`resolveAmazonSpApiConfig({ env })` validates everything **before any network operation**. It returns `{ ok: true, config }` or `{ ok: false, error }`. The error lists offending **field names** in `details.missing` / `details.invalid` and never their values. The three secrets are held privately inside an `AmazonSpApiCredentials` object. Its `JSON.stringify`, `util.inspect`, string coercion and `Object.keys` output show only `[REDACTED_AMAZON_SP_API_CREDENTIALS]`.

`describeAmazonSpApiConfig({ env })` is the only introspection. It reports `clientIdConfigured`, `clientSecretConfigured` and `refreshTokenConfigured` as booleans, plus the non-secret `accountRef` and `marketplaceId`.

## Regions and marketplaces

The marketplace is always explicit and is never inferred from an ASIN. Its region is looked up in the official table, and the endpoint is derived from that region. An explicit `region` that disagrees with the marketplace is rejected as `AMAZON_CONFIG_INVALID` rather than silently used.

| Region | Endpoint | Marketplaces |
|---|---|---|
| NA | `https://sellingpartnerapi-na.amazon.com` | CA, US, MX, BR |
| EU | `https://sellingpartnerapi-eu.amazon.com` | IE, ES, UK, FR, BE, NL, DE, IT, SE, ZA, PL, EG, TR, SA, AE, IN |
| FE | `https://sellingpartnerapi-fe.amazon.com` | SG, AU, JP |

All 23 marketplace IDs in `MARKETPLACE_REGION` were compared with the official table on 2026-10-08.

## Self-authorization (operator, outside Lagrange)

The operator does this by hand; Lagrange never automates browser authorization and never sees or stores an authorization code.

1. Register as a developer and create a **private** SP-API app. Draft status is enough: Amazon states a private app can be self-authorized in draft because it never needs publishing.
2. Sign in as the account's **Primary User**. Then either:
   - in Seller Central, go to *Apps and Services → Develop Apps*, or
   - in the Solution Provider Portal, open *Manage Authorizations*.
3. Choose **Authorize app** for the account. Each click issues a new refresh token. Issuing a new one does not invalidate earlier ones, so revocation and rotation are the operator's job.
4. Put the refresh token, client ID and client secret into the environment (or a secret store that exports them). Never put them in the repository, CLI arguments, logs or URLs.

Amazon documents no fixed expiry for refresh tokens. Apps also have an authorization limit; check it before authorizing.

## Token exchange

`createAmazonAuth({ transport, clock, timeoutMs, skewMs }).getRequestContext(config)` builds the request below.

- `POST https://api.amazon.com/auth/o2/token`
- `content-type: application/x-www-form-urlencoded;charset=UTF-8`
- Body fields: `grant_type=refresh_token`, `refresh_token`, `client_id`, `client_secret`. There is no `scope`, because Amazon forbids `scope` alongside a refresh token.

The transport is injectable. It receives `{ url, method, headers, body, signal }` and returns `{ status, text }`. The default uses Node's built-in `fetch`, so no SDK or new dependency is involved.

Response validation requires:
- `access_token`: a non-empty, printable string of at most 2048 bytes
- `token_type`: `bearer`
- `expires_in`: an integer from 1 to 86400. Amazon issues 3600, one hour.

Any other field is ignored and dropped, including the `refresh_token` that Amazon echoes back.

**Timeout:** 10 s by default. On timeout the request is aborted through `AbortSignal`, and the call fails as `PROVIDER_UNAVAILABLE` with `reason: TIMEOUT`.

**Retries:** none. A failure is returned immediately and is not cached, so the caller's next explicit call tries again.

## Token lifecycle

- **Access token:** held **in process memory only**. It lives in a per-instance `Map` and, privately, in `AmazonRequestContext`. It is never written to SQLite, evidence, analyses, history, provenance, reports or delivery.
- **Refresh token:** external only, read from the environment on every resolve. It is never persisted.
- **Cache key:** SHA-256 of `clientId + refreshToken`, so the key holds no secret. One token serves every marketplace in that authorization.
- **Expiry:** the token is stored with `expiresAt = clock() + expires_in` (milliseconds). The clock reading is taken after the response arrives, which errs early.
- **Safety skew:** 60 s. A cached token counts as expired once `now >= expiresAt − 60s`. Against a one-hour token this costs under 2% of its life and guarantees a request never starts with a token about to lapse. The behaviour is deterministic: it is tested with an injected clock and no sleeps.
- **Single-flight:** concurrent callers with the same auth identity share one in-flight exchange. This applies per process only; there is no distributed locking.
- **Process restart:** clears the cache, and the next call exchanges again. `clear()` does the same in tests.
- **Telemetry:** counters `authAttempted`, `authSucceeded`, `authFailed` and `authCacheReused` are available via `auth.telemetry()`. These are provider infrastructure counters. They are not business evidence and not part of `ProductIntelligenceResponse`.

## Safe failure codes

`AmazonSpApiError` uses a closed vocabulary, the Step 3 subset of the codes chosen in `docs/provider-selection.md`. Its JSON form is `{ name, code, message, provider, status?, oauthError?, reason? }`. The message is static and the error has no `cause` chain. It never includes the provider response body or a stack trace. `oauthError` is surfaced only when it is one of the standard OAuth error codes, so a provider-controlled string is never echoed.

| Situation | Code |
|---|---|
| Missing env / config field | `AMAZON_CONFIG_MISSING` (`details.missing`: field names) |
| Malformed field, unknown marketplace, wrong region | `AMAZON_CONFIG_INVALID` (`details.invalid`: field names) |
| No credentials object | `AUTH_REQUIRED` |
| `invalid_grant` (refresh token expired or revoked; LWA does not distinguish) | `AUTH_REQUIRED`: the operator must re-authorize |
| `invalid_client`, HTTP 401, other 4xx | `AUTH_REQUIRED` |
| `unauthorized_client`, HTTP 403 | `PERMISSION_DENIED` |
| HTTP 429 | `RATE_LIMITED` |
| HTTP 5xx, `server_error`, `temporarily_unavailable` | `PROVIDER_UNAVAILABLE` |
| DNS failure, connection reset, abort | `PROVIDER_UNAVAILABLE` (`reason: NETWORK`) |
| Timeout | `PROVIDER_UNAVAILABLE` (`reason: TIMEOUT`) |
| Non-JSON, wrong shape, invalid token or expiry | `INVALID_PROVIDER_RESPONSE` |

Step 4 added the Reports API codes `INVALID_REQUEST`, `REPORT_PENDING`, `REPORT_CANCELLED` and `REPORT_FATAL` (see `amazon-live-smoke.md`). `AUTH_EXPIRED` is still not a code. Cached tokens are refreshed before they expire, and SP-API reports an expired token as a plain 403, which can't be told apart from a missing role without parsing provider text.

Why a separate class rather than `ConnectorError`: `ConnectorError` is the scraping connector's vocabulary, and its codes map to HTTP statuses in `server.js`. This boundary is not exposed over HTTP or the CLI in Step 3. It follows the same pattern as `ConnectorError` (a closed code list, `{ code, message, details }`, and the `{ ok: false, error }` result shape).

## Brand Analytics

`GET_SALES_AND_TRAFFIC_REPORT` requires the **Brand Analytics** role. A successful token exchange proves only that the credentials are valid. It does not prove the role.

**Brand Analytics role = UNVERIFIED until the Step 4 live smoke.** No permission check is faked here.

## Step 3 non-goals

- No live LWA or SP-API call in tests or CI.
- No `createReport`, `getReport`, `getReportDocument`, report polling or report download.
- No seller business data, no evidence, metrics or decisions, and no change to `ProductIntelligenceResponse`.
- No IAM, SigV4 or restricted data tokens (RDT).
- No browser authorization automation, no stored authorization codes and no persisted tokens.
- No retries, backoff, distributed locking or historical sync.
- No returns reports.

The next step is Step 4: an explicitly opt-in, one-month, one-child-ASIN, read-only live smoke, after an auth and security review.
