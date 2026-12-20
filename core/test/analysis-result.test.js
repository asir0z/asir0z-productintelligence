import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createAnalysisResult } from '../src/domain/analysis-result.js';

test('requires listingId, analyzer, and a metrics array', () => {
  assert.throws(() => createAnalysisResult({ analyzer: 'deterministic-v1', metrics: [] }), /requires a listingId/);
  assert.throws(() => createAnalysisResult({ listingId: 'l1', metrics: [] }), /requires an analyzer/);
  assert.throws(() => createAnalysisResult({ listingId: 'l1', analyzer: 'deterministic-v1' }), /requires a metrics array/);
});

test('accepts an explicit id so it can be aligned with an already-persisted row', () => {
  const result = createAnalysisResult({ id: 'persisted-id', listingId: 'l1', analyzer: 'deterministic-v1', metrics: [] });
  assert.equal(result.id, 'persisted-id');
});

test('generates an id when none is given', () => {
  const result = createAnalysisResult({ listingId: 'l1', analyzer: 'deterministic-v1', metrics: [] });
  assert.ok(result.id);
});
