import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createServer } from '../src/server.js';

// Covers the Lagrange local-UI addition to server.js: a bounded dev-only
// `fixtureKey` request field (server.js#FIXTURE_REGISTRY) that lets a caller
// pick a known canned capture per-request instead of relying on the
// process-wide PI_CORE_TEST_FIXTURE env var — and the `metricHistory` field
// added to the /v1/amazon/history response. No new acquisition path: this
// still goes through createFixtureAmazonSource() exactly like the existing
// fixturePath option.

async function withServer(options, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-fixturekey-srv-'));
  const dbPath = join(dir, 'pi.db');
  // No fixturePath and no apifyToken configured at startup — every request
  // in this file must supply its own fixtureKey to succeed offline.
  const server = createServer({ ...options, dbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

function postReport(base, body) {
  return fetch(`${base}/v1/amazon/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function postHistory(base, body) {
  return fetch(`${base}/v1/amazon/history`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('GET /v1/amazon/fixtures lists the bounded, known development fixtures', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/v1/amazon/fixtures`);
    assert.equal(res.status, 200);
    const body = await res.json();
    const keys = body.fixtures.map((f) => f.key).sort();
    assert.deepEqual(keys, ['capture_1', 'capture_2', 'capture_3', 'competitor_mug', 'sparse']);
    const capture1 = body.fixtures.find((f) => f.key === 'capture_1');
    assert.equal(capture1.asin, 'B0FIXTURE1');
    assert.equal(capture1.title, 'Demo Handmade Ceramic Mug');
  });
});

test('POST /v1/amazon/report with fixtureKey works with no fixturePath/apifyToken configured', async () => {
  await withServer({}, async (base) => {
    const res = await postReport(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.title, 'Demo Handmade Ceramic Mug');
    assert.equal(body.reportModel.metrics.find((m) => m.key === 'price_observation').value.amount, 34.9);
  });
});

test('fixtureKey selects the correct canned capture (capture_2 has moved price/rating)', async () => {
  await withServer({}, async (base) => {
    const res = await postReport(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_2' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.reportModel.metrics.find((m) => m.key === 'price_observation').value.amount, 37.9);
  });
});

test('unknown fixtureKey => 400 with the known-key allowlist, never a filesystem read', async () => {
  await withServer({}, async (base) => {
    const res = await postReport(base, { asin: 'B0FIXTURE1', fixtureKey: '../../../etc/passwd' });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'INVALID_INPUT');
    assert.deepEqual(body.error.knownFixtureKeys.sort(), ['capture_1', 'capture_2', 'capture_3', 'competitor_mug', 'sparse']);
  });
});

test('/v1/amazon/history: metricHistory is null on the first analysis, populated on the second', async () => {
  await withServer({}, async (base) => {
    const first = await postHistory(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.history.baseline, null);
    assert.equal(firstBody.metricHistory, null);

    const second = await postHistory(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_2' });
    assert.equal(second.status, 200);
    const secondBody = await second.json();
    assert.ok(secondBody.history.baseline);
    assert.ok(secondBody.metricHistory);
    assert.equal(secondBody.metricHistory.analysisCount, 2);
    const priceSeries = secondBody.metricHistory.metrics.find((m) => m.key === 'price_observation');
    assert.equal(priceSeries.first, 34.9);
    assert.equal(priceSeries.last, 37.9);
    assert.equal(priceSeries.trend, 'increasing');
  });
});

test('/v1/amazon/history: ratingTrajectory is null on the first analysis, a verdict once there is a trajectory', async () => {
  await withServer({}, async (base) => {
    const first = await postHistory(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    assert.equal((await first.json()).ratingTrajectory, null);

    await postHistory(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_2' });
    const third = await postHistory(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_3' });
    const body = await third.json();

    assert.ok(body.ratingTrajectory, 'the third analysis should carry a ratingTrajectory');
    assert.equal(body.ratingTrajectory.trajectoryId, 'rating-trajectory-v1');
    assert.equal(body.ratingTrajectory.observations, 3);
    // rating 4.4 -> 4.1 -> 4.6 nets +0.2 stars (material, up); nothing nets down.
    assert.equal(body.ratingTrajectory.health, 'improving');
    assert.match(body.ratingTrajectory.rationale, /Rating quality 4\.4 → 4\.6/);
    const primaryKeys = body.ratingTrajectory.signals.filter((s) => s.weight === 'primary').map((s) => s.key).sort();
    assert.deepEqual(primaryKeys, ['customer_satisfaction', 'rating_quality']);
  });
});

test('/v1/amazon/history: satisfactionDrivers is null on the first analysis, a per-bucket breakdown once there are two', async () => {
  await withServer({}, async (base) => {
    const first = await postHistory(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    assert.equal((await first.json()).satisfactionDrivers, null);

    const second = await postHistory(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_3' });
    const body = await second.json();

    assert.ok(body.satisfactionDrivers, 'the second analysis should carry satisfactionDrivers');
    assert.equal(body.satisfactionDrivers.driversId, 'satisfaction-drivers-v1');
    assert.equal(body.satisfactionDrivers.buckets.length, 5);
    // capture_1 -> capture_3: the 5-star share grows .62 -> .70, the biggest move.
    assert.equal(body.satisfactionDrivers.headline.star, 5);
    assert.equal(body.satisfactionDrivers.headline.effect, 'favorable');
    assert.match(body.satisfactionDrivers.rationale, /5-star share grew/);
  });
});
