// Deterministic storefront funnel metrics over `storefront_funnel` evidence
// rows. Pure: every metric is AVAILABLE with a value traced to evidence ids,
// or UNAVAILABLE with a coded reason — never a guess, never a zero for an
// unknown. Descriptive only: no attribution, no causal or preference claims.
//
// Not yet wired into analyzeListingSnapshot (Step 7 adds local funnel import
// and the decision integration); this module is the canonical derivation.
import { createMetric } from '../domain/metric.js';
import {
  FUNNEL_RATIOS,
  STOREFRONT_FUNNEL_EVIDENCE_TYPE,
  StorefrontFunnelError,
  aggregateStorefrontFunnelObservations,
  createStorefrontFunnelObservation,
  funnelRatio,
} from '../domain/storefront-funnel.js';

export const STOREFRONT_COUNT_METRICS = Object.freeze({
  storefront_impressions: { measure: 'impressions', label: 'Storefront impressions', unit: 'impressions' },
  storefront_sessions: { measure: 'sessions', label: 'Storefront sessions', unit: 'sessions' },
  product_view_count: { measure: 'productViews', label: 'Product views', unit: 'views' },
  add_to_cart_count: { measure: 'addToCart', label: 'Add-to-cart count', unit: 'events' },
  checkout_start_count: { measure: 'checkoutStarts', label: 'Checkout starts', unit: 'events' },
  purchase_count: { measure: 'purchases', label: 'Purchase count', unit: 'purchases' },
});

const RATIO_LABELS = {
  view_to_cart_rate: 'View-to-cart rate',
  cart_to_checkout_rate: 'Cart-to-checkout rate',
  checkout_to_purchase_rate: 'Checkout-to-purchase rate',
  session_to_purchase_rate: 'Session-to-purchase rate',
};

export const STOREFRONT_FUNNEL_METRIC_KEYS = Object.freeze([...Object.keys(STOREFRONT_COUNT_METRICS), ...Object.keys(FUNNEL_RATIOS)]);

function parseRow(row) {
  try {
    return createStorefrontFunnelObservation(JSON.parse(row.normalized_value));
  } catch (err) {
    if (err instanceof StorefrontFunnelError || err instanceof SyntaxError) return null;
    throw err;
  }
}

export function deriveStorefrontFunnelMetrics(evidenceRows) {
  const rows = (evidenceRows ?? []).filter((r) => r.evidence_type === STOREFRONT_FUNNEL_EVIDENCE_TYPE);
  const evidenceIds = rows.map((r) => r.id);
  const parsed = rows.map(parseRow);

  let aggregate;
  if (rows.length === 0) {
    aggregate = { status: 'UNAVAILABLE', reasonCode: 'NO_FUNNEL_EVIDENCE', reason: 'NO_FUNNEL_EVIDENCE: no storefront_funnel evidence captured' };
  } else if (parsed.some((o) => o === null)) {
    aggregate = { status: 'UNAVAILABLE', reasonCode: 'INVALID_FUNNEL_EVIDENCE', reason: 'INVALID_FUNNEL_EVIDENCE: a storefront_funnel row violates the canonical contract; the series is not aggregated' };
  } else {
    aggregate = aggregateStorefrontFunnelObservations(parsed);
  }
  const unavailable = (key, label, reason) => createMetric({ key, label, state: 'UNAVAILABLE', reason, evidenceIds });

  const metrics = [];
  for (const [key, def] of Object.entries(STOREFRONT_COUNT_METRICS)) {
    if (aggregate.status !== 'AGGREGATED') {
      metrics.push(unavailable(key, def.label, aggregate.reason));
      continue;
    }
    const m = aggregate.measures[def.measure];
    if (m.state !== 'OBSERVED') {
      metrics.push(unavailable(key, def.label, m.reasonCode === 'PARTIAL_PERIOD_COVERAGE'
        ? `PARTIAL_PERIOD_COVERAGE: ${def.measure} observed in ${m.periodsObserved} of ${aggregate.periodCount} periods; not summed over fewer periods`
        : `NOT_OBSERVED: ${def.measure} is not reported by this source series`));
      continue;
    }
    metrics.push(createMetric({
      key,
      label: def.label,
      state: 'AVAILABLE',
      value: { count: m.count, periodCount: aggregate.periodCount, periodStart: aggregate.periodStart, periodEnd: aggregate.periodEnd },
      unit: def.unit,
      method: `storefront-funnel-v1: sum of source-defined ${def.measure} across one source series`,
      evidenceIds,
    }));
  }
  for (const key of Object.keys(FUNNEL_RATIOS)) {
    const r = funnelRatio(aggregate, key);
    if (r.status !== 'AVAILABLE') {
      metrics.push(unavailable(key, RATIO_LABELS[key], r.reason));
      continue;
    }
    metrics.push(createMetric({
      key,
      label: RATIO_LABELS[key],
      state: 'AVAILABLE',
      value: r.value,
      unit: 'ratio',
      method: `storefront-funnel-v1: sum(${r.value.numeratorMeasure}) / sum(${r.value.denominatorMeasure}) over one source series (ratio of sums)`,
      evidenceIds,
    }));
  }
  return metrics;
}
