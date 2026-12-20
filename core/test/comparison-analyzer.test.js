import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compareListings } from '../src/analysis/comparison-analyzer.js';
import { createComparisonResult } from '../src/domain/comparison-result.js';

function metric({ key, state = 'AVAILABLE', value = null, reason = null, evidenceIds = ['e1'] }) {
  return { key, state, value, reason, evidenceIds };
}

function subject(id, metrics) {
  return { id, label: id, metrics };
}

test('compareListings requires at least 2 subjects', () => {
  assert.throws(() => compareListings({ subjects: [subject('a', [])] }), /at least 2 subjects/);
});

test('every subject requires an id and a metrics array', () => {
  assert.throws(() => compareListings({ subjects: [{ metrics: [] }, subject('b', [])] }), /requires an id and a metrics array/);
});

test('a metric available on every subject compares directly and identifies a leader for a favorable-polarity dimension', () => {
  const a = subject('a', [metric({ key: 'rating_quality', value: { rating: 4.8, tier: 'excellent' } })]);
  const b = subject('b', [metric({ key: 'rating_quality', value: { rating: 4.1, tier: 'good' } })]);

  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'rating_quality');
  assert.equal(dim.state, 'AVAILABLE');
  assert.equal(dim.leaderSubjectId, 'a');
  assert.equal(dim.gap, 0.7);
  assert.ok(dim.implication);
  assert.ok(dim.observation.includes('a=4.8') && dim.observation.includes('b=4.1'));
});

test('a lower_favorable dimension (price) picks the lower value as leader', () => {
  const a = subject('a', [metric({ key: 'price_observation', value: { amount: 24.99, currency: 'USD' } })]);
  const b = subject('b', [metric({ key: 'price_observation', value: { amount: 19.99, currency: 'USD' } })]);

  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'price_observation');
  assert.equal(dim.leaderSubjectId, 'b');
  assert.equal(dim.gap, 5);
});

test('a neutral-polarity dimension never sets a leader, even when values differ', () => {
  const a = subject('a', [metric({ key: 'review_volume', value: { count: 500, tier: 'high' } })]);
  const b = subject('b', [metric({ key: 'review_volume', value: { count: 12, tier: 'low' } })]);

  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'review_volume');
  assert.equal(dim.leaderSubjectId, null);
  assert.equal(dim.state, 'AVAILABLE');
});

test('mismatched currencies are reported as not directly comparable, never silently converted', () => {
  const a = subject('a', [metric({ key: 'price_observation', value: { amount: 24.99, currency: 'USD' } })]);
  const b = subject('b', [metric({ key: 'price_observation', value: { amount: 22.5, currency: 'EUR' } })]);

  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'price_observation');
  assert.equal(dim.state, 'AVAILABLE'); // both subjects HAVE the metric — just not comparable
  assert.equal(dim.leaderSubjectId, null);
  assert.match(dim.observation, /not directly comparable/);
});

test('missing currency cannot produce a price leader or gap, including when both currencies are missing', () => {
  for (const [left, right] of [['USD', null], [null, 'EUR'], [null, null]]) {
    const a = subject('a', [metric({ key: 'price_observation', value: { amount: 30, currency: left } })]);
    const b = subject('b', [metric({ key: 'price_observation', value: { amount: 20, currency: right } })]);
    const dim = compareListings({ subjects: [a, b] }).dimensions.find(d => d.key === 'price_observation');
    assert.equal(dim.leaderSubjectId, null);
    assert.equal(dim.gap, null);
    assert.equal(dim.state, 'AVAILABLE', 'observed amounts remain available even when comparison is not');
    assert.equal(dim.comparability, 'MISSING_UNITS');
  }
});

test('one subject missing a metric marks the dimension PARTIAL, never silently drops it or treats it as a loss', () => {
  const a = subject('a', [metric({ key: 'discount_relation', value: { discountPct: 15 } })]);
  const b = subject('b', [metric({ key: 'discount_relation', state: 'UNAVAILABLE', reason: 'no list_price' })]);

  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'discount_relation');
  assert.equal(dim.state, 'PARTIAL');
  assert.equal(dim.leaderSubjectId, null);
  assert.equal(dim.values.find((v) => v.subjectId === 'b').state, 'UNAVAILABLE');
});

test('a metric unavailable for every subject reports UNAVAILABLE with an honest observation, no invented values', () => {
  const a = subject('a', [metric({ key: 'customer_theme_coverage', state: 'UNAVAILABLE', reason: 'none captured', evidenceIds: [] })]);
  const b = subject('b', [metric({ key: 'customer_theme_coverage', state: 'UNAVAILABLE', reason: 'none captured', evidenceIds: [] })]);

  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'customer_theme_coverage');
  assert.equal(dim.state, 'UNAVAILABLE');
  assert.equal(dim.implication, null);
  assert.deepEqual(dim.evidenceIds, []);
});

test('evidenceIds are the union across subjects for that dimension', () => {
  const a = subject('a', [metric({ key: 'rating_quality', value: { rating: 4.8 }, evidenceIds: ['ea1'] })]);
  const b = subject('b', [metric({ key: 'rating_quality', value: { rating: 4.1 }, evidenceIds: ['eb1'] })]);
  const { dimensions } = compareListings({ subjects: [a, b] });
  assert.deepEqual(dimensions.find((d) => d.key === 'rating_quality').evidenceIds, ['ea1', 'eb1']);
});

test('supports 3+ subjects, not just pairwise', () => {
  const subjects = [
    subject('a', [metric({ key: 'rating_quality', value: { rating: 4.8 } })]),
    subject('b', [metric({ key: 'rating_quality', value: { rating: 4.1 } })]),
    subject('c', [metric({ key: 'rating_quality', value: { rating: 3.9 } })]),
  ];
  const { dimensions } = compareListings({ subjects });
  const dim = dimensions.find((d) => d.key === 'rating_quality');
  assert.equal(dim.leaderSubjectId, 'a');
  assert.equal(dim.values.length, 3);
});

test('same input in, same comparison out (deterministic)', () => {
  const a = subject('a', [metric({ key: 'rating_quality', value: { rating: 4.8 } })]);
  const b = subject('b', [metric({ key: 'rating_quality', value: { rating: 4.1 } })]);
  assert.deepEqual(compareListings({ subjects: [a, b] }), compareListings({ subjects: [a, b] }));
});

test('observation text names subjects by their real product label, never the raw internal listing id — found via a real rendered-browser usability pass', () => {
  const a = { id: 'listing-uuid-aaaa', label: 'Demo Handmade Ceramic Mug', metrics: [metric({ key: 'price_observation', value: { amount: 34.9, currency: 'USD' } })] };
  const b = { id: 'listing-uuid-bbbb', label: 'Demo Mass-Market Ceramic Mug', metrics: [metric({ key: 'price_observation', value: { amount: 12.99, currency: 'USD' } })] };
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'price_observation');
  assert.match(dim.observation, /Demo Handmade Ceramic Mug/);
  assert.match(dim.observation, /Demo Mass-Market Ceramic Mug/);
  assert.doesNotMatch(dim.observation, /listing-uuid-/);
  // leaderSubjectId stays the real id (programmatic/UI matching still needs
  // it) — only the human-facing observation STRING uses the label.
  assert.equal(dim.leaderSubjectId, 'listing-uuid-bbbb');
});

test('a subject with no label falls back to its id rather than throwing or showing "undefined"', () => {
  const a = { id: 'id-a', metrics: [metric({ key: 'price_observation', value: { amount: 10, currency: 'USD' } })] };
  const b = { id: 'id-b', metrics: [metric({ key: 'price_observation', value: { amount: 20, currency: 'USD' } })] };
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'price_observation');
  assert.doesNotMatch(dim.observation, /undefined/);
  assert.match(dim.observation, /id-a/);
});

// --- domain primitive ---------------------------------------------------

test('createComparisonResult requires at least 2 subjects and a dimensions array', () => {
  assert.throws(() => createComparisonResult({ subjects: [{ id: 'a' }], dimensions: [] }), /at least 2 subjects/);
  assert.throws(() => createComparisonResult({ subjects: [{ id: 'a' }, { id: 'b' }], dimensions: null }), /dimensions array/);
  const cr = createComparisonResult({ subjects: [{ id: 'a' }, { id: 'b' }], dimensions: [] });
  assert.ok(cr.id);
  assert.ok(cr.generatedAt);
});

// --- deltaClassification ------------------------------------------------

test('deltaClassification: subject leads -> ADVANTAGE, trails -> DISADVANTAGE', () => {
  const a = subject('a', [metric({ key: 'rating_quality', value: { rating: 4.8 } })]);
  const b = subject('b', [metric({ key: 'rating_quality', value: { rating: 4.1 } })]);
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'rating_quality');
  assert.equal(dim.values.find((v) => v.subjectId === 'a').deltaClassification, 'ADVANTAGE');
  assert.equal(dim.values.find((v) => v.subjectId === 'b').deltaClassification, 'DISADVANTAGE');
});

test('deltaClassification: equal values -> PARITY', () => {
  const a = subject('a', [metric({ key: 'rating_quality', value: { rating: 4.5 } })]);
  const b = subject('b', [metric({ key: 'rating_quality', value: { rating: 4.5 } })]);
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'rating_quality');
  assert.equal(dim.values.find((v) => v.subjectId === 'a').deltaClassification, 'PARITY');
  assert.equal(dim.values.find((v) => v.subjectId === 'b').deltaClassification, 'PARITY');
});

test('deltaClassification: non-comparable dimension -> INCOMPARABLE (neutral polarity)', () => {
  const a = subject('a', [metric({ key: 'review_volume', value: { count: 500 } })]);
  const b = subject('b', [metric({ key: 'review_volume', value: { count: 12 } })]);
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'review_volume');
  assert.equal(dim.values.find((v) => v.subjectId === 'a').deltaClassification, 'INCOMPARABLE');
  assert.equal(dim.values.find((v) => v.subjectId === 'b').deltaClassification, 'INCOMPARABLE');
});

test('deltaClassification: non-comparable dimension -> INCOMPARABLE (missing/mismatched units)', () => {
  const a = subject('a', [metric({ key: 'price_observation', value: { amount: 24.99, currency: 'USD' } })]);
  const b = subject('b', [metric({ key: 'price_observation', value: { amount: 22.5, currency: 'EUR' } })]);
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'price_observation');
  assert.equal(dim.values.find((v) => v.subjectId === 'a').deltaClassification, 'INCOMPARABLE');
  assert.equal(dim.values.find((v) => v.subjectId === 'b').deltaClassification, 'INCOMPARABLE');
});

test('deltaClassification: reversed subject ordering does not affect classifications (perspective-neutral computation)', () => {
  const a = subject('a', [metric({ key: 'rating_quality', value: { rating: 4.8 } })]);
  const b = subject('b', [metric({ key: 'rating_quality', value: { rating: 4.1 } })]);
  const dim1 = compareListings({ subjects: [a, b] }).dimensions.find((d) => d.key === 'rating_quality');
  const dim2 = compareListings({ subjects: [b, a] }).dimensions.find((d) => d.key === 'rating_quality');
  assert.equal(dim1.values.find((v) => v.subjectId === 'a').deltaClassification, 'ADVANTAGE');
  assert.equal(dim1.values.find((v) => v.subjectId === 'b').deltaClassification, 'DISADVANTAGE');
  assert.equal(dim2.values.find((v) => v.subjectId === 'a').deltaClassification, 'ADVANTAGE');
  assert.equal(dim2.values.find((v) => v.subjectId === 'b').deltaClassification, 'DISADVANTAGE');
});
