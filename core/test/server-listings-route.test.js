import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initDb } from '../src/persistence/db.js';
import { createServer } from '../src/server.js';

// GET /v1/amazon/listings — closes the gap a rendered-browser product-
// workflow audit found: there was no way to browse past analyses at
// either the UI or API layer, so "return later and see what changed"
// (temporal intelligence's own core promise) required remembering and
// retyping the exact same URL/ASIN. Read-only, no acquisition.

async function withServer(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-listings-srv-'));
  const dbPath = join(dir, 'pi.db');
  initDb(dbPath).close();
  const server = createServer({ dbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

function post(base, route, body) {
  return fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
}

test('GET /v1/amazon/listings on a fresh database returns an empty list, not an error', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/v1/amazon/listings`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.listings, []);
  });
});

test('GET /v1/amazon/listings lists every distinct product analyzed so far, newest-first, without re-running any analysis', async () => {
  await withServer(async (base) => {
    await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    await post(base, '/v1/amazon/history', { asin: 'B0COMPETE1', fixtureKey: 'competitor_mug' });

    const res = await fetch(`${base}/v1/amazon/listings`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.listings.length, 2);
    // newest-first: competitor_mug was captured second
    assert.equal(body.listings[0].asin, 'B0COMPETE1');
    assert.equal(body.listings[1].asin, 'B0FIXTURE1');
    for (const listing of body.listings) {
      assert.ok(listing.title);
      assert.equal(listing.platform, 'amazon');
      assert.ok(listing.lastCapturedAt);
      assert.ok(listing.firstCapturedAt);
    }
  });
});

test('GET /v1/amazon/listings: re-analyzing the SAME listing updates its position/timestamp but does not duplicate the row', async () => {
  await withServer(async (base) => {
    await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    await post(base, '/v1/amazon/history', { asin: 'B0COMPETE1', fixtureKey: 'competitor_mug' });
    await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' }); // re-observe the first one

    const res = await fetch(`${base}/v1/amazon/listings`);
    const body = await res.json();
    assert.equal(body.listings.length, 2); // still 2 distinct listings, not 3
    assert.equal(body.listings[0].asin, 'B0FIXTURE1'); // now the most recently touched
  });
});

test('GET /v1/amazon/listings exposes saved IDs without db paths or fixture paths', async () => {
  await withServer(async (base) => {
    await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    const res = await fetch(`${base}/v1/amazon/listings`);
    const raw = await res.text();
    assert.doesNotMatch(raw, /fixture:/);
    assert.doesNotMatch(raw, /\.db/);
    const body = JSON.parse(raw);
    assert.deepEqual(
      Object.keys(body.listings[0]).sort(),
      ['listingId', 'reportId', 'asin', 'canonicalUrl', 'dataSource', 'firstCapturedAt', 'lastCapturedAt', 'platform', 'title'].sort()
    );
  });
});

// A demo-derived listing has NO reusable REAL capture behind it — the real
// (cache-only) path will correctly return NO_REUSABLE_CAPTURE if
// re-analyzed. dataSource is what lets the UI say so honestly up front,
// rather than a user discovering it only after clicking and hitting a
// confusing dead end. Never solved by hiding the listing — see
// repository.js#getRecentListings.
test('GET /v1/amazon/listings: dataSource is "fixture" for demo captures, never confused for a real reusable capture', async () => {
  await withServer(async (base) => {
    await post(base, '/v1/amazon/history', { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    const body = await (await fetch(`${base}/v1/amazon/listings`)).json();
    assert.equal(body.listings.length, 1);
    assert.equal(body.listings[0].dataSource, 'fixture');
  });
});
