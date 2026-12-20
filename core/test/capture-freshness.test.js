import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  assessCaptureFreshness,
  resolveCaptureTtlHours,
  DEFAULT_CAPTURE_TTL_HOURS,
  CAPTURE_TTL_ENV,
} from '../src/connectors/amazon/capture-freshness.js';
import { createApifyAmazonSource } from '../src/connectors/amazon/apify-source.js';
import { ConnectorError } from '../src/connectors/errors.js';
import { runAmazonReport } from '../src/application/run-amazon-report.js';
import { createServer } from '../src/server.js';

const NOW = new Date('2026-10-03T12:00:00.000Z');
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const IDENTITY = { platform: 'amazon', asin: 'B0FIXTURE1', canonicalUrl: 'https://amazon.com/dp/B0FIXTURE1' };
const ITEM = { asin: 'B0FIXTURE1', title: 'Stored capture', url: 'https://www.amazon.com/dp/B0FIXTURE1' };

test('TTL: unset or blank uses the 24h default; positive numbers are honoured', () => {
  assert.equal(DEFAULT_CAPTURE_TTL_HOURS, 24);
  for (const raw of [undefined, null, '', '   ']) assert.equal(resolveCaptureTtlHours(raw), 24);
  assert.equal(resolveCaptureTtlHours('48'), 48);
  assert.equal(resolveCaptureTtlHours(' 0.5 '), 0.5);
});

test('TTL: anything that is not a positive number of hours throws instead of falling back', () => {
  for (const raw of ['0', '-1', 'abc', '24h', 'Infinity', '1e3', 'NaN']) {
    assert.throws(() => resolveCaptureTtlHours(raw), new RegExp(CAPTURE_TTL_ENV), raw);
  }
});

test('freshness: decided from the run start time against the TTL, boundary inclusive', () => {
  const at = (startedAt, finishedAt = null) => assessCaptureFreshness({ startedAt, finishedAt }, { ttlHours: 24, now: NOW });
  assert.equal(at(hoursAgo(1)).state, 'fresh');
  assert.equal(at(hoursAgo(1)).ageHours, 1);
  assert.equal(at(hoursAgo(24)).state, 'fresh');
  assert.equal(at(hoursAgo(24.01)).state, 'stale');
  // Started 30h ago but finished 1h ago: the product may have been observed
  // 30h ago, so the run is not fresh.
  const longRun = at(hoursAgo(30), hoursAgo(1));
  assert.equal(longRun.state, 'stale');
  assert.equal(longRun.ageHours, 30);
  assert.equal(longRun.runFinishedAt, hoursAgo(1));
});

test('freshness: missing, malformed or future run start time is unknown, never fresh', () => {
  for (const run of [{}, { startedAt: 'yesterday' }, { startedAt: 12345 }, null, { startedAt: '2026-10-04T00:00:00.000Z' }]) {
    const result = assessCaptureFreshness(run, { ttlHours: 24, now: NOW });
    assert.equal(result.state, 'unknown', JSON.stringify(run));
    assert.equal(result.ageHours, null);
  }
});

// Offline Apify API: one SUCCEEDED run with the given timestamps holding
// `items`; run-sync (the billable new-run path) returns `newRunItems`.
function apifyStub({ run = {}, items = [ITEM], newRunItems = [{ ...ITEM, title: 'New run capture' }] } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const json = url.includes('/runs?')
      ? { data: { total: 1, count: 1, offset: 0, limit: 5, desc: true, items: [{ id: 'run-old', status: 'SUCCEEDED', defaultDatasetId: 'ds-old', ...run }] } }
      : url.includes('/datasets/ds-old/items')
        ? items
        : url.includes('run-sync-get-dataset-items')
          ? newRunItems
          : null;
    if (json === null) throw new Error(`unexpected url ${url}`);
    return { status: 200, ok: true, json: async () => json };
  };
  fetchImpl.calls = calls;
  fetchImpl.newRuns = () => calls.filter((u) => u.includes('run-sync-get-dataset-items')).length;
  return fetchImpl;
}

const sourceWith = (fetchImpl, extra = {}) =>
  createApifyAmazonSource({ token: 'secret-token-xyz', fetchImpl, now: () => NOW, captureTtlHours: 24, ...extra });

test('a fresh reusable run is reused and its freshness is recorded in provenance', async () => {
  const fetchImpl = apifyStub({ run: { startedAt: hoursAgo(2), finishedAt: hoursAgo(1.9) } });
  const { rawPayload, provenance } = await sourceWith(fetchImpl).fetch(IDENTITY);
  assert.equal(rawPayload.title, 'Stored capture');
  assert.equal(provenance.reused, true);
  assert.equal(provenance.captureFreshness.state, 'fresh');
  assert.equal(provenance.captureFreshness.ageHours, 2);
  assert.equal(provenance.captureFreshness.ttlHours, 24);
  assert.equal(fetchImpl.newRuns(), 0);
});

test('a stale reusable run with new runs disallowed is a structured STALE_CAPTURE, with no new run', async () => {
  const fetchImpl = apifyStub({ run: { startedAt: hoursAgo(72), finishedAt: hoursAgo(71.9) } });
  await assert.rejects(() => sourceWith(fetchImpl).fetch(IDENTITY), (err) => {
    assert.ok(err instanceof ConnectorError);
    assert.equal(err.code, 'STALE_CAPTURE');
    assert.deepEqual(err.details, {
      actorId: 'BG3WDrGdteHgZgbPK',
      asin: 'B0FIXTURE1',
      runId: 'run-old',
      freshnessState: 'stale',
      runStartedAt: hoursAgo(72),
      ageHours: 72,
      ttlHours: 24,
    });
    assert.doesNotMatch(err.message + JSON.stringify(err.details), /secret-token-xyz/);
    return true;
  });
  assert.equal(fetchImpl.newRuns(), 0);
});

test('an unknown-age reusable run is treated like a stale one', async () => {
  const fetchImpl = apifyStub({ run: {} });
  await assert.rejects(() => sourceWith(fetchImpl).fetch(IDENTITY, { allowNewRun: false }), (err) => {
    assert.equal(err.code, 'STALE_CAPTURE');
    assert.equal(err.details.freshnessState, 'unknown');
    assert.equal(err.details.ageHours, null);
    return true;
  });
  assert.equal(fetchImpl.newRuns(), 0);
});

test('a stale reusable run with new runs allowed is replaced by exactly one controlled new run', async () => {
  const fetchImpl = apifyStub({ run: { startedAt: hoursAgo(72) } });
  const { rawPayload, provenance } = await sourceWith(fetchImpl).fetch(IDENTITY, { allowNewRun: true });
  assert.equal(rawPayload.title, 'New run capture');
  assert.equal(provenance.reused, false);
  assert.equal(provenance.replacedStaleRunId, 'run-old');
  assert.equal(fetchImpl.newRuns(), 1);
});

test('a stale run that does not hold this product is still NO_REUSABLE_CAPTURE, not STALE_CAPTURE', async () => {
  const fetchImpl = apifyStub({ run: { startedAt: hoursAgo(72) }, items: [{ asin: 'B0OTHER0001' }] });
  await assert.rejects(() => sourceWith(fetchImpl).fetch(IDENTITY), (err) => err.code === 'NO_REUSABLE_CAPTURE');
  assert.equal(fetchImpl.newRuns(), 0);
});

test('the TTL is configurable: explicitly, and through PI_CORE_CAPTURE_TTL_HOURS', async () => {
  const run = { startedAt: hoursAgo(30) };
  const explicit = await sourceWith(apifyStub({ run }), { captureTtlHours: 48 }).fetch(IDENTITY);
  assert.equal(explicit.provenance.captureFreshness.state, 'fresh');

  const previous = process.env[CAPTURE_TTL_ENV];
  try {
    process.env[CAPTURE_TTL_ENV] = '48';
    const fromEnv = createApifyAmazonSource({ token: 't', fetchImpl: apifyStub({ run }), now: () => NOW });
    assert.equal((await fromEnv.fetch(IDENTITY)).provenance.captureFreshness.ttlHours, 48);

    delete process.env[CAPTURE_TTL_ENV];
    const byDefault = createApifyAmazonSource({ token: 't', fetchImpl: apifyStub({ run }), now: () => NOW });
    await assert.rejects(() => byDefault.fetch(IDENTITY), (err) => err.code === 'STALE_CAPTURE' && err.details.ttlHours === 24);

    process.env[CAPTURE_TTL_ENV] = 'one day';
    assert.throws(() => createApifyAmazonSource({ token: 't' }), /PI_CORE_CAPTURE_TTL_HOURS/);
  } finally {
    if (previous === undefined) delete process.env[CAPTURE_TTL_ENV];
    else process.env[CAPTURE_TTL_ENV] = previous;
  }
});

// Pipeline/HTTP: runAmazonReport builds its own Apify source on the global
// fetch, so the Apify API is stubbed there; every other URL (the in-process
// test server) passes through. The stale run is years old, so the real clock
// and the default 24h TTL apply.
async function withStubbedApify(stub, fn) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => (String(url).startsWith('https://api.apify.com/') ? stub(String(url), options) : realFetch(url, options));
  try {
    return await fn();
  } finally {
    globalThis.fetch = realFetch;
  }
}

const STALE_RUN = { startedAt: '2020-01-01T00:00:00.000Z', finishedAt: '2020-01-01T00:05:00.000Z' };

test('pipeline: a stale capture produces a structured failure and persists nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-freshness-'));
  const dbPath = join(dir, 'test.db');
  const stub = apifyStub({ run: STALE_RUN });
  try {
    const result = await withStubbedApify(stub, () =>
      runAmazonReport({ input: 'B0FIXTURE1', dbPath, requestSource: 'cli', apifyToken: 'test-token', eventSink: () => {} })
    );
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'STALE_CAPTURE');
    assert.equal(result.error.details.runId, 'run-old');
    assert.equal(result.error.details.freshnessState, 'stale');
    assert.equal(result.error.details.ttlHours, 24);
    assert.equal(stub.newRuns(), 0);

    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      for (const table of ['snapshots', 'evidence', 'analyses', 'reports']) {
        assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, table);
      }
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP: POST /v1/amazon/report on a stale capture answers 422 STALE_CAPTURE with its freshness details', async () => {
  const stub = apifyStub({ run: STALE_RUN });
  await withStubbedApify(stub, async () => {
    const server = createServer({ dbPath: ':memory:', apifyToken: 'test-token', eventSink: () => {} });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/amazon/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amazon_url: 'B0FIXTURE1' }),
      });
      assert.equal(res.status, 422);
      const body = await res.json();
      assert.equal(body.error.code, 'STALE_CAPTURE');
      assert.equal(body.error.details.runStartedAt, STALE_RUN.startedAt);
      assert.doesNotMatch(JSON.stringify(body), /test-token/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
  assert.equal(stub.newRuns(), 0);
});
