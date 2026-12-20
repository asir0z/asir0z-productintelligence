// Provider-independent revision / supersede policy for the canonical import
// boundaries (operational_sales, storefront_funnel). Fixture-first: no
// provider, no network. A revision never deletes or rewrites evidence — it
// appends a row that cites the row it replaces, and reads return only the
// current row per observation key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { importOperationalEvidence } from '../src/application/import-operational-evidence.js';
import { importStorefrontFunnelEvidence } from '../src/application/import-storefront-funnel-evidence.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';

function setup() {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'T' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'S' });
  const account = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const listing = repo.upsertListing({
    channelAccountId: account.id,
    canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: 'P' }).id,
    platform: 'amazon',
    externalId: 'B0123',
  });
  const identityResolver = (id) => (id === 'SKU-1' ? listing : null);
  const ops = (observations, opts = {}) => importOperationalEvidence({ observations }, { db, identityResolver, source: 'seller-a', ...opts });
  const funnel = (observations, opts = {}) => importStorefrontFunnelEvidence({ observations }, { db, identityResolver, source: 'analytics-a', ...opts });
  const rows = (evidenceType, opts) => repo.getEvidenceByListing(listing.id, { evidenceType, ...opts });
  const metricOf = (key) => analyzeListingSnapshot({
    evidence: [...rows('operational_sales'), ...rows('storefront_funnel')],
  }).metrics.find((m) => m.key === key);
  return { db, repo, listing, ops, funnel, rows, metricOf };
}

const JAN = { externalProductId: 'SKU-1', periodStart: '2026-01-01', periodEnd: '2026-02-01', unitsSold: 100, returnUnits: 5 };
const FEB = { ...JAN, periodStart: '2026-02-01', periodEnd: '2026-03-01', unitsSold: 80, returnUnits: 2 };
const WINDOW = { revisableFrom: '2026-02-01' }; // FEB revisable, JAN closed
const AT = (d) => ({ importedAt: `2026-${d}T00:00:00.000Z` });

test('default policy is unchanged: a changed value is CONFLICTING_OBSERVATION and nothing is superseded', () => {
  const { ops, rows } = setup();
  ops([FEB]);
  const result = ops([{ ...FEB, unitsSold: 81 }]);
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.errors[0].code, 'CONFLICTING_OBSERVATION');
  assert.equal(rows('operational_sales', { includeSuperseded: true }).length, 1);
});

test('exact re-import under a revision policy is a NOOP (no new row, no supersession)', () => {
  const { ops, rows } = setup();
  ops([JAN, FEB], { revisionPolicy: WINDOW });
  const again = ops([JAN, FEB], { revisionPolicy: WINDOW });
  assert.equal(again.status, 'SUCCESS');
  assert.equal(again.telemetry.batchStatus, 'NOOP');
  assert.equal(again.telemetry.recordsSkippedIdempotent, 2);
  assert.equal(again.telemetry.recordsSuperseded, 0);
  assert.equal(rows('operational_sales', { includeSuperseded: true }).length, 2);
});

test('revision inside the window appends a row citing the superseded row; the old row is kept unchanged', () => {
  const { ops, rows, repo } = setup();
  ops([FEB], AT('03-01'));
  const [original] = rows('operational_sales');
  const result = ops([{ ...FEB, unitsSold: 83 }], { revisionPolicy: WINDOW, ...AT('03-05') });

  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.telemetry.batchStatus, 'IMPORTED');
  assert.equal(result.telemetry.recordsImported, 1);
  assert.equal(result.telemetry.recordsSuperseded, 1);

  const current = rows('operational_sales');
  assert.equal(current.length, 1);
  assert.equal(current[0].supersedes_evidence_id, original.id);
  assert.equal(JSON.parse(current[0].normalized_value).unitsSold, 83);
  assert.equal(current[0].captured_at, '2026-03-05T00:00:00.000Z');

  // Audit trail: the superseded row still exists, byte-for-byte.
  const all = rows('operational_sales', { includeSuperseded: true });
  assert.deepEqual(all.map((r) => r.id), [original.id, current[0].id]);
  assert.deepEqual(repo.getEvidence(original.id), original);
  assert.equal(original.supersedes_evidence_id, null);
});

test('analysis sees only the current revision — superseded values are never summed in', () => {
  const { ops, metricOf } = setup();
  ops([JAN, FEB]);
  assert.equal(metricOf('units_sold').value.count, 180);
  ops([{ ...FEB, unitsSold: 90 }], { revisionPolicy: WINDOW });
  const units = metricOf('units_sold');
  assert.equal(units.value.count, 190);
  assert.equal(units.evidenceIds.length, 2);
});

test('revision chain: re-sending the current value is a NOOP; reverting supersedes again with a traceable chain', () => {
  const { ops, rows } = setup();
  ops([FEB]);
  ops([{ ...FEB, unitsSold: 90 }], { revisionPolicy: WINDOW });
  const sameAgain = ops([{ ...FEB, unitsSold: 90 }], { revisionPolicy: WINDOW });
  assert.equal(sameAgain.telemetry.batchStatus, 'NOOP');

  // The original value is no longer current, so it is a revision, not a duplicate.
  const revert = ops([FEB], { revisionPolicy: WINDOW });
  assert.equal(revert.telemetry.recordsSuperseded, 1);
  const all = rows('operational_sales', { includeSuperseded: true });
  assert.equal(all.length, 3);
  assert.equal(all[0].supersedes_evidence_id, null);
  assert.equal(all[1].supersedes_evidence_id, all[0].id);
  assert.equal(all[2].supersedes_evidence_id, all[1].id);
  assert.deepEqual(rows('operational_sales').map((r) => r.id), [all[2].id]);
});

test('a changed value outside the revision window stays CONFLICTING_OBSERVATION; nothing persisted', () => {
  const { ops, rows } = setup();
  ops([JAN, FEB]);
  const result = ops([{ ...JAN, unitsSold: 101 }, { ...FEB, unitsSold: 81 }], { revisionPolicy: WINDOW });
  assert.equal(result.status, 'REJECTED');
  assert.deepEqual(result.errors.map((e) => [e.recordIndex, e.code]), [[0, 'CONFLICTING_OBSERVATION']]);
  // Atomic: the in-window FEB revision in the same batch was not committed either.
  assert.equal(rows('operational_sales', { includeSuperseded: true }).length, 2);
});

test('UNKNOWN != ZERO: a revision may set an observed 0 but may not turn an observed value into unknown', () => {
  const { ops, rows } = setup();
  ops([FEB]);
  const { returnUnits, ...withoutReturns } = FEB;
  const dropped = ops([withoutReturns], { revisionPolicy: WINDOW });
  assert.equal(dropped.status, 'REJECTED');
  assert.equal(dropped.errors[0].code, 'CONFLICTING_OBSERVATION');
  assert.match(dropped.errors[0].message, /unknown/);
  assert.equal(rows('operational_sales', { includeSuperseded: true }).length, 1);

  const zero = ops([{ ...FEB, returnUnits: 0 }], { revisionPolicy: WINDOW });
  assert.equal(zero.status, 'SUCCESS');
  assert.equal(JSON.parse(rows('operational_sales')[0].normalized_value).returnUnits, 0);
});

test('a revision may add a previously unknown measure', () => {
  const { ops, rows } = setup();
  const { returnUnits, ...withoutReturns } = FEB;
  ops([withoutReturns]);
  const result = ops([FEB], { revisionPolicy: WINDOW });
  assert.equal(result.telemetry.recordsSuperseded, 1);
  assert.equal(JSON.parse(rows('operational_sales')[0].normalized_value).returnUnits, 2);
});

test('two different values for one key inside a single batch still conflict (only stored rows are revisable)', () => {
  const { ops, rows } = setup();
  const result = ops([FEB, { ...FEB, unitsSold: 81 }], { revisionPolicy: WINDOW });
  assert.equal(result.errors[0].code, 'CONFLICTING_OBSERVATION');
  assert.equal(rows('operational_sales').length, 0);
});

test('revisions are per source series: another source is never superseded', () => {
  const { ops, rows } = setup();
  ops([FEB], { source: 'seller-b' });
  const result = ops([{ ...FEB, unitsSold: 81 }], { revisionPolicy: WINDOW });
  assert.equal(result.telemetry.recordsSuperseded, 0);
  assert.equal(rows('operational_sales').length, 2);
});

test('dry run plans the supersession but persists nothing', () => {
  const { ops, rows } = setup();
  ops([FEB]);
  const result = ops([{ ...FEB, unitsSold: 81 }], { revisionPolicy: WINDOW, dryRun: true });
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.telemetry.recordsPlanned, 1);
  assert.equal(result.telemetry.recordsSuperseded, 1);
  assert.equal(result.telemetry.recordsImported, 0);
  assert.equal(rows('operational_sales', { includeSuperseded: true }).length, 1);
});

test('an invalid revision policy is a programming error, raised before any write', () => {
  const { ops, rows } = setup();
  assert.throws(() => ops([FEB], { revisionPolicy: { revisableFrom: 'last month' } }), /revisableFrom/);
  assert.throws(() => ops([FEB], { revisionPolicy: {} }), /revisableFrom/);
  assert.equal(rows('operational_sales').length, 0);
});

const FUNNEL_FEB = { externalProductId: 'SKU-1', periodStart: '2026-02-01', periodEnd: '2026-03-01', sessions: 200, purchases: 10 };

test('funnel: revision inside the window supersedes; derived rate uses only the current row', () => {
  const { funnel, rows, metricOf } = setup();
  funnel([FUNNEL_FEB]);
  const [original] = rows('storefront_funnel');
  const result = funnel([{ ...FUNNEL_FEB, purchases: 20 }], { revisionPolicy: WINDOW });
  assert.equal(result.telemetry.recordsSuperseded, 1);
  const current = rows('storefront_funnel');
  assert.equal(current.length, 1);
  assert.equal(current[0].supersedes_evidence_id, original.id);
  assert.equal(metricOf('session_to_purchase_rate').value.rate, 0.1);
  assert.equal(rows('storefront_funnel', { includeSuperseded: true }).length, 2);
});

test('funnel: exact re-import is a NOOP; dropping an observed measure and changing the definition are rejected', () => {
  const { funnel, rows } = setup();
  funnel([FUNNEL_FEB]);
  assert.equal(funnel([FUNNEL_FEB], { revisionPolicy: WINDOW }).telemetry.batchStatus, 'NOOP');

  const { purchases, ...withoutPurchases } = FUNNEL_FEB;
  const dropped = funnel([withoutPurchases], { revisionPolicy: WINDOW });
  assert.equal(dropped.errors[0].code, 'CONFLICTING_OBSERVATION');

  const redefined = funnel([{ ...FUNNEL_FEB, purchases: 20, measurementDefinition: 'other-def' }], { revisionPolicy: WINDOW });
  assert.equal(redefined.errors[0].code, 'INCOMPATIBLE_SOURCE_SEMANTICS');
  assert.equal(rows('storefront_funnel', { includeSuperseded: true }).length, 1);
});

test('funnel: outside the window a changed value stays CONFLICTING_OBSERVATION', () => {
  const { funnel } = setup();
  const jan = { ...FUNNEL_FEB, periodStart: '2026-01-01', periodEnd: '2026-02-01' };
  funnel([jan]);
  const result = funnel([{ ...jan, purchases: 11 }], { revisionPolicy: WINDOW });
  assert.equal(result.errors[0].code, 'CONFLICTING_OBSERVATION');
});
