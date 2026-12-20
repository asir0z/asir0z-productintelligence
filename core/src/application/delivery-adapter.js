import { nowIso } from '../domain/ids.js';

export const SCHEMA_VERSION = '1.0';

export function createProductIntelligenceResponse({
  requestSummary = {},
  analyticsResult = null,
  decisionResult = null,
  subjectReport = null,
  comparisonResult = null,
  evidenceMap = {},
  telemetry = {},
  runId = null
}) {
  
  // 4. SUBJECT IDENTITY
  const subject = subjectReport ? subjectReport.identity : { platform: 'unknown', externalId: 'unknown', canonicalUrl: null };
  const summary = subjectReport ? subjectReport.summary : null;

  // 5. REQUEST SUMMARY
  const request = {
    capabilities: requestSummary.capabilities ?? [],
    executionScope: requestSummary.executionScope ?? 'UNKNOWN',
    freshnessPolicy: requestSummary.freshnessPolicy ?? 'UNKNOWN',
    competitorsRequested: requestSummary.competitorCount ?? 0
  };

  // 6. INTELLIGENCE SECTION
  // Compose existing reports without recalculation
  const intelligence = {
    metrics: subjectReport ? subjectReport.metrics : [],
    findings: subjectReport ? subjectReport.findings : [],
    customerThemes: subjectReport ? subjectReport.customerThemes : [],
    changeSince: subjectReport ? subjectReport.changeSince : null,
    comparison: comparisonResult ? {
      subjects: comparisonResult.subjects,
      dimensions: comparisonResult.dimensions
    } : null
  };

  // 7. ANALYTICS SECTION
  // From ProductAnalyticsResult or equivalent orchestration output
  const analytics = analyticsResult ? {
    executionStatus: analyticsResult.executionStatus,
    stagesCompleted: analyticsResult.hasDescriptive ? ['DESCRIPTIVE', ...(analyticsResult.hasDiagnostic() ? ['DIAGNOSTIC'] : []), ...(analyticsResult.hasSegmentation() ? ['SEGMENTATION'] : [])] : [],
    stagesBlocked: analyticsResult.blockedStages || [],
    forecastReadiness: analyticsResult.readinessAssessments?.forecastReadiness?.status || 'UNKNOWN',
    causalEligibility: analyticsResult.readinessAssessments?.causalEligibility ? (analyticsResult.readinessAssessments.causalEligibility.eligible ? 'ELIGIBLE' : 'INELIGIBLE') : 'UNKNOWN'
  } : {
    executionStatus: 'UNKNOWN',
    stagesCompleted: [],
    stagesBlocked: [],
    forecastReadiness: 'UNKNOWN',
    causalEligibility: 'UNKNOWN'
  };

  // 8. DECISION SECTION
  const decisions = decisionResult ? {
    id: decisionResult.id,
    sufficiency: decisionResult.decisionSufficiency,
    primaryDecision: decisionResult.items && decisionResult.items.length > 0 ? decisionResult.items[0] : null,
    alternatives: decisionResult.items && decisionResult.items.length > 1 ? decisionResult.items.slice(1) : [],
    knowledgeGaps: decisionResult.knowledgeGaps || []
  } : null;

  // 9. QUALITY SECTION
  const quality = {
    dataCompleteness: subjectReport ? `${subjectReport.summary.availableMetricCount}/${subjectReport.summary.metricCount}` : 'UNKNOWN',
    decisionSufficiency: decisionResult ? decisionResult.decisionSufficiency : 'UNKNOWN',
    // Do not invent an overall AI confidence score.
  };

  // 10. LIMITATIONS / UNAVAILABLE
  const limitations = {
    unavailableMetrics: subjectReport ? subjectReport.metrics.filter(m => m.state === 'UNAVAILABLE').map(m => m.key) : [],
    orchestrationLimitations: analyticsResult?.limitations || [],
    knowledgeGaps: decisionResult?.knowledgeGaps || []
  };

  // 11. PROVENANCE
  // Convert internal evidence map to array of safe references
  const evidence = Object.entries(evidenceMap).map(([id, ev]) => ({
    evidenceId: id,
    evidenceType: ev.evidenceType,
    sourceType: ev.sourceType,
    capturedAt: ev.capturedAt,
    // Exclude full rawValue to keep the payload tight, unless required. We provide references.
    confidence: ev.confidence
  }));

  // 12. EXECUTION / COST TELEMETRY
  const execution = {
    runId,
    generatedAt: nowIso(),
    telemetry: {
      acquisitionAttempted: telemetry.acquisition?.attempted ?? 0,
      acquisitionSucceeded: telemetry.acquisition?.succeeded ?? 0,
      cacheReused: telemetry.acquisition?.cacheReused ?? 0,
      modelAttempted: telemetry.model?.attempted ?? 0,
      planReconciliation: telemetry.planReconciliation ?? 'UNKNOWN'
    }
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    subject,
    summary,
    request,
    intelligence,
    analytics,
    decisions,
    quality,
    limitations,
    evidence,
    execution
  };
}

export function serializeDeliveryResponse(response) {
  // Deep clone and strip any undefined, functions, or sensitive keys like internal paths
  // JSON.stringify handles functions and undefined by removing them.
  const serializedStr = JSON.stringify(response, (key, value) => {
    // Redaction boundary: strip any accidental secrets
    if (key.toLowerCase().includes('apikey') || key.toLowerCase().includes('token') || key.toLowerCase().includes('secret') || key.toLowerCase().includes('authorization')) {
      return '[REDACTED]';
    }
    // Remove internal stack traces from generic errors if any accidentally leaked
    if (key === 'stack' && typeof value === 'string') {
      return '[REDACTED_STACK_TRACE]';
    }
    // We don't expose raw prompts / chain of thought here
    if (key === 'prompt' || key === 'chainOfThought') {
      return '[REDACTED_INTERNAL_LOGIC]';
    }
    return value;
  });

  return JSON.parse(serializedStr);
}

// 20. ERROR CONTRACT
export function createDeliveryError({ code, message, runId }) {
  const allowedCodes = [
    'INVALID_REQUEST',
    'NEEDS_CLARIFICATION',
    'UNSUPPORTED_CAPABILITY',
    'EVIDENCE_UNAVAILABLE',
    'EXECUTION_FAILURE',
    'ERROR'
  ];
  
  const safeCode = allowedCodes.includes(code) ? code : 'EXECUTION_FAILURE';
  
  return {
    schemaVersion: SCHEMA_VERSION,
    ok: false,
    error: {
      code: safeCode,
      message: message || 'An execution failure occurred.'
    },
    execution: {
      runId,
      generatedAt: nowIso()
    }
  };
}
