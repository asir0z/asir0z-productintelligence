# Lagrange — Synthetic Validation & Stress Harness

Deterministic, zero-cost validation of the Product Intelligence Core / Lagrange analytical pipeline
against **ground truth we construct**, not against Lagrange's own output.

Created by the dedicated `lagrange-stress` validation session (2026-09-05). Full write-up:
`~/LAGRANGE-SYNTHETIC-VALIDATION-2026-09-05.md` + `.json`.

## Principle

The harness **never re-implements analysis**. Every metric / trend / trajectory / driver / diff /
report is produced by unmodified `core/src` code, reached through the same entry point the HTTP
server uses (`runAmazonReport`). The harness only:

1. turns a controlled synthetic customer population into a raw Amazon dataset-item payload,
2. feeds it through `createFixtureAmazonSource` (Core's own offline source) into `runAmazonReport`
   against a **disposable** SQLite file,
3. reads results back via Core's own pure functions,
4. compares them to expectations derived **by construction** in `scenarios/golden.js`.

No billable Apify run, no paid API, no production DB, no network.

## Layout

```
lib/
  rng.js            mulberry32 PRNG (seed 20260905)
  distribution.js   customer counts -> {stars, starsBreakdown %, reviewsCount}; ground-truth helpers
  payload.js        raw Amazon dataset-item builder (omits fields on request)
  harness.js        runCapture / classifiedHistory / restampChronology / deriveViews / dbStats
  checks.js         assertion collector
scenarios/
  golden.js         Tier A — 18 hand-checkable scenarios + deriveExpectations() (the ground truth)
  representative.js  Tier B — 120 parametric products, 14 shapes x 5 marketplace tags
  capabilities.js   Tier A-capabilities (2026-09-15) — Voice of Customer / Competitor /
                    Decision Intelligence / provider-degradation golden scenarios, driven
                    through the REAL compareAmazonProducts/decideAmazonProduct entrypoints
                    (not just runAmazonReport) — see lib/harness.js#runComparison/runDecision
runners:
  run-tier-a.js         golden micro                         node run-tier-a.js
  run-capabilities.js   VoC / Competitor / Decision / provider node run-capabilities.js
  run-tier-b.js         representative + correctness metrics  node run-tier-b.js
  run-tier-c.js         stress / envelope + determinism      LAGRANGE_STRESS_N=400 node run-tier-c.js
  run-invariants.js     8 invariant groups                   node run-invariants.js
  run-export.js         export audit (TXT/HTML, EN/TR)       node run-export.js [--samples]
  run-ui-smoke.js       core + next dev + proxy round-trip   node run-ui-smoke.js
  run-workflow-browser.js production web + isolated Core + Playwright (see below)
  run-all.js            everything -> ~/LAGRANGE-SYNTHETIC-VALIDATION-2026-09-05.json
samples/            one committed sample TXT + HTML report
```

## Run everything

```
LAGRANGE_STRESS_N=400 LAGRANGE_UI_SMOKE=1 node tools/synthetic-validation/run-all.js
```

Exit 0 = `PASS`. The result JSON carries per-category accuracy, the acceptance gate, timings, DB
growth, and every failing assertion.

## Browser workflow regressions

Build `apps/web` first (`npm --prefix apps/web run build`), then run:

```sh
node tools/synthetic-validation/run-workflow-browser.js
```

Requires an installed Playwright with Chromium. If Playwright is installed outside
this repository, set `LAGRANGE_PLAYWRIGHT_MODULE` to its absolute ESM entrypoint.
The runner starts private services on ports 8898 and 3299, refuses occupied ports,
uses a disposable SQLite database, clears provider credentials, and disables new
Apify runs. It closes its services and deletes the scratch database on exit.

Covers EN/TR finding and decision evidence, hidden technical IDs, cached source
reopening, network failure/retry, mobile overflow, and report/selection consistency.
The real-product UI test uses explicitly mocked fixture-backed transport for the
main product and a known competitor. Missing competitor acquisition uses the real
Core no-capture path. This validates UI composition, not real marketplace data.

## Offline provider insight alignment

Run the fixed regression corpus without services, credentials, or model calls:

```sh
node --test core/test/insight-alignment-eval.test.js
```

These tests also run with `npm --prefix core test`. The pure review helper is
`lib/insight-alignment.js`; cases are in `scenarios/insight-alignment.js`.
Call `evaluateInsightAlignment(insight, context)` with Core's canonical metrics
or a saved report model. It neither alters the input nor filters runtime output.
Existing Core citation sanitization remains the citation-existence boundary.

The evaluator checks a deliberately small English vocabulary:

- Explicit rating, review-count, discount-percent, and currency-prefixed price
  phrases against the corresponding **directly cited available metric field**.
  An identical number in an unrelated field cannot supply support. Missing
  direct citations, unavailable values, and mismatched numbers/currencies get
  distinct review flags.
- Explicit fresh-source claims against the cited `source_freshness` tier, as
  recorded at analysis time. No wall clock is used. Current/accurate-information
  claims are flagged because snapshot age cannot establish those guarantees.
- Explicit pricing-effectiveness, price-to-sales causation, and guaranteed
  pricing-outcome phrases. A discount observation establishes none of these.

Results carry matched claim fragments and reasons. `REVIEW_REQUIRED` means a
rule raised a concern, **not proven falsehood**. `NO_RULE_FLAGS` means at least
one recognized claim was checked and none triggered a rule; it does not approve
the whole insight. `NOT_ASSESSED` means no supported claim pattern was found.
There is no confidence score or semantic-truth/accuracy percentage.

Limits: English lexical patterns only; paraphrases, Turkish text, general
sparse-evidence overclaims, quotes, date assertions, and arbitrary causal claims
are not covered. Negated, quoted, or hypothetical phrases can produce false
positives. Findings/themes are not expanded into numeric support; a valid
finding-only citation can still require manual review. Numeric comparison is
exact, with English decimal/thousands syntax and explicit currency codes;
rounding, conversions, derived arithmetic, and other formats are not inferred.
The corpus includes unsupported paraphrases to preserve `NOT_ASSESSED`, plus
uncertainty-aware controls and mixed claims so a hedge cannot exempt another
recognized assertion.

Two summaries were copied from accepted report
`5c457897-9e57-4632-a02e-6a8f1bd7c5f8` (2026-09-29), with minimal reconstructed
fixture context: pricing effectiveness and current-information freshness.
Machine acceptance of transport, persistence, and citation resolution did not
establish those interpretations' evidence alignment. The adapter replay uses an
injected transport and proves a valid citation can survive sanitization while
the claim is independently flagged. No production database is needed by tests.

## Notes / known harness boundaries

- Capture timestamps: Core's application layer stamps `nowIso()` (see Defect #3 in the write-up), so
  back-to-back captures share a millisecond and `spanHours ≈ 0`. Ordering is still deterministic
  (rowid tiebreak) and every classification is timestamp-independent. `restampChronology()` proves
  the span math on a disposable DB.
- `deriveExpectations()` is omit-aware: it models Core's *evidence-availability* rules (which field
  produces which metric) but not the numeric analysis — that is Core's job and the thing under test.
