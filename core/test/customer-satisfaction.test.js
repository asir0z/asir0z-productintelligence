import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeStarsBreakdown } from '../src/connectors/amazon/amazon-normalizer.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';
import { buildMetricHistory } from '../src/analysis/metric-history.js';
import { diffAnalyses } from '../src/analysis/analysis-diff.js';
import { compareAnalyses } from '../src/analysis/history-analyzer.js';

// percentage(one..five) mirrors the source's 1star..5star ordering.
const percentage = (one, two, three, four, five) =>
  normalizeStarsBreakdown({ '1star': one, '2star': two, '3star': three, '4star': four, '5star': five });

function build({
  rating = 4.6,
  reviewCount = 402,
  distribution = percentage(3, 4, 7, 16, 70),
  includeRating = true,
  includeDistribution = true,
  includeCount = true,
  extraEvidence = [],
} = {}) {
  const evidence = [...extraEvidence];
  if (includeRating && rating !== null) {
    evidence.push({ id: 'e-rating', evidence_type: 'rating', normalized_value: JSON.stringify(rating), confidence: null });
  }
  if (includeDistribution) {
    evidence.push({
      id: 'e-dist',
      evidence_type: 'rating_distribution',
      normalized_value: JSON.stringify(distribution),
      confidence: null,
    });
  }
  if (includeCount) {
    evidence.push({ id: 'e-count', evidence_type: 'review_count', normalized_value: JSON.stringify(reviewCount), confidence: null });
  }
  return analyzeListingSnapshot({ evidence });
}

const satisfaction = (opts) => build(opts).metrics.find((m) => m.key === 'customer_satisfaction');

// --- unavailable, never guessed --------------------------------------------

test('no aggregate rating evidence => UNAVAILABLE', () => {
  const m = satisfaction({ includeRating: false });
  assert.equal(m.state, 'UNAVAILABLE');
  assert.match(m.reason, /no usable aggregate star rating/);
});

test('a malformed / out-of-range rating => UNAVAILABLE, never coerced', () => {
  assert.equal(satisfaction({ rating: 'N/A' }).state, 'UNAVAILABLE');
  assert.equal(satisfaction({ rating: 7 }).state, 'UNAVAILABLE');
  assert.equal(satisfaction({ rating: 0 }).state, 'UNAVAILABLE');
});

test('rating present but no rating_distribution => UNAVAILABLE with a split-specific reason', () => {
  const m = satisfaction({ includeDistribution: false });
  assert.equal(m.state, 'UNAVAILABLE');
  assert.match(m.reason, /no rating_distribution evidence to derive a satisfied \/ dissatisfied split/);
  assert.deepEqual(m.evidenceIds, ['e-rating', 'e-count']);
});

test('a malformed distribution surfaces its own reason, not a satisfaction number', () => {
  const m = satisfaction({ distribution: normalizeStarsBreakdown({ nope: true }) });
  assert.equal(m.state, 'UNAVAILABLE');
  assert.match(m.reason, /five star buckets/);
});

// --- available: the satisfied / dissatisfied split ------------------------

test('strong: overwhelmingly 4-5 star, almost no 1-2 star, high aggregate', () => {
  const m = satisfaction({ rating: 4.6, reviewCount: 402, distribution: percentage(3, 4, 7, 16, 70) });
  assert.equal(m.state, 'AVAILABLE');
  assert.equal(m.value.satisfiedShare, 0.86);
  assert.equal(m.value.dissatisfiedShare, 0.07);
  assert.equal(m.value.neutralShare, 0.07);
  assert.equal(m.value.netSatisfaction, 0.79);
  assert.equal(m.value.tier, 'strong');
  assert.equal(m.value.evidenceStrength, 'high');
  assert.deepEqual(m.evidenceIds, ['e-rating', 'e-dist', 'e-count']);
});

test('solid: mostly positive with a small dissatisfied tail', () => {
  const m = satisfaction({ rating: 4.4, reviewCount: 246, distribution: percentage(4, 5, 9, 20, 62) });
  assert.equal(m.value.tier, 'solid');
  assert.equal(m.value.satisfiedShare, 0.82);
  assert.equal(m.value.dissatisfiedShare, 0.09);
});

test('mixed / weak / poor track the satisfied share down through the rational thresholds', () => {
  assert.equal(satisfaction({ rating: 3.6, distribution: percentage(10, 15, 15, 20, 40) }).value.tier, 'mixed');
  assert.equal(satisfaction({ rating: 3.0, distribution: percentage(20, 20, 25, 15, 20) }).value.tier, 'weak');
  assert.equal(satisfaction({ rating: 2.2, distribution: percentage(40, 25, 15, 10, 10) }).value.tier, 'poor');
});

test('review_count only qualifies confidence; its absence is "unknown", never a guess', () => {
  assert.equal(satisfaction({ includeCount: false }).value.evidenceStrength, 'unknown');
  assert.equal(satisfaction({ includeCount: false }).value.reviewCount, null);
  assert.equal(satisfaction({ reviewCount: 12 }).value.evidenceStrength, 'low');
  assert.equal(satisfaction({ reviewCount: 120 }).value.evidenceStrength, 'moderate');
});

test('the provider AI review summary is never an input to the deterministic split', () => {
  const withSummary = satisfaction({
    extraEvidence: [
      {
        id: 'e-sum',
        evidence_type: 'provider_review_summary',
        normalized_value: JSON.stringify({ text: 'customers hate it', themeCount: 9 }),
        confidence: null,
      },
    ],
  });
  const without = satisfaction();
  assert.deepEqual(withSummary.value, without.value);
  assert.ok(!withSummary.evidenceIds.includes('e-sum'));
});

test('same evidence in, same value out (deterministic)', () => {
  assert.deepEqual(satisfaction().value, satisfaction().value);
});

// --- findings ------------------------------------------------------------

test('a weak or poor tier emits one MEDIUM finding that cites the rating + distribution evidence', () => {
  const { findings } = build({ rating: 2.2, distribution: percentage(40, 25, 15, 10, 10) });
  const finding = findings.find((f) => f.findingType === 'weak_customer_satisfaction');
  assert.ok(finding);
  assert.equal(finding.importance, 'MEDIUM');
  assert.match(finding.claim, /Customer satisfaction signal is poor/);
  assert.ok(finding.evidenceIds.includes('e-rating') && finding.evidenceIds.includes('e-dist'));
});

test('a strong or solid tier emits no satisfaction finding', () => {
  const { findings } = build({ rating: 4.6, distribution: percentage(3, 4, 7, 16, 70) });
  assert.equal(findings.some((f) => f.findingType === 'weak_customer_satisfaction'), false);
});

// --- history / diff / classified change (the metric flows through all three) ---

function analysisAt(hours, opts) {
  return {
    id: `a-${hours}`,
    generated_at: new Date(Date.parse('2026-09-01T00:00:00Z') + hours * 3600_000).toISOString(),
    metrics_json: JSON.stringify(build(opts).metrics),
  };
}

test('customer_satisfaction is a tracked whole-trajectory series and a tier timeline', () => {
  const history = buildMetricHistory({
    analyses: [
      analysisAt(0, { rating: 4.4, distribution: percentage(4, 5, 9, 20, 62) }), // solid, 0.82
      analysisAt(24, { rating: 4.1, distribution: percentage(5, 6, 12, 22, 55) }), // solid, 0.77
      analysisAt(48, { rating: 4.6, distribution: percentage(3, 4, 7, 16, 70) }), // strong, 0.86
    ],
  });
  assert.ok(history.trackedMetricKeys.includes('customer_satisfaction'));
  const series = history.metrics.find((m) => m.key === 'customer_satisfaction');
  assert.deepEqual(series.points.map((p) => p.value), [0.82, 0.77, 0.86]);
  assert.equal(series.first, 0.82);
  assert.equal(series.last, 0.86);
  assert.equal(series.trend, 'fluctuating');

  const tierTimeline = history.categorical.find((c) => c.key === 'customer_satisfaction');
  assert.deepEqual(tierTimeline.timeline.map((p) => p.value), ['solid', 'strong']);
});

test('a tier move shows up in both the deterministic diff and the classified-change comparator', () => {
  const previous = { metrics: build({ rating: 4.1, reviewCount: 300, distribution: percentage(5, 6, 12, 22, 55) }).metrics };
  const current = { metrics: build({ rating: 4.6, reviewCount: 402, distribution: percentage(3, 4, 7, 16, 70) }).metrics };

  const diff = diffAnalyses({ previous, current }).find((c) => c.key === 'customer_satisfaction');
  assert.ok(diff);
  assert.match(diff.note ?? '', /tier solid → strong/);

  const classified = compareAnalyses({
    current: { analysisId: 'a2', generatedAt: 't2', metrics: current.metrics },
    previous: { analysisId: 'a1', generatedAt: 't1', metrics: previous.metrics },
  }).changes.find((c) => c.key === 'customer_satisfaction');
  assert.ok(classified);
  assert.equal(classified.direction, 'up');
  assert.equal(classified.favorable, true);
});
