import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createServer } from '../src/server.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const CHANGED = join(HERE, 'fixtures', 'amazon', 'raw-product-changed.json');

// /v1/amazon/history needs a persistent db (the report run and the history
// read open it separately) — a real temp file, still no network.
async function withServer(fixturePath, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-hist-srv-'));
  const dbPath = join(dir, 'pi.db');
  const server = createServer({ fixturePath, dbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

function post(base, body) {
  return fetch(`${base}/v1/amazon/history`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('material price history cites both persisted observations and each resolves through the public evidence route', async () => {
  await withServer(RAW, async (base) => {
    const first = await (await post(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' })).json();
    const second = await (await post(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_2' })).json();
    const change = second.history.changes.find(c => c.key === 'price_observation');
    assert.equal(change.material, true);
    assert.deepEqual(change.previous.evidenceIds, first.reportModel.metrics.find(m => m.key === 'price_observation').evidenceIds);
    assert.deepEqual(change.current.evidenceIds, second.reportModel.metrics.find(m => m.key === 'price_observation').evidenceIds);
    assert.notDeepEqual(change.previous.evidenceIds, change.current.evidenceIds);
    for (const side of [change.previous, change.current]) {
      assert.equal(side.unit, 'USD');
      for (const id of side.evidenceIds) {
        const res = await fetch(`${base}/v1/amazon/evidence`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
        assert.equal(res.status, 200);
        const evidence = await res.json();
        assert.equal(evidence.evidenceType, 'price');
        assert.ok(evidence.rawValue.includes(String(side.value)));
      }
    }
  });
});

test('first call: 200 with reportModel + history.baseline null', async () => {
  await withServer(RAW, async (base) => {
    const res = await post(base, { asin: 'B0FIXTURE1' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.reportModel.identity.externalId, 'B0FIXTURE1');
    assert.equal(body.history.baseline, null);
    assert.equal(body.history.analysisCount, 1);
    assert.ok(body.piMeta.runId);
  });
});

test('/v1/amazon/report is unchanged and does NOT carry a history field', async () => {
  await withServer(RAW, async (base) => {
    const res = await fetch(`${base}/v1/amazon/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ asin: 'B0FIXTURE1' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.title, 'Demo Handmade Ceramic Mug');
    assert.ok(!('history' in body));
  });
});

test('unknown route still 404s', async () => {
  await withServer(RAW, async (base) => {
    const res = await fetch(`${base}/v1/amazon/nope`, { method: 'POST' });
    assert.equal(res.status, 404);
  });
});

test('invalid body => 400, never 500', async () => {
  await withServer(RAW, async (base) => {
    const res = await fetch(`${base}/v1/amazon/history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ not json',
    });
    assert.equal(res.status, 400);
  });
});
