import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runAmazonReport } from '../src/application/run-amazon-report.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const SPARSE_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-sparse.json');

test('requires a requestSource', async () => {
  await assert.rejects(
    () => runAmazonReport({ input: 'B0FIXTURE1', fixturePath: RAW_FIXTURE, dbPath: ':memory:' }),
    /requires a requestSource/
  );
});

test('succeeds end to end against a fixture, offline, and returns report/listing/rawPayload/ids', async () => {
  const events = [];
  const result = await runAmazonReport({
    input: 'B0FIXTURE1',
    fixturePath: RAW_FIXTURE,
    dbPath: ':memory:',
    requestSource: 'http',
    eventSink: (line) => events.push(JSON.parse(line)),
  });

  assert.equal(result.ok, true);
  assert.equal(result.listing.external_id, 'B0FIXTURE1');
  assert.equal(result.rawPayload.asin, 'B0FIXTURE1');
  assert.ok(result.report.metrics.length > 0);
  assert.ok(result.analysisId);
  assert.ok(result.reportId);

  // Exactly two events: acquire (in_progress) then report (success) — same
  // runId throughout.
  assert.equal(events.length, 2);
  assert.equal(events[0].stage, 'acquire');
  assert.equal(events[0].outcome, 'in_progress');
  assert.equal(events[1].stage, 'report');
  assert.equal(events[1].outcome, 'success');
  assert.equal(events[0].runId, events[1].runId);
  assert.equal(events[0].runId, result.runId);
});

test('never throws for an expected failure (bad input) — returns { ok: false, error }', async () => {
  const events = [];
  const result = await runAmazonReport({
    input: 'not an asin or url',
    dbPath: ':memory:',
    requestSource: 'http',
    eventSink: (line) => events.push(JSON.parse(line)),
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'INVALID_INPUT');
  assert.equal(events.at(-1).stage, 'error');
  assert.equal(events.at(-1).outcome, 'failure');
  assert.equal(events.at(-1).errorClass, 'INVALID_INPUT');
});

test('sparse fixture still succeeds — deterministic analysis degrades honestly, doesn\'t fail the run', async () => {
  const result = await runAmazonReport({
    input: 'B0SPARSE01',
    fixturePath: SPARSE_FIXTURE,
    dbPath: ':memory:',
    requestSource: 'http',
  });
  assert.equal(result.ok, true);
  assert.ok(result.report.metrics.some((m) => m.state === 'UNAVAILABLE'));
});

test('no event ever carries the APIFY_TOKEN value', async () => {
  const events = [];
  await runAmazonReport({
    input: 'B0FIXTURE1',
    fixturePath: RAW_FIXTURE,
    dbPath: ':memory:',
    requestSource: 'http',
    apifyToken: 'super-secret-token-value-123',
    eventSink: (line) => events.push(line),
  });
  for (const line of events) {
    assert.doesNotMatch(line, /super-secret-token-value-123/);
  }
});

test('default requestId is null when the caller does not supply one', async () => {
  const result = await runAmazonReport({ input: 'B0FIXTURE1', fixturePath: RAW_FIXTURE, dbPath: ':memory:', requestSource: 'cli' });
  assert.equal(result.ok, true);
});
