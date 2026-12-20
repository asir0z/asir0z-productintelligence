import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateInsightAlignment } from '../../tools/synthetic-validation/lib/insight-alignment.js';
import { alignmentScenarios } from '../../tools/synthetic-validation/scenarios/insight-alignment.js';
import { sanitizeInsightCitations } from '../src/intelligence/intelligence-provider.js';
import { createOpenAiIntelligenceProvider } from '../src/intelligence/openai-intelligence-provider.js';

for (const scenario of alignmentScenarios) {
  test(`offline insight alignment: ${scenario.name}`, () => {
    const before = structuredClone({ insight: scenario.insight, context: scenario.context });
    const result = evaluateInsightAlignment(scenario.insight, scenario.context);
    assert.deepEqual(result.flags.map(f => f.code), scenario.expectedFlags);
    assert.equal(result.status, scenario.expectedStatus);
    assert.deepEqual(evaluateInsightAlignment(scenario.insight, scenario.context), result);
    assert.deepEqual({ insight: scenario.insight, context: scenario.context }, before);
    assert.ok(result.flags.every(f => f.claim && f.detail));
  });
}

test('offline adapter replay: valid citation survives sanitization but pricing needs review', async () => {
  const scenario = alignmentScenarios.find(s => s.name === 'accepted response pricing overclaim');
  let calls = 0;
  const provider = createOpenAiIntelligenceProvider({
    apiKey: 'offline-test-key',
    fetchImpl: async (_url, options) => {
      calls++;
      const packet = JSON.parse(JSON.parse(options.body).messages[1].content);
      assert.ok(packet.metrics.some(m => m.key === 'discount_relation'));
      return Response.json({ choices: [{ message: {
        content: JSON.stringify({ insights: [scenario.insight] }),
      } }] });
    },
  });
  const { insights } = await provider.analyze(scenario.context);
  const sanitized = sanitizeInsightCitations(insights, scenario.context);
  assert.equal(calls, 1); // Injected transport only; no network or credentials.
  assert.equal(sanitized.length, 1);
  assert.deepEqual(sanitized[0].relatedMetricKeys, ['discount_relation']);
  assert.deepEqual(evaluateInsightAlignment(sanitized[0], scenario.context).flags.map(f => f.code),
    ['PRICING_OUTCOME_NOT_ESTABLISHED']);
});
