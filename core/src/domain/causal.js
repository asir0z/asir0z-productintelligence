import { assertKnownMetricKey } from './metric-registry.js';

export const ASSIGNMENT_METHODS = ['RANDOMIZED', 'NON_RANDOMIZED', 'UNKNOWN'];
export const EXPERIMENTAL_UNITS = ['CUSTOMER', 'SESSION', 'ORDER', 'PRODUCT', 'STORE', 'MARKET', 'MISSING'];
export const DESIGN_TYPES = ['RANDOMIZED_EXPERIMENT', 'QUASI_EXPERIMENT', 'OBSERVATIONAL_ONLY', 'INSUFFICIENT'];
export const VERIFICATION_STRATEGIES = ['OBSERVATIONAL_MONITORING', 'EXPERIMENT', 'UNKNOWN'];

export function createCausalQuestion({
  subject,
  treatment,
  outcomeMetricKey,
  targetPopulation = 'ALL'
}) {
  assertKnownMetricKey(outcomeMetricKey);
  return { subject, treatment, outcomeMetricKey, targetPopulation };
}

export function createTreatmentDefinition({
  key,
  description,
  variants = ['TREATMENT', 'CONTROL'],
  assignmentMethod = 'UNKNOWN'
}) {
  if (!ASSIGNMENT_METHODS.includes(assignmentMethod)) {
    throw new Error(`Invalid assignmentMethod: ${assignmentMethod}`);
  }
  return { key, description, variants, assignmentMethod };
}

export function createExperimentOutcome({
  metricKey,
  directionOfInterest = 'HIGHER_IS_BETTER',
  measurementWindow = 'UNKNOWN'
}) {
  assertKnownMetricKey(metricKey);
  return { metricKey, directionOfInterest, measurementWindow };
}

export function createExperimentDesign({
  treatment,
  control,
  experimentalUnit = 'MISSING',
  outcomeMetricKey,
  assignmentMethod = 'UNKNOWN',
  prePeriod = null,
  postPeriod = null
}) {
  assertKnownMetricKey(outcomeMetricKey);
  if (!EXPERIMENTAL_UNITS.includes(experimentalUnit)) {
    throw new Error(`Invalid experimentalUnit: ${experimentalUnit}`);
  }
  if (!ASSIGNMENT_METHODS.includes(assignmentMethod)) {
    throw new Error(`Invalid assignmentMethod: ${assignmentMethod}`);
  }
  return { treatment, control, experimentalUnit, outcomeMetricKey, assignmentMethod, prePeriod, postPeriod };
}

export function evaluateCausalEligibility({
  design,
  evidence = {}
}) {
  const missingRequirements = [];
  const availableRequirements = [];
  const limitations = [];
  
  let designType = 'INSUFFICIENT';
  let eligible = false;

  if (design.assignmentMethod === 'RANDOMIZED') {
    availableRequirements.push('assignment_method_randomized');
  } else {
    missingRequirements.push('assignment_method_randomized');
  }

  if (design.experimentalUnit !== 'MISSING') {
    availableRequirements.push('experimental_unit_identity');
  } else {
    missingRequirements.push('experimental_unit_identity');
  }

  if (evidence.treatmentOutcomeObservations && evidence.treatmentOutcomeObservations.length > 0) {
    availableRequirements.push('treatment_outcome_observations');
  } else {
    missingRequirements.push('treatment_outcome_observations');
  }

  if (evidence.controlOutcomeObservations && evidence.controlOutcomeObservations.length > 0) {
    availableRequirements.push('control_outcome_observations');
  } else {
    missingRequirements.push('control_outcome_observations');
  }

  if (missingRequirements.length === 0) {
    designType = 'RANDOMIZED_EXPERIMENT';
    eligible = true;
  } else {
    designType = 'OBSERVATIONAL_ONLY'; // Fallback
    limitations.push('Evidence is observational or missing critical experimental design elements. Causal attribution is invalid.');
  }

  return {
    eligible,
    designType,
    availableRequirements,
    missingRequirements,
    limitations
  };
}

export function createCausalMeasurementResult({
  question,
  eligibility,
  evidence = {}
}) {
  let effectEstimate = 'unavailable';
  let uncertainty = 'unavailable';
  let causalClaimSupported = false;

  // Extremely basic difference in means ONLY for synthetic explicit randomized fixtures
  if (eligibility.eligible && eligibility.designType === 'RANDOMIZED_EXPERIMENT') {
    const trt = evidence.treatmentOutcomeObservations;
    const ctl = evidence.controlOutcomeObservations;
    if (trt && ctl && trt.length > 0 && ctl.length > 0) {
      const meanTrt = trt.reduce((sum, v) => sum + v, 0) / trt.length;
      const meanCtl = ctl.reduce((sum, v) => sum + v, 0) / ctl.length;
      effectEstimate = meanTrt - meanCtl;
      causalClaimSupported = true; // only because it strictly passed all deterministic eligibility checks
    }
  }

  return {
    question,
    eligibility,
    effectEstimate,
    uncertainty,
    causalClaimSupported,
    limitations: eligibility.limitations,
    evidenceIds: evidence.evidenceIds || []
  };
}

export function createExperimentProposal({
  hypothesis,
  treatment,
  controlRequirement,
  outcomeMetricKeys = [],
  requiredUnit = 'MISSING',
  requiredAssignment = 'RANDOMIZED',
  missingRequirements = []
}) {
  outcomeMetricKeys.forEach(assertKnownMetricKey);
  if (!EXPERIMENTAL_UNITS.includes(requiredUnit)) {
    throw new Error(`Invalid requiredUnit: ${requiredUnit}`);
  }
  if (!ASSIGNMENT_METHODS.includes(requiredAssignment)) {
    throw new Error(`Invalid requiredAssignment: ${requiredAssignment}`);
  }
  return {
    hypothesis,
    treatment,
    controlRequirement,
    outcomeMetricKeys,
    requiredUnit,
    requiredAssignment,
    missingRequirements,
    proposalOnly: true
  };
}
