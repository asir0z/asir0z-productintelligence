// Phase 4 / Step 5 golden: does first-party operational evidence improve
// decision quality in a measurable and epistemically safe way?
//
// Same product, analyzed twice through the real application surface:
//   BEFORE  public listing evidence only (fixture acquisition)
//   IMPORT  six monthly PRODUCT_PERIOD seller rows via importOperationalFile()
//   AFTER   normal REUSE — local re-analysis, no FORCE, no acquisition
// Nothing here writes metrics or DecisionItems; every value asserted below is
// production output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { importOperationalFile } from '../src/application/import-operational-file.js';
import { getProductCohortEligibility } from '../src/domain/segmentation.js';
import { initDb } from '../src/persistence/db.js';
import { decisionEvidenceDelta, decisionIdentity, decisionItemsOf, findDecision } from './helpers/decision-evidence-delta.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const OPS = join(HERE, 'fixtures', 'operational');
const GOLDEN_HISTORY = join(OPS, 'golden-six-months.json');
const MAPPING = join(OPS, 'mapping.json');
const SOURCE = 'seller-golden';
const ASIN = 'B0FIXTURE1';

const silent = () => {};
const metricOf = (contract, key) => contract.intelligence.metrics.find((m) => m.key === key);
const packagingOf = (contract) => decisionItemsOf(contract).find((i) => /theme "packaging"/.test(i.observation));
const handmadeOf = (contract) => decisionItemsOf(contract).find((i) => /theme "handmade look"/.test(i.observation));

function withTempDb(fn) {
  return async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'pi-golden-'));
    try {
      await fn({ tmpDir, dbPath: join(tmpDir, 'golden.db') });
    } finally {
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  };
}

const analyzeFromFixture = (dbPath) =>
  runProductIntelligence({ input: ASIN, fixturePath: RAW_FIXTURE, requestSource: 'test', dbPath, eventSink: silent });
// No fixture and no token: any acquisition attempt would fail the run.
const analyzeReuse = (dbPath) =>
  runProductIntelligence({ input: ASIN, fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent });
const importHistory = (dbPath, filePath = GOLDEN_HISTORY) =>
  importOperationalFile({ filePath, source: SOURCE, mappingPath: MAPPING, dbPath });

function dbState(dbPath) {
  const db = initDb(dbPath);
  try {
    const n = (sql) => db.prepare(sql).get().n;
    return {
      syncRuns: n('SELECT COUNT(*) AS n FROM sync_runs'),
      analyses: n('SELECT COUNT(*) AS n FROM analyses'),
      operationalRows: db.prepare("SELECT id, source_reference, raw_value, sensitivity FROM evidence WHERE evidence_type = 'operational_sales' ORDER BY rowid").all(),
    };
  } finally {
    db.close();
  }
}

// Every causalClaimSupported flag anywhere in a contract.
function causalClaims(contract) {
  let count = 0;
  JSON.stringify(contract, (key, value) => {
    if (key === 'causalClaimSupported' && value === true) count++;
    return value;
  });
  return count;
}

test('golden: first-party operational history narrows the packaging decision gap without manufacturing sufficiency', withTempDb(async ({ tmpDir, dbPath }) => {
  // ---------------------------------------------------------------- BEFORE
  const beforeRun = await analyzeFromFixture(dbPath);
  assert.equal(beforeRun.ok, true);
  const before = beforeRun.deliveryContract;
  assert.equal(before.schemaVersion, '1.0');
  const afterBaseline = dbState(dbPath);
  assert.equal(afterBaseline.operationalRows.length, 0, 'BEFORE is public evidence only');

  // Operational family is NOT APPLICABLE before import (no family evidence):
  // omitted, not counted as missing.
  for (const key of ['units_sold', 'gross_revenue', 'return_rate']) {
    assert.equal(metricOf(before, key), undefined, `${key} not applicable before import`);
  }
  const packagingBefore = packagingOf(before);
  const handmadeBefore = handmadeOf(before);
  assert.ok(packagingBefore && handmadeBefore, 'golden scenario has both the packaging weakness and the handmade-look control');
  assert.equal(packagingBefore.classification, 'WEAKNESS');
  assert.equal(packagingBefore.decisionSufficiency, 'PARTIAL');
  assert.equal(packagingBefore.confidence, 'MEDIUM');
  assert.equal(packagingBefore.priority, 'MEDIUM');
  assert.deepEqual(packagingBefore.verificationMetricKeys, ['customer_theme_coverage']);
  assert.deepEqual(packagingBefore.sourceDomains, ['product', 'customer']);
  assert.deepEqual(packagingBefore.knowledgeGaps, [
    'Return/damage-rate or operational incidence evidence is unavailable; the complaint theme is supported but its true commercial scale is unknown.',
  ]);
  assert.equal(handmadeBefore.classification, 'OPPORTUNITY');
  assert.equal(handmadeBefore.decisionSufficiency, 'PARTIAL');
  assert.deepEqual(handmadeBefore.knowledgeGaps, [
    'Conversion, engagement, and preference-lift evidence are unavailable; the positive theme exists but its actual impact on buyer behavior is unproven.',
  ]);
  assert.equal(before.decisions.sufficiency, 'PARTIAL');

  // ---------------------------------------------------------------- IMPORT
  const imported = importHistory(dbPath);
  assert.equal(imported.status, 'SUCCESS');
  assert.equal(imported.telemetry.batchStatus, 'IMPORTED');
  assert.equal(imported.telemetry.recordsImported, 6);
  assert.equal(imported.telemetry.providerCalls, 0);
  const afterImport = dbState(dbPath);
  const operationalIds = afterImport.operationalRows.map((r) => r.id);
  assert.equal(operationalIds.length, 6);
  assert.equal(afterImport.analyses, afterBaseline.analyses, 'import writes evidence only — no metrics, analyses, or decisions');

  // ----------------------------------------------------------------- AFTER
  const afterRun = await analyzeReuse(dbPath);
  assert.equal(afterRun.ok, true);
  const after = afterRun.deliveryContract;
  assert.equal(after.schemaVersion, '1.0');
  assert.equal(afterRun.acquisitionPlan.subject.reason, 'CACHE_REUSED');
  assert.deepEqual(after.execution.telemetry, {
    acquisitionAttempted: 0, acquisitionSucceeded: 0, cacheReused: 1, modelAttempted: 0, planReconciliation: after.execution.telemetry.planReconciliation,
  });
  const afterReuse = dbState(dbPath);
  assert.equal(afterReuse.syncRuns, afterBaseline.syncRuns, 'no acquisition run started');
  assert.equal(afterReuse.analyses, afterBaseline.analyses + 1, 'stale analysis recomputed locally exactly once');

  // Multi-period aggregation, independently computed from the fixture.
  const history = JSON.parse(readFileSync(GOLDEN_HISTORY, 'utf8'));
  const totalUnits = history.reduce((s, r) => s + r.unitsSold, 0);
  const totalReturns = history.reduce((s, r) => s + r.returnUnits, 0);
  const totalRevenue = history.reduce((s, r) => s + r.grossRevenue.amount, 0);
  assert.deepEqual([totalUnits, totalReturns, totalRevenue], [3050, 370, 97295]);
  const expectedRate = Math.round((totalReturns / totalUnits) * 10000) / 100;
  assert.equal(expectedRate, 12.13);

  const unitsSold = metricOf(after, 'units_sold');
  const grossRevenue = metricOf(after, 'gross_revenue');
  const returnRate = metricOf(after, 'return_rate');
  assert.deepEqual(unitsSold.value, { count: totalUnits });
  assert.deepEqual(grossRevenue.value, { amount: totalRevenue, currency: 'USD' });
  assert.deepEqual(returnRate.value, { ratio: expectedRate, returns: totalReturns, sales: totalUnits });
  for (const m of [unitsSold, grossRevenue, returnRate]) {
    assert.equal(m.state, 'AVAILABLE');
    assert.deepEqual(m.evidenceIds, operationalIds, `${m.key} is derived from the imported evidence`);
  }
  // GROSS_REVENUE != NET/PROFIT/MARGIN/INCREMENTAL/AT-RISK: none is derived.
  const metricKeys = after.intelligence.metrics.map((m) => m.key);
  for (const forbidden of ['net_revenue', 'profit', 'margin', 'incremental_revenue', 'revenue_at_risk', 'recovered_revenue', 'packaging_return_rate']) {
    assert.ok(!metricKeys.includes(forbidden), `no ${forbidden} metric`);
  }
  assert.ok(!/revenue at risk|recover(ed)? revenue|incremental revenue|profit|margin/i.test(JSON.stringify(after.decisions)));

  // ---------------------------------------------------------- DECISION DELTA
  const packagingAfter = findDecision(after, decisionIdentity(packagingBefore));
  assert.ok(packagingAfter, 'packaging decision matched by semantic identity');
  assert.notEqual(packagingAfter.id, packagingBefore.id, 'generated ids are not stable — identity matching is required');
  assert.equal(packagingAfter, packagingOf(after));
  const packaging = decisionEvidenceDelta(packagingBefore, packagingAfter);

  assert.equal(packaging.beforeSufficiency, 'PARTIAL');
  assert.equal(packaging.afterSufficiency, 'PARTIAL', 'evidence added != decision sufficient');
  assert.equal(packaging.sufficiencyStatusChanged, false);
  assert.equal(packaging.sufficiencyLift, 'MATERIAL');
  assert.deepEqual(packaging.addedMetricKeys, ['return_rate']);
  assert.deepEqual(packaging.removedMetricKeys, [], 'public verification metrics preserved');
  assert.deepEqual(packaging.addedSourceDomains, ['operational']);
  assert.deepEqual(packaging.addedEvidenceIds, operationalIds);
  assert.deepEqual(packaging.resolvedKnowledgeGaps, []);
  assert.deepEqual(packaging.narrowedKnowledgeGaps, [{ from: packagingBefore.knowledgeGaps, to: packagingAfter.knowledgeGaps }]);
  assert.equal(packaging.confidenceChanged, false, 'confidence is not promoted by seller data');
  assert.equal(packaging.priorityChanged, false, 'priority is not promoted by seller data');
  assert.equal(packaging.classificationChanged, false, 'still a WEAKNESS, not a THREAT');
  assert.equal(packaging.expectedOutcomeChanged, false);

  // BEFORE: incidence and scale unknown. AFTER: overall incidence and volume
  // observed; attribution by reason still unknown.
  const [gapAfter] = packagingAfter.knowledgeGaps;
  assert.equal(packagingAfter.knowledgeGaps.length, 1);
  assert.ok(!/unavailable|commercial scale is unknown/.test(gapAfter));
  assert.match(gapAfter, /^Operational return rate is 12\.13% \(370 returned of 3050 sold across imported periods\)/);
  assert.match(gapAfter, /not attributed by reason/);
  assert.match(gapAfter, /whether this complaint theme drives them is unproven/);
  assert.ok(packagingAfter.nextBestInformation.some((s) => s.includes('return-reason attribution')));
  // OVERALL return rate != packaging-specific return rate; association != cause.
  const decisionText = JSON.stringify(after.decisions);
  assert.ok(!/packaging[- ]specific return|packaging return rate|caused by packaging|packaging (causes|caused|drives) returns/i.test(decisionText));
  // ExpectedOutcome stays bounded, never a forecast.
  assert.equal(packagingAfter.expectedOutcome, 'Subsequent observations show fewer negative theme signals.');
  assert.ok(!/\d/.test(packagingAfter.expectedOutcome));
  assert.deepEqual(packagingAfter.diagnosticSignals, []);

  // ---------------------------------------------------------------- CONTROL
  const handmadeAfter = findDecision(after, decisionIdentity(handmadeBefore));
  assert.ok(handmadeAfter);
  const control = decisionEvidenceDelta(handmadeBefore, handmadeAfter);
  assert.equal(control.sufficiencyLift, 'NONE', 'new evidence != all decisions improve');
  assert.deepEqual(control.addedMetricKeys, []);
  assert.deepEqual(control.addedEvidenceIds, []);
  assert.deepEqual(control.addedSourceDomains, []);
  assert.deepEqual(control.remainingKnowledgeGaps, handmadeBefore.knowledgeGaps);
  assert.equal(control.sufficiencyStatusChanged || control.confidenceChanged || control.priorityChanged || control.classificationChanged, false);
  // No decision other than the complaint gained operational evidence.
  for (const item of decisionItemsOf(after)) {
    if (item === packagingAfter) continue;
    assert.ok(!item.sourceDomains.includes('operational'), `${decisionIdentity(item)} not inflated`);
    assert.ok(!item.evidenceIds.some((id) => operationalIds.includes(id)));
  }
  assert.equal(decisionItemsOf(after).length, decisionItemsOf(before).length, 'no decision added or removed');

  // ------------------------------------- COMPLETENESS != SUFFICIENCY
  // The expected-evidence checklist is about public listing evidence: it is
  // identical before and after while the packaging gap narrows.
  assert.deepEqual(metricOf(after, 'data_completeness').value, metricOf(before, 'data_completeness').value);
  assert.equal(before.decisions.sufficiency, 'PARTIAL');
  assert.equal(after.decisions.sufficiency, 'PARTIAL');
  assert.equal(after.quality.decisionSufficiency, 'PARTIAL');
  // quality.dataCompleteness counts AVAILABLE metrics: it does move (+3 operational
  // metrics) while aggregate sufficiency does not.
  const [availBefore, total] = before.quality.dataCompleteness.split('/').map(Number);
  const [availAfter, totalAfter] = after.quality.dataCompleteness.split('/').map(Number);
  // The operational family becomes APPLICABLE with its evidence: the metric
  // universe grows by 3 and all 3 are available. Before import it was not
  // applicable, so the public-only universe was not diluted.
  assert.equal(before.quality.dataCompleteness, '15/17');
  assert.equal(totalAfter, total + 3);
  assert.equal(availAfter, availBefore + 3);

  // ---------------------------------------------------------------- ANALYTICS
  assert.equal(after.analytics.causalEligibility, 'INELIGIBLE');
  assert.equal(causalClaims(after), 0);
  assert.equal(getProductCohortEligibility().eligible, false, 'PRODUCT_PERIOD history != customer cohort');
  // Six operational periods are present but the forecasting pipeline does
  // not consume that series: readiness is unchanged, no forecast is fabricated.
  assert.equal(after.analytics.forecastReadiness, before.analytics.forecastReadiness);
  assert.notEqual(after.analytics.forecastReadiness, 'READY');
  assert.ok(!after.analytics.stagesCompleted.includes('PREDICTIVE'));
  assert.ok(!after.analytics.stagesCompleted.includes('CAUSAL'));

  // ------------------------------------------------- PRIVACY / PROVENANCE
  const serialized = JSON.stringify(after);
  assert.ok(!after.evidence.some((e) => operationalIds.includes(e.evidenceId)), 'BUSINESS_INTERNAL rows not projected');
  assert.ok(!after.evidence.some((e) => e.evidenceType === 'operational_sales'));
  // Raw seller rows would carry these record keys; metric `method` text may
  // name the fields it sums, which is not row data.
  for (const leak of ['SELLER-SKU-001', 'golden-six-months', '"externalProductId"', '"periodStart"', '"unitsSold":', '"returnUnits":', '"grossRevenue":', tmpDir, OPS, HERE]) {
    assert.ok(!serialized.includes(leak), `contract does not expose ${leak}`);
  }
  // No single period's values surface — only the aggregates.
  for (const row of history) assert.ok(!serialized.includes(`"amount":${row.grossRevenue.amount}`));
  for (const row of afterReuse.operationalRows) {
    assert.equal(row.sensitivity, 'BUSINESS_INTERNAL');
    assert.equal(row.source_reference, `local-import:${SOURCE}`);
    const raw = JSON.parse(row.raw_value);
    assert.equal(raw.sourceFile, 'golden-six-months.json', 'basename only, never an absolute path');
    assert.equal(raw.canonicalListingId !== undefined, true);
    assert.ok(!row.raw_value.includes(OPS));
  }

  // ------------------------------------------------ SECOND REUSE (no change)
  const again = await analyzeReuse(dbPath);
  assert.equal(again.ok, true);
  assert.equal(again.deliveryContract.execution.telemetry.acquisitionAttempted, 0);
  assert.equal(again.deliveryContract.execution.telemetry.modelAttempted, 0);
  assert.equal(dbState(dbPath).analyses, afterReuse.analyses, 'current saved analysis reused — no recomputation');
  assert.deepEqual(again.deliveryContract.intelligence.metrics, after.intelligence.metrics);
  const packagingAgain = findDecision(again.deliveryContract, decisionIdentity(packagingBefore));
  assert.deepEqual(packagingAgain.knowledgeGaps, packagingAfter.knowledgeGaps);

  // ------------------------------------------------------- EXACT REIMPORT
  const reimported = importHistory(dbPath);
  assert.equal(reimported.status, 'SUCCESS');
  assert.equal(reimported.telemetry.batchStatus, 'NOOP');
  assert.equal(reimported.telemetry.recordsImported, 0);
  assert.equal(reimported.telemetry.recordsSkippedIdempotent, 6);
  assert.deepEqual(dbState(dbPath).operationalRows.map((r) => r.id), operationalIds, 'no additional evidence');
  const afterNoop = await analyzeReuse(dbPath);
  assert.equal(dbState(dbPath).analyses, afterReuse.analyses, 'NOOP import does not invalidate the saved analysis');
  for (const key of ['units_sold', 'gross_revenue', 'return_rate']) {
    assert.deepEqual(metricOf(afterNoop.deliveryContract, key).value, metricOf(after, key).value, `${key} not double-counted`);
  }
  const packagingNoop = findDecision(afterNoop.deliveryContract, decisionIdentity(packagingBefore));
  assert.equal(packagingNoop.confidence, packagingAfter.confidence);
  assert.equal(packagingNoop.priority, packagingAfter.priority);
  assert.equal(packagingNoop.decisionSufficiency, 'PARTIAL');
}));

// --------------------------------------------------------- NEGATIVE CONTROLS
async function analyzeWithImport(dbPath, file) {
  const before = (await analyzeFromFixture(dbPath)).deliveryContract;
  const imported = importHistory(dbPath, join(OPS, file));
  assert.equal(imported.telemetry.batchStatus, 'IMPORTED');
  const run = await analyzeReuse(dbPath);
  assert.equal(run.ok, true);
  assert.equal(run.deliveryContract.execution.telemetry.acquisitionAttempted, 0);
  return { before, after: run.deliveryContract };
}

test('zero returns are a known observed zero, not unknown — and not proof packaging is fine', withTempDb(async ({ dbPath }) => {
  const { before, after } = await analyzeWithImport(dbPath, 'zero-returns.json');
  const rate = metricOf(after, 'return_rate');
  assert.equal(rate.state, 'AVAILABLE');
  assert.deepEqual(rate.value, { ratio: 0, returns: 0, sales: 400 });
  const packaging = packagingOf(after);
  assert.ok(packaging, 'customer complaint evidence still stands');
  assert.equal(packaging.classification, 'WEAKNESS');
  assert.equal(packaging.decisionSufficiency, 'PARTIAL');
  assert.match(packaging.knowledgeGaps[0], /^Operational return rate is 0% \(0 returned of 400 sold/);
  const delta = decisionEvidenceDelta(packagingOf(before), packaging);
  assert.deepEqual(delta.addedMetricKeys, ['return_rate']);
  assert.equal(delta.confidenceChanged || delta.priorityChanged || delta.classificationChanged, false);
}));

test('missing returnUnits: commercial volume observable, return rate stays unavailable', withTempDb(async ({ dbPath }) => {
  const { before, after } = await analyzeWithImport(dbPath, 'missing-returns.json');
  assert.deepEqual(metricOf(after, 'units_sold').value, { count: 400 });
  assert.deepEqual(metricOf(after, 'gross_revenue').value, { amount: 12760, currency: 'USD' });
  const rate = metricOf(after, 'return_rate');
  assert.equal(rate.state, 'UNAVAILABLE');
  assert.equal(rate.value, null);
  assert.match(rate.reason, /returnUnits to be known/);
  // The decision gap is about return incidence, so it remains exactly open.
  const delta = decisionEvidenceDelta(packagingOf(before), packagingOf(after));
  assert.equal(delta.sufficiencyLift, 'NONE');
  assert.deepEqual(delta.remainingKnowledgeGaps, packagingOf(before).knowledgeGaps);
  assert.deepEqual(delta.addedSourceDomains, []);
}));

test('revenue only: gross revenue observed, no unit denominator invented', withTempDb(async ({ dbPath }) => {
  const { before, after } = await analyzeWithImport(dbPath, 'revenue-only.json');
  assert.deepEqual(metricOf(after, 'gross_revenue').value, { amount: 12760, currency: 'USD' });
  assert.equal(metricOf(after, 'units_sold').state, 'UNAVAILABLE');
  assert.equal(metricOf(after, 'units_sold').value, null);
  assert.equal(metricOf(after, 'return_rate').state, 'UNAVAILABLE');
  assert.equal(metricOf(after, 'return_rate').value, null);
  assert.equal(decisionEvidenceDelta(packagingOf(before), packagingOf(after)).sufficiencyLift, 'NONE');
}));
