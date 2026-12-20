# Product Intelligence — `price_list_price_coherence` Metric Audit

Date: 2026-08-31
Status: **IMPLEMENTED / validation passed**
Branch: `core/price-list-price-coherence` (off clean `main`)
Baseline: `main @ a9e7e82` (PR #6 + PR #7 merge `808d616` + PR #8 merge `a9e7e82`).

## Start & preservation

- PR stack #7 → #8 was drained first: each PR verified (focused additive
  diff, tests, no schema/dependency change, audit-matches-implementation)
  then NORMAL-MERGED with a merge commit. PR #8's base was retargeted
  `core/answered-question-count` → `main` after #7 landed; the retarget was
  non-destructive (`git log main..core/distribution-count-coverage` showed
  only the 3 distribution_count_coverage commits — merge-base `44fa2d7` was
  already on `main`). No rebase, no force-push, no history rewrite.
- This slice branches from the resulting clean `main @ a9e7e82`.
- `.claude-yolo/`, `.codex-yolo/`, `MISSION.md`, and the
  unattended-continuation note preserved untracked, not committed. Staging
  used explicit file lists only (never `git add -A`).
- No reset, clean, force-push, or history rewrite. Paid/live acquisition
  requests: **0**.

## Problem

Mission §6 family E ("cross-source consistency — only if two independent
source values already exist and provenance is unambiguous") and
`DISTRIBUTION-COUNT-COVERAGE-NEXT-STEPS.md` candidate C. The source captures
two independent price numbers, `price` and `list_price`. `discount_relation`
divides them into a percentage but never asserts the sign is coherent — a
`price` above `list_price` (an "impossible discount") silently produced a
negative `discountPct` and no distinct, trackable state. Nothing surfaced
`price ≤ list_price` as a first-class, deterministic coherence classification.

## Exact source evidence

- `price` evidence: `normalized_value` is `{ amount: <finite number>,
  currency: <string> }` (see `amazon-normalizer.js`; same shape
  `price_observation` / `discount_relation` already consume).
- `list_price` evidence: same `{ amount, currency }` shape; the normalizer
  emits it only when the source carries `listPrice.value` as a finite
  number, else a present row with `normalized_value: null`.

Both are already normalized on `main`. This slice adds **no** normalizer,
fixture, or schema change.

## Deterministic transformation

Metric key: `price_list_price_coherence`
Label: `Price vs list-price coherence`
Versioned method: `price-list-price-coherence-v1`

```text
price OR list_price evidence row missing              -> UNAVAILABLE
    reason: "price and/or list_price evidence is missing"
either normalized value not { amount:number(finite), currency } -> UNAVAILABLE
    reason: "price and/or list_price evidence is present but not a
             numeric amount+currency"
either amount < 0                                     -> UNAVAILABLE
    reason: "price and/or list_price is a negative amount"
price.currency !== list_price.currency                -> UNAVAILABLE
    reason: "price and list_price are in different currencies"
otherwise                                             -> AVAILABLE
    difference     = round2(list_price.amount - price.amount)   (signed)
    classification = difference  >  0 -> "price_below_list_price"
                     difference === 0 -> "price_equals_list_price"
                     difference  <  0 -> "price_exceeds_list_price"
    value = { priceAmount, listPriceAmount, difference, currency,
              classification }
```

`difference` is rounded to 2 decimals **before** classification, so
floating-point subtraction noise (`39.9 - 34.9`) and sub-cent gaps are
treated as equal — deterministic and reproducible.

## Unavailable / malformed / zero semantics

`missing` (row absent), `malformed` (present but not a numeric
amount+currency), `negative amount`, and `different currencies` are **all**
UNAVAILABLE with **distinct** `reason` strings; none is converted into a
fabricated `price_equals_list_price` or `difference: 0`. A **zero amount**
(`price: 0` or `list_price: 0`) is a valid number taken at face value and
classified arithmetically — it is not treated as missing. A **zero
difference** (`price == list_price`) is the metric's meaningful "valid zero":
`AVAILABLE` `price_equals_list_price`, never collapsed with unavailability.

## Formula

`difference = round2(list_price.amount − price.amount)`. Nothing else. No
division, no tolerance band beyond the 2-decimal rounding.

## Units

The `price` currency code (e.g. `USD`) — `difference` is a signed money
amount in that currency. History/diff resolve the unit from the value's
`currency` field (`unitFrom: 'currency'`), matching `price_observation`.

## Historical semantics (`metric-history-v1`)

- `NUMERIC_TRACKS`: `{ field: 'difference', unitFrom: 'currency', showPct: false }`
  — signed gap over time; UNAVAILABLE captures are visible null gaps with
  availability transitions; never interpolated. `showPct: false` because a
  percent change off a possibly-zero gap baseline is meaningless (same
  choice as `distribution_count_coverage`).
- `CATEGORICAL_TRACKS`: `{ field: 'classification', kind: 'string' }`
  — change-only timeline of `price_below_list_price` ⇄
  `price_equals_list_price` ⇄ `price_exceeds_list_price`.
- Mirrors `rating_distribution_consistency` / `distribution_count_coverage`
  exactly (numeric scalar + categorical classification).

## Diff semantics (`analysis-diff-v1`)

- Same `NUMERIC_TRACKS` entry; `value_changed` carries signed `absChange`
  in the price currency and a `classification a → b` note when it flips.
- Unchanged gap -> no change emitted.
- AVAILABLE⇄UNAVAILABLE -> `became_available` / `became_unavailable` via the
  existing `stateChange` path, never a fabricated `0` gap.
- Known minor gap: a pure currency swap on **both** fields with an
  identical numeric `difference` emits no diff entry for this metric
  (`numericChange` only special-cases currency swaps for `price_observation`
  / `discount_relation`) — but `price_observation` still reports the
  capture-level currency change, so it is never invisible.

## Tests

New file `core/test/price-list-price-coherence.test.js` (14 tests):
missing either row (absent, reason distinct from malformed); present-but-
null normalized value; non-numeric / NaN / string / missing-amount value;
negative amount; different currencies; price below list (positive gap,
full value shape + evidence ids); price equal to list (zero gap / valid
zero); price above list (negative gap, "impossible discount"); zero amount
taken at face value (all three classifications); sub-cent gap rounds to
equal; float subtraction rounded not leaked; determinism; method string
disclaims inference; emits no finding.

`core/test/analysis-diff.test.js` (+3): numeric gap change in the price
currency with a classification note; unchanged -> no change;
AVAILABLE -> UNAVAILABLE (currency mismatch) state transition.

`core/test/metric-history.test.js` (+1): four-capture series
`price_below_list_price -> unchanged -> unavailable (missing) ->
price_exceeds_list_price`; asserts `[5, 5, null, -3]` point values (null
gap preserved), `observations: 3`, `unit: 'USD'`, two availability
transitions, and the change-only classification timeline.

Mission §9 matrix coverage: absent ✓ · null ✓ · malformed ✓ · valid zero
✓ (zero gap) · valid positive ✓ · unchanged ✓ · increase ✓ · decrease ✓
· available→unavailable ✓ · unavailable→available ✓ · history persistence
✓ · diff output ✓. Domain edges: negative amount, currency mismatch,
zero amount, sub-cent rounding, float-noise rounding.

## DB gates

| Gate | Result |
|---|---|
| Disposable migrations 001 + 002 (fresh temp file) | applied cleanly |
| `PRAGMA integrity_check` | `ok` |
| `PRAGMA foreign_key_check` | no rows |
| Fixture CLI JSON smoke (`report-amazon` ×2 + `history-amazon`) | PASS — metric `AVAILABLE` `price_below_list_price` (`raw-product.json`: price 34.9 / list 39.9 USD → difference 5.0); second capture 31.9 → difference 8.0, tracked in diff (`5 → 8 USD (+3)`) and history (numeric `increasing` + classification stable); `metricCount` 13 -> 14 |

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
| Secret-pattern scan over `core/` changes | PASS |
| `git diff --check` | PASS |
| Avoidable warnings | 0 |

## Test gate

| Gate | Result |
|---|---|
| `cd core && node --test` | **210/210** (baseline for this slice 192, **+18**), deterministic |

## Dependencies / schema changes

- DB / schema / migration: **none**
- Dependency add/update: **none**
- Web UI change: **none**
- AI / Researchhub / clientapp contract: **none**
- Normalizer / fixture change: **none**
- Deleted files: **none**

## Limitations

- Compares only the two numbers as captured in one snapshot. It does not
  verify either against an external MSRP, a historical price, or a
  competitor price.
- It does not decide which field is "correct" when they disagree.
  `price_exceeds_list_price` is a data-coherence flag, not an assertion
  that `list_price` is the true value.
- A zero-amount `price` or `list_price` is taken at face value; the
  classification still applies arithmetically. It is not treated as
  missing (only negative amounts are rejected as malformed).
- `price_equals_list_price` means only that the two captured numbers match
  — not that no promotion exists elsewhere.
- Currency conversion is never performed; different currencies are
  UNAVAILABLE, not normalized.
- Classification is on the 2-decimal-rounded gap; sub-cent differences are
  treated as equal.
- Runs independently of `discount_relation`; the two are not
  cross-validated against each other.

## What this explicitly does NOT claim

- No fraud, price-manipulation, or deceptive-pricing claim.
- No "good deal" / "bad deal" / consumer-value judgment.
- No claim about MSRP inflation or reference-price legitimacy (a
  legal/policy question this metric does not touch).
- No causation, seller-intent, or behavior inference.
- No product quality, popularity, or demand claim.
- No comparison or ranking across products.

## Git delivery

- Code commit: `d50cba8 feat(core): assert price vs list_price coherence`
- Audit commit: this document (`docs: audit price_list_price_coherence slice`)
- Branch: `core/price-list-price-coherence`, off `main @ a9e7e82`
- PR: [#9](https://example.invalid/portfolio/portfolio-productintelligence/pull/9)
  against `main` — **NOT merged** (mission §11: new slice PR left reviewable).
