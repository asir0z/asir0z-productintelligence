import { createDiagnosticResult, createDiagnosticSignal } from '../domain/diagnostic.js';
import { assertKnownMetricKey } from '../domain/metric-registry.js';

export function runDiagnosticQuery({ question, metrics = [], findings = [], customerThemes = [] }) {
  assertKnownMetricKey(question.targetMetricKey);

  const targetObservation = metrics.find(m => m.key === question.targetMetricKey) || null;
  const signals = [];
  const limitations = [];

  if (!targetObservation || targetObservation.state !== 'AVAILABLE') {
    limitations.push(`Target metric ${question.targetMetricKey} is unavailable or insufficient.`);
    return createDiagnosticResult({
      targetMetricKey: question.targetMetricKey,
      targetObservation,
      signals,
      limitations
    });
  }

  // Example: associating VOC themes with customer_satisfaction concerns
  if (question.targetMetricKey === 'customer_satisfaction') {
    const complaints = findings.filter(f => (f.finding_type || f.findingType) === 'recurring_customer_complaint');
    
    if (complaints.length > 0) {
      for (const complaint of complaints) {
        // Find theme text from claim. In reality it's the `claim`, or we extract the theme from `customerThemes`
        const themeLabel = complaint.theme || 'recurring complaints';
        signals.push(createDiagnosticSignal({
          targetMetricKey: question.targetMetricKey,
          signalType: 'CUSTOMER_THEME',
          relationship: `Customer themes related to "${themeLabel}" are an evidence-backed candidate signal associated with customer satisfaction concerns. Causal attribution is not supported by current evidence.`,
          evidenceIds: complaint.evidence_ids || complaint.evidenceIds || [],
          temporalAlignment: 'UNKNOWN', // Without complex trajectory cross-checking
          strength: 'MODERATE',
          limitations: ['association observed but causality untested']
        }));
      }
    } else {
      limitations.push('No recurring customer themes found as candidate signals.');
    }
  } else {
    limitations.push(`No deterministic diagnostic rules are currently defined for target metric: ${question.targetMetricKey}.`);
  }

  return createDiagnosticResult({
    targetMetricKey: question.targetMetricKey,
    targetObservation,
    signals,
    limitations
  });
}
