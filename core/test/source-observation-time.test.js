import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { bootstrapDefaultContext } from '../src/application/bootstrap-context.js';
import { analyzeAmazonProduct } from '../src/application/analyze-product.js';
import { createAmazonConnector } from '../src/connectors/amazon/amazon-connector.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';

const raw = JSON.parse(readFileSync(new URL('./fixtures/amazon/raw-product.json', import.meta.url), 'utf8'));

test('reimporting provider data without its observation time cannot label it fresh', async () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { tenant, store, channelAccount } = bootstrapDefaultContext(db, repo);
  try {
    const connector = createAmazonConnector({ source: {
      async fetch() {
        return { rawPayload: raw, provenance: { sourceReference: 'apify:run:old-run/dataset:old-data', reused: true } };
      },
    } });
    const result = await analyzeAmazonProduct({ input: 'B0FIXTURE1', connector, repo,
      tenantId: tenant.id, storeId: store.id, channelAccountId: channelAccount.id });
    const metric = result.metrics.find(m => m.key === 'source_freshness');
    assert.equal(metric.state, 'UNAVAILABLE');
    assert.equal(metric.value, null);
    assert.match(metric.reason, /source observation time/);
  } finally { db.close(); }
});

test('source age uses an explicit original observation time, not the local recording time', () => {
  const original = '2020-01-01T00:00:00.000Z';
  const result = analyzeListingSnapshot({ evidence: [], snapshot: { captured_at: new Date().toISOString() }, sourceObservedAt: original });
  const metric = result.metrics.find(m => m.key === 'source_freshness');
  assert.equal(metric.state, 'AVAILABLE');
  assert.equal(metric.value.tier, 'stale');
  assert.ok(metric.value.ageHours > 24 * 365);
  assert.equal(metric.value.observedAt, original);
});

test('missing, malformed, and future observation times never become a fresh zero-age source', () => {
  for (const sourceObservedAt of [null, '', 'not-a-date', '2999-01-01T00:00:00.000Z']) {
    const result = analyzeListingSnapshot({ evidence: [], sourceObservedAt });
    const metric = result.metrics.find(m => m.key === 'source_freshness');
    assert.equal(metric.state, 'UNAVAILABLE');
    assert.equal(metric.value, null);
    assert.ok(metric.reason.length > 0);
  }
});
