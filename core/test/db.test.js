import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { isAbsolute, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb, getHealth, getReadiness, defaultDbPath } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';

function tempDbPath() {
  const dir = mkdtempSync(join(tmpdir(), 'pi-core-test-'));
  return join(dir, 'test.db');
}

test('default db path is computed relative to the repo checkout, not a hardcoded developer-specific literal', () => {
  const p = defaultDbPath();
  assert.ok(isAbsolute(p));
  assert.ok(p.endsWith(join('data', 'product-intelligence.db')));

  // The real invariant: the path is *derived* from where this module lives
  // on disk (any checkout location — /home/developer, /Users/developer, C:\..., a CI
  // runner, a Docker image — is fine), not a literal baked in independent
  // of the checkout. Recompute the expected repo root the same way
  // db.js does (relative to its own file, two levels up) and require the
  // returned path to actually be rooted there, wherever "there" is.
  const coreRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
  const expectedRoot = join(coreRoot, '..', 'data', 'product-intelligence.db');
  assert.equal(p, expectedRoot);
});

test('database initializes from zero and reports healthy', () => {
  const db = initDb(tempDbPath());
  const health = getHealth(db);
  assert.equal(health.database, 'healthy');
  assert.equal(health.schema_version, 4); // 001_initial + 002_analysis_reports + 003_history_query_indices + 004_evidence_supersession
  db.close();
});

test('readiness checks migrations, integrity, and foreign keys', () => {
  const db = initDb(':memory:');
  assert.deepEqual(getReadiness(db), {
    ready: true,
    database: 'healthy',
    schema_version: 4,
    integrity: 'ok',
    foreign_key_violations: 0,
  });
  db.close();
});

test('initialization is idempotent — safe to run repeatedly on the same file', () => {
  const path = tempDbPath();
  const db1 = initDb(path);
  assert.equal(getHealth(db1).schema_version, 4);
  db1.close();

  const db2 = initDb(path); // re-open + re-init same file
  assert.equal(getHealth(db2).schema_version, 4); // not 5 — migrations weren't reapplied
  db2.close();
});

test('tenant/store/channel-account relationships persist', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);

  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({
    storeId: store.id,
    platform: 'amazon',
    externalAccountId: 'amazon-us-demo',
    displayName: 'Demo Store / Amazon US',
  });

  assert.equal(store.tenant_id, tenant.id);
  assert.equal(channelAccount.store_id, store.id);
  assert.equal(channelAccount.platform, 'amazon');
  db.close();
});

test('canonical product / listing relationship persists, and upsert does not duplicate', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);

  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const product = repo.createCanonicalProduct({ tenantId: tenant.id, name: 'Demo Ceramic Mug' });

  const listing1 = repo.upsertListing({
    channelAccountId: channelAccount.id,
    canonicalProductId: product.id,
    platform: 'amazon',
    externalId: 'B0DEMOASIN1',
    title: 'Demo Ceramic Mug',
  });
  assert.equal(listing1.canonical_product_id, product.id);

  // Re-importing the same external listing updates, doesn't duplicate.
  const listing2 = repo.upsertListing({
    channelAccountId: channelAccount.id,
    canonicalProductId: product.id,
    platform: 'amazon',
    externalId: 'B0DEMOASIN1',
    title: 'Demo Ceramic Mug (Updated Title)',
  });
  assert.equal(listing2.id, listing1.id);
  assert.equal(listing2.title, 'Demo Ceramic Mug (Updated Title)');

  const count = db.prepare('SELECT COUNT(*) AS n FROM listings').get().n;
  assert.equal(count, 1);
  db.close();
});

test('snapshot raw payload survives round trip byte-for-byte', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { tenant, listing } = seedTenantStoreListing(repo);

  const rawPayload = { title: 'Demo Product', stars: 4.4, reviewsCount: 246, weird_unicode: 'ürün Ö' };
  const snapshot = repo.createSnapshot({ listingId: listing.id, rawPayload });

  const reloaded = repo.getSnapshot(snapshot.id);
  assert.deepEqual(JSON.parse(reloaded.raw_payload), rawPayload);
  db.close();
});

test('evidence provenance survives round trip, including nullable snapshot_id', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { listing } = seedTenantStoreListing(repo);

  const evidence = repo.recordEvidence({
    listingId: listing.id,
    snapshotId: null, // provenance without a snapshot must be allowed
    evidenceType: 'price',
    sourceType: 'third_party_provider',
    sourceMethod: 'apify',
    sourceReference: 'run-123/dataset-456',
    rawValue: '34.90 USD',
    normalizedValue: JSON.stringify({ value: 34.9, currency: 'USD' }),
    confidence: 0.95,
    sensitivity: 'PUBLIC',
  });

  const reloaded = repo.getEvidence(evidence.id);
  assert.equal(reloaded.snapshot_id, null);
  assert.equal(reloaded.source_type, 'third_party_provider');
  assert.equal(reloaded.sensitivity, 'PUBLIC');
  assert.equal(JSON.parse(reloaded.normalized_value).currency, 'USD');
  db.close();
});

test('UNKNOWN/missing fields remain null, never fabricated', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { listing } = seedTenantStoreListing(repo);

  const evidence = repo.recordEvidence({
    listingId: listing.id,
    evidenceType: 'best_seller_rank',
    sourceType: 'third_party_provider',
    rawValue: null,
    normalizedValue: null,
  });
  const reloaded = repo.getEvidence(evidence.id);
  assert.equal(reloaded.raw_value, null);
  assert.equal(reloaded.normalized_value, null);
  assert.notEqual(reloaded.raw_value, 0);
  db.close();
});

test('review persists correctly, including unknown verified_purchase', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { listing } = seedTenantStoreListing(repo);

  const known = repo.recordReview({
    listingId: listing.id,
    externalReviewId: 'r-1',
    rating: 5,
    body: 'Great product',
    verifiedPurchase: true,
  });
  const unknown = repo.recordReview({
    listingId: listing.id,
    externalReviewId: 'r-2',
    rating: 3,
    body: 'It was okay',
    verifiedPurchase: null,
  });

  assert.equal(repo.getReview(known.id).verified_purchase, 1);
  assert.equal(repo.getReview(unknown.id).verified_purchase, null);
  db.close();
});

test('finding <-> evidence links work', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { listing, product } = seedTenantStoreListing(repo);

  const ev1 = repo.recordEvidence({
    listingId: listing.id,
    evidenceType: 'review_theme',
    sourceType: 'user_entry',
    rawValue: 'packaging complaints',
  });
  const ev2 = repo.recordEvidence({
    listingId: listing.id,
    evidenceType: 'review_theme',
    sourceType: 'user_entry',
    rawValue: 'more packaging complaints',
  });

  const finding = repo.createFinding({
    listingId: listing.id,
    canonicalProductId: product.id,
    findingType: 'customer_complaint',
    claim: 'Packaging complaints dominate negative reviews',
    confidence: 0.8,
    evidenceIds: [ev1.id, ev2.id],
  });

  const linkedIds = repo.getFindingEvidenceIds(finding.id).sort();
  assert.deepEqual(linkedIds, [ev1.id, ev2.id].sort());
  db.close();
});

test('recommendation <-> finding links work', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { listing, product } = seedTenantStoreListing(repo);

  const finding = repo.createFinding({
    listingId: listing.id,
    canonicalProductId: product.id,
    findingType: 'customer_complaint',
    claim: 'Packaging complaints dominate negative reviews',
  });

  const recommendation = repo.createRecommendation({
    listingId: listing.id,
    recommendedAction: 'Improve packaging expectation/quality',
    reason: 'Packaging is the top recurring complaint',
    priority: 'high',
    findingIds: [finding.id],
  });

  assert.deepEqual(repo.getRecommendationFindingIds(recommendation.id), [finding.id]);
  db.close();
});

test('run status persists across start/finish', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { listing } = seedTenantStoreListing(repo);

  const run = repo.startRun({ listingId: listing.id, source: 'apify' });
  assert.equal(run.status, 'running');
  assert.equal(repo.getRun(run.id).completed_at, null);

  const finished = repo.finishRun({
    runId: run.id,
    status: 'completed',
    evidenceCount: 12,
    reviewCount: 246,
    provider: 'apify',
  });
  assert.equal(finished.status, 'completed');
  assert.ok(finished.completed_at);
  assert.equal(finished.evidence_count, 12);
  db.close();
});

test('getAnalysesByListing/getReportsByListing use the composite (listing_id, generated_at) index, never a whole-history sort', () => {
  // repository.js filters by listing_id AND orders by generated_at DESC,
  // rowid DESC — 003_history_query_indices adds a composite index on
  // (listing_id, generated_at DESC) so the query planner satisfies both
  // the filter and the primary ordering from one index scan, rather than
  // loading every one of a listing's analyses/reports into a temp b-tree
  // to sort. (rowid can't be named as an explicit index column in this
  // SQLite build, so the rowid tiebreaker still costs a small in-memory
  // sort — but SQLite reports that as "LAST TERM OF ORDER BY", scoped to
  // only the rows sharing one generated_at value, never the bare
  // "ORDER BY" that would mean the whole per-listing history got sorted.)
  // This is a real regression guard: it fails loudly if the index is ever
  // dropped/renamed such that SQLite falls back to sorting everything,
  // which is exactly the cost that grows with a listing's history length
  // this migration exists to avoid.
  const db = initDb(':memory:');
  for (const table of ['analyses', 'reports']) {
    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT * FROM ${table} WHERE listing_id = ? ORDER BY generated_at DESC, rowid DESC`
      )
      .all('any-listing-id');
    const planText = plan.map((row) => row.detail).join(' | ');
    assert.match(planText, /USING INDEX idx_\w+_listing_generated/, `${table}: ${planText}`);
    assert.doesNotMatch(planText, /USE TEMP B-TREE FOR ORDER BY/, `${table}: ${planText}`);
    // The only sort left, if any, must be scoped to the tiebreaker term —
    // never a bare full-result sort.
    if (/TEMP B-TREE/.test(planText)) {
      assert.match(planText, /LAST TERM OF ORDER BY/, `${table}: ${planText}`);
    }
  }
  db.close();
});

test('getRecentListings tags dataSource from the most recent evidence row\'s source_reference — fixture vs real vs no evidence at all', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const { listing: fixtureListing } = seedTenantStoreListing(repo);
  repo.recordEvidence({
    listingId: fixtureListing.id,
    evidenceType: 'price',
    sourceType: 'third_party_provider',
    sourceReference: 'fixture:/some/path/raw-product.json',
    rawValue: '10.00',
  });

  const { tenant, store, channelAccount } = seedTenantStoreListing(repo);
  const realListing = repo.upsertListing({
    channelAccountId: channelAccount.id,
    canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: 'Real Product' }).id,
    platform: 'amazon',
    externalId: 'B0REALASIN1',
    title: 'Real Product',
  });
  repo.recordEvidence({
    listingId: realListing.id,
    evidenceType: 'price',
    sourceType: 'third_party_provider',
    sourceReference: 'apify:run:abc123/dataset:def456',
    rawValue: '20.00',
  });

  const noEvidenceListing = repo.upsertListing({
    channelAccountId: channelAccount.id,
    canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: 'No Evidence Product' }).id,
    platform: 'amazon',
    externalId: 'B0NOEVIDENCE',
    title: 'No Evidence Product',
  });

  const byId = Object.fromEntries(repo.getRecentListings({ limit: 10 }).map((l) => [l.id, l]));
  assert.equal(byId[fixtureListing.id].dataSource, 'fixture');
  assert.equal(byId[realListing.id].dataSource, 'real');
  assert.equal(byId[noEvidenceListing.id].dataSource, 'unknown');
  db.close();
});

test('migration 004 upgrades an existing v3 database in place: rows kept, none superseded, chains stay linear', () => {
  const path = tempDbPath();
  // Build a v3 database the way it exists on disk today: 001-003 only.
  const v3 = new DatabaseSync(path);
  v3.exec('CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);');
  const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'persistence', 'migrations');
  for (const file of ['001_initial.sql', '002_analysis_reports.sql', '003_history_query_indices.sql']) {
    v3.exec(readFileSync(join(migrationsDir, file), 'utf8'));
    v3.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(file, '2026-10-01T00:00:00.000Z');
  }
  const { listing } = seedTenantStoreListing(createRepository(v3));
  v3.prepare(
    `INSERT INTO evidence (id, listing_id, evidence_type, source_type, normalized_value, sensitivity, captured_at, created_at)
     VALUES ('ev-old', ?, 'operational_sales', 'manual_import', '{}', 'BUSINESS_INTERNAL', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`
  ).run(listing.id);
  v3.close();

  const db = initDb(path);
  assert.equal(getHealth(db).schema_version, 4);
  const repo = createRepository(db);
  const [row] = repo.getEvidenceByListing(listing.id);
  assert.equal(row.id, 'ev-old');
  assert.equal(row.supersedes_evidence_id, null);

  const evidence = { listingId: listing.id, evidenceType: 'operational_sales', sourceType: 'manual_import', sensitivity: 'BUSINESS_INTERNAL' };
  repo.recordEvidence({ ...evidence, supersedesEvidenceId: 'ev-old' });
  // A row can be superseded only once, and only by citing a real row.
  assert.throws(() => repo.recordEvidence({ ...evidence, supersedesEvidenceId: 'ev-old' }));
  assert.throws(() => repo.recordEvidence({ ...evidence, supersedesEvidenceId: 'no-such-row' }));
  assert.equal(getReadiness(db).foreign_key_violations, 0);
  db.close();
});

test('foreign-key integrity is enforced', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);

  assert.throws(() => {
    repo.createStore({ tenantId: 'does-not-exist', name: 'Orphan Store' });
  });
  db.close();
});

function seedTenantStoreListing(repo) {
  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const product = repo.createCanonicalProduct({ tenantId: tenant.id, name: 'Demo Product' });
  const listing = repo.upsertListing({
    channelAccountId: channelAccount.id,
    canonicalProductId: product.id,
    platform: 'amazon',
    externalId: 'B0DEMO',
    title: 'Demo Product',
  });
  return { tenant, store, channelAccount, product, listing };
}
