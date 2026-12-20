import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compareListings } from '../src/analysis/comparison-analyzer.js';
import { localizeComparisonDimension, localizeComparisonResult } from '../src/rendering/comparison-i18n.js';

function metric({ key, state = 'AVAILABLE', value = null, evidenceIds = ['e1'] }) {
  return { key, state, value, evidenceIds };
}

test('EN returns the exact same object reference — zero recomposition cost, byte parity', () => {
  const a = { id: 'a', label: 'Mug A', metrics: [metric({ key: 'rating_quality', value: { rating: 4.8 } })] };
  const b = { id: 'b', label: 'Mug B', metrics: [metric({ key: 'rating_quality', value: { rating: 4.1 } })] };
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'rating_quality');
  assert.equal(localizeComparisonDimension(dim, 'en'), dim);
});

test('TR observation for an AVAILABLE, fully-comparable dimension: subject labels stay verbatim, the frame and unit localize', () => {
  const a = { id: 'a', label: 'Demo Handmade Ceramic Mug', metrics: [metric({ key: 'rating_quality', value: { rating: 4.4 } })] };
  const b = { id: 'b', label: 'Demo Mass-Market Ceramic Mug', metrics: [metric({ key: 'rating_quality', value: { rating: 4.6 } })] };
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'rating_quality');
  const loc = localizeComparisonDimension(dim, 'tr');

  assert.equal(loc.label, 'Puan kalitesi');
  assert.match(loc.observation, /Demo Handmade Ceramic Mug/);
  assert.match(loc.observation, /Demo Mass-Market Ceramic Mug/);
  assert.match(loc.observation, /yıldız/); // unit localized
  assert.ok(loc.implication.length > 0);
  assert.notEqual(loc.implication, dim.implication); // actually translated, not passed through
  // numeric/structural fields untouched
  assert.equal(loc.leaderSubjectId, dim.leaderSubjectId);
  assert.equal(loc.gap, dim.gap);
  assert.deepEqual(loc.values, dim.values);
  assert.deepEqual(loc.evidenceIds, dim.evidenceIds);
});

test('price stays in its currency code verbatim — currency is never "translated"', () => {
  const a = { id: 'a', label: 'A', metrics: [metric({ key: 'price_observation', value: { amount: 34.9, currency: 'USD' } })] };
  const b = { id: 'b', label: 'B', metrics: [metric({ key: 'price_observation', value: { amount: 12.99, currency: 'USD' } })] };
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'price_observation');
  const loc = localizeComparisonDimension(dim, 'tr');
  assert.match(loc.observation, /USD/);
});

test('UNAVAILABLE dimension localizes without any subject/value data to work from', () => {
  const a = { id: 'a', label: 'A', metrics: [] };
  const b = { id: 'b', label: 'B', metrics: [] };
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'customer_theme_coverage');
  const loc = localizeComparisonDimension(dim, 'tr');
  assert.match(loc.observation, /hiçbir öznede bu metrik mevcut değil/);
  assert.equal(loc.implication, null);
});

test('PARTIAL with 2+ subjects having the evidence gets the "not every subject" suffix', () => {
  const a = { id: 'a', label: 'A', metrics: [metric({ key: 'discount_relation', value: { discountPct: 15 } })] };
  const b = { id: 'b', label: 'B', metrics: [metric({ key: 'discount_relation', value: { discountPct: 10 } })] };
  const c = { id: 'c', label: 'C', metrics: [metric({ key: 'discount_relation', state: 'UNAVAILABLE' })] };
  const { dimensions } = compareListings({ subjects: [a, b, c] });
  const dim = dimensions.find((d) => d.key === 'discount_relation');
  const loc = localizeComparisonDimension(dim, 'tr');
  assert.match(loc.observation, /kısmi — her özne bu kanıta sahip değil/);
});

test('PARTIAL with only 1 subject having the evidence gets the "no comparison possible" suffix, distinct from the multi-subject case', () => {
  const a = { id: 'a', label: 'A', metrics: [metric({ key: 'discount_relation', value: { discountPct: 15 } })] };
  const b = { id: 'b', label: 'B', metrics: [metric({ key: 'discount_relation', state: 'UNAVAILABLE' })] };
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'discount_relation');
  const loc = localizeComparisonDimension(dim, 'tr');
  assert.match(loc.observation, /yalnızca bir özne bu kanıta sahip — henüz karşılaştırma mümkün değil/);
});

test('mismatched currencies produce the "not directly comparable" observation, in Turkish', () => {
  const a = { id: 'a', label: 'A', metrics: [metric({ key: 'price_observation', value: { amount: 24.99, currency: 'USD' } })] };
  const b = { id: 'b', label: 'B', metrics: [metric({ key: 'price_observation', value: { amount: 22.5, currency: 'EUR' } })] };
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'price_observation');
  const loc = localizeComparisonDimension(dim, 'tr');
  assert.match(loc.observation, /doğrudan karşılaştırılamıyor/);
  assert.match(loc.observation, /USD, EUR/);
});

test('a missing currency produces the "not directly comparable" observation, in Turkish, distinct from mismatched units', () => {
  const a = { id: 'a', label: 'A', metrics: [metric({ key: 'price_observation', value: { amount: 30, currency: 'USD' } })] };
  const b = { id: 'b', label: 'B', metrics: [metric({ key: 'price_observation', value: { amount: 20, currency: null } })] };
  const { dimensions } = compareListings({ subjects: [a, b] });
  const dim = dimensions.find((d) => d.key === 'price_observation');
  assert.equal(dim.leaderSubjectId, null);
  assert.equal(dim.gap, null);
  const loc = localizeComparisonDimension(dim, 'tr');
  assert.match(loc.observation, /doğrudan karşılaştırılamıyor/);
  assert.match(loc.observation, /birim \(para birimi\) kaydedilmemiş/);
  assert.doesNotMatch(loc.observation, /eşleşmeyen birimler/); // this is the missing-unit template, not the mismatched-unit one
});

test('a dimension whose key has no registered Turkish label falls back to the English label, never a raw i18n key string', () => {
  const dim = { key: 'future_unknown_dimension', label: 'Future Metric', state: 'UNAVAILABLE', values: [], evidenceIds: [], implication: null, gap: null, leaderSubjectId: null };
  const loc = localizeComparisonDimension(dim, 'tr');
  assert.equal(loc.label, 'Future Metric');
  assert.doesNotMatch(loc.observation, /comparison\.dimension/);
});

test('localizeComparisonResult maps every dimension and passes null through for a no-comparison decision', () => {
  assert.equal(localizeComparisonResult(null, 'tr'), null);
  const a = { id: 'a', label: 'A', metrics: [metric({ key: 'rating_quality', value: { rating: 4.5 } })] };
  const b = { id: 'b', label: 'B', metrics: [metric({ key: 'rating_quality', value: { rating: 4.0 } })] };
  const result = { subjects: [a, b], dimensions: compareListings({ subjects: [a, b] }).dimensions };
  const loc = localizeComparisonResult(result, 'tr');
  assert.equal(loc.dimensions.length, result.dimensions.length);
  assert.equal(loc.subjects, result.subjects); // subjects (real product labels) untouched
});
