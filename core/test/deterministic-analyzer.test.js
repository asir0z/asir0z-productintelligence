import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { createAmazonConnector } from '../src/connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../src/connectors/amazon/fixture-source.js';
import { inspectAmazonProduct } from '../src/application/inspect-amazon-product.js';
import { analyzeListingSnapshot, ANALYZER_ID } from '../src/analysis/deterministic-analyzer.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const SPARSE_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-sparse.json');

async function acquire(fixturePath, asin) {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(fixturePath) });
  const result = await inspectAmazonProduct({ input: asin, connector, repo, tenantId: tenant.id, channelAccountId: channelAccount.id });
  db.close();
  return result;
}

function metricByKey(metrics, key) {
  return metrics.find((m) => m.key === key);
}

test('ANALYZER_ID is a stable, versioned analyzer name', () => {
  assert.equal(ANALYZER_ID, 'deterministic-v1');
});

test('rejects a non-array evidence argument', () => {
  assert.throws(() => analyzeListingSnapshot({ evidence: null }), /requires an evidence array/);
});

test('full fixture: every metric that has data is AVAILABLE and cites real evidence ids', async () => {
  const acquisition = await acquire(RAW_FIXTURE, 'B0FIXTURE1');
  const { metrics, findings, warnings } = analyzeListingSnapshot({
    evidence: acquisition.evidence,
    sourceObservedAt: acquisition.provenance.sourceObservedAt,
  });

  const evidenceIds = new Set(acquisition.evidence.map((e) => e.id));

  const rating = metricByKey(metrics, 'rating_quality');
  assert.equal(rating.state, 'AVAILABLE');
  assert.equal(rating.value.rating, 4.4);
  assert.equal(rating.value.tier, 'good');
  for (const id of rating.evidenceIds) assert.ok(evidenceIds.has(id));

  const volume = metricByKey(metrics, 'review_volume');
  assert.equal(volume.value.count, 246);
  assert.equal(volume.value.tier, 'high');

  const price = metricByKey(metrics, 'price_observation');
  assert.deepEqual(price.value, { amount: 34.9, currency: 'USD' });

  const discount = metricByKey(metrics, 'discount_relation');
  assert.equal(discount.state, 'AVAILABLE');
  assert.equal(discount.value.discountPct, 12.53);

  const completeness = metricByKey(metrics, 'data_completeness');
  assert.equal(completeness.value.ratio, 1);
  assert.deepEqual(completeness.value.missing, []);

  const seller = metricByKey(metrics, 'seller_availability');
  assert.deepEqual(seller.value, { sellerName: 'Demo Samplebrand Store' });

  const consistency = metricByKey(metrics, 'rating_review_consistency');
  assert.deepEqual(consistency.value, { consistent: true });

  const freshness = metricByKey(metrics, 'source_freshness');
  assert.equal(freshness.state, 'AVAILABLE');
  assert.equal(freshness.value.tier, 'fresh');

  // No evidence row from the normalizer ever sets a confidence value today —
  // this must stay honestly UNAVAILABLE, never a fabricated average.
  const confidence = metricByKey(metrics, 'evidence_confidence');
  assert.equal(confidence.state, 'UNAVAILABLE');

  // notable_discount (12.53% >= 10%) is the only finding this fixture crosses.
  assert.deepEqual(findings.map((f) => f.findingType), ['notable_discount']);
  assert.ok(findings[0].evidenceIds.length > 0);
  for (const id of findings[0].evidenceIds) assert.ok(evidenceIds.has(id));

  assert.deepEqual(warnings, [
    'evidence confidence unknown: no evidence row in this snapshot carries an explicit confidence score',
  ]);
});

test('sparse fixture: missing fields become UNAVAILABLE with a reason, never a guessed 0/null value treated as real', async () => {
  const acquisition = await acquire(SPARSE_FIXTURE, 'B0SPARSE01');
  const { metrics, findings, warnings } = analyzeListingSnapshot({
    evidence: acquisition.evidence,
    sourceObservedAt: acquisition.provenance.sourceObservedAt,
  });

  assert.equal(metricByKey(metrics, 'rating_quality').state, 'UNAVAILABLE');
  assert.equal(metricByKey(metrics, 'review_volume').state, 'UNAVAILABLE');
  assert.equal(metricByKey(metrics, 'price_observation').state, 'UNAVAILABLE');
  assert.equal(metricByKey(metrics, 'discount_relation').state, 'UNAVAILABLE');
  assert.equal(metricByKey(metrics, 'seller_availability').state, 'UNAVAILABLE');
  assert.equal(metricByKey(metrics, 'rating_review_consistency').state, 'UNAVAILABLE');

  const completeness = metricByKey(metrics, 'data_completeness');
  assert.equal(completeness.state, 'AVAILABLE'); // completeness is always computable
  assert.ok(completeness.value.ratio < 0.5);

  assert.deepEqual(findings.map((f) => f.findingType), ['sparse_data_warning']);
  assert.match(warnings[0], /sparse product data/);
});

test('rating/review-count inconsistency is flagged as a HIGH-importance finding citing both evidence rows', async () => {
  const acquisition = await acquire(RAW_FIXTURE, 'B0FIXTURE1');
  // Simulate a rating captured without a review_count by dropping that row —
  // exercises the "one present without the other" branch without needing a
  // new fixture file.
  const evidenceWithoutCount = acquisition.evidence.filter((e) => e.evidence_type !== 'review_count');
  const { metrics, findings } = analyzeListingSnapshot({ evidence: evidenceWithoutCount, sourceObservedAt: acquisition.provenance.sourceObservedAt });

  const consistency = metricByKey(metrics, 'rating_review_consistency');
  assert.equal(consistency.value.consistent, false);
  assert.match(consistency.value.reason, /rating present without a review_count/);

  const finding = findings.find((f) => f.findingType === 'rating_review_count_inconsistency');
  assert.ok(finding);
  assert.equal(finding.importance, 'HIGH');
});

test('metrics are deterministic and reproducible for the same evidence set', async () => {
  const acquisition = await acquire(RAW_FIXTURE, 'B0FIXTURE1');
  const first = analyzeListingSnapshot({ evidence: acquisition.evidence, sourceObservedAt: acquisition.provenance.sourceObservedAt });
  const second = analyzeListingSnapshot({ evidence: acquisition.evidence, sourceObservedAt: acquisition.provenance.sourceObservedAt });

  const stripTimestamps = (metrics) => metrics.map(({ computedAt, ...rest }) => rest);
  assert.deepEqual(stripTimestamps(first.metrics), stripTimestamps(second.metrics));
});
