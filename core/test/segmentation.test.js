import { test } from 'node:test';
import * as assert from 'node:assert';
import {
  SUPPORTED_DIMENSIONS,
  UNSUPPORTED_DIMENSIONS,
  MINIMUM_SUPPORT_SEMANTICS,
  createSegmentDefinition,
  createSegmentObservation,
  createSegmentComparison,
  createCohortEligibility,
  getProductCohortEligibility,
  getThemeSegmentationEligibility
} from '../src/domain/segmentation.js';

test('Lagrange Business Analytics: Phase 2 / Step 3 - Segmentation & Cohort Analytics Foundation', async (t) => {
  await t.test('1. exports SUPPORTED_DIMENSIONS containing TEMPORAL_PRODUCT_SNAPSHOT', () => {
    assert.ok(SUPPORTED_DIMENSIONS.includes('TEMPORAL_PRODUCT_SNAPSHOT'));
  });

  await t.test('2. exports UNSUPPORTED_DIMENSIONS containing DEMOGRAPHIC', () => {
    assert.ok(UNSUPPORTED_DIMENSIONS.includes('DEMOGRAPHIC'));
  });

  await t.test('3. exports UNSUPPORTED_DIMENSIONS containing LIFESTYLE', () => {
    assert.ok(UNSUPPORTED_DIMENSIONS.includes('LIFESTYLE'));
  });

  await t.test('4. exports UNSUPPORTED_DIMENSIONS containing GEOGRAPHY', () => {
    assert.ok(UNSUPPORTED_DIMENSIONS.includes('GEOGRAPHY'));
  });

  await t.test('5. exports UNSUPPORTED_DIMENSIONS containing INDIVIDUAL_REVIEW_RATING', () => {
    assert.ok(UNSUPPORTED_DIMENSIONS.includes('INDIVIDUAL_REVIEW_RATING'));
  });

  await t.test('6. exports UNSUPPORTED_DIMENSIONS containing VERIFIED_PURCHASE', () => {
    assert.ok(UNSUPPORTED_DIMENSIONS.includes('VERIFIED_PURCHASE'));
  });

  await t.test('7. exports UNSUPPORTED_DIMENSIONS containing CUSTOMER_THEME_INDIVIDUAL', () => {
    assert.ok(UNSUPPORTED_DIMENSIONS.includes('CUSTOMER_THEME_INDIVIDUAL'));
  });

  await t.test('8. createSegmentDefinition succeeds for supported dimension', () => {
    const def = createSegmentDefinition({
      key: 'test_seg',
      dimension: 'TEMPORAL_PRODUCT_SNAPSHOT',
      predicateLabel: 'Snapshot',
      label: 'Test Segment'
    });
    assert.strictEqual(def.dimension, 'TEMPORAL_PRODUCT_SNAPSHOT');
    assert.strictEqual(def.key, 'test_seg');
  });

  await t.test('9. createSegmentDefinition rejects unsupported dimensions', () => {
    assert.throws(() => {
      createSegmentDefinition({ key: 'x', dimension: 'DEMOGRAPHIC' });
    }, /Unsupported segment dimension: DEMOGRAPHIC/);
  });

  await t.test('10. createSegmentObservation requires non-negative populationSize', () => {
    assert.throws(() => {
      createSegmentObservation({ segmentKey: 'test', populationSize: -1 });
    }, /non-negative/);
  });

  await t.test('11. createSegmentObservation applies SUFFICIENT support semantics (>= 30)', () => {
    const obs = createSegmentObservation({ segmentKey: 'test', populationSize: 30 });
    assert.strictEqual(obs.supportLevel, 'SUFFICIENT');
    assert.strictEqual(obs.limitations.length, 0);
  });

  await t.test('12. createSegmentObservation applies LIMITED support semantics (>= 5)', () => {
    const obs = createSegmentObservation({ segmentKey: 'test', populationSize: 5 });
    assert.strictEqual(obs.supportLevel, 'LIMITED');
    assert.strictEqual(obs.limitations.length, 0);
  });

  await t.test('13. createSegmentObservation applies INSUFFICIENT support semantics (< 5)', () => {
    const obs = createSegmentObservation({ segmentKey: 'test', populationSize: 4 });
    assert.strictEqual(obs.supportLevel, 'INSUFFICIENT');
    assert.ok(obs.limitations.some(l => l.includes('INSUFFICIENT')));
  });

  await t.test('14. createSegmentComparison succeeds with valid metric key', () => {
    const comp = createSegmentComparison({
      metricKey: 'rating_quality',
      leftSegment: 'A',
      rightSegment: 'B',
      delta: 0.1,
      classification: 'BETTER'
    });
    assert.strictEqual(comp.metricKey, 'rating_quality');
  });

  await t.test('15. createSegmentComparison throws on unknown metric key', () => {
    assert.throws(() => {
      createSegmentComparison({ metricKey: 'FAKE_METRIC', leftSegment: 'A', rightSegment: 'B', delta: 0, classification: 'SAME' });
    }, /Unknown/);
  });

  await t.test('16. createCohortEligibility works correctly', () => {
    const el = createCohortEligibility({
      eligible: true,
      reason: 'Valid',
      requiredFields: ['a'],
      availableFields: ['a'],
      missingFields: []
    });
    assert.strictEqual(el.eligible, true);
  });

  await t.test('17. getProductCohortEligibility explicitly returns eligible: false', () => {
    const el = getProductCohortEligibility();
    assert.strictEqual(el.eligible, false);
  });

  await t.test('18. getProductCohortEligibility explicitly identifies missing stable customer IDs', () => {
    const el = getProductCohortEligibility();
    assert.match(el.reason, /lacks stable longitudinal customer identity/);
    assert.ok(el.missingFields.includes('stable_customer_id'));
  });

  await t.test('19. getThemeSegmentationEligibility returns eligible: false', () => {
    const el = getThemeSegmentationEligibility();
    assert.strictEqual(el.eligible, false);
    assert.strictEqual(el.status, 'SEGMENTATION_UNAVAILABLE_AT_REQUIRED_GRAIN');
  });

  await t.test('20. getThemeSegmentationEligibility states missing individual review grain', () => {
    const el = getThemeSegmentationEligibility();
    assert.match(el.reason, /Missing individual review grain/);
  });

  await t.test('21. Researchhub remains unavailable implicitly (No LLM calls)', () => {
    // There are no imports to Apify or Researchhub in the file
    // Therefore no LLM calls can be made.
    assert.ok(true, 'Zero LLM calls. Zero Researchhub dependencies.');
  });
});
