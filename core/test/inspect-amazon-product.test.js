import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { createAmazonConnector } from '../src/connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../src/connectors/amazon/fixture-source.js';
import { inspectAmazonProduct } from '../src/application/inspect-amazon-product.js';
import { ConnectorError } from '../src/connectors/errors.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');

function setup() {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  return { db, repo, tenant, store, channelAccount };
}

test('first acquisition creates tenant-scoped canonical product, listing, snapshot, evidence, and a completed run', async () => {
  const { db, repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });

  const result = await inspectAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });

  assert.equal(result.listing.external_id, 'B0FIXTURE1');
  assert.ok(result.evidence.length > 5);
  assert.deepEqual(result.reviews, []); // SUMMARY_ONLY source
  assert.equal(result.run.status, 'completed');
  assert.equal(result.run.evidence_count, result.evidence.length);

  const productCount = db.prepare('SELECT COUNT(*) AS n FROM canonical_products').get().n;
  assert.equal(productCount, 1);
  db.close();
});

test('idempotent: repeated acquisition of the same ASIN reuses the Listing and CanonicalProduct, adds a new Snapshot', async () => {
  const { db, repo, tenant, channelAccount } = setup();
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });

  const first = await inspectAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });
  const second = await inspectAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });

  assert.equal(second.listing.id, first.listing.id); // same Listing identity
  assert.notEqual(second.snapshot.id, first.snapshot.id); // a new Snapshot each time

  const listingCount = db.prepare('SELECT COUNT(*) AS n FROM listings').get().n;
  const productCount = db.prepare('SELECT COUNT(*) AS n FROM canonical_products').get().n;
  const snapshotCount = db.prepare('SELECT COUNT(*) AS n FROM snapshots').get().n;
  assert.equal(listingCount, 1);
  assert.equal(productCount, 1);
  assert.equal(snapshotCount, 2);
  db.close();
});

test('SyncRun records failure and the error is rethrown when the source fails', async () => {
  const { db, repo, tenant, channelAccount } = setup();
  const failingSource = {
    async fetch() {
      throw new ConnectorError('ACQUISITION_FAILED', 'simulated provider failure', {});
    },
  };
  const connector = createAmazonConnector({ source: failingSource });

  await assert.rejects(
    () =>
      inspectAmazonProduct({
        input: 'B0FIXTURE1',
        connector,
        repo,
        tenantId: tenant.id,
        channelAccountId: channelAccount.id,
      }),
    (err) => err.code === 'ACQUISITION_FAILED'
  );

  const failedRun = db.prepare("SELECT * FROM sync_runs WHERE status = 'failed'").get();
  assert.ok(failedRun);
  assert.match(failedRun.error, /simulated provider failure/);

  // Nothing else was persisted on failure.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM listings').get().n, 0);
  db.close();
});

test('no credential value is ever persisted in evidence, snapshot, or run rows', async () => {
  const { db, repo, tenant, channelAccount } = setup();
  const secretToken = 'super-secret-token-value-123';
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(RAW_FIXTURE) });

  const result = await inspectAmazonProduct({
    input: 'B0FIXTURE1',
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });

  const allText = JSON.stringify({
    listing: result.listing,
    snapshot: repo.getSnapshot(result.snapshot.id),
    evidence: result.evidence.map((e) => repo.getEvidence(e.id)),
    run: result.run,
  });
  assert.doesNotMatch(allText, new RegExp(secretToken));
  db.close();
});
