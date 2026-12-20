import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeStarsBreakdown } from '../src/connectors/amazon/amazon-normalizer.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';

const percentage = (one, two, three, four, five) =>
  normalizeStarsBreakdown({ '1star': one, '2star': two, '3star': three, '4star': four, '5star': five });

const countDistribution = (one, two, three, four, five) => {
  const count = (value) => ({ count: value });
  return normalizeStarsBreakdown({
    '1star': count(one), '2star': count(two), '3star': count(three), '4star': count(four), '5star': count(five),
  });
};

function consistency({ rating = 4.4, distribution = percentage(4, 5, 9, 20, 62), includeRating = true, includeDistribution = true } = {}) {
  const evidence = [];
  if (includeRating) {
    evidence.push({ id: 'e-rating', evidence_type: 'rating', normalized_value: JSON.stringify(rating), confidence: null });
  }
  if (includeDistribution) {
    evidence.push({
      id: 'e-distribution', evidence_type: 'rating_distribution',
      normalized_value: JSON.stringify(distribution), confidence: null,
    });
  }
  return analyzeListingSnapshot({ evidence }).metrics.find((metric) => metric.key === 'rating_distribution_consistency');
}

test('exact count distribution derives an exact weighted mean inside aggregate rounding range', () => {
  // (4*60 + 5*40) / 100 = 4.4 exactly.
  const metric = consistency({ distribution: countDistribution(0, 0, 0, 60, 40) });
  assert.equal(metric.state, 'AVAILABLE');
  assert.equal(metric.value.status, 'consistent_with_rounding');
  assert.equal(metric.value.classification, 'consistent_with_rounding');
  assert.equal(metric.value.minimumDeviation, 0);
  assert.deepEqual(metric.value.impliedMeanRange, { min: 4.4, max: 4.4 });
  assert.equal(metric.value.uncertaintyModel.distribution, 'exact_counts');
});

test('integer percentage buckets preserve nearest-whole-percent uncertainty with sum constraint', () => {
  const metric = consistency({ distribution: percentage(0, 0, 0, 60, 40) });
  assert.equal(metric.state, 'AVAILABLE');
  assert.equal(metric.value.status, 'consistent_with_rounding');
  assert.deepEqual(metric.value.reportedRange, { min: 4.35, max: 4.45 });
  // A displayed 0% bucket may still represent up to 0.5%; assigning feasible
  // hidden mass to 1★/2★ gives the conservative lower bound.
  assert.deepEqual(metric.value.impliedMeanRange, { min: 4.37, max: 4.405 });
  assert.equal(metric.value.uncertaintyModel.distribution, 'nearest_bucket_increment_with_sum_constraint');
});

test('disjoint ranges expose only the mathematically guaranteed minimum deviation', () => {
  const metric = consistency();
  assert.equal(metric.state, 'AVAILABLE');
  assert.equal(metric.value.status, 'outside_rounding_tolerance');
  assert.equal(metric.value.classification, 'distribution_below_reported');
  assert.equal(metric.value.direction, 'distribution_below_reported');
  assert.ok(metric.value.minimumDeviation > 0);
  assert.deepEqual(metric.evidenceIds, ['e-rating', 'e-distribution']);
  assert.match(metric.method, /no fraud or causation inference/);
});

test('deviation direction distinguishes distribution above the reported aggregate', () => {
  const metric = consistency({ rating: 2, distribution: countDistribution(0, 0, 0, 0, 100) });
  assert.equal(metric.value.status, 'outside_rounding_tolerance');
  assert.equal(metric.value.classification, 'distribution_above_reported');
  assert.equal(metric.value.direction, 'distribution_above_reported');
  assert.equal(metric.value.minimumDeviation, 2.95);
});

test('partially overlapping intervals are UNAVAILABLE because precision cannot decide consistency', () => {
  const metric = consistency({ distribution: percentage(0, 0, 0, 65, 35) });
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /precision cannot establish consistency or deviation/);
});

test('missing, malformed, empty, and infeasible-precision evidence remain explicitly unavailable', () => {
  assert.match(consistency({ includeRating: false }).reason, /missing/);
  assert.match(consistency({ includeDistribution: false }).reason, /missing/);
  assert.match(consistency({ rating: 7 }).reason, /outside the 1-5 range/);
  assert.match(consistency({ distribution: normalizeStarsBreakdown({ nope: true }) }).reason, /five star buckets/);
  assert.match(consistency({ distribution: percentage(0, 0, 0, 0, 0) }).reason, /all five star buckets are zero/);

  const noPrecision = structuredClone(percentage(0, 0, 0, 60, 40));
  noPrecision.stars['5'].roundingIncrementPercentagePoints = null;
  assert.match(consistency({ distribution: noPrecision }).reason, /precision is insufficient/);

  const legacyV1 = structuredClone(percentage(0, 0, 0, 60, 40));
  for (const bucket of Object.values(legacyV1.stars)) {
    delete bucket.sourceValue;
    delete bucket.roundingIncrementPercentagePoints;
  }
  assert.match(consistency({ distribution: legacyV1 }).reason, /precision is insufficient/);
});

test('metric is reproducible and cites only the two source evidence rows', () => {
  const first = consistency();
  const second = consistency();
  const stripTime = ({ computedAt, ...metric }) => metric;
  assert.deepEqual(stripTime(first), stripTime(second));
  assert.deepEqual(first.evidenceIds, ['e-rating', 'e-distribution']);
});
