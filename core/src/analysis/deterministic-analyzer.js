// Deterministic (non-AI) analysis over one listing's freshly-persisted
// Evidence rows. Every Metric either carries a value traceable to specific
// evidence ids, or is explicitly UNAVAILABLE with a reason — never a guess
// (see docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md §15 "Deterministic
// First"). Findings are only emitted when they can cite at least one real
// evidence id; freshness/confidence data-quality signals that aren't tied to
// a specific evidence row become warnings instead of manufactured findings.

import { createMetric } from '../domain/metric.js';
import { createFindingDraft } from '../domain/finding.js';
import { applicableMetrics } from '../domain/metric-applicability.js';
import { STOREFRONT_FUNNEL_METRIC_KEYS, deriveStorefrontFunnelMetrics } from './storefront-funnel-analyzer.js';

export const ANALYZER_ID = 'deterministic-v1';

const EXPECTED_EVIDENCE_TYPES = [
  'listing_title',
  'brand',
  'price',
  'rating',
  'rating_distribution',
  'review_count',
  'availability',
  'features',
  'category',
];

const FRESHNESS_THRESHOLD_HOURS = 24 * 7; // 7 days

function indexByType(evidenceRows) {
  const map = new Map();
  for (const row of evidenceRows) {
    if (!map.has(row.evidence_type)) map.set(row.evidence_type, row);
  }
  return map;
}

function parseNormalizedValue(row) {
  if (!row) return null;
  try {
    return JSON.parse(row.normalized_value ?? 'null');
  } catch {
    return null;
  }
}

// --- individual metric calculators, one evidence-reading concern each ----

function ratingQualityMetric(evidence) {
  const row = evidence.get('rating');
  const value = parseNormalizedValue(row);
  if (!row || value === null) {
    return createMetric({
      key: 'rating_quality',
      label: 'Rating quality',
      state: 'UNAVAILABLE',
      reason: 'no rating evidence captured',
    });
  }
  const tier = value >= 4.5 ? 'excellent' : value >= 4.0 ? 'good' : value >= 3.0 ? 'mixed' : 'poor';
  return createMetric({
    key: 'rating_quality',
    label: 'Rating quality',
    state: 'AVAILABLE',
    value: { rating: value, tier },
    method: 'thresholds: >=4.5 excellent, >=4.0 good, >=3.0 mixed, <3.0 poor',
    evidenceIds: [row.id],
  });
}

function reviewVolumeMetric(evidence) {
  const row = evidence.get('review_count');
  const value = parseNormalizedValue(row);
  if (!row || value === null) {
    return createMetric({
      key: 'review_volume',
      label: 'Review volume',
      state: 'UNAVAILABLE',
      reason: 'no review_count evidence captured',
    });
  }
  const tier = value < 10 ? 'very_low' : value < 50 ? 'low' : value < 200 ? 'moderate' : 'high';
  return createMetric({
    key: 'review_volume',
    label: 'Review volume',
    state: 'AVAILABLE',
    value: { count: value, tier },
    unit: 'reviews',
    method: 'thresholds: <10 very_low, <50 low, <200 moderate, >=200 high',
    evidenceIds: [row.id],
  });
}

// Source-reported count of answered questions on the product page. Pure
// observation: the count is passed through exactly, never bucketed into a
// tier or judged. A higher count is NOT treated as evidence of higher
// quality, popularity, demand, conversion, legitimacy, or commercial
// success — and no causation or manipulation claim is made. The evidence
// row already encodes the source contract (see amazon-normalizer.js):
// absent  -> no row; malformed/negative/non-integer -> row with a null
// normalized value; a valid non-negative integer (including 0) -> that
// integer.
function answeredQuestionCountMetric(evidence) {
  const row = evidence.get('answered_questions');
  if (!row) {
    return createMetric({
      key: 'answered_question_count',
      label: 'Answered question count',
      state: 'UNAVAILABLE',
      reason: 'no answered_questions evidence captured',
    });
  }
  const value = parseNormalizedValue(row);
  if (!Number.isInteger(value) || value < 0) {
    return createMetric({
      key: 'answered_question_count',
      label: 'Answered question count',
      state: 'UNAVAILABLE',
      reason: 'answered_questions evidence is present but not a non-negative integer',
      evidenceIds: [row.id],
    });
  }
  return createMetric({
    key: 'answered_question_count',
    label: 'Answered question count',
    state: 'AVAILABLE',
    value: { count: value },
    unit: 'questions',
    method:
      'answered-question-count-v1: source-reported count passed through verbatim; observation only, no quality/popularity/demand/legitimacy/causation inference',
    evidenceIds: [row.id],
  });
}

function round6(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function ratingPolarizationMetric(evidence) {
  const row = evidence.get('rating_distribution');
  const distribution = parseNormalizedValue(row);
  if (!row) {
    return createMetric({
      key: 'rating_polarization',
      label: 'Rating polarization',
      state: 'UNAVAILABLE',
      reason: 'no rating_distribution evidence captured',
    });
  }
  if (distribution?.availability !== 'AVAILABLE' || !distribution.stars) {
    return createMetric({
      key: 'rating_polarization',
      label: 'Rating polarization',
      state: 'UNAVAILABLE',
      reason: distribution?.reason ?? 'rating_distribution evidence is not usable',
      evidenceIds: [row.id],
    });
  }

  const shares = [1, 2, 3, 4, 5].map((star) => distribution.stars[String(star)]?.share);
  if (shares.some((share) => typeof share !== 'number' || share < 0 || share > 1)) {
    return createMetric({
      key: 'rating_polarization',
      label: 'Rating polarization',
      state: 'UNAVAILABLE',
      reason: 'rating_distribution does not contain five valid normalized shares',
      evidenceIds: [row.id],
    });
  }

  const [one, two, three, four, five] = shares;
  const negativeShare = round6(one + two);
  const neutralShare = round6(three);
  const positiveShare = round6(four + five);
  const extremeShare = round6(one + five);
  // 4*N*P is zero for a one-sided distribution and reaches 1 when the
  // negative/positive camps are evenly split. Neutral reviews naturally
  // reduce both camps; no fitted weights or AI-derived constants are used.
  const score = round6(4 * negativeShare * positiveShare);

  let shape = 'mixed';
  if (neutralShare >= 1 / 3 && neutralShare >= negativeShare && neutralShare >= positiveShare) {
    shape = 'centered';
  } else if (positiveShare >= 2 / 3 && negativeShare < 1 / 6) {
    shape = 'broadly_positive';
  } else if (negativeShare >= 2 / 3 && positiveShare < 1 / 6) {
    shape = 'broadly_negative';
  } else if (
    positiveShare >= 1 / 2 &&
    positiveShare >= 2 * negativeShare &&
    negativeShare >= 1 / 6 &&
    extremeShare >= 1 / 2 &&
    five > four &&
    one >= two
  ) {
    shape = 'j_shaped';
  } else if (score >= 1 / 2 && extremeShare >= 1 / 2) {
    shape = 'polarized';
  }

  return createMetric({
    key: 'rating_polarization',
    label: 'Rating polarization',
    state: 'AVAILABLE',
    value: { score, negativeShare, neutralShare, positiveShare, extremeShare, shape },
    unit: 'ratio',
    method: 'rating-polarization-v1: score=4*negativeShare*positiveShare; deterministic rational-threshold shape rules',
    evidenceIds: [row.id],
  });
}

// Customer-satisfaction signal from the marketplace's OWN aggregates: the
// reported star rating plus the normalized star distribution. It reports the
// satisfied/dissatisfied SPLIT of ratings (how many reviewers landed at 4-5
// vs 1-2 stars) — deliberately not a restatement of the mean (rating_quality
// already covers that) and NOT derived from any AI / provider review summary
// (that stays SUMMARY_ONLY, see connectors/amazon/README.md). Every threshold
// below is a round rational number stated in `method`; none is fitted. It
// makes no causation, authenticity, demand, or conversion claim. UNAVAILABLE
// — never guessed — whenever the aggregate rating or a usable five-bucket
// distribution is absent; a `review_count` row, when present, only qualifies
// how much weight the split can bear (`evidenceStrength`), it is never
// required and never coerced.
function customerSatisfactionMetric(evidence) {
  const ratingRow = evidence.get('rating');
  const distributionRow = evidence.get('rating_distribution');
  const countRow = evidence.get('review_count');
  const rating = parseNormalizedValue(ratingRow);
  const distribution = parseNormalizedValue(distributionRow);
  const reviewCount = parseNormalizedValue(countRow);
  const evidenceIds = [ratingRow, distributionRow, countRow].filter(Boolean).map((r) => r.id);
  const key = 'customer_satisfaction';
  const labelText = 'Customer satisfaction';

  if (!ratingRow || typeof rating !== 'number' || !Number.isFinite(rating) || rating < 1 || rating > 5) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'no usable aggregate star rating captured',
      evidenceIds,
    });
  }
  if (!distributionRow) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'no rating_distribution evidence to derive a satisfied / dissatisfied split',
      evidenceIds,
    });
  }
  if (distribution?.availability !== 'AVAILABLE' || !distribution.stars) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: distribution?.reason ?? 'rating_distribution evidence is not usable',
      evidenceIds,
    });
  }
  const shares = [1, 2, 3, 4, 5].map((star) => distribution.stars[String(star)]?.share);
  if (shares.some((share) => typeof share !== 'number' || share < 0 || share > 1)) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'rating_distribution does not contain five valid normalized shares',
      evidenceIds,
    });
  }

  const [one, two, three, four, five] = shares;
  const satisfiedShare = round6(four + five);
  const dissatisfiedShare = round6(one + two);
  const neutralShare = round6(three);
  const netSatisfaction = round6(satisfiedShare - dissatisfiedShare);

  let tier;
  if (satisfiedShare >= 0.85 && dissatisfiedShare <= 0.07 && rating >= 4.3) tier = 'strong';
  else if (satisfiedShare >= 0.7 && dissatisfiedShare <= 0.15) tier = 'solid';
  else if (satisfiedShare >= 0.5) tier = 'mixed';
  else if (satisfiedShare >= 0.3) tier = 'weak';
  else tier = 'poor';

  // How much weight the split can bear — the reported review_count, bucketed
  // exactly like review_volume so a strong-looking tier on a handful of
  // ratings reads honestly. 'unknown' (not a guess) when no review_count row.
  let evidenceStrength = 'unknown';
  const haveCount = Number.isInteger(reviewCount) && reviewCount >= 0;
  if (haveCount) {
    evidenceStrength = reviewCount < 50 ? 'low' : reviewCount < 200 ? 'moderate' : 'high';
  }

  return createMetric({
    key,
    label: labelText,
    state: 'AVAILABLE',
    value: {
      satisfiedShare,
      dissatisfiedShare,
      neutralShare,
      netSatisfaction,
      tier,
      evidenceStrength,
      reportedRating: rating,
      reviewCount: haveCount ? reviewCount : null,
      // The five normalized per-star shares this split was built from, kept
      // verbatim so a later cross-analysis pass (satisfaction-drivers-v1) can
      // say WHICH bucket moved without re-reading evidence.
      bucketShares: { 1: round6(one), 2: round6(two), 3: round6(three), 4: round6(four), 5: round6(five) },
    },
    unit: 'ratio',
    method:
      'customer-satisfaction-v1: satisfiedShare=s4+s5, dissatisfiedShare=s1+s2, netSatisfaction=satisfied-dissatisfied; ' +
      'tier strong(>=0.85 & dissatisfied<=0.07 & rating>=4.3), solid(>=0.70 & dissatisfied<=0.15), mixed(>=0.50), weak(>=0.30), else poor; ' +
      'evidenceStrength from review_count (<50 low, <200 moderate, >=200 high); no AI, no provider-summary input, no causation/authenticity inference',
    evidenceIds,
  });
}

function weightedBound(bounds, ascending) {
  const shares = bounds.map((bucket) => bucket.lower);
  let remaining = 1 - shares.reduce((sum, share) => sum + share, 0);
  const order = [0, 1, 2, 3, 4].sort((a, b) => (ascending ? a - b : b - a));
  for (const index of order) {
    const add = Math.min(remaining, bounds[index].upper - bounds[index].lower);
    shares[index] += add;
    remaining -= add;
  }
  if (remaining > 1e-9) return null;
  return shares.reduce((sum, share, index) => sum + share * (index + 1), 0);
}

function impliedRatingRange(distribution) {
  if (distribution.sourceUnit === 'count') {
    const total = distribution.representedTotal;
    if (!(total > 0)) return null;
    const mean = [1, 2, 3, 4, 5].reduce(
      (sum, star) => sum + star * distribution.stars[String(star)].count,
      0
    ) / total;
    return { min: round6(mean), max: round6(mean), model: 'exact_counts' };
  }
  if (distribution.sourceUnit !== 'percent') return null;

  const bounds = [1, 2, 3, 4, 5].map((star) => {
    const bucket = distribution.stars[String(star)];
    const value = bucket?.sourceValue;
    const increment = bucket?.roundingIncrementPercentagePoints;
    if (typeof value !== 'number' || !(increment > 0)) return null;
    return {
      lower: Math.max(0, (value - increment / 2) / 100),
      upper: Math.min(1, (value + increment / 2) / 100),
    };
  });
  if (bounds.some((bound) => bound === null)) return null;
  const lowerTotal = bounds.reduce((sum, bound) => sum + bound.lower, 0);
  const upperTotal = bounds.reduce((sum, bound) => sum + bound.upper, 0);
  if (lowerTotal > 1 + 1e-9 || upperTotal < 1 - 1e-9) return null;
  const min = weightedBound(bounds, true);
  const max = weightedBound(bounds, false);
  if (min === null || max === null) return null;
  return { min: round6(min), max: round6(max), model: 'nearest_bucket_increment_with_sum_constraint' };
}

function ratingDistributionConsistencyMetric(evidence) {
  const ratingRow = evidence.get('rating');
  const distributionRow = evidence.get('rating_distribution');
  const rating = parseNormalizedValue(ratingRow);
  const distribution = parseNormalizedValue(distributionRow);
  const evidenceIds = [ratingRow, distributionRow].filter(Boolean).map((row) => row.id);

  if (!ratingRow || !distributionRow) {
    return createMetric({
      key: 'rating_distribution_consistency',
      label: 'Aggregate rating / distribution consistency',
      state: 'UNAVAILABLE',
      reason: 'rating and/or rating_distribution evidence is missing',
      evidenceIds,
    });
  }
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating < 1 || rating > 5) {
    return createMetric({
      key: 'rating_distribution_consistency',
      label: 'Aggregate rating / distribution consistency',
      state: 'UNAVAILABLE',
      reason: 'reported aggregate rating is malformed or outside the 1-5 range',
      evidenceIds,
    });
  }
  if (distribution?.availability !== 'AVAILABLE' || !distribution.stars) {
    return createMetric({
      key: 'rating_distribution_consistency',
      label: 'Aggregate rating / distribution consistency',
      state: 'UNAVAILABLE',
      reason: distribution?.reason ?? 'rating_distribution evidence is malformed or unavailable',
      evidenceIds,
    });
  }

  const implied = impliedRatingRange(distribution);
  if (!implied) {
    return createMetric({
      key: 'rating_distribution_consistency',
      label: 'Aggregate rating / distribution consistency',
      state: 'UNAVAILABLE',
      reason: 'rating_distribution precision is insufficient to derive a feasible weighted-mean range',
      evidenceIds,
    });
  }

  // The observed marketplace aggregate is displayed to one decimal place.
  // Treat it as nearest-tenth rounding, so the latent value lies within ±0.05.
  const reportedRange = { min: round6(Math.max(1, rating - 0.05)), max: round6(Math.min(5, rating + 0.05)) };
  const impliedRange = { min: implied.min, max: implied.max };
  let minimumDeviation = 0;
  let direction = 'overlap';
  let status = 'consistent_with_rounding';
  let classification = 'consistent_with_rounding';

  if (implied.max < reportedRange.min) {
    minimumDeviation = round6(reportedRange.min - implied.max);
    direction = 'distribution_below_reported';
    status = 'outside_rounding_tolerance';
    classification = 'distribution_below_reported';
  } else if (implied.min > reportedRange.max) {
    minimumDeviation = round6(implied.min - reportedRange.max);
    direction = 'distribution_above_reported';
    status = 'outside_rounding_tolerance';
    classification = 'distribution_above_reported';
  } else if (!(implied.min >= reportedRange.min && implied.max <= reportedRange.max)) {
    return createMetric({
      key: 'rating_distribution_consistency',
      label: 'Aggregate rating / distribution consistency',
      state: 'UNAVAILABLE',
      reason: 'rounding intervals overlap but available precision cannot establish consistency or deviation',
      evidenceIds,
    });
  }

  return createMetric({
    key: 'rating_distribution_consistency',
    label: 'Aggregate rating / distribution consistency',
    state: 'AVAILABLE',
    value: {
      status,
      classification,
      minimumDeviation,
      direction,
      reportedRating: rating,
      reportedRange,
      impliedMeanRange: impliedRange,
      uncertaintyModel: {
        aggregateRating: 'nearest_0.1_star',
        distribution: implied.model,
      },
    },
    unit: 'rating_points',
    method: 'rating-distribution-consistency-v1: interval comparison under source rounding; no fraud or causation inference',
    evidenceIds,
  });
}

// Cross-checks two independent source-derived totals: the reported
// `review_count` and the number of reviews accounted for across the five
// star buckets of a COUNT-unit `rating_distribution` (its representedTotal).
// A percentage-unit distribution carries no countable total, so the check
// is UNAVAILABLE there. Pure arithmetic reconciliation: it reports only
// whether the two totals are equal and, if not, the signed integer gap —
// never a fraud, manipulation, authenticity, quality, or causation claim,
// and it does not decide which field is "correct".
function distributionCountCoverageMetric(evidence) {
  const countRow = evidence.get('review_count');
  const distributionRow = evidence.get('rating_distribution');
  const reviewCount = parseNormalizedValue(countRow);
  const distribution = parseNormalizedValue(distributionRow);
  const evidenceIds = [countRow, distributionRow].filter(Boolean).map((row) => row.id);
  const key = 'distribution_count_coverage';
  const labelText = 'Star-distribution review coverage';

  if (!countRow || !distributionRow) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'review_count and/or rating_distribution evidence is missing',
      evidenceIds,
    });
  }
  if (!Number.isInteger(reviewCount) || reviewCount < 0) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'review_count evidence is not a non-negative integer',
      evidenceIds,
    });
  }
  if (distribution?.availability !== 'AVAILABLE') {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: distribution?.reason ?? 'rating_distribution evidence is malformed or unavailable',
      evidenceIds,
    });
  }
  if (distribution.sourceUnit !== 'count') {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'rating_distribution is a percentage source and carries no countable review total',
      evidenceIds,
    });
  }
  const bucketTotal = distribution.representedTotal;
  if (!Number.isInteger(bucketTotal) || bucketTotal < 0) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'rating_distribution does not carry a non-negative integer represented total',
      evidenceIds,
    });
  }

  const difference = reviewCount - bucketTotal;
  const classification =
    difference === 0
      ? 'exact_match'
      : difference > 0
        ? 'review_count_exceeds_buckets'
        : 'buckets_exceed_review_count';

  return createMetric({
    key,
    label: labelText,
    state: 'AVAILABLE',
    value: { reviewCount, bucketTotal, difference, classification },
    unit: 'reviews',
    method:
      'distribution-count-coverage-v1: signed integer gap between review_count and the star-bucket represented total; no fraud, quality, or causation inference',
    evidenceIds,
  });
}

function priceObservationMetric(evidence) {
  const row = evidence.get('price');
  if (!row) {
    return createMetric({
      key: 'price_observation',
      label: 'Price observation',
      state: 'UNAVAILABLE',
      reason: 'no price evidence captured',
    });
  }
  const value = parseNormalizedValue(row);
  if (value === null || typeof value.amount !== 'number') {
    return createMetric({
      key: 'price_observation',
      label: 'Price observation',
      state: 'UNAVAILABLE',
      reason: 'price evidence present but not in an unambiguous numeric amount+currency form',
      evidenceIds: [row.id],
    });
  }
  return createMetric({
    key: 'price_observation',
    label: 'Price observation',
    state: 'AVAILABLE',
    value: { amount: value.amount, currency: value.currency },
    unit: value.currency,
    evidenceIds: [row.id],
  });
}

function discountRelationMetric(evidence) {
  const priceRow = evidence.get('price');
  const listPriceRow = evidence.get('list_price');
  const price = parseNormalizedValue(priceRow);
  const listPrice = parseNormalizedValue(listPriceRow);

  if (!priceRow || !listPriceRow || price === null || listPrice === null) {
    return createMetric({
      key: 'discount_relation',
      label: 'Discount vs list price',
      state: 'UNAVAILABLE',
      reason: 'price and/or list_price evidence missing or not in numeric amount+currency form',
    });
  }
  if (price.currency !== listPrice.currency) {
    return createMetric({
      key: 'discount_relation',
      label: 'Discount vs list price',
      state: 'UNAVAILABLE',
      reason: 'price and list_price are in different currencies',
      evidenceIds: [priceRow.id, listPriceRow.id],
    });
  }
  if (!(listPrice.amount > 0)) {
    return createMetric({
      key: 'discount_relation',
      label: 'Discount vs list price',
      state: 'UNAVAILABLE',
      reason: 'list_price is not a positive amount',
      evidenceIds: [priceRow.id, listPriceRow.id],
    });
  }
  const discountPct = Math.round(((listPrice.amount - price.amount) / listPrice.amount) * 10000) / 100;
  return createMetric({
    key: 'discount_relation',
    label: 'Discount vs list price',
    state: 'AVAILABLE',
    value: { discountPct, price: price.amount, listPrice: listPrice.amount, currency: price.currency },
    unit: 'percent',
    evidenceIds: [priceRow.id, listPriceRow.id],
  });
}

// Coherence check between the two independent price fields the source
// captured: is `price` at or below `list_price`? Pure arithmetic on the two
// numbers exactly as normalized — subtraction and a sign classification, no
// division. `price_exceeds_list_price` flags an internally inconsistent
// capture (an "impossible discount"); it is NOT a fraud, deceptive-pricing,
// MSRP-legitimacy, "good deal", or consumer-value claim, it makes no
// causation or seller-intent inference, it does not decide which of the two
// fields is the "correct" one, and it neither supersedes nor re-judges the
// separate `discount_relation` metric. A zero-amount price or list_price is
// taken at face value (only a negative amount is rejected as malformed).
// Rounding is to 2 decimals before classification, so a sub-cent gap is
// treated as equal.
function priceListPriceCoherenceMetric(evidence) {
  const priceRow = evidence.get('price');
  const listPriceRow = evidence.get('list_price');
  const price = parseNormalizedValue(priceRow);
  const listPrice = parseNormalizedValue(listPriceRow);
  const evidenceIds = [priceRow, listPriceRow].filter(Boolean).map((row) => row.id);
  const key = 'price_list_price_coherence';
  const labelText = 'Price vs list-price coherence';

  if (!priceRow || !listPriceRow) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'price and/or list_price evidence is missing',
      evidenceIds,
    });
  }
  const amountOf = (value) =>
    value !== null && typeof value === 'object' && typeof value.amount === 'number' && Number.isFinite(value.amount)
      ? value.amount
      : null;
  const priceAmount = amountOf(price);
  const listPriceAmount = amountOf(listPrice);
  if (priceAmount === null || listPriceAmount === null) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'price and/or list_price evidence is present but not a numeric amount+currency',
      evidenceIds,
    });
  }
  if (priceAmount < 0 || listPriceAmount < 0) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'price and/or list_price is a negative amount',
      evidenceIds,
    });
  }
  if (price.currency !== listPrice.currency) {
    return createMetric({
      key,
      label: labelText,
      state: 'UNAVAILABLE',
      reason: 'price and list_price are in different currencies',
      evidenceIds,
    });
  }

  const difference = round2(listPriceAmount - priceAmount);
  const classification =
    difference > 0
      ? 'price_below_list_price'
      : difference === 0
        ? 'price_equals_list_price'
        : 'price_exceeds_list_price';

  return createMetric({
    key,
    label: labelText,
    state: 'AVAILABLE',
    value: { priceAmount, listPriceAmount, difference, currency: price.currency, classification },
    unit: price.currency,
    method:
      'price-list-price-coherence-v1: signed list_price - price gap (rounded to 2 decimals) with a sign classification; observation only, no fraud/quality/pricing-strategy/causation inference',
    evidenceIds,
  });
}

// Category rank parsing policy. A rank is a positive safe integer, accepted as:
//   - a JSON number that is already a positive safe integer (128);
//   - a string of plain digits without a leading zero ("128", "#128");
//   - a string grouped in thousands with ONE separator used consistently,
//     either "," or "." ("#1,234", "1.234", "12,345,678"), optionally prefixed
//     by a single "#". Every group after the first is exactly three digits.
// Anything else is rejected (null) rather than coerced into a rank: decimals
// ("12.5", "1,234.5"), signs ("-5", "+5"), zero, leading zeros, mixed or
// malformed grouping ("1,23", "1.234,567"), spaces inside the number, exponents
// and values beyond Number.MAX_SAFE_INTEGER. Stripping every non-digit (the
// previous behaviour) turned "12.5" into 125 and "-5" into 5.
const RANK_PLAIN = /^#?([1-9]\d*)$/;
const RANK_GROUPED = /^#?([1-9]\d{0,2}(?:([,.])\d{3})(?:\2\d{3})*)$/;

export function parseCategoryRank(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const match = RANK_PLAIN.exec(text) ?? RANK_GROUPED.exec(text);
  if (!match) return null;
  const rank = Number(match[1].replace(/[,.]/g, ''));
  return Number.isSafeInteger(rank) && rank > 0 ? rank : null;
}

// Best Sellers Rank (BSR) from the source-reported category_rank evidence row.
// Pure observation: passes through the reported category and rank verbatim;
// lower numeric rank indicates better relative category standing at the time
// of observation. Makes no sales volume, revenue, demand, conversion, or
// product superiority claim. UNAVAILABLE when evidence is missing or contains
// no valid category and positive integer rank.
function categoryRankMetric(evidence) {
  const row = evidence.get('category_rank');
  if (!row) {
    return createMetric({
      key: 'category_rank',
      label: 'Best Sellers Rank',
      state: 'UNAVAILABLE',
      reason: 'no category_rank evidence captured',
    });
  }

  const rawValues = parseNormalizedValue(row);
  const entries = Array.isArray(rawValues)
    ? rawValues
    : rawValues && typeof rawValues === 'object'
      ? [rawValues]
      : [];

  const validRanks = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const cat =
      typeof entry.category === 'string'
        ? entry.category.trim()
        : typeof entry.categoryName === 'string'
          ? entry.categoryName.trim()
          : '';
    const rank = parseCategoryRank(entry.rank);
    if (cat.length > 0 && rank !== null) {
      validRanks.push({ category: cat, rank });
    }
  }

  if (validRanks.length === 0) {
    return createMetric({
      key: 'category_rank',
      label: 'Best Sellers Rank',
      state: 'UNAVAILABLE',
      reason: 'category_rank evidence contains no valid category and positive integer rank',
      evidenceIds: [row.id],
    });
  }

  const primary = validRanks[0];
  return createMetric({
    key: 'category_rank',
    label: 'Best Sellers Rank',
    state: 'AVAILABLE',
    value: {
      category: primary.category,
      rank: primary.rank,
      ranks: validRanks,
    },
    unit: primary.category,
    method:
      'category-rank-v1: source-reported Best Sellers Rank passed through verbatim; lower rank indicates better relative category standing; observation only, no sales volume or demand estimation',
    evidenceIds: [row.id],
  });
}

function dataCompletenessMetric(evidence) {
  const present = EXPECTED_EVIDENCE_TYPES.filter((t) => evidence.has(t));
  const missing = EXPECTED_EVIDENCE_TYPES.filter((t) => !evidence.has(t));
  const ratio = Math.round((present.length / EXPECTED_EVIDENCE_TYPES.length) * 100) / 100;
  return createMetric({
    key: 'data_completeness',
    label: 'Data completeness',
    state: 'AVAILABLE',
    value: { ratio, present, missing },
    method: `checklist of ${EXPECTED_EVIDENCE_TYPES.length} expected evidence types`,
    evidenceIds: present.map((t) => evidence.get(t).id),
  });
}

function sellerAvailabilityMetric(evidence) {
  const row = evidence.get('seller');
  if (!row) {
    return createMetric({
      key: 'seller_availability',
      label: 'Seller availability',
      state: 'UNAVAILABLE',
      reason: 'no seller evidence captured',
    });
  }
  const sellerName = parseNormalizedValue(row);
  if (typeof sellerName !== 'string' || sellerName === '') {
    return createMetric({
      key: 'seller_availability',
      label: 'Seller availability',
      state: 'UNAVAILABLE',
      reason: 'seller evidence present but no resolvable seller name',
      evidenceIds: [row.id],
    });
  }
  return createMetric({
    key: 'seller_availability',
    label: 'Seller availability',
    state: 'AVAILABLE',
    value: { sellerName },
    evidenceIds: [row.id],
  });
}

function ratingConsistencyMetric(evidence) {
  const ratingRow = evidence.get('rating');
  const countRow = evidence.get('review_count');
  const rating = parseNormalizedValue(ratingRow);
  const count = parseNormalizedValue(countRow);

  if (rating === null && count === null) {
    return createMetric({
      key: 'rating_review_consistency',
      label: 'Rating / review-count consistency',
      state: 'UNAVAILABLE',
      reason: 'neither rating nor review_count evidence captured',
    });
  }
  if ((rating !== null) !== (count !== null)) {
    return createMetric({
      key: 'rating_review_consistency',
      label: 'Rating / review-count consistency',
      state: 'AVAILABLE',
      value: {
        consistent: false,
        reason: rating !== null ? 'rating present without a review_count' : 'review_count present without a rating',
      },
      evidenceIds: [ratingRow, countRow].filter(Boolean).map((r) => r.id),
    });
  }
  if (rating < 0 || rating > 5) {
    return createMetric({
      key: 'rating_review_consistency',
      label: 'Rating / review-count consistency',
      state: 'AVAILABLE',
      value: { consistent: false, reason: 'rating outside the expected 0-5 range' },
      evidenceIds: [ratingRow.id],
    });
  }
  if (rating > 0 && count === 0) {
    return createMetric({
      key: 'rating_review_consistency',
      label: 'Rating / review-count consistency',
      state: 'AVAILABLE',
      value: { consistent: false, reason: 'non-zero rating with a zero review_count' },
      evidenceIds: [ratingRow.id, countRow.id],
    });
  }
  return createMetric({
    key: 'rating_review_consistency',
    label: 'Rating / review-count consistency',
    state: 'AVAILABLE',
    value: { consistent: true },
    evidenceIds: [ratingRow.id, countRow.id],
  });
}

function sourceFreshnessMetric(sourceObservedAt) {
  if (typeof sourceObservedAt !== 'string' || sourceObservedAt === '') {
    return createMetric({
      key: 'source_freshness',
      label: 'Source freshness',
      state: 'UNAVAILABLE',
      reason: 'original source observation time is unavailable; local recording time does not establish source freshness',
    });
  }
  const capturedMs = Date.parse(sourceObservedAt);
  if (Number.isNaN(capturedMs)) {
    return createMetric({
      key: 'source_freshness',
      label: 'Source freshness',
      state: 'UNAVAILABLE',
      reason: 'source observation timestamp is not parseable',
    });
  }
  const nowMs = Date.now();
  if (capturedMs > nowMs) {
    return createMetric({ key: 'source_freshness', label: 'Source freshness', state: 'UNAVAILABLE',
      reason: 'source observation timestamp is in the future' });
  }
  const ageHours = Math.round(((nowMs - capturedMs) / (1000 * 60 * 60)) * 100) / 100;
  const tier = ageHours <= FRESHNESS_THRESHOLD_HOURS ? 'fresh' : 'stale';
  return createMetric({
    key: 'source_freshness',
    label: 'Source freshness',
    state: 'AVAILABLE',
    value: { ageHours, tier, observedAt: sourceObservedAt },
    unit: 'hours',
    method: `threshold: <= ${FRESHNESS_THRESHOLD_HOURS}h fresh`,
  });
}

function evidenceConfidenceMetric(evidenceRows) {
  const scored = evidenceRows.filter((r) => typeof r.confidence === 'number');
  if (scored.length === 0) {
    return createMetric({
      key: 'evidence_confidence',
      label: 'Evidence confidence',
      state: 'UNAVAILABLE',
      reason: 'no evidence row in this snapshot carries an explicit confidence score',
    });
  }
  const averageConfidence = Math.round((scored.reduce((sum, r) => sum + r.confidence, 0) / scored.length) * 1000) / 1000;
  return createMetric({
    key: 'evidence_confidence',
    label: 'Evidence confidence',
    state: 'AVAILABLE',
    value: { averageConfidence, scoredCount: scored.length, totalCount: evidenceRows.length },
    evidenceIds: scored.map((r) => r.id),
  });
}

function metricByKey(metrics, key) {
  return metrics.find((m) => m.key === key);
}

function deriveFindingsAndWarnings(metrics) {
  const findings = [];
  const warnings = [];

  const completeness = metricByKey(metrics, 'data_completeness');
  if (completeness.value.ratio < 0.5 && completeness.evidenceIds.length > 0) {
    warnings.push(
      `sparse product data: only ${Math.round(completeness.value.ratio * 100)}% of expected evidence types present`
    );
    findings.push(
      createFindingDraft({
        findingType: 'sparse_data_warning',
        claim: `Only ${completeness.value.present.length}/${EXPECTED_EVIDENCE_TYPES.length} expected evidence fields were captured (missing: ${completeness.value.missing.join(', ') || 'none'}).`,
        importance: 'MEDIUM',
        method: `${ANALYZER_ID}:data_completeness`,
        evidenceIds: completeness.evidenceIds,
      })
    );
  }

  const reviewVolume = metricByKey(metrics, 'review_volume');
  if (reviewVolume.state === 'AVAILABLE' && reviewVolume.value.tier === 'very_low') {
    findings.push(
      createFindingDraft({
        findingType: 'sparse_review_volume_warning',
        claim: `Review volume is very low (${reviewVolume.value.count} reviews) — this listing's rating may not yet be statistically stable.`,
        importance: 'MEDIUM',
        method: `${ANALYZER_ID}:review_volume`,
        evidenceIds: reviewVolume.evidenceIds,
      })
    );
  }

  const satisfaction = metricByKey(metrics, 'customer_satisfaction');
  if (
    satisfaction.state === 'AVAILABLE' &&
    satisfaction.evidenceIds.length > 0 &&
    (satisfaction.value.tier === 'weak' || satisfaction.value.tier === 'poor')
  ) {
    findings.push(
      createFindingDraft({
        findingType: 'weak_customer_satisfaction',
        claim: `Customer satisfaction signal is ${satisfaction.value.tier}: ${Math.round(satisfaction.value.satisfiedShare * 100)}% of ratings are 4-5 stars and ${Math.round(satisfaction.value.dissatisfiedShare * 100)}% are 1-2 stars.`,
        importance: 'MEDIUM',
        method: `${ANALYZER_ID}:customer_satisfaction`,
        evidenceIds: satisfaction.evidenceIds,
      })
    );
  }

  const discount = metricByKey(metrics, 'discount_relation');
  if (discount.state === 'AVAILABLE' && discount.value.discountPct >= 10) {
    findings.push(
      createFindingDraft({
        findingType: 'notable_discount',
        claim: `Listing is priced ${discount.value.discountPct}% below its list price (${discount.value.price} vs ${discount.value.listPrice} ${discount.value.currency}).`,
        importance: 'LOW',
        method: `${ANALYZER_ID}:discount_relation`,
        evidenceIds: discount.evidenceIds,
      })
    );
  }

  const ratingConsistency = metricByKey(metrics, 'rating_review_consistency');
  if (
    ratingConsistency.state === 'AVAILABLE' &&
    ratingConsistency.value.consistent === false &&
    ratingConsistency.evidenceIds.length > 0
  ) {
    findings.push(
      createFindingDraft({
        findingType: 'rating_review_count_inconsistency',
        claim: `Rating and review_count evidence are inconsistent: ${ratingConsistency.value.reason}.`,
        importance: 'HIGH',
        method: `${ANALYZER_ID}:rating_review_consistency`,
        evidenceIds: ratingConsistency.evidenceIds,
      })
    );
  }

  const freshness = metricByKey(metrics, 'source_freshness');
  if (freshness.state === 'AVAILABLE' && freshness.value.tier === 'stale') {
    warnings.push(`source snapshot is stale: ${freshness.value.ageHours}h old (threshold ${FRESHNESS_THRESHOLD_HOURS}h)`);
  } else if (freshness.state === 'UNAVAILABLE') {
    warnings.push(`source freshness unknown: ${freshness.reason}`);
  }

  const confidence = metricByKey(metrics, 'evidence_confidence');
  if (confidence.state === 'UNAVAILABLE') {
    warnings.push(`evidence confidence unknown: ${confidence.reason}`);
  }

  return { findings, warnings };
}


function getOperationalSalesRows(evidenceRows) {
  const rows = evidenceRows.filter(r => r.evidence_type === 'operational_sales');
  return rows.map(row => ({ row, value: parseNormalizedValue(row) })).filter(x => x.value);
}

// Every operational_sales evidence id this analysis considered — the
// operational metrics below always cite all of them, in every state, so a
// persisted analysis records exactly which operational evidence it was
// computed over (used to detect a stale saved analysis after a local import).
export const OPERATIONAL_METRIC_KEYS = ['units_sold', 'gross_revenue', 'return_rate'];

export function operationalEvidenceIdsOf(metrics) {
  return evidenceIdsCitedBy(metrics, OPERATIONAL_METRIC_KEYS);
}

// Locally imported (non-snapshot) evidence that analysis consumes. Each type's
// metrics cite every row of that type in every state, so the ids a saved
// analysis cites are exactly the local evidence set it was computed over.
export const LOCAL_EVIDENCE_METRIC_KEYS = Object.freeze({
  operational_sales: OPERATIONAL_METRIC_KEYS,
  storefront_funnel: STOREFRONT_FUNNEL_METRIC_KEYS,
});

export function localEvidenceIdsOf(metrics, evidenceType) {
  return evidenceIdsCitedBy(metrics, LOCAL_EVIDENCE_METRIC_KEYS[evidenceType]);
}

function evidenceIdsCitedBy(metrics, keys) {
  const ids = new Set();
  for (const m of metrics ?? []) {
    if (keys.includes(m.key)) (m.evidenceIds ?? []).forEach((id) => ids.add(id));
  }
  return [...ids].sort();
}

function operationalSourceKey(row) {
  return `${row.source_type ?? ''}|${row.source_reference ?? ''}`;
}

// Periods are half-open [start, end).
function periodsOverlap(a, b) {
  const aStart = Date.parse(a.periodStart);
  const aEnd = Date.parse(a.periodEnd);
  const bStart = Date.parse(b.periodStart);
  const bEnd = Date.parse(b.periodEnd);
  return aStart < bEnd && bStart < aEnd;
}

// Several sources describing the same product are not additive sales: two
// sources may report the same commercial reality. Commercial aggregation is
// only performed over ONE source's series; with more than one source the
// operational metrics are UNAVAILABLE (never summed, never picked by
// insertion order) until a single source is selected.
function operationalSourceAmbiguity(sales) {
  const bySource = new Map();
  for (const entry of sales) {
    const key = operationalSourceKey(entry.row);
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push(entry);
  }
  if (bySource.size <= 1) return null;
  const groups = [...bySource.values()];
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      if (groups[i].some((a) => groups[j].some((b) => periodsOverlap(a.value, b.value)))) {
        return `MULTIPLE_OVERLAPPING_OPERATIONAL_SOURCES: ${bySource.size} operational sources report overlapping periods; they may describe the same sales and are not aggregated`;
      }
    }
  }
  return `MULTIPLE_OPERATIONAL_SOURCES: ${bySource.size} operational sources cover this product; their series are not assumed comparable and are not aggregated`;
}

function unitsSoldMetric(evidenceRows) {
  const sales = getOperationalSalesRows(evidenceRows);
  if (sales.length === 0) {
    return createMetric({
      key: 'units_sold',
      label: 'Units sold',
      state: 'UNAVAILABLE',
      reason: 'no operational_sales evidence captured',
    });
  }

  const ambiguity = operationalSourceAmbiguity(sales);
  if (ambiguity) {
    return createMetric({
      key: 'units_sold',
      label: 'Units sold',
      state: 'UNAVAILABLE',
      reason: ambiguity,
      evidenceIds: sales.map(x => x.row.id),
    });
  }

  let total = 0;
  let hasValid = false;

  for (const { row, value } of sales) {
    if (typeof value.unitsSold === 'number' && value.unitsSold >= 0) {
      total += value.unitsSold;
      hasValid = true;
    }
  }

  if (!hasValid) {
    return createMetric({
      key: 'units_sold',
      label: 'Units sold',
      state: 'UNAVAILABLE',
      reason: 'operational_sales evidence present but lacks valid unitsSold',
      evidenceIds: sales.map(x => x.row.id),
    });
  }

  return createMetric({
    key: 'units_sold',
    label: 'Units sold',
    state: 'AVAILABLE',
    value: { count: total },
    unit: 'units',
    method: 'operational-sales-v1: sum of unitsSold across captured periods',
    evidenceIds: sales.map(x => x.row.id),
  });
}

function grossRevenueMetric(evidenceRows) {
  const sales = getOperationalSalesRows(evidenceRows);
  if (sales.length === 0) {
    return createMetric({
      key: 'gross_revenue',
      label: 'Gross revenue',
      state: 'UNAVAILABLE',
      reason: 'no operational_sales evidence captured',
    });
  }

  const ambiguity = operationalSourceAmbiguity(sales);
  if (ambiguity) {
    return createMetric({
      key: 'gross_revenue',
      label: 'Gross revenue',
      state: 'UNAVAILABLE',
      reason: ambiguity,
      evidenceIds: sales.map(x => x.row.id),
    });
  }

  let totalAmount = 0;
  let currency = null;
  let hasValid = false;
  let currencyMismatch = false;

  for (const { row, value } of sales) {
    if (value.grossRevenue && typeof value.grossRevenue.amount === 'number' && value.grossRevenue.currency) {
      if (currency === null) {
        currency = value.grossRevenue.currency;
      } else if (currency !== value.grossRevenue.currency) {
        currencyMismatch = true;
      }
      totalAmount += value.grossRevenue.amount;
      hasValid = true;
    }
  }

  if (currencyMismatch) {
    return createMetric({
      key: 'gross_revenue',
      label: 'Gross revenue',
      state: 'UNAVAILABLE',
      reason: 'CURRENCY_MISMATCH: multiple currencies detected across operational_sales evidence, cannot aggregate',
      evidenceIds: sales.map(x => x.row.id),
    });
  }

  if (!hasValid) {
    return createMetric({
      key: 'gross_revenue',
      label: 'Gross revenue',
      state: 'UNAVAILABLE',
      reason: 'operational_sales evidence present but lacks valid grossRevenue',
      evidenceIds: sales.map(x => x.row.id),
    });
  }

  return createMetric({
    key: 'gross_revenue',
    label: 'Gross revenue',
    state: 'AVAILABLE',
    value: { amount: totalAmount, currency: currency },
    unit: currency,
    method: 'operational-sales-v1: sum of grossRevenue across captured periods',
    evidenceIds: sales.map(x => x.row.id),
  });
}

function returnRateMetric(evidenceRows) {
  const sales = getOperationalSalesRows(evidenceRows);
  if (sales.length === 0) {
    return createMetric({
      key: 'return_rate',
      label: 'Return rate',
      state: 'UNAVAILABLE',
      reason: 'no operational_sales evidence captured',
    });
  }

  const ambiguity = operationalSourceAmbiguity(sales);
  if (ambiguity) {
    return createMetric({
      key: 'return_rate',
      label: 'Return rate',
      state: 'UNAVAILABLE',
      reason: ambiguity,
      evidenceIds: sales.map(x => x.row.id),
    });
  }

  let totalUnitsSold = 0;
  let totalReturns = 0;
  let hasValidReturns = false;
  let hasValidUnits = false;
  let missingReturns = false;

  for (const { row, value } of sales) {
    let units = 0;
    if (typeof value.unitsSold === 'number' && value.unitsSold >= 0) {
      units = value.unitsSold;
      totalUnitsSold += units;
      hasValidUnits = true;
    }
    
    if (typeof value.returnUnits === 'number' && value.returnUnits >= 0) {
      totalReturns += value.returnUnits;
      hasValidReturns = true;
    } else {
      if (units > 0) {
        missingReturns = true;
      }
    }
  }

  if (!hasValidUnits || totalUnitsSold === 0) {
    return createMetric({
      key: 'return_rate',
      label: 'Return rate',
      state: 'UNAVAILABLE',
      reason: 'return rate requires non-zero aggregated unitsSold',
      evidenceIds: sales.map(x => x.row.id),
    });
  }

  if (missingReturns) {
    return createMetric({
      key: 'return_rate',
      label: 'Return rate',
      state: 'UNAVAILABLE',
      reason: 'return rate requires returnUnits to be known for all periods with sales',
      evidenceIds: sales.map(x => x.row.id),
    });
  }

  const rate = Math.round((totalReturns / totalUnitsSold) * 10000) / 100;
  return createMetric({
    key: 'return_rate',
    label: 'Return rate',
    state: 'AVAILABLE',
    value: { ratio: rate, returns: totalReturns, sales: totalUnitsSold },
    unit: 'percent',
    method: 'operational-sales-v1: total returns / total sales',
    evidenceIds: sales.map(x => x.row.id),
  });
}

// evidenceRows: the Evidence rows produced by THIS acquisition (already
// persisted, so each carries a real id) — not full historical evidence.
// sourceObservedAt: original source observation time, when known. A local
// snapshot recording/import time is not evidence of marketplace freshness.
export function analyzeListingSnapshot({ evidence: evidenceRows, sourceObservedAt = null }) {
  if (!Array.isArray(evidenceRows)) {
    throw new Error('analyzeListingSnapshot requires an evidence array');
  }
  const evidence = indexByType(evidenceRows);

  // Optional first-party families are omitted when not applicable (no
  // evidence of the family) — registered != applicable.
  const metrics = applicableMetrics([
    ratingQualityMetric(evidence),
    reviewVolumeMetric(evidence),
    answeredQuestionCountMetric(evidence),
    ratingPolarizationMetric(evidence),
    customerSatisfactionMetric(evidence),
    ratingDistributionConsistencyMetric(evidence),
    distributionCountCoverageMetric(evidence),
    priceObservationMetric(evidence),
    discountRelationMetric(evidence),
    priceListPriceCoherenceMetric(evidence),
    categoryRankMetric(evidence),
    dataCompletenessMetric(evidence),
    sellerAvailabilityMetric(evidence),
    ratingConsistencyMetric(evidence),
    sourceFreshnessMetric(sourceObservedAt),
    evidenceConfidenceMetric(evidenceRows),
      unitsSoldMetric(evidenceRows),
      grossRevenueMetric(evidenceRows),
      returnRateMetric(evidenceRows),
    ...deriveStorefrontFunnelMetrics(evidenceRows),
  ]);

  const { findings, warnings } = deriveFindingsAndWarnings(metrics);

  return { metrics, findings, warnings };
}
