import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMetric, METRIC_STATES } from '../src/domain/metric.js';

test('AVAILABLE metric requires a value', () => {
  assert.throws(() => createMetric({ key: 'x', state: 'AVAILABLE' }), /requires a value/);
});

test('UNAVAILABLE metric requires a reason, never a guessed value', () => {
  assert.throws(() => createMetric({ key: 'x', state: 'UNAVAILABLE' }), /requires a reason/);
  const metric = createMetric({ key: 'x', state: 'UNAVAILABLE', reason: 'no evidence' });
  assert.equal(metric.value, null);
  assert.equal(metric.reason, 'no evidence');
});

test('rejects an unknown state', () => {
  assert.throws(() => createMetric({ key: 'x', state: 'MAYBE', value: 1 }), /invalid state/);
});

test('rejects an empty key', () => {
  assert.throws(() => createMetric({ key: '', state: 'AVAILABLE', value: 1 }), /non-empty key/);
});

test('METRIC_STATES is the closed vocabulary used for validation', () => {
  assert.deepEqual(METRIC_STATES, ['AVAILABLE', 'UNAVAILABLE']);
});

test('AVAILABLE metric carries the given value/evidenceIds and no reason', () => {
  const metric = createMetric({
    key: 'price_observation',
    label: 'Price',
    state: 'AVAILABLE',
    value: { amount: 10, currency: 'USD' },
    evidenceIds: ['e1'],
  });
  assert.deepEqual(metric.value, { amount: 10, currency: 'USD' });
  assert.equal(metric.reason, null);
  assert.deepEqual(metric.evidenceIds, ['e1']);
});
