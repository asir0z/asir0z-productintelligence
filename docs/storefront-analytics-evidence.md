# Storefront Analytics Evidence

This is the provider-neutral foundation for first-party storefront and funnel evidence. The code lives in three places:

- `core/src/domain/storefront-funnel.js`: the contract, validation and aggregation.
- `core/src/analysis/storefront-funnel-analyzer.js`: turns evidence rows into metrics.
- `core/src/domain/metric-registry.js`: the metric definitions.

## Grain

The grain is **`PRODUCT_PERIOD_FUNNEL`**: one canonical product, one half-open period `[periodStart, periodEnd)`, one source series, and aggregate counts.

It is not a customer, session event, order, user or experiment unit. Sessions are not unique people. Purchases are not unique customers and not revenue.

## Contract

```
StorefrontFunnelObservation {
  canonicalProductId        required  existing listing id (never assumed = SKU/variant/analytics id)
  source                    required  source label; part of the series identity
  measurementDefinition?    optional  source-declared event definition/version; part of the series identity
  periodStart, periodEnd    required  ISO-8601; start < end; adjacent periods allowed
  impressions? sessions? productViews? addToCart? checkoutStarts? purchases?
}
```

- At least one measure is required, and no single measure is required.
- Each measure is a non-negative safe integer. Negative, fractional, NaN, Infinity, null and string values are rejected.
- **Unknown is not zero.** An absent measure stays absent. `0` means the source observed zero events.
- Unknown fields are rejected. That covers provider-specific fields (`shopifyOnlineStoreSessions`, ...), PII, revenue, and experiment fields (`treatment`, `variant`, `assignment`).
- No universal funnel ordering is enforced. For example, `purchases > sessions` is kept as reported, because sources differ in definitions and attribution windows. Values are never rewritten.
- The evidence type is `storefront_funnel` and the sensitivity is `BUSINESS_INTERNAL`. Delivery projects only `PUBLIC` evidence, so raw funnel rows never reach consumer output.

## Primitives

What each measure counts is defined by the source.

| Measure | Meaning |
|---|---|
| impressions | product or listing exposure observations |
| sessions | aggregate sessions associated with the product |
| productViews | product or detail-page views |
| addToCart | add-to-cart events |
| checkoutStarts | checkout starts |
| purchases | completed purchases or conversions (a count, not revenue) |

## Metrics

All metrics use the existing registry, `scope: PRODUCT` and `temporalSemantics: DELTA`.

- **Counts:** `storefront_impressions`, `storefront_sessions`, `product_view_count`, `add_to_cart_count`, `checkout_start_count`, `purchase_count`. They are `NEUTRAL`: more sessions are not "better" without business context.
- **Rates:** each rate names its numerator and denominator.

| Key | Definition |
|---|---|
| `view_to_cart_rate` | addToCart / productViews |
| `cart_to_checkout_rate` | checkoutStarts / addToCart |
| `checkout_to_purchase_rate` | purchases / checkoutStarts |
| `session_to_purchase_rate` | purchases / sessions |

Some metrics are deliberately not defined:

- No generic `conversion_rate`.
- No impression-based ratio, because exposure semantics are too provider-dependent.
- No engagement score.
- No `preference_lift`. Preference lift needs an experiment, a survey or another justified comparison, and funnel counts are none of these.

A rate's `value` is `{ rate, numerator, denominator, numeratorMeasure, denominatorMeasure }`. `rate` is the exact fraction; rounding belongs to presentation.

## Availability reasons

When a metric is `UNAVAILABLE`, its reason starts with one of these codes:

| Code | Meaning |
|---|---|
| `NO_FUNNEL_EVIDENCE` | no funnel rows |
| `INVALID_FUNNEL_EVIDENCE` | a row violates the contract, so the series is not aggregated |
| `NOT_OBSERVED` | the series never reports this measure |
| `PARTIAL_PERIOD_COVERAGE` | the measure is missing in some periods, so it is not summed over fewer periods |
| `MISSING_DENOMINATOR` / `MISSING_NUMERATOR` | that side was not observed, and it is never inferred |
| `ZERO_DENOMINATOR` | the denominator was observed as 0, so the rate is undefined. It is **not 0%**. An observed 0 numerator over a positive denominator *is* 0. |
| `MULTIPLE_FUNNEL_SOURCES` | more than one source. Nothing is summed, even across non-overlapping periods. |
| `INCOMPATIBLE_SOURCE_SEMANTICS` | one source reports several measurement definitions |
| `OVERLAPPING_PERIODS` | periods within one series overlap, so summing would double-count |
| `MULTIPLE_PRODUCTS` | aggregation is per product |

## Aggregation

Aggregation runs only over one series (the same `source` and `measurementDefinition`).

- Counts are summed.
- Rates are a **ratio of sums**, never an average of ratios. For example, 10/100 and 40/200 aggregate to 50/300 = 16.67%, not 15%.
- Two sources are never additive. For example, A (100 sessions, 10 purchases) and B (100 sessions, 20 purchases) give `MULTIPLE_FUNNEL_SOURCES`, not 200/30. Cross-source compatibility is not modeled yet. It would need explicit evidence.

## Analytics boundary

Funnel metrics are **descriptive** only:

- No diagnostic, predictive or causal stage uses them.
- No forecast is produced.
- No cohort or segment is inferred: `PRODUCT_PERIOD_FUNNEL` is not a customer cohort.
- Causal eligibility stays `INELIGIBLE`: there is no treatment, control, assignment or counterfactual.
- A change in a funnel metric is not a causal effect, and observed conversion is not feature attribution.

## Status

Step 7 wired these metrics into `analyzeListingSnapshot`, REUSE invalidation and the praise decision. It also added local import (see `funnel-import.md`). There is still no provider connector, no OAuth and no cross-source compatibility mapping.
