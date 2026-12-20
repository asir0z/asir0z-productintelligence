# Product Intelligence V1 — Change Intelligence

Status: **implemented on `feature/pi-production-integration`** (this slice).
Additive to Core Convergence + Production Integration; no migration, no change
to `/v1/amazon/report` or to `report-amazon` output.

## Why

Core already does `identify → acquire → normalize → persist → analyze → report`
and persists **every** `AnalysisResult` (`analyses` table,
`getAnalysesByListing` — newest first). Nothing consumed that history: each run
produced a single-point report. The gap between "a report generator" and
"Product **Intelligence**" is *change over time* — "the rating dropped", "the
price rose 9%", "a metric we used to have is now missing".

Per the roadmap constraint: **no fake AI layer.** This is a deterministic,
evidence-anchored comparison, in the same "unavailable, not guessed" spirit as
`deterministic-analyzer.js`.

## What was added

| File | Role |
|---|---|
| `core/src/domain/metric-change.js` | `createMetricChange()` — one comparison of the same metric key across two analyses. Carries `previous`/`current`/`delta`/`pctChange`/`direction`/`favorable`/`material`, or a `transition` (`became_available` / `became_unavailable` / `incomparable`). |
| `core/src/analysis/history-analyzer.js` | `compareAnalyses({ current, previous })` — pure, no I/O. Extracts comparable scalars from known metric shapes, applies per-key noise thresholds, and classifies each move favorable/unfavorable from a buyer/market-evaluation lens (`FAVORABLE_DIRECTION`, documented in-file). `HISTORY_ANALYZER_ID = 'history-v1'`. |
| `core/src/application/compare-product-history.js` | `compareProductHistory({ listingId, dbPath?/db? })` — read-only: loads the latest two persisted analyses for a listing and diffs them. `<2` analyses ⇒ `baseline: null` and an explanatory note (never an error). |
| `core/src/cli.js` | new `history-amazon <url-or-asin>` command = `report-amazon` + "what changed since the previous persisted analysis of this listing". New `--db <path>` flag (threads to `runAmazonReport` + the history read). |
| `core/src/server.js` | new `POST /v1/amazon/history` = report run + `history` block. `/v1/amazon/report` untouched. |
| `core/test/*` | `metric-change`, `history-analyzer`, `compare-product-history`, `cli-history-amazon`, `server-history-route` (27 new cases). `core/test/fixtures/amazon/raw-product-changed.json` — same ASIN, "later" capture. |

## Comparable metrics & favorability

| metric key | scalar compared | material threshold | favorable direction |
|---|---|---|---|
| `rating_quality` | `value.rating` | Δ ≥ 0.1 | up |
| `review_volume` | `value.count` | \|%Δ\| ≥ 10 | up |
| `price_observation` | `value.amount` (same currency only) | \|%Δ\| ≥ 2 | down |
| `discount_relation` | `value.discountPct` | Δ ≥ 1 pp | up |
| `data_completeness` | `value.ratio` | Δ ≥ 0.05 | up |
| `evidence_confidence` | `value.averageConfidence` | Δ ≥ 0.05 | up |

Currency change on price ⇒ `transition: 'incomparable'` (no fabricated numeric
delta). AVAILABLE→UNAVAILABLE ⇒ `became_unavailable` + a warning.
UNAVAILABLE→AVAILABLE ⇒ `became_available`.

## Output shape (`compareAnalyses` / `compareProductHistory`)

```jsonc
{
  "analyzer": "history-v1",
  "listingId": "…",            // compareProductHistory only
  "analysisCount": 2,          // compareProductHistory only
  "baseline": { "analysisId": "…", "generatedAt": "…" } | null,
  "current":  { "analysisId": "…", "generatedAt": "…" } | null,
  "changes":  [ MetricChange, … ],          // key-sorted, deterministic
  "findings": [ { changeType, metricKey, severity, claim }, … ],  // material only
  "warnings": [ "…" ],         // unfavorable moves + lost metrics
  "summary": { "comparedMetricCount", "materialChangeCount",
               "favorableCount", "unfavorableCount", "note" }
}
```

`findings` here use a small change-vocabulary (`movement` / `regression` /
`metric_lost` / `metric_gained` / `metric_incomparable`) — deliberately separate
from evidence-backed `Finding` rows, which remain the analyzer's concern.

## Usage

```bash
# offline, deterministic; run twice to get a comparison
node core/src/cli.js history-amazon B0FIXTURE1 \
  --fixture core/test/fixtures/amazon/raw-product.json --db /tmp/pi.db --json
node core/src/cli.js history-amazon B0FIXTURE1 \
  --fixture core/test/fixtures/amazon/raw-product-changed.json --db /tmp/pi.db

# HTTP (needs a persistent db path, not :memory:)
PI_CORE_TEST_FIXTURE=core/test/fixtures/amazon/raw-product.json node core/src/server.js
curl -sX POST http://127.0.0.1:8890/v1/amazon/history -d '{"asin":"B0FIXTURE1"}'
```

## Not in this slice

- No new persistence table — history is derived from existing `analyses` rows on
  demand. A materialized `metric_changes` table is only worth it if change
  queries become hot.
- No time-series beyond "latest vs. previous". N-point trends / regression lines
  are the `core/metric-history-series` branch's territory.
- No AI. A provider-backed narrative over `changes[]` would layer on top via the
  existing `IntelligenceProvider` contract, unchanged.
- No live n8n wiring — same deployment posture as the rest of Production
  Integration.
