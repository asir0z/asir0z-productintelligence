// A Finding is an evidence-backed interpretation (see
// docs/planning/PRODUCT-INTELLIGENCE-V1-DOMAIN-SPEC.md §9) — never raw AI
// prose. This factory shapes a *draft* Finding produced by the deterministic
// analyzer, in the exact parameter shape repository.js#createFinding
// expects, before it becomes a persisted row with a real id.
export const FINDING_IMPORTANCE = ['LOW', 'MEDIUM', 'HIGH'];

export function createFindingDraft({
  findingType,
  claim,
  importance = null,
  confidence = null,
  method = null,
  evidenceIds = [],
}) {
  if (typeof findingType !== 'string' || findingType === '') {
    throw new Error('createFindingDraft requires a non-empty findingType');
  }
  if (typeof claim !== 'string' || claim === '') {
    throw new Error('createFindingDraft requires a non-empty claim');
  }
  if (importance !== null && !FINDING_IMPORTANCE.includes(importance)) {
    throw new Error(`createFindingDraft: invalid importance "${importance}"`);
  }
  if (!Array.isArray(evidenceIds) || evidenceIds.length === 0) {
    throw new Error(`createFindingDraft: "${findingType}" must cite at least one evidence id`);
  }
  return { findingType, claim, importance, confidence, method, evidenceIds };
}
