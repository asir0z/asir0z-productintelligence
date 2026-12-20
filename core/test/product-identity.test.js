import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseAmazonInput } from '../src/connectors/amazon/amazon-input.js';
import { toProductIdentity } from '../src/domain/product-identity.js';

test('maps Amazon connector identity (asin) to the canonical externalId field', () => {
  const connectorIdentity = parseAmazonInput('B0FIXTURE1');
  const identity = toProductIdentity(connectorIdentity);
  assert.equal(identity.platform, 'amazon');
  assert.equal(identity.externalId, 'B0FIXTURE1');
  assert.equal(identity.marketplace, 'UNKNOWN');
});

test('supports a different native id field for a future marketplace connector', () => {
  const identity = toProductIdentity(
    { platform: 'etsy', listingId: 'ETSY123', canonicalUrl: null },
    { externalIdKey: 'listingId' }
  );
  assert.equal(identity.platform, 'etsy');
  assert.equal(identity.externalId, 'ETSY123');
});

test('throws when the native id field is missing rather than fabricating one', () => {
  assert.throws(() => toProductIdentity({ platform: 'amazon' }), /no usable "asin"/);
  assert.throws(() => toProductIdentity(null), /requires a connector identity/);
});
