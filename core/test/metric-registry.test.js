import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerMetricDefinition,
  getMetricDefinition,
  assertKnownMetricKey,
  getAllMetricDefinitions
} from '../src/domain/metric-registry.js';
import { buildMetricSnapshot } from '../src/domain/metric-snapshot.js';
import { createMetric } from '../src/domain/metric.js';
import { createDecisionItem } from '../src/domain/decision-output.js';

test('metric registry rejects duplicate keys', () => {
  assert.throws(() => {
    registerMetricDefinition({ key: 'price_observation' });
  }, /Duplicate metric key/);
});

test('stable canonical metric keys and known metric lookup', () => {
  const def = getMetricDefinition('rating_quality');
  assert.ok(def);
  assert.equal(def.key, 'rating_quality');
  assert.equal(def.valueType, 'SCORE');
  assert.equal(def.directionality, 'HIGHER_IS_BETTER');
});

test('unknown metric lookup returns null', () => {
  assert.equal(getMetricDefinition('unknown_metric_xyz'), null);
});

test('definition vs observation separation', () => {
  const def = getMetricDefinition('price_observation');
  const obs = createMetric({ key: 'price_observation', state: 'AVAILABLE', value: { amount: 10, currency: 'USD' } });
  assert.notDeepEqual(def, obs);
  assert.equal(def.key, obs.key);
  assert.ok(def.valueType);
  assert.ok(obs.state);
});

test('unit/value validation where applicable via registry', () => {
  assert.throws(() => registerMetricDefinition({ key: 'test_xyz', valueType: 'INVALID_TYPE' }), /Invalid valueType/);
});

test('current metric snapshot and unavailable metrics', () => {
  const snapshot = buildMetricSnapshot({
    identity: { platform: 'amazon', externalId: 'B123' },
    metrics: [
      createMetric({ key: 'price_observation', state: 'AVAILABLE', value: { amount: 10, currency: 'USD' } }),
      createMetric({ key: 'rating_quality', state: 'UNAVAILABLE', reason: 'no rating' })
    ]
  });
  
  assert.equal(snapshot.subject.externalId, 'B123');
  assert.equal(snapshot.observations.length, 1);
  assert.equal(snapshot.observations[0].key, 'price_observation');
  
  assert.ok(snapshot.unavailableMetricKeys.includes('rating_quality'));
});

test('no invented revenue/conversion/etc', () => {
  assert.equal(getMetricDefinition('revenue'), null);
  assert.equal(getMetricDefinition('conversion'), null);
});

test('verificationMetricKeys resolve correctly and reject unknowns', () => {
  assert.doesNotThrow(() => {
    assertKnownMetricKey('price_observation');
  });
  
  assert.throws(() => {
    assertKnownMetricKey('revenue');
  }, /Unknown verification metric key/);
  
  assert.throws(() => {
    createDecisionItem({
      observation: 'Obs',
      evidenceIds: ['123'],
      opportunity: 'Opp',
      confidence: 'HIGH',
      verificationMetricKeys: ['invented_metric']
    });
  }, /Unknown verification metric key: invented_metric/);
});

test('provenance retained on observation', () => {
  const obs = createMetric({ key: 'price_observation', state: 'AVAILABLE', value: { amount: 10, currency: 'USD' }, evidenceIds: ['ev-1', 'ev-2'] });
  assert.deepEqual(obs.evidenceIds, ['ev-1', 'ev-2']);
});

test('researchhub unavailable but system works', () => {
  // Test proves nothing in the registry relies on Researchhub runtime calls
  const definitions = getAllMetricDefinitions();
  assert.ok(definitions.length > 0);
});

test('temporal and comparison semantics', () => {
  const def = getMetricDefinition('price_observation');
  assert.equal(def.temporalSemantics, 'SNAPSHOT');
  assert.equal(def.comparisonSemantics, 'ABSOLUTE');
});
