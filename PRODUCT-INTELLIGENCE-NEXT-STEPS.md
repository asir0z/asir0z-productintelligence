# PRODUCT INTELLIGENCE — NEXT STEPS

Ranked, from strongest repo evidence + lowest risk. All are deterministic /
zero-paid-API unless noted.

## 1. Rating-distribution normalization + polarization metric

The Apify payload carries `starsBreakdown` (`{5star, 4star, …}`) and
`answeredQuestions`; the normalizer maps neither. Add a `rating_distribution`
evidence type + a deterministic `rating_polarization` Metric (share of 1–2★
vs 4–5★, J-shape detection). Feeds `changeSince` and `metric-history` for
free once it uses the shared `NUMERIC_TRACKS` contract.
**Touches:** `amazon-normalizer.js`, `capabilities.js`, `deterministic-analyzer.js`,
`analysis-diff.js#NUMERIC_TRACKS`, `metric-history.js#NUMERIC_TRACKS`, new fixture fields.
**Risk:** low–medium (normalizer + analyzer + a new evidence type).

## 2. Persisted history / trend as a first-class report section

`metricHistory` is currently recomputed on demand and not persisted.
If Telegram/n8n/PDF need "what changed over the last month", consider either
(a) a `history-amazon` machine command already covers ad-hoc reads, or
(b) add an optional `history` section to a *new* report kind (not the
per-analysis `ReportModel`). Decide based on a real consumer, not spec.
**Risk:** low if kept as a separate artifact; do **not** bloat `reports.report_json`.

## 3. Simple deterministic anomaly flags on top of `metric-history`

`metric-history-v1` gives series + min/max/trend. A thin
`metric-anomalies-v1` could flag e.g. "current price is a new all-time low",
"review volume flat for N captures then jumped", "rating dropped > 0.3 in one
capture". Pure function over the history object. Domain spec §15 lists "basic
anomaly detection" as deterministic-first.
**Risk:** low (pure, composable, offline-testable).

## 4. Wire the existing `cli-report-amazon.test.js` (and `inspect-amazon`) to `PI_DB_PATH`

These tests still write to the shared dev DB (`data/product-intelligence.db`).
`PI_DB_PATH` now exists; point them at a temp DB for full test isolation.
Small, mechanical, was left out of this branch as an unrelated change.
**Risk:** trivial.

## 5. Add a minimal lint/typecheck/CI gate for `core/`

`core/` has no linter, no typechecker, no CI (`.github/workflows/` is empty).
An exhaustive `node:test` suite is the only gate. Consider `eslint` (flat
config, zero plugins) + a GitHub Action running `cd core && npm test` on PRs.
**Risk:** low; improves every future mission.

## 6. `apps/web` — keep frozen but current

`next` is now `16.3.3` with 0 audit vulns. No further web work until the
domain model / CLI / Telegram / connectors are validated (domain spec §19).
Re-run `npm audit` periodically; only bump within `16.x` unless a real need
appears. Add `apps/web/tsconfig.tsbuildinfo` to the **root** `.gitignore`
(cosmetic; the nested `apps/web/.gitignore` already covers it).

## 7. Second marketplace connector (Etsy) — contract exercise

The connector contract (`marketplace-connector.js`) is marketplace-generic
but only Amazon exercises it. A fixture-backed Etsy connector would prove the
abstraction and unlock cross-channel canonical-product comparison (domain
spec §5–6). Larger; needs Etsy fixture provenance work.
**Risk:** medium.

## Blocked / not now

- **AI / Researchhub bridge** — no Product Intelligence ↔ Researchhub contract exists in
  the ecosystem, and the domain spec forbids a hard dependency. Only pursue
  behind an explicit, canonical contract proposal reviewed by both repos.
- **Live Apify acquisition** — blocked by the zero-paid-API mandate. Stays
  fixture-backed until a token + cost approval exist.
- **n8n → core cutover** — the migration map
  (`docs/planning/PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md`)
  is written; the actual wiring of `Prepare AI Input` / `Build HTML Report`
  into `core/src/application/analyze-product.js` is a deliberate later phase.

## Recommended next mission

**Slice #1 (rating-distribution normalization + polarization metric).** It is
the highest-value deterministic gap: real evidence (`starsBreakdown`) is being
thrown away today, review-quality intelligence is thin (only count + mean),
and it compounds — every new metric that uses the shared `NUMERIC_TRACKS`
contract immediately gains `changeSince` **and** `metric-history` support with
no extra work.
