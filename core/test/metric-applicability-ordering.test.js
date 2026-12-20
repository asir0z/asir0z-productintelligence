// Phase 4 / Step 8: REGISTERED != APPLICABLE, and SAME EVIDENCE = SAME ORDER.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { importOperationalFile } from '../src/application/import-operational-file.js';
import { importStorefrontFunnelFile } from '../src/application/import-storefront-funnel-file.js';
import { OPERATIONAL_METRIC_KEYS } from '../src/analysis/deterministic-analyzer.js';
import { STOREFRONT_FUNNEL_METRIC_KEYS } from '../src/analysis/storefront-funnel-analyzer.js';
import { isMetricApplicable, applicableMetrics } from '../src/domain/metric-applicability.js';
import { getAllMetricDefinitions, getMetricDefinition } from '../src/domain/metric-registry.js';
import { createMetric } from '../src/domain/metric.js';
import { initDb } from '../src/persistence/db.js';
import { decisionItemsOf } from './helpers/decision-evidence-delta.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const OPS = join(HERE, 'fixtures', 'operational');
const FUNNEL = join(HERE, 'fixtures', 'funnel');
const OPTIONAL = [...OPERATIONAL_METRIC_KEYS, ...STOREFRONT_FUNNEL_METRIC_KEYS];
const silent = () => {};

async function withDb(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-applicability-'));
  try {
    return await fn(join(dir, 'a.db'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Baseline public analysis, optional local imports, then normal REUSE.
async function analyze(dbPath, { operational = null, funnel = null } = {}) {
  assert.equal((await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: RAW_FIXTURE, requestSource: 'test', dbPath, eventSink: silent })).ok, true);
  if (operational) assert.equal(importOperationalFile({ filePath: join(OPS, operational), source: 'seller-a', mappingPath: join(OPS, 'mapping.json'), dbPath }).status, 'SUCCESS');
  if (funnel) assert.equal(importStorefrontFunnelFile({ filePath: join(FUNNEL, funnel), source: 'store-a', mappingPath: join(FUNNEL, 'mapping.json'), dbPath }).status, 'SUCCESS');
  const run = await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent });
  assert.equal(run.ok, true);
  assert.equal(run.deliveryContract.execution.telemetry.acquisitionAttempted, 0);
  assert.equal(run.deliveryContract.execution.telemetry.modelAttempted, 0);
  return run.deliveryContract;
}

const keysOf = (c) => c.intelligence.metrics.map((m) => m.key);
const has = (c, keys) => keys.filter((k) => keysOf(c).includes(k) || c.limitations.unavailableMetrics.includes(k));
const metricOf = (c, key) => c.intelligence.metrics.find((m) => m.key === key);

// ------------------------------------------------------------- applicability

test('registry: exactly the 13 optional first-party metrics carry an evidence family', () => {
  const families = Object.fromEntries(getAllMetricDefinitions().filter((d) => d.evidenceFamily).map((d) => [d.key, d.evidenceFamily]));
  assert.deepEqual(Object.keys(families).sort(), [...OPTIONAL].sort());
  for (const k of OPERATIONAL_METRIC_KEYS) assert.equal(families[k], 'operational_sales');
  for (const k of STOREFRONT_FUNNEL_METRIC_KEYS) assert.equal(families[k], 'storefront_funnel');
  assert.equal(getMetricDefinition('review_volume').evidenceFamily, null, 'core metrics have no family');
});

test('predicate: core metrics always apply; family metrics apply only with family evidence', () => {
  const core = createMetric({ key: 'review_volume', state: 'UNAVAILABLE', reason: 'none' });
  const naFamily = createMetric({ key: 'units_sold', state: 'UNAVAILABLE', reason: 'no operational_sales evidence captured' });
  const unknownFamily = createMetric({ key: 'return_rate', state: 'UNAVAILABLE', reason: 'missing returns', evidenceIds: ['op1'] });
  const zeroFamily = createMetric({ key: 'purchase_count', state: 'AVAILABLE', value: { count: 0 }, evidenceIds: ['sf1'] });
  assert.equal(isMetricApplicable(core), true);
  assert.equal(isMetricApplicable(naFamily), false);
  assert.equal(isMetricApplicable(unknownFamily), true);
  assert.equal(isMetricApplicable(zeroFamily), true);
  assert.deepEqual(applicableMetrics([core, naFamily, unknownFamily, zeroFamily]).map((m) => m.key), ['review_volume', 'return_rate', 'purchase_count']);
});

test('A. public only: optional families do not pollute completeness or unavailableMetrics', () => withDb(async (dbPath) => {
  const c = await analyze(dbPath);
  assert.equal(c.schemaVersion, '1.0');
  assert.equal(c.quality.dataCompleteness, '15/17');
  assert.deepEqual(has(c, OPTIONAL), []);
  // Genuinely missing CORE metrics stay visible.
  assert.deepEqual(c.limitations.unavailableMetrics, ['distribution_count_coverage', 'evidence_confidence']);
  assert.equal(c.quality.decisionSufficiency, 'PARTIAL', 'completeness != sufficiency');
}));

test('B. public + operational: operational applicable, storefront not', () => withDb(async (dbPath) => {
  const c = await analyze(dbPath, { operational: 'golden-six-months.json' });
  assert.equal(c.quality.dataCompleteness, '18/20');
  assert.deepEqual(has(c, OPERATIONAL_METRIC_KEYS), [...OPERATIONAL_METRIC_KEYS]);
  assert.deepEqual(has(c, STOREFRONT_FUNNEL_METRIC_KEYS), []);
}));

test('C. public + storefront: storefront applicable, operational not', () => withDb(async (dbPath) => {
  const c = await analyze(dbPath, { funnel: 'golden-six-months.json' });
  assert.equal(c.quality.dataCompleteness, '25/27');
  assert.deepEqual(has(c, STOREFRONT_FUNNEL_METRIC_KEYS), [...STOREFRONT_FUNNEL_METRIC_KEYS]);
  assert.deepEqual(has(c, OPERATIONAL_METRIC_KEYS), []);
}));

test('D. public + operational + storefront: both families applicable', () => withDb(async (dbPath) => {
  const c = await analyze(dbPath, { operational: 'golden-six-months.json', funnel: 'golden-six-months.json' });
  assert.equal(c.quality.dataCompleteness, '28/30');
  assert.deepEqual(has(c, OPTIONAL).sort(), [...OPTIONAL].sort());
}));

test('E. partial storefront: applicable but missing funnel metrics stay visible with reasons', () => withDb(async (dbPath) => {
  const c = await analyze(dbPath, { funnel: 'partial-funnel.json' });
  assert.equal(metricOf(c, 'view_to_cart_rate').state, 'AVAILABLE');
  const missing = ['storefront_impressions', 'storefront_sessions', 'checkout_start_count', 'purchase_count', 'cart_to_checkout_rate', 'checkout_to_purchase_rate', 'session_to_purchase_rate'];
  for (const key of missing) {
    assert.ok(c.limitations.unavailableMetrics.includes(key), key);
    assert.ok(metricOf(c, key).reason, `${key} carries a reason`);
  }
  assert.equal(c.quality.dataCompleteness, '18/27');
  assert.deepEqual(has(c, OPERATIONAL_METRIC_KEYS), []);
}));

test('observed zero != unknown != not applicable', () => withDb(async (dbPath) => {
  const zero = await analyze(dbPath, { funnel: 'zero-purchases.json' });
  assert.deepEqual([metricOf(zero, 'session_to_purchase_rate').state, metricOf(zero, 'session_to_purchase_rate').value.rate], ['AVAILABLE', 0]);
  assert.equal(metricOf(zero, 'return_rate'), undefined, 'operational not applicable');
  await withDb(async (other) => {
    const unknown = await analyze(other, { funnel: 'missing-sessions.json' });
    assert.equal(metricOf(unknown, 'session_to_purchase_rate').state, 'UNAVAILABLE');
    assert.match(metricOf(unknown, 'session_to_purchase_rate').reason, /^MISSING_DENOMINATOR/);
  });
}));

test('backward compatibility: a saved report persisted with non-applicable optional metrics is normalized on read', () => withDb(async (dbPath) => {
  await analyze(dbPath);
  // Simulate a report/analysis persisted before applicability (Step 4-7
  // behavior): every optional metric present as UNAVAILABLE without evidence.
  const legacy = [
    ...OPERATIONAL_METRIC_KEYS.map((key) => createMetric({ key, state: 'UNAVAILABLE', reason: 'no operational_sales evidence captured' })),
    ...STOREFRONT_FUNNEL_METRIC_KEYS.map((key) => createMetric({ key, state: 'UNAVAILABLE', reason: 'NO_FUNNEL_EVIDENCE: no storefront_funnel evidence captured' })),
  ];
  const db = initDb(dbPath);
  try {
    const report = db.prepare('SELECT id, analysis_id, report_json FROM reports ORDER BY rowid DESC LIMIT 1').get();
    const json = JSON.parse(report.report_json);
    json.metrics = [...json.metrics, ...legacy];
    json.summary.metricCount = json.metrics.length;
    db.prepare('UPDATE reports SET report_json = ? WHERE id = ?').run(JSON.stringify(json), report.id);
    const analysis = db.prepare('SELECT metrics_json FROM analyses WHERE id = ?').get(report.analysis_id);
    db.prepare('UPDATE analyses SET metrics_json = ? WHERE id = ?').run(JSON.stringify([...JSON.parse(analysis.metrics_json), ...legacy]), report.analysis_id);
    assert.equal(json.summary.metricCount, 30, 'legacy universe');
  } finally {
    db.close();
  }
  const c = (await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent })).deliveryContract;
  assert.equal(c.quality.dataCompleteness, '15/17');
  assert.deepEqual(has(c, OPTIONAL), []);
  assert.deepEqual(c.limitations.unavailableMetrics, ['distribution_count_coverage', 'evidence_confidence']);
}));

// ------------------------------------------------------------------ ordering

const order = (contract) => decisionItemsOf(contract).map((i) => `${i.priority}|${i.classification}|${i.messageKey}|${i.observation}`);
const ids = (contract) => decisionItemsOf(contract).map((i) => i.id);

test('SAME EVIDENCE = SAME DECISION ORDER across independent runs; random ids never decide rank', async () => {
  const runs = [];
  for (let i = 0; i < 4; i++) {
    runs.push(await withDb((dbPath) => analyze(dbPath, { operational: 'golden-six-months.json', funnel: 'golden-six-months.json' })));
  }
  const [first, ...rest] = runs;
  assert.equal(decisionItemsOf(first).length, 2);
  for (const r of rest) assert.deepEqual(order(r), order(first), 'array order is identical');
  // Ids are fresh UUIDs per synthesis, yet the order does not move.
  assert.equal(new Set(runs.map((r) => ids(r).join())).size, runs.length, 'ids differ across runs');
  // Equal priority (MEDIUM/MEDIUM): canonical classification order decides,
  // OPPORTUNITY before WEAKNESS — business priority is untouched.
  assert.deepEqual(decisionItemsOf(first).map((i) => [i.priority, i.classification]), [['MEDIUM', 'OPPORTUNITY'], ['MEDIUM', 'WEAKNESS']]);
  assert.equal(first.decisions.primaryDecision.classification, 'OPPORTUNITY');
});

test('public-only order is stable across independent runs too', async () => {
  const a = await withDb((dbPath) => analyze(dbPath));
  const b = await withDb((dbPath) => analyze(dbPath));
  assert.deepEqual(order(a), order(b));
  assert.notDeepEqual(ids(a), ids(b));
});
