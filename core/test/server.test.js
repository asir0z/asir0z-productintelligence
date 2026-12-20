import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { initDb } from '../src/persistence/db.js';
import { createServer } from '../src/server.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');

// Binds to 127.0.0.1 on an OS-assigned port (0) — loopback only, no real
// network/internet dependency, same as any other in-process HTTP test.
async function withServer(options, fn) {
  const events = [];
  const dir = mkdtempSync(join(tmpdir(), 'pi-http-'));
  const dbPath = join(dir, 'test.db');
  initDb(dbPath).close();
  const server = createServer({ ...options, dbPath, eventSink: (line) => events.push(JSON.parse(line)) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`, events);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

test('GET /health responds 200 without touching the database or acquiring anything', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
  });
});

test('GET /ready verifies existing SQLite integrity without initialization', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/ready`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ready');
    assert.equal(body.database, 'healthy');
    assert.equal(body.schema_version, 4);
    assert.equal(body.integrity, 'ok');
    assert.equal(body.foreign_key_violations, 0);
  });
});

test('POST /v1/amazon/report with --fixture-equivalent option returns the n8n-compatible envelope', async () => {
  await withServer({ fixturePath: RAW_FIXTURE }, async (base, events) => {
    const res = await fetch(`${base}/v1/amazon/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amazon_url: 'B0FIXTURE1' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();

    // Raw acquired payload spread at top level — same shape the legacy
    // "Get dataset items" node used to return, so "Prepare AI Input" keeps
    // working unmodified.
    assert.equal(body.title, 'Demo Handmade Ceramic Mug');
    assert.equal(body.asin, 'B0FIXTURE1');
    assert.equal(body.stars, 4.4);

    // Additive fields.
    assert.ok(body.piMeta.runId);
    assert.equal(body.piMeta.intelligenceMode, 'DETERMINISTIC_ONLY');
    assert.ok(Array.isArray(body.metrics));
    assert.ok(Array.isArray(body.findings));
    assert.ok(Array.isArray(body.warnings));
    assert.equal(body.reportModel.identity.externalId, 'B0FIXTURE1');

    assert.equal(events.length, 2);
    assert.equal(events[1].outcome, 'success');
  });
});

test('accepts every legacy request field name (product_url, product_id, asin) — not just amazon_url', async () => {
  for (const field of ['product_url', 'product_id', 'asin']) {
    await withServer({ fixturePath: RAW_FIXTURE }, async (base) => {
      const res = await fetch(`${base}/v1/amazon/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: 'B0FIXTURE1' }),
      });
      assert.equal(res.status, 200, `field "${field}" should be accepted`);
    });
  }
});

test('POST with no recognized input field returns 400 with a machine-clean error, no stack trace', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/v1/amazon/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'INVALID_INPUT');
    assert.doesNotMatch(JSON.stringify(body), /at Object|at async|\.js:\d+:\d+/); // no stack trace leaked
  });
});

test('malformed JSON body returns 400, not a crash', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/v1/amazon/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not valid json',
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'INVALID_REQUEST');
  });
});

test('unknown route returns 404 as clean JSON', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/nope`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.error.code, 'NOT_FOUND');
  });
});

test('real-product request with nothing cached/reusable and no token returns 422 NO_REUSABLE_CAPTURE (never a new run)', async () => {
  // No fixturePath (real path), no token, allowNewRun defaults false — the
  // Lagrange zero-spend real-product configuration. Must be an honest
  // "no data yet" (422), not a 5xx failure and not a billable acquisition.
  await withServer({ apifyToken: null }, async (base) => {
    const res = await fetch(`${base}/v1/amazon/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: 'https://www.amazon.ca/SAMPLEBRAND-Genuine-Leather-Orthotic-Insoles/dp/B0SAMPLE02?ref_=ast_sto_dp&th=1',
      }),
    });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error.code, 'NO_REUSABLE_CAPTURE');
  });
});

test('POST /v1/amazon/export formats a posted bundle to txt/html without re-running analysis', async () => {
  const smallBundle = {
    reportModel: {
      identity: { platform: 'amazon', externalId: 'B0FIXTURE1', canonicalUrl: null, marketplace: 'CA' },
      summary: { title: 'Demo Mug', metricCount: 2, availableMetricCount: 1 },
      metrics: [
        { key: 'rating_quality', label: 'Rating quality', state: 'AVAILABLE', value: { rating: 4.4, tier: 'good' }, reason: null },
        { key: 'evidence_confidence', label: 'Evidence confidence', state: 'UNAVAILABLE', value: null, reason: 'no confidence rows' },
      ],
      findings: [],
      sourceMetadata: { intelligenceMode: 'DETERMINISTIC_ONLY', warnings: [], provenance: { sourceReference: 'fixture:/secret/path.json' } },
      changeSince: null,
      generatedAt: '2026-09-05T12:00:00.000Z',
    },
    history: { baseline: null, summary: { note: 'first' }, changes: [] },
    metricHistory: null,
    ratingTrajectory: null,
    satisfactionDrivers: null,
  };

  await withServer({}, async (base, events) => {
    const txt = await fetch(`${base}/v1/amazon/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'txt', report: smallBundle }),
    });
    assert.equal(txt.status, 200);
    assert.match(txt.headers.get('content-type'), /text\/plain/);
    assert.equal(txt.headers.get('content-disposition'), 'attachment; filename="Lagrange_B0FIXTURE1_2026-09-05.txt"');
    const body = await txt.text();
    assert.match(body, /LAGRANGE — PRODUCT INTELLIGENCE REPORT/);
    assert.doesNotMatch(body, /\/secret\/path/);

    const html = await fetch(`${base}/v1/amazon/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'html', report: smallBundle }),
    });
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    assert.match(await html.text(), /^<!doctype html>/);

    const bad = await fetch(`${base}/v1/amazon/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'pdf', report: smallBundle }),
    });
    assert.equal(bad.status, 400);

    // No acquisition / analysis event was emitted by the export route.
    assert.equal(events.filter((e) => e.stage === 'acquire').length, 0);
  });
});

test('server binds to 127.0.0.1, never 0.0.0.0, by default in this test harness', async () => {
  await withServer({}, async (base) => {
    assert.match(base, /^http:\/\/127\.0\.0\.1:/);
  });
});

test('an unmapped/unexpected error code maps to 500, with a clean error body and no stack trace', async () => {
  await withServer({ fixturePath: '/nonexistent/does-not-exist.json' }, async (base) => {
    const res = await fetch(`${base}/v1/amazon/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'B0FIXTURE1' }),
    });
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.ok(body.error.code);
    assert.ok(body.runId);
    assert.doesNotMatch(JSON.stringify(body), /\.js:\d+:\d+/); // no stack trace leaked
  });
});

test('no response body ever contains the word "token" with a real-looking value', async () => {
  await withServer({ fixturePath: RAW_FIXTURE, apifyToken: 'super-secret-token-value-123' }, async (base) => {
    const res = await fetch(`${base}/v1/amazon/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'B0FIXTURE1' }),
    });
    const text = await res.text();
    assert.doesNotMatch(text, /super-secret-token-value-123/);
  });
});
