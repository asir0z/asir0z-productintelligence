import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApifyAmazonSource } from '../src/connectors/amazon/apify-source.js';
import { ConnectorError } from '../src/connectors/errors.js';

function mockResponse({ status = 200, json = {} }) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      return json;
    },
  };
}

function recordingFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return handler(url, options);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

const IDENTITY = { platform: 'amazon', asin: 'B0FIXTURE1', canonicalUrl: 'https://amazon.com/dp/B0FIXTURE1' };
// Reuse requires a fresh run (capture-freshness.js): a fixed clock and a run
// that started an hour before it, well inside the default 24h TTL.
const NOW = () => new Date('2026-10-03T12:00:00.000Z');
const FRESH = { startedAt: '2026-10-03T11:00:00.000Z', finishedAt: '2026-10-03T11:01:00.000Z' };

test('missing credential throws AUTH_REQUIRED without making any network call', async () => {
  const fetchImpl = recordingFetch(() => mockResponse({ json: {} }));
  const source = createApifyAmazonSource({ token: null, fetchImpl });

  await assert.rejects(() => source.fetch(IDENTITY, { allowNewRun: true }), (err) => {
    assert.ok(err instanceof ConnectorError);
    assert.equal(err.code, 'AUTH_REQUIRED');
    return true;
  });
  assert.equal(fetchImpl.calls.length, 0);
});

test('no reusable run and allowNewRun=false (the CLI/PKG-03 default) reports NO_REUSABLE_CAPTURE', async () => {
  const fetchImpl = recordingFetch((url) => {
    assert.match(url, /\/runs\?desc=true&limit=5&token=test-token/);
    return mockResponse({ json: { data: { items: [], total: 0, count: 0, offset: 0, limit: 5, desc: true } } });
  });
  const source = createApifyAmazonSource({ token: 'test-token', fetchImpl });

  await assert.rejects(() => source.fetch(IDENTITY), (err) => {
    assert.ok(err instanceof ConnectorError);
    assert.equal(err.code, 'NO_REUSABLE_CAPTURE');
    return true;
  });
  // Only the runs-list lookup happened — no run-sync (billable) call.
  assert.equal(fetchImpl.calls.length, 1);
});

test('no token + cached-only (default) options reports NO_REUSABLE_CAPTURE, makes zero network calls', async () => {
  const fetchImpl = recordingFetch(() => mockResponse({ json: {} }));
  const source = createApifyAmazonSource({ token: null, fetchImpl });

  await assert.rejects(() => source.fetch(IDENTITY), (err) => {
    assert.ok(err instanceof ConnectorError);
    assert.equal(err.code, 'NO_REUSABLE_CAPTURE');
    return true;
  });
  assert.equal(fetchImpl.calls.length, 0);
});

test('a recent completed run whose dataset item is a DIFFERENT ASIN is not reused', async () => {
  const fetchImpl = recordingFetch((url) => {
    if (url.includes('/runs?')) {
      return mockResponse({
        json: { data: { items: [{ id: 'run-x', status: 'SUCCEEDED', defaultDatasetId: 'ds-x' }] } },
      });
    }
    if (url.includes('/datasets/ds-x/items')) {
      // A stale run for an unrelated product — must NOT be persisted as IDENTITY's data.
      return mockResponse({ json: [{ asin: 'B0SOMEOTHER', title: 'A completely different product' }] });
    }
    throw new Error(`unexpected url ${url}`);
  });
  const source = createApifyAmazonSource({ token: 'test-token', fetchImpl });

  await assert.rejects(() => source.fetch(IDENTITY), (err) => {
    assert.equal(err.code, 'NO_REUSABLE_CAPTURE');
    return true;
  });
  for (const call of fetchImpl.calls) {
    assert.doesNotMatch(call.url, /run-sync-get-dataset-items/);
  }
});

test('reuses the dataset item that matches the requested ASIN when a run holds several products', async () => {
  const fetchImpl = recordingFetch((url) => {
    if (url.includes('/runs?')) {
      return mockResponse({
        json: { data: { items: [{ id: 'run-multi', status: 'SUCCEEDED', defaultDatasetId: 'ds-multi', ...FRESH }] } },
      });
    }
    if (url.includes('/datasets/ds-multi/items')) {
      return mockResponse({
        json: [
          { asin: 'B0OTHER0001', title: 'Other one' },
          { asin: 'b0fixture1', title: 'The right one (lowercase asin)' },
        ],
      });
    }
    throw new Error(`unexpected url ${url}`);
  });
  const source = createApifyAmazonSource({ token: 'test-token', fetchImpl, now: NOW });

  const { rawPayload, provenance } = await source.fetch(IDENTITY);
  assert.equal(rawPayload.title, 'The right one (lowercase asin)');
  assert.equal(provenance.reused, true);
  assert.equal(provenance.runId, 'run-multi');
});

test('reuses a recent completed run instead of starting a new one', async () => {
  const fetchImpl = recordingFetch((url) => {
    if (url.includes('/runs?')) {
      return mockResponse({
        json: { data: { items: [{ id: 'run-123', status: 'SUCCEEDED', defaultDatasetId: 'dataset-456', ...FRESH }] } },
      });
    }
    if (url.includes('/datasets/dataset-456/items')) {
      return mockResponse({ json: [{ asin: 'B0FIXTURE1', title: 'Reused Item' }] });
    }
    throw new Error(`unexpected url ${url}`);
  });
  const source = createApifyAmazonSource({ token: 'test-token', fetchImpl, now: NOW });

  const { rawPayload, provenance } = await source.fetch(IDENTITY, { allowNewRun: true });
  assert.equal(rawPayload.title, 'Reused Item');
  assert.equal(provenance.reused, true);
  assert.equal(provenance.runId, 'run-123');
  assert.equal(provenance.datasetId, 'dataset-456');
  // Confirms no run-sync-get-dataset-items (new/billable) call happened.
  for (const call of fetchImpl.calls) {
    assert.doesNotMatch(call.url, /run-sync-get-dataset-items/);
  }
});

test('starts a new run only when no existing run is reusable AND allowNewRun=true, with correct request shape', async () => {
  const fetchImpl = recordingFetch((url, options) => {
    if (url.includes('/runs?')) {
      return mockResponse({ json: { data: { items: [], total: 0, count: 0, offset: 0, limit: 5, desc: true } } }); // nothing reusable
    }
    if (url.includes('/run-sync-get-dataset-items')) {
      const body = JSON.parse(options.body);
      assert.deepEqual(body.categoryOrProductUrls, [{ url: IDENTITY.canonicalUrl }]);
      assert.equal(typeof body.maxReviews, 'number');
      return mockResponse({ json: [{ asin: 'B0FIXTURE1', title: 'New Run Item' }] });
    }
    throw new Error(`unexpected url ${url}`);
  });
  const source = createApifyAmazonSource({ token: 'test-token', fetchImpl });

  const { rawPayload, provenance } = await source.fetch(IDENTITY, { allowNewRun: true });
  assert.equal(rawPayload.title, 'New Run Item');
  assert.equal(provenance.reused, false);
});

test('maps HTTP 401 to AUTH_REQUIRED', async () => {
  const fetchImpl = recordingFetch(() => mockResponse({ status: 401, json: {} }));
  const source = createApifyAmazonSource({ token: 'bad-token', fetchImpl });
  await assert.rejects(() => source.findRecentRun(), (err) => err.code === 'AUTH_REQUIRED');
});

test('maps HTTP 429 to RATE_LIMITED', async () => {
  const fetchImpl = recordingFetch(() => mockResponse({ status: 429, json: {} }));
  const source = createApifyAmazonSource({ token: 'test-token', fetchImpl });
  await assert.rejects(() => source.findRecentRun(), (err) => err.code === 'RATE_LIMITED');
});

test('maps other HTTP errors to ACQUISITION_FAILED', async () => {
  const fetchImpl = recordingFetch(() => mockResponse({ status: 500, json: {} }));
  const source = createApifyAmazonSource({ token: 'test-token', fetchImpl });
  await assert.rejects(() => source.findRecentRun(), (err) => err.code === 'ACQUISITION_FAILED');
});

test('maps an empty dataset from a new run to PAYLOAD_INVALID', async () => {
  const fetchImpl = recordingFetch((url) => {
    if (url.includes('/runs?')) return mockResponse({ json: { data: { items: [], total: 0, count: 0, offset: 0, limit: 5, desc: true } } });
    return mockResponse({ json: [] }); // empty dataset
  });
  const source = createApifyAmazonSource({ token: 'test-token', fetchImpl });
  await assert.rejects(() => source.fetch(IDENTITY, { allowNewRun: true }), (err) => err.code === 'PAYLOAD_INVALID');
});

test('the token never appears in a thrown ConnectorError message or details', async () => {
  const secretToken = 'super-secret-token-value-123';
  const fetchImpl = recordingFetch(() => mockResponse({ status: 500, json: {} }));
  const source = createApifyAmazonSource({ token: secretToken, fetchImpl });

  await assert.rejects(() => source.findRecentRun(), (err) => {
    const serialized = JSON.stringify({ message: err.message, details: err.details });
    assert.doesNotMatch(serialized, new RegExp(secretToken));
    return true;
  });
});
