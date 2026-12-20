// Phase 4 / Step 7 golden: locally imported storefront funnel evidence flows
// through the real pipeline and narrows the handmade-look OPPORTUNITY gap
// without inventing feature attribution, preference lift, or causality.
//
//   BEFORE  public listing evidence only (fixture acquisition)
//   IMPORT  six monthly PRODUCT_PERIOD_FUNNEL rows via importStorefrontFunnelFile()
//   AFTER   normal REUSE — local re-analysis, no FORCE, no acquisition
// No direct evidence inserts, metric injection, or DecisionItem mutation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { importStorefrontFunnelFile } from '../src/application/import-storefront-funnel-file.js';
import { STOREFRONT_FUNNEL_METRIC_KEYS } from '../src/analysis/storefront-funnel-analyzer.js';
import { getProductCohortEligibility } from '../src/domain/segmentation.js';
import { initDb } from '../src/persistence/db.js';
import { decisionEvidenceDelta, decisionIdentity, decisionItemsOf, findDecision } from './helpers/decision-evidence-delta.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const FUNNEL = join(HERE, 'fixtures', 'funnel');
const GOLDEN = join(FUNNEL, 'golden-six-months.json');
const MAPPING = join(FUNNEL, 'mapping.json');
const SOURCE = 'storefront-golden';
const ASIN = 'B0FIXTURE1';
const UNAVAILABLE_GAP = 'Conversion, engagement, and preference-lift evidence are unavailable; the positive theme exists but its actual impact on buyer behavior is unproven.';

const silent = () => {};
const metricOf = (contract, key) => contract.intelligence.metrics.find((m) => m.key === key);
const handmadeOf = (contract) => decisionItemsOf(contract).find((i) => /theme "handmade look"/.test(i.observation));
const packagingOf = (contract) => decisionItemsOf(contract).find((i) => /theme "packaging"/.test(i.observation));

function withTempDb(fn) {
  return async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'pi-funnel-golden-'));
    try {
      await fn({ tmpDir, dbPath: join(tmpDir, 'golden.db') });
    } finally {
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  };
}

const analyzeFromFixture = (dbPath) => runProductIntelligence({ input: ASIN, fixturePath: RAW_FIXTURE, requestSource: 'test', dbPath, eventSink: silent });
// No fixture and no token: any acquisition attempt would fail the run.
const analyzeReuse = (dbPath) => runProductIntelligence({ input: ASIN, fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent });
const importFunnel = (dbPath, file = GOLDEN, source = SOURCE) =>
  importStorefrontFunnelFile({ filePath: file, source, mappingPath: MAPPING, dbPath });

function dbState(dbPath) {
  const db = initDb(dbPath);
  try {
    const n = (sql) => db.prepare(sql).get().n;
    return {
      syncRuns: n('SELECT COUNT(*) AS n FROM sync_runs'),
      analyses: n('SELECT COUNT(*) AS n FROM analyses'),
      funnelRows: db.prepare("SELECT id, source_reference, raw_value, sensitivity FROM evidence WHERE evidence_type = 'storefront_funnel' ORDER BY rowid").all(),
    };
  } finally {
    db.close();
  }
}

function causalClaims(contract) {
  let count = 0;
  JSON.stringify(contract, (key, value) => {
    if (key === 'causalClaimSupported' && value === true) count++;
    return value;
  });
  return count;
}

test('golden: funnel history narrows the handmade-look gap to unattributed behavior; packaging control gets no lift', withTempDb(async ({ tmpDir, dbPath }) => {
  // ---------------------------------------------------------------- BEFORE
  const before = (await analyzeFromFixture(dbPath)).deliveryContract;
  assert.equal(before.schemaVersion, '1.0');
  const baseline = dbState(dbPath);
  assert.equal(baseline.funnelRows.length, 0);
  // Funnel family is NOT APPLICABLE before import: omitted, not missing.
  for (const key of STOREFRONT_FUNNEL_METRIC_KEYS) assert.equal(metricOf(before, key), undefined, key);
  const handmadeBefore = handmadeOf(before);
  const packagingBefore = packagingOf(before);
  assert.equal(handmadeBefore.classification, 'OPPORTUNITY');
  assert.equal(handmadeBefore.priority, 'MEDIUM');
  assert.equal(handmadeBefore.confidence, 'MEDIUM');
  assert.equal(handmadeBefore.decisionSufficiency, 'PARTIAL');
  assert.deepEqual(handmadeBefore.verificationMetricKeys, ['customer_theme_coverage']);
  assert.deepEqual(handmadeBefore.sourceDomains, ['product', 'customer']);
  assert.deepEqual(handmadeBefore.knowledgeGaps, [UNAVAILABLE_GAP]);
  assert.equal(packagingBefore.classification, 'WEAKNESS');

  // ---------------------------------------------------------------- IMPORT
  const imported = importFunnel(dbPath);
  assert.equal(imported.status, 'SUCCESS');
  assert.equal(imported.telemetry.batchStatus, 'IMPORTED');
  assert.equal(imported.telemetry.recordsImported, 6);
  assert.equal(imported.telemetry.providerCalls, 0);
  const afterImport = dbState(dbPath);
  const funnelIds = afterImport.funnelRows.map((r) => r.id);
  assert.equal(funnelIds.length, 6);
  assert.equal(afterImport.analyses, baseline.analyses, 'import writes evidence only');

  // ----------------------------------------------------------------- AFTER
  const afterRun = await analyzeReuse(dbPath);
  assert.equal(afterRun.ok, true);
  const after = afterRun.deliveryContract;
  assert.equal(after.schemaVersion, '1.0');
  assert.equal(afterRun.acquisitionPlan.subject.reason, 'CACHE_REUSED');
  assert.equal(after.execution.telemetry.acquisitionAttempted, 0);
  assert.equal(after.execution.telemetry.modelAttempted, 0);
  const afterReuse = dbState(dbPath);
  assert.equal(afterReuse.syncRuns, baseline.syncRuns, 'no acquisition run');
  assert.equal(afterReuse.analyses, baseline.analyses + 1, 'funnel import invalidated the saved analysis: one local re-analysis');

  // Totals and ratio-of-sums, independently computed from the fixture.
  const history = JSON.parse(readFileSync(GOLDEN, 'utf8'));
  const sum = (m) => history.reduce((s, r) => s + r[m], 0);
  const totals = Object.fromEntries(['impressions', 'sessions', 'productViews', 'addToCart', 'checkoutStarts', 'purchases'].map((m) => [m, sum(m)]));
  assert.deepEqual(totals, { impressions: 81000, sessions: 6900, productViews: 5520, addToCart: 1145, checkoutStarts: 791, purchases: 571 });
  const counts = { storefront_impressions: 'impressions', storefront_sessions: 'sessions', product_view_count: 'productViews', add_to_cart_count: 'addToCart', checkout_start_count: 'checkoutStarts', purchase_count: 'purchases' };
  for (const [key, measure] of Object.entries(counts)) {
    const m = metricOf(after, key);
    assert.equal(m.state, 'AVAILABLE', key);
    assert.equal(m.value.count, totals[measure], key);
    assert.equal(m.value.periodCount, 6);
    assert.deepEqual(m.evidenceIds, funnelIds);
  }
  const rates = { view_to_cart_rate: ['addToCart', 'productViews'], cart_to_checkout_rate: ['checkoutStarts', 'addToCart'], checkout_to_purchase_rate: ['purchases', 'checkoutStarts'], session_to_purchase_rate: ['purchases', 'sessions'] };
  for (const [key, [num, den]] of Object.entries(rates)) {
    const m = metricOf(after, key);
    assert.equal(m.state, 'AVAILABLE', key);
    assert.equal(m.value.rate, totals[num] / totals[den], `${key} is a ratio of sums`);
    assert.deepEqual([m.value.numerator, m.value.denominator], [totals[num], totals[den]]);
  }
  const averageOfMonthly = history.reduce((s, r) => s + r.purchases / r.sessions, 0) / history.length;
  assert.notEqual(metricOf(after, 'session_to_purchase_rate').value.rate, averageOfMonthly, 'not an average of monthly rates');
  for (const forbidden of ['conversion_rate', 'engagement_score', 'preference_lift', 'impression_to_view_rate']) {
    assert.equal(metricOf(after, forbidden), undefined, `no ${forbidden}`);
  }

  // ---------------------------------------------------------- DECISION DELTA
  const handmadeAfter = findDecision(after, decisionIdentity(handmadeBefore));
  assert.ok(handmadeAfter, 'handmade-look decision matched by semantic identity');
  const delta = decisionEvidenceDelta(handmadeBefore, handmadeAfter);
  assert.equal(delta.beforeSufficiency, 'PARTIAL');
  assert.equal(delta.afterSufficiency, 'PARTIAL', 'observed behavior != sufficient decision');
  assert.equal(delta.sufficiencyLift, 'MATERIAL');
  assert.deepEqual(delta.addedMetricKeys, ['session_to_purchase_rate', 'view_to_cart_rate']);
  assert.deepEqual(delta.removedMetricKeys, []);
  assert.deepEqual(delta.addedSourceDomains, ['storefront']);
  assert.deepEqual(delta.addedEvidenceIds, funnelIds);
  assert.deepEqual(delta.narrowedKnowledgeGaps, [{ from: [UNAVAILABLE_GAP], to: handmadeAfter.knowledgeGaps }]);
  assert.equal(delta.confidenceChanged, false);
  assert.equal(delta.priorityChanged, false);
  assert.equal(delta.classificationChanged, false);
  assert.equal(delta.expectedOutcomeChanged, false);

  const [gap] = handmadeAfter.knowledgeGaps;
  assert.equal(handmadeAfter.knowledgeGaps.length, 1);
  assert.equal(gap,
    'Storefront funnel behavior is observed across imported periods (session-to-purchase rate 8.28% (571 purchases of 6900 sessions); view-to-cart rate 20.74% (1145 add-to-carts of 5520 product views)), '
    + 'but these aggregate outcomes are not attributed to this praised theme; whether it influences buyer behavior is unproven, and preference lift remains unmeasured.');
  // Attribution / causal / preference boundary.
  const decisionText = JSON.stringify(after.decisions);
  assert.ok(!/because (they|customers) (liked|loved)|caused|drives conversion|due to the handmade|preference lift (is|was) (observed|measured)/i.test(decisionText));
  assert.ok(handmadeAfter.nextBestInformation.some((s) => /experiment/.test(s) && /preference lift/.test(s)));
  assert.ok(!handmadeAfter.nextBestInformation.includes('acquire conversion or engagement metrics to validate whether emphasizing this attribute drives material business value'));
  assert.ok(!/\d/.test(handmadeAfter.expectedOutcome), 'expected outcome is not a forecast');

  // ---------------------------------------------------------------- CONTROL
  const packagingAfter = findDecision(after, decisionIdentity(packagingBefore));
  const control = decisionEvidenceDelta(packagingBefore, packagingAfter);
  assert.equal(control.sufficiencyLift, 'NONE', 'funnel evidence != all decisions improve');
  assert.deepEqual(control.addedMetricKeys, []);
  assert.deepEqual(control.addedEvidenceIds, []);
  assert.deepEqual(control.addedSourceDomains, []);
  assert.deepEqual(control.remainingKnowledgeGaps, packagingBefore.knowledgeGaps, 'operational/return gap untouched by funnel data');
  for (const item of decisionItemsOf(after)) {
    if (item === handmadeAfter) continue;
    assert.ok(!item.sourceDomains.includes('storefront'), decisionIdentity(item));
    assert.ok(!item.evidenceIds.some((id) => funnelIds.includes(id)));
  }
  assert.equal(decisionItemsOf(after).length, decisionItemsOf(before).length);

  // ------------------------------------- COMPLETENESS != SUFFICIENCY
  assert.deepEqual(metricOf(after, 'data_completeness').value, metricOf(before, 'data_completeness').value);
  const [availBefore, total] = before.quality.dataCompleteness.split('/').map(Number);
  const [availAfter, totalAfter] = after.quality.dataCompleteness.split('/').map(Number);
  // Funnel family becomes applicable with its evidence: +10 to the universe,
  // all 10 available. Public-only before is not diluted by the family.
  assert.equal(before.quality.dataCompleteness, '15/17');
  assert.equal(totalAfter, total + 10);
  assert.equal(availAfter, availBefore + 10, 'all 10 funnel metrics became available');
  assert.equal(before.decisions.sufficiency, 'PARTIAL');
  assert.equal(after.decisions.sufficiency, 'PARTIAL');

  // ---------------------------------------------------------------- ANALYTICS
  assert.equal(after.analytics.causalEligibility, 'INELIGIBLE');
  assert.equal(causalClaims(after), 0);
  assert.equal(getProductCohortEligibility().eligible, false);
  assert.equal(after.analytics.forecastReadiness, before.analytics.forecastReadiness, 'funnel series not consumed by forecasting');
  assert.deepEqual(after.analytics.stagesCompleted, before.analytics.stagesCompleted);
  assert.deepEqual(handmadeAfter.diagnosticSignals, []);

  // ------------------------------------------------- PRIVACY / PROVENANCE
  const serialized = JSON.stringify(after);
  assert.ok(!after.evidence.some((e) => funnelIds.includes(e.evidenceId) || e.evidenceType === 'storefront_funnel'));
  // Raw rows carry these keys; derived metrics expose only aggregates (and
  // the aggregate period window).
  for (const leak of ['STORE-PRODUCT-77', 'golden-six-months', 'store-sessions-def-a', '"externalProductId"', '"canonicalProductId"', '"measurementDefinition"', '"sessions":', '"purchases":', '"addToCart":', tmpDir, FUNNEL, HERE]) {
    assert.ok(!serialized.includes(leak), `contract does not expose ${leak}`);
  }
  for (const row of history) assert.ok(!serialized.includes(`"count":${row.sessions},`), 'no single-period count');
  for (const row of afterReuse.funnelRows) {
    assert.equal(row.sensitivity, 'BUSINESS_INTERNAL');
    assert.equal(row.source_reference, `local-import:${SOURCE}`);
    assert.equal(JSON.parse(row.raw_value).sourceFile, 'golden-six-months.json');
  }

  // ------------------------------------------------ SECOND REUSE (no change)
  const again = await analyzeReuse(dbPath);
  assert.equal(again.deliveryContract.execution.telemetry.acquisitionAttempted, 0);
  assert.equal(dbState(dbPath).analyses, afterReuse.analyses, 'no unnecessary recomputation');
  assert.deepEqual(findDecision(again.deliveryContract, decisionIdentity(handmadeBefore)).knowledgeGaps, handmadeAfter.knowledgeGaps);

  // ------------------------------------------------------- EXACT REIMPORT
  const reimported = importFunnel(dbPath);
  assert.equal(reimported.telemetry.batchStatus, 'NOOP');
  assert.equal(reimported.telemetry.recordsSkippedIdempotent, 6);
  assert.deepEqual(dbState(dbPath).funnelRows.map((r) => r.id), funnelIds);
  const afterNoop = (await analyzeReuse(dbPath)).deliveryContract;
  assert.equal(dbState(dbPath).analyses, afterReuse.analyses, 'NOOP import does not invalidate');
  for (const key of STOREFRONT_FUNNEL_METRIC_KEYS) assert.deepEqual(metricOf(afterNoop, key).value, metricOf(after, key).value, key);
  const handmadeNoop = findDecision(afterNoop, decisionIdentity(handmadeBefore));
  assert.deepEqual(handmadeNoop.knowledgeGaps, handmadeAfter.knowledgeGaps);
  assert.equal(handmadeNoop.confidence, handmadeAfter.confidence);

  // ---------------------- INCOMPATIBLE DEFINITION (same source) is not stitched
  const otherDefinition = importFunnel(dbPath, join(FUNNEL, 'other-definition.json'));
  assert.equal(otherDefinition.error, 'INCOMPATIBLE_SOURCE_SEMANTICS');
  assert.equal(dbState(dbPath).funnelRows.length, 6, 'nothing persisted');
}));

// --------------------------------------------------------- NEGATIVE CONTROLS
async function analyzeWith(dbPath, imports) {
  const before = (await analyzeFromFixture(dbPath)).deliveryContract;
  for (const [file, source] of imports) {
    assert.equal(importFunnel(dbPath, join(FUNNEL, file), source).telemetry.batchStatus, 'IMPORTED', file);
  }
  const run = await analyzeReuse(dbPath);
  assert.equal(run.deliveryContract.execution.telemetry.acquisitionAttempted, 0);
  const after = run.deliveryContract;
  return { before, after, delta: decisionEvidenceDelta(handmadeOf(before), findDecision(after, decisionIdentity(handmadeOf(before)))) };
}

test('zero purchases over observed sessions: observed 0% conversion, not unknown', withTempDb(async ({ dbPath }) => {
  const { after, delta } = await analyzeWith(dbPath, [['zero-purchases.json', SOURCE]]);
  const rate = metricOf(after, 'session_to_purchase_rate');
  assert.equal(rate.state, 'AVAILABLE');
  assert.equal(rate.value.rate, 0);
  assert.deepEqual([rate.value.numerator, rate.value.denominator], [0, 500]);
  assert.deepEqual(delta.addedMetricKeys, ['session_to_purchase_rate']);
  assert.match(delta.remainingKnowledgeGaps[0], /session-to-purchase rate 0% \(0 purchases of 500 sessions\)/);
  assert.equal(delta.afterSufficiency, 'PARTIAL');
}));

test('zero sessions: ZERO_DENOMINATOR, not 0%; praise gap unchanged', withTempDb(async ({ dbPath }) => {
  const { after, delta } = await analyzeWith(dbPath, [['zero-sessions.json', SOURCE]]);
  const rate = metricOf(after, 'session_to_purchase_rate');
  assert.equal(rate.state, 'UNAVAILABLE');
  assert.equal(rate.value, null);
  assert.match(rate.reason, /^ZERO_DENOMINATOR/);
  assert.equal(metricOf(after, 'storefront_sessions').value.count, 0, 'zero sessions is itself an observed count');
  assert.equal(delta.sufficiencyLift, 'NONE');
  assert.deepEqual(delta.remainingKnowledgeGaps, [UNAVAILABLE_GAP]);
}));

test('missing sessions: MISSING_DENOMINATOR, sessions never inferred', withTempDb(async ({ dbPath }) => {
  const { after, delta } = await analyzeWith(dbPath, [['missing-sessions.json', SOURCE]]);
  assert.match(metricOf(after, 'session_to_purchase_rate').reason, /^MISSING_DENOMINATOR/);
  assert.match(metricOf(after, 'storefront_sessions').reason, /^NOT_OBSERVED/);
  assert.equal(metricOf(after, 'purchase_count').value.count, 40);
  assert.equal(delta.sufficiencyLift, 'NONE');
}));

test('partial funnel: view-to-cart observed, session-to-purchase unavailable; gap narrows only where evidence applies', withTempDb(async ({ dbPath }) => {
  const { after, delta } = await analyzeWith(dbPath, [['partial-funnel.json', SOURCE]]);
  assert.equal(metricOf(after, 'view_to_cart_rate').value.rate, 150 / 900);
  assert.match(metricOf(after, 'session_to_purchase_rate').reason, /^MISSING_DENOMINATOR/);
  assert.deepEqual(delta.addedMetricKeys, ['view_to_cart_rate']);
  assert.match(delta.remainingKnowledgeGaps[0], /\(view-to-cart rate 16\.67% \(150 add-to-carts of 900 product views\)\)/);
  assert.ok(!/session-to-purchase/.test(delta.remainingKnowledgeGaps[0]));
}));

test('cross source: two series are never blended; praise gap unchanged', withTempDb(async ({ dbPath }) => {
  const { after, delta } = await analyzeWith(dbPath, [['golden-six-months.json', SOURCE], ['zero-purchases.json', 'other-storefront']]);
  for (const key of STOREFRONT_FUNNEL_METRIC_KEYS) {
    assert.equal(metricOf(after, key).state, 'UNAVAILABLE', key);
    assert.match(metricOf(after, key).reason, /^MULTIPLE_FUNNEL_SOURCES/);
  }
  assert.equal(delta.sufficiencyLift, 'NONE');
  assert.deepEqual(delta.remainingKnowledgeGaps, [UNAVAILABLE_GAP]);
}));
