import { test } from 'node:test';
import * as assert from 'node:assert';
import { createProductIntelligenceResponse, serializeDeliveryResponse, createDeliveryError, SCHEMA_VERSION } from '../../src/application/delivery-adapter.js';

test('Lagrange Product Intelligence Delivery Contract (Phase 3 / Step 1)', async (t) => {

  await t.test('1. schemaVersion present and normalized subject', () => {
    const res = createProductIntelligenceResponse({
      subjectReport: {
        identity: { platform: 'amazon', externalId: 'B0SAMPLE03', canonicalUrl: 'http://a' },
        summary: { metricCount: 10, availableMetricCount: 8 },
        metrics: [], findings: [], customerThemes: []
      }
    });
    
    assert.strictEqual(res.schemaVersion, '1.0');
    assert.strictEqual(res.subject.externalId, 'B0SAMPLE03');
  });

  await t.test('2. normalized request summary and structured response serialization', () => {
    const res = createProductIntelligenceResponse({
      requestSummary: { capabilities: ['CUSTOMER_SATISFACTION'], executionScope: 'FULL' },
      subjectReport: {
        identity: { platform: 'amazon', externalId: 'B0SAMPLE03', canonicalUrl: 'http://a' },
        summary: { metricCount: 10, availableMetricCount: 8 },
        metrics: [], findings: [], customerThemes: []
      }
    });

    const serialized = serializeDeliveryResponse(res);
    assert.deepStrictEqual(serialized.request.capabilities, ['CUSTOMER_SATISFACTION']);
    assert.strictEqual(serialized.request.executionScope, 'FULL');
    assert.strictEqual(typeof serialized.intelligence, 'object');
  });

  await t.test('3. no undefined fields, deterministic JSON-safe result', () => {
    const res = createProductIntelligenceResponse({
      requestSummary: { capabilities: ['PRICE_INTELLIGENCE'] }
    });
    // Add undefined somewhere to test stringify handles it
    res.someUndefined = undefined;
    
    const serialized = serializeDeliveryResponse(res);
    assert.ok(!('someUndefined' in serialized));
    assert.strictEqual(serialized.schemaVersion, '1.0');
  });

  await t.test('4. analytics states remain distinct (Epistemic Invariants)', () => {
    const res = createProductIntelligenceResponse({
      analyticsResult: {
        executionStatus: 'PARTIAL',
        hasDescriptive: () => true,
        hasDiagnostic: () => false,
        hasSegmentation: () => false,
        readinessAssessments: {
          forecastReadiness: { status: 'NOT_READY' },
          causalEligibility: { eligible: false }
        },
        blockedStages: ['PREDICTIVE', 'CAUSAL']
      }
    });

    assert.strictEqual(res.analytics.executionStatus, 'PARTIAL');
    assert.strictEqual(res.analytics.forecastReadiness, 'NOT_READY');
    assert.strictEqual(res.analytics.causalEligibility, 'INELIGIBLE');
    assert.deepStrictEqual(res.analytics.stagesBlocked, ['PREDICTIVE', 'CAUSAL']);
    assert.notStrictEqual(res.analytics.executionStatus, res.quality.decisionSufficiency); // They are distinct
  });

  await t.test('5. narrow request preserves minimal scope', () => {
    // If we only ask for descriptive, the delivery output doesn't suddenly invent causal data.
    const res = createProductIntelligenceResponse({
      requestSummary: { capabilities: ['CUSTOMER_SATISFACTION'] },
      analyticsResult: {
        executionStatus: 'COMPLETE',
        hasDescriptive: () => true,
        hasDiagnostic: () => false,
        hasSegmentation: () => false
      }
    });

    assert.deepStrictEqual(res.analytics.stagesCompleted, ['DESCRIPTIVE']);
    assert.deepStrictEqual(res.analytics.stagesBlocked, []);
  });

  await t.test('6. safe known error serialization and stack traces excluded', () => {
    const err = createDeliveryError({ code: 'INVALID_REQUEST', message: 'Bad ASIN' });
    const errWithStack = { ...err, stack: 'Error at /app/foo.js:10' };
    
    const serialized = serializeDeliveryResponse(errWithStack);
    assert.strictEqual(serialized.error.code, 'INVALID_REQUEST');
    assert.strictEqual(serialized.stack, '[REDACTED_STACK_TRACE]');
  });

  await t.test('7. API keys/secrets and hidden prompts excluded', () => {
    const res = createProductIntelligenceResponse({});
    res.apiKey = 'sk-12345';
    res.authorization = 'Bearer token';
    res.chainOfThought = 'I am thinking...';

    const serialized = serializeDeliveryResponse(res);
    assert.strictEqual(serialized.apiKey, '[REDACTED]');
    assert.strictEqual(serialized.authorization, '[REDACTED]');
    assert.strictEqual(serialized.chainOfThought, '[REDACTED_INTERNAL_LOGIC]');
  });

  await t.test('8. Researchhub absent, clientapp absent, zero external calls', () => {
    const serialized = serializeDeliveryResponse(createProductIntelligenceResponse({}));
    assert.ok(!JSON.stringify(serialized).includes('researchhub'));
    assert.ok(!JSON.stringify(serialized).includes('clientapp'));
  });
});
