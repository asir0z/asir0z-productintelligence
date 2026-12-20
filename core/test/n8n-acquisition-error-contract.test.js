import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';

// Contract test for the n8n error path: when pi-core cannot produce a report
// (422 NO_REUSABLE_CAPTURE and the other acquisition error codes), the
// Product Intelligence sub-workflow returns { success: false, error: { code } }
// instead of throwing, and the Telegram wrapper turns that — or an unexpected
// sub-workflow failure — into a Turkish reply instead of going silent. Drives
// the real HTTP boundary over loopback (no fixture, no APIFY_TOKEN, so no
// network) and runs the workflows' own IF expressions and Code-node sources.
const HERE = dirname(fileURLToPath(import.meta.url));
const load = (file) => JSON.parse(readFileSync(join(HERE, '..', '..', 'workflows', file), 'utf8'));
const pi = load('Product_Intelligence.json');
const tg = load('Telegram_Product_Report.json');
const node = (wf, name) => wf.nodes.find((n) => n.name === name);
const next = (wf, name) => wf.connections[name].main.map((group) => group.map((c) => c.node));

async function withServer(options, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-n8n-error-'));
  const server = createServer({ dbPath: join(dir, 'test.db'), allowNewRun: false, apifyToken: null, eventSink: () => {}, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

async function postReport(base, body) {
  const res = await fetch(`${base}/v1/amazon/report`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
}

// Evaluates an IF node's single boolean condition (n8n `={{ }}` syntax).
function ifCondition(wf, name, $json) {
  const expr = node(wf, name).parameters.conditions.conditions[0].leftValue;
  return new Function('$json', `return (${expr.replace(/^=\{\{/, '').replace(/\}\}$/, '')});`)($json);
}

// Executes a Code node's own source with $input / $() stubbed.
async function runCode(wf, name, input, nodes) {
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const $ = (n) => ({ first: () => ({ json: nodes[n] }) });
  const $input = { first: () => ({ json: input }) };
  const [out] = await new AsyncFunction('$input', '$', node(wf, name).parameters.jsCode)($input, $);
  return out.json;
}

const CONFIG = { amazon_url: 'https://www.amazon.com/dp/B0SAMPLE01', asin: 'B0SAMPLE01', chat_id: 100000001, maxReviews: 20 };
const REQUEST = { amazon_url: CONFIG.amazon_url, asin: CONFIG.asin, chat_id: CONFIG.chat_id, brand_context: '' };

test('workflow wiring: Core business errors are routed, not thrown; Telegram has an error reply branch', () => {
  const acq = node(pi, 'PI Core: Acquire & Analyze');
  assert.equal(acq.parameters.options.response.response.neverError, true);
  assert.deepEqual(next(pi, 'PI Core: Acquire & Analyze'), [['PI Core: Report Ready?']]);
  assert.deepEqual(next(pi, 'PI Core: Report Ready?'), [['PI Core: Render Report'], ['PI Core: Report Failed']]);

  const run = node(tg, 'Run Product Intelligence');
  assert.equal(run.onError, 'continueErrorOutput');
  assert.deepEqual(next(tg, 'Run Product Intelligence'), [['Report Ready?'], ['Build Report Error Message']]);
  assert.deepEqual(next(tg, 'Report Ready?'), [['Send PDF Report'], ['Build Report Error Message']]);
  assert.deepEqual(next(tg, 'Build Report Error Message'), [['Send Report Error']]);

  const sendErr = node(tg, 'Send Report Error');
  assert.equal(sendErr.type, 'n8n-nodes-base.telegram');
  assert.equal(sendErr.parameters.chatId, '={{ $json.chat_id }}');
  assert.equal(sendErr.parameters.text, '={{ $json.text }}');
  assert.deepEqual(sendErr.credentials, node(tg, 'Send PDF Report').credentials);
  assert.equal(sendErr.parameters.operation, undefined, 'a plain text message, never a document');
});

test('NO_REUSABLE_CAPTURE: real 422 from pi-core becomes success:false and a Turkish reply, no raw Core text', async () => {
  await withServer({}, async (base) => {
    const { status, json } = await postReport(base, { input: CONFIG.amazon_url, maxReviews: 20, requestId: 'err-1' });
    assert.equal(status, 422);
    assert.equal(json.error.code, 'NO_REUSABLE_CAPTURE');

    assert.equal(ifCondition(pi, 'PI Core: Report Ready?', json), false);
    const failed = await runCode(pi, 'PI Core: Report Failed', json, { Config: CONFIG });
    assert.deepEqual(failed, {
      success: false,
      error: { code: 'NO_REUSABLE_CAPTURE', runId: json.runId },
      requested_asin: 'B0SAMPLE01',
      chat_id: 100000001,
    });
    assert.equal('delivery_summary' in failed, false, 'no report identity is fabricated');

    assert.equal(ifCondition(tg, 'Report Ready?', failed), false);
    const reply = await runCode(tg, 'Build Report Error Message', failed, { 'Prepare Workflow Input': REQUEST });
    assert.equal(reply.chat_id, 100000001);
    assert.equal(reply.error_code, 'NO_REUSABLE_CAPTURE');
    assert.match(reply.text, /^Rapor oluşturulamadı\. ⚠️\n\n/);
    assert.match(reply.text, /kayıtlı ürün verisi yok \(ASIN: B0SAMPLE01\)/);
    assert.match(reply.text, /Yeni veri toplama şu anda kapalı/);
    assert.ok(!reply.text.includes(json.error.message), 'Core English message must not leak');
    assert.doesNotMatch(reply.text, /APIFY|apify|token|runId|NO_REUSABLE_CAPTURE/);
    assert.ok([...reply.text].length <= 4096, 'Telegram sendMessage text limit');
  });
});

test('STALE_CAPTURE: real 422 from pi-core becomes its own Turkish reply, without run id, timestamps, details or token', async () => {
  // pi-core's Apify source runs on the global fetch: stub only the Apify API
  // with a run that holds this product but is years old (default 24h TTL).
  const STALE_RUN = { id: 'run-stale-1', status: 'SUCCEEDED', defaultDatasetId: 'ds-stale-1', startedAt: '2020-01-01T00:00:00.000Z', finishedAt: '2020-01-01T00:05:00.000Z' };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const u = String(url);
    if (!u.startsWith('https://api.apify.com/')) return realFetch(url, options);
    if (u.includes('run-sync')) throw new Error('a new Apify run must never be started here');
    const json = u.includes('/runs?') ? { data: { items: [STALE_RUN] } } : [{ asin: 'B0SAMPLE01', title: 'Stale stored capture' }];
    return { status: 200, ok: true, json: async () => json };
  };
  try {
    await withServer({ apifyToken: 'tg-secret-token' }, async (base) => {
      const { status, json } = await postReport(base, { input: CONFIG.amazon_url, maxReviews: 20, requestId: 'stale-1' });
      assert.equal(status, 422);
      assert.equal(json.error.code, 'STALE_CAPTURE');
      assert.equal(json.error.details.runId, 'run-stale-1');

      assert.equal(ifCondition(pi, 'PI Core: Report Ready?', json), false);
      const failed = await runCode(pi, 'PI Core: Report Failed', json, { Config: CONFIG });
      assert.deepEqual(failed, {
        success: false,
        error: { code: 'STALE_CAPTURE', runId: json.runId },
        requested_asin: 'B0SAMPLE01',
        chat_id: 100000001,
      });

      assert.equal(ifCondition(tg, 'Report Ready?', failed), false);
      const reply = await runCode(tg, 'Build Report Error Message', failed, { 'Prepare Workflow Input': REQUEST });
      assert.equal(reply.chat_id, 100000001);
      assert.equal(reply.error_code, 'STALE_CAPTURE');
      assert.equal(
        reply.text,
        'Rapor oluşturulamadı. ⚠️\n\n' +
          'Bu ürün için kayıtlı ürün verisi güncelliğini yitirmiş (ASIN: B0SAMPLE01). ' +
          'Yeni veri toplama şu anda kapalı olduğu için güncel olmayan veriyle rapor oluşturulmadı.'
      );
      for (const secret of [json.runId, 'run-stale-1', 'ds-stale-1', '2020', 'tg-secret-token', json.error.message, 'STALE_CAPTURE', 'ttl', 'apify']) {
        assert.ok(!reply.text.toLowerCase().includes(String(secret).toLowerCase()), `reply must not contain ${secret}`);
      }
    });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('success path is unchanged: a fixture report passes the gate and still reaches Send PDF Report', async () => {
  const fixture = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
  await withServer({ fixturePath: fixture }, async (base) => {
    const { status, json } = await postReport(base, { input: 'https://www.amazon.com/dp/B0FIXTURE1', requestId: 'ok-1' });
    assert.equal(status, 200);
    assert.equal(ifCondition(pi, 'PI Core: Report Ready?', json), true);
    assert.equal(ifCondition(tg, 'Report Ready?', { success: true, delivery_summary: json.deliverySummary }), true);
  });
});

test('invalid input from Core (400 INVALID_INPUT) gets its own reply', async () => {
  await withServer({}, async (base) => {
    const { status, json } = await postReport(base, { input: 'not-an-amazon-product' });
    assert.equal(status, 400);
    assert.equal(ifCondition(pi, 'PI Core: Report Ready?', json), false);
    const failed = await runCode(pi, 'PI Core: Report Failed', json, { Config: { ...CONFIG, asin: null } });
    const reply = await runCode(tg, 'Build Report Error Message', failed, { 'Prepare Workflow Input': { ...REQUEST, asin: null } });
    assert.equal(reply.error_code, json.error.code);
    assert.ok(!reply.text.includes(json.error.message));
    assert.doesNotMatch(reply.text, /ASIN: null|undefined/);
  });
});

test('unexpected sub-workflow failure (error output) yields a generic reply without leaking the internal error', async () => {
  for (const errorItem of [
    { error: 'connect ECONNREFUSED 172.18.0.5:8890' },
    { error: { message: 'Gotenberg returned 503', description: 'internal detail' } },
    {},
  ]) {
    const reply = await runCode(tg, 'Build Report Error Message', errorItem, { 'Prepare Workflow Input': REQUEST });
    assert.equal(reply.error_code, 'DELIVERY_FAILED');
    assert.equal(reply.chat_id, 100000001);
    assert.match(reply.text, /beklenmeyen bir hata oluştu \(ASIN: B0SAMPLE01\)/);
    assert.doesNotMatch(reply.text, /ECONNREFUSED|Gotenberg|internal detail|503/);
  }
});

test('every pi-core acquisition error code maps to a distinct Turkish reply; unknown codes fall back safely', async () => {
  const codes = ['NO_REUSABLE_CAPTURE', 'STALE_CAPTURE', 'INVALID_INPUT', 'UNSUPPORTED_MARKETPLACE', 'RATE_LIMITED', 'AUTH_REQUIRED', 'ACQUISITION_FAILED', 'PAYLOAD_INVALID', 'PARTIAL_DATA'];
  const texts = new Set();
  for (const code of codes) {
    const reply = await runCode(tg, 'Build Report Error Message', { success: false, error: { code }, requested_asin: 'B0SAMPLE01' }, { 'Prepare Workflow Input': REQUEST });
    assert.equal(reply.error_code, code);
    assert.ok(!reply.text.includes(code), `${code} must not appear verbatim`);
    texts.add(reply.text);
  }
  assert.equal(texts.size, codes.length);
  const unknown = await runCode(tg, 'Build Report Error Message', { success: false, error: { code: 'SOMETHING_NEW' } }, { 'Prepare Workflow Input': REQUEST });
  assert.match(unknown.text, /beklenmeyen bir hata oluştu/);
});
