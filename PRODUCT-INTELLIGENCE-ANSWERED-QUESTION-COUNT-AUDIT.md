# Product Intelligence — `answered_question_count` Metric Audit

Date: 2026-08-31
Status: **IMPLEMENTED / validation passed**
Branch: `core/answered-question-count`
Baseline: `main @ d51cab6` (Merge PR #6 `core/rating-consistency`)

## Start & preservation

- PR #6 (`core/rating-consistency`) was a completed, CLEAN, MERGEABLE,
  160/160-green slice explicitly offered as the canonical continuation point
  by the current mission handoff (§6–§7, "Strategy A — canonicalize"). It
  carried no human/physical-validation blocker (contrast Project Pulse). It
  was normal-merged: merge commit `d51cab6`. Local `main` fast-forwarded
  `e6efe3b..d51cab6`.
- This slice branched from the new clean `main`.
- `.claude-yolo/`, `.codex-yolo/`, `MISSION.md`, and the prior
  `PRODUCT-INTELLIGENCE-UNATTENDED-CONTINUATION-20260831.md` evidence
  artifacts were preserved untracked, not committed.
- No reset, clean, force-push, or history rewrite. Paid/live acquisition
  requests: **0**.

## Problem

The `answered_questions` Evidence row (product-level answered-question count,
DOC-CONFIRMED actor field — see `capabilities.js`, `amazon-normalizer.js`)
already lands on `main` but no deterministic metric read it. A capture-over-
capture count needs a first-class metric so diff and history can track it
like any other numeric observation.

## Exact source evidence

Evidence type: `answered_questions`
- `source_type`: `third_party_provider`
- `source_method`: `apify`
- `raw_value`: provider-reported `answeredQuestions`
- `normalized_value`: the same value **iff** it is an integer `>= 0`;
  otherwise `null`
- no evidence row at all when the source omits the field

The normalizer already enforces this contract (landed in a prior slice;
covered by `test/amazon-connector.test.js:130`). This slice adds **no**
normalizer or fixture change.

## Deterministic transformation

Metric key: `answered_question_count`
Versioned method: `answered-question-count-v1`

```text
evidence row absent                     -> UNAVAILABLE
    reason: "no answered_questions evidence captured"
evidence row present, normalized value
    is not an integer >= 0              -> UNAVAILABLE
    reason: "answered_questions evidence is present but not a
             non-negative integer"     (cites the evidence id)
evidence row present, integer >= 0      -> AVAILABLE
    value: { count: <integer> }         (0 is a real value, cites the id)
```

The integer is passed through verbatim. There is **no** tier, bucket,
score, or threshold. `unit: "questions"`.

## Unavailable / malformed / valid-zero / valid-positive semantics

Four states are kept distinct and never converted into one another:

| Source field                     | Metric state | Discriminator |
|----------------------------------|--------------|---------------|
| missing (field absent)           | UNAVAILABLE  | reason "no answered_questions evidence captured"; `evidenceIds: []` |
| malformed (`null`, string, negative, non-integer) | UNAVAILABLE | reason "…present but not a non-negative integer"; cites the evidence id |
| valid numeric zero               | AVAILABLE    | `value.count === 0` |
| valid positive integer           | AVAILABLE    | `value.count === n` |

"Absent" and "malformed" are both UNAVAILABLE but carry different `reason`
strings and differ in whether an evidence id is cited — the same
machine-distinguishable convention every other analyzer metric uses.

## Formula

None. This is a pass-through observation, not a computed statistic.

## Units

`questions` (a count of answered questions).

## Historical semantics (`metric-history-v1`)

- New `NUMERIC_TRACKS` entry: `{ field: 'count', unit: 'questions',
  showPct: true }` — mirrors `review_volume`.
- Every analysis that carried the metric contributes one point.
- UNAVAILABLE captures contribute a visible gap point (`value: null`) plus an
  availability transition; values are **never** interpolated across a gap.
- `first/last/min/max/netChange/trend` derive only from AVAILABLE points.
  `< 2` AVAILABLE points -> `trend: 'insufficient_data'`.
- `netChange.pct` is `null` when the baseline observation is `0` (percent
  from zero is undefined, not `0`).
- No categorical / change-only timeline: the metric has no shape,
  classification, or flag to track.

## Diff semantics (`analysis-diff-v1`)

- Same new `NUMERIC_TRACKS` entry (diff and history agree on "the number").
- `value_changed` with signed `absChange`, `pctChange` (null from a zero
  baseline), `direction`, `unit: 'questions'`.
- Unchanged value -> no change emitted (no "no change" padding).
- AVAILABLE<->UNAVAILABLE -> `became_available` / `became_unavailable`
  transition, never a fabricated `0`.
- No tier/shape note branch applies (the metric has none).

## Tests

New file `core/test/answered-question-count.test.js` (analyzer + wiring):
absent, present-null, malformed string, negative integer, non-integer,
valid zero, valid positive, method-string disclaimer, determinism, full
fixture end-to-end (`answeredQuestions: 3` -> `{ count: 3 }` citing a real
persisted evidence id), sparse fixture (absent), normalizer emits no row on
omission, and no finding references answered questions.

`core/test/analysis-diff.test.js` (+4 tests): positive->positive rise with
percent, unchanged -> no change, `0 -> positive` (absolute delta, null
percent), and appear/disappear state transitions.

`core/test/metric-history.test.js` (+1 test): a six-capture series covering
`unavailable -> 0 -> 0 (unchanged) -> 4 (0→positive) -> 7 (positive→positive)
-> unavailable (malformed)`; asserts gap preservation, `observations: 4`,
`trend: 'increasing'`, `netChange.pct: null`, two availability transitions,
membership in `trackedMetricKeys`, and absence from `categorical`.

Covers every case the mission §8 enumerates: absent, null, malformed
string, negative, non-integer, zero, positive integer, and the historical
transitions unavailable→available, available→unavailable, 0→positive,
positive→positive, unchanged.

## DB gates

| Gate | Result |
|---|---|
| Disposable migration (`:memory:` + fresh temp file) | PASS — `001_initial.sql`, `002_analysis_reports.sql` |
| `PRAGMA integrity_check` | PASS — `ok` |
| `PRAGMA foreign_key_check` | PASS — no rows |
| Fixture CLI JSON smoke (`report-amazon B0FIXTURE1 --fixture … --json`) | PASS — `answered_question_count` AVAILABLE `{ count: 3 }`, `metricCount` 11 -> 12 |

## Web gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | PASS |
| `npx eslint` | PASS — 0 warnings |
| `npx next build` | PASS |

No web source touched; no core-backed rating/QA surface exists in the web app.

## Security gates

| Gate | Result |
|---|---|
| `apps/web` `npm audit --audit-level=high` | PASS — 0 vulnerabilities |
| `core` dependency surface | N/A — `core/package.json` declares no dependencies |
| Secret-pattern scan over `core/` source | PASS — only the pre-existing `process.env.APIFY_TOKEN` reference |
| `git diff --check` | PASS |
| Avoidable warnings | 0 |

## Test gate

| Gate | Result |
|---|---|
| `cd core && node --test` | PASS — **178/178** (baseline 160, **+18**), deterministic across repeated runs |

First run was 178/178; no pre-existing or environmental failures.

## Dependencies / schema changes

- DB / schema / migration: **none**
- Dependency add/update: **none**
- Web UI change: **none**
- AI / Researchhub / clientapp contract: **none**
- Normalizer / fixture change: **none** (evidence contract already on `main`)
- Deleted files: **none** (no unknown/generated/evidence file removed)

## Limitations

- `answered_questions` is **not** added to
  `EXPECTED_EVIDENCE_TYPES` (the `data_completeness` checklist). Doing so
  would change an unrelated metric's ratio and history for every listing;
  it belongs in its own completeness-scope slice. Recorded in NEXT-STEPS.
- The metric describes only the reported count at capture time. Provider
  refresh cadence for the answered-question count is unknown, so a flat
  series does not imply the true count is flat.
- Malformed detection relies on the normalizer's contract: a source value
  that is a valid integer `>= 0` but semantically wrong (e.g. stale) is
  indistinguishable from a correct one and is treated as AVAILABLE.

## What this explicitly does NOT claim

- No inference that a higher answered-question count means higher product
  quality, popularity, demand, conversion, legitimacy, or commercial
  success.
- No causation claim in either direction.
- No fraud, manipulation, fake-engagement, or authenticity claim.
- No comparison or ranking judgment — this slice only observes and tracks
  one count.

## Git delivery

- Code commit: `3bbfcd2 feat(core): derive answered_question_count metric from answered_questions evidence`
- Audit commit: `208f25f docs: audit answered_question_count slice`
- Branch: `core/answered-question-count`
- PR: [#7](https://example.invalid/portfolio/portfolio-productintelligence/pull/7) — open for review, **not merged** (mission §15 step 9).
- Merge status: unmerged; awaiting review.
