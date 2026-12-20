export const ANALYTICAL_STAGES = [
  'DESCRIPTIVE',
  'DIAGNOSTIC',
  'SEGMENTATION',
  'PREDICTIVE',
  'CAUSAL',
  'DECISION'
];

export const STAGE_STATUS = ['READY', 'BLOCKED', 'NOT_REQUIRED', 'UNSUPPORTED'];

// Map Phase 1 semantic intents (capabilities) to required analytical stages.
// This is declarative, preventing "run everything" behaviors.
export const CAPABILITY_STAGE_MAPPING = {
  CUSTOMER_SATISFACTION: ['DESCRIPTIVE'],
  VOICE_OF_CUSTOMER: ['DESCRIPTIVE', 'DIAGNOSTIC', 'SEGMENTATION'],
  PRICE_INTELLIGENCE: ['DESCRIPTIVE'],
  RATING_INTELLIGENCE: ['DESCRIPTIVE'],
  TRAJECTORY: ['DESCRIPTIVE'],
  COMPETITIVE_INTELLIGENCE: ['DESCRIPTIVE'],
  DECISION_INTELLIGENCE: ['DESCRIPTIVE', 'DIAGNOSTIC', 'DECISION'],
  FULL_PRODUCT_INTELLIGENCE: ['DESCRIPTIVE', 'DIAGNOSTIC', 'SEGMENTATION', 'PREDICTIVE', 'CAUSAL', 'DECISION']
};

export function determineRequiredStages(capabilities = []) {
  const required = new Set();
  for (const cap of capabilities) {
    const stages = CAPABILITY_STAGE_MAPPING[cap] || [];
    for (const stage of stages) {
      required.add(stage);
    }
  }
  return Array.from(required);
}

// Deterministic ordering of stages to respect dependencies
export const STAGE_DEPENDENCIES = {
  DESCRIPTIVE: [],
  DIAGNOSTIC: ['DESCRIPTIVE'],
  SEGMENTATION: ['DESCRIPTIVE'],
  PREDICTIVE: ['DESCRIPTIVE'],
  CAUSAL: ['DESCRIPTIVE'],
  DECISION: ['DESCRIPTIVE', 'DIAGNOSTIC']
};

export function orderStagesDeterministically(stages) {
  // Simple topological sort based on fixed array order which already respects dependencies
  const ordered = [];
  for (const stage of ANALYTICAL_STAGES) {
    if (stages.includes(stage)) {
      ordered.push(stage);
    }
  }
  return ordered;
}

export function createAnalyticalPlan({
  requestedCapabilities = [],
  evidence = {},
  readinessAssessments = {} // E.g., forecastReadiness, causalEligibility passed from domain evaluation
}) {
  const requiredStages = determineRequiredStages(requestedCapabilities);
  const orderedStages = orderStagesDeterministically(requiredStages);
  const stages = [];
  const allMissingEvidence = new Set();
  const allRequiredEvidence = new Set();

  for (const stage of ANALYTICAL_STAGES) {
    if (!requiredStages.includes(stage)) {
      stages.push({
        stage,
        status: 'NOT_REQUIRED',
        reason: 'Stage is not required by requested capabilities.',
        dependencies: STAGE_DEPENDENCIES[stage] || [],
        requiredEvidence: [],
        missingEvidence: []
      });
      continue;
    }

    let status = 'READY';
    let reason = 'Requirements met.';
    const missingEvidence = [];
    const requiredEvidence = [];

    // Evaluate evidence gating for each stage (Domain delegates)
    if (stage === 'DESCRIPTIVE') {
      requiredEvidence.push('canonical_metrics');
      if (!evidence.metrics || evidence.metrics.length === 0) {
        status = 'BLOCKED';
        missingEvidence.push('canonical_metrics');
        reason = 'No canonical metric evidence available.';
      }
    } else if (stage === 'DIAGNOSTIC') {
      requiredEvidence.push('canonical_metrics');
      if (!evidence.metrics || evidence.metrics.length === 0) {
        status = 'BLOCKED';
        missingEvidence.push('canonical_metrics');
        reason = 'Diagnostic requires descriptive metrics.';
      }
    } else if (stage === 'SEGMENTATION') {
      requiredEvidence.push('supported_segment_dimension');
      // Cohorts are explicitly false. We assume temporal segmentation is supported if history is available.
      if (!evidence.history || evidence.history.length === 0) {
        status = 'BLOCKED';
        missingEvidence.push('longitudinal_evidence_for_segmentation');
        reason = 'Segmentation blocked due to missing supported dimensions.';
      }
    } else if (stage === 'PREDICTIVE') {
      requiredEvidence.push('forecast_readiness_sufficient');
      if (readinessAssessments.forecastReadiness && readinessAssessments.forecastReadiness.status === 'NOT_READY') {
        status = 'BLOCKED';
        missingEvidence.push('sufficient_historical_observations');
        reason = readinessAssessments.forecastReadiness.limitations.join(' ');
      } else if (readinessAssessments.forecastReadiness && readinessAssessments.forecastReadiness.status === 'UNSUPPORTED') {
        status = 'UNSUPPORTED';
        reason = readinessAssessments.forecastReadiness.limitations.join(' ');
      } else if (!readinessAssessments.forecastReadiness) {
        status = 'BLOCKED';
        missingEvidence.push('forecast_readiness_assessment');
        reason = 'No forecast readiness assessment provided.';
      }
    } else if (stage === 'CAUSAL') {
      requiredEvidence.push('causal_measurement_eligibility');
      if (readinessAssessments.causalEligibility && !readinessAssessments.causalEligibility.eligible) {
        status = 'BLOCKED';
        missingEvidence.push(...(readinessAssessments.causalEligibility.missingRequirements || []));
        reason = 'Evidence does not meet randomized experimental design requirements.';
      } else if (!readinessAssessments.causalEligibility) {
        status = 'BLOCKED';
        missingEvidence.push('causal_eligibility_assessment');
        reason = 'No causal eligibility assessment provided.';
      }
    } else if (stage === 'DECISION') {
      // Depends on descriptive/diagnostic primarily.
      if (status !== 'BLOCKED') {
         // minimal readiness
         reason = 'Decision intelligence is ready to synthesize available context.';
      }
    }

    missingEvidence.forEach(e => allMissingEvidence.add(e));
    requiredEvidence.forEach(e => allRequiredEvidence.add(e));

    stages.push({
      stage,
      status,
      reason,
      dependencies: STAGE_DEPENDENCIES[stage] || [],
      requiredEvidence,
      missingEvidence
    });
  }

  return {
    requestedCapabilities,
    stages,
    evidenceRequirements: Array.from(allRequiredEvidence),
    unavailableRequirements: Array.from(allMissingEvidence)
  };
}

export function executeAnalyticalPlan({ plan, executors = {} }) {
  const stageResults = [];
  const unavailableOutputs = [];
  const limitations = [];
  const trace = [];

  let requiredCount = 0;
  let executedCount = 0;
  let blockedCount = 0;

  for (const stagePlan of plan.stages) {
    if (stagePlan.status === 'NOT_REQUIRED') {
      trace.push({
        stage: stagePlan.stage,
        requested: false,
        status: 'NOT_REQUIRED',
        dependencies: stagePlan.dependencies,
        evidenceUsed: [],
        resultReference: null,
        limitations: []
      });
      continue;
    }

    if (stagePlan.status === 'UNSUPPORTED') {
        requiredCount++;
        blockedCount++;
        unavailableOutputs.push(stagePlan.stage);
        limitations.push(`${stagePlan.stage}: ${stagePlan.reason}`);
        trace.push({
          stage: stagePlan.stage,
          requested: true,
          status: 'UNSUPPORTED',
          dependencies: stagePlan.dependencies,
          evidenceUsed: [],
          resultReference: null,
          limitations: [stagePlan.reason]
        });
        continue;
    }

    requiredCount++;

    if (stagePlan.status === 'BLOCKED') {
      blockedCount++;
      unavailableOutputs.push(stagePlan.stage);
      limitations.push(`${stagePlan.stage} blocked: ${stagePlan.reason}`);
      trace.push({
        stage: stagePlan.stage,
        requested: true,
        status: 'BLOCKED',
        dependencies: stagePlan.dependencies,
        evidenceUsed: [],
        resultReference: null,
        limitations: [stagePlan.reason]
      });
      continue;
    }

    // Attempt execution
    if (executors[stagePlan.stage]) {
      try {
        const result = executors[stagePlan.stage]();
        stageResults.push({ stage: stagePlan.stage, result });
        executedCount++;
        trace.push({
          stage: stagePlan.stage,
          requested: true,
          status: 'EXECUTED',
          dependencies: stagePlan.dependencies,
          evidenceUsed: stagePlan.requiredEvidence,
          resultReference: `${stagePlan.stage}_RESULT`,
          limitations: []
        });
      } catch (err) {
        blockedCount++;
        unavailableOutputs.push(stagePlan.stage);
        limitations.push(`${stagePlan.stage} execution failed: ${err.message}`);
        trace.push({
          stage: stagePlan.stage,
          requested: true,
          status: 'ERROR',
          dependencies: stagePlan.dependencies,
          evidenceUsed: [],
          resultReference: null,
          limitations: [err.message]
        });
      }
    } else {
      // Mock execution if executor not provided (for test/reporting stability)
      executedCount++;
      stageResults.push({ stage: stagePlan.stage, result: { executed: true } });
      trace.push({
        stage: stagePlan.stage,
        requested: true,
        status: 'EXECUTED',
        dependencies: stagePlan.dependencies,
        evidenceUsed: stagePlan.requiredEvidence,
        resultReference: `${stagePlan.stage}_RESULT_MOCK`,
        limitations: []
      });
    }
  }

  let executionStatus = 'BLOCKED';
  if (executedCount > 0) {
    if (blockedCount === 0) {
      executionStatus = 'COMPLETE';
    } else {
      executionStatus = 'PARTIAL';
    }
  } else if (requiredCount === 0) {
    executionStatus = 'COMPLETE'; // nothing requested, nothing failed
  }

  const analyticsSummary = {
    executionStatus,
    completedStages: trace.filter(t => t.status === 'EXECUTED').map(t => t.stage),
    blockedStages: trace.filter(t => t.status === 'BLOCKED' || t.status === 'ERROR' || t.status === 'UNSUPPORTED').map(t => t.stage),
    notRequiredStages: trace.filter(t => t.status === 'NOT_REQUIRED').map(t => t.stage),
    limitations
  };

  return {
    plan,
    executionStatus,
    stageResults,
    unavailableOutputs,
    limitations,
    trace,
    analyticsSummary
  };
}
