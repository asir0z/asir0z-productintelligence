import { test } from 'node:test';
import assert from 'node:assert/strict';

import { analyzeCustomerThemes } from '../src/analysis/voice-of-customer-analyzer.js';
import { createCustomerTheme } from '../src/domain/customer-theme.js';

function themeRow({ id, name, sentiment, summary = null, quotes = [] }) {
  return {
    id,
    evidence_type: 'customer_review_theme',
    normalized_value: JSON.stringify({ theme: name, sentiment, summary, quotes }),
    confidence: null,
  };
}

// --- domain primitive -------------------------------------------------

test('createCustomerTheme requires theme, evidenceId, and a valid sentiment', () => {
  assert.throws(() => createCustomerTheme({ theme: '', evidenceId: 'e1' }), /non-empty theme/);
  assert.throws(() => createCustomerTheme({ theme: 'x', evidenceId: '' }), /evidence id/);
  assert.throws(() => createCustomerTheme({ theme: 'x', sentiment: 'furious', evidenceId: 'e1' }), /invalid sentiment/);
  const t = createCustomerTheme({ theme: 'packaging', sentiment: 'negative', quotes: ['a', 'b'], evidenceId: 'e1' });
  assert.equal(t.quoteCount, 2);
});

// --- analyzer: OBSERVED tier -------------------------------------------

test('no customer_review_theme evidence => UNAVAILABLE coverage metric, zero themes, zero findings', () => {
  const { themes, metric, findings } = analyzeCustomerThemes({ evidence: [] });
  assert.deepEqual(themes, []);
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /no customer_review_theme evidence/);
  assert.deepEqual(findings, []);
});

test('extracts themes verbatim from evidence — quotes preserved, no fabrication', () => {
  const evidence = [
    themeRow({
      id: 'e-packaging',
      name: 'packaging',
      sentiment: 'negative',
      summary: 'Multiple customers reported the box arriving damaged.',
      quotes: ['Arrived with a cracked lid, packaging was too thin.', 'Box was crushed in transit, mug was fine though.'],
    }),
  ];
  const { themes } = analyzeCustomerThemes({ evidence });
  assert.equal(themes.length, 1);
  assert.equal(themes[0].theme, 'packaging');
  assert.equal(themes[0].sentiment, 'negative');
  assert.equal(themes[0].quoteCount, 2);
  assert.deepEqual(themes[0].quotes, [
    'Arrived with a cracked lid, packaging was too thin.',
    'Box was crushed in transit, mug was fine though.',
  ]);
  assert.equal(themes[0].evidenceId, 'e-packaging');
});

test('coverage metric splits by sentiment and counts quoted themes', () => {
  const evidence = [
    themeRow({ id: 'e1', name: 'packaging', sentiment: 'negative', quotes: ['a', 'b'] }),
    themeRow({ id: 'e2', name: 'handmade look', sentiment: 'positive', quotes: ['c', 'd'] }),
    themeRow({ id: 'e3', name: 'sizing', sentiment: 'mixed', quotes: [] }),
  ];
  const { metric } = analyzeCustomerThemes({ evidence });
  assert.equal(metric.state, 'AVAILABLE');
  assert.equal(metric.value.themeCount, 3);
  assert.equal(metric.value.quotedThemeCount, 2);
  assert.deepEqual(metric.value.bySentiment, { positive: 1, negative: 1, mixed: 1, neutral: 0, unknown: 0 });
  assert.deepEqual(metric.evidenceIds, ['e1', 'e2', 'e3']);
});

test('an unrecognized source sentiment degrades to null, never guessed, never crashes the analyzer', () => {
  const evidence = [themeRow({ id: 'e1', name: 'weird', sentiment: 'ecstatic', quotes: ['x'] })];
  const { themes } = analyzeCustomerThemes({ evidence });
  assert.equal(themes[0].sentiment, null);
});

// --- analyzer: findings (recurring, threshold-gated) --------------------

test('a negative theme with >=2 quotes emits a HIGH recurring_customer_complaint finding', () => {
  const evidence = [
    themeRow({ id: 'e1', name: 'packaging', sentiment: 'negative', summary: 'boxes arrive damaged', quotes: ['a', 'b'] }),
  ];
  const { findings } = analyzeCustomerThemes({ evidence });
  const f = findings.find((x) => x.findingType === 'recurring_customer_complaint');
  assert.ok(f);
  assert.equal(f.importance, 'HIGH');
  assert.match(f.claim, /packaging/);
  assert.deepEqual(f.evidenceIds, ['e1']);
});

test('a positive theme with >=2 quotes emits a LOW recurring_customer_praise finding', () => {
  const evidence = [themeRow({ id: 'e1', name: 'handmade look', sentiment: 'positive', quotes: ['a', 'b'] })];
  const { findings } = analyzeCustomerThemes({ evidence });
  const f = findings.find((x) => x.findingType === 'recurring_customer_praise');
  assert.ok(f);
  assert.equal(f.importance, 'LOW');
});

test('a theme with fewer than 2 quotes emits no finding — one mention is not yet a pattern', () => {
  const evidence = [themeRow({ id: 'e1', name: 'packaging', sentiment: 'negative', quotes: ['only one'] })];
  const { findings } = analyzeCustomerThemes({ evidence });
  assert.deepEqual(findings, []);
});

test('mixed/neutral/unknown-sentiment themes never emit a complaint/praise finding regardless of quote count', () => {
  const evidence = [
    themeRow({ id: 'e1', name: 'sizing', sentiment: 'mixed', quotes: ['a', 'b', 'c'] }),
    themeRow({ id: 'e2', name: 'color', sentiment: 'neutral', quotes: ['a', 'b'] }),
  ];
  const { findings } = analyzeCustomerThemes({ evidence });
  assert.deepEqual(findings, []);
});

test('same evidence in, same themes/metric/findings out (deterministic)', (t) => {
  // createMetric stamps computedAt from the wall clock, so two calls could
  // straddle a millisecond. Pin the clock: the claim is "same input, same
  // output", which only holds at the same time.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00.000Z') });
  const evidence = [themeRow({ id: 'e1', name: 'packaging', sentiment: 'negative', quotes: ['a', 'b'] })];
  const first = analyzeCustomerThemes({ evidence });
  const second = analyzeCustomerThemes({ evidence });
  first.metric.computedAt = null;
  second.metric.computedAt = null;
  assert.deepEqual(first, second);
});
