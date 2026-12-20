import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeStarsBreakdown } from '../src/connectors/amazon/amazon-normalizer.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';

const percentage = (one, two, three, four, five) =>
  normalizeStarsBreakdown({ '1star': one, '2star': two, '3star': three, '4star': four, '5star': five });

const countDistribution = (one, two, three, four, five) => {
  const c = (v) => ({ count: v });
  return normalizeStarsBreakdown({ '1star': c(one), '2star': c(two), '3star': c(three), '4star': c(four), '5star': c(five) });
};

function coverage({
  reviewCount = 100,
  distribution = countDistribution(0, 0, 0, 60, 40),
  includeCount = true,
  includeDistribution = true,
} = {}) {
  const evidence = [];
  if (includeCount) {
    evidence.push({ id: 'e-count', evidence_type: 'review_count', normalized_value: JSON.stringify(reviewCount), confidence: null });
  }
  if (includeDistribution) {
    evidence.push({
      id: 'e-dist',
      evidence_type: 'rating_distribution',
      normalized_value: JSON.stringify(distribution),
      confidence: null,
    });
  }
  return analyzeListingSnapshot({ evidence }).metrics.find((m) => m.key === 'distribution_count_coverage');
}

// --- unavailable inputs ------------------------------------------------

test('missing review_count or rating_distribution evidence is UNAVAILABLE (absent)', () => {
  assert.match(coverage({ includeCount: false }).reason, /missing/);
  assert.match(coverage({ includeDistribution: false }).reason, /missing/);
  assert.equal(coverage({ includeCount: false }).state, 'UNAVAILABLE');
});

test('a non-integer or negative review_count is UNAVAILABLE (malformed), never coerced', () => {
  assert.match(coverage({ reviewCount: 4.5 }).reason, /not a non-negative integer/);
  assert.match(coverage({ reviewCount: -3 }).reason, /not a non-negative integer/);
  assert.match(coverage({ reviewCount: null }).reason, /not a non-negative integer/);
});

test('a percentage-source distribution carries no countable total — UNAVAILABLE, not a guessed match', () => {
  const metric = coverage({ distribution: percentage(4, 5, 9, 20, 62) });
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /percentage source and carries no countable review total/);
  assert.deepEqual(metric.evidenceIds, ['e-count', 'e-dist']);
});

test('a malformed distribution surfaces its own reason, not a coverage number', () => {
  const metric = coverage({ distribution: normalizeStarsBreakdown({ nope: true }) });
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /five star buckets/);
});

test('an all-zero (EMPTY) count distribution is UNAVAILABLE — no real buckets to reconcile against', () => {
  const metric = coverage({ reviewCount: 0, distribution: countDistribution(0, 0, 0, 0, 0) });
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /all five star buckets are zero/);
});

// --- available reconciliation ---------------------------------------

test('equal totals classify as an exact match with a zero signed gap', () => {
  const metric = coverage({ reviewCount: 100, distribution: countDistribution(3, 4, 8, 45, 40) });
  assert.equal(metric.state, 'AVAILABLE');
  assert.deepEqual(metric.value, { reviewCount: 100, bucketTotal: 100, difference: 0, classification: 'exact_match' });
  assert.equal(metric.unit, 'reviews');
  assert.deepEqual(metric.evidenceIds, ['e-count', 'e-dist']);
  assert.match(metric.method, /no fraud, quality, or causation inference/);
});

test('more reported reviews than bucketed ratings is a positive gap (review_count_exceeds_buckets)', () => {
  const metric = coverage({ reviewCount: 120, distribution: countDistribution(0, 0, 0, 60, 40) });
  assert.equal(metric.value.difference, 20);
  assert.equal(metric.value.classification, 'review_count_exceeds_buckets');
});

test('more bucketed ratings than reported reviews is a negative gap (buckets_exceed_review_count)', () => {
  const metric = coverage({ reviewCount: 90, distribution: countDistribution(0, 0, 0, 60, 40) });
  assert.equal(metric.value.difference, -10);
  assert.equal(metric.value.classification, 'buckets_exceed_review_count');
});

test('a valid zero review_count against a zero-representable... stays honest', () => {
  // representedTotal 0 only arises from an all-zero distribution, which is
  // EMPTY (not AVAILABLE); so review_count 0 with any real bucket total is a
  // genuine negative gap, never a fabricated exact_match.
  const metric = coverage({ reviewCount: 0, distribution: countDistribution(0, 0, 0, 1, 0) });
  assert.equal(metric.state, 'AVAILABLE');
  assert.deepEqual(metric.value, {
    reviewCount: 0,
    bucketTotal: 1,
    difference: -1,
    classification: 'buckets_exceed_review_count',
  });
});

test('the metric is deterministic and cites exactly the two source rows', () => {
  const strip = ({ computedAt, ...rest }) => rest;
  assert.deepEqual(strip(coverage()), strip(coverage()));
  assert.deepEqual(coverage().evidenceIds, ['e-count', 'e-dist']);
});
