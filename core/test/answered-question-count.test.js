import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';
import { normalizeAmazonPayload } from '../src/connectors/amazon/amazon-normalizer.js';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { createAmazonConnector } from '../src/connectors/amazon/amazon-connector.js';
import { createFixtureAmazonSource } from '../src/connectors/amazon/fixture-source.js';
import { inspectAmazonProduct } from '../src/application/inspect-amazon-product.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const SPARSE_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-sparse.json');

// The analyzer reads persisted evidence rows: { id, evidence_type,
// normalized_value } where normalized_value is a JSON string. Build them
// directly (mirrors rating-consistency.test.js) so each source contract case
// can be exercised without a fixture file.
function metricFor(answeredQuestions, { include = true } = {}) {
  const evidence = [];
  if (include) {
    evidence.push({
      id: 'e-aq',
      evidence_type: 'answered_questions',
      normalized_value: JSON.stringify(answeredQuestions),
      confidence: null,
    });
  }
  return analyzeListingSnapshot({ evidence }).metrics.find((m) => m.key === 'answered_question_count');
}

// --- source contract: absent / malformed / valid-zero / valid-positive ---

test('absent source field is UNAVAILABLE (absent), never a guessed zero', () => {
  const metric = metricFor(undefined, { include: false });
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /no answered_questions evidence captured/);
  assert.equal(metric.value, null);
  assert.deepEqual(metric.evidenceIds, []);
});

test('a present-but-null normalized value is UNAVAILABLE (malformed), distinct from absent', () => {
  const metric = metricFor(null);
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /present but not a non-negative integer/);
  assert.deepEqual(metric.evidenceIds, ['e-aq']);
});

test('a malformed string normalized value is UNAVAILABLE (malformed)', () => {
  const metric = metricFor('many');
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /present but not a non-negative integer/);
});

test('a negative integer is UNAVAILABLE (malformed), never treated as a real count', () => {
  const metric = metricFor(-3);
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /present but not a non-negative integer/);
});

test('a non-integer number is UNAVAILABLE (malformed) — the source contract is a whole count', () => {
  const metric = metricFor(3.5);
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /present but not a non-negative integer/);
});

test('a valid zero is AVAILABLE with an exact value of 0, not conflated with "unknown"', () => {
  const metric = metricFor(0);
  assert.equal(metric.state, 'AVAILABLE');
  assert.deepEqual(metric.value, { count: 0 });
  assert.equal(metric.unit, 'questions');
  assert.deepEqual(metric.evidenceIds, ['e-aq']);
});

test('a valid positive integer is AVAILABLE with the exact reported count', () => {
  const metric = metricFor(42);
  assert.equal(metric.state, 'AVAILABLE');
  assert.deepEqual(metric.value, { count: 42 });
});

test('method string names the version and disclaims quality/popularity/causation inference', () => {
  const metric = metricFor(7);
  assert.match(metric.method, /answered-question-count-v1/);
  assert.match(metric.method, /no quality\/popularity\/demand\/legitimacy\/causation inference/);
});

test('the metric is deterministic and reproducible for the same evidence', () => {
  const strip = ({ computedAt, ...rest }) => rest;
  assert.deepEqual(strip(metricFor(9)), strip(metricFor(9)));
});

// --- end-to-end wiring through real fixtures + persistence --------------

async function acquire(fixturePath, asin) {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'Demo Tenant' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'Demo Store' });
  const channelAccount = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const connector = createAmazonConnector({ source: createFixtureAmazonSource(fixturePath) });
  const result = await inspectAmazonProduct({
    input: asin,
    connector,
    repo,
    tenantId: tenant.id,
    channelAccountId: channelAccount.id,
  });
  db.close();
  return result;
}

test('full fixture (answeredQuestions: 3) surfaces an AVAILABLE count citing a real evidence id', async () => {
  const acquisition = await acquire(RAW_FIXTURE, 'B0FIXTURE1');
  const evidenceIds = new Set(acquisition.evidence.map((e) => e.id));
  const metric = analyzeListingSnapshot({ evidence: acquisition.evidence, snapshot: acquisition.snapshot }).metrics.find(
    (m) => m.key === 'answered_question_count'
  );
  assert.equal(metric.state, 'AVAILABLE');
  assert.deepEqual(metric.value, { count: 3 });
  assert.equal(metric.evidenceIds.length, 1);
  assert.ok(evidenceIds.has(metric.evidenceIds[0]));
});

test('sparse fixture (no answeredQuestions field) stays UNAVAILABLE (absent)', async () => {
  const acquisition = await acquire(SPARSE_FIXTURE, 'B0SPARSE01');
  const metric = analyzeListingSnapshot({ evidence: acquisition.evidence, snapshot: acquisition.snapshot }).metrics.find(
    (m) => m.key === 'answered_question_count'
  );
  assert.equal(metric.state, 'UNAVAILABLE');
  assert.match(metric.reason, /no answered_questions evidence captured/);
});

test('the normalizer emits no answered_questions row at all when the source omits the field', () => {
  const normalized = normalizeAmazonPayload({ title: 'x' }, { asin: 'B0DEMOASIN', canonicalUrl: null });
  assert.equal(
    normalized.evidence.find((e) => e.evidenceType === 'answered_questions'),
    undefined
  );
});

test('answered_question_count does not manufacture a finding — the count is observation only', async () => {
  const acquisition = await acquire(RAW_FIXTURE, 'B0FIXTURE1');
  const { findings } = analyzeListingSnapshot({ evidence: acquisition.evidence, snapshot: acquisition.snapshot });
  assert.ok(
    findings.every((f) => !/answered|question/i.test(`${f.findingType} ${f.claim}`)),
    'no finding should reference answered questions'
  );
});
