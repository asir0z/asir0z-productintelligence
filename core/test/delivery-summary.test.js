import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDeliverySummary, DELIVERY_MAX_RECOMMENDED_ACTIONS } from '../src/domain/delivery-summary.js';
import { createIntelligenceInsight } from '../src/domain/intelligence-insight.js';

function model(overrides = {}) {
  return {
    identity: { platform: 'amazon', externalId: 'B0EXACT001', canonicalUrl: 'https://www.amazon.com/dp/B0EXACT001', marketplace: 'US' },
    summary: { title: 'Exact Product' },
    findings: [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }],
    risks: [{ id: 'f1' }],
    opportunities: [{ id: 'f2' }, { id: 'f3' }],
    intelligenceInsights: [],
    sourceMetadata: { intelligenceMode: 'DETERMINISTIC_ONLY', intelligenceProvider: 'null' },
    generatedAt: '2026-10-03T00:00:00.000Z',
    ...overrides,
  };
}

const rec = (summary, cites = { relatedFindingIds: ['f1'] }) =>
  createIntelligenceInsight({ provider: 'fake', tier: 'RECOMMENDED', summary, ...cites });

test('no-provider mode: deterministic identity/title/counts, no actions, no score', () => {
  const s = buildDeliverySummary(model());
  assert.deepEqual(s, {
    identity: { platform: 'amazon', marketplace: 'US', externalId: 'B0EXACT001', canonicalUrl: 'https://www.amazon.com/dp/B0EXACT001' },
    title: 'Exact Product',
    findings: { total: 3, risks: 1, opportunities: 2 },
    intelligence: { mode: 'DETERMINISTIC_ONLY', provider: 'null' },
    recommendedActionCount: 0,
    recommendedActions: [],
    generatedAt: '2026-10-03T00:00:00.000Z',
  });
  assert.equal(JSON.stringify(s).includes('score'), false);
  // Deterministic: same model -> identical summary.
  assert.deepEqual(buildDeliverySummary(model()), s);
});

test('missing evidence stays null/zero, never a placeholder string', () => {
  const s = buildDeliverySummary(
    model({ identity: { platform: 'amazon', externalId: 'B0EXACT001' }, summary: { title: null }, findings: [], risks: [], opportunities: [], sourceMetadata: {} })
  );
  assert.equal(s.title, null);
  assert.equal(s.identity.canonicalUrl, null);
  assert.equal(s.identity.marketplace, null);
  assert.deepEqual(s.findings, { total: 0, risks: 0, opportunities: 0 });
  assert.deepEqual(s.intelligence, { mode: 'DETERMINISTIC_ONLY', provider: null });
});

test('provider mode: only grounded RECOMMENDED insights become actions, with provenance kept and a cap', () => {
  const insights = [
    rec('A'),
    createIntelligenceInsight({ provider: 'fake', tier: 'INFERRED', summary: 'inferred only', relatedFindingIds: ['f1'] }),
    rec('uncited', {}),
    rec('B', { relatedMetricKeys: ['rating'] }),
    rec('C', { relatedThemeEvidenceIds: ['ev1'] }),
    rec('D'),
  ];
  const s = buildDeliverySummary(model({ intelligenceInsights: insights, sourceMetadata: { intelligenceMode: 'PROVIDER_SYNTHESIS', intelligenceProvider: 'fake' } }));
  assert.equal(DELIVERY_MAX_RECOMMENDED_ACTIONS, 3);
  assert.equal(s.recommendedActionCount, 4);
  assert.deepEqual(s.recommendedActions.map((a) => a.summary), ['A', 'B', 'C']);
  assert.deepEqual(s.recommendedActions[0], {
    insightId: insights[0].id,
    provider: 'fake',
    summary: 'A',
    confidence: null,
    relatedMetricKeys: [],
    relatedFindingIds: ['f1'],
    relatedThemeEvidenceIds: [],
  });
});

test('provider failure stays explicit and never yields actions or leaks the error', () => {
  const s = buildDeliverySummary(
    model({
      intelligenceInsights: [rec('stale')],
      sourceMetadata: { intelligenceMode: 'PROVIDER_UNAVAILABLE', intelligenceProvider: 'openai', intelligenceError: 'secret internal detail' },
    })
  );
  assert.deepEqual(s.intelligence, { mode: 'PROVIDER_UNAVAILABLE', provider: 'openai' });
  assert.deepEqual(s.recommendedActions, []);
  assert.equal(s.recommendedActionCount, 0);
  assert.equal(JSON.stringify(s).includes('secret internal detail'), false);
});

test('rejects a missing ReportModel instead of inventing an identity', () => {
  assert.throws(() => buildDeliverySummary(null), /requires a ReportModel/);
  assert.throws(() => buildDeliverySummary({ summary: { title: 'x' } }), /requires a ReportModel/);
});
