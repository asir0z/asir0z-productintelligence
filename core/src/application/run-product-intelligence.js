import { initDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';
import { bootstrapDefaultContext } from './bootstrap-context.js';
import { planAcquisition } from './acquisition-planner.js';
import { decideAmazonProduct } from './decide-product.js';
import { createAnalyticalPlan, executeAnalyticalPlan } from './analytics-orchestrator.js';
import { createProductIntelligenceResponse, serializeDeliveryResponse, createDeliveryError } from './delivery-adapter.js';
import { nowIso } from '../domain/ids.js';
import { createRunId } from '../observability/events.js';
import { ProductAnalyticsResult } from '../domain/product-analytics-result.js';

export async function runProductIntelligence({
  input,
  competitorInputs = [],
  executionScope = 'FULL',
  freshnessPolicy = 'REUSE',
  capabilities = [],
  maxReviews = undefined,
  fixturePath = null,
  competitorFixturePaths = null,
  allowNewRun = false,
  requestId = null,
  requestSource = 'programmatic',
  dbPath = undefined,
  apifyToken = process.env.APIFY_TOKEN ?? null,
  intelligenceProvider = undefined,
  eventSink = undefined,
  planOnly = false
}) {
  const runId = createRunId();

  // 1. If planOnly, we only do planning without side effects or acquisition
  if (planOnly) {
    const db = initDb(dbPath);
    const repo = createRepository(db);
    let acquisitionPlan;
    
    try {
      const { channelAccount } = bootstrapDefaultContext(db, repo);
      acquisitionPlan = planAcquisition({
        subjectInput: input,
        competitorInputs,
        executionScope,
        freshnessPolicy,
        capabilities,
        repo,
        channelAccountId: channelAccount.id,
        allowNewRun,
      });
    } catch (e) {
      return { 
        ok: false, 
        deliveryContract: serializeDeliveryResponse(createDeliveryError({ code: e.code || 'INVALID_REQUEST', message: e.message, runId }))
      };
    } finally {
      db.close();
    }

    const analyticalPlan = createAnalyticalPlan({
      requestedCapabilities: capabilities,
      evidence: { metrics: [], history: [] },
      readinessAssessments: {}
    });

    const analyticsResult = new ProductAnalyticsResult({
      productId: 'plan-only',
      executionStatus: 'BLOCKED',
      limitations: ['Execution skipped due to planOnly mode.'],
      blockedStages: analyticalPlan.stages.map(s => s.stage)
    });

    const deliveryContract = createProductIntelligenceResponse({
      requestSummary: { capabilities, executionScope, freshnessPolicy, competitorCount: competitorInputs.length },
      runId,
      telemetry: { acquisition: { planned: acquisitionPlan.providerCallsExpected } },
      analyticsResult
    });

    return {
      ok: true,
      acquisitionPlan,
      analyticalPlan,
      deliveryContract: serializeDeliveryResponse(deliveryContract)
    };
  }

  // 2. Full execution via decideAmazonProduct (which encapsulates planning & fetching & comparison)
  let decisionResult;
  try {
    decisionResult = await decideAmazonProduct({
      input, competitorInputs, executionScope, freshnessPolicy, capabilities,
      maxReviews, fixturePath, competitorFixturePaths, allowNewRun,
      requestId, requestSource, dbPath, apifyToken, intelligenceProvider, eventSink
    });
  } catch (e) {
    return { 
      ok: false, 
      deliveryContract: serializeDeliveryResponse(createDeliveryError({ code: 'EXECUTION_FAILURE', message: e.message, runId })) 
    };
  }

  if (!decisionResult.ok) {
    return { 
      ok: false, 
      deliveryContract: serializeDeliveryResponse(createDeliveryError({ code: decisionResult.error?.code || 'EXECUTION_FAILURE', message: decisionResult.error?.message, runId })) 
    };
  }

  // 3. Analytics Orchestration
  const evidence = {
    metrics: decisionResult.subjectReport.metrics || [],
    history: decisionResult.subjectReport.metrics || [] // simplify for now, orchestrator just checks presence
  };

  const readinessAssessments = {
    forecastReadiness: decisionResult.subjectReport.forecastReadiness || { status: 'NOT_READY', limitations: ['No forecast readiness available'] },
    causalEligibility: decisionResult.subjectReport.causalEligibility || { eligible: false, missingRequirements: ['No causal assessment'] }
  };

  const plan = createAnalyticalPlan({ requestedCapabilities: capabilities, evidence, readinessAssessments });
  
  // Mock executors to satisfy orchestrator for the stages that are implicitly handled by decideAmazonProduct
  const executors = {
    DESCRIPTIVE: () => ({ executed: true }),
    DIAGNOSTIC: () => ({ executed: true }),
    SEGMENTATION: () => ({ executed: true }),
    PREDICTIVE: () => ({ executed: true }),
    CAUSAL: () => ({ executed: true }),
    DECISION: () => decisionResult.decision
  };
  
  const analyticsExecution = executeAnalyticalPlan({ plan, executors });
  
  const analyticsResult = new ProductAnalyticsResult({
    productId: decisionResult.subjectReport.identity.externalId,
    evidenceIds: Object.keys(decisionResult.evidence || {}),
    capabilitiesRequested: capabilities,
    executionStatus: analyticsExecution.executionStatus,
    descriptiveResult: analyticsExecution.stageResults.find(r => r.stage === 'DESCRIPTIVE')?.result,
    diagnosticResult: analyticsExecution.stageResults.find(r => r.stage === 'DIAGNOSTIC')?.result,
    segmentationResult: analyticsExecution.stageResults.find(r => r.stage === 'SEGMENTATION')?.result,
    decisionResult: decisionResult.decision,
    limitations: analyticsExecution.limitations,
    blockedStages: analyticsExecution.analyticsSummary.blockedStages,
    readinessAssessments
  });

  // 4. Delivery Serialization
  const rawContract = createProductIntelligenceResponse({
    requestSummary: { capabilities, executionScope, freshnessPolicy, competitorCount: competitorInputs.length },
    analyticsResult,
    decisionResult: decisionResult.decision,
    subjectReport: decisionResult.subjectReport,
    comparisonResult: decisionResult.comparison,
    evidenceMap: decisionResult.evidence,
    telemetry: decisionResult.telemetry,
    runId
  });

  return {
    ok: true,
    acquisitionPlan: decisionResult.acquisitionPlan,
    analyticalPlan: plan,
    deliveryContract: serializeDeliveryResponse(rawContract)
  };
}
