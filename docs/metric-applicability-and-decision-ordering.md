# Metric Applicability and Deterministic Decision Ordering

## Metric applicability

**A registered metric is not automatically applicable.** Each analysis decides which metrics apply to it.

- **Core metrics** (no `evidenceFamily` in the registry) apply to every product analysis. When a core metric cannot be computed, it is `UNAVAILABLE` with a reason.
- **Optional first-party families** (the registry's `evidenceFamily`) apply only when the listing has evidence of that family:
  - `operational_sales`: `units_sold`, `gross_revenue`, `return_rate`
  - `storefront_funnel`: the 6 funnel counts and 4 funnel rates

  Without family evidence, these metrics are **not applicable** and are omitted. They are not counted in `quality.dataCompleteness`, and they are not listed in `limitations.unavailableMetrics`.

The rule is `isMetricApplicable` in `core/src/domain/metric-applicability.js`. It reads the metric itself: optional-family analyzers cite every row of their family in every state, so a family metric that cites no evidence means no family evidence exists. REUSE staleness relies on the same invariant.

The rule is applied in two places:

1. `analyzeListingSnapshot`, which is the source of every new analysis.
2. `readSavedReport`, which normalizes reports persisted before this rule. A legacy public-only report saved as 14/29 now reads as 14/16.

| State | Meaning | Representation |
|---|---|---|
| Observed zero | The family applies and the value is 0 | `AVAILABLE`, value 0 |
| Unknown | The family applies, but the value can't be derived | `UNAVAILABLE` plus a coded reason; listed in `unavailableMetrics` |
| Not applicable | No evidence of the family | Omitted |

| Analysis | `quality.dataCompleteness` (V5 fixture) |
|---|---|
| Public only | 14/16 |
| Public + operational | 17/19 |
| Public + storefront | 24/26 |
| Public + both | 27/29 |
| Public + partial funnel | 17/26 (missing funnel metrics stay visible) |

Three kinds of completeness stay separate:

- **Evidence checklist:** the `data_completeness` metric. Applicability does not change it.
- **Metric availability:** `quality.dataCompleteness`.
- **Decision sufficiency:** a property of decisions, not of metric counts. Data completeness is not decision sufficiency.

## Deterministic decision ordering

**Random ids never decide ranking.** `synthesizeDecisions` sorts items as follows:

1. By priority (HIGH > MEDIUM > LOW), unchanged.
2. Ties among equal-priority items are broken by `decisionSortKey`, in this order:
   - the canonical classification order (`DECISION_CLASSIFICATIONS`: OPPORTUNITY, THREAT, ADVANTAGE, WEAKNESS)
   - `messageKey`
   - the evidence-derived observation text
   - the verification metric keys

The key contains no random value, no timestamp and no insertion order. Comparison is by code unit, not locale.

Decision ids are still fresh random UUIDs, but they are identity only. The same evidence always produces the same array order, even though the ids differ between runs. Business priority and priority reasons are unchanged.

For the V5 fixture, both decisions are MEDIUM, so the handmade-look OPPORTUNITY now always comes before the packaging WEAKNESS. Previously the order was random.
