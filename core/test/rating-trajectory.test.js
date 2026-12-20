import { test } from 'node:test';
import assert from 'node:assert/strict';

import { assessRatingTrajectory, RATING_TRAJECTORY_ID } from '../src/analysis/rating-trajectory.js';

function round2(n) {
  return Math.round(n * 100) / 100;
}

// A metric-history.js-shaped numeric series.
function series(key, { label = key, unit = null, first, last, trend = 'increasing', observations = 3 } = {}) {
  const hasTwo = observations >= 2 && typeof first === 'number' && typeof last === 'number';
  const abs = hasTwo ? round2(last - first) : 0;
  return {
    key,
    label,
    unit,
    points: [],
    observations,
    first: hasTwo ? first : null,
    last: hasTwo ? last : null,
    min: hasTwo ? Math.min(first, last) : null,
    max: hasTwo ? Math.max(first, last) : null,
    netChange: hasTwo ? { abs, pct: null, direction: abs > 0 ? 'up' : abs < 0 ? 'down' : 'flat' } : null,
    trend: hasTwo ? trend : 'insufficient_data',
    availabilityTransitions: [],
  };
}

function history(metrics, { analysisCount = 3, spanHours = 48 } = {}) {
  return {
    historyId: 'metric-history-v1',
    analysisCount,
    sourceObservations: {
      knownAnalysisCount: analysisCount,
      distinctSourceObservationCount: analysisCount,
      unknownAnalysisCount: 0,
      sharedSourceObservationTime: false,
      chronologicallyIncreasing: true,
      trendEligible: true,
      trendIneligibilityReason: null,
    },
    firstAnalysisAt: '2026-09-01T00:00:00.000Z',
    lastAnalysisAt: '2026-09-03T00:00:00.000Z',
    spanHours,
    trackedMetricKeys: metrics.map((m) => m.key),
    metrics,
    categorical: [],
  };
}

test('shared or unknown source times cannot produce a marketplace-trend verdict', () => {
  const metrics = [series('rating_quality', { unit: 'stars', first: 4.1, last: 4.6 })];
  for (const sourceObservations of [
    { trendEligible: false, trendIneligibilityReason: 'shared_source_time' },
    { trendEligible: false, trendIneligibilityReason: 'unknown_source_time' },
    { trendEligible: false, trendIneligibilityReason: 'non_increasing_source_time' },
    undefined,
  ]) {
    const h = history(metrics);
    h.sourceObservations = sourceObservations;
    const trajectory = assessRatingTrajectory({ metricHistory: h });
    assert.equal(trajectory.health, 'insufficient_data');
    assert.match(trajectory.rationale, /No marketplace-trend verdict/);
    assert.ok(trajectory.signals.every((signal) => signal.assessed === 'unavailable'));
  }
});

// --- guards -----------------------------------------------------------------

test('RATING_TRAJECTORY_ID is a stable, versioned identifier', () => {
  assert.equal(RATING_TRAJECTORY_ID, 'rating-trajectory-v1');
});

test('no history yet => null, not a guessed verdict', () => {
  assert.equal(assessRatingTrajectory({ metricHistory: null }), null);
  assert.equal(assessRatingTrajectory({}), null);
});

test('history exists but neither primary signal has two observations => insufficient_data', () => {
  const h = history([
    series('rating_quality', { first: 4.2, last: 4.2, observations: 1 }),
    series('review_volume', { unit: 'reviews', first: 10, last: 300, observations: 3 }),
  ]);
  const t = assessRatingTrajectory({ metricHistory: h });
  assert.equal(t.health, 'insufficient_data');
  assert.match(t.rationale, /two comparable analyses/);
  // review_volume is present but context-only — it must not rescue the verdict.
  assert.ok(t.signals.some((s) => s.key === 'review_volume' && s.weight === 'context'));
});

// --- the four healthy/unhealthy verdicts -----------------------------------

test('both primaries up beyond their materiality gates => improving', () => {
  const h = history([
    series('rating_quality', { label: 'Rating quality', unit: 'stars', first: 4.1, last: 4.6, trend: 'increasing' }),
    series('customer_satisfaction', { label: 'Customer satisfaction', unit: 'ratio', first: 0.77, last: 0.86, trend: 'increasing' }),
  ]);
  const t = assessRatingTrajectory({ metricHistory: h });
  assert.equal(t.health, 'improving');
  assert.match(t.rationale, /Rating quality 4\.1 → 4\.6 \(\+0\.5 stars\)/);
  assert.match(t.rationale, /Customer satisfaction 77% → 86% \(\+9 pts\)/);
  assert.match(t.rationale, /improved over 3 analyses spanning 48h/);
});

test('one primary down and none up => eroding', () => {
  const h = history([
    series('rating_quality', { unit: 'stars', first: 4.5, last: 4.1, trend: 'decreasing' }),
    series('customer_satisfaction', { unit: 'ratio', first: 0.82, last: 0.81, trend: 'flat' }), // -0.01, below 0.05 gate => flat
  ]);
  const t = assessRatingTrajectory({ metricHistory: h });
  assert.equal(t.health, 'eroding');
  assert.match(t.rationale, /declined/);
});

test('primaries disagree (one up, one down) => volatile', () => {
  const h = history([
    series('rating_quality', { unit: 'stars', first: 4.0, last: 4.4, trend: 'increasing' }),
    series('customer_satisfaction', { unit: 'ratio', first: 0.80, last: 0.68, trend: 'decreasing' }),
  ]);
  assert.equal(assessRatingTrajectory({ metricHistory: h }).health, 'volatile');
});

test('a primary that fluctuated with no material net move => volatile', () => {
  const h = history([
    series('rating_quality', { unit: 'stars', first: 4.3, last: 4.32, trend: 'fluctuating' }), // +0.02, immaterial
    series('customer_satisfaction', { unit: 'ratio', first: 0.80, last: 0.80, trend: 'flat' }),
  ]);
  assert.equal(assessRatingTrajectory({ metricHistory: h }).health, 'volatile');
});

test('both primaries flat within their gates => stable', () => {
  const h = history([
    series('rating_quality', { unit: 'stars', first: 4.30, last: 4.34, trend: 'increasing' }), // +0.04 < 0.1
    series('customer_satisfaction', { unit: 'ratio', first: 0.820, last: 0.840, trend: 'increasing' }), // +0.02 < 0.05
  ]);
  const t = assessRatingTrajectory({ metricHistory: h });
  assert.equal(t.health, 'stable');
  assert.match(t.rationale, /held roughly steady/);
});

// --- discipline -----------------------------------------------------------

test('review_volume is context only — a large volume move never sets the verdict', () => {
  const h = history([
    series('rating_quality', { unit: 'stars', first: 4.30, last: 4.32, trend: 'flat' }),
    series('customer_satisfaction', { unit: 'ratio', first: 0.80, last: 0.80, trend: 'flat' }),
    series('review_volume', { unit: 'reviews', first: 12, last: 900, trend: 'increasing' }),
  ]);
  const t = assessRatingTrajectory({ metricHistory: h });
  assert.equal(t.health, 'stable');
  const vol = t.signals.find((s) => s.key === 'review_volume');
  assert.equal(vol.weight, 'context');
  assert.equal(vol.assessed, 'up'); // still reported...
  // ...but the primaries alone decided 'stable'.
});

test('one primary usable, the other absent => verdict rests on the usable one', () => {
  const h = history([
    series('customer_satisfaction', { unit: 'ratio', first: 0.60, last: 0.78, trend: 'increasing' }), // +0.18 up
  ]);
  const t = assessRatingTrajectory({ metricHistory: h });
  assert.equal(t.health, 'improving');
  assert.equal(t.signals.find((s) => s.key === 'rating_quality').assessed, 'unavailable');
});

test('same history in, same verdict out (deterministic)', () => {
  const h = history([
    series('rating_quality', { unit: 'stars', first: 4.1, last: 4.6 }),
    series('customer_satisfaction', { unit: 'ratio', first: 0.77, last: 0.86 }),
  ]);
  assert.deepEqual(assessRatingTrajectory({ metricHistory: h }), assessRatingTrajectory({ metricHistory: h }));
});

test('observed keeps the raw direction for display while assessed stays gated', () => {
  const t = assessRatingTrajectory({ metricHistory: history([
    series('rating_quality', { unit: 'stars', first: 4.30, last: 4.30, trend: 'flat' }),
    series('customer_satisfaction', { unit: 'ratio', first: 0.82, last: 0.86, trend: 'increasing' }), // +0.04 < 0.05
  ]) });
  const sat = t.signals.find((s) => s.key === 'customer_satisfaction');
  assert.equal(sat.assessed, 'flat');
  assert.equal(sat.observed, 'up');
  assert.equal(t.signals.find((s) => s.key === 'rating_quality').observed, 'flat');
  assert.equal(t.health, 'stable', 'an immaterial move never makes the verdict improving');
});
