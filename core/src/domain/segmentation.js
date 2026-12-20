import { assertKnownMetricKey } from './metric-registry.js';

export const SUPPORTED_DIMENSIONS = [
  'TEMPORAL_PRODUCT_SNAPSHOT'
];

// e.g. age, income, geography, rating_bucket, verified_purchase
export const UNSUPPORTED_DIMENSIONS = [
  'DEMOGRAPHIC',
  'LIFESTYLE',
  'GEOGRAPHY',
  'INDIVIDUAL_REVIEW_RATING',
  'VERIFIED_PURCHASE',
  'CUSTOMER_THEME_INDIVIDUAL'
];

export const MINIMUM_SUPPORT_SEMANTICS = ['SUFFICIENT', 'LIMITED', 'INSUFFICIENT'];

export function createSegmentDefinition({
  key,
  dimension,
  predicateLabel,
  label
}) {
  if (!SUPPORTED_DIMENSIONS.includes(dimension)) {
    throw new Error(`Unsupported segment dimension: ${dimension}`);
  }
  return { key, dimension, predicateLabel, label };
}

export function createSegmentObservation({
  segmentKey,
  populationSize,
  metricObservations = [],
  evidenceIds = [],
  limitations = []
}) {
  if (typeof populationSize !== 'number' || populationSize < 0) {
    throw new Error('SegmentObservation requires a non-negative populationSize');
  }

  // Determine minimum-support semantics centrally
  let supportLevel = 'INSUFFICIENT';
  if (populationSize >= 30) supportLevel = 'SUFFICIENT';
  else if (populationSize >= 5) supportLevel = 'LIMITED';

  if (supportLevel === 'INSUFFICIENT') {
    limitations.push('Population size is INSUFFICIENT for robust segment aggregation.');
  }

  return {
    segmentKey,
    populationSize,
    supportLevel,
    metricObservations,
    evidenceIds,
    limitations
  };
}

export function createSegmentComparison({
  metricKey,
  leftSegment,
  rightSegment,
  delta,
  classification,
  limitations = []
}) {
  assertKnownMetricKey(metricKey);
  return { metricKey, leftSegment, rightSegment, delta, classification, limitations };
}

export function createCohortEligibility({
  eligible,
  reason,
  requiredFields = [],
  availableFields = [],
  missingFields = []
}) {
  return { eligible, reason, requiredFields, availableFields, missingFields };
}

// Architectural determination based on audit:
export function getProductCohortEligibility() {
  return createCohortEligibility({
    eligible: false,
    reason: 'Current evidence lacks stable longitudinal customer identity and event markers required for cohort analysis.',
    requiredFields: ['stable_customer_id', 'event_timestamp', 'repeated_observations'],
    availableFields: ['product_snapshot_timestamp'],
    missingFields: ['stable_customer_id', 'event_timestamp', 'repeated_observations']
  });
}

export function getThemeSegmentationEligibility() {
  return {
    eligible: false,
    status: 'SEGMENTATION_UNAVAILABLE_AT_REQUIRED_GRAIN',
    reason: 'VOC evidence is aggregated at the theme level by the source. Missing individual review grain to establish deterministic membership.'
  };
}
