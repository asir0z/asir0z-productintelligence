// Foundation coexistence: storefront funnel evidence lives in the existing
// evidence store as BUSINESS_INTERNAL, derives canonical registry metrics, and
// flows through ProductIntelligenceResponse v1.0 as derived metrics only.
// Rows are persisted via the repository directly to exercise the store
// contract independent of the importer (the importer path is covered by
// import-storefront-funnel.test.js and golden-funnel-sufficiency-lift.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { bootstrapDefaultContext } from '../src/application/bootstrap-context.js';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { createStorefrontFunnelObservation, STOREFRONT_FUNNEL_EVIDENCE_TYPE, STOREFRONT_FUNNEL_SENSITIVITY } from '../src/domain/storefront-funnel.js';
import { STOREFRONT_FUNNEL_METRIC_KEYS, deriveStorefrontFunnelMetrics } from '../src/analysis/storefront-funnel-analyzer.js';
import { assertKnownMetricKey } from '../src/domain/metric-registry.js';
import { buildMetricSnapshot } from '../src/domain/metric-snapshot.js';
import { createDecisionItem } from '../src/domain/decision-output.js';
import { getProductCohortEligibility } from '../src/domain/segmentation.js';
import { decisionIdentity, decisionItemsOf, findDecision } from './helpers/decision-evidence-delta.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const silent = () => {};

test('storefront funnel evidence coexists with the existing store, registry, and v1.0 response', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pi-funnel-'));
  const dbPath = join(tmpDir, 'funnel.db');
  try {
    const before = (await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: RAW_FIXTURE, requestSource: 'test', dbPath, eventSink: silent })).deliveryContract;

    const db = initDb(dbPath);
    let rows;
    try {
      const repo = createRepository(db);
      const { channelAccount } = bootstrapDefaultContext(db, repo);
      const listing = repo.getListingByExternalId({ channelAccountId: channelAccount.id, externalId: 'B0FIXTURE1' });
      for (const period of [['2026-01-01', '2026-02-01', 100, 10], ['2026-02-01', '2026-03-01', 200, 40]]) {
        const observation = createStorefrontFunnelObservation({
          canonicalProductId: listing.id, source: 'store-a', measurementDefinition: 'sessions-v1',
          periodStart: period[0], periodEnd: period[1], sessions: period[2], purchases: period[3],
        });
        repo.recordEvidence({
          listingId: listing.id,
          evidenceType: STOREFRONT_FUNNEL_EVIDENCE_TYPE,
          sourceType: 'manual_import',
          sourceReference: 'local-import:store-a',
          normalizedValue: JSON.stringify(observation),
          sensitivity: STOREFRONT_FUNNEL_SENSITIVITY,
        });
      }
      rows = repo.getEvidenceByListing(listing.id, { evidenceType: STOREFRONT_FUNNEL_EVIDENCE_TYPE });
    } finally {
      db.close();
    }
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => r.sensitivity === 'BUSINESS_INTERNAL'));

    // Canonical metrics derive from stored rows and fit existing contracts.
    const metrics = deriveStorefrontFunnelMetrics(rows);
    for (const m of metrics) assertKnownMetricKey(m.key);
    const rate = metrics.find((m) => m.key === 'session_to_purchase_rate');
    assert.equal(rate.value.rate, 50 / 300);
    const snapshot = buildMetricSnapshot({ identity: { platform: 'amazon', externalId: 'B0FIXTURE1' }, metrics });
    assert.ok(snapshot.observations.some((o) => o.key === 'session_to_purchase_rate'));
    // A future decision may cite these keys as verification metrics.
    const item = createDecisionItem({ observation: 'o', evidenceIds: ['e'], opportunity: 'p', confidence: 'LOW', verificationMetricKeys: ['session_to_purchase_rate', 'add_to_cart_count'] });
    assert.deepEqual(item.verificationMetricKeys, ['session_to_purchase_rate', 'add_to_cart_count']);

    // Normal REUSE: same v1.0 shape; derived funnel metrics flow through,
    // raw funnel rows are never projected.
    const run = await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: null, apifyToken: null, requestSource: 'test', dbPath, eventSink: silent });
    assert.equal(run.ok, true);
    const after = run.deliveryContract;
    assert.equal(after.schemaVersion, '1.0');
    assert.deepEqual(Object.keys(after), Object.keys(before));
    assert.equal(after.execution.telemetry.acquisitionAttempted, 0);
    assert.equal(after.execution.telemetry.modelAttempted, 0);
    const ids = rows.map((r) => r.id);
    assert.ok(!after.evidence.some((e) => ids.includes(e.evidenceId) || e.evidenceType === STOREFRONT_FUNNEL_EVIDENCE_TYPE));
    assert.ok(!JSON.stringify(after).includes('"sessions":'));
    for (const key of STOREFRONT_FUNNEL_METRIC_KEYS) assert.ok(after.intelligence.metrics.some((m) => m.key === key), key);
    assert.equal(after.intelligence.metrics.find((m) => m.key === 'session_to_purchase_rate').value.rate, 50 / 300);

    // Only the praise decision may cite funnel evidence, and it stays PARTIAL.
    const handmadeBefore = decisionItemsOf(before).find((i) => /theme "handmade look"/.test(i.observation));
    const handmadeAfter = findDecision(after, decisionIdentity(handmadeBefore));
    assert.equal(handmadeAfter.decisionSufficiency, 'PARTIAL');
    for (const d of decisionItemsOf(after)) {
      if (d !== handmadeAfter) assert.ok(!d.evidenceIds.some((id) => ids.includes(id)));
    }

    // Observational aggregate evidence: no cohort, no causal eligibility.
    assert.equal(after.analytics.causalEligibility, 'INELIGIBLE');
    assert.equal(getProductCohortEligibility().eligible, false);
    assert.ok(!after.analytics.stagesCompleted.includes('CAUSAL'));
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
