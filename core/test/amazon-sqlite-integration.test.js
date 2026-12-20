import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { createAmazonConnector } from '../src/connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../src/connectors/amazon/fixture-source.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');

// Full fixture-derived flow, offline, no network/AI/Docker: connector
// acquisition+normalization feeding straight into PKG-01 SQLite persistence.
test('fixture-derived Amazon listing persists through Tenant -> ... -> Evidence, no network required', async () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);

  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const product = repo.createCanonicalProduct({ tenantId: tenant.id, name: 'Demo Handmade Ceramic Mug' });

  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });
  const run = repo.startRun({ source: 'apify' });

  const { identity, rawPayload } = await connector.acquire('B0FIXTURE1');
  const normalized = connector.normalize(rawPayload, identity, { sourceReference: 'run-fixture/dataset-fixture' });

  const listing = repo.upsertListing({
    channelAccountId: channelAccount.id,
    canonicalProductId: product.id,
    ...normalized.listing,
  });

  const snapshot = repo.createSnapshot({ listingId: listing.id, rawPayload: normalized.snapshot.rawPayload });

  const evidenceRows = normalized.evidence.map((e) =>
    repo.recordEvidence({
      listingId: listing.id,
      snapshotId: snapshot.id,
      evidenceType: e.evidenceType,
      sourceType: e.sourceType,
      sourceMethod: e.sourceMethod,
      sourceReference: e.sourceReference,
      rawValue: JSON.stringify(e.rawValue),
      normalizedValue: JSON.stringify(e.normalizedValue),
      confidence: e.confidence,
      sensitivity: e.sensitivity,
    })
  );

  for (const review of normalized.reviews) {
    repo.recordReview({ listingId: listing.id, ...review });
  }

  repo.finishRun({
    runId: run.id,
    status: 'completed',
    evidenceCount: evidenceRows.length,
    reviewCount: normalized.reviews.length,
    provider: 'apify',
  });

  // --- read back and verify ---

  const reloadedListing = repo.getListing(listing.id);
  assert.equal(reloadedListing.external_id, 'B0FIXTURE1');
  assert.equal(reloadedListing.canonical_product_id, product.id);

  const reloadedSnapshot = repo.getSnapshot(snapshot.id);
  assert.equal(JSON.parse(reloadedSnapshot.raw_payload).asin, 'B0FIXTURE1');

  assert.ok(evidenceRows.length > 5); // real fields actually produced rows
  for (const row of evidenceRows) {
    const reloaded = repo.getEvidence(row.id);
    assert.equal(reloaded.source_type, 'third_party_provider');
    assert.equal(reloaded.listing_id, listing.id);
  }

  const reviewCount = db.prepare('SELECT COUNT(*) AS n FROM reviews WHERE listing_id = ?').get(listing.id).n;
  assert.equal(reviewCount, 0); // SUMMARY_ONLY source: no fabricated reviews

  const reloadedRun = repo.getRun(run.id);
  assert.equal(reloadedRun.status, 'completed');
  assert.equal(reloadedRun.evidence_count, evidenceRows.length);
  assert.equal(reloadedRun.review_count, 0);

  db.close();
});
