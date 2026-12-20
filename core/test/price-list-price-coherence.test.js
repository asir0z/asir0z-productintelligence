import { test } from 'node:test';
import assert from 'node:assert/strict';

import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';

// Builds just the two evidence rows this metric reads. `price` / `listPrice`
// accept a number (wrapped as { amount, currency }), an explicit object
// (passed through verbatim, for malformed shapes), or null (a present row
// whose normalized value is null).
function coherence({
  price = 34.9,
  listPrice = 39.9,
  currency = 'USD',
  listCurrency = currency,
  includePrice = true,
  includeListPrice = true,
} = {}) {
  const norm = (v, cur) => {
    if (v === null) return null;
    if (typeof v === 'object') return v;
    return { amount: v, currency: cur };
  };
  const evidence = [];
  if (includePrice) {
    evidence.push({
      id: 'e-price',
      evidence_type: 'price',
      normalized_value: JSON.stringify(norm(price, currency)),
      confidence: null,
    });
  }
  if (includeListPrice) {
    evidence.push({
      id: 'e-list',
      evidence_type: 'list_price',
      normalized_value: JSON.stringify(norm(listPrice, listCurrency)),
      confidence: null,
    });
  }
  return analyzeListingSnapshot({ evidence }).metrics.find((m) => m.key === 'price_list_price_coherence');
}

// --- unavailable inputs, each with its own distinct reason ------------------

test('missing price or list_price evidence is UNAVAILABLE (absent), never a guessed match', () => {
  assert.equal(coherence({ includePrice: false }).state, 'UNAVAILABLE');
  assert.match(coherence({ includePrice: false }).reason, /missing/);
  assert.equal(coherence({ includeListPrice: false }).state, 'UNAVAILABLE');
  assert.match(coherence({ includeListPrice: false }).reason, /missing/);
  // absent is not the same string as malformed
  assert.ok(!/not a numeric amount/.test(coherence({ includePrice: false }).reason));
});

test('a present-but-null normalized value is UNAVAILABLE (malformed), distinct from absent', () => {
  const m = coherence({ price: null });
  assert.equal(m.state, 'UNAVAILABLE');
  assert.match(m.reason, /present but not a numeric amount\+currency/);
  assert.deepEqual(m.evidenceIds, ['e-price', 'e-list']);
});

test('a non-numeric / NaN / string amount is UNAVAILABLE (malformed), never coerced', () => {
  assert.match(coherence({ price: { amount: 'cheap', currency: 'USD' } }).reason, /not a numeric amount/);
  assert.match(coherence({ listPrice: { amount: null, currency: 'USD' } }).reason, /not a numeric amount/);
  assert.match(coherence({ price: { amount: Number.NaN, currency: 'USD' } }).reason, /not a numeric amount/);
  assert.match(coherence({ listPrice: { currency: 'USD' } }).reason, /not a numeric amount/);
});

test('a negative amount is UNAVAILABLE (malformed) — its own reason, not the match arithmetic', () => {
  const m = coherence({ price: -1, listPrice: 39.9 });
  assert.equal(m.state, 'UNAVAILABLE');
  assert.match(m.reason, /negative amount/);
  assert.deepEqual(m.evidenceIds, ['e-price', 'e-list']);
});

test('different currencies are UNAVAILABLE (incomparable) — never silently subtracted', () => {
  const m = coherence({ price: 30, currency: 'USD', listPrice: 35, listCurrency: 'EUR' });
  assert.equal(m.state, 'UNAVAILABLE');
  assert.match(m.reason, /different currencies/);
});

// --- available: the three classifications ---------------------------------

test('price below list price → AVAILABLE price_below_list_price with a positive signed gap', () => {
  const m = coherence({ price: 34.9, listPrice: 39.9 });
  assert.equal(m.state, 'AVAILABLE');
  assert.deepEqual(m.value, {
    priceAmount: 34.9,
    listPriceAmount: 39.9,
    difference: 5,
    currency: 'USD',
    classification: 'price_below_list_price',
  });
  assert.equal(m.unit, 'USD');
  assert.deepEqual(m.evidenceIds, ['e-price', 'e-list']);
});

test('price equal to list price → AVAILABLE price_equals_list_price with a zero gap (valid zero, not "unavailable")', () => {
  const m = coherence({ price: 20, listPrice: 20 });
  assert.equal(m.state, 'AVAILABLE');
  assert.equal(m.value.difference, 0);
  assert.equal(m.value.classification, 'price_equals_list_price');
});

test('price above list price → AVAILABLE price_exceeds_list_price with a negative signed gap (the "impossible discount")', () => {
  const m = coherence({ price: 45, listPrice: 39.9 });
  assert.equal(m.state, 'AVAILABLE');
  assert.equal(m.value.difference, -5.1);
  assert.equal(m.value.classification, 'price_exceeds_list_price');
});

test('a zero amount is taken at face value, not treated as missing', () => {
  assert.equal(coherence({ price: 0, listPrice: 39.9 }).value.classification, 'price_below_list_price');
  assert.equal(coherence({ price: 0, listPrice: 0 }).value.classification, 'price_equals_list_price');
  assert.equal(coherence({ price: 10, listPrice: 0 }).value.classification, 'price_exceeds_list_price');
});

test('classification is decided on the 2-decimal-rounded gap — a sub-cent difference is treated as equal', () => {
  const m = coherence({ price: 19.999, listPrice: 20.001 });
  assert.equal(m.value.difference, 0);
  assert.equal(m.value.classification, 'price_equals_list_price');
});

test('floating-point subtraction is rounded, never leaked (39.9 - 34.9 === 5, not 5.0000000000000036)', () => {
  assert.equal(coherence({ price: 34.9, listPrice: 39.9 }).value.difference, 5);
});

// --- determinism ---------------------------------------------------------

test('same evidence → identical metric (deterministic, no wall-clock, no ordering effect)', () => {
  const once = coherence({ price: 12.34, listPrice: 56.78 });
  const twice = coherence({ price: 12.34, listPrice: 56.78 });
  const strip = ({ computedAt, ...rest }) => rest;
  assert.deepEqual(strip(once), strip(twice));
});

// --- non-claims / boundary ---------------------------------------------

test('method string states observation-only and disclaims inference', () => {
  const m = coherence({ price: 10, listPrice: 20 });
  assert.match(m.method, /observation only/);
  assert.match(m.method, /no fraud/);
});

test('does not emit any finding — it is a metric, not a judgement', () => {
  const evidence = [
    { id: 'e-price', evidence_type: 'price', normalized_value: JSON.stringify({ amount: 45, currency: 'USD' }), confidence: null },
    { id: 'e-list', evidence_type: 'list_price', normalized_value: JSON.stringify({ amount: 39.9, currency: 'USD' }), confidence: null },
  ];
  const { findings } = analyzeListingSnapshot({ evidence });
  assert.equal(findings.some((f) => String(f.findingType).includes('coherence')), false);
});
