import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildMetricHistory } from '../src/analysis/metric-history.js';

// BSR (category_rank) history across category transitions. A rank is only
// meaningful inside one category: the series summary (first/last/netChange/
// trend) must describe the CURRENT contiguous same-category segment, never a
// delta chained across categories, and never a stale category's last value.

let seq = 0;
function bsr(category, rank, extra = {}) {
  return {
    key: 'category_rank',
    label: 'Best Sellers Rank',
    state: 'AVAILABLE',
    value: { category, rank, ranks: [{ category, rank }], ...extra },
    unit: category,
    evidenceIds: ['e'],
  };
}
const unavailable = () => ({ key: 'category_rank', label: 'Best Sellers Rank', state: 'UNAVAILABLE', value: null, reason: 'no category_rank evidence captured', evidenceIds: [] });
function analyses(...metrics) {
  return metrics.map((m, i) => ({
    analysisId: `a${++seq}`,
    generatedAt: new Date(Date.UTC(2026, 9, 13, 0, i)).toISOString(),
    metrics: m ? [m] : [],
  }));
}
function series(...metrics) {
  const history = buildMetricHistory({ analyses: analyses(...metrics) });
  return history?.metrics.find((s) => s.key === 'category_rank') ?? null;
}

test('category change at the last point: last is the current observation, no delta/trend claim', () => {
  const s = series(bsr('Mugs', 128), bsr('Mugs', 128), bsr('Teapots', 60));
  assert.equal(s.last, 60);
  assert.equal(s.unit, 'Teapots');
  assert.equal(s.observations, 1);
  assert.equal(s.netChange, null);
  assert.equal(s.trend, 'insufficient_data');
  assert.deepEqual(s.points.map((p) => [p.value, p.unit, p.comparable]), [[128, 'Mugs', false], [128, 'Mugs', false], [60, 'Teapots', true]]);
  assert.equal(s.unitTransitions.length, 1);
  assert.deepEqual([s.unitTransitions[0].fromUnit, s.unitTransitions[0].toUnit], ['Mugs', 'Teapots']);
});

test('same category regression 128 -> 141 is unchanged: increasing, +13 (+10.16%)', () => {
  const s = series(bsr('Mugs', 128), bsr('Mugs', 141));
  assert.equal(s.trend, 'increasing');
  assert.deepEqual(s.netChange, { abs: 13, pct: 10.16, direction: 'up' });
  assert.deepEqual([s.first, s.last, s.unit], [128, 141, 'Mugs']);
  assert.deepEqual(s.unitTransitions, []);
});

test('same category improvement 141 -> 94 is unchanged: decreasing, -47 (-33.33%)', () => {
  const s = series(bsr('Mugs', 141), bsr('Mugs', 94));
  assert.equal(s.trend, 'decreasing');
  assert.deepEqual(s.netChange, { abs: -47, pct: -33.33, direction: 'down' });
});

test('same category stable 128 -> 128 is flat with net 0', () => {
  const s = series(bsr('Mugs', 128), bsr('Mugs', 128));
  assert.equal(s.trend, 'flat');
  assert.deepEqual(s.netChange, { abs: 0, pct: 0, direction: 'flat' });
  assert.ok(s.points.every((p) => p.comparable));
});

test('category change then more observations in the new category: compares only within the new segment', () => {
  const s = series(bsr('Mugs', 128), bsr('Teapots', 60), bsr('Teapots', 55));
  assert.deepEqual([s.first, s.last, s.unit, s.observations], [60, 55, 'Teapots', 2]);
  assert.equal(s.trend, 'decreasing');
  assert.deepEqual(s.netChange, { abs: -5, pct: -8.33, direction: 'down' });
  assert.deepEqual(s.points.map((p) => p.comparable), [false, true, true]);
});

test('returning to an earlier category does not chain across the interruption', () => {
  const s = series(bsr('Mugs', 128), bsr('Teapots', 60), bsr('Mugs', 110));
  assert.deepEqual([s.last, s.unit, s.observations], [110, 'Mugs', 1]);
  assert.equal(s.netChange, null);
  assert.equal(s.trend, 'insufficient_data');
  assert.deepEqual(s.points.map((p) => p.comparable), [false, false, true]);
  assert.equal(s.unitTransitions.length, 2);
});

test('missing rank between same-category observations is a visible gap, never a fabricated value', () => {
  const s = series(bsr('Mugs', 128), unavailable(), bsr('Mugs', 120));
  assert.deepEqual(s.points.map((p) => p.value), [128, null, 120]);
  assert.equal(s.points[1].state, 'UNAVAILABLE');
  assert.deepEqual(s.netChange, { abs: -8, pct: -6.25, direction: 'down' });
  assert.equal(s.availabilityTransitions.length, 2);
});

test('missing rank as the latest observation keeps the last real rank but no new value is invented', () => {
  const s = series(bsr('Mugs', 128), bsr('Mugs', 120), unavailable());
  assert.deepEqual(s.points.map((p) => p.value), [128, 120, null]);
  assert.equal(s.last, 120);
  assert.ok(!s.points.some((p) => p.value === 0));
});

test('invalid persisted ranks (0, negative, fractional) are never used as values', () => {
  const s = series(bsr('Mugs', 0), bsr('Mugs', -5), bsr('Mugs', 12.5), bsr('Mugs', 40));
  assert.deepEqual(s.points.map((p) => p.value), [null, null, null, 40]);
  assert.equal(s.observations, 1);
  assert.equal(s.netChange, null);
});

test('multi-category: secondary ranks[] changes do not break the primary-category series', () => {
  const a = bsr('Mugs', 128, { ranks: [{ category: 'Mugs', rank: 128 }, { category: 'Kitchen & Dining', rank: 5000 }] });
  const b = bsr('Mugs', 120, { ranks: [{ category: 'Mugs', rank: 120 }, { category: 'Kitchen & Dining', rank: 9000 }] });
  const s = series(a, b);
  assert.deepEqual(s.netChange, { abs: -8, pct: -6.25, direction: 'down' });
  assert.deepEqual(s.unitTransitions, []);
});

test('multi-category: a primary-category switch is a category break even if the old category is still listed', () => {
  const a = bsr('Mugs', 128, { ranks: [{ category: 'Mugs', rank: 128 }, { category: 'Kitchen & Dining', rank: 5000 }] });
  const b = bsr('Kitchen & Dining', 4000, { ranks: [{ category: 'Kitchen & Dining', rank: 4000 }, { category: 'Mugs', rank: 125 }] });
  const s = series(a, b);
  assert.deepEqual([s.last, s.unit], [4000, 'Kitchen & Dining']);
  assert.equal(s.netChange, null);
  assert.equal(s.trend, 'insufficient_data');
});

test('same category name on a different marketplace is not merged', () => {
  const s = series(bsr('Mugs', 128, { marketplace: 'US' }), bsr('Mugs', 90, { marketplace: 'DE' }));
  assert.equal(s.netChange, null);
  assert.equal(s.trend, 'insufficient_data');
  assert.deepEqual(s.points.map((p) => p.comparable), [false, true]);
});

test('same category name with a different category id is not merged', () => {
  const s = series(bsr('Mugs', 128, { categoryId: '1001' }), bsr('Mugs', 90, { categoryId: '2002' }));
  assert.equal(s.netChange, null);
  assert.deepEqual(s.points.map((p) => p.comparable), [false, true]);
});

test('single observation: no history; one BSR observation among two analyses is insufficient_data', () => {
  assert.equal(buildMetricHistory({ analyses: analyses(bsr('Mugs', 128)) }), null);
  const s = series(null, bsr('Mugs', 128));
  assert.deepEqual([s.last, s.observations, s.netChange, s.trend], [128, 1, null, 'insufficient_data']);
});
