import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createServer } from '../src/server.js';

async function withServer(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-compare-srv-'));
  const dbPath = join(dir, 'pi.db');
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

function post(base, body) {
  return fetch(`${base}/v1/amazon/compare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('POST /v1/amazon/compare with fixtureKeys compares two subjects end to end over real HTTP', async () => {
  await withServer(async (base) => {
    const res = await post(base, { inputs: ['B0FIXTURE1', 'B0COMPARE1'], fixtureKeys: ['capture_1', 'capture_2'] });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.comparison.subjects.length, 2);
    assert.deepEqual(body.subjectErrors, []);
    assert.ok(body.comparison.dimensions.find((d) => d.key === 'rating_quality'));
  });
});

test('fewer than 2 inputs => 400, never reaches acquisition', async () => {
  await withServer(async (base) => {
    const res = await post(base, { inputs: ['B0FIXTURE1'] });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'INVALID_INPUT');
  });
});

test('unknown fixtureKey in fixtureKeys => 400 with the allowlist, never a filesystem read', async () => {
  await withServer(async (base) => {
    const res = await post(base, { inputs: ['B0FIXTURE1', 'B0COMPARE1'], fixtureKeys: ['capture_1', 'not-a-real-key'] });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.deepEqual(body.error.knownFixtureKeys.sort(), ['capture_1', 'capture_2', 'capture_3', 'competitor_mug', 'sparse']);
  });
});

test('no response body ever contains a real-looking token value', async () => {
  await withServer(async (base) => {
    const res = await post(base, { inputs: ['B0FIXTURE1', 'B0COMPARE1'], fixtureKeys: ['capture_1', 'capture_2'] });
    const text = await res.text();
    assert.doesNotMatch(text, /sk-[A-Za-z0-9]{10,}/);
  });
});
