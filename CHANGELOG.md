# Changelog

All notable milestones for **portfolio-product-intelligence** (Product Intelligence platform; n8n + Gotenberg stack).

## Unreleased

### Added (Production Integration phase — branch `feature/pi-production-integration`, not merged/deployed)

- `core/src/server.js` — localhost/internal-network-only HTTP execution
  boundary (`GET /health`, `POST /v1/amazon/report`) wrapping the Core
  Convergence pipeline; binds `127.0.0.1` by default, never `0.0.0.0`
- `core/src/application/run-amazon-report.js` — the shared execution
  boundary function both the CLI's `report-amazon` and the HTTP server call
- `core/src/application/request-normalizer.js` — normalizes Telegram/Web
  wrapper legacy field names (`amazon_url`/`asin`/`product_url`/
  `product_id`) into the canonical request shape
- `core/src/observability/events.js` — one structured JSON-line run-event
  shape, emitted to stderr only, no credential/PII ever included
- `core/src/rendering/html-report-renderer.js` — the reusable half of the
  legacy `Build HTML Report` n8n Code node's template-filling logic, ported
  into repository code; Gotenberg invocation stays in n8n
- `workflows/Product_Intelligence.json` (repo copy): `Run Amazon Actor` +
  `Get dataset items` replaced by one `PI Core: Acquire & Analyze` HTTP
  Request node; response shape kept backward-compatible so `Prepare AI
  Input` and everything downstream is unchanged — **not applied to the live
  n8n instance this phase**
- `docker-compose.yml` `pi-core` service definition + `core/Dockerfile` —
  reference-only, not built/deployed anywhere this phase
- `docs/planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md` —
  architecture decision, live-state drift found (read-only inspection: the
  live `Product Intelligence` workflow is active while the repo copy said
  inactive; n8n/Gotenberg actually run under Example Stack's own compose
  project, not this repo's), n8n config deprecation findings, rollback
  procedure, production verification checklist
- 43 new offline tests; no live n8n workflow, credential, or container was
  mutated to produce any of the above

### Added (Core Convergence phase — `core/`, not yet production)

- Deterministic metric history (`core/src/analysis/metric-history.js`,
  `metric-history-v1`): the whole-trajectory counterpart to `analysis-diff.js`
  (which only compares the latest two analyses). For each tracked numeric
  Metric (price, rating, review volume, discount, data completeness, evidence
  confidence) it computes an ordered point series across **all** of a
  listing's persisted analyses plus `first`/`last`/`min`/`max`, net change
  (absolute + percent where meaningful), a `trend`
  (`increasing`/`decreasing`/`flat`/`fluctuating`/`insufficient_data`) and
  `AVAILABLE`↔`UNAVAILABLE` transitions; plus change-only timelines for seller
  name and the rating/review-count consistency flag. Pure local computation
  over already-persisted `analyses.metrics_json`; no schema change, no new
  dependency; `source_freshness` is never tracked; a metric with < 2
  `AVAILABLE` points is `insufficient_data`, never a guessed trend
- `node core/src/cli.js history-amazon <asin/url> [--json]` — read-only,
  acquires nothing (no token, no `--fixture`, no network): prints the metric
  history for a listing that already has ≥ 2 analyses
- `analyzeAmazonProduct` now also returns `metricHistory` (null until ≥ 2
  analyses; **not** persisted onto the `ReportModel` — recomputed on demand);
  `report-amazon` text output gains a one-line `History:` trajectory summary
- `PI_DB_PATH` env var overrides the default SQLite path for any CLI command
  (test isolation from the shared dev DB; unset in normal use)
- +23 offline tests (137 total in `core/`)

- Deterministic (non-AI) analysis layer (`core/src/analysis/deterministic-analyzer.js`):
  9 Metrics computed from persisted Evidence (rating quality, review volume,
  price observation, discount vs. list price, data completeness, seller
  availability, rating/review-count consistency, source freshness, evidence
  confidence) — each `AVAILABLE` with a value or `UNAVAILABLE` with a reason,
  never a guessed value
- Domain vocabulary: `ProductRequest`, `ProductIdentity`, `Metric`, `Finding`
  (draft), `AnalysisResult`, `IntelligenceInsight`, `ReportModel`
  (`core/src/domain/`)
- Provider-neutral `IntelligenceProvider` contract + `null` (no-op) provider
  (`core/src/intelligence/`) — no real AI provider wired in
- `core/src/application/analyze-product.js` extends the existing identify →
  acquire → normalize → persist flow with analyze → persist analysis →
  intelligence synthesis → build + persist `ReportModel`, composing the
  unmodified PKG-03 `inspectAmazonProduct` rather than replacing it
- Deterministic change detection (`core/src/analysis/analysis-diff.js`,
  `analysis-diff-v1`): re-running `report-amazon` for an already-analyzed
  listing adds a `changeSince` section to the `ReportModel` — numeric Metric
  deltas (price, rating, review volume, discount, …) with direction/percent,
  `became_available` / `became_unavailable` state transitions, consistency
  flips and seller-name changes, compared against that listing's most recent
  prior analysis. Pure local computation over already-persisted analyses; no
  schema change, no new dependency; `source_freshness` is never diffed. Text
  and `--json` CLI output both carry it (+19 offline tests, 111 total in
  `core/`)
- Migration `002_analysis_reports.sql` — additive `analyses`/`reports` tables
- `node core/src/cli.js report-amazon <asin/url> [--json] [--fixture <path>]`
  dev CLI command (alongside the unchanged `inspect-amazon`)
- `list_price` Amazon evidence type (doc-confirmed actor field, same
  additive-only pattern as the existing `price` field) — powers the discount
  metric
- Legacy n8n → core responsibility mapping:
  `docs/planning/PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md`
- 51 new offline tests (92 total in `core/`); no live n8n workflow was
  modified, imported, exported, or (de)activated this phase

### Fixed (Core Convergence phase — `core/`)

- `changeSince` now always diffs against the genuinely most-recent prior
  analysis. `analyze-product.js` picked the baseline via
  `getAnalysesByListing(listingId)[0]`, ordered only by `generated_at DESC`;
  when two analyses of one listing shared a `generated_at` millisecond
  (consecutive re-analyses on a fast machine, batch re-analysis) SQLite
  returned them in insertion order, so `[0]` was the *oldest* prior
  analysis, not the newest — a non-deterministic baseline for a feature
  whose whole point is deterministic historical deltas
  (`docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md` §15). Added a
  `rowid` tiebreaker to `getAnalysesByListing`/`getReportsByListing` and a
  dedicated `getLatestAnalysisForListing` (single-row `LIMIT 1` query, also
  avoids loading every historical analysis row just to take the first).
  Additive only — no schema change, no new dependency (+3 offline tests,
  114 total in `core/`)

### Changed

- Gotenberg host port mapping `3000:3000` → `3001:3000` so Next.js dev (`localhost:3000`) and Gotenberg no longer conflict; n8n still uses `http://gotenberg:3000` on the Docker network

### Added

- **Web Product Report** wrapper workflow (`workflows/Web_Product_Report.json`)
  - `POST /webhook/reports/generate` → validates input → runs Product Intelligence → returns PDF binary
  - Accepts new (`product_url`, `product_id`) and legacy (`amazon_url`, `asin`) fields
  - Exported inactive; activate manually in n8n UI

- **Save Workflow to Git** utility (Windows PowerShell + macOS/Linux bash)
  - Exports workflows with stable readable filenames
  - Shows `git status` / `git diff --stat` for `workflows/`
  - Commits only after confirmation; push is optional and explicit
  - Never stages `.env`, credentials, `n8n_data/`, or `backup/`
- Shared stable export helpers in `scripts/lib/Common.ps1` and `scripts/sh/lib/common.sh`
- Manager menu entry: **Save Workflow to Git**

## 2026-07 — Platform & delivery

### Gotenberg PDF generation

- `gotenberg` service added permanently to `docker-compose.yml`
- Shared Docker network so n8n calls `http://gotenberg:3000`
- HTML executive reports in `templates/report-template.html` convert to PDF via Chromium

### Telegram report delivery

- Workflow pipeline delivers generated product intelligence reports to Telegram
- PDF/binary outputs can be sent after Gotenberg conversion (configured in n8n, not in repo secrets)

### Sub-workflow architecture

- Product intelligence split into reusable n8n sub-workflows (analysis, report fill, PDF, delivery)
- Parent workflow orchestrates the pipeline while keeping steps maintainable

### Cross-platform management scripts

- Windows: `Manager.ps1` / `Manager.bat`, PowerShell scripts under `scripts/`
- macOS / Linux: bash tools under `scripts/sh/` (`start`, `stop`, `status`, `export`, `backup`, `manager`)
- Status scripts report **n8n** and **Gotenberg** health
- `.env.example` and expanded README for Windows + macOS setup
