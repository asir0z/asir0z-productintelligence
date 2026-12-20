import { test } from 'node:test';
import assert from 'node:assert/strict';

import { initDb, getHealth } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';

function setup() {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const product = repo.createCanonicalProduct({ tenantId: tenant.id, name: 'Demo Product' });
  const listing = repo.upsertListing({
    channelAccountId: channelAccount.id,
    canonicalProductId: product.id,
    platform: 'amazon',
    externalId: 'B0FIXTURE1',
  });
  const snapshot = repo.createSnapshot({ listingId: listing.id, rawPayload: { asin: 'B0FIXTURE1' } });
  return { db, repo, listing, snapshot };
}

test('migration 002 applies alongside 001 — additively (no existing table dropped); schema_version counts every migration (4)', () => {
  const db = initDb(':memory:');
  const health = getHealth(db);
  assert.equal(health.database, 'healthy');
  assert.equal(health.schema_version, 4);
  // Pre-existing 001 tables are untouched.
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='listings'").get());
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='findings'").get());
  // New 002 tables exist.
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='analyses'").get());
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='reports'").get());
  db.close();
});

test('createAnalysis persists metrics/warnings as reconstructable JSON', () => {
  const { db, repo, listing, snapshot } = setup();
  const metrics = [{ key: 'price_observation', state: 'AVAILABLE', value: { amount: 10, currency: 'USD' } }];
  const row = repo.createAnalysis({
    listingId: listing.id,
    snapshotId: snapshot.id,
    analyzer: 'deterministic-v1',
    metrics,
    warnings: ['a warning'],
  });

  assert.ok(row.id);
  const reloaded = repo.getAnalysis(row.id);
  assert.equal(reloaded.listing_id, listing.id);
  assert.equal(reloaded.analyzer, 'deterministic-v1');
  assert.deepEqual(JSON.parse(reloaded.metrics_json), metrics);
  assert.deepEqual(JSON.parse(reloaded.warnings_json), ['a warning']);
  db.close();
});

test('getAnalysesByListing orders newest first', () => {
  const { db, repo, listing, snapshot } = setup();
  const first = repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics: [], generatedAt: '2026-08-01T00:00:00.000Z' });
  const second = repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics: [], generatedAt: '2026-08-02T00:00:00.000Z' });

  const rows = repo.getAnalysesByListing(listing.id);
  assert.deepEqual(rows.map((r) => r.id), [second.id, first.id]);
  db.close();
});

test('analyses that share a generated_at millisecond stay totally ordered by insertion (newest first)', () => {
  const { db, repo, listing, snapshot } = setup();
  const ts = '2026-08-01T00:00:00.000Z'; // identical for all three
  const a1 = repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics: [{ n: 1 }], generatedAt: ts });
  const a2 = repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics: [{ n: 2 }], generatedAt: ts });
  const a3 = repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics: [{ n: 3 }], generatedAt: ts });

  assert.deepEqual(repo.getAnalysesByListing(listing.id).map((r) => r.id), [a3.id, a2.id, a1.id]);
  db.close();
});

test('getLatestAnalysisForListing returns exactly the newest analysis, breaking generated_at ties deterministically', () => {
  const { db, repo, listing, snapshot } = setup();
  assert.equal(repo.getLatestAnalysisForListing(listing.id), null, 'no analyses yet -> null');

  const ts = '2026-08-01T00:00:00.000Z';
  repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics: [{ n: 1 }], generatedAt: ts });
  repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics: [{ n: 2 }], generatedAt: ts });
  const newest = repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics: [{ n: 3 }], generatedAt: ts });

  const latest = repo.getLatestAnalysisForListing(listing.id);
  assert.equal(latest.id, newest.id);
  assert.deepEqual(JSON.parse(latest.metrics_json), [{ n: 3 }]);
  db.close();
});

test('createReport persists the full ReportModel as reconstructable JSON, tied to its analysis', () => {
  const { db, repo, listing, snapshot } = setup();
  const analysis = repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics: [] });
  const reportModel = { identity: { platform: 'amazon', externalId: 'B0FIXTURE1' }, summary: {}, metrics: [], findings: [] };

  const row = repo.createReport({
    listingId: listing.id,
    analysisId: analysis.id,
    intelligenceMode: 'DETERMINISTIC_ONLY',
    reportModel,
  });

  const reloaded = repo.getReport(row.id);
  assert.equal(reloaded.analysis_id, analysis.id);
  assert.equal(reloaded.intelligence_mode, 'DETERMINISTIC_ONLY');
  assert.deepEqual(JSON.parse(reloaded.report_json), reportModel);

  const byListing = repo.getReportsByListing(listing.id);
  assert.equal(byListing.length, 1);
  assert.equal(byListing[0].id, row.id);
  db.close();
});
