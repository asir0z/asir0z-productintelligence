// O1 acquisition guardrails, offline:
//   G1 only POST /v1/amazon/report may start a new run (history/compare/decision reuse only)
//   G2 maxReviews is an integer 1..20 (absent -> 5), rejected with 400 before acquisition
//   G3 concurrent acquisitions of one marketplace:ASIN share a single in-flight acquisition
//   G4 a rolling 24h new-run budget (default 5), failing closed on an unreadable run list
// Apify is always a stub (no token, no network); databases are temporary files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createApifyAmazonSource, inFlightAcquisitionCount } from '../src/connectors/amazon/apify-source.js';
import {
  resolveNewRunBudget,
  countRunsInWindow,
  DEFAULT_NEW_RUN_BUDGET,
  NEW_RUN_BUDGET_ENV,
} from '../src/connectors/amazon/new-run-budget.js';
import { normalizeAmazonReportRequest, normalizeAmazonCompareRequest } from '../src/application/request-normalizer.js';
import { runAmazonReport } from '../src/application/run-amazon-report.js';
import { createServer } from '../src/server.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, '..', 'src', 'server.js');
const RAW = JSON.parse(readFileSync(join(HERE, 'fixtures', 'amazon', 'raw-product.json'), 'utf8')); // asin B0FIXTURE1
const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-10-03T12:00:00.000Z');
const ago = (ms, now = NOW) => new Date(now.getTime() - ms).toISOString();
const identity = (asin, marketplace = 'US') => ({
  platform: 'amazon',
  asin,
  marketplace,
  canonicalUrl: `https://www.amazon.com/dp/${asin}`,
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

async function until(condition) {
  for (let i = 0; i < 1000 && !condition(); i += 1) await new Promise((r) => setImmediate(r));
  assert.ok(condition(), 'condition not reached');
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

// A stub of the three Apify endpoints the source uses. Records every call;
// `runSync` may return a promise to hold a new run in flight.
function apifyStub({ runs = [], runList, datasets = {}, runSync = () => [RAW], listStatus = 200 } = {}) {
  const calls = { lists: [], datasets: 0, runSyncs: [] };
  const stub = async (url, options = {}) => {
    url = String(url);
    if (url.includes('/runs?')) {
      calls.lists.push(url);
      return listStatus === 200 ? json(runList ?? { data: { items: runs, total: runs.length, count: runs.length, offset: 0, desc: true, limit: Math.max(runs.length, Number(new URL(url).searchParams.get('limit'))) } }) : json({}, listStatus);
    }
    const ds = url.match(/\/datasets\/([^/]+)\/items/);
    if (ds) {
      calls.datasets += 1;
      return json(datasets[ds[1]] ?? []);
    }
    if (url.includes('/run-sync-get-dataset-items')) {
      const body = JSON.parse(options.body);
      calls.runSyncs.push(body);
      const out = await runSync(body);
      return out instanceof Response ? out : json(out);
    }
    throw new Error(`unexpected url ${url}`);
  };
  stub.calls = calls;
  return stub;
}

const source = (stub, extra = {}) => createApifyAmazonSource({ token: 'test-token', fetchImpl: stub, now: () => NOW, ...extra });

async function withStubbedApify(stub, fn) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, options) =>
    String(url).startsWith('https://api.apify.com/') ? stub(url, options) : realFetch(url, options);
  try {
    return await fn();
  } finally {
    globalThis.fetch = realFetch;
  }
}

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'pi-o1-'));
  return { dir, dbPath: join(dir, 'pi.db'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

async function withServer(options, fn) {
  const db = tempDb();
  const server = createServer({ dbPath: db.dbPath, apifyToken: 'test-token', eventSink: () => {}, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    return await fn(post);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.cleanup();
  }
}

// ---------------------------------------------------------------- G1 ----

test('G1: with new runs enabled, only /v1/amazon/report starts one; history/compare/decision never do', async () => {
  const stub = apifyStub(); // nothing reusable, budget untouched
  await withStubbedApify(stub, () =>
    withServer({ allowNewRun: true }, async (post) => {
      const history = await post('/v1/amazon/history', { asin: 'B0FIXTURE1' });
      assert.equal(history.status, 422);
      assert.equal(history.body.error.code, 'NO_REUSABLE_CAPTURE');

      const compare = await post('/v1/amazon/compare', { inputs: ['B0FIXTURE1', 'B0FIXTURE2'] });
      assert.equal(compare.status, 422);
      assert.deepEqual(compare.body.subjectErrors.map((e) => e.code ?? e.error?.code), ['NO_REUSABLE_CAPTURE', 'NO_REUSABLE_CAPTURE']);

      const decision = await post('/v1/amazon/decision', { input: 'B0FIXTURE1', competitorInputs: ['B0FIXTURE2'] });
      assert.equal(decision.status, 422);
      assert.equal(decision.body.error.code, 'NO_REUSABLE_CAPTURE');
      assert.equal(stub.calls.runSyncs.length, 0, 'a reuse-only route started a new run');

      const report = await post('/v1/amazon/report', { asin: 'B0FIXTURE1' });
      assert.equal(report.status, 200);
      assert.equal(report.body.asin, 'B0FIXTURE1');
      assert.equal(stub.calls.runSyncs.length, 1);
    })
  );
});

test('G1: reuse-only routes still consume a fresh reusable capture', async () => {
  const run = { id: 'run-fresh', status: 'SUCCEEDED', defaultDatasetId: 'ds-fresh', startedAt: ago(HOUR, new Date()) };
  const stub = apifyStub({ runs: [run], datasets: { 'ds-fresh': [RAW] } });
  await withStubbedApify(stub, () =>
    withServer({ allowNewRun: true }, async (post) => {
      const history = await post('/v1/amazon/history', { asin: 'B0FIXTURE1' });
      assert.equal(history.status, 200);
      assert.equal(history.body.reportModel.identity.externalId, 'B0FIXTURE1');
      const decision = await post('/v1/amazon/decision', { input: 'B0FIXTURE1' });
      assert.equal(decision.status, 200);
    })
  );
  assert.equal(stub.calls.runSyncs.length, 0);
});

// ---------------------------------------------------------------- G2 ----

const INVALID_MAX_REVIEWS = {
  zero: 0,
  'above range (21)': 21,
  negative: -3,
  fractional: 5.5,
  'numeric string': '5',
  null: null,
  boolean: true,
  'malformed string': 'five',
  array: [5],
  object: { value: 5 },
};

test('G2: maxReviews absent -> 5; integers 1..20 accepted as-is under either field name', () => {
  assert.equal(normalizeAmazonReportRequest({ input: 'B0FIXTURE1' }).maxReviews, 5);
  assert.equal(normalizeAmazonCompareRequest({ inputs: ['a', 'b'] }).maxReviews, 5);
  for (const n of [1, 5, 20]) {
    assert.equal(normalizeAmazonReportRequest({ input: 'B0FIXTURE1', maxReviews: n }).maxReviews, n);
    assert.equal(normalizeAmazonReportRequest({ input: 'B0FIXTURE1', max_reviews: n }).maxReviews, n);
  }
});

test('G2: every invalid maxReviews is INVALID_INPUT, never clamped or coerced', () => {
  for (const [label, value] of Object.entries(INVALID_MAX_REVIEWS)) {
    for (const field of ['maxReviews', 'max_reviews']) {
      assert.throws(
        () => normalizeAmazonReportRequest({ input: 'B0FIXTURE1', [field]: value }),
        (err) => err.code === 'INVALID_INPUT' && err.details.field === field,
        `${label} via ${field}`
      );
    }
    assert.throws(() => normalizeAmazonCompareRequest({ inputs: ['a', 'b'], maxReviews: value }), (err) => err.code === 'INVALID_INPUT', label);
  }
});

test('G2: HTTP answers 400 INVALID_INPUT before any Apify call, on every acquisition route', async () => {
  const stub = apifyStub();
  await withStubbedApify(stub, () =>
    withServer({ allowNewRun: true }, async (post) => {
      for (const [label, value] of Object.entries(INVALID_MAX_REVIEWS)) {
        for (const [path, body] of [
          ['/v1/amazon/report', { asin: 'B0FIXTURE1' }],
          ['/v1/amazon/history', { asin: 'B0FIXTURE1' }],
          ['/v1/amazon/compare', { inputs: ['B0FIXTURE1', 'B0FIXTURE2'] }],
          ['/v1/amazon/decision', { input: 'B0FIXTURE1' }],
        ]) {
          const res = await post(path, { ...body, maxReviews: value });
          assert.equal(res.status, 400, `${path} ${label}`);
          assert.equal(res.body.error.code, 'INVALID_INPUT', `${path} ${label}`);
        }
      }
    })
  );
  assert.equal(stub.calls.lists.length + stub.calls.datasets + stub.calls.runSyncs.length, 0);
});

test('G2: the validated value reaches the actor input; absent sends 5', async () => {
  const stub = apifyStub();
  await withStubbedApify(stub, () =>
    withServer({ allowNewRun: true }, async (post) => {
      assert.equal((await post('/v1/amazon/report', { asin: 'B0FIXTURE1' })).status, 200);
      assert.equal((await post('/v1/amazon/report', { asin: 'B0FIXTURE1', maxReviews: 20 })).status, 200);
    })
  );
  assert.deepEqual(stub.calls.runSyncs.map((b) => b.maxReviews), [5, 20]);
});

// ---------------------------------------------------------------- G3 ----

test('G3: concurrent new-run acquisitions of one product share one run and one result', async () => {
  const gate = deferred();
  const stub = apifyStub({ runSync: () => gate.promise });
  const a = source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  const b = source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  const c = source(stub).fetch(identity('b0fixture1'), { allowNewRun: true }); // ASIN case-insensitive
  await until(() => stub.calls.runSyncs.length === 1);
  assert.equal(inFlightAcquisitionCount(), 1);
  gate.resolve([RAW]);
  const results = await Promise.all([a, b, c]);
  assert.equal(stub.calls.runSyncs.length, 1);
  assert.equal(stub.calls.lists.length, 1);
  for (const r of results) assert.deepEqual(r, results[0]);
  assert.notEqual(results[0].rawPayload, results[1].rawPayload, 'joiners get their own copy');
  assert.equal(inFlightAcquisitionCount(), 0);
});

test('G3: a failed acquisition is shared as the same error and then cleared', async () => {
  const gate = deferred();
  const stub = apifyStub({ runSync: () => gate.promise });
  const a = source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  const b = source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  await until(() => stub.calls.runSyncs.length === 1);
  gate.resolve(json({}, 500));
  const settled = await Promise.allSettled([a, b]);
  assert.deepEqual(settled.map((s) => s.status), ['rejected', 'rejected']);
  assert.equal(settled[0].reason, settled[1].reason);
  assert.equal(settled[0].reason.code, 'ACQUISITION_FAILED');
  assert.equal(stub.calls.runSyncs.length, 1);
  assert.equal(inFlightAcquisitionCount(), 0);

  // Nothing is cached after settling: the next request acquires afresh.
  await source(apifyStub()).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  assert.equal(inFlightAcquisitionCount(), 0);
});

test('G3: different ASINs and different marketplaces stay independent', async () => {
  const gate = deferred();
  const stub = apifyStub({ runSync: () => gate.promise });
  const fetches = [
    source(stub).fetch(identity('B0FIXTURE1', 'US'), { allowNewRun: true }),
    source(stub).fetch(identity('B0FIXTURE2', 'US'), { allowNewRun: true }),
    source(stub).fetch(identity('B0FIXTURE1', 'CA'), { allowNewRun: true }),
  ];
  await until(() => stub.calls.runSyncs.length === 3);
  assert.equal(inFlightAcquisitionCount(), 3);
  gate.resolve([RAW]);
  await Promise.all(fetches);
  assert.equal(inFlightAcquisitionCount(), 0);
});

test('G3: a reuse-only request joins an in-flight new-run acquisition instead of failing alone', async () => {
  const gate = deferred();
  const stub = apifyStub({ runSync: () => gate.promise });
  const leader = source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  await until(() => stub.calls.runSyncs.length === 1);
  const reuseOnly = source(stub).fetch(identity('B0FIXTURE1'));
  gate.resolve([RAW]);
  assert.deepEqual(await reuseOnly, await leader);
  assert.equal(stub.calls.runSyncs.length, 1);
});

test('G3: a new-run request never adopts an in-flight reuse-only "nothing reusable" answer', async () => {
  const listGate = deferred();
  const stub = apifyStub();
  const held = async (url, options) => {
    if (String(url).includes('/runs?') && stub.calls.lists.length === 0) await listGate.promise;
    return stub(url, options);
  };
  held.calls = stub.calls;
  const reuseOnly = source(held).fetch(identity('B0FIXTURE1'));
  const newRun = source(held).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  await until(() => inFlightAcquisitionCount() === 1);
  listGate.resolve();
  await assert.rejects(reuseOnly, (err) => err.code === 'NO_REUSABLE_CAPTURE');
  assert.equal((await newRun).provenance.reused, false);
  assert.equal(stub.calls.runSyncs.length, 1);
  assert.equal(inFlightAcquisitionCount(), 0);
});

test('G3 pipeline: concurrent reports share one run, and each persists its own analysis and report', async () => {
  const gate = deferred();
  const stub = apifyStub({ runSync: () => gate.promise });
  const db = tempDb();
  try {
    const results = await withStubbedApify(stub, async () => {
      const run = () =>
        runAmazonReport({
          input: 'B0FIXTURE1',
          allowNewRun: true,
          dbPath: db.dbPath,
          requestSource: 'http',
          apifyToken: 'test-token',
          eventSink: () => {},
        });
      const pending = [run(), run()];
      await until(() => stub.calls.runSyncs.length === 1);
      gate.resolve([RAW]);
      return Promise.all(pending);
    });
    assert.equal(stub.calls.runSyncs.length, 1);
    assert.deepEqual(results.map((r) => r.ok), [true, true]);
    assert.notEqual(results[0].reportId, results[1].reportId);
    assert.notEqual(results[0].analysisId, results[1].analysisId);
  } finally {
    db.cleanup();
  }
});

// ---------------------------------------------------------------- G4 ----

test('G4 config: default 5; a positive integer is required, invalid values throw (never coerced)', () => {
  assert.equal(DEFAULT_NEW_RUN_BUDGET, 5);
  assert.equal(resolveNewRunBudget(undefined), 5);
  assert.equal(resolveNewRunBudget(''), 5);
  assert.equal(resolveNewRunBudget('3'), 3);
  assert.equal(resolveNewRunBudget(' 12 '), 12);
  assert.equal(resolveNewRunBudget(7), 7);
  for (const bad of ['0', '-1', '1.5', '5x', 'five', '1e3', '0x10', 0, -2, 2.5, Number.NaN, Infinity]) {
    assert.throws(() => resolveNewRunBudget(bad), new RegExp(NEW_RUN_BUDGET_ENV), String(bad));
  }
  assert.throws(() => createApifyAmazonSource({ token: 't', newRunBudget: '0' }), new RegExp(NEW_RUN_BUDGET_ENV));
  const previous = process.env[NEW_RUN_BUDGET_ENV];
  try {
    process.env[NEW_RUN_BUDGET_ENV] = 'lots';
    assert.throws(() => createApifyAmazonSource({ token: 't' }), new RegExp(NEW_RUN_BUDGET_ENV));
  } finally {
    if (previous === undefined) delete process.env[NEW_RUN_BUDGET_ENV];
    else process.env[NEW_RUN_BUDGET_ENV] = previous;
  }
});

test('G4 config: an invalid budget makes server startup fail before it listens', () => {
  const db = tempDb();
  try {
    const safeEnv = Object.fromEntries(['PATH', 'TMPDIR', 'TMP', 'TEMP', 'SystemRoot', 'NODE_OPTIONS'].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
    const env = { ...safeEnv, PI_CORE_DB_PATH: db.dbPath, PI_CORE_PORT: '0', [NEW_RUN_BUDGET_ENV]: '0' };
    // Match the existing entrypoint comparison on Windows as well as POSIX.
    const serverUrl = pathToFileURL(SERVER).href;
    const serverPath = fileURLToPath(serverUrl);
    const entry = `process.argv[1] = ${JSON.stringify(serverPath)}; await import(${JSON.stringify(serverUrl)});`;
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', entry], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(out.status, 1);
    assert.match(out.stderr, /pi-core\.server\.invalid_config/);
    assert.match(out.stderr, new RegExp(NEW_RUN_BUDGET_ENV));
    assert.doesNotMatch(out.stderr, /pi-core\.server\.listening/);
  } finally {
    db.cleanup();
  }
});

test('G4 window: counts every status and origin started within the previous 24h only', () => {
  const runs = [
    { status: 'SUCCEEDED', startedAt: ago(HOUR) },
    { status: 'FAILED', startedAt: ago(2 * HOUR) },
    { status: 'TIMED-OUT', startedAt: ago(3 * HOUR) },
    { status: 'ABORTED', startedAt: ago(4 * HOUR), meta: { origin: 'WEB' } }, // manual console run
    { status: 'RUNNING', startedAt: ago(24 * HOUR - 1000) },
    { status: 'SUCCEEDED', startedAt: ago(24 * HOUR) }, // exactly 24h ago: outside
    { status: 'SUCCEEDED', startedAt: ago(30 * HOUR) },
  ];
  assert.deepEqual(countRunsInWindow(runs, NOW), { reliable: true, count: 5 });
  assert.equal(countRunsInWindow([], NOW).count, 0);
  assert.equal(countRunsInWindow([{ startedAt: 'yesterday' }], NOW).reliable, false);
  assert.equal(countRunsInWindow([{ status: 'READY' }], NOW).reliable, false);
  assert.equal(countRunsInWindow(undefined, NOW).reliable, false);
});

const otherProductRun = (id, startedAt, status = 'SUCCEEDED') => ({ id, status, startedAt, defaultDatasetId: `ds-${id}` });

test('G4: with the budget spent, no run starts -> NO_REUSABLE_CAPTURE reason new_run_budget_exhausted', async () => {
  const runs = [
    otherProductRun('r1', ago(HOUR), 'FAILED'),
    otherProductRun('r2', ago(2 * HOUR), 'TIMED-OUT'),
    otherProductRun('r3', ago(3 * HOUR), 'ABORTED'),
    otherProductRun('r4', ago(4 * HOUR)),
    otherProductRun('r5', ago(5 * HOUR)),
  ];
  const stub = apifyStub({ runs, datasets: { 'ds-r4': [{ asin: 'B0SOMEOTHER' }] } });
  await assert.rejects(source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true }), (err) => {
    assert.equal(err.code, 'NO_REUSABLE_CAPTURE');
    assert.equal(err.details.reason, 'new_run_budget_exhausted');
    assert.equal(err.details.runsInWindow, 5);
    assert.equal(err.details.newRunBudget, 5);
    return true;
  });
  assert.equal(stub.calls.runSyncs.length, 0);
  assert.equal(stub.calls.lists.length, 1, 'the reuse lookup listing doubles as the budget read');
});

test('G4: under the budget (old runs outside the window ignored) a new run starts after one listing', async () => {
  const runs = [
    otherProductRun('r1', ago(HOUR)),
    otherProductRun('r2', ago(2 * HOUR)),
    otherProductRun('r3', ago(3 * HOUR)),
    otherProductRun('r4', ago(23 * HOUR)),
    otherProductRun('r5', ago(25 * HOUR)),
  ];
  const stub = apifyStub({ runs });
  const { provenance } = await source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  assert.equal(provenance.reused, false);
  assert.equal(stub.calls.runSyncs.length, 1);
  assert.equal(stub.calls.lists.length, 1);
  assert.match(stub.calls.lists[0], /\/runs\?desc=true&limit=5&/);
});

test('G4: a stale capture with the budget spent stays STALE_CAPTURE, with the budget reason', async () => {
  const stale = { id: 'run-old', status: 'SUCCEEDED', defaultDatasetId: 'ds-old', startedAt: ago(20 * HOUR) };
  const runs = [otherProductRun('r1', ago(HOUR), 'FAILED'), stale];
  const stub = apifyStub({ runs, datasets: { 'ds-old': [RAW] } });
  await assert.rejects(source(stub, { captureTtlHours: 6, newRunBudget: 2 }).fetch(identity('B0FIXTURE1'), { allowNewRun: true }), (err) => {
    assert.equal(err.code, 'STALE_CAPTURE');
    assert.equal(err.details.reason, 'new_run_budget_exhausted');
    assert.equal(err.details.runId, 'run-old');
    return true;
  });
  assert.equal(stub.calls.runSyncs.length, 0);
});

test('G4: a fresh reusable capture is served even when the budget is spent', async () => {
  const fresh = { id: 'run-fresh', status: 'SUCCEEDED', defaultDatasetId: 'ds-fresh', startedAt: ago(HOUR) };
  const runs = [fresh, ...[2, 3, 4, 5, 6].map((h) => otherProductRun(`r${h}`, ago(h * HOUR), 'FAILED'))];
  const stub = apifyStub({ runs, datasets: { 'ds-fresh': [RAW] } });
  const { provenance } = await source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  assert.equal(provenance.reused, true);
  assert.equal(stub.calls.runSyncs.length, 0);
});

test('G4: the configured budget sets both the limit and the listing size', async () => {
  const two = apifyStub({ runs: [otherProductRun('r1', ago(HOUR), 'FAILED'), otherProductRun('r2', ago(2 * HOUR), 'FAILED')] });
  await assert.rejects(source(two, { newRunBudget: 2 }).fetch(identity('B0FIXTURE1'), { allowNewRun: true }), (err) => err.details.reason === 'new_run_budget_exhausted');

  const seven = apifyStub();
  const previous = process.env[NEW_RUN_BUDGET_ENV];
  try {
    process.env[NEW_RUN_BUDGET_ENV] = '7';
    await source(seven).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
  } finally {
    if (previous === undefined) delete process.env[NEW_RUN_BUDGET_ENV];
    else process.env[NEW_RUN_BUDGET_ENV] = previous;
  }
  assert.match(seven.calls.lists[0], /limit=7&/);
  assert.equal(seven.calls.runSyncs.length, 1);
});

test('G4 fail closed: an unreadable run list never starts a new run', async () => {
  const cases = [
    [{ listStatus: 500 }, (err) => err.code === 'ACQUISITION_FAILED'],
    [{ listStatus: 429 }, (err) => err.code === 'RATE_LIMITED'],
    [{ runList: { data: {} } }, (err) => err.code === 'NO_REUSABLE_CAPTURE' && err.details.reason === 'new_run_budget_unverifiable'],
    [{ runList: { error: 'shape changed' } }, (err) => err.details.reason === 'new_run_budget_unverifiable'],
    [{ runs: [{ id: 'r1', status: 'FAILED' }] }, (err) => err.details.reason === 'new_run_budget_unverifiable'],
    [{ runs: [{ id: 'r1', status: 'FAILED', startedAt: 'not a date' }] }, (err) => err.details.reason === 'new_run_budget_unverifiable'],
  ];
  for (const [config, check] of cases) {
    for (const preferExisting of [true, false]) {
      const stub = apifyStub(config);
      await assert.rejects(source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true, preferExisting }), check, JSON.stringify(config));
      assert.equal(stub.calls.runSyncs.length, 0, JSON.stringify(config));
      assert.equal(stub.calls.lists.length, 1);
    }
  }
});

test('G4 HTTP: POST /v1/amazon/report with the budget spent answers 422 with details.reason', async () => {
  const runs = [1, 2, 3, 4, 5].map((h) => otherProductRun(`r${h}`, ago(h * HOUR, new Date()), 'FAILED'));
  const stub = apifyStub({ runs });
  await withStubbedApify(stub, () =>
    withServer({ allowNewRun: true }, async (post) => {
      const res = await post('/v1/amazon/report', { asin: 'B0FIXTURE1' });
      assert.equal(res.status, 422);
      assert.equal(res.body.error.code, 'NO_REUSABLE_CAPTURE');
      assert.equal(res.body.error.details.reason, 'new_run_budget_exhausted');
      assert.doesNotMatch(JSON.stringify(res.body), /test-token/);
    })
  );
  assert.equal(stub.calls.runSyncs.length, 0);
});


test('G4: all actor states and manual origins consume budget, including above the limit', async () => {
  for (const status of ['READY', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMING-OUT', 'TIMED-OUT', 'ABORTING', 'ABORTED']) {
    const runs = [1, 2, 3].map((h) => ({ ...otherProductRun(`r${h}`, ago(h * HOUR), status), meta: { origin: 'WEB' } }));
    const stub = apifyStub({ runs });
    await assert.rejects(source(stub, { newRunBudget: 2 }).fetch(identity('B0FIXTURE1'), { allowNewRun: true, preferExisting: false }),
      (err) => err.details.reason === 'new_run_budget_exhausted' && err.details.runsInWindow === 3);
    assert.equal(stub.calls.runSyncs.length, 0, status);
  }
});

test('G4: exact rolling boundary permits only the stub; one millisecond inside refuses', async () => {
  for (const delta of [0, 1]) {
    const stub = apifyStub({ runs: [otherProductRun('boundary', ago(24 * HOUR - delta), 'FAILED')] });
    const pending = source(stub, { newRunBudget: 1 }).fetch(identity('B0FIXTURE1'), { allowNewRun: true });
    if (delta) await assert.rejects(pending, (err) => err.details.reason === 'new_run_budget_exhausted');
    else assert.equal((await pending).provenance.reused, false);
    assert.equal(stub.calls.runSyncs.length, delta ? 0 : 1);
  }
});

test('G4: malformed, truncated, unsorted or missing pagination fails closed', async () => {
  const page = { items: [], total: 0, count: 0, offset: 0, limit: 5, desc: true };
  for (const data of [
    { items: [] }, { ...page, total: 9 }, { ...page, offset: 1 },
    { ...page, desc: false }, { ...page, count: 1 }, { ...page, total: '0' },
    { ...page, items: [null], count: 1, total: 1 },
    { ...page, items: [otherProductRun('old', ago(30 * HOUR)), otherProductRun('new', ago(HOUR))], count: 2, total: 2 },
    { ...page, items: [otherProductRun('r1', ago(HOUR))], count: 1, total: 10, limit: 1 },
  ]) {
    const stub = apifyStub({ runList: { data } });
    await assert.rejects(source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true, preferExisting: false }),
      (err) => err.details.reason === 'new_run_budget_unverifiable');
    assert.equal(stub.calls.runSyncs.length, 0);
  }
});

test('G4: a complete newest page reaching outside the window proves capacity despite older pages', async () => {
  const items = [otherProductRun('r1', ago(HOUR), 'FAILED'), otherProductRun('old', ago(25 * HOUR), 'FAILED')];
  const stub = apifyStub({ runList: { data: { items, count: 2, total: 100, limit: 2, offset: 0, desc: true } } });
  assert.equal((await source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true })).provenance.reused, false);
  assert.equal(stub.calls.runSyncs.length, 1);
});

test('G4: invalid JSON and transport failures never reach the run stub', async () => {
  for (const fail of [() => { throw new Error('offline failure'); }, () => new Response('{broken', { status: 200 })]) {
    let launches = 0;
    const stub = async (url) => {
      if (String(url).includes('/runs?')) return fail();
      launches += 1;
      throw new Error('unexpected acquisition');
    };
    await assert.rejects(source(stub).fetch(identity('B0FIXTURE1'), { allowNewRun: true }),
      (err) => ['PAYLOAD_INVALID', 'ACQUISITION_FAILED'].includes(err.code));
    assert.equal(launches, 0);
  }
});
