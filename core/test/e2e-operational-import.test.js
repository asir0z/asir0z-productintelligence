import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { importOperationalFile } from '../src/application/import-operational-file.js';
import { importOperationalEvidence } from '../src/application/import-operational-evidence.js';
import { getProductCohortEligibility } from '../src/domain/segmentation.js';
import { initDb } from '../src/persistence/db.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const OPS = join(HERE, 'fixtures', 'operational');

const silent = () => {};
const counts = (dbPath) => {
  const db = initDb(dbPath);
  try {
    const n = (sql) => db.prepare(sql).get().n;
    return {
      syncRuns: n('SELECT COUNT(*) AS n FROM sync_runs'),
      analyses: n('SELECT COUNT(*) AS n FROM analyses'),
      operational: n("SELECT COUNT(*) AS n FROM evidence WHERE evidence_type = 'operational_sales'"),
      operationalIds: db.prepare("SELECT id FROM evidence WHERE evidence_type = 'operational_sales' ORDER BY rowid").all().map((r) => r.id),
    };
  } finally {
    db.close();
  }
};
const items = (contract) => [contract.decisions.primaryDecision, ...contract.decisions.alternatives].filter(Boolean);
const packagingOf = (contract) => items(contract).find((i) => i.observation.toLowerCase().includes('packaging'));
const metricOf = (contract, key) => contract.intelligence.metrics.find((m) => m.key === key);

test('E2E: local file import -> REUSE analysis sees operational evidence locally, with zero provider calls', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pi-e2e-'));
  const dbPath = join(tmpDir, 'test.db');
  try {
    // 1. Baseline: first analysis acquires the public listing (fixture) and persists a report.
    const first = await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: RAW_FIXTURE, requestSource: 'test', dbPath, eventSink: silent });
    assert.equal(first.ok, true);
    assert.equal(first.deliveryContract.schemaVersion, '1.0');
    const before = packagingOf(first.deliveryContract);
    assert.ok(before, 'packaging decision exists');
    assert.ok(before.knowledgeGaps.some((g) => g.includes('Return/damage-rate')), 'operational-severity gap open before import');
    assert.ok(!before.verificationMetricKeys.includes('return_rate'));
    assert.ok(!before.sourceDomains.includes('operational'));
    assert.equal(metricOf(first.deliveryContract, 'units_sold'), undefined, 'operational family not applicable before import');
    const afterFirst = counts(dbPath);

    // 2. Import seller operational evidence from a local file (SKU mapped to the ASIN).
    const dry = importOperationalFile({ filePath: join(OPS, 'valid.json'), source: 'seller-a', mappingPath: join(OPS, 'mapping.json'), dbPath, dryRun: true });
    assert.equal(dry.telemetry.recordsPlanned, 1);
    assert.equal(counts(dbPath).operational, 0);
    const imported = importOperationalFile({ filePath: join(OPS, 'valid.json'), source: 'seller-a', mappingPath: join(OPS, 'mapping.json'), dbPath });
    assert.equal(imported.status, 'SUCCESS');
    assert.equal(imported.telemetry.recordsImported, 1);
    const afterImport = counts(dbPath);
    assert.equal(afterImport.operational, 1);
    assert.equal(afterImport.analyses, afterFirst.analyses, 'import writes evidence only — no metrics/analysis');

    // 3. Normal REUSE, with no fixture and no token: any acquisition attempt would fail.
    const second = await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent });
    assert.equal(second.ok, true);
    const contract = second.deliveryContract;
    assert.equal(contract.schemaVersion, '1.0');
    assert.equal(second.acquisitionPlan.subject.reason, 'CACHE_REUSED');
    assert.equal(contract.execution.telemetry.acquisitionAttempted, 0);
    assert.equal(contract.execution.telemetry.modelAttempted, 0);
    assert.equal(contract.execution.telemetry.cacheReused, 1);
    const afterReuse = counts(dbPath);
    assert.equal(afterReuse.syncRuns, afterFirst.syncRuns, 'no acquisition run was started');
    assert.equal(afterReuse.analyses, afterFirst.analyses + 1, 'stale saved analysis recomputed locally once');

    // Commercial metrics are derived by the existing analyzer from the imported evidence.
    assert.deepEqual(metricOf(contract, 'units_sold').value, { count: 500 });
    assert.deepEqual(metricOf(contract, 'gross_revenue').value, { amount: 15950, currency: 'USD' });
    assert.deepEqual(metricOf(contract, 'return_rate').value, { ratio: 13, returns: 65, sales: 500 });
    assert.deepEqual(metricOf(contract, 'return_rate').evidenceIds, afterImport.operationalIds);

    // The packaging decision narrows its operational-severity gap but stays bounded.
    const after = packagingOf(contract);
    assert.ok(after, 'packaging decision still exists');
    assert.ok(!after.knowledgeGaps.some((g) => g.includes('Return/damage-rate')), 'return-rate gap narrowed');
    assert.ok(after.knowledgeGaps.some((g) => g.includes('13%') && g.includes('not attributed by reason')));
    assert.ok(!/caus(ed|es) .*13%/i.test(after.knowledgeGaps.join(' ')), 'no causal claim');
    assert.ok(after.verificationMetricKeys.includes('return_rate'));
    assert.ok(after.sourceDomains.includes('operational'));
    assert.ok(after.evidenceIds.includes(afterImport.operationalIds[0]), 'cites the imported evidence');
    assert.equal(after.decisionSufficiency, 'PARTIAL');
    assert.equal(contract.decisions.sufficiency, 'PARTIAL');
    // unrelated gaps are preserved (praise conversion gap, no competitor comparison)
    const praise = items(contract).find((i) => i.messageKey?.startsWith('praise_'));
    if (praise) assert.ok(praise.knowledgeGaps.some((g) => g.includes('Conversion, engagement')));
    assert.ok(after.missingEvidence.includes('no competitor comparison was provided for this synthesis pass'));

    // Analytics safety: no cohort, no causal eligibility, one period is not a forecast.
    assert.equal(contract.analytics.causalEligibility, 'INELIGIBLE');
    assert.notEqual(contract.analytics.forecastReadiness, 'READY');
    assert.equal(getProductCohortEligibility().eligible, false);
    // Seller evidence is BUSINESS_INTERNAL: not projected into the public evidence list.
    assert.ok(!contract.evidence.some((e) => afterImport.operationalIds.includes(e.evidenceId)));

    // 4. REUSE again without a new import: the saved analysis is current, nothing recomputed.
    const third = await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent });
    assert.equal(third.ok, true);
    assert.equal(counts(dbPath).analyses, afterReuse.analyses);
    assert.deepEqual(metricOf(third.deliveryContract, 'units_sold').value, { count: 500 });
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('E2E: a superseding revision makes REUSE recompute once from the current row; contract stays v1.0', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pi-e2e-'));
  const dbPath = join(tmpDir, 'test.db');
  const revise = (observation) => {
    const db = initDb(dbPath);
    try {
      const identityResolver = (sku) => (sku === 'SELLER-SKU-001'
        ? db.prepare("SELECT * FROM listings WHERE external_id = 'B0FIXTURE1'").get() ?? null
        : null);
      return importOperationalEvidence({ observations: [observation] }, {
        db, identityResolver, source: 'seller-a', revisionPolicy: { revisableFrom: '2026-01-01' },
      });
    } finally {
      db.close();
    }
  };
  const reuse = () => runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent });
  try {
    await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: RAW_FIXTURE, requestSource: 'test', dbPath, eventSink: silent });
    const january = { externalProductId: 'SELLER-SKU-001', periodStart: '2026-01-01', periodEnd: '2026-02-01', unitsSold: 500, returnUnits: 65 };
    assert.equal(revise(january).telemetry.recordsImported, 1);
    const before = (await reuse()).deliveryContract;
    assert.deepEqual(metricOf(before, 'units_sold').value, { count: 500 });
    const original = counts(dbPath);

    // Late returns posted by the source: the same period is restated.
    const revised = revise({ ...january, returnUnits: 70 });
    assert.equal(revised.telemetry.recordsSuperseded, 1);
    const afterRevision = counts(dbPath);
    assert.equal(afterRevision.operational, 2, 'superseded row is kept for audit');

    const second = await reuse();
    const contract = second.deliveryContract;
    assert.equal(contract.schemaVersion, '1.0');
    assert.deepEqual(Object.keys(contract).sort(), Object.keys(before).sort(), 'no new contract fields');
    assert.equal(contract.execution.telemetry.acquisitionAttempted, 0);
    assert.equal(counts(dbPath).analyses, original.analyses + 1, 'revision invalidates the saved analysis once');
    assert.deepEqual(metricOf(contract, 'units_sold').value, { count: 500 }, 'revised period replaces, never adds');
    assert.deepEqual(metricOf(contract, 'return_rate').value, { ratio: 14, returns: 70, sales: 500 });
    assert.deepEqual(metricOf(contract, 'return_rate').evidenceIds, [afterRevision.operationalIds[1]]);

    await reuse();
    assert.equal(counts(dbPath).analyses, original.analyses + 1, 'current analysis is not recomputed again');
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
