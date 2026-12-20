import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FUNNEL_MEASURES,
  FUNNEL_RATIOS,
  STOREFRONT_FUNNEL_GRAIN,
  STOREFRONT_FUNNEL_SENSITIVITY,
  StorefrontFunnelError,
  aggregateStorefrontFunnelObservations,
  createStorefrontFunnelObservation,
  funnelRatio,
  validateStorefrontFunnelObservation,
} from '../src/domain/storefront-funnel.js';
import { STOREFRONT_FUNNEL_METRIC_KEYS, deriveStorefrontFunnelMetrics } from '../src/analysis/storefront-funnel-analyzer.js';
import { getMetricDefinition } from '../src/domain/metric-registry.js';

const JAN = { periodStart: '2026-01-01', periodEnd: '2026-02-01' };
const FEB = { periodStart: '2026-02-01', periodEnd: '2026-03-01' };
const obs = (fields) => createStorefrontFunnelObservation({ canonicalProductId: 'listing-1', source: 'store-a', ...JAN, ...fields });
const rejects = (input, code, field) => assert.throws(
  () => validateStorefrontFunnelObservation({ canonicalProductId: 'listing-1', source: 'store-a', ...JAN, ...input }),
  (err) => err instanceof StorefrontFunnelError && err.code === code && (field === undefined || err.field === field),
);
let seq = 0;
const row = (observation, extra = {}) => ({ id: `ev-${++seq}`, evidence_type: 'storefront_funnel', normalized_value: JSON.stringify(observation), ...extra });
const metric = (metrics, key) => metrics.find((m) => m.key === key);

// ------------------------------------------------------------------ contract

test('grain, primitives, and sensitivity are explicit and provider-neutral', () => {
  assert.equal(STOREFRONT_FUNNEL_GRAIN, 'PRODUCT_PERIOD_FUNNEL');
  assert.equal(STOREFRONT_FUNNEL_SENSITIVITY, 'BUSINESS_INTERNAL');
  assert.deepEqual([...FUNNEL_MEASURES], ['impressions', 'sessions', 'productViews', 'addToCart', 'checkoutStarts', 'purchases']);
});

test('valid partial and complete observations; absent measures stay absent', () => {
  const partial = obs({ purchases: 5 });
  assert.equal(partial.purchases, 5);
  for (const m of FUNNEL_MEASURES.filter((x) => x !== 'purchases')) assert.ok(!(m in partial), `${m} not defaulted`);
  assert.equal(partial.periodStart, '2026-01-01T00:00:00.000Z');

  const complete = obs({ impressions: 5000, sessions: 900, productViews: 800, addToCart: 120, checkoutStarts: 60, purchases: 45, measurementDefinition: 'storefront-v2' });
  assert.equal(complete.measurementDefinition, 'storefront-v2');
  assert.ok(Object.isFrozen(complete));
});

test('rejects: no measures, negative, fractional, NaN, Infinity, non-number counts', () => {
  rejects({}, 'MISSING_REQUIRED_FIELD');
  rejects({ sessions: -1 }, 'INVALID_SOURCE_DATA', 'sessions');
  rejects({ purchases: 1.5 }, 'INVALID_SOURCE_DATA', 'purchases');
  rejects({ addToCart: Number.NaN }, 'INVALID_SOURCE_DATA', 'addToCart');
  rejects({ productViews: Number.POSITIVE_INFINITY }, 'INVALID_SOURCE_DATA', 'productViews');
  rejects({ checkoutStarts: '10' }, 'INVALID_SOURCE_DATA', 'checkoutStarts');
  rejects({ purchases: null }, 'INVALID_SOURCE_DATA', 'purchases');
});

test('rejects: invalid or inverted period, missing identity or source', () => {
  rejects({ purchases: 1, periodEnd: '2026-01-01' }, 'INVALID_SOURCE_DATA', 'periodEnd');
  rejects({ purchases: 1, periodStart: '2026-03-01' }, 'INVALID_SOURCE_DATA', 'periodEnd');
  rejects({ purchases: 1, periodStart: 'last month' }, 'INVALID_SOURCE_DATA', 'periodStart');
  rejects({ purchases: 1, canonicalProductId: undefined }, 'MISSING_REQUIRED_FIELD', 'canonicalProductId');
  rejects({ purchases: 1, source: '' }, 'INVALID_SOURCE_DATA', 'source');
});

test('rejects provider-specific, PII, revenue, and experiment fields (not in the canonical schema)', () => {
  for (const field of ['amazonSessionPercentage', 'shopifyOnlineStoreSessions', 'ga4ItemViewEvent', 'metaPixelPurchase',
    'customerEmail', 'userId', 'orderId', 'revenue', 'treatment', 'variant', 'assignment', 'uniqueVisitors', 'engagementScore', 'preferenceLift']) {
    rejects({ purchases: 1, [field]: 1 }, 'INVALID_SOURCE_DATA');
  }
});

test('error messages do not echo record values', () => {
  try {
    validateStorefrontFunnelObservation({ canonicalProductId: 'listing-1', source: 'store-a', ...JAN, sessions: -987654 });
    assert.fail('expected rejection');
  } catch (err) {
    assert.ok(!err.message.includes('987654'));
  }
});

test('no universal funnel ordering is imposed: purchases > sessions is accepted unchanged', () => {
  const o = obs({ sessions: 10, purchases: 12 });
  assert.equal(o.purchases, 12);
  assert.equal(o.sessions, 10);
});

// --------------------------------------------------------------- aggregation

test('UNKNOWN != ZERO: observed zero aggregates, missing stays unknown', () => {
  const agg = aggregateStorefrontFunnelObservations([obs({ sessions: 100, addToCart: 0 })]);
  assert.deepEqual(agg.measures.addToCart, { state: 'OBSERVED', count: 0 });
  assert.deepEqual(agg.measures.checkoutStarts, { state: 'UNKNOWN', reasonCode: 'NOT_OBSERVED' });
});

test('same-source adjacent periods sum counts; a measure missing in one period is not summed', () => {
  const agg = aggregateStorefrontFunnelObservations([obs({ ...FEB, sessions: 200, purchases: 40 }), obs({ sessions: 100, purchases: 10, addToCart: 7 })]);
  assert.equal(agg.status, 'AGGREGATED');
  assert.equal(agg.grain, 'PRODUCT_PERIOD_FUNNEL');
  assert.equal(agg.periodCount, 2);
  assert.equal(agg.contiguous, true);
  assert.equal(agg.periodStart, '2026-01-01T00:00:00.000Z');
  assert.equal(agg.periodEnd, '2026-03-01T00:00:00.000Z');
  assert.deepEqual(agg.measures.sessions, { state: 'OBSERVED', count: 300 });
  assert.deepEqual(agg.measures.purchases, { state: 'OBSERVED', count: 50 });
  assert.deepEqual(agg.measures.addToCart, { state: 'UNKNOWN', reasonCode: 'PARTIAL_PERIOD_COVERAGE', periodsObserved: 1 });
});

test('RATIO OF SUMS != AVERAGE OF RATIOS: 10/100 + 40/200 -> 50/300', () => {
  const agg = aggregateStorefrontFunnelObservations([obs({ sessions: 100, purchases: 10 }), obs({ ...FEB, sessions: 200, purchases: 40 })]);
  const r = funnelRatio(agg, 'session_to_purchase_rate');
  assert.equal(r.status, 'AVAILABLE');
  assert.equal(r.value.rate, 50 / 300);
  assert.notEqual(r.value.rate, (0.1 + 0.2) / 2);
  assert.deepEqual([r.value.numerator, r.value.denominator], [50, 300]);
  assert.equal(r.value.numeratorMeasure, 'purchases');
  assert.equal(r.value.denominatorMeasure, 'sessions');
});

test('ZERO DENOMINATOR != ZERO CONVERSION; MISSING DENOMINATOR != ZERO DENOMINATOR', () => {
  const zeroDen = funnelRatio(aggregateStorefrontFunnelObservations([obs({ sessions: 0, purchases: 0 })]), 'session_to_purchase_rate');
  assert.equal(zeroDen.status, 'UNAVAILABLE');
  assert.equal(zeroDen.reasonCode, 'ZERO_DENOMINATOR');
  assert.equal(zeroDen.value, undefined);

  const zeroConv = funnelRatio(aggregateStorefrontFunnelObservations([obs({ sessions: 100, purchases: 0 })]), 'session_to_purchase_rate');
  assert.equal(zeroConv.status, 'AVAILABLE');
  assert.equal(zeroConv.value.rate, 0);

  const missingDen = funnelRatio(aggregateStorefrontFunnelObservations([obs({ purchases: 5 })]), 'session_to_purchase_rate');
  assert.equal(missingDen.reasonCode, 'MISSING_DENOMINATOR');
  const missingNum = funnelRatio(aggregateStorefrontFunnelObservations([obs({ sessions: 50 })]), 'session_to_purchase_rate');
  assert.equal(missingNum.reasonCode, 'MISSING_NUMERATOR');
});

test('MULTIPLE SOURCES != ADDITIVE FUNNEL: A(100/10) + B(100/20) never becomes 200/30', () => {
  const a = obs({ sessions: 100, purchases: 10 });
  const b = obs({ source: 'store-b', sessions: 100, purchases: 20 });
  const agg = aggregateStorefrontFunnelObservations([a, b]);
  assert.equal(agg.status, 'UNAVAILABLE');
  assert.equal(agg.reasonCode, 'MULTIPLE_FUNNEL_SOURCES');
  assert.equal(agg.measures, undefined);
  const r = funnelRatio(agg, 'session_to_purchase_rate');
  assert.equal(r.status, 'UNAVAILABLE');
  assert.equal(r.reasonCode, 'MULTIPLE_FUNNEL_SOURCES');
  // Non-overlapping periods from different sources are not stitched either.
  assert.equal(aggregateStorefrontFunnelObservations([a, obs({ ...FEB, source: 'store-b', sessions: 1 })]).reasonCode, 'MULTIPLE_FUNNEL_SOURCES');
});

test('one source with differing measurement definitions is incompatible, not merged', () => {
  const agg = aggregateStorefrontFunnelObservations([
    obs({ sessions: 100, measurementDefinition: 'sessions-v1' }),
    obs({ ...FEB, sessions: 100, measurementDefinition: 'sessions-v2' }),
  ]);
  assert.equal(agg.reasonCode, 'INCOMPATIBLE_SOURCE_SEMANTICS');
});

test('overlapping periods within one series are not double-counted', () => {
  const agg = aggregateStorefrontFunnelObservations([obs({ sessions: 100 }), obs({ periodStart: '2026-01-15', periodEnd: '2026-02-15', sessions: 100 })]);
  assert.equal(agg.reasonCode, 'OVERLAPPING_PERIODS');
});

test('observations for several products are not aggregated together', () => {
  assert.equal(aggregateStorefrontFunnelObservations([obs({ sessions: 1 }), obs({ ...FEB, canonicalProductId: 'listing-2', sessions: 1 })]).reasonCode, 'MULTIPLE_PRODUCTS');
  assert.equal(aggregateStorefrontFunnelObservations([]).reasonCode, 'NO_FUNNEL_EVIDENCE');
});

test('no impression-based ratio, no generic conversion_rate, engagement score, or preference lift', () => {
  assert.deepEqual(Object.keys(FUNNEL_RATIOS), ['view_to_cart_rate', 'cart_to_checkout_rate', 'checkout_to_purchase_rate', 'session_to_purchase_rate']);
  for (const { numerator, denominator } of Object.values(FUNNEL_RATIOS)) {
    assert.ok(![numerator, denominator].includes('impressions'));
  }
  for (const key of ['conversion_rate', 'impression_to_view_rate', 'engagement_score', 'engagement', 'preference_lift', 'unique_customers', 'unique_visitors', 'purchase_revenue']) {
    assert.equal(getMetricDefinition(key), null, `${key} is not a metric`);
    assert.ok(!STOREFRONT_FUNNEL_METRIC_KEYS.includes(key));
  }
});

// ------------------------------------------------------------ metric derivation

test('every derived key is registered with explicit semantics; counts carry no business judgment', () => {
  assert.equal(STOREFRONT_FUNNEL_METRIC_KEYS.length, 10);
  for (const key of STOREFRONT_FUNNEL_METRIC_KEYS) {
    const def = getMetricDefinition(key);
    assert.ok(def, key);
    assert.equal(def.scope, 'PRODUCT');
    assert.equal(def.temporalSemantics, 'DELTA');
    assert.ok(def.description.length > 0);
    if (def.valueType === 'COUNT') assert.equal(def.directionality, 'NEUTRAL', `${key} count is not "better" by default`);
    else assert.equal(def.valueType, 'RATIO');
  }
  assert.match(getMetricDefinition('storefront_sessions').description, /not unique people/);
  assert.match(getMetricDefinition('purchase_count').description, /Not unique customers; not revenue/);
  assert.match(getMetricDefinition('session_to_purchase_rate').description, /not attribution/);
});

test('derive: complete single-source history yields counts and ratio-of-sums rates', () => {
  const rows = [
    row({ canonicalProductId: 'listing-1', source: 'store-a', ...JAN, sessions: 100, productViews: 80, addToCart: 20, checkoutStarts: 12, purchases: 10 }),
    row({ canonicalProductId: 'listing-1', source: 'store-a', ...FEB, sessions: 200, productViews: 160, addToCart: 40, checkoutStarts: 45, purchases: 40 }),
  ];
  const metrics = deriveStorefrontFunnelMetrics(rows);
  assert.deepEqual(metrics.map((m) => m.key), [...STOREFRONT_FUNNEL_METRIC_KEYS]);
  const ids = rows.map((r) => r.id);
  for (const m of metrics) assert.deepEqual(m.evidenceIds, ids, `${m.key} cites all funnel evidence`);

  assert.equal(metric(metrics, 'storefront_sessions').value.count, 300);
  assert.equal(metric(metrics, 'purchase_count').value.count, 50);
  assert.equal(metric(metrics, 'storefront_impressions').state, 'UNAVAILABLE');
  assert.match(metric(metrics, 'storefront_impressions').reason, /^NOT_OBSERVED/);
  assert.equal(metric(metrics, 'session_to_purchase_rate').value.rate, 50 / 300);
  assert.equal(metric(metrics, 'view_to_cart_rate').value.rate, 60 / 240);
  assert.equal(metric(metrics, 'cart_to_checkout_rate').value.rate, 57 / 60);
  assert.equal(metric(metrics, 'checkout_to_purchase_rate').value.rate, 50 / 57);
  assert.match(metric(metrics, 'session_to_purchase_rate').method, /ratio of sums/);
});

test('derive: zero vs missing denominators surface as coded UNAVAILABLE reasons', () => {
  const metrics = deriveStorefrontFunnelMetrics([row({ canonicalProductId: 'listing-1', source: 'store-a', ...JAN, sessions: 0, purchases: 0, addToCart: 3 })]);
  assert.match(metric(metrics, 'session_to_purchase_rate').reason, /^ZERO_DENOMINATOR/);
  assert.equal(metric(metrics, 'session_to_purchase_rate').value, null);
  assert.match(metric(metrics, 'view_to_cart_rate').reason, /^MISSING_DENOMINATOR/);
  assert.match(metric(metrics, 'cart_to_checkout_rate').reason, /^MISSING_NUMERATOR/);
  assert.deepEqual(metric(metrics, 'purchase_count').value.count, 0, 'observed zero purchases is a known count');
});

test('derive: two sources -> every funnel metric UNAVAILABLE, nothing summed', () => {
  const metrics = deriveStorefrontFunnelMetrics([
    row({ canonicalProductId: 'listing-1', source: 'store-a', ...JAN, sessions: 100, purchases: 10 }),
    row({ canonicalProductId: 'listing-1', source: 'store-b', ...JAN, sessions: 100, purchases: 20 }),
  ]);
  for (const m of metrics) {
    assert.equal(m.state, 'UNAVAILABLE', m.key);
    assert.match(m.reason, /^MULTIPLE_FUNNEL_SOURCES/);
  }
});

test('derive: no rows, invalid rows, and other evidence types', () => {
  const none = deriveStorefrontFunnelMetrics([{ id: 'op1', evidence_type: 'operational_sales', normalized_value: '{}' }]);
  for (const m of none) {
    assert.match(m.reason, /^NO_FUNNEL_EVIDENCE/);
    assert.deepEqual(m.evidenceIds, []);
  }
  const bad = deriveStorefrontFunnelMetrics([row({ canonicalProductId: 'listing-1', source: 'store-a', ...JAN, sessions: -1 })]);
  for (const m of bad) assert.match(m.reason, /^INVALID_FUNNEL_EVIDENCE/);
  const garbled = deriveStorefrontFunnelMetrics([{ id: 'x', evidence_type: 'storefront_funnel', normalized_value: '{not json' }]);
  for (const m of garbled) assert.match(m.reason, /^INVALID_FUNNEL_EVIDENCE/);
});

test('derive is deterministic for the same evidence', () => {
  const rows = [row({ canonicalProductId: 'listing-1', source: 'store-a', ...JAN, sessions: 10, purchases: 1 })];
  const strip = (ms) => ms.map(({ computedAt, ...rest }) => rest);
  assert.deepEqual(strip(deriveStorefrontFunnelMetrics(rows)), strip(deriveStorefrontFunnelMetrics(rows)));
});
