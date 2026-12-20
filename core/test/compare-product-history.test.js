import { test } from 'node:test';
import assert from 'node:assert/strict';

import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { createMetric } from '../src/domain/metric.js';
import { compareProductHistory } from '../src/application/compare-product-history.js';

const T1 = '2026-09-01T00:00:00.000Z';
const T2 = '2026-09-08T00:00:00.000Z';

function seedListing(repo) {
  const tenant = repo.createTenant({ name: 'T' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'S' });
  const ca = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const cp = repo.createCanonicalProduct({ tenantId: tenant.id, name: 'Mug' });
  return repo.upsertListing({
    channelAccountId: ca.id,
    canonicalProductId: cp.id,
    platform: 'amazon',
    externalId: 'B0HIST1',
    title: 'Mug',
  });
}

function metrics(rating, price) {
  return [
    createMetric({ key: 'rating_quality', label: 'Rating quality', state: 'AVAILABLE', value: { rating, tier: 'good' }, evidenceIds: ['e'] }),
    createMetric({ key: 'price_observation', label: 'Price observation', state: 'AVAILABLE', value: { amount: price, currency: 'USD' }, evidenceIds: ['e'] }),
  ];
}

test('no analyses persisted => analysisCount 0, baseline null, explanatory note', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const listing = seedListing(repo);
  const out = compareProductHistory({ listingId: listing.id, db });
  assert.equal(out.analysisCount, 0);
  assert.equal(out.baseline, null);
  assert.match(out.summary.note, /no analyses persisted/);
  db.close();
});

test('one analysis => baseline null, "no comparison baseline yet"', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const listing = seedListing(repo);
  repo.createAnalysis({ listingId: listing.id, analyzer: 'deterministic-v1', metrics: metrics(4.4, 34.9), generatedAt: T1 });
  const out = compareProductHistory({ listingId: listing.id, db });
  assert.equal(out.analysisCount, 1);
  assert.equal(out.baseline, null);
  assert.match(out.summary.note, /nothing to compare/);
  db.close();
});

test('two analyses => deterministic diff of the latest pair, newest as current', () => {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const listing = seedListing(repo);
  const a1 = repo.createAnalysis({ listingId: listing.id, analyzer: 'deterministic-v1', metrics: metrics(4.4, 34.9), generatedAt: T1 });
  const a2 = repo.createAnalysis({ listingId: listing.id, analyzer: 'deterministic-v1', metrics: metrics(4.1, 37.9), generatedAt: T2 });

  const out = compareProductHistory({ listingId: listing.id, db });
  assert.equal(out.analysisCount, 2);
  assert.equal(out.baseline.analysisId, a1.id);
  assert.equal(out.current.analysisId, a2.id);

  const byKey = Object.fromEntries(out.changes.map((c) => [c.key, c]));
  assert.equal(byKey.rating_quality.delta, -0.3);
  assert.equal(byKey.rating_quality.favorable, false);
  assert.equal(byKey.price_observation.direction, 'up');
  assert.equal(byKey.price_observation.favorable, false);
  assert.equal(out.summary.unfavorableCount, 2);
  db.close();
});

test('requires a listingId', () => {
  assert.throws(() => compareProductHistory({}), /requires a listingId/);
});
