import { test } from 'node:test';
import * as assert from 'node:assert';
import { decideAmazonProduct } from '../../src/application/decide-product.js';
import { createAnalyticalPlan, executeAnalyticalPlan } from '../../src/application/analytics-orchestrator.js';
import { ProductAnalyticsResult } from '../../src/domain/product-analytics-result.js';
import { createProductIntelligenceResponse, serializeDeliveryResponse } from '../../src/application/delivery-adapter.js';
import { join } from 'node:path';
import { cwd } from 'node:process';

// A mock executor to map the output of decideAmazonProduct to the expected stage results.
// In reality, decideAmazonProduct already does descriptive/diagnostic/segmentation based on the domain logic.
const mockStageResults = (decisionResult) => ({
  DESCRIPTIVE: () => decisionResult.subjectReport.metrics,
  DIAGNOSTIC: () => decisionResult.subjectReport.findings,
  SEGMENTATION: () => decisionResult.subjectReport.customerThemes,
  PREDICTIVE: () => ({ forecastReadiness: { status: 'NOT_READY' } }),
  CAUSAL: () => ({ causalEligibility: { eligible: false } }),
  DECISION: () => decisionResult.decision
});

test('Delivery Contract Golden Tests', async (t) => {
  const fixturePath = join(cwd(), 'test', 'fixtures', 'amazon', 'raw-product.json');
  
  // Create an isolated in-memory DB for pure deterministic execution
  const dbPath = ':memory:';

  await t.test('17. & 19. GOLDEN JSON CONTRACT RESPONSE (FULL REQUEST)', async () => {
    
    // 1. App Execution Boundary
    const capabilities = ['FULL_PRODUCT_INTELLIGENCE'];
    const decisionResult = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0COMPETE1'],
      competitorFixturePaths: [fixturePath],
      capabilities,
      executionScope: 'FULL',
      freshnessPolicy: 'NEW',
      fixturePath,
      allowNewRun: true,
      requestId: 'REQ-123',
      requestSource: 'test',
      dbPath
    });

    if (!decisionResult.ok) { console.error(decisionResult.error); }
    assert.strictEqual(decisionResult.ok, true);

    // 2. Orchestration Boundary
    const plan = createAnalyticalPlan({
      requestedCapabilities: capabilities,
      evidence: { metrics: decisionResult.subjectReport.metrics, history: [] },
      readinessAssessments: {
        forecastReadiness: { status: 'NOT_READY', limitations: ['insufficient history'] },
        causalEligibility: { eligible: false, missingRequirements: ['observational only'] }
      }
    });

    const exec = executeAnalyticalPlan({ plan, executors: mockStageResults(decisionResult) });

    const analyticsResult = new ProductAnalyticsResult({
      productId: decisionResult.subjectReport.identity.externalId,
      executionStatus: exec.executionStatus,
      descriptiveResult: exec.stageResults.find(r => r.stage === 'DESCRIPTIVE')?.result || null,
      diagnosticResult: exec.stageResults.find(r => r.stage === 'DIAGNOSTIC')?.result || null,
      segmentationResult: exec.stageResults.find(r => r.stage === 'SEGMENTATION')?.result || null,
      predictiveResult: exec.stageResults.find(r => r.stage === 'PREDICTIVE')?.result || null,
      causalResult: exec.stageResults.find(r => r.stage === 'CAUSAL')?.result || null,
      decisionResult: exec.stageResults.find(r => r.stage === 'DECISION')?.result || null,
      limitations: exec.limitations,
      blockedStages: exec.analyticsSummary.blockedStages,
      readinessAssessments: {
        forecastReadiness: { status: 'NOT_READY', limitations: ['insufficient history'] },
        causalEligibility: { eligible: false, missingRequirements: ['observational only'] }
      },
      epistemicMaturity: 'BOUNDED'
    });

    // 3. Delivery Adapter Boundary
    const response = createProductIntelligenceResponse({
      requestSummary: { capabilities, executionScope: 'FULL' },
      analyticsResult,
      decisionResult: decisionResult.decision,
      subjectReport: decisionResult.subjectReport,
      comparisonResult: decisionResult.comparison,
      evidenceMap: decisionResult.evidence,
      telemetry: decisionResult.telemetry,
      runId: decisionResult.runId
    });

    const serialized = serializeDeliveryResponse(response);

    // Golden assertions
    assert.strictEqual(serialized.schemaVersion, '1.0');
    assert.strictEqual(serialized.subject.externalId, 'B0FIXTURE1');
    assert.deepStrictEqual(serialized.request.capabilities, ['FULL_PRODUCT_INTELLIGENCE']);
    assert.ok(serialized.intelligence.metrics.length > 0);
    assert.strictEqual(serialized.analytics.executionStatus, 'PARTIAL');
    assert.deepStrictEqual(serialized.analytics.stagesCompleted, ['DESCRIPTIVE', 'DIAGNOSTIC']);
    assert.deepStrictEqual(serialized.analytics.stagesBlocked, ['SEGMENTATION', 'PREDICTIVE', 'CAUSAL']);
    assert.strictEqual(serialized.analytics.forecastReadiness, 'NOT_READY');
    assert.strictEqual(serialized.analytics.causalEligibility, 'INELIGIBLE');
    
    assert.ok(serialized.decisions.sufficiency);
    assert.ok(serialized.quality.decisionSufficiency);
    
    assert.ok(serialized.evidence.length >= 0);
    assert.ok(serialized.execution.runId);
  });

  await t.test('18. MINIMAL REQUEST RESPONSE (NARROW)', async () => {
    const capabilities = ['CUSTOMER_SATISFACTION'];
    
    const decisionResult = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      capabilities,
      executionScope: 'FULL',
      freshnessPolicy: 'NEW',
      fixturePath,
      allowNewRun: true,
      requestId: 'REQ-124',
      requestSource: 'test',
      dbPath
    });

    const plan = createAnalyticalPlan({
      requestedCapabilities: capabilities,
      evidence: { metrics: decisionResult.subjectReport.metrics, history: [] },
      readinessAssessments: {}
    });

    const exec = executeAnalyticalPlan({ plan, executors: mockStageResults(decisionResult) });

    const analyticsResult = new ProductAnalyticsResult({
      productId: decisionResult.subjectReport.identity.externalId,
      executionStatus: exec.executionStatus,
      descriptiveResult: exec.stageResults.find(r => r.stage === 'DESCRIPTIVE')?.result || null,
      blockedStages: exec.analyticsSummary.blockedStages,
      limitations: exec.limitations
    });

    const response = createProductIntelligenceResponse({
      requestSummary: { capabilities, executionScope: 'FULL' },
      analyticsResult,
      decisionResult: decisionResult.decision,
      subjectReport: decisionResult.subjectReport,
      telemetry: decisionResult.telemetry
    });

    const serialized = serializeDeliveryResponse(response);

    // Minimal scope preserved
    assert.deepStrictEqual(serialized.request.capabilities, ['CUSTOMER_SATISFACTION']);
    assert.deepStrictEqual(serialized.analytics.stagesCompleted, ['DESCRIPTIVE']); // only descriptive for CUSTOMER_SATISFACTION map
    assert.strictEqual(serialized.analytics.executionStatus, 'COMPLETE'); // 1 required, 1 met
    assert.deepStrictEqual(serialized.analytics.stagesBlocked, []); // no advanced stages were required
    
    // Check invariants
    assert.strictEqual(serialized.analytics.forecastReadiness, 'UNKNOWN');
    assert.strictEqual(serialized.analytics.causalEligibility, 'UNKNOWN');
  });

});
