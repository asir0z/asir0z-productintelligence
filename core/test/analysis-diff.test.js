import { test } from 'node:test';
import assert from 'node:assert/strict';

import { diffAnalyses, ANALYSIS_DIFF_ID } from '../src/analysis/analysis-diff.js';
import { createMetric } from '../src/domain/metric.js';

// --- small builders for realistic analyzer-shaped metrics ----------------

const available = (key, value, extra = {}) =>
  createMetric({ key, label: extra.label ?? key, state: 'AVAILABLE', value, ...extra });
const unavailable = (key, reason) =>
  createMetric({ key, label: key, state: 'UNAVAILABLE', reason });

const price = (amount, currency = 'USD') => available('price_observation', { amount, currency }, { label: 'Price observation', unit: currency });
const rating = (r, tier) => available('rating_quality', { rating: r, tier }, { label: 'Rating quality' });
const volume = (count, tier) => available('review_volume', { count, tier }, { label: 'Review volume', unit: 'reviews' });
const seller = (sellerName) => available('seller_availability', { sellerName }, { label: 'Seller availability' });
const consistency = (consistent, reason) =>
  available('rating_review_consistency', consistent ? { consistent } : { consistent, reason }, { label: 'Rating / review-count consistency' });
const polarization = (score, shape) =>
  available('rating_polarization', { score, shape }, { label: 'Rating polarization', unit: 'ratio' });
const distributionConsistency = (minimumDeviation, classification) =>
  available(
    'rating_distribution_consistency',
    { minimumDeviation, classification },
    { label: 'Aggregate rating / distribution consistency', unit: 'rating_points' }
  );
const answeredQuestions = (count) =>
  available('answered_question_count', { count }, { label: 'Answered question count', unit: 'questions' });
const coverage = (difference, classification, extra = {}) =>
  available(
    'distribution_count_coverage',
    { reviewCount: extra.reviewCount ?? 100, bucketTotal: (extra.reviewCount ?? 100) - difference, difference, classification },
    { label: 'Star-distribution review coverage', unit: 'reviews' }
  );
const priceCoherence = (difference, classification, currency = 'USD') =>
  available(
    'price_list_price_coherence',
    { priceAmount: 40 - difference, listPriceAmount: 40, difference, currency, classification },
    { label: 'Price vs list-price coherence', unit: currency }
  );

test('ANALYSIS_DIFF_ID is a stable, versioned identifier', () => {
  assert.equal(ANALYSIS_DIFF_ID, 'analysis-diff-v1');
});

test('a first-ever analysis (no previous metrics) produces no changes', () => {
  assert.deepEqual(diffAnalyses({ previous: undefined, current: { metrics: [price(30)] } }), []);
  assert.deepEqual(diffAnalyses({ previous: { metrics: [] }, current: { metrics: [price(30)] } }), []);
});

test('throws when current.metrics is not an array', () => {
  assert.throws(() => diffAnalyses({ previous: { metrics: [] }, current: {} }), /requires current\.metrics/);
  assert.throws(() => diffAnalyses({}), /requires current\.metrics/);
});

test('identical metrics produce no changes (no "no change" padding)', () => {
  const metrics = [price(34.9), rating(4.4, 'good'), volume(246, 'high'), seller('Acme')];
  assert.deepEqual(diffAnalyses({ previous: { metrics }, current: { metrics } }), []);
});

test('a price drop is reported with signed absolute delta, percent, and direction', () => {
  const changes = diffAnalyses({
    previous: { metrics: [price(34.9)] },
    current: { metrics: [price(31.9)] },
  });
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0], {
    key: 'price_observation',
    label: 'Price observation',
    changeType: 'value_changed',
    field: 'amount',
    from: 34.9,
    to: 31.9,
    absChange: -3,
    pctChange: -8.6,
    direction: 'down',
    unit: 'USD',
    summary: 'Price observation: 34.9 → 31.9 USD (down 8.6%)',
  });
});

test('a review-count rise is reported as an increase in "reviews" units', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [volume(246, 'high')] },
    current: { metrics: [volume(402, 'high')] },
  });
  assert.equal(change.direction, 'up');
  assert.equal(change.absChange, 156);
  assert.equal(change.unit, 'reviews');
  assert.match(change.summary, /246 → 402 reviews \(up 63\.41%\)/);
});

test('a rating tier crossing is annotated as a note', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [rating(4.4, 'good')] },
    current: { metrics: [rating(4.6, 'excellent')] },
  });
  assert.equal(change.note, 'tier good → excellent');
  assert.equal(change.direction, 'up');
});

test('ratio-style metrics report the signed absolute delta, not a percent', () => {
  const prev = available('data_completeness', { ratio: 0.75, present: [], missing: [] });
  const curr = available('data_completeness', { ratio: 1, present: [], missing: [] });
  const [change] = diffAnalyses({ previous: { metrics: [prev] }, current: { metrics: [curr] } });
  assert.equal(change.field, 'ratio');
  assert.equal(change.absChange, 0.25);
  assert.equal(change.summary, 'data_completeness: 0.75 → 1 (+0.25)');
});

test('polarization delta is numeric and annotates a shape change', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [polarization(0.3, 'broadly_positive')] },
    current: { metrics: [polarization(0.7, 'polarized')] },
  });
  assert.equal(change.field, 'score');
  assert.equal(change.absChange, 0.4);
  assert.equal(change.pctChange, 133.33);
  assert.equal(change.note, 'shape broadly_positive → polarized');
});

test('rating-distribution deviation delta is numeric and annotates status changes', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [distributionConsistency(0, 'consistent_with_rounding')] },
    current: { metrics: [distributionConsistency(0.08, 'distribution_below_reported')] },
  });
  assert.equal(change.field, 'minimumDeviation');
  assert.equal(change.absChange, 0.08);
  assert.equal(change.unit, 'rating_points');
  assert.equal(change.note, 'classification consistent_with_rounding → distribution_below_reported');
});

test('an answered-question count rise is a numeric change in "questions" units with a percent', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [answeredQuestions(3)] },
    current: { metrics: [answeredQuestions(5)] },
  });
  assert.deepEqual(change, {
    key: 'answered_question_count',
    label: 'Answered question count',
    changeType: 'value_changed',
    field: 'count',
    from: 3,
    to: 5,
    absChange: 2,
    pctChange: 66.67,
    direction: 'up',
    unit: 'questions',
    summary: 'Answered question count: 3 → 5 questions (up 66.67%)',
  });
});

test('an unchanged answered-question count produces no change (no padding)', () => {
  assert.deepEqual(
    diffAnalyses({ previous: { metrics: [answeredQuestions(5)] }, current: { metrics: [answeredQuestions(5)] } }),
    []
  );
});

test('a 0 -> positive answered-question count reports the absolute delta (percent is undefined from zero)', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [answeredQuestions(0)] },
    current: { metrics: [answeredQuestions(4)] },
  });
  assert.equal(change.from, 0);
  assert.equal(change.to, 4);
  assert.equal(change.absChange, 4);
  assert.equal(change.pctChange, null);
  assert.equal(change.direction, 'up');
  assert.equal(change.summary, 'Answered question count: 0 → 4 questions (+4)');
});

test('answered-question count appearing / disappearing is a state transition, not a fabricated 0', () => {
  const [appeared] = diffAnalyses({
    previous: { metrics: [unavailable('answered_question_count', 'no answered_questions evidence captured')] },
    current: { metrics: [answeredQuestions(2)] },
  });
  assert.equal(appeared.changeType, 'became_available');
  assert.equal(appeared.summary, 'Answered question count: now available');

  const [gone] = diffAnalyses({
    previous: { metrics: [answeredQuestions(2)] },
    current: {
      metrics: [unavailable('answered_question_count', 'answered_questions evidence is present but not a non-negative integer')],
    },
  });
  assert.equal(gone.changeType, 'became_unavailable');
  assert.match(gone.note, /not a non-negative integer/);
});

test('a coverage gap change is a numeric delta in "reviews" annotating a classification flip', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [coverage(0, 'exact_match')] },
    current: { metrics: [coverage(-12, 'buckets_exceed_review_count')] },
  });
  assert.equal(change.field, 'difference');
  assert.equal(change.from, 0);
  assert.equal(change.to, -12);
  assert.equal(change.absChange, -12);
  assert.equal(change.unit, 'reviews');
  assert.equal(change.note, 'classification exact_match → buckets_exceed_review_count');
});

test('an unchanged coverage gap produces no change', () => {
  assert.deepEqual(
    diffAnalyses({
      previous: { metrics: [coverage(5, 'review_count_exceeds_buckets')] },
      current: { metrics: [coverage(5, 'review_count_exceeds_buckets')] },
    }),
    []
  );
});

test('coverage going AVAILABLE -> UNAVAILABLE (e.g. source switched to percentages) is a state transition', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [coverage(0, 'exact_match')] },
    current: {
      metrics: [
        unavailable('distribution_count_coverage', 'rating_distribution is a percentage source and carries no countable review total'),
      ],
    },
  });
  assert.equal(change.changeType, 'became_unavailable');
  assert.match(change.note, /percentage source/);
});

test('a price/list-price coherence shift is a numeric delta in the price currency annotating a classification flip', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [priceCoherence(5, 'price_below_list_price')] },
    current: { metrics: [priceCoherence(-2, 'price_exceeds_list_price')] },
  });
  assert.equal(change.field, 'difference');
  assert.equal(change.from, 5);
  assert.equal(change.to, -2);
  assert.equal(change.absChange, -7);
  assert.equal(change.unit, 'USD');
  assert.equal(change.note, 'classification price_below_list_price → price_exceeds_list_price');
});

test('an unchanged price/list-price coherence gap produces no change', () => {
  assert.deepEqual(
    diffAnalyses({
      previous: { metrics: [priceCoherence(5, 'price_below_list_price')] },
      current: { metrics: [priceCoherence(5, 'price_below_list_price')] },
    }),
    []
  );
});

test('price/list-price coherence going AVAILABLE -> UNAVAILABLE (currency mismatch) is a state transition', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [priceCoherence(5, 'price_below_list_price')] },
    current: {
      metrics: [unavailable('price_list_price_coherence', 'price and list_price are in different currencies')],
    },
  });
  assert.equal(change.changeType, 'became_unavailable');
  assert.match(change.note, /different currencies/);
});

test('insufficient precision is represented as an availability transition, not a zero deviation', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [distributionConsistency(0.08, 'distribution_below_reported')] },
    current: { metrics: [unavailable('rating_distribution_consistency', 'rounding intervals overlap')] },
  });
  assert.equal(change.changeType, 'became_unavailable');
  assert.match(change.note, /rounding intervals overlap/);
});

test('source_freshness is never diffed even when it differs', () => {
  const prev = available('source_freshness', { ageHours: 1, tier: 'fresh' }, { unit: 'hours' });
  const curr = available('source_freshness', { ageHours: 900, tier: 'stale' }, { unit: 'hours' });
  assert.deepEqual(diffAnalyses({ previous: { metrics: [prev] }, current: { metrics: [curr] } }), []);
});

test('a metric going AVAILABLE -> UNAVAILABLE is a became_unavailable change carrying the reason', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [price(30)] },
    current: { metrics: [unavailable('price_observation', 'no price evidence captured')] },
  });
  assert.equal(change.changeType, 'became_unavailable');
  assert.equal(change.from, 'AVAILABLE');
  assert.equal(change.to, 'UNAVAILABLE');
  assert.equal(change.note, 'no price evidence captured');
  assert.match(change.summary, /no longer available \(no price evidence captured\)/);
});

test('a metric going UNAVAILABLE -> AVAILABLE is a became_available change', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [unavailable('rating_quality', 'no rating evidence captured')] },
    current: { metrics: [rating(4.2, 'good')] },
  });
  assert.equal(change.changeType, 'became_available');
  assert.equal(change.summary, 'Rating quality: now available');
});

test('a state flip supersedes any value delta for the same metric', () => {
  const changes = diffAnalyses({
    previous: { metrics: [price(30)] },
    current: { metrics: [unavailable('price_observation', 'ambiguous price')] },
  });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].changeType, 'became_unavailable');
});

test('an identical raw amount in a different currency is not a "flat" change — it is incomparable', () => {
  // 34.9 EUR and 34.9 USD are not the same price; reporting this as
  // direction: 'flat' (as this used to) is its own small version of the
  // "numeric value present is not numeric value comparable" bug — the
  // currency differs, so no direction can be claimed at all, not even "no
  // change".
  const [change] = diffAnalyses({
    previous: { metrics: [price(34.9, 'EUR')] },
    current: { metrics: [price(34.9, 'USD')] },
  });
  assert.equal(change.changeType, 'incomparable');
  assert.equal(change.fromUnit, 'EUR');
  assert.equal(change.toUnit, 'USD');
  assert.equal(change.note, 'currency changed (EUR -> USD); numeric price change not computed');
});

test('a currency change with a genuinely different amount never fabricates a numeric price delta', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [price(100, 'USD')] },
    current: { metrics: [price(400, 'TRY')] },
  });
  assert.equal(change.changeType, 'incomparable');
  assert.equal(change.from, 100);
  assert.equal(change.to, 400);
  assert.equal(change.absChange, undefined);
  assert.equal(change.direction, undefined);
  assert.equal(change.note, 'currency changed (USD -> TRY); numeric price change not computed');
});

test('a missing currency on either side never fabricates a numeric price delta', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [available('price_observation', { amount: 50 }, { label: 'Price observation' })] },
    current: { metrics: [price(45, 'USD')] },
  });
  assert.equal(change.changeType, 'incomparable');
  assert.equal(change.note, 'currency not recorded for at least one observation; numeric price change not computed');
});

test('price/list-price coherence: a currency change never fabricates a numeric gap delta', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [priceCoherence(5, 'price_below_list_price', 'USD')] },
    current: { metrics: [priceCoherence(-40, 'price_exceeds_list_price', 'TRY')] },
  });
  assert.equal(change.changeType, 'incomparable');
  assert.equal(change.note, 'currency changed (USD -> TRY); numeric change not computed');
});

test('rating/review-count consistency flipping is a flag_flipped change', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [consistency(true)] },
    current: { metrics: [consistency(false, 'non-zero rating with a zero review_count')] },
  });
  assert.equal(change.changeType, 'flag_flipped');
  assert.equal(change.from, true);
  assert.equal(change.to, false);
  assert.equal(change.note, 'non-zero rating with a zero review_count');
  assert.match(change.summary, /consistent → inconsistent/);
});

test('a seller name change is a string_changed change', () => {
  const [change] = diffAnalyses({
    previous: { metrics: [seller('Old Seller Co')] },
    current: { metrics: [seller('New Seller LLC')] },
  });
  assert.deepEqual(change, {
    key: 'seller_availability',
    label: 'Seller availability',
    changeType: 'string_changed',
    field: 'sellerName',
    from: 'Old Seller Co',
    to: 'New Seller LLC',
    summary: 'Seller availability: "Old Seller Co" → "New Seller LLC"',
  });
});

test('metrics only present on one side are skipped, not reported as appearing/disappearing', () => {
  const changes = diffAnalyses({
    previous: { metrics: [price(30)] },
    current: { metrics: [price(30), rating(4.1, 'good')] },
  });
  assert.deepEqual(changes, []);
});

test('change order follows current.metrics order and is deterministic', () => {
  const previous = { metrics: [price(34.9), rating(4.4, 'good'), volume(246, 'high')] };
  const current = { metrics: [rating(4.6, 'excellent'), volume(402, 'high'), price(31.9)] };
  const first = diffAnalyses({ previous, current });
  const second = diffAnalyses({ previous, current });
  assert.deepEqual(first.map((c) => c.key), ['rating_quality', 'review_volume', 'price_observation']);
  assert.deepEqual(first, second);
});
