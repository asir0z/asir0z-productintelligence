import { generateId, nowIso } from './ids.js';
import { assertKnownMetricKey } from './metric-registry.js';

// A DecisionItem is one candidate opportunity, in the exact shape the
// mission specified: observation -> evidence -> context -> temporal signal
// -> opportunity -> confidence -> missing evidence -> next best information.
// Every item must cite at least one evidence id — an opportunity with no
// evidence is not a decision item, it's a guess.
export const DECISION_CONFIDENCE_LEVELS = ['LOW', 'MEDIUM', 'HIGH'];
export const DECISION_CLASSIFICATIONS = ['OPPORTUNITY', 'THREAT', 'ADVANTAGE', 'WEAKNESS'];
export const DECISION_PRIORITY_LEVELS = ['LOW', 'MEDIUM', 'HIGH'];
export const DECISION_SUFFICIENCY_LEVELS = ['INSUFFICIENT', 'PARTIAL', 'SUFFICIENT'];
export const VERIFICATION_STRATEGIES = ['OBSERVATIONAL_MONITORING', 'EXPERIMENT', 'UNKNOWN'];

export function createDecisionItem({
  id = generateId(),
  classification = null,
  observation,
  evidenceIds,
  context = null,
  temporalSignal = null,
  opportunity,
  expectedOutcome = null,
  verificationMetricKeys = [],
  confidence,
  priority = 'LOW',
  priorityReasons = [],
  decisionSufficiency = 'PARTIAL',
  knowledgeGaps = [],
  missingEvidence = [],
  nextBestInformation = [],
  diagnosticSignals = [],
  sourceDomains = [],
  messageKey = null,
  messageParams = null,
  verificationStrategy = 'UNKNOWN',
}) {
  if (classification !== null && !DECISION_CLASSIFICATIONS.includes(classification)) {
    throw new Error(`createDecisionItem: invalid classification "${classification}"`);
  }
  if (typeof observation !== 'string' || observation === '') {
    throw new Error('createDecisionItem requires a non-empty observation');
  }
  if (typeof opportunity !== 'string' || opportunity === '') {
    throw new Error('createDecisionItem requires a non-empty opportunity');
  }
  if (!Array.isArray(evidenceIds) || evidenceIds.length === 0) {
    throw new Error('createDecisionItem must cite at least one evidence id');
  }
  if (expectedOutcome !== null) {
    if (typeof expectedOutcome !== 'string' || expectedOutcome === '') {
      throw new Error('createDecisionItem requires a non-empty expectedOutcome if provided');
    }
  }
  if (!Array.isArray(verificationMetricKeys)) {
    throw new Error('createDecisionItem requires verificationMetricKeys to be an array');
  }
  if (verificationMetricKeys.some((k) => typeof k !== 'string' || k === '')) {
    throw new Error('createDecisionItem requires verificationMetricKeys to contain only non-empty strings');
  }
  verificationMetricKeys.forEach(assertKnownMetricKey);
  if (!DECISION_CONFIDENCE_LEVELS.includes(confidence)) {
    throw new Error(`createDecisionItem: invalid confidence "${confidence}"`);
  }
  if (!DECISION_PRIORITY_LEVELS.includes(priority)) {
    throw new Error(`createDecisionItem: invalid priority "${priority}"`);
  }
  if (!Array.isArray(priorityReasons)) {
    throw new Error('createDecisionItem requires priorityReasons to be an array');
  }
  if (priorityReasons.some((k) => typeof k !== 'string' || k === '')) {
    throw new Error('createDecisionItem requires priorityReasons to contain only non-empty strings');
  }
  if (!DECISION_SUFFICIENCY_LEVELS.includes(decisionSufficiency)) {
    throw new Error(`createDecisionItem: invalid decisionSufficiency "${decisionSufficiency}"`);
  }
  if (!Array.isArray(knowledgeGaps)) {
    throw new Error('createDecisionItem requires knowledgeGaps to be an array');
  }
  if (knowledgeGaps.some((k) => typeof k !== 'string' || k === '')) {
    throw new Error('createDecisionItem requires knowledgeGaps to contain only non-empty strings');
  }
  if (!VERIFICATION_STRATEGIES.includes(verificationStrategy)) {
    throw new Error(`createDecisionItem: invalid verificationStrategy "${verificationStrategy}"`);
  }
  return {
    id,
    classification,
    observation,
    evidenceIds,
    context,
    temporalSignal,
    opportunity,
    expectedOutcome,
    verificationMetricKeys,
    confidence,
    priority,
    priorityReasons,
    decisionSufficiency,
    knowledgeGaps,
    missingEvidence,
    nextBestInformation,
    diagnosticSignals,
    sourceDomains,
    // messageKey identifies which decision-analyzer.js template produced
    // this item's observation/context/opportunity; messageParams carries the
    // small set of primitives (a dimension key, a competitor's label, a
    // percentage) a locale-specific renderer needs to recompose the same
    // semantic content in another language. Both are additive/optional —
    // English rendering never reads them, it uses observation/context/
    // opportunity verbatim exactly as before this field existed. See
    // rendering/decision-i18n.js.
    messageKey,
    messageParams,
    verificationStrategy,
  };
}

// A DecisionOutput bundles every candidate item for one product's decision
// synthesis pass, plus GLOBAL missing-evidence/next-best-information — gaps
// that aren't specific to one item (e.g. "no competitor comparison was
// provided at all"). Absence of evidence must never read as evidence of
// absence: an empty `items` array does not mean "no opportunities exist," it
// means "none were found GIVEN the evidence actually available" — that
// distinction is exactly what the global fields exist to make explicit.
export function createDecisionOutput({
  id = generateId(),
  listingId,
  items,
  decisionSufficiency = 'PARTIAL',
  knowledgeGaps = [],
  missingEvidence = [],
  nextBestInformation = [],
  inputsUsed,
  generatedAt = nowIso(),
}) {
  if (typeof listingId !== 'string' || listingId === '') {
    throw new Error('createDecisionOutput requires a listingId');
  }
  if (!Array.isArray(items)) {
    throw new Error('createDecisionOutput requires an items array');
  }
  if (!inputsUsed || typeof inputsUsed !== 'object') {
    throw new Error('createDecisionOutput requires an inputsUsed record (which domains fed this pass)');
  }
  if (!DECISION_SUFFICIENCY_LEVELS.includes(decisionSufficiency)) {
    throw new Error(`createDecisionOutput: invalid decisionSufficiency "${decisionSufficiency}"`);
  }
  if (!Array.isArray(knowledgeGaps)) {
    throw new Error('createDecisionOutput requires knowledgeGaps to be an array');
  }
  return { id, listingId, items, decisionSufficiency, knowledgeGaps, missingEvidence, nextBestInformation, inputsUsed, generatedAt };
}
