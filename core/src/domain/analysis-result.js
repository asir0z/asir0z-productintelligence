import { generateId, nowIso } from './ids.js';

// The output of one deterministic analysis pass over a Listing's evidence:
// a named set of Metrics plus any data-quality warnings. Findings are
// persisted separately (existing findings/finding_evidence tables) since
// they are evidence-backed claims in their own right, not analysis-private
// state — an AnalysisResult references them by id instead of embedding them.
export function createAnalysisResult({
  id = generateId(),
  listingId,
  snapshotId = null,
  analyzer,
  metrics,
  findingIds = [],
  warnings = [],
  generatedAt = nowIso(),
}) {
  if (typeof listingId !== 'string' || listingId === '') {
    throw new Error('createAnalysisResult requires a listingId');
  }
  if (typeof analyzer !== 'string' || analyzer === '') {
    throw new Error('createAnalysisResult requires an analyzer identifier');
  }
  if (!Array.isArray(metrics)) {
    throw new Error('createAnalysisResult requires a metrics array');
  }
  return {
    id,
    listingId,
    snapshotId,
    analyzer,
    metrics,
    findingIds,
    warnings,
    generatedAt,
  };
}
