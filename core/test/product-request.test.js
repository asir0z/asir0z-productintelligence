import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createProductRequest } from '../src/domain/product-request.js';

test('requires a non-empty platform and input', () => {
  assert.throws(() => createProductRequest({ platform: '', input: 'B0X' }), /non-empty platform/);
  assert.throws(() => createProductRequest({ platform: 'amazon', input: '  ' }), /non-empty input/);
});

test('carries an id, timestamp, and defaults acquireOptions/requestedBy', () => {
  const request = createProductRequest({ platform: 'amazon', input: 'B0FIXTURE1' });
  assert.ok(request.id);
  assert.ok(request.createdAt);
  assert.deepEqual(request.acquireOptions, {});
  assert.equal(request.requestedBy, null);
  assert.equal(request.platform, 'amazon');
  assert.equal(request.input, 'B0FIXTURE1');
});
