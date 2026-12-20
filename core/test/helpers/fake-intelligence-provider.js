import { createIntelligenceInsight } from '../../src/domain/intelligence-insight.js';

// Deterministic, offline test double for IntelligenceProvider — no network,
// no real model. Records the context it was called with so tests can assert
// on what the application service actually handed the provider.
export function createFakeIntelligenceProvider({ name = 'fake', insights = null } = {}) {
  const calls = [];
  return {
    name,
    calls,
    async analyze(context) {
      calls.push(context);
      if (insights) return { insights };
      return {
        insights: [
          createIntelligenceInsight({
            provider: name,
            summary: `Synthesized from ${context.metrics.length} metric(s) and ${context.findings.length} finding(s).`,
            relatedMetricKeys: context.metrics.map((m) => m.key),
            relatedFindingIds: context.findings.map((f) => f.id),
          }),
        ],
      };
    },
  };
}
