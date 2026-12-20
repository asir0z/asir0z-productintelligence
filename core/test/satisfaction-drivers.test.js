import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeStarsBreakdown } from '../src/connectors/amazon/amazon-normalizer.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';
import { assessSatisfactionDrivers, SATISFACTION_DRIVERS_ID } from '../src/analysis/satisfaction-drivers.js';

const percentage = (one, two, three, four, five) =>
  normalizeStarsBreakdown({ '1star': one, '2star': two, '3star': three, '4star': four, '5star': five });

// A persisted-analysis-shaped row whose customer_satisfaction carries the
// bucket shares for the given distribution.
function analysisRow(hours, { rating = 4.4, distribution, satisfaction = true, sourceHours = hours } = {}) {
  const evidence = [
    { id: `r-${hours}`, evidence_type: 'rating', normalized_value: JSON.stringify(rating), confidence: null },
  ];
  if (satisfaction) {
    evidence.push({
      id: `d-${hours}`,
      evidence_type: 'rating_distribution',
      normalized_value: JSON.stringify(distribution),
      confidence: null,
    });
  }
  return {
    generated_at: new Date(Date.parse('2026-09-01T00:00:00Z') + hours * 3600_000).toISOString(),
    metrics_json: JSON.stringify(analyzeListingSnapshot({
      evidence,
      sourceObservedAt: new Date(Date.parse('2026-08-01T00:00:00Z') + sourceHours * 3600_000).toISOString(),
    }).metrics),
  };
}

const bucket = (drivers, star) => drivers.buckets.find((b) => b.star === star);

// --- guards --------------------------------------------------------------

test('SATISFACTION_DRIVERS_ID is a stable, versioned identifier', () => {
  assert.equal(SATISFACTION_DRIVERS_ID, 'satisfaction-drivers-v1');
});

test('throws when analyses is not an array', () => {
  assert.throws(() => assessSatisfactionDrivers({}), /requires an analyses array/);
});

test('fewer than two observations with usable bucket shares => null', () => {
  assert.equal(assessSatisfactionDrivers({ analyses: [] }), null);
  assert.equal(
    assessSatisfactionDrivers({ analyses: [analysisRow(0, { distribution: percentage(4, 5, 9, 20, 62) })] }),
    null
  );
  // customer_satisfaction UNAVAILABLE in one of the two (no distribution) => still < 2 usable.
  assert.equal(
    assessSatisfactionDrivers({
      analyses: [
        analysisRow(0, { distribution: percentage(4, 5, 9, 20, 62) }),
        analysisRow(24, { satisfaction: false }),
      ],
    }),
    null
  );
});

test('shared or unknown source observation times cannot produce satisfaction drivers', () => {
  const first = analysisRow(0, { distribution: percentage(4, 5, 9, 20, 62) });
  const second = analysisRow(24, { distribution: percentage(3, 4, 7, 16, 70) });
  const parsed = JSON.parse(second.metrics_json);
  parsed.find((metric) => metric.key === 'source_freshness').value.observedAt =
    JSON.parse(first.metrics_json).find((metric) => metric.key === 'source_freshness').value.observedAt;
  second.metrics_json = JSON.stringify(parsed);
  assert.equal(assessSatisfactionDrivers({ analyses: [first, second] }), null);

  const unknown = analysisRow(48, { distribution: percentage(2, 3, 7, 16, 72) });
  unknown.metrics_json = JSON.stringify(
    JSON.parse(unknown.metrics_json).filter((metric) => metric.key !== 'source_freshness'),
  );
  assert.equal(assessSatisfactionDrivers({ analyses: [first, unknown] }), null);
});

test('reversed source observation times cannot produce satisfaction drivers', () => {
  const analyses = [
    analysisRow(0, { sourceHours: 24, distribution: percentage(4, 5, 9, 20, 62) }),
    analysisRow(24, { sourceHours: 0, distribution: percentage(3, 4, 7, 16, 70) }),
  ];
  assert.equal(assessSatisfactionDrivers({ analyses }), null);
});

// --- the per-bucket delta ------------------------------------------------

test('reports every star bucket first -> last with a signed delta and a materiality flag', () => {
  const d = assessSatisfactionDrivers({
    analyses: [
      analysisRow(0, { rating: 4.4, distribution: percentage(4, 5, 9, 20, 62) }), // s1 .04 ... s5 .62
      analysisRow(48, { rating: 4.6, distribution: percentage(3, 4, 7, 16, 70) }), // s1 .03 ... s5 .70
    ],
  });
  assert.equal(d.driversId, 'satisfaction-drivers-v1');
  assert.equal(d.observations, 2);
  assert.equal(d.buckets.length, 5);

  assert.equal(bucket(d, 1).from, 0.04);
  assert.equal(bucket(d, 1).to, 0.03);
  assert.equal(bucket(d, 1).delta, -0.01);
  assert.equal(bucket(d, 1).material, false); // 1 pt < 2 pt gate

  assert.equal(bucket(d, 5).from, 0.62);
  assert.equal(bucket(d, 5).to, 0.7);
  assert.equal(bucket(d, 5).delta, 0.08);
  assert.equal(bucket(d, 5).material, true);
  assert.equal(bucket(d, 5).direction, 'up');
  assert.equal(bucket(d, 5).effect, 'favorable'); // more 5-star is good for a buyer

  assert.equal(bucket(d, 4).delta, -0.04);
  assert.equal(bucket(d, 4).effect, 'unfavorable'); // fewer 4-star is bad
  assert.equal(bucket(d, 3).delta, -0.02);
  assert.equal(bucket(d, 3).effect, 'neutral'); // the 3-star bucket is never favorable/unfavorable

  // headline = the biggest material mover.
  assert.deepEqual(d.headline, { star: 5, delta: 0.08, direction: 'up', effect: 'favorable' });
  assert.match(d.rationale, /the 5-star share grew 62% → 70% \(\+8 pts\)/);
});

test('effect signs: a growing bottom bucket is unfavorable, a shrinking one is favorable', () => {
  const d = assessSatisfactionDrivers({
    analyses: [
      analysisRow(0, { rating: 3.0, distribution: percentage(10, 15, 20, 25, 30) }),
      analysisRow(24, { rating: 2.6, distribution: percentage(20, 10, 20, 30, 20) }), // s1 +.10, s2 -.05, s5 -.10
    ],
  });
  assert.equal(bucket(d, 1).effect, 'unfavorable'); // 1-star grew
  assert.equal(bucket(d, 2).effect, 'favorable'); // 2-star shrank
  assert.equal(bucket(d, 5).effect, 'unfavorable'); // 5-star shrank
});

test('no bucket moved by the material gate => headline null, an honest "nothing moved" line', () => {
  const d = assessSatisfactionDrivers({
    analyses: [
      analysisRow(0, { distribution: percentage(4, 5, 9, 20, 62) }),
      analysisRow(24, { distribution: percentage(5, 4, 10, 19, 62) }), // every bucket within 1 pt
    ],
  });
  assert.equal(d.headline, null);
  assert.match(d.rationale, /No individual star bucket shifted by 2 points or more across 2 analyses/);
});

test('uses the FIRST and LAST usable observation; a gap in the middle is skipped, not fatal', () => {
  const d = assessSatisfactionDrivers({
    analyses: [
      analysisRow(0, { distribution: percentage(4, 5, 9, 20, 62) }),
      analysisRow(24, { satisfaction: false }), // UNAVAILABLE — skipped
      analysisRow(48, { distribution: percentage(3, 4, 7, 16, 70) }),
    ],
  });
  assert.equal(d.observations, 2);
  assert.equal(d.from.shares[5], 0.62);
  assert.equal(d.to.shares[5], 0.7);
  assert.ok(d.from.at < d.to.at);
});

test('same analyses in, same drivers out (deterministic)', () => {
  const analyses = [
    analysisRow(0, { distribution: percentage(4, 5, 9, 20, 62) }),
    analysisRow(48, { distribution: percentage(3, 4, 7, 16, 70) }),
  ];
  assert.deepEqual(assessSatisfactionDrivers({ analyses }), assessSatisfactionDrivers({ analyses }));
});
