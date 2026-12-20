import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { initDb } from '../../src/persistence/db.js';
import { createServer } from '../../src/server.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, '..', 'fixtures', 'amazon', 'raw-product.json');
const COMP_FIXTURE = join(HERE, '..', 'fixtures', 'amazon', 'raw-product-competitor.json');

async function withServer(options, fn) {
  const events = [];
  const dir = mkdtempSync(join(tmpdir(), 'pi-http-adapter-'));
  const dbPath = join(dir, 'test.db');
  initDb(dbPath).close();
  const server = createServer({ ...options, dbPath, eventSink: (line) => events.push(JSON.parse(line)) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`, events, dbPath);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

test('A. Health Check (already covered by server.test.js but testing presence)', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
  });
});

test('B. Narrow success: POST /v1/product-intelligence with just input', async () => {
  await withServer({ fixturePath: RAW_FIXTURE }, async (base) => {
    const res = await fetch(`${base}/v1/product-intelligence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'B0FIXTURE1' })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.schemaVersion, '1.0');
    assert.equal(body.subject.externalId, 'B0FIXTURE1');
    assert.ok(body.analytics);
    assert.equal(body.analytics.executionStatus, 'COMPLETE');
  });
});

test('C. Full fixture success: POST /v1/product-intelligence with competitors and capabilities', async () => {
  await withServer({ fixturePath: RAW_FIXTURE }, async (base) => {
    const res = await fetch(`${base}/v1/product-intelligence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'B0FIXTURE1',
        competitorInputs: ['B0COMPET11'],
        capabilities: ['COMPETITIVE_INTELLIGENCE'],
        fixtureKey: 'capture_1',
        competitorFixtureKeys: ['competitor_mug']
      })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.schemaVersion, '1.0');
    assert.equal(body.subject.externalId, 'B0FIXTURE1');
  });
});

test('D. Invalid capability returns 400', async () => {
  await withServer({ fixturePath: RAW_FIXTURE }, async (base) => {
    const res = await fetch(`${base}/v1/product-intelligence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'B0FIXTURE1', capabilities: ['MAGIC_MIND_READING'] })
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'UNSUPPORTED_CAPABILITY');
  });
});

test('E. Missing competitor returns 422 NEEDS_CLARIFICATION', async () => {
  await withServer({ fixturePath: RAW_FIXTURE }, async (base) => {
    const res = await fetch(`${base}/v1/product-intelligence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'B0FIXTURE1', capabilities: ['COMPETITIVE_INTELLIGENCE'] })
    });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'NEEDS_CLARIFICATION');
  });
});

test('F. Malformed JSON returns 400', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/v1/product-intelligence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"input": "B0FIXTURE1"'
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'INVALID_REQUEST');
  });
});

test('G. Plan mode does not execute side effects', async () => {
  await withServer({ fixturePath: RAW_FIXTURE }, async (base, events, dbPath) => {
    const res = await fetch(`${base}/v1/product-intelligence/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'B0FIXTURE1' })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.acquisitionPlan);
    assert.ok(body.analyticalPlan);
    assert.equal(body.deliveryContract.schemaVersion, '1.0');
    assert.equal(body.deliveryContract.analytics.executionStatus, 'BLOCKED');

    // Verify db has no listings
    const db = initDb(dbPath);
    const count = db.prepare('SELECT COUNT(*) as c FROM listings').get().c;
    db.close();
    assert.equal(count, 0);
  });
});

test('I. Secret redaction', async () => {
  await withServer({ fixturePath: RAW_FIXTURE, apifyToken: 'SUPER_SECRET_TOKEN_123' }, async (base) => {
    const res = await fetch(`${base}/v1/product-intelligence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'B0FIXTURE1' })
    });
    const text = await res.text();
    assert.doesNotMatch(text, /SUPER_SECRET_TOKEN_123/);
  });
});
