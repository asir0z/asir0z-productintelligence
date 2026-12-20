import { test } from 'node:test';
import assert from 'node:assert/strict';

import { detectMetricAnomalies, METRIC_ANOMALIES_ID, THRESHOLDS } from '../src/analysis/metric-anomalies.js';

// Fixtures: one analysis per observation. `day` is the source observation
// day (source_freshness.observedAt); `at` (optional) overrides when the
// analysis itself ran, so cache reuse and out-of-order runs can be modelled.

let seq = 0;
const DAY0 = Date.UTC(2026, 8, 1);
const iso = (day) => new Date(DAY0 + day * 24 * 60 * 60 * 1000).toISOString();

function freshness(observedAt) {
  return observedAt === undefined
    ? { key: 'source_freshness', state: 'UNAVAILABLE', value: null }
    : { key: 'source_freshness', state: 'AVAILABLE', value: { ageHours: 1, tier: 'fresh', observedAt } };
}
const price = (amount, currency = 'USD') => ({ key: 'price_observation', label: 'Price', state: 'AVAILABLE', value: { amount, currency } });
const rating = (value) => ({ key: 'rating_quality', label: 'Rating', state: 'AVAILABLE', value: { rating: value } });
const reviews = (count) => ({ key: 'review_volume', label: 'Reviews', state: 'AVAILABLE', value: { count } });
const bsr = (rank, category = 'Kitchen') => ({
  key: 'category_rank',
  label: 'Best Sellers Rank',
  state: 'AVAILABLE',
  value: { category, rank, ranks: [{ category, rank }] },
  unit: category,
});
const unavailable = (key) => ({ key, state: 'UNAVAILABLE', value: null, reason: 'not captured' });

function analysis({ day, at, observedAt, metrics }) {
  const generated = at ?? day;
  return {
    analysisId: `a${++seq}`,
    generatedAt: iso(generated),
    metrics: [freshness(observedAt === undefined ? iso(day) : observedAt), ...metrics],
  };
}

function series(metricFn, values) {
  return values.map((v, day) => analysis({ day, metrics: v === null ? [] : [metricFn(v)] }));
}

function check(result, type) {
  return result.checks.find((c) => c.type === type);
}
function ofType(result, type) {
  return result.anomalies.filter((a) => a.type === type);
}

// --- contract -----------------------------------------------------------

test('id, null for no history, throws without an array', () => {
  assert.equal(METRIC_ANOMALIES_ID, 'metric-anomalies-v1');
  assert.throws(() => detectMetricAnomalies({}), /analyses array/);
  assert.equal(detectMetricAnomalies({ analyses: [] }), null);
  assert.equal(detectMetricAnomalies({ analyses: series(price, [10]) }), null);
});

test('every check is reported, with status and observation counts, even when nothing fires', () => {
  const result = detectMetricAnomalies({ analyses: series(price, [10, 10.1]) });
  assert.equal(result.anomaliesId, METRIC_ANOMALIES_ID);
  assert.deepEqual(
    result.checks.map((c) => c.type),
    ['price_all_time_low', 'price_sudden_change', 'rating_drop', 'review_count_jump', 'review_count_decrease', 'bsr_shift']
  );
  assert.equal(check(result, 'price_sudden_change').status, 'evaluated');
  assert.equal(check(result, 'price_all_time_low').status, 'insufficient_data');
  assert.equal(check(result, 'price_all_time_low').requiredObservations, 3);
  assert.equal(check(result, 'rating_drop').status, 'unavailable');
  assert.equal(result.anomalyCount, 0);
  assert.equal(result.status, 'evaluated');
  assert.match(result.method, /source observation/);
  assert.ok(Object.isFrozen(THRESHOLDS) && Object.isFrozen(THRESHOLDS.bsr_shift));
});

test('pure: same input gives the same output and the input is not mutated', () => {
  const input = series(price, [20, 20, 15]);
  const snapshot = JSON.stringify(input);
  assert.deepEqual(detectMetricAnomalies({ analyses: input }), detectMetricAnomalies({ analyses: input }));
  assert.equal(JSON.stringify(input), snapshot);
});

test('accepts persisted rows ({ id, generated_at, metrics_json })', () => {
  const rows = series(price, [20, 16]).map((a) => ({ id: a.analysisId, generated_at: a.generatedAt, metrics_json: JSON.stringify(a.metrics) }));
  const result = detectMetricAnomalies({ analyses: rows });
  assert.equal(ofType(result, 'price_sudden_change').length, 1);
});

// --- price ---------------------------------------------------------------

test('price_all_time_low: latest below the prior minimum by >= 2% fires; needs >= 2 prior observations', () => {
  const result = detectMetricAnomalies({ analyses: series(price, [30, 28, 29, 27]) });
  const [low] = ofType(result, 'price_all_time_low');
  assert.equal(low.current.value, 27);
  assert.equal(low.previous.value, 28);
  assert.equal(low.previous.observedAt, iso(1));
  assert.equal(low.change.pct, -3.57);
  assert.equal(low.favorable, true);
  assert.equal(low.latest, true);
  assert.equal(low.unit, 'USD');

  assert.equal(ofType(detectMetricAnomalies({ analyses: series(price, [30, 25]) }), 'price_all_time_low').length, 0);
});

test('price_all_time_low: a new low under 2% below, or equal to, the prior minimum does not fire', () => {
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(price, [30, 28, 29, 27.5]) }), 'price_all_time_low').length, 0);
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(price, [30, 28, 29, 28]) }), 'price_all_time_low').length, 0);
  // Exactly 2% below fires (the threshold is inclusive).
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(price, [50, 52, 49]) }), 'price_all_time_low').length, 1);
});

test('price_sudden_change: >= 15% either way, every step reported, only the last marked latest', () => {
  const result = detectMetricAnomalies({ analyses: series(price, [20, 16, 16.5, 20]) });
  const steps = ofType(result, 'price_sudden_change');
  assert.deepEqual(steps.map((s) => [s.direction, s.change.pct, s.latest, s.favorable]), [
    ['down', -20, false, true],
    ['up', 21.21, true, false],
  ]);
  assert.equal(result.latestAnomalyCount, 1);
});

test('price_sudden_change: 14.99% does not fire, exactly 15% does', () => {
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(price, [100, 85.01]) }), 'price_sudden_change').length, 0);
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(price, [100, 85]) }), 'price_sudden_change').length, 1);
});

test('price: a currency change is not a price move (metric-history comparability)', () => {
  const analyses = [
    analysis({ day: 0, metrics: [price(100, 'USD')] }),
    analysis({ day: 1, metrics: [price(10, 'EUR')] }),
    analysis({ day: 2, metrics: [price(100, 'USD')] }),
  ];
  const result = detectMetricAnomalies({ analyses });
  assert.equal(ofType(result, 'price_sudden_change').length, 0);
  assert.equal(check(result, 'price_sudden_change').observations, 2);
});

// --- rating --------------------------------------------------------------

test('rating_drop: >= 0.3 stars between observations fires; 0.2 does not; a rise never does', () => {
  const result = detectMetricAnomalies({ analyses: series(rating, [4.6, 4.3, 4.1, 4.8]) });
  const drops = ofType(result, 'rating_drop');
  assert.equal(drops.length, 1);
  assert.equal(drops[0].previous.value, 4.6);
  assert.equal(drops[0].change.abs, -0.3);
  assert.equal(drops[0].favorable, false);
  assert.equal(drops[0].latest, false);
});

test('rating_drop: floating-point noise around the threshold is rounded, not lost', () => {
  // 4.4 - 4.1 === 0.30000000000000027 in IEEE 754
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(rating, [4.4, 4.1]) }), 'rating_drop').length, 1);
});

// --- reviews -------------------------------------------------------------

test('review_count_jump: >= 25 and >= 20% fires without a baseline (only one prior step)', () => {
  const [jump] = ofType(detectMetricAnomalies({ analyses: series(reviews, [100, 130]) }), 'review_count_jump');
  assert.equal(jump.change.abs, 30);
  assert.equal(jump.change.pct, 30);
  assert.equal(jump.change.baselinePerDay, null);
  assert.equal(jump.favorable, null);
});

test('review_count_jump: big % but < 25 reviews, or big count but < 20%, does not fire', () => {
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(reviews, [10, 30]) }), 'review_count_jump').length, 0);
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(reviews, [1000, 1100]) }), 'review_count_jump').length, 0);
});

test('review_count_jump: a steadily fast-growing listing is not flagged; a burst over its baseline is', () => {
  // +30/day every day: each step passes the absolute gates but not 3x baseline.
  const steady = detectMetricAnomalies({ analyses: series(reviews, [100, 130, 160, 190, 220]) });
  assert.deepEqual(ofType(steady, 'review_count_jump').map((j) => j.current.value), [130, 160]);
  // ^ the first two steps have < 2 earlier steps, so no baseline yet.

  const burst = detectMetricAnomalies({ analyses: series(reviews, [100, 105, 110, 115, 160]) });
  const jumps = ofType(burst, 'review_count_jump');
  assert.equal(jumps.length, 1);
  assert.equal(jumps[0].current.value, 160);
  assert.equal(jumps[0].change.baselinePerDay, 5);
  assert.equal(jumps[0].change.perDay, 45);
});

test('review_count_jump: growth is normalized per day, so a long gap is not a burst', () => {
  const analyses = [
    analysis({ day: 0, metrics: [reviews(100)] }),
    analysis({ day: 1, metrics: [reviews(110)] }),
    analysis({ day: 2, metrics: [reviews(120)] }),
    analysis({ day: 12, metrics: [reviews(220)] }), // +100 over 10 days = 10/day, same pace
  ];
  assert.equal(ofType(detectMetricAnomalies({ analyses }), 'review_count_jump').length, 0);
});

test('review_count_jump: from zero reviews is not judged as a percentage jump', () => {
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(reviews, [0, 500]) }), 'review_count_jump').length, 0);
});

test('review_count_decrease: >= 10 and >= 5% fires with no buyer verdict; small dips do not', () => {
  const [dec] = ofType(detectMetricAnomalies({ analyses: series(reviews, [200, 180]) }), 'review_count_decrease');
  assert.equal(dec.change.abs, -20);
  assert.equal(dec.change.pct, -10);
  assert.equal(dec.favorable, null);
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(reviews, [200, 192]) }), 'review_count_decrease').length, 0);
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(reviews, [5000, 4800]) }), 'review_count_decrease').length, 0);
});

// --- BSR -----------------------------------------------------------------

test('bsr_shift: rank doubling is a worsening, halving an improvement; both need >= 10 positions', () => {
  const result = detectMetricAnomalies({ analyses: series(bsr, [100, 250, 240, 90]) });
  assert.deepEqual(ofType(result, 'bsr_shift').map((s) => [s.direction, s.favorable, s.change.ratio, s.unit]), [
    ['up', false, 2.5, 'Kitchen'],
    ['down', true, 0.38, 'Kitchen'],
  ]);
});

test('bsr_shift: #1 -> #2 doubles but moves one position, so it does not fire; 1.9x does not fire', () => {
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(bsr, [1, 2]) }), 'bsr_shift').length, 0);
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(bsr, [100, 190]) }), 'bsr_shift').length, 0);
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(bsr, [5, 15]) }), 'bsr_shift').length, 1);
});

test('bsr_shift: never compares ranks across a category change; only the current segment is judged', () => {
  const analyses = [
    analysis({ day: 0, metrics: [bsr(10, 'Mugs')] }),
    analysis({ day: 1, metrics: [bsr(5000, 'Kitchen')] }),
    analysis({ day: 2, metrics: [bsr(4800, 'Kitchen')] }),
  ];
  const result = detectMetricAnomalies({ analyses });
  assert.equal(ofType(result, 'bsr_shift').length, 0);
  assert.equal(check(result, 'bsr_shift').observations, 2);
});

// --- source observations -------------------------------------------------

test('repeated capture: analyses reusing one observation collapse; no invented step', () => {
  const t1 = iso(0);
  const t2 = iso(1);
  const analyses = [
    analysis({ day: 0, observedAt: t1, metrics: [price(20)] }),
    analysis({ day: 0.5, observedAt: t1, metrics: [price(20)] }), // cache reuse
    analysis({ day: 1, observedAt: t2, metrics: [price(16)] }),
    analysis({ day: 1.5, observedAt: t2, metrics: [price(16)] }), // cache reuse
  ];
  const result = detectMetricAnomalies({ analyses });
  assert.equal(check(result, 'price_sudden_change').observations, 2);
  const steps = ofType(result, 'price_sudden_change');
  assert.equal(steps.length, 1);
  // the newest analysis of that observation is the one referenced
  assert.equal(steps[0].analysisId, analyses[3].analysisId);
  // 2 observations is not "historical" yet, even with 4 analyses
  assert.equal(check(result, 'price_all_time_low').status, 'insufficient_data');
});

test('conflicting repeat: one observedAt with two different values is not judged at all', () => {
  const t1 = iso(0);
  const analyses = [
    analysis({ day: 0, observedAt: t1, metrics: [price(20)] }),
    analysis({ day: 1, observedAt: t1, metrics: [price(10)] }),
    analysis({ day: 2, metrics: [price(30)] }),
  ];
  const result = detectMetricAnomalies({ analyses });
  assert.equal(check(result, 'price_sudden_change').status, 'conflicting_observations');
  assert.equal(ofType(result, 'price_sudden_change').length, 0);
});

test('unknown source time: a metric with any point lacking observedAt is not judged', () => {
  const analyses = [
    analysis({ day: 0, metrics: [rating(4.8)] }),
    analysis({ day: 1, observedAt: null, metrics: [rating(3.9)] }),
    analysis({ day: 2, metrics: [rating(3.8)] }),
  ];
  analyses[1].metrics[0] = freshness(undefined);
  const result = detectMetricAnomalies({ analyses });
  assert.equal(check(result, 'rating_drop').status, 'unknown_source_time');
  assert.equal(result.anomalyCount, 0);
  assert.equal(result.status, 'insufficient_data');
});

test('unparseable observedAt counts as unknown, never as a time', () => {
  const analyses = series(rating, [4.8, 4.0]);
  analyses[1].metrics[0] = freshness('not-a-date');
  assert.equal(check(detectMetricAnomalies({ analyses }), 'rating_drop').status, 'unknown_source_time');
});

test('out-of-order: analyses run later on an OLDER capture are ordered by observation time', () => {
  // Runs: day 0 (obs day 0, $20), day 1 (obs day 2, $16), day 3 (obs day 1, $20 re-read late).
  const analyses = [
    analysis({ day: 0, metrics: [price(20)] }),
    analysis({ day: 1, observedAt: iso(2), metrics: [price(16)] }),
    analysis({ day: 3, observedAt: iso(1), metrics: [price(20)] }),
  ];
  const steps = ofType(detectMetricAnomalies({ analyses }), 'price_sudden_change');
  // Observation order: 20 (d0) -> 20 (d1) -> 16 (d2): one -20% step, and it is the latest.
  assert.equal(steps.length, 1);
  assert.equal(steps[0].current.observedAt, iso(2));
  assert.equal(steps[0].latest, true);
});

test('shuffled input order gives the same result as chronological input', () => {
  const ordered = series(price, [30, 28, 29, 20]);
  const shuffled = [ordered[2], ordered[0], ordered[3], ordered[1]];
  assert.deepEqual(detectMetricAnomalies({ analyses: shuffled }), detectMetricAnomalies({ analyses: ordered }));
});

test('missing values: UNAVAILABLE points and absent metrics are skipped, never treated as 0', () => {
  const analyses = [
    analysis({ day: 0, metrics: [price(20)] }),
    analysis({ day: 1, metrics: [unavailable('price_observation')] }),
    analysis({ day: 2, metrics: [] }),
    analysis({ day: 3, metrics: [price(19.5)] }),
  ];
  const result = detectMetricAnomalies({ analyses });
  assert.equal(check(result, 'price_sudden_change').observations, 2);
  assert.equal(result.anomalyCount, 0);
});

test('invalid BSR rank (0, fraction) is not an observation', () => {
  const result = detectMetricAnomalies({ analyses: series(bsr, [100, 0, 1.5, 300]) });
  assert.equal(check(result, 'bsr_shift').observations, 2);
  assert.equal(ofType(result, 'bsr_shift').length, 1);
});

test('duplicate or missing analysis ids cannot be mapped to a source time and are not judged', () => {
  const analyses = series(price, [20, 10]);
  analyses[1].analysisId = analyses[0].analysisId;
  assert.equal(check(detectMetricAnomalies({ analyses }), 'price_sudden_change').status, 'unknown_source_time');
});

test('anomalies are ordered by observation time, then by check order', () => {
  const analyses = [
    analysis({ day: 0, metrics: [price(20), rating(4.7), reviews(100), bsr(50)] }),
    analysis({ day: 1, metrics: [price(30), rating(4.3), reviews(160), bsr(200)] }),
  ];
  const result = detectMetricAnomalies({ analyses });
  assert.deepEqual(result.anomalies.map((a) => a.type), ['price_sudden_change', 'rating_drop', 'review_count_jump', 'bsr_shift']);
  assert.ok(result.anomalies.every((a) => typeof a.summary === 'string' && a.summary.length > 0 && a.rule));
});

// --- review regressions (PR #24) ----------------------------------------

test('bsr_shift: a category observation BETWEEN two same-category ones (in source time) separates them, whatever the analysis order', () => {
  // The Mugs analysis ran first but observed day 1, between the two Kitchen observations.
  const analyses = [
    analysis({ day: 0, observedAt: iso(1), metrics: [bsr(10, 'Mugs')] }),
    analysis({ day: 1, observedAt: iso(0), metrics: [bsr(100, 'Kitchen')] }),
    analysis({ day: 2, observedAt: iso(2), metrics: [bsr(400, 'Kitchen')] }),
  ];
  const result = detectMetricAnomalies({ analyses });
  assert.equal(ofType(result, 'bsr_shift').length, 0);
  assert.equal(check(result, 'bsr_shift').status, 'insufficient_data');
  assert.equal(check(result, 'bsr_shift').observations, 1);
});

test('bsr_shift: when the newest source observation is from an older category, nothing is judged', () => {
  const analyses = [
    analysis({ day: 0, observedAt: iso(0), metrics: [bsr(100, 'Kitchen')] }),
    analysis({ day: 1, observedAt: iso(3), metrics: [bsr(10, 'Mugs')] }),
    analysis({ day: 2, observedAt: iso(1), metrics: [bsr(400, 'Kitchen')] }),
  ];
  const result = detectMetricAnomalies({ analyses });
  assert.equal(ofType(result, 'bsr_shift').length, 0);
  assert.equal(check(result, 'bsr_shift').observations, 0);
});

test('bsr_shift: one capture reported under two categories is a conflict, not two observations', () => {
  const analyses = [
    analysis({ day: 0, metrics: [bsr(50, 'Kitchen')] }),
    analysis({ day: 1, observedAt: iso(1), metrics: [bsr(50, 'Kitchen')] }),
    analysis({ day: 2, observedAt: iso(1), metrics: [bsr(50, 'Mugs')] }),
  ];
  assert.equal(check(detectMetricAnomalies({ analyses }), 'bsr_shift').status, 'conflicting_observations');
});

test('thresholds compare unrounded values: -14.995% does not reach 15%, and 1.995% does not reach 2%', () => {
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(price, [100, 85.005]) }), 'price_sudden_change').length, 0);
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(price, [100, 102, 98.005]) }), 'price_all_time_low').length, 0);
  // ... while IEEE 754 noise exactly at a threshold still counts (4.6 - 4.3 === 0.2999999999999998).
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(rating, [4.6, 4.3]) }), 'rating_drop').length, 1);
  // review_count_jump/decrease gates are inclusive too.
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(reviews, [125, 150]) }), 'review_count_jump').length, 1);
  assert.equal(ofType(detectMetricAnomalies({ analyses: series(reviews, [200, 190]) }), 'review_count_decrease').length, 1);
});
