import { test } from 'node:test';
import assert from 'node:assert/strict';

import { assertValidIntelligenceProvider, sanitizeInsightCitations, dropDuplicateInsights } from '../src/intelligence/intelligence-provider.js';
import { createNullIntelligenceProvider } from '../src/intelligence/null-intelligence-provider.js';
import { createFakeIntelligenceProvider } from './helpers/fake-intelligence-provider.js';

test('null provider produces zero insights and makes no network call', async () => {
  const provider = createNullIntelligenceProvider();
  assert.equal(provider.name, 'null');
  const result = await provider.analyze({ identity: {}, listing: {}, metrics: [], findings: [] });
  assert.deepEqual(result, { insights: [] });
});

test('assertValidIntelligenceProvider rejects a provider missing name or analyze', () => {
  assert.throws(() => assertValidIntelligenceProvider(null), /must be an object/);
  assert.throws(() => assertValidIntelligenceProvider({ analyze: () => {} }), /non-empty name/);
  assert.throws(() => assertValidIntelligenceProvider({ name: 'x' }), /implement analyze/);
});

test('assertValidIntelligenceProvider accepts the null provider and a fake provider', () => {
  assert.doesNotThrow(() => assertValidIntelligenceProvider(createNullIntelligenceProvider()));
  assert.doesNotThrow(() => assertValidIntelligenceProvider(createFakeIntelligenceProvider()));
});

test('fake provider is offline and deterministic, and never mutates its input context', async () => {
  const provider = createFakeIntelligenceProvider({ name: 'fake' });
  const metrics = [{ key: 'price_observation', state: 'AVAILABLE', value: 1 }];
  const findings = [{ id: 'f1', finding_type: 'notable_discount' }];
  const before = JSON.stringify({ metrics, findings });

  const result = await provider.analyze({ identity: { platform: 'amazon' }, listing: {}, metrics, findings });

  assert.equal(JSON.stringify({ metrics, findings }), before); // untouched
  assert.equal(result.insights.length, 1);
  assert.equal(result.insights[0].provider, 'fake');
  assert.deepEqual(result.insights[0].relatedFindingIds, ['f1']);
  assert.equal(provider.calls.length, 1);
});

// --- sanitizeInsightCitations: the anti-hallucination boundary -----------

const CONTEXT = {
  metrics: [{ key: 'rating_quality' }, { key: 'customer_satisfaction' }],
  findings: [{ id: 'f-real-1' }, { id: 'f-real-2' }],
  customerThemes: [{ evidenceId: 'e-real-1' }],
};

test('citations that resolve to real context entries survive untouched', () => {
  const insights = [
    { relatedMetricKeys: ['rating_quality'], relatedFindingIds: ['f-real-1'], relatedThemeEvidenceIds: ['e-real-1'] },
  ];
  const out = sanitizeInsightCitations(insights, CONTEXT);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].relatedMetricKeys, ['rating_quality']);
  assert.deepEqual(out[0].relatedFindingIds, ['f-real-1']);
  assert.deepEqual(out[0].relatedThemeEvidenceIds, ['e-real-1']);
});

test('a fabricated metric key / finding id / theme evidence id is stripped, real citations in the same insight survive', () => {
  const insights = [
    {
      relatedMetricKeys: ['rating_quality', 'made_up_metric'],
      relatedFindingIds: ['f-real-1', 'f-invented'],
      relatedThemeEvidenceIds: ['e-invented'],
    },
  ];
  const out = sanitizeInsightCitations(insights, CONTEXT);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].relatedMetricKeys, ['rating_quality']);
  assert.deepEqual(out[0].relatedFindingIds, ['f-real-1']);
  assert.deepEqual(out[0].relatedThemeEvidenceIds, []); // the only claimed theme citation was fabricated
});

test('an insight whose EVERY citation is fabricated is dropped entirely — zero real evidence is not interpretation', () => {
  const insights = [
    { summary: 'invented claim', relatedMetricKeys: ['nope'], relatedFindingIds: ['also-nope'] },
    { summary: 'real claim', relatedMetricKeys: ['rating_quality'] },
  ];
  const out = sanitizeInsightCitations(insights, CONTEXT);
  assert.equal(out.length, 1);
  assert.equal(out[0].summary, 'real claim');
});

test('an insight that never claimed any citation is left as-is (a holistic read is not required to cite)', () => {
  const insights = [{ summary: 'general observation', relatedMetricKeys: [], relatedFindingIds: [], relatedThemeEvidenceIds: [] }];
  const out = sanitizeInsightCitations(insights, CONTEXT);
  assert.equal(out.length, 1);
  assert.equal(out[0].summary, 'general observation');
});

// --- dropDuplicateInsights: a provider repeating itself is not a second signal ---

test('an exact repeated summary is collapsed to one, keeping the first occurrence', () => {
  const insights = [
    { summary: 'Price is below list price', tier: 'INFERRED' },
    { summary: 'Price is below list price', tier: 'RECOMMENDED' },
  ];
  const out = dropDuplicateInsights(insights);
  assert.equal(out.length, 1);
  assert.equal(out[0].tier, 'INFERRED');
});

test('duplicate detection normalizes whitespace and case, not wording', () => {
  const insights = [
    { summary: 'Price is below list price' },
    { summary: '  price IS below   list price  ' },
    { summary: 'Price is meaningfully below list price' }, // different wording — not a duplicate
  ];
  const out = dropDuplicateInsights(insights);
  assert.equal(out.length, 2);
});

test('insights with no summary at all are never deduplicated against each other', () => {
  const insights = [{ summary: undefined }, { summary: '' }, { summary: '   ' }];
  const out = dropDuplicateInsights(insights);
  assert.equal(out.length, 3);
});
