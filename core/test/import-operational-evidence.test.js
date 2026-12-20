import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { importOperationalEvidence, normalizeOperationalRecord } from '../src/application/import-operational-evidence.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';

function setup(externalIds = ['B0123']) {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'T' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'S' });
  const account = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const listings = new Map();
  for (const externalId of externalIds) {
    listings.set(externalId, repo.upsertListing({
      channelAccountId: account.id,
      canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: externalId }).id,
      platform: 'amazon',
      externalId,
    }));
  }
  // SKU -> listing; the importer never treats the SKU itself as the listing id.
  const mapping = { 'SKU-1': 'B0123', 'SKU-2': 'B0456' };
  const identityResolver = (sku) => listings.get(mapping[sku]) ?? null;
  const run = (observations, opts = {}) => importOperationalEvidence({ observations }, { db, identityResolver, source: 'seller-a', ...opts });
  const stored = (externalId = 'B0123') => repo.getEvidenceByListing(listings.get(externalId).id, { evidenceType: 'operational_sales' });
  return { db, repo, listings, run, stored };
}

const JAN = { externalProductId: 'SKU-1', periodStart: '2026-01-01', periodEnd: '2026-02-01', unitsSold: 100, returnUnits: 5, grossRevenue: { amount: 1000, currency: 'USD' } };

test('valid batch persists operational_sales evidence with provenance', () => {
  const { run, stored, listings } = setup();
  const result = run([JAN], { sourceFile: 'jan.json', contentSha256: 'a'.repeat(64), format: 'json', importedAt: '2026-03-01T00:00:00.000Z' });
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.telemetry.batchStatus, 'IMPORTED');
  assert.equal(result.telemetry.recordsImported, 1);
  assert.equal(result.telemetry.providerCalls, 0);
  const [row] = stored();
  assert.equal(row.source_type, 'manual_import');
  assert.equal(row.source_reference, 'local-import:seller-a');
  assert.equal(row.sensitivity, 'BUSINESS_INTERNAL');
  assert.equal(row.captured_at, '2026-03-01T00:00:00.000Z'); // capture time, not the period
  assert.deepEqual(JSON.parse(row.normalized_value), {
    externalProductId: 'SKU-1',
    periodStart: '2026-01-01T00:00:00.000Z',
    periodEnd: '2026-02-01T00:00:00.000Z',
    unitsSold: 100,
    returnUnits: 5,
    grossRevenue: { amount: 1000, currency: 'USD' },
  });
  assert.deepEqual(JSON.parse(row.raw_value), {
    recordRef: 'record 0',
    sourceFile: 'jan.json',
    contentSha256: 'a'.repeat(64),
    externalProductId: 'SKU-1',
    canonicalListingId: listings.get('B0123').id,
  });
});

test('missing externalProductId -> MISSING_REQUIRED_FIELD, nothing persisted', () => {
  const { run, stored } = setup();
  const { externalProductId, ...rest } = JAN;
  const result = run([rest]);
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.errors[0].code, 'MISSING_REQUIRED_FIELD');
  assert.equal(result.errors[0].field, 'externalProductId');
  assert.equal(stored().length, 0);
});

test('unmapped identity -> UNMAPPED_PRODUCT_IDENTITY; an ASIN-looking SKU is not assumed canonical', () => {
  const { run, stored } = setup();
  const result = run([{ ...JAN, externalProductId: 'B0123' }]);
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.errors[0].code, 'UNMAPPED_PRODUCT_IDENTITY');
  assert.equal(stored().length, 0);
});

test('field validation errors are coded, located, and never echo values', () => {
  const cases = [
    [{ ...JAN, periodStart: '2026-02-01', periodEnd: '2026-01-01' }, 'INVALID_SOURCE_DATA', 'periodEnd'],
    [{ ...JAN, periodEnd: '2026-01-01' }, 'INVALID_SOURCE_DATA', 'periodEnd'],
    [{ ...JAN, periodStart: '01/01/2026' }, 'INVALID_SOURCE_DATA', 'periodStart'],
    [{ ...JAN, unitsSold: '=1+1' }, 'INVALID_SOURCE_DATA', 'unitsSold'],
    [{ ...JAN, unitsSold: 1.5 }, 'INVALID_SOURCE_DATA', 'unitsSold'],
    [{ ...JAN, returnUnits: -1 }, 'INVALID_SOURCE_DATA', 'returnUnits'],
    [{ ...JAN, grossRevenue: { amount: 10 } }, 'MISSING_REQUIRED_FIELD', 'grossRevenue.currency'],
    [{ ...JAN, grossRevenue: { amount: 10, currency: '$' } }, 'INVALID_SOURCE_DATA', 'grossRevenue.currency'],
    [{ ...JAN, refundAmount: 50 }, 'INVALID_SOURCE_DATA', null],
    [{ externalProductId: 'SKU-1', periodStart: '2026-01-01', periodEnd: '2026-02-01' }, 'MISSING_REQUIRED_FIELD', null],
  ];
  for (const [record, code, field] of cases) {
    const { run, stored } = setup();
    const result = run([record]);
    assert.equal(result.status, 'REJECTED', JSON.stringify(record));
    assert.equal(result.errors[0].code, code, JSON.stringify(record));
    assert.equal(result.errors[0].field, field, JSON.stringify(record));
    assert.ok(!result.errors[0].message.includes('=1+1'));
    assert.ok(!('stack' in result.errors[0]));
    assert.equal(stored().length, 0);
  }
});

test('UNKNOWN != ZERO: missing returnUnits stays absent; returnUnits 0 is an observed zero', () => {
  const unknown = normalizeOperationalRecord({ externalProductId: 'SKU-1', periodStart: '2026-01-01', periodEnd: '2026-02-01', unitsSold: 10 });
  assert.equal('returnUnits' in unknown, false);
  const zero = normalizeOperationalRecord({ externalProductId: 'SKU-1', periodStart: '2026-01-01', periodEnd: '2026-02-01', unitsSold: 10, returnUnits: 0 });
  assert.equal(zero.returnUnits, 0);

  const rate = (obs) => analyzeListingSnapshot({ evidence: [{ id: 'e1', evidence_type: 'operational_sales', normalized_value: JSON.stringify(obs) }] })
    .metrics.find((m) => m.key === 'return_rate');
  assert.equal(rate(unknown).state, 'UNAVAILABLE');
  assert.equal(rate(zero).state, 'AVAILABLE');
  assert.equal(rate(zero).value.ratio, 0);

  // and a stored "unknown" never equals a re-import claiming zero
  const { run } = setup();
  run([{ ...JAN, returnUnits: undefined }]);
  const result = run([{ ...JAN, returnUnits: 0 }]);
  assert.equal(result.errors[0].code, 'CONFLICTING_OBSERVATION');
});

test('idempotent re-import: exact duplicate is a NOOP and derived metrics are unchanged', () => {
  const { run, stored } = setup();
  const FEB = { ...JAN, periodStart: '2026-02-01', periodEnd: '2026-03-01', unitsSold: 50, returnUnits: 1, grossRevenue: { amount: 500, currency: 'USD' } };
  assert.equal(run([JAN, FEB]).telemetry.recordsImported, 2);
  const metricsBefore = analyzeListingSnapshot({ evidence: stored() }).metrics.filter((m) => ['units_sold', 'gross_revenue', 'return_rate'].includes(m.key)).map(({ computedAt, ...m }) => m);

  // same period written as a full timestamp is the same identity
  const again = run([{ ...JAN, periodStart: '2026-01-01T00:00:00Z' }, FEB]);
  assert.equal(again.status, 'SUCCESS');
  assert.equal(again.telemetry.batchStatus, 'NOOP');
  assert.equal(again.telemetry.recordsImported, 0);
  assert.equal(again.telemetry.recordsSkippedIdempotent, 2);
  assert.equal(stored().length, 2);
  const metricsAfter = analyzeListingSnapshot({ evidence: stored() }).metrics.filter((m) => ['units_sold', 'gross_revenue', 'return_rate'].includes(m.key)).map(({ computedAt, ...m }) => m);
  assert.deepEqual(metricsAfter, metricsBefore);
  assert.equal(metricsAfter.find((m) => m.key === 'units_sold').value.count, 150);
});

test('exact duplicate inside one batch is skipped, not double-counted', () => {
  const { run, stored } = setup();
  const result = run([JAN, { ...JAN }]);
  assert.equal(result.telemetry.recordsImported, 1);
  assert.equal(result.telemetry.recordsSkippedIdempotent, 1);
  assert.equal(stored().length, 1);
});

test('conflicting duplicate -> CONFLICTING_OBSERVATION, no overwrite, no partial commit', () => {
  const { run, stored } = setup();
  run([JAN]);
  const MAR = { ...JAN, periodStart: '2026-03-01', periodEnd: '2026-04-01' };
  const result = run([MAR, { ...JAN, unitsSold: 150 }]);
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'CONFLICTING_OBSERVATION');
  assert.equal(result.errors[0].recordIndex, 1);
  const rows = stored();
  assert.equal(rows.length, 1); // MAR (valid) was not committed either
  assert.equal(JSON.parse(rows[0].normalized_value).unitsSold, 100);
});

test('same-source overlap is rejected; adjacent half-open periods are allowed', () => {
  const { run, stored } = setup();
  assert.equal(run([JAN]).status, 'SUCCESS');
  const overlap = run([{ ...JAN, periodStart: '2026-01-15', periodEnd: '2026-02-15' }]);
  assert.equal(overlap.status, 'REJECTED');
  assert.equal(overlap.errors[0].code, 'OVERLAPPING_PERIOD');
  const adjacent = run([{ ...JAN, periodStart: '2026-02-01', periodEnd: '2026-03-01' }]);
  assert.equal(adjacent.status, 'SUCCESS');
  assert.equal(adjacent.telemetry.recordsImported, 1);
  assert.equal(stored().length, 2);

  const inBatch = setup().run([
    { ...JAN, periodStart: '2026-01-01', periodEnd: '2026-01-08' },
    { ...JAN, periodStart: '2026-01-05', periodEnd: '2026-01-12' },
  ]);
  assert.equal(inBatch.errors[0].code, 'OVERLAPPING_PERIOD');
});

test('CURRENCY_MISMATCH: one source series cannot mix currencies (batch and stored)', () => {
  const { run, stored } = setup();
  const FEB_EUR = { ...JAN, periodStart: '2026-02-01', periodEnd: '2026-03-01', grossRevenue: { amount: 900, currency: 'EUR' } };
  const inBatch = run([JAN, FEB_EUR]);
  assert.equal(inBatch.status, 'REJECTED');
  assert.ok(inBatch.errors.some((e) => e.code === 'CURRENCY_MISMATCH'));
  assert.equal(stored().length, 0);

  run([JAN]);
  const later = run([FEB_EUR]);
  assert.equal(later.errors[0].code, 'CURRENCY_MISMATCH');
  assert.equal(stored().length, 1);
});

test('a different source may persist an overlapping period (safety is at aggregation)', () => {
  const { run, stored } = setup();
  run([JAN]);
  const other = run([JAN], { source: 'seller-b' });
  assert.equal(other.status, 'SUCCESS');
  assert.equal(other.telemetry.recordsImported, 1);
  assert.equal(stored().length, 2);
});

test('dry run validates against the real database but persists nothing', () => {
  const { run, stored } = setup();
  run([JAN]);
  const FEB = { ...JAN, periodStart: '2026-02-01', periodEnd: '2026-03-01' };
  const dry = run([JAN, FEB], { dryRun: true });
  assert.equal(dry.status, 'SUCCESS');
  assert.equal(dry.telemetry.dryRun, true);
  assert.equal(dry.telemetry.batchStatus, 'IMPORTED');
  assert.equal(dry.telemetry.recordsPlanned, 1);
  assert.equal(dry.telemetry.recordsSkippedIdempotent, 1);
  assert.equal(dry.telemetry.recordsImported, 0);
  assert.equal(stored().length, 1);

  const dryConflict = run([{ ...JAN, unitsSold: 1 }], { dryRun: true });
  assert.equal(dryConflict.errors[0].code, 'CONFLICTING_OBSERVATION');
  assert.equal(stored().length, 1);
});

test('atomic rollback: valid A + invalid B persists neither (validation failure)', () => {
  const { run, stored } = setup(['B0123', 'B0456']);
  const result = run([JAN, { ...JAN, externalProductId: 'SKU-2', unitsSold: -5 }]);
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.telemetry.recordsRejected, 1);
  assert.equal(result.telemetry.recordsValidated, 1);
  assert.equal(stored('B0123').length, 0);
  assert.equal(stored('B0456').length, 0);
});

test('atomic rollback: a persistence failure mid-batch rolls back the earlier write', () => {
  const { db, repo, listings, stored } = setup();
  const identityResolver = (sku) => (sku === 'SKU-1' ? listings.get('B0123') : { id: 'no-such-listing' });
  const result = importOperationalEvidence({
    observations: [JAN, { ...JAN, externalProductId: 'SKU-X' }],
  }, { db, repo, identityResolver, source: 'seller-a' });
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.error, 'TRANSACTION_FAILED');
  assert.equal(result.telemetry.recordsImported, 0);
  assert.equal(stored().length, 0);
  // the connection is usable again (transaction closed)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM evidence').get().n, 0);
});

test('batch-level input errors are INVALID_SOURCE_DATA', () => {
  const { run } = setup();
  assert.equal(run([]).error, 'INVALID_SOURCE_DATA');
  assert.equal(run([JAN], { source: '../etc' }).error, 'INVALID_SOURCE_DATA');
});
