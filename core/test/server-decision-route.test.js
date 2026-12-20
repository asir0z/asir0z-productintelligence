import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createServer } from '../src/server.js';

async function withServer(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-decide-srv-'));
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
  return fetch(`${base}/v1/amazon/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('POST /v1/amazon/decision, subject only, over real HTTP', async () => {
  await withServer(async (base) => {
    const res = await post(base, { asin: 'B0FIXTURE1', fixtureKey: 'capture_1' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.comparison, null);
    assert.ok(Array.isArray(body.decision.items));
    assert.ok(Array.isArray(body.decision.missingEvidence));
  });
});

test('POST /v1/amazon/decision with a competitor converges Product+VoC+Competitor', async () => {
  await withServer(async (base) => {
    const res = await post(base, {
      asin: 'B0FIXTURE1',
      fixtureKey: 'capture_1',
      competitorInputs: ['B0COMPARE1'],
      competitorFixtureKeys: ['capture_2'],
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.comparison);
    assert.equal(body.decision.inputsUsed.competitor, true);
  });
});

test('missing input => 400', async () => {
  await withServer(async (base) => {
    const res = await post(base, {});
    assert.equal(res.status, 400);
  });
});
