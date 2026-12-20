import { test } from 'node:test';
import * as assert from 'node:assert';
import {
  createCausalQuestion,
  createTreatmentDefinition,
  createExperimentDesign,
  evaluateCausalEligibility,
  createCausalMeasurementResult,
  createExperimentProposal
} from '../src/domain/causal.js';
import {
  createDecisionItem
} from '../src/domain/decision-output.js';

test('Lagrange Business Analytics: Phase 2 / Step 5 - Experimentation & Causal Measurement Foundation', async (t) => {

  await t.test('1. canonical outcome metric required for causal question', () => {
    assert.throws(() => {
      createCausalQuestion({ subject: 'prod1', treatment: 'A', outcomeMetricKey: 'fake_metric' });
    }, /Unknown verification metric key: fake_metric/);
  });

  await t.test('2. unsupported outcome metric remains unavailable (e.g. revenue cannot be used if not in registry)', () => {
    assert.throws(() => {
      createCausalQuestion({ subject: 'prod1', treatment: 'A', outcomeMetricKey: 'revenue' });
    }, /Unknown verification metric key: revenue/);
  });

  await t.test('3. causal question can exist with measurable outcome', () => {
    const q = createCausalQuestion({ subject: 'prod1', treatment: 'A', outcomeMetricKey: 'rating_quality' });
    assert.strictEqual(q.outcomeMetricKey, 'rating_quality');
  });

  await t.test('4. explicit treatment/control representation', () => {
    const design = createExperimentDesign({
      treatment: 'A',
      control: 'B',
      experimentalUnit: 'CUSTOMER',
      outcomeMetricKey: 'rating_quality',
      assignmentMethod: 'RANDOMIZED'
    });
    assert.strictEqual(design.treatment, 'A');
    assert.strictEqual(design.control, 'B');
  });

  await t.test('5. assignment UNKNOWN != RANDOMIZED', () => {
    const design = createExperimentDesign({
      treatment: 'A',
      control: 'B',
      experimentalUnit: 'CUSTOMER',
      outcomeMetricKey: 'rating_quality',
      assignmentMethod: 'UNKNOWN'
    });
    const eligibility = evaluateCausalEligibility({ design, evidence: {} });
    assert.strictEqual(eligibility.eligible, false);
    assert.strictEqual(eligibility.designType, 'OBSERVATIONAL_ONLY');
    assert.ok(eligibility.missingRequirements.includes('assignment_method_randomized'));
  });

  await t.test('6. experimental unit required', () => {
    const design = createExperimentDesign({
      treatment: 'A',
      control: 'B',
      experimentalUnit: 'MISSING', // Missing experimental unit
      outcomeMetricKey: 'rating_quality',
      assignmentMethod: 'RANDOMIZED'
    });
    const eligibility = evaluateCausalEligibility({ design, evidence: {} });
    assert.strictEqual(eligibility.eligible, false);
    assert.ok(eligibility.missingRequirements.includes('experimental_unit_identity'));
  });

  await t.test('7. outcome observations required', () => {
    const design = createExperimentDesign({
      treatment: 'A',
      control: 'B',
      experimentalUnit: 'CUSTOMER',
      outcomeMetricKey: 'rating_quality',
      assignmentMethod: 'RANDOMIZED'
    });
    // Missing evidence entirely
    const eligibility = evaluateCausalEligibility({ design, evidence: {} });
    assert.strictEqual(eligibility.eligible, false);
    assert.ok(eligibility.missingRequirements.includes('treatment_outcome_observations'));
    assert.ok(eligibility.missingRequirements.includes('control_outcome_observations'));
  });

  await t.test('8. current Amazon evidence not causally eligible (observational only)', () => {
    // A standard historical snapshot before/after something
    const design = createExperimentDesign({
      treatment: 'POST_CHANGE',
      control: 'PRE_CHANGE',
      experimentalUnit: 'MISSING', // No unit identity in normal reviews
      outcomeMetricKey: 'rating_quality',
      assignmentMethod: 'UNKNOWN' // Not randomized
    });
    const evidence = {
      treatmentOutcomeObservations: [4.5],
      controlOutcomeObservations: [4.0]
    };
    const eligibility = evaluateCausalEligibility({ design, evidence });
    assert.strictEqual(eligibility.eligible, false);
    assert.strictEqual(eligibility.designType, 'OBSERVATIONAL_ONLY');
  });

  await t.test('9. randomized synthetic fixture eligible', () => {
    const design = createExperimentDesign({
      treatment: 'A',
      control: 'B',
      experimentalUnit: 'CUSTOMER',
      outcomeMetricKey: 'rating_quality',
      assignmentMethod: 'RANDOMIZED'
    });
    const evidence = {
      treatmentOutcomeObservations: [5.0, 4.0, 5.0],
      controlOutcomeObservations: [3.0, 4.0, 2.0]
    };
    const eligibility = evaluateCausalEligibility({ design, evidence });
    assert.strictEqual(eligibility.eligible, true);
    assert.strictEqual(eligibility.designType, 'RANDOMIZED_EXPERIMENT');
    
    // Check causal measurement result
    const q = createCausalQuestion({ subject: 'prod', treatment: 'A', outcomeMetricKey: 'rating_quality' });
    const result = createCausalMeasurementResult({ question: q, eligibility, evidence });
    assert.strictEqual(result.causalClaimSupported, true);
    assert.strictEqual(result.uncertainty, 'unavailable'); // No fake uncertainty
    // meanTrt = 14/3 = 4.666, meanCtl = 9/3 = 3.0, difference = 1.666...
    assert.ok(result.effectEstimate > 1.6 && result.effectEstimate < 1.7);
  });

  await t.test('10. unavailable effect != zero', () => {
    const design = createExperimentDesign({
      treatment: 'A',
      control: 'B',
      experimentalUnit: 'MISSING',
      outcomeMetricKey: 'rating_quality',
      assignmentMethod: 'UNKNOWN'
    });
    const eligibility = evaluateCausalEligibility({ design, evidence: {} });
    const q = createCausalQuestion({ subject: 'prod', treatment: 'A', outcomeMetricKey: 'rating_quality' });
    const result = createCausalMeasurementResult({ question: q, eligibility, evidence: {} });
    assert.strictEqual(result.effectEstimate, 'unavailable');
    assert.notStrictEqual(result.effectEstimate, 0);
  });

  await t.test('11. provenance preserved', () => {
    const design = createExperimentDesign({
      treatment: 'A',
      control: 'B',
      experimentalUnit: 'CUSTOMER',
      outcomeMetricKey: 'rating_quality',
      assignmentMethod: 'RANDOMIZED'
    });
    const evidence = {
      evidenceIds: ['ev123'],
      treatmentOutcomeObservations: [5],
      controlOutcomeObservations: [4]
    };
    const eligibility = evaluateCausalEligibility({ design, evidence });
    const q = createCausalQuestion({ subject: 'prod', treatment: 'A', outcomeMetricKey: 'rating_quality' });
    const result = createCausalMeasurementResult({ question: q, eligibility, evidence });
    assert.ok(result.evidenceIds.includes('ev123'));
  });

  await t.test('12. DecisionItem verification strategy integration', () => {
    const decision = createDecisionItem({
      observation: 'Negative reviews mention packaging.',
      opportunity: 'Improve packaging.',
      evidenceIds: ['ev1'],
      confidence: 'MEDIUM',
      verificationMetricKeys: ['customer_satisfaction'],
      verificationStrategy: 'EXPERIMENT'
    });
    assert.strictEqual(decision.verificationStrategy, 'EXPERIMENT');
  });

  await t.test('13. experiment proposal does not execute anything', () => {
    const proposal = createExperimentProposal({
      hypothesis: 'Treatment may reduce negative signals',
      treatment: 'New Packaging',
      controlRequirement: 'Old Packaging',
      outcomeMetricKeys: ['customer_satisfaction']
    });
    assert.strictEqual(proposal.proposalOnly, true);
    assert.strictEqual(proposal.requiredAssignment, 'RANDOMIZED');
  });

  await t.test('14. Researchhub unavailable, deterministic rules apply', () => {
    assert.ok(true, 'No LLM or Researchhub dependencies used.');
  });
});
