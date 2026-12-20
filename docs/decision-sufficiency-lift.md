# Decision Sufficiency Lift

This doc covers whether first-party operational data improves a decision, and by how much. The golden test is `core/test/golden-first-party-sufficiency-lift.test.js`. The evaluation helper is `core/test/helpers/decision-evidence-delta.js`, and it is test-only.

## Golden

One product (`B0FIXTURE1`, the V5 fixture) is analyzed twice through `runProductIntelligence()`:

1. **Before.** Public listing evidence only.
2. **Import.** Six adjacent monthly `PRODUCT_PERIOD` rows (`golden-six-months.json`) go through `importOperationalFile()`. They come from one source, one SKU→ASIN mapping and one currency (USD). There are no return reasons and no PII.
3. **After.** A normal REUSE run detects the new local evidence and recomputes the analysis locally. It makes no acquisition and no model call, and FORCE is not used.

| | Before (public only) | After (+ first-party history) |
|---|---|---|
| Packaging complaint | known (customer evidence) | known |
| Overall return incidence | unknown | 370 / 3050 = 12.13% |
| Commercial scale | unknown | 3050 units, 97,295 USD gross |
| Return-reason attribution | unknown | **still unknown** |
| Packaging sufficiency | PARTIAL | **PARTIAL** |
| Confidence / priority / classification | MEDIUM / MEDIUM / WEAKNESS | unchanged |
| Handmade-look opportunity (control) | PARTIAL, conversion gap | unchanged, lift `NONE` |

The packaging decision gains `return_rate`, the `operational` source domain and the six operational evidence ids. Its gap narrows from "return/damage rate unavailable, commercial scale unknown" to "overall return rate observed, but not attributed by reason, so whether this complaint drives returns is unproven". The lift is `MATERIAL`, but the status change is none.

## Lift vocabulary

The vocabulary is qualitative. The architecture has no principled numeric sufficiency score, so the golden does not invent one.

- `FULL`: the decision became `SUFFICIENT`.
- `MATERIAL`: gaps narrowed or resolved, with a new verification metric and new cited evidence.
- `NARROWED`: gaps narrowed without new metric evidence.
- `NONE`: the gaps are unchanged.

Decisions are matched across runs by classification, message template and quoted theme. Generated ids are fresh on every synthesis.

## Invariants the golden pins

- Data completeness is not decision sufficiency. The `data_completeness` evidence checklist stays at 1.0 before and after, and aggregate sufficiency stays `PARTIAL`, while the packaging gap narrows. `quality.dataCompleteness` counts applicable metrics. It moves from 14/16 to 17/19, because the operational family becomes applicable once its evidence exists (see `metric-applicability-and-decision-ordering.md`).
- An overall return rate is not a packaging-specific return rate, and observation is not causation. No causal claim is made, and causal eligibility stays `INELIGIBLE`.
- Gross revenue only describes commercial scale. No net revenue, profit, margin, revenue-at-risk or recovery figures are derived.
- New evidence does not improve every decision. The handmade-look opportunity and every other decision get no operational evidence.
- Zero is not unknown. `returnUnits: 0` gives an observed 0% rate, and the complaint still stands. When `returnUnits` is missing, units and revenue are observed but the rate stays `UNAVAILABLE`. With revenue only, no unit denominator is invented.
- An exact re-import is a `NOOP`. It adds no evidence, does not double-count metrics and does not raise confidence.
- Six product periods do not make a customer cohort. Cohort analysis stays ineligible.
- Operational history is present, but the current forecasting pipeline does not use that series. Forecast readiness is unchanged (`NOT_READY`).
- Seller rows stay `BUSINESS_INTERNAL`. They shape metrics and decisions, but the delivery response never exposes them, and only the file basename is recorded.
