import { generateId, nowIso } from './ids.js';

// A synthesis/interpretation layered on top of canonical evidence by an
// IntelligenceProvider (see src/intelligence/). Explicitly NOT a Finding —
// it never overwrites or replaces deterministic evidence/metrics, it only
// references them. The null provider produces zero insights; a real
// provider later produces these without becoming the source of truth.
//
// `tier` distinguishes an interpretive read of evidence (INFERRED — the
// default) from an explicit suggested action (RECOMMENDED). Both remain
// provider synthesis, never a Metric/Finding/CustomerTheme — those three are
// the only OBSERVED tier in this system.
export const INTELLIGENCE_INSIGHT_TIERS = ['INFERRED', 'RECOMMENDED'];

export function createIntelligenceInsight({
  provider,
  summary,
  tier = 'INFERRED',
  relatedMetricKeys = [],
  relatedFindingIds = [],
  relatedThemeEvidenceIds = [],
  confidence = null,
  generatedAt = nowIso(),
}) {
  if (typeof provider !== 'string' || provider === '') {
    throw new Error('createIntelligenceInsight requires a provider name');
  }
  if (typeof summary !== 'string' || summary === '') {
    throw new Error('createIntelligenceInsight requires a non-empty summary');
  }
  if (!INTELLIGENCE_INSIGHT_TIERS.includes(tier)) {
    throw new Error(`createIntelligenceInsight: invalid tier "${tier}"`);
  }
  return {
    id: generateId(),
    provider,
    summary,
    tier,
    relatedMetricKeys,
    relatedFindingIds,
    relatedThemeEvidenceIds,
    confidence,
    generatedAt,
  };
}
