import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMetricChange, CHANGE_DIRECTIONS } from '../src/domain/metric-change.js';

test('a numeric change carries previous/current/delta/direction', () => {
  const c = createMetricChange({
    key: 'rating_quality',
    label: 'Rating quality',
    unit: 'stars',
    previousValue: 4.4,
    currentValue: 4.1,
    previousAt: '2026-09-01T00:00:00.000Z',
    currentAt: '2026-09-08T00:00:00.000Z',
    delta: -0.3,
    pctChange: -6.82,
    direction: 'down',
    favorable: false,
    material: true,
  });
  assert.equal(c.previous.value, 4.4);
  assert.equal(c.current.value, 4.1);
  assert.equal(c.delta, -0.3);
  assert.equal(c.direction, 'down');
  assert.equal(c.favorable, false);
  assert.equal(c.material, true);
  assert.equal(c.transition, null);
});

test('a transition change needs no direction', () => {
  const c = createMetricChange({
    key: 'price_observation',
    transition: 'became_unavailable',
    reason: 'no price evidence captured',
    material: true,
  });
  assert.equal(c.transition, 'became_unavailable');
  assert.equal(c.direction, null);
});

test('rejects a change with neither direction nor transition', () => {
  assert.throws(() => createMetricChange({ key: 'x' }), /needs either a direction or a transition/);
});

test('rejects an invalid direction and an invalid transition', () => {
  assert.throws(() => createMetricChange({ key: 'x', direction: 'sideways' }), /invalid direction/);
  assert.throws(() => createMetricChange({ key: 'x', transition: 'vanished' }), /invalid transition/);
});

test('rejects an empty key', () => {
  assert.throws(() => createMetricChange({ key: '', direction: 'flat' }), /non-empty key/);
});

test('direction vocabulary is the closed set', () => {
  assert.deepEqual(CHANGE_DIRECTIONS, ['up', 'down', 'flat']);
});
