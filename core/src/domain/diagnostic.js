import { assertKnownMetricKey } from './metric-registry.js';

export const SIGNAL_TYPES = [
  'METRIC_CHANGE',
  'CUSTOMER_THEME',
  'COMPETITIVE_DELTA',
  'TEMPORAL_COOCCURRENCE',
  'DATA_QUALITY_LIMITATION'
];

export const TEMPORAL_ALIGNMENT = ['ALIGNED', 'UNKNOWN', 'INSUFFICIENT'];
export const DIAGNOSTIC_STRENGTH = ['STRONG', 'MODERATE', 'WEAK', 'INSUFFICIENT'];

export function createDiagnosticQuestion({ targetMetricKey, subject }) {
  assertKnownMetricKey(targetMetricKey);
  if (!subject) throw new Error('DiagnosticQuestion requires a subject');
  return { targetMetricKey, subject };
}

export function createDiagnosticSignal({
  targetMetricKey,
  signalType,
  signalMetricKey = null,
  direction = null,
  relationship,
  evidenceIds = [],
  temporalAlignment = 'UNKNOWN',
  strength = 'INSUFFICIENT',
  limitations = []
}) {
  assertKnownMetricKey(targetMetricKey);
  if (signalMetricKey) assertKnownMetricKey(signalMetricKey);
  if (!SIGNAL_TYPES.includes(signalType)) throw new Error(`Invalid signalType: ${signalType}`);
  if (!TEMPORAL_ALIGNMENT.includes(temporalAlignment)) throw new Error(`Invalid temporalAlignment: ${temporalAlignment}`);
  if (!DIAGNOSTIC_STRENGTH.includes(strength)) throw new Error(`Invalid strength: ${strength}`);
  
  // Verify relationship language (naive check)
  const lowerRel = relationship.toLowerCase();
  const forbidden = ['caused', 'led to', 'resulted in', 'drove', 'responsible for', 'because of'];
  for (const f of forbidden) {
    if (lowerRel.includes(f)) {
      throw new Error(`Forbidden causal language in relationship: "${relationship}" contains "${f}"`);
    }
  }

  return {
    targetMetricKey,
    signalType,
    signalMetricKey,
    direction,
    relationship,
    evidenceIds,
    temporalAlignment,
    strength,
    limitations
  };
}

export function createDiagnosticResult({
  targetMetricKey,
  targetObservation = null,
  signals = [],
  limitations = []
}) {
  assertKnownMetricKey(targetMetricKey);
  
  return {
    targetMetricKey,
    targetObservation,
    signals,
    limitations,
    causalClaimSupported: false // Hardcoded per requirements
  };
}
