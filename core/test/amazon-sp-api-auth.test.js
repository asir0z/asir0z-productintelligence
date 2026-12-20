// Phase 5 / Step 3: Amazon SP-API config + LWA auth boundary. Offline only:
// every token exchange goes through a test-local fake transport; there is no
// real LWA or SP-API call, and no report request exists to make.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

import {
  AMAZON_SP_API_ENV, AMAZON_SP_API_ERROR_CODES, AmazonSpApiError, MARKETPLACE_REGION, SP_API_REGIONS,
  describeAmazonSpApiConfig, resolveAmazonSpApiConfig,
} from '../src/connectors/amazon-sp-api/config.js';
import {
  AmazonRequestContext, DEFAULT_TOKEN_TIMEOUT_MS, LWA_TOKEN_URL, TOKEN_EXPIRY_SKEW_MS, createAmazonAuth,
} from '../src/connectors/amazon-sp-api/auth.js';
import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { createExplicitAmazonIdentityResolver, importAmazonSalesAndTraffic } from '../src/application/import-amazon-sales-traffic.js';
import { bootstrapDefaultContext } from '../src/application/bootstrap-context.js';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src', 'connectors', 'amazon-sp-api');
const US = 'ATVPDKIKX0DER';

// Obvious fakes. None of these strings may ever appear in a safe surface.
const FAKE_CLIENT_ID = 'amzn1.application-oa2-client.FAKECLIENTID000';
const FAKE_CLIENT_SECRET = 'FAKE-CLIENT-SECRET-do-not-leak-1111';
const FAKE_REFRESH_TOKEN = 'Atzr|FAKE-REFRESH-TOKEN-do-not-leak-2222';
const FAKE_ACCESS_TOKEN = 'Atza|FAKE-ACCESS-TOKEN-do-not-leak-3333';
const SECRETS = [FAKE_CLIENT_SECRET, FAKE_REFRESH_TOKEN, FAKE_ACCESS_TOKEN];
// Distinctive substrings too, in case a value is partially echoed or encoded.
const SECRET_FRAGMENTS = [...SECRETS, 'do-not-leak', encodeURIComponent(FAKE_REFRESH_TOKEN), encodeURIComponent(FAKE_ACCESS_TOKEN)];

const fullEnv = (overrides = {}) => ({
  [AMAZON_SP_API_ENV.clientId]: FAKE_CLIENT_ID,
  [AMAZON_SP_API_ENV.clientSecret]: FAKE_CLIENT_SECRET,
  [AMAZON_SP_API_ENV.refreshToken]: FAKE_REFRESH_TOKEN,
  [AMAZON_SP_API_ENV.accountRef]: 'acct-opaque-7',
  [AMAZON_SP_API_ENV.marketplaceId]: US,
  ...overrides,
});

function resolvedConfig(overrides) {
  const result = resolveAmazonSpApiConfig({ env: fullEnv(overrides) });
  assert.equal(result.ok, true);
  return result.config;
}

const tokenBody = (extra = {}) => JSON.stringify({ access_token: FAKE_ACCESS_TOKEN, refresh_token: FAKE_REFRESH_TOKEN, token_type: 'bearer', expires_in: 3600, ...extra });

// Fake LWA endpoint: records every call, answers from a queue (last repeats).
function fakeTransport(...responses) {
  const calls = [];
  const transport = async (request) => {
    calls.push(request);
    const next = responses.length > 1 ? responses.shift() : responses[0];
    if (typeof next === 'function') return next(request);
    return next;
  };
  return { transport, calls };
}

function fakeClock(start = Date.parse('2026-10-08T12:00:00.000Z')) {
  let now = start;
  return { clock: () => now, advance: (ms) => { now += ms; } };
}

// Every way a consumer could surface an error.
function errorSurfaces(err) {
  return [
    String(err), err.message, err.stack ?? '', JSON.stringify(err), inspect(err, { depth: 10, showHidden: true }),
    JSON.stringify({ ok: false, error: err }),
  ].join('\n');
}

function assertNoSecrets(text, label) {
  for (const s of SECRET_FRAGMENTS) assert.ok(!text.includes(s), `${label}: leaked ${s}`);
}

async function captureConsole(fn) {
  const lines = [];
  const original = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };
  for (const k of Object.keys(original)) console[k] = (...args) => lines.push(args.map((a) => (typeof a === 'string' ? a : inspect(a))).join(' '));
  try {
    await fn();
  } finally {
    Object.assign(console, original);
  }
  return lines.join('\n');
}

async function rejection(promise) {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  assert.fail('expected rejection');
}

// ------------------------------------------------------------------ config

test('config: secrets resolve from the environment into a redacted credentials object', () => {
  const config = resolvedConfig();
  assert.equal(config.accountRef, 'acct-opaque-7');
  assert.equal(config.marketplaceId, US);
  assert.equal(config.region, 'NA');
  assert.equal(config.endpoint, 'https://sellingpartnerapi-na.amazon.com');
  assert.ok(Object.isFrozen(config));
  const surfaces = [JSON.stringify(config), inspect(config, { depth: 10, showHidden: true }), String(config.credentials), Object.keys(config.credentials).join(','), JSON.stringify(Object.entries(config.credentials))];
  for (const s of surfaces) {
    assertNoSecrets(s, 'config surface');
    assert.ok(!s.includes(FAKE_CLIENT_ID), 'client id is treated as secret too');
  }
  assert.ok(JSON.stringify(config).includes('[REDACTED_AMAZON_SP_API_CREDENTIALS]'));
});

test('config: missing fields reported by NAME only, before any network', async () => {
  const result = resolveAmazonSpApiConfig({ env: { [AMAZON_SP_API_ENV.clientSecret]: FAKE_CLIENT_SECRET, [AMAZON_SP_API_ENV.marketplaceId]: US } });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'AMAZON_CONFIG_MISSING');
  assert.deepEqual(result.error.details.missing, ['clientId', 'refreshToken', 'accountRef']);
  assertNoSecrets(errorSurfaces(result.error), 'missing config');

  // Empty strings count as missing.
  const empty = resolveAmazonSpApiConfig({ env: fullEnv({ [AMAZON_SP_API_ENV.refreshToken]: '' }) });
  assert.deepEqual(empty.error.details.missing, ['refreshToken']);

  // No config -> the auth boundary refuses before touching the transport.
  const { transport, calls } = fakeTransport({ status: 200, text: tokenBody() });
  const auth = createAmazonAuth({ transport });
  const err = await rejection(auth.getRequestContext(undefined));
  assert.equal(err.code, 'AUTH_REQUIRED');
  const forged = await rejection(auth.getRequestContext({ credentials: { clientSecret: FAKE_CLIENT_SECRET } }));
  assert.equal(forged.code, 'AUTH_REQUIRED', 'only a real credentials object is accepted');
  assert.equal(calls.length, 0);
});

test('config: invalid values reported by NAME only; secrets never come from arguments', () => {
  const bad = resolveAmazonSpApiConfig({ env: fullEnv({
    [AMAZON_SP_API_ENV.clientSecret]: `${FAKE_CLIENT_SECRET} with space`,
    [AMAZON_SP_API_ENV.accountRef]: 'seller@example.com',
    [AMAZON_SP_API_ENV.marketplaceId]: 'B0FIXTURE1',
  }) });
  assert.equal(bad.error.code, 'AMAZON_CONFIG_INVALID');
  assert.deepEqual(bad.error.details.invalid, ['clientSecret', 'accountRef', 'marketplaceId']);
  assertNoSecrets(errorSurfaces(bad.error), 'invalid config');
  assert.ok(!errorSurfaces(bad.error).includes('seller@example.com'), 'no PII-shaped value echoed');

  // Secret-shaped arguments are ignored: only the environment supplies secrets.
  const viaArgs = resolveAmazonSpApiConfig({ env: {}, clientSecret: FAKE_CLIENT_SECRET, refreshToken: FAKE_REFRESH_TOKEN, accountRef: 'a1', marketplaceId: US });
  assert.equal(viaArgs.ok, false);
  assert.deepEqual(viaArgs.error.details.missing, ['clientId', 'clientSecret', 'refreshToken']);
});

test('config: marketplace is explicit and pinned to its official region; wrong region rejected', () => {
  // The official table: 4 NA, 16 EU, 3 FE marketplaces.
  const counts = Object.values(MARKETPLACE_REGION).reduce((acc, r) => ({ ...acc, [r]: (acc[r] ?? 0) + 1 }), {});
  assert.deepEqual(counts, { NA: 4, EU: 16, FE: 3 });
  assert.deepEqual(Object.fromEntries(Object.entries(SP_API_REGIONS).map(([k, v]) => [k, v.endpoint])), {
    NA: 'https://sellingpartnerapi-na.amazon.com',
    EU: 'https://sellingpartnerapi-eu.amazon.com',
    FE: 'https://sellingpartnerapi-fe.amazon.com',
  });

  const uk = resolveAmazonSpApiConfig({ env: fullEnv(), marketplaceId: 'A1F83G8C2ARO7P' });
  assert.equal(uk.config.endpoint, 'https://sellingpartnerapi-eu.amazon.com');
  const jp = resolveAmazonSpApiConfig({ env: fullEnv(), marketplaceId: 'A1VC38T7YXB528', region: 'FE' });
  assert.equal(jp.config.endpoint, 'https://sellingpartnerapi-fe.amazon.com');

  const mismatch = resolveAmazonSpApiConfig({ env: fullEnv(), region: 'EU' });
  assert.equal(mismatch.error.code, 'AMAZON_CONFIG_INVALID');
  assert.deepEqual(mismatch.error.details.invalid, ['region']);
  assert.deepEqual(resolveAmazonSpApiConfig({ env: fullEnv(), region: 'XX' }).error.details.invalid, ['region']);

  // Never inferred: no marketplace -> missing, even with an ASIN-ish account context.
  const none = resolveAmazonSpApiConfig({ env: fullEnv({ [AMAZON_SP_API_ENV.marketplaceId]: undefined }) });
  assert.deepEqual(none.error.details.missing, ['marketplaceId']);
});

test('config introspection exposes booleans for secrets, never values', () => {
  const described = describeAmazonSpApiConfig({ env: fullEnv() });
  assert.deepEqual(described, { clientIdConfigured: true, clientSecretConfigured: true, refreshTokenConfigured: true, accountRef: 'acct-opaque-7', marketplaceId: US });
  assert.ok(!JSON.stringify(described).includes(FAKE_CLIENT_ID));
  assertNoSecrets(JSON.stringify(described), 'describe');
  assert.deepEqual(describeAmazonSpApiConfig({ env: {} }), { clientIdConfigured: false, clientSecretConfigured: false, refreshTokenConfigured: false, accountRef: null, marketplaceId: null });
});

test('error vocabulary is closed', () => {
  assert.deepEqual([...AMAZON_SP_API_ERROR_CODES], [
    'AMAZON_CONFIG_MISSING', 'AMAZON_CONFIG_INVALID', 'AUTH_REQUIRED', 'PERMISSION_DENIED', 'RATE_LIMITED', 'PROVIDER_UNAVAILABLE', 'INVALID_PROVIDER_RESPONSE',
    'INVALID_REQUEST', 'REPORT_PENDING', 'REPORT_CANCELLED', 'REPORT_FATAL',
  ]);
  assert.throws(() => new AmazonSpApiError('SOMETHING_ELSE', 'x'), /Unknown AmazonSpApiError code/);
});

// --------------------------------------------------------- token exchange

test('LWA request is exactly the current official refresh_token grant', async () => {
  const { transport, calls } = fakeTransport({ status: 200, text: tokenBody() });
  const auth = createAmazonAuth({ transport });
  await auth.getRequestContext(resolvedConfig());
  assert.equal(calls.length, 1);
  const [req] = calls;
  assert.equal(req.url, LWA_TOKEN_URL);
  assert.equal(req.url, 'https://api.amazon.com/auth/o2/token');
  assert.equal(req.method, 'POST');
  assert.deepEqual(req.headers, { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' });
  const form = new URLSearchParams(req.body);
  assert.deepEqual([...form.keys()], ['grant_type', 'refresh_token', 'client_id', 'client_secret']);
  assert.equal(form.get('grant_type'), 'refresh_token');
  assert.equal(form.get('refresh_token'), FAKE_REFRESH_TOKEN);
  assert.equal(form.get('client_id'), FAKE_CLIENT_ID);
  assert.equal(form.get('client_secret'), FAKE_CLIENT_SECRET);
  assert.equal(form.has('scope'), false, 'scope must not accompany refresh_token');
  assert.ok(req.signal instanceof AbortSignal, 'bounded by an abort signal');
  assert.equal(DEFAULT_TOKEN_TIMEOUT_MS, 10_000);
});

test('authenticated request context: official headers, token not enumerable or serializable', async () => {
  const { clock } = fakeClock();
  const { transport } = fakeTransport({ status: 200, text: tokenBody({ scope: 'harmless-extra' }) });
  const auth = createAmazonAuth({ transport, clock });
  const ctx = await auth.getRequestContext(resolvedConfig());
  assert.ok(ctx instanceof AmazonRequestContext);
  assert.deepEqual(Object.keys(ctx).sort(), ['accountRef', 'endpoint', 'expiresAt', 'marketplaceId', 'region']);
  assert.equal(ctx.expiresAt, '2026-10-08T13:00:00.000Z');
  for (const s of [JSON.stringify(ctx), inspect(ctx, { depth: 10, showHidden: true }), String(ctx), JSON.stringify(Object.entries(ctx))]) {
    assertNoSecrets(s, 'context surface');
  }
  assert.ok(JSON.stringify(ctx).includes('"accessToken":"[REDACTED]"'));

  const headers = ctx.requestHeaders(new Date('2026-10-08T12:00:05.123Z'));
  assert.deepEqual(Object.keys(headers).sort(), ['user-agent', 'x-amz-access-token', 'x-amz-date'], 'host is runtime-managed (derived from the endpoint URL)');
  assert.equal(headers['x-amz-access-token'], FAKE_ACCESS_TOKEN);
  assert.equal(headers['x-amz-date'], '20261008T120005Z');
  assert.match(headers['user-agent'], /^Lagrange-ProductIntelligence\/[\d.]+ \(Language=JavaScript; Platform=Node\.js\)$/);
  assert.equal(Object.keys(headers).some((h) => h.toLowerCase() === 'authorization'), false, 'no SigV4 Authorization header');
});

test('token response validation rejects missing/empty/invalid tokens and expiries', async () => {
  const bad = [
    'not json',
    '',
    JSON.stringify({ token_type: 'bearer', expires_in: 3600 }),
    JSON.stringify({ access_token: '', token_type: 'bearer', expires_in: 3600 }),
    JSON.stringify({ access_token: 'has space', token_type: 'bearer', expires_in: 3600 }),
    JSON.stringify({ access_token: 'x'.repeat(2049), token_type: 'bearer', expires_in: 3600 }),
    tokenBody({ token_type: 'mac' }),
    tokenBody({ expires_in: 0 }),
    tokenBody({ expires_in: -5 }),
    tokenBody({ expires_in: '3600' }),
    tokenBody({ expires_in: 1.5 }),
    tokenBody({ expires_in: 86_401 }),
    JSON.stringify([FAKE_ACCESS_TOKEN]),
  ];
  for (const text of bad) {
    const { transport } = fakeTransport({ status: 200, text });
    const auth = createAmazonAuth({ transport });
    const err = await rejection(auth.getRequestContext(resolvedConfig()));
    assert.equal(err.code, 'INVALID_PROVIDER_RESPONSE', text.slice(0, 60));
    assertNoSecrets(errorSurfaces(err), 'malformed response');
    assert.deepEqual(auth.telemetry(), { authAttempted: 1, authSucceeded: 0, authFailed: 1, authCacheReused: 0 });
  }
  // Transport returning nonsense (no status) is also a provider response problem.
  const { transport } = fakeTransport({ text: tokenBody() });
  assert.equal((await rejection(createAmazonAuth({ transport }).getRequestContext(resolvedConfig()))).code, 'INVALID_PROVIDER_RESPONSE');
});

// ------------------------------------------------------------- lifecycle

test('cache: one exchange, reuse before expiry, refresh inside skew and after expiry', async () => {
  assert.equal(TOKEN_EXPIRY_SKEW_MS, 60_000);
  const { clock, advance } = fakeClock();
  const { transport, calls } = fakeTransport({ status: 200, text: tokenBody() });
  const auth = createAmazonAuth({ transport, clock });
  const config = resolvedConfig();

  await auth.getRequestContext(config);
  assert.equal(calls.length, 1, '1. first request = one exchange');

  advance(3600_000 - 60_000 - 1); // 1 ms before the skew window
  await auth.getRequestContext(config);
  assert.equal(calls.length, 1, '2. before expiry = cache reuse');

  advance(1); // exactly expiry - skew: inside the safety window
  await auth.getRequestContext(config);
  assert.equal(calls.length, 2, '4. within safety skew = refresh');

  advance(3600_000 + 1); // well past the new token's expiry
  await auth.getRequestContext(config);
  assert.equal(calls.length, 3, '3. after expiry = new exchange');

  assert.deepEqual(auth.telemetry(), { authAttempted: 3, authSucceeded: 3, authFailed: 0, authCacheReused: 1 });

  // clear() drops the cache, like a process restart.
  auth.clear();
  await auth.getRequestContext(config);
  assert.equal(calls.length, 4);
});

test('cache is keyed per auth identity; a different refresh token never reuses another token', async () => {
  const { transport, calls } = fakeTransport({ status: 200, text: tokenBody() });
  const auth = createAmazonAuth({ transport, clock: fakeClock().clock });
  await auth.getRequestContext(resolvedConfig());
  await auth.getRequestContext(resolvedConfig({ [AMAZON_SP_API_ENV.refreshToken]: 'Atzr|OTHER-FAKE-do-not-leak' }));
  assert.equal(calls.length, 2);
  // Same identity, other marketplace/account context: the token is reused
  // (it belongs to the authorization), the context is rebuilt.
  const eu = await auth.getRequestContext(resolveAmazonSpApiConfig({ env: fullEnv(), marketplaceId: 'A1PA6795UKMFR9' }).config);
  assert.equal(calls.length, 2);
  assert.equal(eu.endpoint, 'https://sellingpartnerapi-eu.amazon.com');
});

test('single-flight: concurrent first requests share one exchange; a failure is not cached', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { transport, calls } = fakeTransport(async () => { await gate; return { status: 200, text: tokenBody() }; });
  const auth = createAmazonAuth({ transport, clock: fakeClock().clock });
  const config = resolvedConfig();
  const pending = [auth.getRequestContext(config), auth.getRequestContext(config), auth.getRequestContext(config)];
  release();
  const contexts = await Promise.all(pending);
  assert.equal(calls.length, 1);
  assert.equal(new Set(contexts.map((c) => c.requestHeaders()['x-amz-access-token'])).size, 1);

  const flaky = fakeTransport({ status: 503, text: '' }, { status: 200, text: tokenBody() });
  const auth2 = createAmazonAuth({ transport: flaky.transport, clock: fakeClock().clock });
  assert.equal((await rejection(auth2.getRequestContext(config))).code, 'PROVIDER_UNAVAILABLE');
  assert.equal(flaky.calls.length, 1, 'no automatic retry');
  await auth2.getRequestContext(config);
  assert.equal(flaky.calls.length, 2, 'next explicit call exchanges again');
});

// --------------------------------------------------------- safe failures

const FAILURES = [
  { name: 'HTTP 400 invalid_grant', response: { status: 400, text: JSON.stringify({ error: 'invalid_grant', error_description: `The request has an invalid grant parameter : refresh_token ${FAKE_REFRESH_TOKEN}` }) }, code: 'AUTH_REQUIRED', oauthError: 'invalid_grant' },
  { name: 'HTTP 400 invalid_request', response: { status: 400, text: JSON.stringify({ error: 'invalid_request', error_description: FAKE_CLIENT_SECRET }) }, code: 'AUTH_REQUIRED', oauthError: 'invalid_request' },
  { name: 'HTTP 400 unknown error code echoing a secret', response: { status: 400, text: JSON.stringify({ error: FAKE_CLIENT_SECRET }) }, code: 'AUTH_REQUIRED' },
  { name: 'HTTP 401 invalid_client', response: { status: 401, text: JSON.stringify({ error: 'invalid_client', error_description: `Client authentication failed for ${FAKE_CLIENT_SECRET}` }) }, code: 'AUTH_REQUIRED', oauthError: 'invalid_client' },
  { name: 'HTTP 401 no body', response: { status: 401, text: '' }, code: 'AUTH_REQUIRED' },
  { name: 'HTTP 403 unauthorized_client', response: { status: 403, text: JSON.stringify({ error: 'unauthorized_client' }) }, code: 'PERMISSION_DENIED', oauthError: 'unauthorized_client' },
  { name: 'HTTP 403 html', response: { status: 403, text: `<html>${FAKE_REFRESH_TOKEN}</html>` }, code: 'PERMISSION_DENIED' },
  { name: 'HTTP 429', response: { status: 429, text: `slow down ${FAKE_ACCESS_TOKEN}` }, code: 'RATE_LIMITED' },
  { name: 'HTTP 500', response: { status: 500, text: `<pre>${FAKE_REFRESH_TOKEN} ${FAKE_CLIENT_SECRET}</pre>` }, code: 'PROVIDER_UNAVAILABLE' },
  { name: 'HTTP 503 temporarily_unavailable', response: { status: 503, text: JSON.stringify({ error: 'temporarily_unavailable' }) }, code: 'PROVIDER_UNAVAILABLE', oauthError: 'temporarily_unavailable' },
  { name: 'HTTP 200 malformed', response: { status: 200, text: `{"access_token": "${FAKE_ACCESS_TOKEN}"` }, code: 'INVALID_PROVIDER_RESPONSE' },
  { name: 'HTTP 200 wrong shape echoing tokens', response: { status: 200, text: JSON.stringify({ access_token: FAKE_ACCESS_TOKEN, token_type: 'bearer', expires_in: 'soon', refresh_token: FAKE_REFRESH_TOKEN }) }, code: 'INVALID_PROVIDER_RESPONSE' },
  { name: 'network failure (DNS) whose message echoes the request', response: () => { throw Object.assign(new Error(`getaddrinfo ENOTFOUND api.amazon.com body=${FAKE_REFRESH_TOKEN}&client_secret=${FAKE_CLIENT_SECRET}`), { code: 'ENOTFOUND', cause: { body: FAKE_CLIENT_SECRET } }); }, code: 'PROVIDER_UNAVAILABLE', reason: 'NETWORK' },
  { name: 'connection reset', response: () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); }, code: 'PROVIDER_UNAVAILABLE', reason: 'NETWORK' },
];

for (const failure of FAILURES) {
  test(`safe failure: ${failure.name} -> ${failure.code}, no secret in any surface`, async () => {
    const { transport, calls } = fakeTransport(failure.response);
    const auth = createAmazonAuth({ transport, clock: fakeClock().clock });
    let err;
    const logged = await captureConsole(async () => {
      err = await rejection(auth.getRequestContext(resolvedConfig()));
      // A consumer logging the error the obvious ways.
      console.error(err);
      console.log(JSON.stringify(err));
      console.warn(`${err}`);
    });
    assert.ok(err instanceof AmazonSpApiError);
    assert.equal(err.code, failure.code);
    assert.equal(err.cause, undefined, 'no cause chain');
    const json = JSON.parse(JSON.stringify(err));
    assert.equal(json.provider, 'amazon-lwa');
    assert.equal(json.stack, undefined, 'no stack trace in the serialized consumer shape');
    if (failure.oauthError) assert.equal(json.oauthError, failure.oauthError);
    else assert.equal(json.oauthError, undefined, 'unknown provider error codes are never echoed');
    if (failure.reason) assert.equal(json.reason, failure.reason);
    const httpRejection = typeof failure.response === 'object' && failure.response.status !== 200;
    assert.deepEqual(Object.keys(json).sort(), ['code', 'message', 'name', 'provider', ...(failure.reason ? ['reason'] : []), ...(httpRejection ? ['status'] : []), ...(failure.oauthError ? ['oauthError'] : [])].sort());
    assertNoSecrets(errorSurfaces(err), failure.name);
    assertNoSecrets(logged, `${failure.name} (console)`);
    assert.ok(!logged.includes(FAKE_CLIENT_ID));
    assert.equal(calls.length, 1, 'exactly one attempt, no retries');
    assert.deepEqual(auth.telemetry(), { authAttempted: 1, authSucceeded: 0, authFailed: 1, authCacheReused: 0 });
  });
}

test('safe failure: token request timeout is bounded and aborts the transport', async () => {
  let aborted = false;
  const { transport } = fakeTransport((req) => new Promise(() => { req.signal.addEventListener('abort', () => { aborted = true; }); }));
  const auth = createAmazonAuth({ transport, timeoutMs: 5 });
  const err = await rejection(auth.getRequestContext(resolvedConfig()));
  assert.equal(err.code, 'PROVIDER_UNAVAILABLE');
  assert.equal(err.details.reason, 'TIMEOUT');
  assert.equal(aborted, true, 'the in-flight request is cancelled, not left running');
  assertNoSecrets(errorSurfaces(err), 'timeout');

  // A transport that honours the signal by rejecting maps the same way.
  const honouring = fakeTransport((req) => new Promise((_, reject) => { req.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))); }));
  const err2 = await rejection(createAmazonAuth({ transport: honouring.transport, timeoutMs: 5 }).getRequestContext(resolvedConfig()));
  assert.equal(err2.code, 'PROVIDER_UNAVAILABLE');
});

// ------------------------------------------------- product boundary / leaks

test('secrets and tokens never reach SQLite, evidence, sync_runs, analyses, provenance or delivery', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pi-amazon-auth-'));
  const dbPath = join(tmpDir, 'auth.db');
  const { transport, calls } = fakeTransport({ status: 200, text: tokenBody() });
  const auth = createAmazonAuth({ transport, clock: fakeClock().clock });
  try {
    const config = resolvedConfig();
    const ctx = await auth.getRequestContext(config);

    // A full fixture-backed provider flow with an authenticated context in
    // scope: import -> analysis -> delivery. Auth alone writes nothing.
    const db = initDb(dbPath);
    let imported;
    try {
      const repo = createRepository(db);
      const { channelAccount } = bootstrapDefaultContext(db, repo);
      const evidenceBefore = db.prepare('SELECT COUNT(*) AS n FROM evidence').get().n;
      assert.equal(evidenceBefore, 0, 'auth success creates no business evidence');
      const text = readFileSync(join(HERE, 'fixtures', 'amazon-sp-api', 'sales-traffic-2026-01-us.json'), 'utf8');
      const identityResolver = createExplicitAmazonIdentityResolver({ repo, channelAccountId: channelAccount.id, mapping: { [`${US}:B0FIXTURE1`]: 'B0FIXTURE1' } });
      imported = importAmazonSalesAndTraffic(JSON.parse(text), {
        accountRef: ctx.accountRef, marketplaceId: ctx.marketplaceId, reportId: '50001019999', reportDocumentId: 'amzn1.tortuga.4.na.50001019999',
        documentSha256: createHash('sha256').update(text).digest('hex'), fetchedAt: '2026-02-03T08:00:00.000Z',
      }, { db, repo, identityResolver });
    } finally {
      db.close();
    }
    const run = await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: join(HERE, 'fixtures', 'amazon', 'raw-product.json'), requestSource: 'test', dbPath, eventSink: () => {} });
    assert.equal(run.ok, true);
    const contract = run.deliveryContract;
    assert.equal(contract.schemaVersion, '1.0');
    for (const forbidden of ['accessToken', 'refreshToken', 'clientSecret', 'amazonAuth', 'lwa']) {
      assert.ok(!JSON.stringify(contract).includes(`"${forbidden}"`), `response carries no ${forbidden} field`);
    }

    // Every table, every column.
    const check = initDb(dbPath);
    let dump = '';
    try {
      const tables = check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
      for (const t of ['evidence', 'sync_runs', 'analyses']) assert.ok(tables.includes(t), t);
      for (const t of tables) dump += JSON.stringify(check.prepare(`SELECT * FROM "${t}"`).all());
    } finally {
      check.close();
    }
    const raw = readdirSync(tmpDir).map((f) => readFileSync(join(tmpDir, f)).toString('latin1')).join('');
    for (const [label, surface] of [['db rows', dump], ['db files', raw], ['delivery', JSON.stringify(contract)], ['import result / provenance', JSON.stringify(imported)]]) {
      assertNoSecrets(surface, label);
      assert.ok(!surface.includes(FAKE_CLIENT_ID), `${label}: client id`);
    }
    assert.equal(calls.length, 1);
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Step 3 source contains no report request, no SigV4, no persistence, no logging', () => {
  for (const file of ['auth.js', 'config.js']) {
    const code = readFileSync(join(SRC, file), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    for (const forbidden of [/createReport/i, /getReportDocument/i, /getReport\b/i, /GET_SALES_AND_TRAFFIC_REPORT/, /\/reports\//, /sellingpartnerapi-[a-z]+\.amazon\.com\/(?!\s*['`])/, /aws4|sigv4|signature/i, /authorization/i, /console\./, /persistence|sqlite|writeFile/i, /process\.env\.[A-Z_]+\s*=/]) {
      assert.ok(!forbidden.test(code), `${file}: ${forbidden}`);
    }
  }
});
