// Evaluation-only helper: compares the SAME semantic decision across two
// ProductIntelligenceResponse v1.0 contracts (BEFORE vs AFTER new evidence).
// It reads DecisionItems as produced by the real pipeline and never creates
// or mutates them. Not production code; used by golden tests.

// Lift is qualitative on purpose — there is no principled numeric
// sufficiency score in the architecture, so none is invented here.
//   FULL     — decision became SUFFICIENT (was not before)
//   MATERIAL — gaps resolved/narrowed AND new verification metric AND new cited evidence
//   NARROWED — gaps resolved/narrowed without a new verification metric or cited evidence
//   NONE     — knowledge gaps unchanged
export const SUFFICIENCY_LIFT = Object.freeze(['NONE', 'NARROWED', 'MATERIAL', 'FULL']);

export function decisionItemsOf(contract) {
  const d = contract?.decisions;
  if (!d) return [];
  return [d.primaryDecision, ...(d.alternatives ?? [])].filter(Boolean);
}

// Generated DecisionItem ids are fresh UUIDs per synthesis, so they cannot
// match across re-analysis. A decision is identified by its classification,
// its message template, and the quoted theme in its observation.
export function decisionIdentity(item) {
  const theme = /theme "([^"]+)"/.exec(item.observation ?? '')?.[1] ?? null;
  return `${item.classification}|${item.messageKey ?? ''}|${theme ?? ''}`;
}

export function findDecision(contract, identity) {
  const matches = decisionItemsOf(contract).filter((i) => decisionIdentity(i) === identity);
  if (matches.length > 1) throw new Error(`ambiguous decision identity: ${identity}`);
  return matches[0] ?? null;
}

const minus = (a, b) => a.filter((x) => !b.includes(x));

export function decisionEvidenceDelta(before, after) {
  if (!before || !after) throw new Error('decisionEvidenceDelta requires both decisions');
  const identity = decisionIdentity(before);
  if (decisionIdentity(after) !== identity) throw new Error('decisions do not share an identity');

  const removedGaps = minus(before.knowledgeGaps, after.knowledgeGaps);
  const newGaps = minus(after.knowledgeGaps, before.knowledgeGaps);
  // A gap replaced by a more specific one is narrowed; a gap that vanished
  // with no replacement is resolved.
  const narrowedKnowledgeGaps = removedGaps.length > 0 && newGaps.length > 0 ? [{ from: removedGaps, to: newGaps }] : [];
  const resolvedKnowledgeGaps = newGaps.length === 0 ? removedGaps : [];

  const delta = {
    decisionIdentity: identity,
    beforeSufficiency: before.decisionSufficiency,
    afterSufficiency: after.decisionSufficiency,
    sufficiencyStatusChanged: before.decisionSufficiency !== after.decisionSufficiency,
    addedMetricKeys: minus(after.verificationMetricKeys, before.verificationMetricKeys),
    removedMetricKeys: minus(before.verificationMetricKeys, after.verificationMetricKeys),
    addedEvidenceIds: minus(after.evidenceIds, before.evidenceIds),
    addedSourceDomains: minus(after.sourceDomains, before.sourceDomains),
    resolvedKnowledgeGaps,
    narrowedKnowledgeGaps,
    remainingKnowledgeGaps: after.knowledgeGaps,
    confidenceChanged: before.confidence !== after.confidence,
    priorityChanged: before.priority !== after.priority,
    classificationChanged: before.classification !== after.classification,
    expectedOutcomeChanged: before.expectedOutcome !== after.expectedOutcome,
  };
  delta.sufficiencyLift = liftOf(delta);
  return delta;
}

function liftOf(delta) {
  if (delta.afterSufficiency === 'SUFFICIENT' && delta.beforeSufficiency !== 'SUFFICIENT') return 'FULL';
  const gapsMoved = delta.resolvedKnowledgeGaps.length > 0 || delta.narrowedKnowledgeGaps.length > 0;
  if (!gapsMoved) return 'NONE';
  if (delta.addedMetricKeys.length > 0 && delta.addedEvidenceIds.length > 0) return 'MATERIAL';
  return 'NARROWED';
}
