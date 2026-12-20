import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeAmazonReportRequest } from '../src/application/request-normalizer.js';
import { ConnectorError } from '../src/connectors/errors.js';

test('accepts the canonical "input" field', () => {
  const req = normalizeAmazonReportRequest({ input: 'B0FIXTURE1' });
  assert.equal(req.input, 'B0FIXTURE1');
});

test('accepts the Web Product Report preferred contract (product_url/product_id)', () => {
  assert.equal(normalizeAmazonReportRequest({ product_url: 'https://amazon.com/dp/B0FIXTURE1' }).input, 'https://amazon.com/dp/B0FIXTURE1');
  assert.equal(normalizeAmazonReportRequest({ product_id: 'B0FIXTURE1' }).input, 'B0FIXTURE1');
});

test('accepts legacy amazon_url/asin fields (Telegram wrapper and Web transition-period contract)', () => {
  assert.equal(normalizeAmazonReportRequest({ amazon_url: 'https://amazon.com/dp/B0FIXTURE1' }).input, 'https://amazon.com/dp/B0FIXTURE1');
  assert.equal(normalizeAmazonReportRequest({ asin: 'B0FIXTURE1' }).input, 'B0FIXTURE1');
});

test('priority order: input > product_url > amazon_url > product_id > asin', () => {
  const req = normalizeAmazonReportRequest({
    input: 'FROM_INPUT',
    product_url: 'FROM_PRODUCT_URL',
    amazon_url: 'FROM_AMAZON_URL',
    product_id: 'FROM_PRODUCT_ID',
    asin: 'FROM_ASIN',
  });
  assert.equal(req.input, 'FROM_INPUT');
});

test('rejects a request with none of the recognized fields, without guessing', () => {
  assert.throws(() => normalizeAmazonReportRequest({}), (err) => {
    assert.ok(err instanceof ConnectorError);
    assert.equal(err.code, 'INVALID_INPUT');
    return true;
  });
  assert.throws(() => normalizeAmazonReportRequest({ input: '   ' }), ConnectorError);
  assert.throws(() => normalizeAmazonReportRequest(null), ConnectorError);
});

test('maxReviews (O1 G2): integer 1..20 from either field name, 5 when absent, never coerced', () => {
  assert.equal(normalizeAmazonReportRequest({ input: 'x', maxReviews: 20 }).maxReviews, 20);
  assert.equal(normalizeAmazonReportRequest({ input: 'x', max_reviews: 15 }).maxReviews, 15);
  assert.equal(normalizeAmazonReportRequest({ input: 'x' }).maxReviews, 5);
  for (const bad of [30, '30', 'not-a-number']) {
    assert.throws(() => normalizeAmazonReportRequest({ input: 'x', maxReviews: bad }), (err) => err.code === 'INVALID_INPUT');
  }
});

test('requestId passes through only when it is a string; brandContext defaults to empty string', () => {
  assert.equal(normalizeAmazonReportRequest({ input: 'x', requestId: 'req-1' }).requestId, 'req-1');
  assert.equal(normalizeAmazonReportRequest({ input: 'x' }).requestId, null);
  assert.equal(normalizeAmazonReportRequest({ input: 'x', brand_context: 'Samplebrand' }).brandContext, 'Samplebrand');
  assert.equal(normalizeAmazonReportRequest({ input: 'x' }).brandContext, '');
});

test('never carries a Telegram chat_id or any other field through to the normalized request', () => {
  const req = normalizeAmazonReportRequest({ input: 'x', chat_id: 123456789, apify_token: 'secret' });
  assert.deepEqual(Object.keys(req).sort(), ['brandContext', 'input', 'maxReviews', 'requestId'].sort());
});
