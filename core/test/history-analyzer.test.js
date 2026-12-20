import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMetric } from '../src/domain/metric.js';
import { compareAnalyses, HISTORY_ANALYZER_ID } from '../src/analysis/history-analyzer.js';

function analysis(id, at, metrics) {
  return { analysisId: id, generatedAt: at, metrics };
}
function m(key, value, extra = {}) {
  return createMetric({ key, label: key, state: 'AVAILABLE', value, evidenceIds: ['ev1'], ...extra });
}
function unavailable(key, reason) {
  return createMetric({ key, label: key, state: 'UNAVAILABLE', reason });
}

const T1 = '2026-09-01T00:00:00.000Z';
const T2 = '2026-09-08T00:00:00.000Z';

test('HISTORY_ANALYZER_ID is stable and versioned', () => {
  assert.equal(HISTORY_ANALYZER_ID, 'history-v1');
});

test('no previous analysis => baseline null, no changes, explanatory note (not an error)', () => {
  const out = compareAnalyses({
    current: analysis('a2', T2, [m('rating_quality', { rating: 4.4, tier: 'good' })]),
    previous: null,
  });
  assert.equal(out.baseline, null);
  assert.deepEqual(out.changes, []);
  assert.match(out.summary.note, /nothing to compare/);
});

test('identical analyses => zero material changes', () => {
  const metrics = [
    m('rating_quality', { rating: 4.4, tier: 'good' }),
    m('review_volume', { count: 246, tier: 'high' }),
    m('price_observation', { amount: 34.9, currency: 'USD' }),
  ];
  const out = compareAnalyses({
    current: analysis('a2', T2, metrics),
    previous: analysis('a1', T1, metrics),
  });
  assert.equal(out.summary.materialChangeCount, 0);
  assert.match(out.summary.note, /no material change/);
});

test('rating down and price up are unfavorable; review count up is favorable', () => {
  const out = compareAnalyses({
    current: analysis('a2', T2, [
      m('rating_quality', { rating: 4.1, tier: 'good' }),
      m('price_observation', { amount: 37.9, currency: 'USD' }),
      m('review_volume', { count: 300, tier: 'high' }),
    ]),
    previous: analysis('a1', T1, [
      m('rating_quality', { rating: 4.4, tier: 'good' }),
      m('price_observation', { amount: 34.9, currency: 'USD' }),
      m('review_volume', { count: 246, tier: 'high' }),
    ]),
  });

  const byKey = Object.fromEntries(out.changes.map((c) => [c.key, c]));
  assert.equal(byKey.rating_quality.direction, 'down');
  assert.equal(byKey.rating_quality.favorable, false);
  assert.equal(byKey.rating_quality.delta, -0.3);
  assert.equal(byKey.price_observation.favorable, false); // price up is bad for a buyer
  assert.equal(byKey.review_volume.favorable, true); // more reviews is good
  assert.equal(out.summary.unfavorableCount, 2);
  assert.equal(out.summary.favorableCount, 1);
  assert.ok(out.warnings.length >= 2); // both unfavorable moves surface as warnings
  assert.equal(out.baseline.analysisId, 'a1');
});

test('sub-threshold moves are recorded but not material', () => {
  const out = compareAnalyses({
    current: analysis('a2', T2, [m('rating_quality', { rating: 4.44, tier: 'good' })]),
    previous: analysis('a1', T1, [m('rating_quality', { rating: 4.4, tier: 'good' })]),
  });
  assert.equal(out.summary.materialChangeCount, 0);
  const rc = out.changes.find((c) => c.key === 'rating_quality');
  assert.equal(rc.material, false);
  assert.equal(rc.direction, 'up');
});

test('a metric that disappears is a became_unavailable transition + warning', () => {
  const out = compareAnalyses({
    current: analysis('a2', T2, [unavailable('price_observation', 'no price evidence captured')]),
    previous: analysis('a1', T1, [m('price_observation', { amount: 34.9, currency: 'USD' })]),
  });
  const c = out.changes.find((x) => x.key === 'price_observation');
  assert.equal(c.transition, 'became_unavailable');
  assert.equal(c.previous.value, 34.9);
  assert.equal(c.previous.unit, 'USD');
  assert.deepEqual(c.previous.evidenceIds, ['ev1']);
  assert.equal(c.current.value, null);
  assert.deepEqual(c.current.evidenceIds, []);
  assert.equal(c.material, true);
  assert.ok(out.warnings.some((w) => /price_observation|Price observation/.test(w)));
});

test('a currency switch is reported as incomparable, not a fake numeric delta', () => {
  const out = compareAnalyses({
    current: analysis('a2', T2, [m('price_observation', { amount: 30, currency: 'EUR' })]),
    previous: analysis('a1', T1, [m('price_observation', { amount: 34.9, currency: 'USD' })]),
  });
  const c = out.changes.find((x) => x.key === 'price_observation');
  assert.equal(c.transition, 'incomparable');
  assert.equal(c.delta, null);
  assert.equal(c.previous.unit, 'USD');
  assert.equal(c.current.unit, 'EUR');
});

test('missing currency on either temporal observation prevents a numeric price change', () => {
  for (const [left, right] of [['USD', null], [null, 'EUR'], [null, null]]) {
    const out = compareAnalyses({
      previous: analysis('a1', T1, [m('price_observation', { amount: 30, currency: left })]),
      current: analysis('a2', T2, [m('price_observation', { amount: 20, currency: right })]),
    });
    const change = out.changes.find(c => c.key === 'price_observation');
    assert.equal(change.transition, 'incomparable');
    assert.equal(change.delta, null);
    assert.equal(change.pctChange, null);
    assert.equal(change.favorable, null);
    assert.equal(change.previous.value, 30);
    assert.equal(change.current.value, 20);
  }
});

test('a temporal claim keeps baseline/current evidence distinct, without mutating either metric', () => {
  const previous = m('price_observation', { amount: 30, currency: 'USD' }, { evidenceIds: ['old-price'], computedAt: T1 });
  const current = m('price_observation', { amount: 40, currency: 'USD' }, { evidenceIds: ['new-price'], computedAt: T2 });
  const result = compareAnalyses({ previous: analysis('old', T1, [previous]), current: analysis('new', T2, [current]) });
  const change = result.changes[0];
  assert.deepEqual(change.previous.evidenceIds, ['old-price']);
  assert.deepEqual(change.current.evidenceIds, ['new-price']);
  assert.equal(change.previous.at, T1);
  assert.equal(change.current.at, T2);
  change.previous.evidenceIds.push('should-not-reach-metric');
  assert.deepEqual(previous.evidenceIds, ['old-price']);
});

test('changes are deterministic and key-sorted', () => {
  const prev = analysis('a1', T1, [
    m('review_volume', { count: 100, tier: 'moderate' }),
    m('rating_quality', { rating: 4.4, tier: 'good' }),
  ]);
  const curr = analysis('a2', T2, [
    m('review_volume', { count: 200, tier: 'high' }),
    m('rating_quality', { rating: 4.0, tier: 'good' }),
  ]);
  // `computedAt` is a wall-clock stamp (like Metric.computedAt); the analytical
  // content must otherwise be identical run to run.
  const strip = (r) => ({ ...r, changes: r.changes.map(({ computedAt, ...rest }) => rest) });
  const a = compareAnalyses({ current: curr, previous: prev });
  const b = compareAnalyses({ current: curr, previous: prev });
  assert.deepEqual(strip(a), strip(b));
  assert.deepEqual(
    a.changes.map((c) => c.key),
    ['rating_quality', 'review_volume']
  );
});

test('throws only on a structurally invalid current analysis', () => {
  assert.throws(() => compareAnalyses({ current: null, previous: null }), /requires a current analysis/);
});
