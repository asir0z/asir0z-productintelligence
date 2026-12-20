import { generateId, nowIso } from './ids.js';

// A ComparisonResult is a deterministic, evidence-cited comparison across N
// (>=2) product subjects — never a single arbitrary "competitor score".
// Each dimension is independently evaluated: dimension -> observation ->
// evidence -> comparison -> implication (see analysis/comparison-analyzer.js).
// Like metricHistory/ratingTrajectory, this is computed on demand from
// already-persisted per-subject analyses — it is not itself persisted, so no
// schema/migration is needed to add Competitor Intelligence.
export function createComparisonResult({ id = generateId(), subjects, dimensions, generatedAt = nowIso() }) {
  if (!Array.isArray(subjects) || subjects.length < 2) {
    throw new Error('createComparisonResult requires at least 2 subjects');
  }
  if (!Array.isArray(dimensions)) {
    throw new Error('createComparisonResult requires a dimensions array');
  }
  return { id, subjects, dimensions, generatedAt };
}
