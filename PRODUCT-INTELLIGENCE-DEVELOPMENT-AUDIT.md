# PRODUCT INTELLIGENCE — DEVELOPMENT AUDIT (Phase B)

**Date:** 2026-08-31
**Branch:** `core/metric-history-series` (off `main` @ `0e11b6d`)
**Phase A verdict:** `READY_WITH_KNOWN_LIMITATIONS` — not blocked, Phase B proceeded.
**Paid external requests:** 0.

---

## Selected slice

**Deterministic metric history across all of a listing's analyses
(`metric-history-v1`).**

### Why this slice (from repository evidence)

| Signal | Evidence |
|---|---|
| It is the *natural next step*, not a new direction | The last three commits on `main` (`96f5bb9`, `2df3d1a`, `0e11b6d`) built and hardened `changeSince` — a deterministic diff of the **latest two** analyses. The obvious gap it leaves is the **whole trajectory**. |
| The data already exists and is unqueryable | The real dev DB holds **48 analyses of one listing** (70 snapshots). Today the only way to look across them is `changeSince` (last two). Nothing surfaces "is the price trending down over all 48?". |
| It is exactly what the domain spec asks for next | `docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md` §12 ("Is rating improving? Did price change?" across snapshots) and §15 (historical deltas / ranking / basic anomaly detection are explicitly **deterministic-first**, never an LLM job). |
| Zero cost, fully offline-testable | Pure computation over already-persisted `analyses.metrics_json`. No acquisition, no `APIFY_TOKEN`, no network, no AI provider. |
| Builds directly on current code, no architecture churn | Reuses the exact `NUMERIC_TRACKS` contract from `analysis-diff.js`, the existing `repository.js#getAnalysesByListing`, the existing `analyses` table. **No schema change. No new dependency.** |
| No sibling-boundary risk | Does not touch clientapp device/action infra, Researchhub ontology/reasoning, Runtime state, or Project Pulse. clientapp's `product_intelligence_provider.py` only watches prod n8n container/execution health — untouched and unrelated. |
| Tightly scoped for one session | One new pure module + one read-only CLI command + one additive return field. |
| Has defined inputs, a version, tests, and an explanation | `metric-history-v1`; documented trend rules; 23 new tests. Satisfies the mission's "any score/derived signal must be explainable" rule. |

### Candidates considered and rejected for now

| Candidate | Why not this session |
|---|---|
| Normalize `starsBreakdown` (rating distribution) → a polarization metric | Real value, but needs normalizer + analyzer + capability-matrix changes and new fixtures — wider blast radius. Queued in NEXT-STEPS. |
| Cross-listing / canonical-product comparison | Needs a second listing's worth of fixtures and a comparison model; bigger than one session. |
| Web exposure of core | `apps/web` is explicitly frozen (domain spec §19). Out of scope. |
| AI/Researchhub bridge | No Product Intelligence ↔ Researchhub contract exists in the ecosystem, and the domain spec forbids depending on one. Deterministic value only this session. |
| Live Apify hardening | Blocked by design (no token, zero-cost mandate). |

---

## Exact implementation

### New — `core/src/analysis/metric-history.js` (`metric-history-v1`)

`buildMetricHistory({ analyses })` → `null` when `< 2` analyses, else:

```
{
  historyId: 'metric-history-v1',
  analysisCount, firstAnalysisAt, lastAnalysisAt, spanHours,
  trackedMetricKeys: [string],
  metrics: [{
    key, label, unit,
    points: [{ analysisId, generatedAt, state, value|null }],   // one per analysis carrying the metric
    observations,                                                // count of AVAILABLE numeric points
    first, last, min, max,                                       // from AVAILABLE points; null if none
    netChange: { abs, pct|null, direction: 'up'|'down'|'flat' } | null,   // null if < 2 observations
    trend: 'increasing'|'decreasing'|'flat'|'fluctuating'|'insufficient_data',
    availabilityTransitions: [{ at, analysisId, from, to }],
  }],
  categorical: [{                                                // seller_availability, rating_review_consistency
    key, label, kind: 'string'|'flag',
    timeline: [{ analysisId, generatedAt, value }],              // change-only (first value always included)
    distinctValues, changeCount, current,
  }],
}
```

**Rules (deterministic, documented in-file):**
- Tracked numeric keys mirror `analysis-diff.js#NUMERIC_TRACKS` exactly: `price_observation`,
  `rating_quality`, `review_volume`, `discount_relation`, `data_completeness`, `evidence_confidence`.
- `source_freshness` is never tracked (time-relative by construction — same exclusion as the diff).
- `trend`: `< 2` AVAILABLE points → `insufficient_data`; all consecutive deltas `≥ 0` with at least
  one `> 0` → `increasing`; all `≤ 0` with at least one `< 0` → `decreasing`; all `= 0` → `flat`;
  otherwise `fluctuating`.
- `netChange.pct` is only reported for price/rating/review-volume (`showPct`); ratio/percent metrics
  report the signed absolute delta only.
- An `UNAVAILABLE` analysis still contributes a visible gap point and an `availabilityTransitions`
  entry — summary numbers are computed only from `AVAILABLE` points, never fabricated.
- Sorted by `generated_at` ascending; equal-millisecond ties fall back to input order, so callers
  pass oldest-first for a fully deterministic series.

### Changed — `core/src/application/analyze-product.js` (+15 lines)

After building the report, computes `metricHistory` from
`repo.getAnalysesByListing(listing.id).slice().reverse()` (newest-first → chronological insertion
order, so the millisecond-tie tiebreak is deterministic). Returned on the result object.
**Not** passed to `buildReportModel` and **not** persisted — it is cross-analysis derived state,
recomputed on demand. Mirrors how `changeSince` is surfaced. `null` until the listing has ≥ 2 analyses.

### Changed — `core/src/cli.js` (+~85 lines)

- New `history-amazon <asin/url> [--json]` command. Read-only: `connector.identify(input)` to parse
  the ASIN, then `repo.getListingByExternalId` + `repo.getAnalysesByListing` + `buildMetricHistory`.
  Acquires nothing — no token, no `--fixture`, no network. Honest output when the listing is unknown
  or has `< 2` analyses.
- `report-amazon` text mode gains one `History:` line summarizing the trajectory (which tracked
  metrics are moving and their trend). `--json` output (the persisted `ReportModel`) is unchanged.
- `PI_DB_PATH` env var overrides the default `../data/product-intelligence.db` for any command —
  lets tests use a disposable DB instead of the shared dev DB. Unset in normal use.
- Usage string lists all three commands.

### Tests — +23 offline (`core/`: 114 → 137)

- `core/test/metric-history.test.js` (17): id/version; `< 2` → null; not-an-array guard; ordered
  point series + first/last/min/max + net change + direction; each `trend` value; `insufficient_data`
  for a metric with one observation; `UNAVAILABLE` gap point + availability transition + no fabricated
  value; `source_freshness` never tracked; order-insensitivity + stable tie-breaking; accepts persisted
  `{ id, generated_at, metrics_json }` rows; ratio metrics carry no percent; seller change-only
  timeline + stable-seller zero-change; consistency-flag timeline; **integration through the real
  offline `analyzeAmazonProduct` pipeline** with the 3 committed fixtures (2- and 3-analysis cases,
  incl. a `fluctuating` price recovery).
- `core/test/cli-history-amazon.test.js` (6): `--json` trajectory after two `report-amazon` runs;
  text-mode summary with no token/fixture; unknown listing → honest `null`; single prior analysis →
  "need ≥ 2"; `report-amazon` text gains the `History:` line; usage error lists all three commands.
  Every run isolates via `PI_DB_PATH` — the shared dev DB is never touched.

### Docs

- `core/README.md`: new "Metric history" section + layout update + `PI_DB_PATH` note.
- `CHANGELOG.md`: Unreleased / Core Convergence entry.

---

## Architecture impact

- **Additive only.** No schema migration. No new npm dependency (`core/` stays zero-dep).
- New derived-intelligence artifact sits beside `analysis-diff.js` under the same
  deterministic-first contract; `NUMERIC_TRACKS` is the shared definition of "the number" for a metric.
- `ReportModel` shape and the persisted `reports`/`analyses` rows are unchanged — history is
  recomputed, never stored, so no report row bloats and old reports need no backfill.
- `changeSince` behaviour is untouched.
- `inspect-amazon` and `report-amazon --json` output contracts are unchanged.

## Validation

| Gate | Result |
|---|---|
| `cd core && npm test` | **PASS — 137/137** (was 114), 0 fail, 0 skip, fully offline |
| `core/` lint / typecheck / frozen-deps | **SKIP** (none configured; zero-dep plain-JS package) |
| Migration validation (disposable DB) | **PASS** (unchanged — no schema change) |
| CLI smoke (`history-amazon`, temp DB) | **PASS** (manual + covered by tests) |
| `git diff --check` | **PASS** |
| `apps/web` typecheck / lint / build / audit | **PASS / PASS / PASS / 0 vulns** (from Phase A; Phase B did not touch web) |
| Paid external requests | **0** |

## Warnings / residual risk

- `history-amazon` reads the same shared dev DB (`../data/product-intelligence.db`) as
  `report-amazon` and `inspect-amazon` when `PI_DB_PATH` is unset. This matches the pre-existing
  behaviour of those commands (which is why the dev DB has accumulated 48 analyses). `PI_DB_PATH`
  is the new escape hatch; wiring the *existing* `cli-report-amazon.test.js` to use it was left out
  of scope as an unrelated change.
- `trackedMetricKeys` includes a numeric key that appears in the analyses even if it currently has
  zero `AVAILABLE` observations (its series is still returned, with `trend: 'insufficient_data'`).
  This is deliberate — the key *is* tracked, there is just no data yet — and stays honest.
