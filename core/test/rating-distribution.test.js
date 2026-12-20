import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeStarsBreakdown } from '../src/connectors/amazon/amazon-normalizer.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';

const percentage = (one, two, three, four, five) =>
  normalizeStarsBreakdown({ '1star': one, '2star': two, '3star': three, '4star': four, '5star': five });

function polarization(distribution) {
  const { metrics } = analyzeListingSnapshot({
    evidence: [
      {
        id: 'e-rating-distribution',
        evidence_type: 'rating_distribution',
        normalized_value: JSON.stringify(distribution),
        confidence: null,
      },
    ],
  });
  return metrics.find((metric) => metric.key === 'rating_polarization');
}

test('observed actor percentage shape normalizes all five stars without inventing counts', () => {
  const normalized = percentage(4, 5, 9, 20, 62);
  assert.equal(normalized.availability, 'AVAILABLE');
  assert.equal(normalized.sourceUnit, 'percent');
  assert.equal(normalized.representedTotal, null);
  assert.deepEqual(normalized.stars['1'], {
    count: null, share: 0.04, sourceValue: 4, roundingIncrementPercentagePoints: 1,
  });
  assert.deepEqual(normalized.stars['5'], {
    count: null, share: 0.62, sourceValue: 62, roundingIncrementPercentagePoints: 1,
  });
});

test('rounded percentage totals are normalized to coherent shares', () => {
  const normalized = percentage('4%', '5%', '9%', '20%', '61%');
  const sum = Object.values(normalized.stars).reduce((total, bucket) => total + bucket.share, 0);
  assert.ok(Math.abs(sum - 1) < 0.00001);
});

test('explicit count source drift preserves counts and represented total', () => {
  const count = (value) => ({ count: value });
  const normalized = normalizeStarsBreakdown({
    '1star': count(10), '2star': count(5), '3star': count(10), '4star': count(25), '5star': count(50),
  });
  assert.equal(normalized.sourceUnit, 'count');
  assert.equal(normalized.representedTotal, 100);
  assert.deepEqual(normalized.stars['4'], {
    count: 25, share: 0.25, sourceValue: 25, roundingIncrementPercentagePoints: null,
  });
});

test('percentage precision is retained per bucket for later uncertainty analysis', () => {
  const normalized = percentage('4.0%', '5.00%', 9, 20.5, 61.5);
  assert.equal(normalized.stars['1'].roundingIncrementPercentagePoints, 0.1);
  assert.equal(normalized.stars['2'].roundingIncrementPercentagePoints, 0.01);
  assert.equal(normalized.stars['3'].roundingIncrementPercentagePoints, 1);
  assert.equal(normalized.stars['4'].roundingIncrementPercentagePoints, 0.1);
});

test('missing and malformed buckets remain MALFORMED, distinct from absence', () => {
  assert.equal(normalizeStarsBreakdown({ '5star': 100 }).availability, 'MALFORMED');
  assert.equal(percentage(0, -1, 0, 0, 101).availability, 'MALFORMED');
  assert.equal(percentage(1, 1, 1, 1, 1).reason, 'percentage star buckets do not total approximately 100');
  assert.equal(polarization(null).state, 'UNAVAILABLE');
});

test('valid all-zero buckets remain EMPTY rather than being treated as unknown or real shares', () => {
  const normalized = percentage(0, 0, 0, 0, 0);
  assert.equal(normalized.availability, 'EMPTY');
  assert.equal(normalized.stars['1'].share, null);
  assert.equal(polarization(normalized).state, 'UNAVAILABLE');
});

test('positive and negative extremes classify without false polarization', () => {
  assert.equal(polarization(percentage(2, 3, 5, 20, 70)).value.shape, 'broadly_positive');
  assert.equal(polarization(percentage(70, 20, 5, 3, 2)).value.shape, 'broadly_negative');
});

test('centered, mixed, polarized, and J-shaped distributions use versioned deterministic rules', () => {
  assert.equal(polarization(percentage(10, 10, 50, 20, 10)).value.shape, 'centered');
  assert.equal(polarization(percentage(20, 15, 20, 25, 20)).value.shape, 'mixed');
  assert.equal(polarization(percentage(40, 10, 0, 10, 40)).value.shape, 'polarized');
  assert.equal(polarization(percentage(20, 5, 5, 10, 60)).value.shape, 'j_shaped');
});

test('polarization score boundaries are transparent and reproducible', () => {
  const boundary = polarization(percentage(50, 0, 25, 0, 25));
  assert.equal(boundary.value.score, 0.5);
  assert.equal(boundary.value.shape, 'polarized');

  const balanced = polarization(percentage(50, 0, 0, 0, 50));
  assert.equal(balanced.value.score, 1);
  assert.equal(balanced.value.negativeShare, 0.5);
  assert.equal(balanced.value.positiveShare, 0.5);
});

test('missing evidence is unavailable and malformed evidence cites its source row', () => {
  const absent = analyzeListingSnapshot({ evidence: [] }).metrics.find((m) => m.key === 'rating_polarization');
  assert.equal(absent.state, 'UNAVAILABLE');
  assert.match(absent.reason, /no rating_distribution/);

  const malformed = polarization(normalizeStarsBreakdown({ nope: true }));
  assert.equal(malformed.state, 'UNAVAILABLE');
  assert.deepEqual(malformed.evidenceIds, ['e-rating-distribution']);
  assert.match(malformed.reason, /five star buckets/);
});

// --- Fraction-scale starsBreakdown (real junglee/amazon-crawler shape, 2026-10-03) ---

const fraction = (one, two, three, four, five) =>
  normalizeStarsBreakdown({ '1star': one, '2star': two, '3star': three, '4star': four, '5star': five });

function analyze(distribution, rating = 4) {
  return analyzeListingSnapshot({
    evidence: [
      { id: 'e-rating', evidence_type: 'rating', normalized_value: JSON.stringify(rating), confidence: null },
      { id: 'e-rating-distribution', evidence_type: 'rating_distribution', normalized_value: JSON.stringify(distribution), confidence: null },
    ],
  });
}

test('real 0-1 fraction shape normalizes to percentage points instead of MALFORMED', () => {
  // Same values as the real B0SAMPLE02 capture: {"5star":0.62,"4star":0.09,"3star":0.11,"2star":0.11,"1star":0.07}
  const normalized = fraction(0.07, 0.11, 0.11, 0.09, 0.62);
  assert.equal(normalized.availability, 'AVAILABLE');
  assert.equal(normalized.sourceUnit, 'percent');
  assert.equal(normalized.representedTotal, null);
  assert.deepEqual(
    Object.fromEntries(Object.entries(normalized.stars).map(([star, b]) => [star, [b.sourceValue, b.roundingIncrementPercentagePoints, b.count]])),
    { 1: [7, 1, null], 2: [11, 1, null], 3: [11, 1, null], 4: [9, 1, null], 5: [62, 1, null] }
  );
  const sum = Object.values(normalized.stars).reduce((total, bucket) => total + bucket.share, 0);
  assert.ok(Math.abs(sum - 1) < 0.00001);
});

test('a fraction distribution normalizes identically to the same distribution in percent', () => {
  assert.deepEqual(fraction(0.04, 0.05, 0.09, 0.2, 0.62), percentage(4, 5, 9, 20, 62));
  assert.deepEqual(fraction(0.07, 0.11, 0.11, 0.09, 0.62), percentage(7, 11, 11, 9, 62));
});

test('fraction precision uses the distribution-wide decimal count (JSON drops trailing zeros)', () => {
  // 0.2 was displayed as 0.20; it must not widen that bucket to a 10-point interval.
  const twoDecimals = fraction(0.04, 0.05, 0.09, 0.2, 0.62);
  assert.ok(Object.values(twoDecimals.stars).every((b) => b.roundingIncrementPercentagePoints === 1));
  const threeDecimals = fraction(0.041, 0.05, 0.089, 0.205, 0.615);
  assert.ok(Object.values(threeDecimals.stars).every((b) => Math.abs(b.roundingIncrementPercentagePoints - 0.1) < 1e-12));
  assert.equal(threeDecimals.stars['4'].sourceValue, 20.5);
  assert.equal(threeDecimals.stars['5'].sourceValue, 61.5);
  const oneDecimal = fraction(0, 0, 0.1, 0.3, 0.6);
  assert.ok(Object.values(oneDecimal.stars).every((b) => b.roundingIncrementPercentagePoints === 10));
});

test('fraction detection is bounded: wrong totals, mixed scales and strings are never reinterpreted', () => {
  assert.equal(fraction(0.1, 0.1, 0.1, 0.1, 0.1).availability, 'MALFORMED'); // totals 0.5
  assert.equal(fraction(0.3, 0.3, 0.3, 0.3, 0.3).availability, 'MALFORMED'); // totals 1.5
  assert.equal(fraction(0.04, 0.05, 0.09, 0.2, 62).availability, 'MALFORMED'); // mixed fraction/percent
  assert.equal(fraction('0.04', '0.05', '0.09', '0.2', '0.62').availability, 'MALFORMED'); // bare strings are not fractions
  assert.equal(fraction(-0.04, 0.05, 0.09, 0.28, 0.62).availability, 'MALFORMED');
  assert.equal(fraction(0, 0, 0, 0, 0).availability, 'EMPTY'); // all-zero stays EMPTY
  const allFive = fraction(0, 0, 0, 0, 1);
  assert.equal(allFive.availability, 'AVAILABLE');
  assert.equal(allFive.stars['5'].share, 1);
});

test('existing percentage inputs are unaffected (rounded 99/101 totals still accepted)', () => {
  assert.deepEqual(percentage(4, 5, 9, 20, 62).stars['5'], { count: null, share: 0.62, sourceValue: 62, roundingIncrementPercentagePoints: 1 });
  assert.equal(percentage(4, 5, 9, 20, 61).availability, 'AVAILABLE');
  assert.equal(percentage(4, 5, 9, 20, 63).availability, 'AVAILABLE');
});

const DISTRIBUTION_KEYS = ['rating_polarization', 'customer_satisfaction', 'rating_distribution_consistency'];
const pickDistributionMetrics = (result) =>
  Object.fromEntries(
    result.metrics.filter((m) => DISTRIBUTION_KEYS.includes(m.key)).map((m) => [m.key, [m.state, JSON.stringify(m.value), m.reason ?? null]])
  );

test('fraction distribution feeds polarization, satisfaction and rating/distribution consistency exactly like percent', () => {
  const fromFraction = pickDistributionMetrics(analyze(fraction(0.07, 0.11, 0.11, 0.09, 0.62), 4.1));
  const fromPercent = pickDistributionMetrics(analyze(percentage(7, 11, 11, 9, 62), 4.1));
  assert.deepEqual(fromFraction, fromPercent);
  for (const key of DISTRIBUTION_KEYS) assert.equal(fromFraction[key][0], 'AVAILABLE', `${key} must be derivable from a fraction distribution`);
});

test('an integer aggregate rating stays honestly inconclusive for consistency, on either scale', () => {
  // The real B0SAMPLE02 capture reports stars: 4. Polarization and satisfaction
  // become available, but a whole-number rating cannot establish distribution
  // consistency; that must stay UNAVAILABLE with the precision reason.
  const fromFraction = pickDistributionMetrics(analyze(fraction(0.07, 0.11, 0.11, 0.09, 0.62), 4));
  assert.deepEqual(fromFraction, pickDistributionMetrics(analyze(percentage(7, 11, 11, 9, 62), 4)));
  assert.equal(fromFraction.rating_polarization[0], 'AVAILABLE');
  assert.equal(fromFraction.customer_satisfaction[0], 'AVAILABLE');
  assert.equal(fromFraction.rating_distribution_consistency[0], 'UNAVAILABLE');
  assert.match(fromFraction.rating_distribution_consistency[2], /precision cannot establish/);
});

test('a weak satisfaction split delivered as fractions produces the weak_customer_satisfaction finding, like percent', () => {
  const findingsOf = (distribution) =>
    analyze(distribution, 3.2).findings.map((f) => [f.findingType, f.severity, f.claim, f.evidenceIds.length > 0]);
  const fromFraction = findingsOf(fraction(0.25, 0.2, 0.15, 0.15, 0.25));
  assert.deepEqual(fromFraction, findingsOf(percentage(25, 20, 15, 15, 25)));
  const weak = fromFraction.find(([type]) => type === 'weak_customer_satisfaction');
  assert.ok(weak, 'expected a weak_customer_satisfaction finding from fraction-scale input');
  assert.match(weak[2], /40% of ratings are 4-5 stars and 45% are 1-2 stars/);
  assert.equal(weak[3], true, 'finding must cite evidence');
});
