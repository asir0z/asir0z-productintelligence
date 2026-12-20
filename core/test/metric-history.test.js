import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildMetricHistory, METRIC_HISTORY_ID } from '../src/analysis/metric-history.js';
import { createMetric } from '../src/domain/metric.js';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { createAmazonConnector } from '../src/connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../src/connectors/amazon/fixture-source.js';
import { analyzeAmazonProduct } from '../src/application/analyze-product.js';

// --- builders (same shapes the deterministic analyzer emits) -------------

const available = (key, value, extra = {}) =>
  createMetric({ key, label: extra.label ?? key, state: 'AVAILABLE', value, ...extra });
const unavailable = (key, reason) => createMetric({ key, label: key, state: 'UNAVAILABLE', reason });

const price = (amount, currency = 'USD') =>
  available('price_observation', { amount, currency }, { label: 'Price observation', unit: currency });
const rating = (r, tier = 'good') => available('rating_quality', { rating: r, tier }, { label: 'Rating quality' });
const volume = (count, tier = 'high') =>
  available('review_volume', { count, tier }, { label: 'Review volume', unit: 'reviews' });
const completeness = (ratio) => available('data_completeness', { ratio, present: [], missing: [] });
const seller = (sellerName) => available('seller_availability', { sellerName }, { label: 'Seller availability' });
const consistency = (consistent, reason) =>
  available(
    'rating_review_consistency',
    consistent ? { consistent } : { consistent, reason },
    { label: 'Rating / review-count consistency' }
  );
const polarization = (score, shape) =>
  available('rating_polarization', { score, shape }, { label: 'Rating polarization', unit: 'ratio' });
const answeredQuestions = (count) =>
  available('answered_question_count', { count }, { label: 'Answered question count', unit: 'questions' });
const coverage = (difference, classification, reviewCount = 100) =>
  available(
    'distribution_count_coverage',
    { reviewCount, bucketTotal: reviewCount - difference, difference, classification },
    { label: 'Star-distribution review coverage', unit: 'reviews' }
  );
const distributionConsistency = (minimumDeviation, classification) =>
  available(
    'rating_distribution_consistency',
    { minimumDeviation, classification },
    { label: 'Aggregate rating / distribution consistency', unit: 'rating_points' }
  );
const priceCoherence = (difference, classification, currency = 'USD') =>
  available(
    'price_list_price_coherence',
    { priceAmount: 40 - difference, listPriceAmount: 40, difference, currency, classification },
    { label: 'Price vs list-price coherence', unit: currency }
  );
const freshness = (observedAt) =>
  available('source_freshness', { ageHours: 1, tier: 'fresh', observedAt }, { label: 'Source freshness' });

// analysis entry at hour `h` after an arbitrary epoch
const EPOCH = Date.parse('2026-08-01T00:00:00.000Z');
const at = (h, metrics) => ({
  analysisId: `a${h}`,
  generatedAt: new Date(EPOCH + h * 3600_000).toISOString(),
  metrics,
});

// --- identity / guards --------------------------------------------------

test('METRIC_HISTORY_ID is a stable, versioned identifier', () => {
  assert.equal(METRIC_HISTORY_ID, 'metric-history-v1');
});

test('throws when analyses is not an array', () => {
  assert.throws(() => buildMetricHistory({}), /requires an analyses array/);
  assert.throws(() => buildMetricHistory({ analyses: 'nope' }), /requires an analyses array/);
});

test('fewer than two analyses is not a history — returns null', () => {
  assert.equal(buildMetricHistory({ analyses: [] }), null);
  assert.equal(buildMetricHistory({ analyses: [at(0, [price(30)])] }), null);
});

// --- numeric series ----------------------------------------------------

test('a price series reports ordered points, first/last/min/max, net change with percent, and direction', () => {
  const history = buildMetricHistory({
    analyses: [at(0, [price(34.9)]), at(24, [price(31.9)]), at(48, [price(33.0)])],
  });
  assert.equal(history.historyId, 'metric-history-v1');
  assert.equal(history.analysisCount, 3);
  assert.equal(history.spanHours, 48);
  assert.deepEqual(history.trackedMetricKeys, ['price_observation']);

  const p = history.metrics.find((m) => m.key === 'price_observation');
  assert.equal(p.label, 'Price observation');
  assert.equal(p.unit, 'USD');
  assert.equal(p.observations, 3);
  assert.deepEqual(
    p.points.map((x) => x.value),
    [34.9, 31.9, 33.0]
  );
  assert.equal(p.first, 34.9);
  assert.equal(p.last, 33.0);
  assert.equal(p.min, 31.9);
  assert.equal(p.max, 34.9);
  assert.equal(p.netChange.abs, -1.9);
  assert.equal(p.netChange.pct, -5.44);
  assert.equal(p.netChange.direction, 'down');
  assert.equal(p.trend, 'fluctuating'); // down then up
});

test('distinguishes analysis runs from distinct source observations without inventing unknown timestamps', () => {
  const firstCapture = '2026-07-31T23:00:00.000Z';
  const secondCapture = '2026-08-01T01:00:00.000Z';
  const history = buildMetricHistory({
    analyses: [
      at(0, [price(34.9), freshness(firstCapture)]),
      at(1, [price(34.9), freshness(firstCapture)]),
      at(2, [price(33), freshness(secondCapture)]),
      at(3, [price(33)]),
    ],
  });

  assert.deepEqual(history.sourceObservations, {
    knownAnalysisCount: 3,
    distinctSourceObservationCount: 2,
    unknownAnalysisCount: 1,
    sharedSourceObservationTime: true,
    chronologicallyIncreasing: false,
    trendEligible: false,
    trendIneligibilityReason: 'unknown_source_time',
  });
  assert.deepEqual(history.trackedMetricKeys, ['price_observation']);
});

test('temporal eligibility requires strictly increasing verified source observations', () => {
  const sourceSummary = (times) =>
    buildMetricHistory({
      analyses: times.map((time, index) => at(index, [rating(4 + index / 10), ...(time === null ? [] : [freshness(time)])])),
    }).sourceObservations;

  const increasing = sourceSummary(['2026-08-01T00:00:00Z', '2026-08-01T01:00:00Z']);
  assert.equal(increasing.chronologicallyIncreasing, true);
  assert.equal(increasing.trendEligible, true);

  const equal = sourceSummary(['2026-08-01T00:00:00Z', '2026-08-01T00:00:00Z']);
  assert.equal(equal.chronologicallyIncreasing, false);
  assert.equal(equal.trendEligible, false);
  assert.equal(equal.trendIneligibilityReason, 'shared_source_time');

  const reversed = sourceSummary(['2026-08-01T01:00:00Z', '2026-08-01T00:00:00Z']);
  assert.equal(reversed.chronologicallyIncreasing, false);
  assert.equal(reversed.trendEligible, false);
  assert.equal(reversed.trendIneligibilityReason, 'non_increasing_source_time');

  const missing = sourceSummary(['2026-08-01T00:00:00Z', null]);
  assert.equal(missing.chronologicallyIncreasing, false);
  assert.equal(missing.trendEligible, false);
  assert.equal(missing.trendIneligibilityReason, 'unknown_source_time');
});

test('source-observation times are deduplicated by instant, not ISO spelling', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [price(34.9), freshness('2026-08-01T00:00:00.000Z')]),
      at(1, [price(34.9), freshness('2026-08-01T03:00:00.000+03:00')]),
    ],
  });

  assert.equal(history.sourceObservations.distinctSourceObservationCount, 1);
  assert.equal(history.sourceObservations.sharedSourceObservationTime, true);
});

test('trend: strictly rising is "increasing", strictly falling is "decreasing", all-equal is "flat"', () => {
  const rising = buildMetricHistory({ analyses: [at(0, [volume(10)]), at(1, [volume(20)]), at(2, [volume(40)])] });
  assert.equal(rising.metrics[0].trend, 'increasing');
  assert.equal(rising.metrics[0].netChange.direction, 'up');

  const falling = buildMetricHistory({ analyses: [at(0, [rating(4.8)]), at(1, [rating(4.5)]), at(2, [rating(4.1)])] });
  assert.equal(falling.metrics[0].trend, 'decreasing');
  assert.equal(falling.metrics[0].netChange.direction, 'down');

  const flat = buildMetricHistory({ analyses: [at(0, [price(30)]), at(1, [price(30)]), at(2, [price(30)])] });
  assert.equal(flat.metrics[0].trend, 'flat');
  assert.equal(flat.metrics[0].netChange.abs, 0);
  assert.equal(flat.metrics[0].netChange.direction, 'flat');
});

test('ratio-style metrics never report a percent net change', () => {
  const history = buildMetricHistory({
    analyses: [at(0, [completeness(0.5)]), at(1, [completeness(0.75)]), at(2, [completeness(1)])],
  });
  const c = history.metrics.find((m) => m.key === 'data_completeness');
  assert.equal(c.netChange.abs, 0.5);
  assert.equal(c.netChange.pct, null);
  assert.equal(c.trend, 'increasing');
});

test('a metric with fewer than two AVAILABLE points is "insufficient_data", not a guess', () => {
  const history = buildMetricHistory({
    analyses: [at(0, [price(30), rating(4.2)]), at(1, [price(31)]), at(2, [price(32)])],
  });
  const r = history.metrics.find((m) => m.key === 'rating_quality');
  assert.equal(r.observations, 1);
  assert.equal(r.trend, 'insufficient_data');
  assert.equal(r.netChange, null);
  assert.equal(r.first, 4.2);
  assert.equal(r.last, 4.2);
});

test('UNAVAILABLE analyses contribute a visible gap point and an availability transition, never a fabricated value', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [price(30)]),
      at(1, [unavailable('price_observation', 'no price evidence captured')]),
      at(2, [price(28)]),
    ],
  });
  const p = history.metrics.find((m) => m.key === 'price_observation');
  assert.equal(p.points.length, 3);
  assert.equal(p.points[1].state, 'UNAVAILABLE');
  assert.equal(p.points[1].value, null);
  assert.equal(p.observations, 2);
  assert.equal(p.first, 30);
  assert.equal(p.last, 28);
  assert.equal(p.min, 28);
  assert.equal(p.netChange.abs, -2);
  assert.equal(p.availabilityTransitions.length, 2); // AVAILABLE->UNAVAILABLE, UNAVAILABLE->AVAILABLE
  assert.equal(p.availabilityTransitions[0].from, 'AVAILABLE');
  assert.equal(p.availabilityTransitions[0].to, 'UNAVAILABLE');
});

test('a currency change mid-trajectory never produces a fabricated numeric price delta', () => {
  const history = buildMetricHistory({
    analyses: [at(0, [price(100, 'USD')]), at(1, [price(400, 'TRY')]), at(2, [price(110, 'USD')])],
  });
  const p = history.metrics.find((m) => m.key === 'price_observation');
  // The TRY capture is a real observation (kept, visible) but is not USD, so
  // it must never be blended into a USD trend/delta.
  assert.deepEqual(
    p.points.map((x) => ({ value: x.value, comparable: x.comparable })),
    [
      { value: 100, comparable: true },
      { value: 400, comparable: false },
      { value: 110, comparable: true },
    ]
  );
  assert.equal(p.unit, 'USD');
  assert.equal(p.observations, 2); // only the two USD points count
  assert.equal(p.first, 100);
  assert.equal(p.last, 110);
  assert.equal(p.min, 100);
  assert.equal(p.max, 110);
  assert.equal(p.netChange.abs, 10); // 110 - 100, never 400 - 100 or 110 - 400
  assert.equal(p.netChange.direction, 'up');
  assert.equal(p.trend, 'increasing');
});

test('a price series where currency is missing on some observations excludes them from the numeric trend', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [price(50, 'USD')]),
      at(1, [available('price_observation', { amount: 999 }, { label: 'Price observation' })]), // no currency
      at(2, [price(45, 'USD')]),
    ],
  });
  const p = history.metrics.find((m) => m.key === 'price_observation');
  assert.deepEqual(p.points.map((x) => x.comparable), [true, false, true]);
  assert.equal(p.observations, 2);
  assert.equal(p.first, 50);
  assert.equal(p.last, 45);
  assert.equal(p.netChange.abs, -5); // never computed against the currency-less 999
});

test('a price series entirely missing currency never yields a numeric trend at all', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [available('price_observation', { amount: 10 }, { label: 'Price observation' })]),
      at(1, [available('price_observation', { amount: 20 }, { label: 'Price observation' })]),
    ],
  });
  const p = history.metrics.find((m) => m.key === 'price_observation');
  assert.equal(p.unit, null);
  assert.equal(p.observations, 0);
  assert.equal(p.first, null);
  assert.equal(p.netChange, null);
  assert.equal(p.trend, 'insufficient_data');
});

test('price/list-price coherence: a currency change mid-trajectory excludes the mismatched point from the numeric gap trend', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [priceCoherence(5, 'price_below_list_price', 'USD')]),
      at(1, [priceCoherence(-40, 'price_exceeds_list_price', 'TRY')]),
      at(2, [priceCoherence(3, 'price_below_list_price', 'USD')]),
    ],
  });
  const p = history.metrics.find((m) => m.key === 'price_list_price_coherence');
  assert.deepEqual(p.points.map((x) => x.comparable), [true, false, true]);
  assert.equal(p.observations, 2);
  assert.equal(p.unit, 'USD');
  assert.equal(p.netChange.abs, -2); // 3 - 5, never involving the TRY point
});

test('polarization history keeps numeric gaps and a separate change-only shape timeline', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [polarization(0.2, 'broadly_positive')]),
      at(1, [unavailable('rating_polarization', 'distribution missing')]),
      at(2, [polarization(0.8, 'polarized')]),
    ],
  });
  const numeric = history.metrics.find((metric) => metric.key === 'rating_polarization');
  assert.deepEqual(numeric.points.map((point) => point.value), [0.2, null, 0.8]);
  assert.equal(numeric.trend, 'increasing');
  const shape = history.categorical.find((metric) => metric.key === 'rating_polarization');
  assert.deepEqual(shape.timeline.map((point) => point.value), ['broadly_positive', 'polarized']);
});

test('rating consistency history tracks guaranteed deviation, precision gaps, and status changes', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [distributionConsistency(0, 'consistent_with_rounding')]),
      at(1, [unavailable('rating_distribution_consistency', 'insufficient precision')]),
      at(2, [distributionConsistency(0.08, 'distribution_below_reported')]),
    ],
  });
  const numeric = history.metrics.find((metric) => metric.key === 'rating_distribution_consistency');
  assert.deepEqual(numeric.points.map((point) => point.value), [0, null, 0.08]);
  assert.equal(numeric.trend, 'increasing');
  const status = history.categorical.find((metric) => metric.key === 'rating_distribution_consistency');
  assert.deepEqual(status.timeline.map((point) => point.value), [
    'consistent_with_rounding', 'distribution_below_reported',
  ]);
});

test('answered-question count history preserves gaps and transitions across every source-contract state', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [unavailable('answered_question_count', 'no answered_questions evidence captured')]),
      at(1, [answeredQuestions(0)]),
      at(2, [answeredQuestions(0)]), // unchanged
      at(3, [answeredQuestions(4)]), // 0 -> positive
      at(4, [answeredQuestions(7)]), // positive -> positive
      at(5, [unavailable('answered_question_count', 'answered_questions evidence is present but not a non-negative integer')]),
    ],
  });
  const series = history.metrics.find((m) => m.key === 'answered_question_count');
  assert.equal(series.unit, 'questions');
  // an UNAVAILABLE analysis is a visible gap, never interpolated
  assert.deepEqual(series.points.map((p) => p.value), [null, 0, 0, 4, 7, null]);
  assert.equal(series.observations, 4);
  assert.equal(series.first, 0);
  assert.equal(series.last, 7);
  assert.equal(series.min, 0);
  assert.equal(series.max, 7);
  assert.equal(series.netChange.abs, 7);
  assert.equal(series.netChange.pct, null); // percent from a zero baseline is undefined, not 0
  assert.equal(series.netChange.direction, 'up');
  assert.equal(series.trend, 'increasing');
  assert.equal(series.availabilityTransitions.length, 2);
  assert.equal(series.availabilityTransitions[0].from, 'UNAVAILABLE');
  assert.equal(series.availabilityTransitions[0].to, 'AVAILABLE');
  assert.equal(series.availabilityTransitions[1].from, 'AVAILABLE');
  assert.equal(series.availabilityTransitions[1].to, 'UNAVAILABLE');
  assert.ok(history.trackedMetricKeys.includes('answered_question_count'));
  // observation-only: no categorical (shape/classification/flag) timeline
  assert.ok(!history.categorical.some((m) => m.key === 'answered_question_count'));
});

test('coverage history tracks the signed gap numerically and the classification as a change-only timeline', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [coverage(0, 'exact_match')]),
      at(1, [coverage(0, 'exact_match')]), // unchanged
      at(2, [unavailable('distribution_count_coverage', 'rating_distribution is a percentage source and carries no countable review total')]),
      at(3, [coverage(-8, 'buckets_exceed_review_count')]),
    ],
  });
  const numeric = history.metrics.find((m) => m.key === 'distribution_count_coverage');
  assert.deepEqual(numeric.points.map((p) => p.value), [0, 0, null, -8]);
  assert.equal(numeric.observations, 3);
  assert.equal(numeric.first, 0);
  assert.equal(numeric.last, -8);
  assert.equal(numeric.availabilityTransitions.length, 2); // AVAILABLE->UNAVAILABLE, UNAVAILABLE->AVAILABLE
  const timeline = history.categorical.find((m) => m.key === 'distribution_count_coverage');
  assert.deepEqual(timeline.timeline.map((p) => p.value), ['exact_match', 'buckets_exceed_review_count']);
  assert.equal(timeline.changeCount, 1);
});

test('price/list-price coherence history tracks the signed gap numerically and the classification as a change-only timeline, gaps never interpolated', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [priceCoherence(5, 'price_below_list_price')]),
      at(1, [priceCoherence(5, 'price_below_list_price')]), // unchanged
      at(2, [unavailable('price_list_price_coherence', 'price and/or list_price evidence is missing')]),
      at(3, [priceCoherence(-3, 'price_exceeds_list_price')]),
    ],
  });
  const numeric = history.metrics.find((m) => m.key === 'price_list_price_coherence');
  assert.deepEqual(numeric.points.map((p) => p.value), [5, 5, null, -3]);
  assert.equal(numeric.observations, 3);
  assert.equal(numeric.first, 5);
  assert.equal(numeric.last, -3);
  assert.equal(numeric.unit, 'USD');
  assert.equal(numeric.availabilityTransitions.length, 2);
  const timeline = history.categorical.find((m) => m.key === 'price_list_price_coherence');
  assert.deepEqual(timeline.timeline.map((p) => p.value), ['price_below_list_price', 'price_exceeds_list_price']);
  assert.equal(timeline.changeCount, 1);
});

test('source_freshness is never tracked (time-relative by construction)', () => {
  const fresh = (h) => available('source_freshness', { ageHours: h, tier: 'fresh' }, { unit: 'hours' });
  const history = buildMetricHistory({
    analyses: [at(0, [price(30), fresh(1)]), at(1, [price(30), fresh(25)]), at(2, [price(30), fresh(900)])],
  });
  assert.ok(!history.metrics.some((m) => m.key === 'source_freshness'));
  assert.ok(!history.trackedMetricKeys.includes('source_freshness'));
});

// --- ordering / input shapes -----------------------------------------

test('input order does not matter — entries are sorted chronologically, stably on ties', () => {
  const a = at(0, [price(10)]);
  const b = at(24, [price(20)]);
  const c = at(48, [price(30)]);
  const ordered = buildMetricHistory({ analyses: [a, b, c] });
  const shuffled = buildMetricHistory({ analyses: [c, a, b] });
  assert.deepEqual(shuffled, ordered);
  assert.deepEqual(
    shuffled.metrics[0].points.map((p) => p.value),
    [10, 20, 30]
  );
});

test('equal timestamps preserve the given input order (deterministic for a deterministic caller)', () => {
  const t = new Date(EPOCH).toISOString();
  const e1 = { analysisId: 'first', generatedAt: t, metrics: [price(10)] };
  const e2 = { analysisId: 'second', generatedAt: t, metrics: [price(20)] };
  const history = buildMetricHistory({ analyses: [e1, e2] });
  assert.deepEqual(
    history.metrics[0].points.map((p) => p.analysisId),
    ['first', 'second']
  );
});

test('accepts persisted analysis rows ({ id, generated_at, metrics_json })', () => {
  const row = (h, metrics) => ({
    id: `row${h}`,
    generated_at: new Date(EPOCH + h * 3600_000).toISOString(),
    metrics_json: JSON.stringify(metrics),
  });
  const history = buildMetricHistory({ analyses: [row(0, [price(40)]), row(1, [price(38)])] });
  assert.equal(history.analysisCount, 2);
  assert.equal(history.metrics[0].first, 40);
  assert.equal(history.metrics[0].last, 38);
  assert.equal(history.metrics[0].points[0].analysisId, 'row0');
});

// --- categorical series ---------------------------------------------

test('seller name history is a change-only timeline with a distinct-value count', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [seller('Acme Store')]),
      at(1, [seller('Acme Store')]),
      at(2, [seller('Hijacker LLC')]),
      at(3, [seller('Acme Store')]),
    ],
  });
  const s = history.categorical.find((c) => c.key === 'seller_availability');
  assert.equal(s.kind, 'string');
  assert.equal(s.distinctValues, 2);
  assert.equal(s.changeCount, 2);
  assert.equal(s.current, 'Acme Store');
  assert.deepEqual(
    s.timeline.map((t) => t.value),
    ['Acme Store', 'Hijacker LLC', 'Acme Store']
  );
});

test('a seller that never changes reports zero changes and stays out of the noisy timeline', () => {
  const history = buildMetricHistory({
    analyses: [at(0, [seller('Steady Co')]), at(1, [seller('Steady Co')]), at(2, [seller('Steady Co')])],
  });
  const s = history.categorical.find((c) => c.key === 'seller_availability');
  assert.equal(s.changeCount, 0);
  assert.equal(s.distinctValues, 1);
  assert.equal(s.timeline.length, 1);
  assert.equal(s.current, 'Steady Co');
});

test('the rating/review-count consistency flag is tracked as a flag timeline', () => {
  const history = buildMetricHistory({
    analyses: [
      at(0, [consistency(true)]),
      at(1, [consistency(false, 'non-zero rating with a zero review_count')]),
      at(2, [consistency(true)]),
    ],
  });
  const f = history.categorical.find((c) => c.key === 'rating_review_consistency');
  assert.equal(f.kind, 'flag');
  assert.deepEqual(
    f.timeline.map((t) => t.value),
    [true, false, true]
  );
  assert.equal(f.current, true);
  assert.equal(f.changeCount, 2);
});

// --- integration: the real offline pipeline ------------------------------

test('analyzeAmazonProduct exposes metricHistory once a listing has >= 2 analyses (offline, fixture-backed)', async () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const RAW = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
  const SECOND = join(HERE, 'fixtures', 'amazon', 'raw-product-second-capture.json');

  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });

  const analyze = (fixturePath) =>
    analyzeAmazonProduct({
      input: 'B0FIXTURE1',
      connector: createAmazonConnector({ source: createFixtureAmazonSource(fixturePath) }),
      repo,
      tenantId: tenant.id,
      channelAccountId: channelAccount.id,
    });

  const first = await analyze(RAW);
  assert.equal(first.metricHistory, null, 'a first analysis is not a history');

  const second = await analyze(SECOND);
  const h = second.metricHistory;
  assert.ok(h, 'the second analysis should expose a metricHistory');
  assert.equal(h.historyId, 'metric-history-v1');
  assert.equal(h.analysisCount, 2);

  const byKey = Object.fromEntries(h.metrics.map((m) => [m.key, m]));
  // fixtures: price 34.9 -> 31.9, reviews 246 -> 402, rating 4.4 -> 4.6
  assert.equal(byKey.price_observation.first, 34.9);
  assert.equal(byKey.price_observation.last, 31.9);
  assert.equal(byKey.price_observation.trend, 'decreasing');
  assert.equal(byKey.review_volume.trend, 'increasing');
  assert.equal(byKey.rating_quality.trend, 'increasing');

  // not persisted onto the ReportModel — history is recomputed on demand
  const persisted = JSON.parse(repo.getReport(second.report.id).report_json);
  assert.ok(!('metricHistory' in persisted));

  db.close();
});

test('a third analysis re-capturing the original values makes the price trend fluctuate', async () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const RAW = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
  const SECOND = join(HERE, 'fixtures', 'amazon', 'raw-product-second-capture.json');

  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'T' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'S' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const analyze = (fixturePath) =>
    analyzeAmazonProduct({
      input: 'B0FIXTURE1',
      connector: createAmazonConnector({ source: createFixtureAmazonSource(fixturePath) }),
      repo,
      tenantId: tenant.id,
      channelAccountId: channelAccount.id,
    });

  await analyze(RAW);
  await analyze(SECOND);
  const third = await analyze(RAW);

  const price = third.metricHistory.metrics.find((m) => m.key === 'price_observation');
  assert.deepEqual(
    price.points.map((p) => p.value),
    [34.9, 31.9, 34.9]
  );
  assert.equal(price.observations, 3);
  assert.equal(price.min, 31.9);
  assert.equal(price.max, 34.9);
  assert.equal(price.netChange.abs, 0);
  assert.equal(price.trend, 'fluctuating');

  db.close();
});
