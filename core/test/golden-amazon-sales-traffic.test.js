// Phase 5 / Step 2 golden: official-shape Amazon Sales & Traffic documents
// -> Amazon normalizer -> existing canonical import boundaries -> evidence
// store -> existing metrics -> existing decisions -> ProductIntelligenceResponse
// v1.0. No network, no auth, no metric injection, no DecisionItem mutation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { createExplicitAmazonIdentityResolver, importAmazonSalesAndTraffic } from '../src/application/import-amazon-sales-traffic.js';
import { bootstrapDefaultContext } from '../src/application/bootstrap-context.js';
import { OPERATIONAL_METRIC_KEYS } from '../src/analysis/deterministic-analyzer.js';
import { STOREFRONT_FUNNEL_METRIC_KEYS } from '../src/analysis/storefront-funnel-analyzer.js';
import { getProductCohortEligibility } from '../src/domain/segmentation.js';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { decisionEvidenceDelta, decisionIdentity, decisionItemsOf, findDecision } from './helpers/decision-evidence-delta.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const FIX = join(HERE, 'fixtures', 'amazon-sp-api');
const US = 'ATVPDKIKX0DER';
const silent = () => {};
const metricOf = (c, key) => c.intelligence.metrics.find((m) => m.key === key);
const handmadeOf = (c) => decisionItemsOf(c).find((i) => /theme "handmade look"/.test(i.observation));
const packagingOf = (c) => decisionItemsOf(c).find((i) => /theme "packaging"/.test(i.observation));
const UNAVAILABLE_GAP = 'Conversion, engagement, and preference-lift evidence are unavailable; the positive theme exists but its actual impact on buyer behavior is unproven.';

function loadReport(name) {
  const text = readFileSync(join(FIX, name), 'utf8');
  return { doc: JSON.parse(text), sha: createHash('sha256').update(text).digest('hex') };
}

// Normalizes and persists one report through the real application boundary.
function persistReport(dbPath, name, { reportId, fetchedAt }) {
  const db = initDb(dbPath);
  try {
    const repo = createRepository(db);
    const { tenant, channelAccount } = bootstrapDefaultContext(db, repo);
    // The report also covers a sibling child ASIN: it must resolve to its own
    // listing (setup only — no evidence written here).
    if (!repo.getListingByExternalId({ channelAccountId: channelAccount.id, externalId: 'B0SIBLING2' })) {
      repo.upsertListing({ channelAccountId: channelAccount.id, canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: 'sibling' }).id, platform: 'amazon', externalId: 'B0SIBLING2' });
    }
    const identityResolver = createExplicitAmazonIdentityResolver({
      repo,
      channelAccountId: channelAccount.id,
      mapping: { [`${US}:B0FIXTURE1`]: 'B0FIXTURE1', [`${US}:B0SIBLING2`]: 'B0SIBLING2' },
    });
    const { doc, sha } = loadReport(name);
    return importAmazonSalesAndTraffic(doc, {
      accountRef: 'acct-opaque-7', marketplaceId: US, reportId, reportDocumentId: `amzn1.tortuga.4.na.${reportId}`, documentSha256: sha, fetchedAt,
    }, { db, repo, identityResolver });
  } finally {
    db.close();
  }
}

function dbState(dbPath) {
  const db = initDb(dbPath);
  try {
    const n = (sql) => db.prepare(sql).get().n;
    return {
      syncRuns: n('SELECT COUNT(*) AS n FROM sync_runs'),
      analyses: n('SELECT COUNT(*) AS n FROM analyses'),
      providerRows: n("SELECT COUNT(*) AS n FROM evidence WHERE source_type = 'official_api'"),
    };
  } finally {
    db.close();
  }
}

test('golden: Amazon Sales & Traffic narrows the handmade-look gap without attribution; packaging return gap stays open', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pi-amazon-golden-'));
  const dbPath = join(tmpDir, 'golden.db');
  try {
    // ---------------------------------------------------------- BEFORE
    const before = (await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: RAW_FIXTURE, requestSource: 'test', dbPath, eventSink: silent })).deliveryContract;
    assert.equal(before.quality.dataCompleteness, '15/17', 'public universe; optional families not applicable');
    for (const key of [...OPERATIONAL_METRIC_KEYS, ...STOREFRONT_FUNNEL_METRIC_KEYS]) assert.equal(metricOf(before, key), undefined, key);
    const handmadeBefore = handmadeOf(before);
    const packagingBefore = packagingOf(before);
    assert.deepEqual(handmadeBefore.knowledgeGaps, [UNAVAILABLE_GAP]);
    const baseline = dbState(dbPath);

    // --------------------------------------- NORMALIZE + PERSIST (2 months)
    const jan = persistReport(dbPath, 'sales-traffic-2026-01-us.json', { reportId: '50001019999', fetchedAt: '2026-02-03T08:00:00.000Z' });
    const feb = persistReport(dbPath, 'sales-traffic-2026-02-us-zero.json', { reportId: '50001029999', fetchedAt: '2026-03-03T08:00:00.000Z' });
    assert.equal(jan.batchStatus, 'IMPORTED');
    assert.equal(feb.batchStatus, 'IMPORTED');
    assert.equal(dbState(dbPath).analyses, baseline.analyses, 'persistence writes evidence only');

    // ----------------------------------------------------------- AFTER
    const afterRun = await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent });
    assert.equal(afterRun.ok, true);
    const after = afterRun.deliveryContract;
    assert.equal(after.schemaVersion, '1.0');
    assert.equal(after.execution.telemetry.acquisitionAttempted, 0);
    assert.equal(after.execution.telemetry.modelAttempted, 0);
    const afterReuse = dbState(dbPath);
    assert.equal(afterReuse.syncRuns, baseline.syncRuns);
    assert.equal(afterReuse.analyses, baseline.analyses + 1, 'one local re-analysis');

    // Metrics through existing analyzers (Jan + zero Feb, ratio of sums).
    assert.deepEqual(metricOf(after, 'units_sold').value, { count: 120 });
    assert.equal(metricOf(after, 'storefront_sessions').value.count, 1500);
    assert.equal(metricOf(after, 'product_view_count').value.count, 2100);
    assert.equal(metricOf(after, 'purchase_count').value.count, 100, 'order items, not the 120 units');
    assert.equal(metricOf(after, 'session_to_purchase_rate').value.rate, 100 / 1500);
    for (const key of ['gross_revenue', 'return_rate', 'storefront_impressions', 'add_to_cart_count', 'checkout_start_count', 'view_to_cart_rate', 'cart_to_checkout_rate', 'checkout_to_purchase_rate']) {
      assert.equal(metricOf(after, key).state, 'UNAVAILABLE', key);
      assert.ok(after.limitations.unavailableMetrics.includes(key), `${key} visible as unavailable`);
    }
    assert.equal(after.quality.dataCompleteness, '20/30', 'both families applicable: +1 operational, +4 funnel available');
    assert.deepEqual(metricOf(after, 'data_completeness').value, metricOf(before, 'data_completeness').value);

    // Handmade-look: narrowed, unattributed, still PARTIAL.
    const handmadeAfter = findDecision(after, decisionIdentity(handmadeBefore));
    const delta = decisionEvidenceDelta(handmadeBefore, handmadeAfter);
    assert.equal(delta.sufficiencyLift, 'MATERIAL');
    assert.equal(delta.afterSufficiency, 'PARTIAL');
    assert.deepEqual(delta.addedMetricKeys, ['session_to_purchase_rate'], 'view_to_cart unavailable (no addToCart from Amazon)');
    assert.deepEqual(delta.addedSourceDomains, ['storefront']);
    assert.equal(delta.confidenceChanged || delta.priorityChanged || delta.classificationChanged, false);
    assert.deepEqual([handmadeAfter.classification, handmadeAfter.priority, handmadeAfter.confidence], ['OPPORTUNITY', 'MEDIUM', 'MEDIUM']);
    assert.deepEqual(handmadeAfter.knowledgeGaps, [
      'Storefront funnel behavior is observed across imported periods (session-to-purchase rate 6.67% (100 purchases of 1500 sessions)), '
      + 'but these aggregate outcomes are not attributed to this praised theme; whether it influences buyer behavior is unproven, and preference lift remains unmeasured.',
    ]);

    // Packaging: Sales & Traffic has no returns -> return incidence still unknown.
    const packagingAfter = findDecision(after, decisionIdentity(packagingBefore));
    const control = decisionEvidenceDelta(packagingBefore, packagingAfter);
    assert.equal(control.sufficiencyLift, 'NONE');
    assert.deepEqual(control.remainingKnowledgeGaps, packagingBefore.knowledgeGaps);
    assert.ok(!packagingAfter.verificationMetricKeys.includes('return_rate'));
    assert.equal(packagingAfter.decisionSufficiency, 'PARTIAL');

    // Boundaries.
    assert.equal(after.analytics.causalEligibility, 'INELIGIBLE');
    let causal = 0;
    JSON.stringify(after, (k, v) => { if (k === 'causalClaimSupported' && v === true) causal++; return v; });
    assert.equal(causal, 0);
    assert.equal(getProductCohortEligibility().eligible, false);
    for (const forbidden of ['amazon_sessions', 'amazon_page_views', 'amazon_unit_session_percentage', 'amazon_sales', 'conversion_rate']) assert.equal(metricOf(after, forbidden), undefined);

    // Delivery redaction: no raw rows, provider ids, account refs, or secrets.
    const serialized = JSON.stringify(after);
    assert.ok(!after.evidence.some((e) => ['operational_sales', 'storefront_funnel'].includes(e.evidenceType)));
    for (const leak of ['50001019999', 'amzn1.tortuga', 'acct-opaque-7', jan.provenance.documentSha256, 'B0SIBLING2', 'B0FIXPARNT', 'unitSessionPercentage', 'salesByAsin', 'amazon-sp-api', tmpDir, FIX]) {
      assert.ok(!serialized.includes(leak), `contract does not expose ${leak}`);
    }

    // Second REUSE: stable, no recomputation.
    const again = (await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent })).deliveryContract;
    assert.equal(dbState(dbPath).analyses, afterReuse.analyses);
    assert.deepEqual(again.intelligence.metrics, after.intelligence.metrics);

    // Exact repeat of the same report: NOOP end to end.
    const providerRows = dbState(dbPath).providerRows;
    const repeat = persistReport(dbPath, 'sales-traffic-2026-01-us.json', { reportId: '50001039999', fetchedAt: '2026-02-05T08:00:00.000Z' });
    assert.equal(repeat.batchStatus, 'NOOP');
    assert.equal(dbState(dbPath).providerRows, providerRows, 'no duplicate evidence');
    const third = (await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent })).deliveryContract;
    assert.equal(dbState(dbPath).analyses, afterReuse.analyses, 'NOOP does not invalidate');
    assert.deepEqual(findDecision(third, decisionIdentity(handmadeBefore)).knowledgeGaps, handmadeAfter.knowledgeGaps, 'no decision inflation');
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
