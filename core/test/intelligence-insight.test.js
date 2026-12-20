import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createIntelligenceInsight } from '../src/domain/intelligence-insight.js';

test('requires a provider name and a non-empty summary', () => {
  assert.throws(() => createIntelligenceInsight({ provider: '', summary: 'x' }), /provider name/);
  assert.throws(() => createIntelligenceInsight({ provider: 'fake', summary: '' }), /non-empty summary/);
});

test('defaults relatedMetricKeys/relatedFindingIds/confidence to empty/null', () => {
  const insight = createIntelligenceInsight({ provider: 'fake', summary: 'Looks fine.' });
  assert.deepEqual(insight.relatedMetricKeys, []);
  assert.deepEqual(insight.relatedFindingIds, []);
  assert.equal(insight.confidence, null);
  assert.ok(insight.id);
  assert.ok(insight.generatedAt);
});
