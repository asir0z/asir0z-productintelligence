# Product Intelligence — `distribution_count_coverage` Metric Audit

Date: 2026-08-31
Status: **IMPLEMENTED / validation passed**
Branch: `core/distribution-count-coverage` (stacked on `core/answered-question-count` / PR #7)
Baseline: `44fa2d7` (tip of `core/answered-question-count`), which is
`main @ d51cab6` + the `answered_question_count` slice.

## Start & preservation

- Stacked on PR #7 because this slice edits the same three files
  (`deterministic-analyzer.js`, `analysis-diff.js`, `metric-history.js`);
  branching from `main` would guarantee a `NUMERIC_TRACKS` merge conflict.
  Mission handoff §7 option 2 explicitly permits stacking with an explicit
  "merge after #7" marker.
- `.claude-yolo/`, `.codex-yolo/`, `MISSION.md`, and the prior
  unattended-continuation note preserved untracked, not committed
  (`git add` was used with an explicit file list this time).
- No reset, clean, force-push, or history rewrite. Paid/live acquisition
  requests: **0**.

## Problem

Mission §9 "Cross-metric consistency" calls for "count totals vs bucket
totals". The `rating_distribution` evidence, when the source provides
explicit per-star counts, carries a `representedTotal` (the number of
reviews accounted for across the five buckets). Nothing compared that to
the independently reported `review_count`. A mismatch is a deterministic,
source-internal inconsistency worth surfacing — without interpreting it.

## Exact source evidence

- `review_count` evidence: `normalized_value` is the provider-reported
  review count (a finite number; expected to be a non-negative integer).
- `rating_distribution` evidence (`rating-distribution-v1`): used only when
  `availability === 'AVAILABLE'` **and** `sourceUnit === 'count'` **and**
  `representedTotal` is a non-negative integer. `representedTotal` is the
  sum of the five explicit bucket counts, set by the normalizer.

Both are already normalized on `main`. This slice adds **no** normalizer,
fixture, or schema change.

## Deterministic transformation

Metric key: `distribution_count_coverage`
Label: `Star-distribution review coverage`
Versioned method: `distribution-count-coverage-v1`

```text
review_count OR rating_distribution evidence missing -> UNAVAILABLE
    reason: "review_count and/or rating_distribution evidence is missing"
review_count normalized value not an integer >= 0    -> UNAVAILABLE
    reason: "review_count evidence is not a non-negative integer"
rating_distribution.availability !== 'AVAILABLE'      -> UNAVAILABLE
    reason: the distribution's own reason (malformed / EMPTY / …)
rating_distribution.sourceUnit !== 'count'            -> UNAVAILABLE
    reason: "rating_distribution is a percentage source and carries no
             countable review total"
representedTotal not an integer >= 0                  -> UNAVAILABLE
    reason: "rating_distribution does not carry a non-negative integer
             represented total"
otherwise                                             -> AVAILABLE
    difference      = review_count - representedTotal        (signed int)
    classification  = difference === 0 -> "exact_match"
                      difference  >  0 -> "review_count_exceeds_buckets"
                      difference  <  0 -> "buckets_exceed_review_count"
    value = { reviewCount, bucketTotal, difference, classification }
```

No tolerance band: counts are exact integers, so the gap is exact.

## Unavailable / malformed semantics

Absent (either evidence row missing), malformed (`review_count` not a
non-negative integer), not-a-count-source (percentage distribution), and
degenerate (`EMPTY` all-zero distribution) are **all** UNAVAILABLE but with
distinct `reason` strings; none is converted into a fabricated
`exact_match` or a `difference: 0`. `representedTotal` of `0` is
unreachable as an AVAILABLE distribution (all-zero counts normalize to
`EMPTY`), so a zero bucket total never masquerades as a real reconciliation.

## Formula

`difference = review_count − representedTotal`. Nothing else.

## Units

`reviews` (the gap is a count of reviews/ratings).

## Historical semantics (`metric-history-v1`)

- `NUMERIC_TRACKS`: `{ field: 'difference', unit: 'reviews', showPct: false }`
  — signed gap over time; UNAVAILABLE captures are visible null gaps with
  availability transitions; never interpolated.
- `CATEGORICAL_TRACKS`: `{ field: 'classification', kind: 'string' }`
  — change-only timeline of `exact_match` ⇄ `review_count_exceeds_buckets`
  ⇄ `buckets_exceed_review_count`.
- Mirrors `rating_distribution_consistency` exactly (numeric deviation +
  categorical classification).

## Diff semantics (`analysis-diff-v1`)

- Same `NUMERIC_TRACKS` entry; `value_changed` carries signed `absChange`
  in `reviews`, and a `classification a → b` note when it flips.
- Unchanged gap -> no change emitted.
- AVAILABLE⇄UNAVAILABLE -> `became_available` / `became_unavailable`, never
  a fabricated `0` gap.

## Tests

New file `core/test/distribution-count-coverage.test.js` (11 tests):
missing either evidence, non-integer / negative / null `review_count`,
percentage-source distribution, malformed distribution, all-zero `EMPTY`
distribution, exact match (zero gap), positive gap, negative gap,
`review_count 0` vs a real bucket total (honest negative gap, not a forced
match), determinism + evidence-id citation.

`core/test/analysis-diff.test.js` (+3): numeric gap change with a
classification note, unchanged -> no change, AVAILABLE -> UNAVAILABLE
state transition.

`core/test/metric-history.test.js` (+1): four-capture series covering
`exact_match -> exact_match (unchanged) -> unavailable (source→percent) ->
buckets_exceed_review_count`; asserts null-gap preservation,
`observations: 3`, two availability transitions, and the change-only
classification timeline.

## DB gates

| Gate | Result |
|---|---|
| Disposable migration (`:memory:` + fresh temp file) | PASS |
| `PRAGMA integrity_check` | `ok` |
| `PRAGMA foreign_key_check` | no rows |
| Fixture CLI JSON smoke | PASS — `distribution_count_coverage` honestly UNAVAILABLE (`raw-product.json` uses a percentage `starsBreakdown`), citing both evidence ids; `metricCount` 12 -> 13 |

## Web gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | PASS |
| `npx eslint` | PASS — 0 warnings |
| `npx next build` | PASS |

No web source touched.

## Security gates

| Gate | Result |
|---|---|
| `apps/web` `npm audit --audit-level=high` | 0 vulnerabilities |
| `core` dependency surface | none declared |
| Secret-pattern scan over `core/` | PASS |
| `git diff --check` | PASS |
| Avoidable warnings | 0 |

## Test gate

| Gate | Result |
|---|---|
| `cd core && node --test` | **192/192** (baseline for this slice 178, **+14**), deterministic |

## Dependencies / schema changes

- DB / schema / migration: **none**
- Dependency add/update: **none**
- Web UI change: **none**
- AI / Researchhub / clientapp contract: **none**
- Normalizer / fixture change: **none**
- Deleted files: **none**

## Limitations

- Only reconciles against a **count**-unit distribution. The current
  Amazon fixtures use percentage `starsBreakdown`, so the metric is
  UNAVAILABLE for them today; it activates when a source supplies explicit
  bucket counts (a bounded, documented source-drift shape the normalizer
  already accepts).
- `review_count` and the star-bucket total are not guaranteed by the
  marketplace to mean the same population (ratings without written
  reviews, delayed bucket refresh). A non-zero gap is reported as a
  fact about the two source fields, **not** as an error in either.
- An `EMPTY` (all-zero) distribution is treated as UNAVAILABLE rather than
  reconciled against `review_count = 0`.

## What this explicitly does NOT claim

- No fraud, review manipulation, fake-engagement, or authenticity claim.
- No product quality, popularity, or demand claim.
- No causation claim.
- No judgment about which source field (`review_count` or the buckets) is
  correct when they disagree.
- No comparison or ranking across products.

## Git delivery

- Code commit: `f088cf6 feat(core): reconcile review_count against star-distribution bucket total`
- Audit commit: `0ff724c docs: audit distribution_count_coverage slice`
- Branch: `core/distribution-count-coverage`, stacked on
  `core/answered-question-count` (PR #7)
- PR: [#8](https://example.invalid/portfolio/portfolio-productintelligence/pull/8) against `core/answered-question-count`, **merge after #7**, **not merged**.
