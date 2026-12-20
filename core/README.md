# Product Intelligence Core

Domain model, deterministic analysis, and SQLite persistence for Product
Intelligence. Marketplace-independent, no external service dependency —
this is the foundation that should still make sense after Amazon/Apify/the
AI provider/Telegram/web all change.

**This is the canonical application layer, not yet the production runtime.**
The live product today is `../workflows/*.json` (n8n) + Gotenberg + Telegram,
documented in the root README. `core/` does not run in that pipeline yet —
see `../docs/planning/PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md`
for exactly what stays in n8n, what migrates here, and what's next.

## Scope

PKG-01: domain + persistence. PKG-02: generic marketplace connector contract
+ Amazon connector (offline, fixture-backed). PKG-03: live Apify acquisition
adapter + application service + dev CLI. **Core Convergence phase:**
deterministic (non-AI) analysis layer, an `AnalysisResult`/`Metric`/`Finding`
domain vocabulary, a provider-neutral `IntelligenceProvider` contract (null
provider only — no real AI provider wired in), and a medium-independent
`ReportModel` persisted alongside the analysis that produced it.
**Production Integration phase** (branch `feature/pi-production-integration`,
not yet merged/deployed): a localhost/internal-network-only HTTP execution
boundary (`src/server.js`) n8n can call instead of reconstructing Amazon
logic node-by-node, structured observability events, an HTML report
renderer, and a repo-side (not-yet-applied-live) edit to
`workflows/Product_Intelligence.json`. Still no `pi` TUI — see
`../docs/planning/PRODUCT-INTELLIGENCE-V1-AMAZON-VERTICAL-SLICE-PLAN.md`,
`../docs/planning/PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md`,
and `../docs/planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md`
for the roadmap.

## Runtime

Plain Node.js (ES modules), **zero npm dependencies**. Uses Node's built-in `node:sqlite` (`DatabaseSync`), `node:test`, and `fetch` — all stable in this repo's Node version (24.x) with no experimental flag required. Requires Node ≥ 22.5.

## Layout

```
src/domain/            id/timestamp helpers, ProductRequest, ProductIdentity,
                        Metric, Finding (draft), AnalysisResult, IntelligenceInsight,
                        ReportModel — plain-object factories, no classes
src/analysis/           deterministic-analyzer.js — non-AI Metrics/Findings from Evidence
                        analysis-diff.js — deterministic diff vs the one previous analysis (embedded in report-amazon as `changeSince`)
                        metric-history.js — deterministic whole-trajectory history across all analyses (history-amazon)
                        metric-anomalies.js — deterministic anomaly flags over that history, per source observation (history-amazon)
                        history-analyzer.js — deterministic classified change diff between two persisted analyses (changes-amazon)
src/intelligence/        provider-neutral IntelligenceProvider contract + null provider
src/persistence/        db.js (init + migrations), repository.js (persistence API)
src/persistence/migrations/  numbered SQL files, applied once each, tracked in schema_migrations
src/connectors/          generic marketplace-connector.js + errors.js
src/connectors/amazon/    amazon-connector.js, amazon-input.js, amazon-normalizer.js,
                          capabilities.js, fixture-source.js (offline), apify-source.js (live)
src/application/         inspect-amazon-product.js — identify -> acquire -> normalize -> persist
                          analyze-product.js — the above + deterministic analyze -> report
                          run-amazon-report.js — the core execution boundary (CLI + HTTP both call this)
                          compare-product-history.js — read-only diff of a listing's two latest persisted analyses
                          request-normalizer.js — legacy Telegram/Web field names -> canonical request
                          bootstrap-context.js — shared default tenant/store/channel-account setup
src/observability/       events.js — one JSON-line run-event shape, emitted to stderr only
src/rendering/            html-report-renderer.js — ReportModel -> HTML (Gotenberg call stays in n8n)
src/cli.js               dev/machine validation entry point (not the pi TUI)
src/server.js             localhost/internal-network-only HTTP execution boundary (not yet deployed live)
test/                     node:test suite — no network, no Docker, no AI, no Apify credential
```

## Usage

```js
import { initDb, getHealth } from './src/persistence/db.js';
import { createRepository } from './src/persistence/repository.js';

const db = initDb(); // defaults to ../data/product-intelligence.db (gitignored)
const repo = createRepository(db);
console.log(getHealth(db)); // { database: 'healthy', schema_version: 2 }
```

## Tests

```
npm test
```

Runs fully offline against temporary/in-memory SQLite databases — no network, Docker, Apify, Telegram, n8n, or AI provider required.

## Live Amazon validation (opt-in, not part of `npm test`)

```
APIFY_TOKEN=... npm run inspect-amazon -- <amazon-url-or-asin> [--json]
```

Requires `APIFY_TOKEN` set in your own shell (never paste it into chat). Only reuses an existing completed Apify run's dataset — never starts a new run on its own (see `src/connectors/amazon/README.md` for why, and for current live-validation status).

Offline dry run, no token needed:

```
node src/cli.js inspect-amazon B0FIXTURE1 --fixture test/fixtures/amazon/raw-product.json --json
```

## Deterministic analysis + report (Core Convergence phase)

Runs the full identify → acquire → normalize → persist → analyze → report
pipeline (`src/application/analyze-product.js`), still offline with
`--fixture`, still no AI provider (deterministic-only — the null
`IntelligenceProvider`):

```
node src/cli.js report-amazon B0FIXTURE1 --fixture test/fixtures/amazon/raw-product.json --json
```

Prints the canonical `ReportModel`: identity, summary, Metrics (each
`AVAILABLE` with a value or `UNAVAILABLE` with a reason — never guessed),
Findings (evidence-backed, split into risks/opportunities), an empty
`intelligenceInsights` list (no provider wired in), `changeSince` (see
below), and `sourceMetadata` (analyzer id, intelligence mode, data-quality
warnings). Same `--json`/text modes as `inspect-amazon`; `inspect-amazon`
itself is unchanged.

`report-amazon` and `changes-amazon` both run through the same core execution
boundary, `src/application/run-amazon-report.js` — the same code path
`src/server.js` uses — so CLI and HTTP behavior stay in sync by construction
rather than by two separately-maintained implementations.

## Metric history — deterministic whole-trajectory view (read-only)

`changeSince` only compares the latest two analyses. To see a listing's full
metric trajectory across **every** analysis it has accumulated:

```
node src/cli.js history-amazon B0FIXTURE1 [--json]
```

`history-amazon` acquires nothing — no `APIFY_TOKEN`, no `--fixture`, no
network. It reads the listing's already-persisted deterministic analyses
(`repository.js#getAnalysesByListing`) and prints
`src/analysis/metric-history.js` (`metric-history-v1`): for each tracked
numeric Metric (price, rating, review volume, discount, data completeness,
evidence confidence) an ordered point series plus `first`/`last`/`min`/`max`,
net change (absolute, and percent where meaningful), a `trend`
(`increasing` / `decreasing` / `flat` / `fluctuating` / `insufficient_data`),
and any `AVAILABLE`↔`UNAVAILABLE` transitions; plus change-only timelines for
seller name and the rating/review-count consistency flag. `source_freshness`
is never tracked (same rationale as the diff). A metric with fewer than two
`AVAILABLE` observations is `insufficient_data`, never a guessed trend. Needs
≥ 2 analyses; with fewer it reports that plainly.

`history-amazon` also prints `metricAnomalies`
(`src/analysis/metric-anomalies.js`, `metric-anomalies-v1`): deterministic
flags for a new all-time-low price, a sudden price move, a rating drop, a
review-count jump or decrease, and a large Best Sellers Rank shift. They are
judged per **source observation** (`source_freshness.observedAt`), not per
analysis: repeated captures collapse, a repeated capture with a different
value or an unknown source time leaves that metric unjudged, and observations
are ordered by source time. Every check reports `evaluated`,
`insufficient_data`, `unknown_source_time`, `conflicting_observations` or
`unavailable`; no anomaly is reported without enough verified observations.
Thresholds are fixed round numbers listed in `THRESHOLDS` and in `method`.
The same result, projected by `metricAnomaliesForResponse` (no threshold
table; only the 20 most recent anomalies, with `omittedAnomalyCount`), is an
additive `metricAnomalies` field on `POST /v1/amazon/report` (which also
carries `metricHistory`, `ratingTrajectory` and `satisfactionDrivers`, so the
n8n *PI Core: Render Report* node can forward all of them from one call),
`POST /v1/amazon/history` and `GET /v1/amazon/saved-report`, and the TXT/HTML
export renders an Anomalies section from it (EN/TR). A bundle without the
field exports byte-for-byte as before. It is never persisted.

`analyzeAmazonProduct` also returns `metricHistory` (null until the listing
has ≥ 2 analyses). It is **not** persisted onto the `ReportModel` — it is
cross-analysis derived state, recomputed on demand from the `analyses` rows.

`PI_DB_PATH` overrides the default `../data/product-intelligence.db` for any
CLI command (used by tests to stay off the shared dev DB; unset in normal use).

### `changeSince` — deterministic diff vs the previous analysis

Re-running `report-amazon` for a listing that was already analyzed adds a
`changeSince` section: a deterministic comparison of this analysis's Metrics
against the most recent prior analysis of the same listing
(`src/analysis/analysis-diff.js`, `analysis-diff-v1`). It reports numeric
deltas (price, rating, review volume, discount, completeness, evidence
confidence — with direction and, where meaningful, percent change), metric
state transitions (`became_available` / `became_unavailable`), rating/
review-count consistency flips, and seller-name changes. `source_freshness`
is never diffed (it moves on every capture by construction). A first-ever
analysis has `changeSince: null`; an unchanged re-capture has
`changeCount: 0` with an empty `changes` list — the diff is never padded
with "no change" noise. Like `intelligenceInsights`, it is layered context
and never alters the current Metrics/Findings.

## Change intelligence — classified diff vs the previous analysis (deterministic, offline)

`changeSince` (above) is a lightweight, automatic, unclassified diff embedded
in every `report-amazon` run. `changes-amazon` is a separate, explicit command
for a deeper, classified comparison: it runs a report **and** diffs it against
the previous persisted analysis of the same listing, classifying each material
change `favorable`/`unfavorable`/`neutral` — deterministic, no AI, "unavailable
not guessed". First run for a listing ⇒ `baseline: null` (not an error). It
answers "what changed and does it matter", where `history-amazon` (above)
answers "how has this metric trended over time".

```
node src/cli.js changes-amazon B0FIXTURE1 --fixture test/fixtures/amazon/raw-product.json --db /tmp/pi.db --json
node src/cli.js changes-amazon B0FIXTURE1 --fixture test/fixtures/amazon/raw-product-changed.json --db /tmp/pi.db
```

Prints (on the 2nd run) the material metric changes — `previous → current`,
`%`-change, `direction`, and `favorable`/`unfavorable` from a
product-evaluation lens — plus `warnings` for unfavorable moves and any metric
that became unavailable. See
`../docs/planning/PRODUCT-INTELLIGENCE-V1-CHANGE-INTELLIGENCE.md` for the
comparator table and thresholds. `--db <path>` selects the SQLite file (needed
to keep a comparable history across runs).

## HTTP execution boundary (Production Integration phase, not yet deployed live)

```
PI_CORE_TEST_FIXTURE=test/fixtures/amazon/raw-product.json node src/server.js
curl -X POST http://127.0.0.1:8890/v1/amazon/report -H 'Content-Type: application/json' -d '{"asin":"B0FIXTURE1"}'
curl -X POST http://127.0.0.1:8890/v1/amazon/history -H 'Content-Type: application/json' -d '{"asin":"B0FIXTURE1"}'
curl http://127.0.0.1:8890/health
curl http://127.0.0.1:8890/ready
```

`/v1/amazon/history` returns the report plus a `history` block — this is the
HTTP surface for the same classified-diff concept the CLI exposes as
`changes-amazon` (the endpoint path predates that CLI rename; not changed here
to keep this merge scoped to the CLI conflict). It needs a persistent DB path,
not `:memory:`. `/v1/amazon/report` is unchanged and carries no `history`
field. `/v1/amazon/history`'s response additionally carries `metricHistory`
(`metric-history-v1`, the same whole-trajectory data `history-amazon` prints)
— `null` until the listing has ≥ 2 analyses.

### Per-request fixture selection (Lagrange local UI)

Any `/v1/amazon/report` or `/v1/amazon/history` request body may include
`"fixtureKey"` — one of a fixed, source-controlled allowlist
(`src/server.js#FIXTURE_REGISTRY`: `capture_1`, `capture_2`, `capture_3`,
`sparse`, each mapping to one file under `test/fixtures/amazon/`) — instead
of relying on the process-wide `PI_CORE_TEST_FIXTURE` env var. This lets a
browser client (or any HTTP caller) drive different canned captures per
request with no `APIFY_TOKEN` and no server restart. It goes through the same
`createFixtureAmazonSource()` path as `PI_CORE_TEST_FIXTURE` — no new
acquisition behavior — and is bounded to that fixed key set: an unknown key
returns `400 INVALID_INPUT` with the allowlist, never a filesystem read. It
is dev/local tooling, like `PI_CORE_TEST_FIXTURE` itself.

```
curl http://127.0.0.1:8890/v1/amazon/fixtures
curl -X POST http://127.0.0.1:8890/v1/amazon/report -H 'Content-Type: application/json' -d '{"asin":"B0FIXTURE1","fixtureKey":"capture_1"}'
```

`GET /v1/amazon/fixtures` lists the known keys with each fixture's `asin`/
`title`, so a client can build a selector without hardcoding fixture contents.

Binds `127.0.0.1` by default — see
`../docs/planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md` for the
full contract, why HTTP was chosen over a CLI/Execute-Command node, and
exactly what is/isn't deployed. Without `PI_CORE_TEST_FIXTURE`, requires
`APIFY_TOKEN` and only reuses an existing completed Apify run's dataset
(`PI_CORE_ALLOW_NEW_APIFY_RUN=true` opts into starting a new, billable run —
defaults to `false`). A reused run must be fresh: its `startedAt` must be within
`PI_CORE_CAPTURE_TTL_HOURS` (default `24`; an invalid value stops the server
from starting). A stale or unknown-age run holding the product answers `422
STALE_CAPTURE` with `error.details` (run id, start time, age, TTL), or is
replaced by one new run when new runs are allowed. See
`src/connectors/amazon/capture-freshness.js`.

`/health` is process liveness and does not touch storage. `/ready` opens the
configured SQLite database, applies pending migrations transactionally, and
requires both `PRAGMA integrity_check` and `PRAGMA foreign_key_check` to pass.
Set `PI_CORE_DB_PATH` to choose the durable database path; the Compose contract
uses `/data/product-intelligence.db` on the `pi_core_data` named volume. The
server also performs this preflight before listening and drains HTTP on
`SIGTERM`/`SIGINT`.

## Lagrange Consumer CLI (Phase 3)
The thin CLI `lagrange analyze <subject>` provides a zero-logic gateway to the `runProductIntelligence` programmatic application entry point.

```
node bin/lagrange.js analyze <asin-or-url> [--capability <cap>] [--competitor <comp>] [--scope AUTO|FOCUSED|FULL] [--freshness REUSE|REFRESH|FORCE] [--plan] [--json]
```

It outputs the canonical `ProductIntelligenceResponse v1.0` schema or a safe error contract, and maps execution states to standard exit codes (0 = success/partial, 2 = invalid, 3 = execution failure).

## Product Intelligence API (Phase 3)

The generic Business Analytics orchestrator is exposed via native Node HTTP API (`src/server.js`), using the `ProductIntelligenceResponse v1.0` delivery contract.

```sh
curl -X POST http://127.0.0.1:8890/v1/product-intelligence -H 'Content-Type: application/json' -d '{"input": "B012345678", "capabilities": ["COMPETITIVE_INTELLIGENCE"], "competitorInputs": ["B0COMPET1"]}'

# Plan-only mode (skips side-effects)
curl -X POST http://127.0.0.1:8890/v1/product-intelligence/plan -H 'Content-Type: application/json' -d '{"input": "B0FIXTURE1", "capabilities": ["CUSTOMER_SATISFACTION"], "executionScope": "AUTO", "freshnessPolicy": "REUSE"}'
```

Returns `200 OK` (bare schema, no wrapper), `400 Bad Request` (invalid input/unsupported capability), `422 Unprocessable Entity` (needs clarification e.g., missing competitors), or `500 Internal Server Error` (execution failure).
