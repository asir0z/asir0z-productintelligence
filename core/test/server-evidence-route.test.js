import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createServer } from '../src/server.js';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';

// POST /v1/amazon/evidence — closes the last hop of the evidence chain a
// business-user workflow audit found broken: CLAIM -> WHY? -> EVIDENCE
// stopped at an opaque id with no way to resolve it back to what was
// actually observed (SOURCE/OBSERVATION). Read-only, no acquisition.

async function withServer(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-evidence-srv-'));
  const dbPath = join(dir, 'pi.db');
  initDb(dbPath).close();
  const server = createServer({ dbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`, dbPath);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

function post(base, route, body) {
  return fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

test('POST /v1/amazon/evidence requires an id', async () => {
  await withServer(async (base) => {
    const res = await post(base, '/v1/amazon/evidence', {});
    assert.equal(res.status, 400);
  });
});

test('POST /v1/amazon/evidence: an unknown id returns 404, not a fabricated row', async () => {
  await withServer(async (base) => {
    const res = await post(base, '/v1/amazon/evidence', { id: 'does-not-exist' });
    assert.equal(res.status, 404);
  });
});

test('POST /v1/amazon/evidence: resolves a real evidence id cited by a live report, end to end', async () => {
  await withServer(async (base) => {
    const historyRes = await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    const history = await historyRes.json();
    const ratingMetric = history.reportModel.metrics.find((m) => m.key === 'rating_quality');
    assert.ok(ratingMetric.evidenceIds.length > 0);
    const evidenceId = ratingMetric.evidenceIds[0];

    const evRes = await post(base, '/v1/amazon/evidence', { id: evidenceId });
    assert.equal(evRes.status, 200);
    const body = await evRes.json();
    assert.equal(body.evidenceType, 'rating');
    assert.ok(body.rawValue !== null && body.rawValue !== undefined);
    assert.ok(body.capturedAt);
    assert.equal(body.sourceType, 'third_party_provider');
  });
});

test('POST /v1/amazon/evidence never leaks listing_id, snapshot_id, or source_reference (internal fixture path / provider run id)', async () => {
  await withServer(async (base, dbPath) => {
    const historyRes = await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    const history = await historyRes.json();
    const evidenceId = history.reportModel.metrics.find((m) => m.key === 'rating_quality').evidenceIds[0];

    const evRes = await post(base, '/v1/amazon/evidence', { id: evidenceId });
    const raw = await evRes.text();
    assert.doesNotMatch(raw, /fixture:/);
    const body = JSON.parse(raw);
    assert.deepEqual(
      Object.keys(body).sort(),
      ['capturedAt', 'confidence', 'evidenceType', 'normalizedValue', 'rawValue', 'sourceType'].sort()
    );

    // sanity: the db really does carry listing_id/source_reference on this
    // row — proves the omission above is a deliberate projection, not an
    // accident of the fixture data happening to lack these fields.
    const db = initDb(dbPath);
    const repo = createRepository(db);
    const row = repo.getEvidence(evidenceId);
    assert.ok(row.listing_id);
    assert.match(row.source_reference, /^fixture:/);
    db.close();
  });
});

test('POST /v1/amazon/evidence refuses a non-PUBLIC evidence row even if the id is real', async () => {
  await withServer(async (base, dbPath) => {
    const db = initDb(dbPath);
    const repo = createRepository(db);
    const tenant = repo.createTenant({ name: 'T' });
    const store = repo.createStore({ tenantId: tenant.id, name: 'S' });
    const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
    const product = repo.createCanonicalProduct({ tenantId: tenant.id, name: 'P' });
    const listing = repo.upsertListing({ channelAccountId: channelAccount.id, canonicalProductId: product.id, platform: 'amazon', externalId: 'B0SECRET1' });
    const evidence = repo.recordEvidence({
      listingId: listing.id,
      evidenceType: 'internal_note',
      sourceType: 'manual_import',
      sensitivity: 'BUSINESS_INTERNAL',
      rawValue: 'should never be exposed',
    });
    db.close();

    const res = await post(base, '/v1/amazon/evidence', { id: evidence.id });
    assert.equal(res.status, 404);
    const raw = await res.text();
    assert.doesNotMatch(raw, /should never be exposed/);
  });
});
