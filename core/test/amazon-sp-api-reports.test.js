// Phase 5 / Step 4: Reports API client + gated live smoke. Deterministic
// tests use a fake Amazon (LWA + SP-API + pre-signed document host) and a
// fake clock; nothing leaves the process except one loopback-only Host
// header check. The single LIVE test runs only with
// LAGRANGE_AMAZON_LIVE_SMOKE=1 and full configuration; otherwise it skips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { inspect } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { AMAZON_SP_API_ENV, AmazonSpApiError, resolveAmazonSpApiConfig } from '../src/connectors/amazon-sp-api/config.js';
import { LWA_TOKEN_URL, createAmazonAuth, fetchTransport } from '../src/connectors/amazon-sp-api/auth.js';
import { createAmazonReportsClient, monthWindow } from '../src/connectors/amazon-sp-api/reports-client.js';
import { AMAZON_SMOKE_ENV, describeSalesAndTrafficShape, runAmazonSalesTrafficSmoke } from '../src/application/amazon-sales-traffic-smoke.js';
import { initDb } from '../src/persistence/db.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_TEXT = readFileSync(join(HERE, 'fixtures', 'amazon-sp-api', 'sales-traffic-2026-01-us.json'), 'utf8');
const RAW_PUBLIC = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const US = 'ATVPDKIKX0DER';
const NA = 'https://sellingpartnerapi-na.amazon.com';
const DOC_URL = 'https://tortuga-prod-na.s3-external-1.amazonaws.com/fake/doc?X-Amz-Signature=FAKE-PRESIGNED-do-not-leak-4444';

const FAKE_CLIENT_ID = 'amzn1.application-oa2-client.FAKECLIENTID000';
const FAKE_CLIENT_SECRET = 'FAKE-CLIENT-SECRET-do-not-leak-1111';
const FAKE_REFRESH_TOKEN = 'Atzr|FAKE-REFRESH-TOKEN-do-not-leak-2222';
const FAKE_ACCESS_TOKEN = 'Atza|FAKE-ACCESS-TOKEN-do-not-leak-3333';
const SECRET_FRAGMENTS = [FAKE_CLIENT_ID, FAKE_CLIENT_SECRET, FAKE_REFRESH_TOKEN, FAKE_ACCESS_TOKEN, 'do-not-leak'];

const liveEnv = (overrides = {}) => ({
  [AMAZON_SMOKE_ENV.optIn]: '1',
  [AMAZON_SP_API_ENV.clientId]: FAKE_CLIENT_ID,
  [AMAZON_SP_API_ENV.clientSecret]: FAKE_CLIENT_SECRET,
  [AMAZON_SP_API_ENV.refreshToken]: FAKE_REFRESH_TOKEN,
  [AMAZON_SP_API_ENV.accountRef]: 'acct-opaque-7',
  [AMAZON_SP_API_ENV.marketplaceId]: US,
  [AMAZON_SMOKE_ENV.childAsin]: 'B0FIXTURE1',
  [AMAZON_SMOKE_ENV.month]: '2026-01',
  ...overrides,
});

function fakeClock(start = Date.parse('2026-10-08T12:00:00.000Z')) {
  let now = start;
  const sleeps = [];
  return {
    clock: () => now,
    sleep: async (ms) => { sleeps.push(ms); now += ms; },
    sleeps,
  };
}

const json = (status, body) => ({ status, text: JSON.stringify(body) });

// A fake Amazon. Route handlers may be overridden per test.
function fakeAmazon(overrides = {}) {
  const log = [];
  const downloads = [];
  const polls = overrides.polls ?? ['IN_QUEUE', 'IN_PROGRESS', 'DONE'];
  let pollIndex = 0;
  const routes = {
    lwa: () => json(200, { access_token: FAKE_ACCESS_TOKEN, refresh_token: FAKE_REFRESH_TOKEN, token_type: 'bearer', expires_in: 3600 }),
    createReport: () => json(202, { reportId: '50001019999' }),
    getReport: () => {
      const status = polls[Math.min(pollIndex++, polls.length - 1)];
      return json(200, { reportId: '50001019999', reportType: 'GET_SALES_AND_TRAFFIC_REPORT', processingStatus: status, ...(status === 'DONE' ? { reportDocumentId: 'amzn1.spdoc.1.4.na.FAKEDOC' } : {}) });
    },
    getReportDocument: () => json(200, { reportDocumentId: 'amzn1.spdoc.1.4.na.FAKEDOC', url: DOC_URL, compressionAlgorithm: 'GZIP' }),
    download: () => ({ status: 200, bytes: gzipSync(Buffer.from(overrides.documentText ?? FIXTURE_TEXT)) }),
    ...overrides.routes,
  };
  const transport = async (req) => {
    let op;
    if (req.url === LWA_TOKEN_URL) op = 'lwa';
    else if (req.method === 'POST' && req.url === `${NA}/reports/2021-06-30/reports`) op = 'createReport';
    else if (req.method === 'GET' && req.url.startsWith(`${NA}/reports/2021-06-30/reports/`)) op = 'getReport';
    else if (req.method === 'GET' && req.url.startsWith(`${NA}/reports/2021-06-30/documents/`)) op = 'getReportDocument';
    else throw new Error(`unexpected request ${req.method} ${req.url}`);
    log.push({ op, ...req });
    return routes[op](req);
  };
  const downloadTransport = async (req) => {
    downloads.push(req);
    return routes.download(req);
  };
  return { transport, downloadTransport, log, downloads, ops: () => log.map((l) => l.op) };
}

function assertNoSecrets(text, label) {
  for (const s of SECRET_FRAGMENTS) assert.ok(!text.includes(s), `${label}: leaked ${s}`);
}

function client(amazon, clk, extra = {}) {
  const config = resolveAmazonSpApiConfig({ env: liveEnv() }).config;
  const auth = createAmazonAuth({ transport: amazon.transport, clock: clk.clock });
  return createAmazonReportsClient({ auth, config, transport: amazon.transport, downloadTransport: amazon.downloadTransport, clock: clk.clock, sleep: clk.sleep, ...extra });
}

async function rejection(promise) {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  assert.fail('expected rejection');
}

// ----------------------------------------------------------- report client

test('createReport: one marketplace, CHILD grain, MONTH granularity, exactly one calendar month', async () => {
  const amazon = fakeAmazon();
  const clk = fakeClock();
  const c = client(amazon, clk);
  const { reportId, window } = await c.createSalesAndTrafficReport({ month: '2026-01' });
  assert.equal(reportId, '50001019999');
  const req = amazon.log.find((l) => l.op === 'createReport');
  assert.deepEqual(JSON.parse(req.body), {
    reportType: 'GET_SALES_AND_TRAFFIC_REPORT',
    marketplaceIds: [US],
    dataStartTime: '2026-01-01T00:00:00Z',
    dataEndTime: '2026-01-31T23:59:59Z',
    reportOptions: { dateGranularity: 'MONTH', asinGranularity: 'CHILD' },
  });
  assert.equal(window.periodStart, '2026-01-01T00:00:00.000Z');
  assert.equal(window.periodEnd, '2026-02-01T00:00:00.000Z');
  assert.deepEqual(c.calls(), { spApi: 1, createReport: 1, getReport: 0, getReportDocument: 0, documentDownload: 0 });
});

test('SP-API request headers: LWA token + date + user-agent; Host runtime-managed; no Authorization/SigV4', async () => {
  const amazon = fakeAmazon();
  const c = client(amazon, fakeClock());
  await c.createSalesAndTrafficReport({ month: '2026-01' });
  const req = amazon.log.find((l) => l.op === 'createReport');
  assert.deepEqual(Object.keys(req.headers).sort(), ['accept', 'content-type', 'user-agent', 'x-amz-access-token', 'x-amz-date']);
  assert.equal(req.headers['x-amz-access-token'], FAKE_ACCESS_TOKEN);
  assert.equal(req.headers['x-amz-date'], '20261008T120000Z');
  assert.ok(!Object.keys(req.headers).some((h) => ['host', 'authorization', 'x-amz-security-token', 'x-amz-content-sha256'].includes(h.toLowerCase())));
  assert.equal(new URL(req.url).host, 'sellingpartnerapi-na.amazon.com', 'Host comes from the regional endpoint URL');
  assert.deepEqual(c.sentHeaderNames(), ['accept', 'content-type', 'user-agent', 'x-amz-access-token', 'x-amz-date']);
});

test('Host header regression: Node fetch derives Host from the URL and ignores a manual value (loopback only)', async () => {
  const seen = [];
  const server = http.createServer((req, res) => { seen.push(req.headers); res.end('{}'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address();
    await fetchTransport({ url: `http://127.0.0.1:${port}/x`, method: 'GET', headers: { host: 'spoofed.example', 'user-agent': 'Lagrange-Test/1' } });
    assert.equal(seen[0].host, `127.0.0.1:${port}`, 'runtime owns Host');
    assert.equal(seen[0]['user-agent'], 'Lagrange-Test/1', 'user-agent is honoured');
  } finally {
    server.close();
  }
});

test('polling: IN_QUEUE -> IN_PROGRESS -> DONE with a finite interval, no busy loop', async () => {
  const amazon = fakeAmazon();
  const clk = fakeClock();
  const c = client(amazon, clk, { pollIntervalMs: 15_000, pollDeadlineMs: 600_000 });
  const done = await c.waitForReport('50001019999');
  assert.deepEqual(done, { processingStatus: 'DONE', reportDocumentId: 'amzn1.spdoc.1.4.na.FAKEDOC', polls: 3 });
  assert.deepEqual(clk.sleeps, [15_000, 15_000]);
  // payload-wrapped variant is tolerated.
  const wrapped = fakeAmazon({ routes: { getReport: () => json(200, { payload: { processingStatus: 'DONE', reportDocumentId: 'DOC1' } }) } });
  assert.equal((await client(wrapped, fakeClock()).waitForReport('R1')).reportDocumentId, 'DOC1');
});

test('polling: terminal CANCELLED / FATAL, unknown status, and deadline are safe failures', async () => {
  for (const [status, code] of [['CANCELLED', 'REPORT_CANCELLED'], ['FATAL', 'REPORT_FATAL'], ['WEIRD', 'INVALID_PROVIDER_RESPONSE']]) {
    const err = await rejection(client(fakeAmazon({ polls: ['IN_QUEUE', status] }), fakeClock()).waitForReport('R1'));
    assert.equal(err.code, code, status);
  }
  const done = fakeAmazon({ routes: { getReport: () => json(200, { processingStatus: 'DONE' }) } });
  assert.equal((await rejection(client(done, fakeClock()).waitForReport('R1'))).code, 'INVALID_PROVIDER_RESPONSE', 'DONE without document id');

  const stuck = fakeAmazon({ polls: ['IN_PROGRESS'] });
  const clk = fakeClock();
  const c = client(stuck, clk, { pollIntervalMs: 15_000, pollDeadlineMs: 60_000 });
  const err = await rejection(c.waitForReport('R1'));
  assert.equal(err.code, 'REPORT_PENDING');
  assert.ok(c.calls().getReport <= 5, `bounded: ${c.calls().getReport} polls`);
  assert.equal(err.details.lastStatus, 'IN_PROGRESS');
  assert.ok(clk.clock() - Date.parse('2026-10-08T12:00:00.000Z') <= 60_000);

  assert.throws(() => client(stuck, clk, { pollIntervalMs: 0 }), (e) => e.code === 'AMAZON_CONFIG_INVALID');
  assert.throws(() => client(stuck, clk, { pollDeadlineMs: Infinity }), (e) => e.code === 'AMAZON_CONFIG_INVALID');
});

test('SP-API failures map to safe codes; provider bodies and secrets never echoed; no retry', async () => {
  const echo = { errors: [{ code: 'Unauthorized', message: `Access denied ${FAKE_ACCESS_TOKEN} ${FAKE_CLIENT_SECRET}`, details: FAKE_REFRESH_TOKEN }] };
  const cases = [
    [400, { errors: [{ code: 'InvalidInput', message: 'bad' }] }, 'INVALID_REQUEST', 'InvalidInput'],
    [401, echo, 'AUTH_REQUIRED', 'Unauthorized'],
    [403, echo, 'PERMISSION_DENIED', 'Unauthorized'],
    [404, { errors: [{ code: FAKE_CLIENT_SECRET }] }, 'INVALID_REQUEST', undefined],
    [429, { errors: [{ code: 'QuotaExceeded', message: FAKE_ACCESS_TOKEN }] }, 'RATE_LIMITED', 'QuotaExceeded'],
    [500, echo, 'PROVIDER_UNAVAILABLE', 'Unauthorized'],
    [503, `<html>${FAKE_ACCESS_TOKEN}</html>`, 'PROVIDER_UNAVAILABLE', undefined],
  ];
  for (const [status, body, code, providerError] of cases) {
    const amazon = fakeAmazon({ routes: { createReport: () => ({ status, text: typeof body === 'string' ? body : JSON.stringify(body) }) } });
    const c = client(amazon, fakeClock());
    const err = await rejection(c.createSalesAndTrafficReport({ month: '2026-01' }));
    assert.ok(err instanceof AmazonSpApiError);
    assert.equal(err.code, code, String(status));
    assert.equal(err.details.providerError, providerError);
    assert.equal(err.details.operation, 'createReport');
    assertNoSecrets([String(err), err.stack, JSON.stringify(err), inspect(err, { depth: 5, showHidden: true })].join('\n'), `HTTP ${status}`);
    assert.equal(c.calls().createReport, 1, 'no retry');
  }
  // Network failure / malformed success body.
  const net = fakeAmazon({ routes: { createReport: () => { throw new Error(`ECONNRESET ${FAKE_ACCESS_TOKEN}`); } } });
  const netErr = await rejection(client(net, fakeClock()).createSalesAndTrafficReport({ month: '2026-01' }));
  assert.equal(netErr.code, 'PROVIDER_UNAVAILABLE');
  assertNoSecrets(JSON.stringify(netErr) + netErr.message, 'network');
  const bad = fakeAmazon({ routes: { createReport: () => ({ status: 202, text: 'not json' }) } });
  assert.equal((await rejection(client(bad, fakeClock()).createSalesAndTrafficReport({ month: '2026-01' }))).code, 'INVALID_PROVIDER_RESPONSE');
  const noId = fakeAmazon({ routes: { createReport: () => json(202, {}) } });
  assert.equal((await rejection(client(noId, fakeClock()).createSalesAndTrafficReport({ month: '2026-01' }))).code, 'INVALID_PROVIDER_RESPONSE');
});

test('SP-API request timeout is bounded and aborts', async () => {
  let aborted = false;
  const amazon = fakeAmazon({ routes: { createReport: (req) => new Promise(() => { req.signal.addEventListener('abort', () => { aborted = true; }); }) } });
  const err = await rejection(client(amazon, fakeClock(), { timeoutMs: 5 }).createSalesAndTrafficReport({ month: '2026-01' }));
  assert.equal(err.code, 'PROVIDER_UNAVAILABLE');
  assert.equal(err.details.reason, 'TIMEOUT');
  assert.equal(aborted, true);
});

test('document metadata + download: pre-signed URL hidden, fetched WITHOUT SP-API headers, GZIP decoded in memory', async () => {
  const amazon = fakeAmazon();
  const c = client(amazon, fakeClock());
  const doc = await c.getReportDocument('amzn1.spdoc.1.4.na.FAKEDOC');
  assert.deepEqual(JSON.parse(JSON.stringify(doc)), { reportDocumentId: 'amzn1.spdoc.1.4.na.FAKEDOC', compressionAlgorithm: 'GZIP' }, 'url not serializable');
  assert.ok(!inspect(doc).includes('FAKE-PRESIGNED'));
  const { text, compressed } = await c.downloadDocument(doc);
  assert.equal(text, FIXTURE_TEXT);
  assert.equal(compressed, true);
  assert.equal(amazon.downloads.length, 1);
  assert.equal(amazon.downloads[0].url, DOC_URL);
  assert.deepEqual(amazon.downloads[0].headers, {}, 'the access token never goes to the storage host');

  // Uncompressed documents pass through; bad references and corrupt gzip are rejected.
  const plain = fakeAmazon({ routes: { getReportDocument: () => json(200, { reportDocumentId: 'D', url: DOC_URL }), download: () => ({ status: 200, bytes: Buffer.from('{"a":1}') }) } });
  const pc = client(plain, fakeClock());
  assert.equal((await pc.downloadDocument(await pc.getReportDocument('D'))).text, '{"a":1}');
  for (const route of [
    () => json(200, { reportDocumentId: 'D', url: 'http://insecure.example/doc' }),
    () => json(200, { reportDocumentId: 'OTHER', url: DOC_URL }),
    () => json(200, { reportDocumentId: 'D', url: DOC_URL, compressionAlgorithm: 'BROTLI' }),
  ]) {
    const a = fakeAmazon({ routes: { getReportDocument: route } });
    assert.equal((await rejection(client(a, fakeClock()).getReportDocument('D'))).code, 'INVALID_PROVIDER_RESPONSE');
  }
  const corrupt = fakeAmazon({ routes: { download: () => ({ status: 200, bytes: Buffer.from('not gzip') }) } });
  const cc = client(corrupt, fakeClock());
  assert.equal((await rejection(cc.downloadDocument(await cc.getReportDocument('amzn1.spdoc.1.4.na.FAKEDOC')))).code, 'INVALID_PROVIDER_RESPONSE');
  const expired = fakeAmazon({ routes: { download: () => ({ status: 403, bytes: Buffer.from(`<Error>${DOC_URL}</Error>`) }) } });
  const ec = client(expired, fakeClock());
  const expiredErr = await rejection(ec.downloadDocument(await ec.getReportDocument('amzn1.spdoc.1.4.na.FAKEDOC')));
  assert.equal(expiredErr.code, 'INVALID_REQUEST');
  assert.ok(!JSON.stringify(expiredErr).includes('PRESIGNED'));
});

test('monthWindow: completed months within two years only; leap February', () => {
  const now = new Date('2026-10-08T12:00:00Z');
  assert.equal(monthWindow('2024-02', new Date('2025-01-15T00:00:00Z')).dataEndTime, '2024-02-29T23:59:59Z');
  assert.equal(monthWindow('2026-09', now).periodEnd, '2026-10-01T00:00:00.000Z');
  for (const bad of ['2026-10', '2026-11', '2024-09', '2026-1', '2026-13', '', null]) {
    assert.throws(() => monthWindow(bad, now), (e) => e.code === 'AMAZON_CONFIG_INVALID', String(bad));
  }
});

// ------------------------------------------------------------------- smoke

test('smoke: no opt-in -> SKIPPED with zero provider traffic', async () => {
  const amazon = fakeAmazon();
  for (const flag of [undefined, '0', 'true', 'yes']) {
    const r = await runAmazonSalesTrafficSmoke({ env: liveEnv({ [AMAZON_SMOKE_ENV.optIn]: flag }), transport: amazon.transport, downloadTransport: amazon.downloadTransport });
    assert.equal(r.state, 'SKIPPED_NO_OPT_IN');
  }
  assert.equal(amazon.log.length + amazon.downloads.length, 0);
});

test('smoke: incomplete configuration stops before any provider request, reporting NAMES only', async () => {
  const amazon = fakeAmazon();
  const env = liveEnv({ [AMAZON_SP_API_ENV.refreshToken]: undefined, [AMAZON_SMOKE_ENV.month]: undefined });
  const r = await runAmazonSalesTrafficSmoke({ env, transport: amazon.transport, downloadTransport: amazon.downloadTransport });
  assert.equal(r.state, 'BLOCKED_AUTH_CONFIGURATION');
  assert.deepEqual(r.error.missing, ['LAGRANGE_AMAZON_SP_API_REFRESH_TOKEN', 'LAGRANGE_AMAZON_SMOKE_MONTH']);
  assert.equal(r.configuration.refreshTokenConfigured, false);
  assert.equal(r.configuration.clientSecretConfigured, true);
  assert.equal(amazon.log.length, 0);
  assertNoSecrets(JSON.stringify(r), 'config result');

  for (const [over, invalid] of [[{ [AMAZON_SMOKE_ENV.childAsin]: 'b0lower' }, 'targetChildAsin'], [{ [AMAZON_SMOKE_ENV.month]: '2026-10' }, 'targetMonth'], [{ [AMAZON_SP_API_ENV.marketplaceId]: 'NOTREAL' }, 'marketplaceId']]) {
    const bad = await runAmazonSalesTrafficSmoke({ env: liveEnv(over), transport: amazon.transport, clock: fakeClock().clock });
    assert.equal(bad.state, 'BLOCKED_AUTH_CONFIGURATION');
    assert.ok(bad.error.invalid.includes(invalid), invalid);
  }
  assert.equal(amazon.log.length, 0);
});

test('smoke end-to-end (fake Amazon): bounded calls, target-only persistence, NOOP repeat, REUSE, no leaks', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pi-amazon-smoke-'));
  const dbPath = join(tmp, 'smoke.db');
  try {
    const amazon = fakeAmazon();
    const clk = fakeClock();
    const r = await runAmazonSalesTrafficSmoke({ env: liveEnv(), transport: amazon.transport, downloadTransport: amazon.downloadTransport, clock: clk.clock, sleep: clk.sleep, dbPath, publicCapturePath: RAW_PUBLIC });
    assert.equal(r.state, 'SUCCESS', JSON.stringify(r.error));
    assert.deepEqual(amazon.ops(), ['lwa', 'createReport', 'getReport', 'getReport', 'getReport', 'getReportDocument']);
    assert.deepEqual(r.calls, { lwa: 1, spApi: 5, createReport: 1, getReport: 3, getReportDocument: 1, documentDownload: 1 });
    assert.equal(amazon.downloads.length, 1);
    assert.deepEqual(r.auth, { lwaExchange: 'SUCCEEDED', accessTokenAccepted: true, iamUsed: false, sigV4Used: false, marketplaceAccepted: true });
    assert.equal(r.brandAnalyticsAccess, 'VERIFIED');
    assert.equal(r.endpoint, NA);
    assert.deepEqual(r.report, { reportType: 'GET_SALES_AND_TRAFFIC_REPORT', marketplaceCount: 1, createReport: 'SUCCEEDED', reportIdReceived: true, polls: 3, finalProcessingStatus: 'DONE', getReportDocument: 'SUCCEEDED', documentDownload: 'SUCCEEDED', compressed: true });
    assert.deepEqual(r.sentHeaderNames, ['accept', 'content-type', 'user-agent', 'x-amz-access-token', 'x-amz-date']);

    // Shape vs Step 2.
    assert.equal(r.shape.stepTwoShapeMatched, true);
    assert.equal(r.shape.targetRowFound, true);
    assert.equal(r.shape.otherRowsPresent, true);
    assert.equal(r.shape.b2bFieldsPresent, true);
    assert.equal(r.shape.precomputedPercentagePresent, true);
    assert.deepEqual(r.shape.unknownFieldNames, []);
    for (const f of ['childAsinField', 'sessionsField', 'pageViewsField', 'totalOrderItemsField', 'unitsOrderedField', 'orderedProductSalesField']) assert.equal(r.shape[f], 'PRESENT', f);

    // Period: inclusive Amazon dates -> half-open canonical month.
    assert.deepEqual(r.period, {
      providerRequest: { dataStartTime: '2026-01-01T00:00:00Z', dataEndTime: '2026-01-31T23:59:59Z' },
      reportDates: { dataStartTime: '2026-01-01', dataEndTime: '2026-01-31' },
      canonical: { periodStart: '2026-01-01T00:00:00.000Z', periodEnd: '2026-02-01T00:00:00.000Z' },
      oneMonthOnly: true,
    });
    assert.deepEqual(r.mapping, {
      sessionsObserved: true, productViewsObserved: true, purchasesObserved: true, unitsSoldObserved: true,
      impressions: 'UNKNOWN', addToCart: 'UNKNOWN', checkoutStarts: 'UNKNOWN', returnUnits: 'UNKNOWN', grossRevenue: 'UNKNOWN',
    });
    assert.equal(r.grossRevenue.mapped, false);
    assert.equal(r.grossRevenue.orderedProductSalesPresent, true);

    // Persistence: existing store, target only, exact repeat NOOP.
    assert.equal(r.persistence.firstImport, 'IMPORTED');
    assert.equal(r.persistence.evidenceRowsAdded, 2, 'one operational + one funnel row for the target only');
    assert.equal(r.persistence.exactRepeat, 'NOOP');
    assert.equal(r.persistence.evidenceRowsAddedOnRepeat, 0);
    assert.ok(r.persistence.provenanceFields.includes('documentSha256'));
    for (const f of r.persistence.provenanceFields) assert.ok(!/token|secret|authorization/i.test(f), f);
    const db = initDb(dbPath);
    try {
      const rows = db.prepare("SELECT raw_value FROM evidence WHERE source_type = 'official_api'").all();
      assert.equal(rows.length, 2);
      const dump = JSON.stringify(rows);
      assert.ok(dump.includes('B0FIXTURE1'));
      assert.ok(!dump.includes('B0SIBLING2'), 'the rest of the seller report is not ingested');
    } finally {
      db.close();
    }

    // Existing analysis pipeline; REUSE semantics; product boundary.
    assert.equal(r.analysis.executed, true);
    assert.equal(r.analysis.schemaVersion, '1.0');
    assert.equal(r.analysis.firstReuse, 'LOCAL_REANALYSIS');
    assert.equal(r.analysis.secondReuse, 'NO_RECOMPUTATION');
    assert.equal(r.analysis.causalClaimsCreated, 0);
    assert.equal(r.analysis.rawAmazonRowsVisible, false);
    assert.equal(r.analysis.classificationPriorityConfidenceChanged, 0);
    assert.ok(r.analysis.decisionsBefore > 0 && r.analysis.decisionsAfter === r.analysis.decisionsBefore, JSON.stringify(r.analysis));
    assert.ok(r.analysis.knowledgeGapsChanged >= 1, 'funnel evidence narrows at least one gap (handmade-look), without attribution');
    for (const k of ['units_sold', 'storefront_sessions', 'product_view_count', 'purchase_count', 'session_to_purchase_rate']) assert.ok(r.analysis.canonicalMetricsAvailable.includes(k), k);
    for (const k of ['gross_revenue', 'return_rate', 'storefront_impressions', 'add_to_cart_count', 'checkout_start_count']) assert.ok(r.analysis.canonicalMetricsUnavailable.includes(k), k);
    assert.equal(amazon.log.length, 6, 'REUSE never calls Amazon');

    // Sanitized output: no secrets, no presigned URL, no raw business values.
    assert.equal(r.security.secretLeakDetected, false);
    assert.deepEqual(r.security.scannedSurfaces, ['result', 'dbRows', 'dbFiles', 'delivery']);
    const out = JSON.stringify(r);
    assertNoSecrets(out, 'smoke result');
    for (const leak of ['PRESIGNED', 'salesByAsin', 'unitSessionPercentage', 'B0SIBLING2', '50001019999', 'amzn1.spdoc', 'acct-opaque-7', tmp]) assert.ok(!out.includes(leak), leak);
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

test('smoke without a public capture: evidence persisted to a temp DB that is removed; analysis honestly skipped', async () => {
  const amazon = fakeAmazon();
  const clk = fakeClock();
  const r = await runAmazonSalesTrafficSmoke({ env: liveEnv(), transport: amazon.transport, downloadTransport: amazon.downloadTransport, clock: clk.clock, sleep: clk.sleep });
  assert.equal(r.state, 'SUCCESS');
  assert.equal(r.persistence.smokeDb, 'OS_TEMP_DELETED_AFTER');
  assert.equal(r.analysis.executed, false);
  assert.match(r.analysis.reason, /^NO_PUBLIC_CAPTURE/);
});

test('smoke: target child ASIN absent -> TARGET_NOT_PRESENT, nothing substituted or persisted', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pi-amazon-smoke-'));
  try {
    const amazon = fakeAmazon();
    const clk = fakeClock();
    const r = await runAmazonSalesTrafficSmoke({ env: liveEnv({ [AMAZON_SMOKE_ENV.childAsin]: 'B0ABSENT01' }), transport: amazon.transport, downloadTransport: amazon.downloadTransport, clock: clk.clock, sleep: clk.sleep, dbPath: join(tmp, 's.db') });
    assert.equal(r.state, 'TARGET_NOT_PRESENT');
    assert.equal(r.shape.targetRowFound, false);
    assert.equal(r.persistence, null);
    assert.equal(r.security.secretLeakDetected, false);
    // An empty report (no ASIN rows that month) is the same factual state.
    const empty = JSON.parse(FIXTURE_TEXT);
    empty.salesAndTrafficByAsin = [];
    const a2 = fakeAmazon({ documentText: JSON.stringify(empty) });
    const r2 = await runAmazonSalesTrafficSmoke({ env: liveEnv(), transport: a2.transport, downloadTransport: a2.downloadTransport, clock: clk.clock, sleep: clk.sleep });
    assert.equal(r2.state, 'TARGET_NOT_PRESENT');
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

test('smoke: Brand Analytics denial is a factual BLOCKED_PERMISSION result, not a product failure', async () => {
  const amazon = fakeAmazon({ routes: { createReport: () => json(403, { errors: [{ code: 'Unauthorized', message: 'Access to requested resource is denied.' }] }) } });
  const r = await runAmazonSalesTrafficSmoke({ env: liveEnv(), transport: amazon.transport, downloadTransport: amazon.downloadTransport, clock: fakeClock().clock });
  assert.equal(r.state, 'BLOCKED_PERMISSION');
  assert.equal(r.brandAnalyticsAccess, 'NOT_AVAILABLE');
  assert.equal(r.auth.lwaExchange, 'SUCCEEDED');
  assert.equal(r.auth.accessTokenAccepted, true);
  assert.deepEqual(r.error, { code: 'PERMISSION_DENIED', message: 'SP-API denied access to this operation', operation: 'createReport', status: 403, providerError: 'Unauthorized' });
  assert.deepEqual(amazon.ops(), ['lwa', 'createReport'], 'no other report type tried, no escalation');
});

test('smoke: provider failures (429, LWA rejection, CANCELLED, pending) end safely without retries', async () => {
  const run = (amazon, extra = {}) => { const clk = fakeClock(); return runAmazonSalesTrafficSmoke({ env: liveEnv(), transport: amazon.transport, downloadTransport: amazon.downloadTransport, clock: clk.clock, sleep: clk.sleep, ...extra }); };

  const limited = fakeAmazon({ routes: { createReport: () => json(429, { errors: [{ code: 'QuotaExceeded' }] }) } });
  const r1 = await run(limited);
  assert.equal(r1.state, 'BLOCKED_PROVIDER');
  assert.equal(r1.error.code, 'RATE_LIMITED');
  assert.equal(r1.calls.createReport, 1);

  const lwaDenied = fakeAmazon({ routes: { lwa: () => json(400, { error: 'invalid_grant', error_description: FAKE_REFRESH_TOKEN }) } });
  const r2 = await run(lwaDenied);
  assert.equal(r2.state, 'BLOCKED_AUTH_CONFIGURATION');
  assert.equal(r2.auth.lwaExchange, 'FAILED');
  assert.deepEqual(lwaDenied.ops(), ['lwa']);
  assertNoSecrets(JSON.stringify(r2), 'lwa failure');

  const cancelled = fakeAmazon({ polls: ['IN_QUEUE', 'CANCELLED'] });
  const r3 = await run(cancelled);
  assert.equal(r3.state, 'BLOCKED_PROVIDER');
  assert.equal(r3.report.finalProcessingStatus, 'CANCELLED');
  assert.equal(r3.report.polls, 2);
  assert.equal(r3.brandAnalyticsAccess, 'VERIFIED', 'createReport was accepted');

  const stuck = fakeAmazon({ polls: ['IN_PROGRESS'] });
  const r4 = await run(stuck, { pollIntervalMs: 15_000, pollDeadlineMs: 45_000 });
  assert.equal(r4.error.code, 'REPORT_PENDING');
  assert.ok(r4.calls.getReport <= 4);
  assert.equal(r4.report.finalProcessingStatus, 'IN_PROGRESS');
  for (const r of [r1, r2, r3, r4]) assert.equal(r.security.secretLeakDetected, false);
});

test('smoke: real-shape deviations block semantically; observed zero stays zero; missing never becomes zero', async () => {
  const run = (doc) => {
    const amazon = fakeAmazon({ documentText: typeof doc === 'string' ? doc : JSON.stringify(doc) });
    const clk = fakeClock();
    return runAmazonSalesTrafficSmoke({ env: liveEnv(), transport: amazon.transport, downloadTransport: amazon.downloadTransport, clock: clk.clock, sleep: clk.sleep });
  };
  const mutate = (fn) => { const d = JSON.parse(FIXTURE_TEXT); fn(d); return d; };
  const target = (d) => d.salesAndTrafficByAsin.find((r) => r.childAsin === 'B0FIXTURE1');

  const notJson = await run('{ "reportSpecification": ');
  assert.equal(notJson.state, 'BLOCKED_SEMANTIC_VALIDATION');

  const missing = await run(mutate((d) => { delete target(d).trafficByAsin.sessions; }));
  assert.equal(missing.state, 'BLOCKED_SEMANTIC_VALIDATION');
  assert.equal(missing.shape.sessionsField, 'MISSING');
  assert.equal(missing.shape.stepTwoShapeMatched, false);
  assert.equal(missing.persistence, null, 'nothing persisted from a falsified shape');

  const renamed = await run(mutate((d) => { const t = target(d).trafficByAsin; t.sessionCount = t.sessions; delete t.sessions; }));
  assert.deepEqual(renamed.shape.unknownFieldNames, ['trafficByAsin.sessionCount']);
  assert.equal(renamed.state, 'BLOCKED_SEMANTIC_VALIDATION');

  const wrongMonth = await run(mutate((d) => { d.reportSpecification.dataEndTime = '2026-01-30'; }));
  assert.equal(wrongMonth.state, 'BLOCKED_SEMANTIC_VALIDATION');
  assert.equal(wrongMonth.error.code, 'UNSUPPORTED_REPORT_PERIOD');

  const parentGrain = await run(mutate((d) => { d.reportSpecification.reportOptions.asinGranularity = 'PARENT'; }));
  assert.equal(parentGrain.state, 'BLOCKED_SEMANTIC_VALIDATION');

  const zero = await run(mutate((d) => { target(d).trafficByAsin.sessions = 0; }));
  assert.equal(zero.state, 'SUCCESS');
  assert.equal(zero.mapping.sessionsObserved, true, 'observed zero is an observation');
});

test('describeSalesAndTrafficShape reports names and presence only', () => {
  const doc = JSON.parse(FIXTURE_TEXT);
  const shape = describeSalesAndTrafficShape(doc, 'B0FIXTURE1');
  const out = JSON.stringify(shape);
  for (const v of ['B0SIBLING2', 'amount', 'USD']) assert.ok(!out.includes(v), v);
  assert.deepEqual(shape.topLevelKeys, ['reportSpecification', 'salesAndTrafficByAsin', 'salesAndTrafficByDate']);
  doc.salesAndTrafficByAsin[0]['weird key; DROP'] = 1;
  assert.ok(JSON.stringify(describeSalesAndTrafficShape(doc, doc.salesAndTrafficByAsin[0].childAsin)).includes('[unrecognized-key]'));
});

// --------------------------------------------------------------- LIVE (gated)

const LIVE = process.env[AMAZON_SMOKE_ENV.optIn] === '1'
  && [AMAZON_SP_API_ENV.clientId, AMAZON_SP_API_ENV.clientSecret, AMAZON_SP_API_ENV.refreshToken, AMAZON_SP_API_ENV.accountRef, AMAZON_SP_API_ENV.marketplaceId, AMAZON_SMOKE_ENV.childAsin, AMAZON_SMOKE_ENV.month]
    .every((n) => typeof process.env[n] === 'string' && process.env[n].length > 0);

test('LIVE Amazon Sales & Traffic smoke (opt-in: LAGRANGE_AMAZON_LIVE_SMOKE=1 + full config)', { skip: LIVE ? false : 'live smoke not opted in / not configured' }, async () => {
  const r = await runAmazonSalesTrafficSmoke({ publicCapturePath: process.env.LAGRANGE_AMAZON_SMOKE_PUBLIC_CAPTURE || null });
  // Sanitized result only; the operator reads the state.
  console.log(JSON.stringify(r, null, 2));
  assert.equal(r.security.secretLeakDetected, false);
  assert.ok(['SUCCESS', 'TARGET_NOT_PRESENT', 'BLOCKED_PERMISSION', 'BLOCKED_PROVIDER', 'BLOCKED_SEMANTIC_VALIDATION', 'BLOCKED_AUTH_CONFIGURATION'].includes(r.state));
});
