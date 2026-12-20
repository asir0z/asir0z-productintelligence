import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { bootstrapDefaultContext } from '../src/application/bootstrap-context.js';
import { importStorefrontFunnelEvidence } from '../src/application/import-storefront-funnel-evidence.js';
import { importStorefrontFunnelFile } from '../src/application/import-storefront-funnel-file.js';
import { FUNNEL_CSV_HEADERS, parseFunnelCsv } from '../src/connectors/storefront-import/funnel-file.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';
import { STOREFRONT_FUNNEL_METRIC_KEYS } from '../src/analysis/storefront-funnel-analyzer.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FUNNEL = join(HERE, 'fixtures', 'funnel');

function setup() {
  const db = initDb(':memory:');
  const repo = createRepository(db);
  const tenant = repo.createTenant({ name: 'T' });
  const store = repo.createStore({ tenantId: tenant.id, name: 'S' });
  const account = repo.createChannelAccount({ storeId: store.id, platform: 'amazon' });
  const listing = repo.upsertListing({
    channelAccountId: account.id,
    canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: 'p' }).id,
    platform: 'amazon',
    externalId: 'B0123',
  });
  // Analytics product id -> listing; the importer never treats it as the listing id.
  const identityResolver = (id) => (id === 'GA-ITEM-1' ? listing : null);
  const run = (observations, opts = {}) => importStorefrontFunnelEvidence({ observations }, { db, identityResolver, source: 'store-a', ...opts });
  const stored = () => repo.getEvidenceByListing(listing.id, { evidenceType: 'storefront_funnel' });
  return { db, repo, listing, run, stored };
}

const JAN = { externalProductId: 'GA-ITEM-1', periodStart: '2026-01-01', periodEnd: '2026-02-01', sessions: 100, purchases: 10 };
const FEB = { ...JAN, periodStart: '2026-02-01', periodEnd: '2026-03-01', sessions: 200, purchases: 40 };
const metricOf = (rows, key) => analyzeListingSnapshot({ evidence: rows }).metrics.find((m) => m.key === key);

test('valid batch persists BUSINESS_INTERNAL storefront_funnel evidence with safe provenance', () => {
  const { run, stored, listing } = setup();
  const result = run([{ ...JAN, measurementDefinition: 'sessions-v1' }], { sourceFile: 'jan.json', contentSha256: 'b'.repeat(64), format: 'json', importedAt: '2026-03-01T00:00:00.000Z' });
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.telemetry.batchStatus, 'IMPORTED');
  assert.equal(result.telemetry.recordsImported, 1);
  assert.equal(result.telemetry.providerCalls, 0);
  const [row] = stored();
  assert.equal(row.source_type, 'manual_import');
  assert.equal(row.source_reference, 'local-import:store-a');
  assert.equal(row.sensitivity, 'BUSINESS_INTERNAL');
  assert.equal(row.captured_at, '2026-03-01T00:00:00.000Z');
  assert.deepEqual(JSON.parse(row.normalized_value), {
    canonicalProductId: listing.id,
    source: 'store-a',
    measurementDefinition: 'sessions-v1',
    periodStart: '2026-01-01T00:00:00.000Z',
    periodEnd: '2026-02-01T00:00:00.000Z',
    sessions: 100,
    purchases: 10,
  });
  assert.deepEqual(JSON.parse(row.raw_value), {
    recordRef: 'record 0', sourceFile: 'jan.json', contentSha256: 'b'.repeat(64), externalProductId: 'GA-ITEM-1', canonicalListingId: listing.id,
  });
});

test('partial observation keeps unknown measures absent; 0 stays an observed zero', () => {
  const { run, stored } = setup();
  run([{ externalProductId: 'GA-ITEM-1', periodStart: '2026-01-01', periodEnd: '2026-02-01', sessions: 50, addToCart: 0 }]);
  const value = JSON.parse(stored()[0].normalized_value);
  assert.equal(value.addToCart, 0);
  for (const m of ['impressions', 'productViews', 'checkoutStarts', 'purchases']) assert.ok(!(m in value), m);
});

test('unmapped identity (even an ASIN-looking id) is rejected before persistence', () => {
  const { run, stored } = setup();
  const result = run([{ ...JAN, externalProductId: 'B0123' }]);
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.error, 'UNMAPPED_PRODUCT_IDENTITY');
  assert.equal(stored().length, 0);
});

test('atomic: one bad record rejects the whole batch; errors never echo values', () => {
  const { run, stored } = setup();
  const result = run([JAN, { ...FEB, purchases: -77777 }]);
  assert.equal(result.status, 'REJECTED');
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].recordIndex, 1);
  assert.equal(result.errors[0].field, 'purchases');
  assert.ok(!JSON.stringify(result).includes('77777'));
  assert.equal(result.telemetry.recordsImported, 0);
  assert.equal(stored().length, 0);
});

test('record validation: no measures, fractional, unknown/provider/PII field, lenient dates, inverted period', () => {
  const { run } = setup();
  const code = (record) => run([record]).errors[0]?.code;
  assert.equal(code({ externalProductId: 'GA-ITEM-1', periodStart: '2026-01-01', periodEnd: '2026-02-01' }), 'MISSING_REQUIRED_FIELD');
  assert.equal(code({ ...JAN, sessions: 1.5 }), 'INVALID_SOURCE_DATA');
  assert.equal(code({ ...JAN, ga4ItemViewEvent: 3 }), 'INVALID_SOURCE_DATA');
  assert.equal(code({ ...JAN, customerEmail: 'x' }), 'INVALID_SOURCE_DATA');
  assert.equal(code({ ...JAN, treatment: 'A' }), 'INVALID_SOURCE_DATA');
  assert.equal(code({ ...JAN, periodStart: 'January 1 2026' }), 'INVALID_SOURCE_DATA');
  assert.equal(code({ ...JAN, periodStart: '2026-03-01' }), 'INVALID_SOURCE_DATA');
  assert.equal(code({ ...JAN, externalProductId: undefined }), 'MISSING_REQUIRED_FIELD');
});

test('exact re-import is a NOOP; adjacent periods are allowed', () => {
  const { run, stored } = setup();
  assert.equal(run([JAN, FEB]).telemetry.batchStatus, 'IMPORTED');
  const again = run([JAN, FEB]);
  assert.equal(again.status, 'SUCCESS');
  assert.equal(again.telemetry.batchStatus, 'NOOP');
  assert.equal(again.telemetry.recordsSkippedIdempotent, 2);
  assert.equal(stored().length, 2);
  // missing vs zero is a different observation, not a duplicate
  const { run: run2 } = setup();
  run2([{ ...JAN, purchases: undefined, sessions: 100 }]);
  assert.equal(run2([{ ...JAN, purchases: 0 }]).error, 'CONFLICTING_OBSERVATION');
});

test('conflict: same source/product/definition/period with different values is never overwritten', () => {
  const { run, stored } = setup();
  run([JAN]);
  const result = run([{ ...JAN, purchases: 11 }]);
  assert.equal(result.error, 'CONFLICTING_OBSERVATION');
  assert.equal(JSON.parse(stored()[0].normalized_value).purchases, 10);
  // within one batch too
  const { run: fresh, stored: freshStored } = setup();
  assert.equal(fresh([JAN, { ...JAN, purchases: 12 }]).error, 'CONFLICTING_OBSERVATION');
  assert.equal(freshStored().length, 0);
});

test('overlap: same series with overlapping periods fails safely', () => {
  const { run, stored } = setup();
  run([JAN]);
  const result = run([{ ...JAN, periodStart: '2026-01-15', periodEnd: '2026-02-15' }]);
  assert.equal(result.error, 'OVERLAPPING_PERIOD');
  assert.equal(stored().length, 1);
});

test('one source series carries one measurementDefinition; another definition is INCOMPATIBLE_SOURCE_SEMANTICS', () => {
  const { run, stored } = setup();
  run([{ ...JAN, measurementDefinition: 'sessions-v1' }]);
  const result = run([{ ...FEB, measurementDefinition: 'sessions-v2' }]);
  assert.equal(result.error, 'INCOMPATIBLE_SOURCE_SEMANTICS');
  assert.equal(run([{ ...FEB }]).error, 'INCOMPATIBLE_SOURCE_SEMANTICS', 'absent definition is not the same definition');
  assert.equal(stored().length, 1);
});

test('two sources import independently but never form an additive funnel', () => {
  const { run, stored } = setup();
  run([JAN]);
  assert.equal(run([{ ...JAN, purchases: 20 }], { source: 'store-b' }).telemetry.batchStatus, 'IMPORTED');
  const rows = stored();
  assert.equal(rows.length, 2);
  for (const key of ['storefront_sessions', 'purchase_count', 'session_to_purchase_rate']) {
    const m = metricOf(rows, key);
    assert.equal(m.state, 'UNAVAILABLE');
    assert.match(m.reason, /^MULTIPLE_FUNNEL_SOURCES/);
  }
});

test('dry run plans without persisting', () => {
  const { run, stored } = setup();
  const result = run([JAN, FEB], { dryRun: true });
  assert.equal(result.telemetry.dryRun, true);
  assert.equal(result.telemetry.recordsPlanned, 2);
  assert.equal(result.telemetry.recordsImported, 0);
  assert.equal(stored().length, 0);
});

test('bad source label and empty input are batch-level rejections', () => {
  const { run } = setup();
  assert.equal(run([JAN], { source: '../etc' }).error, 'INVALID_SOURCE_DATA');
  assert.equal(run([]).error, 'INVALID_SOURCE_DATA');
});

// ---------------------------------------------------------------- file layer

test('funnel CSV: exact headers, empty cells UNKNOWN, formula-like cells stay strings', () => {
  assert.deepEqual([...FUNNEL_CSV_HEADERS], ['externalProductId', 'periodStart', 'periodEnd', 'measurementDefinition', 'impressions', 'sessions', 'productViews', 'addToCart', 'checkoutStarts', 'purchases']);
  const parsed = parseFunnelCsv('externalProductId,periodStart,periodEnd,sessions,addToCart,purchases\nX,2026-01-01,2026-02-01,10,,0\n');
  assert.deepEqual(parsed.observations[0], { externalProductId: 'X', periodStart: '2026-01-01', periodEnd: '2026-02-01', sessions: 10, purchases: 0 });
  assert.equal(parseFunnelCsv('externalProductId,periodStart,periodEnd,sessions\nX,2026-01-01,2026-02-01,=1+1\n').observations[0].sessions, '=1+1');
  assert.throws(() => parseFunnelCsv('externalProductId,periodStart,periodEnd,Sessions\n'), /unsupported column/);
  assert.throws(() => parseFunnelCsv('externalProductId,periodStart,periodEnd,sessions,sessions\n'), /duplicate column/);
  assert.throws(() => parseFunnelCsv('externalProductId,periodStart,sessions\n'), (e) => e.code === 'MISSING_REQUIRED_FIELD');
});

function withDb(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-funnel-file-'));
  const dbPath = join(dir, 'f.db');
  const db = initDb(dbPath);
  const repo = createRepository(db);
  const { tenant, channelAccount } = bootstrapDefaultContext(db, repo);
  const listing = repo.upsertListing({ channelAccountId: channelAccount.id, canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: 'p' }).id, platform: 'amazon', externalId: 'B0FIXTURE1' });
  db.close();
  const rows = () => {
    const d = initDb(dbPath);
    try {
      return createRepository(d).getEvidenceByListing(listing.id, { evidenceType: 'storefront_funnel' });
    } finally {
      d.close();
    }
  };
  try {
    return fn({ dir, dbPath, rows });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const fileImport = (dbPath, file, extra = {}) =>
  importStorefrontFunnelFile({ filePath: join(FUNNEL, file), source: 'store-golden', mappingPath: join(FUNNEL, 'mapping.json'), dbPath, ...extra });

test('file import: JSON and CSV of the same history derive identical metrics', () => {
  const funnelValues = (rows) => analyzeListingSnapshot({ evidence: rows }).metrics
    .filter((m) => STOREFRONT_FUNNEL_METRIC_KEYS.includes(m.key))
    .map((m) => [m.key, m.state, m.value, m.evidenceIds.length]);
  const fromJson = withDb(({ dbPath, rows }) => {
    const json = fileImport(dbPath, 'golden-six-months.json');
    assert.equal(json.telemetry.recordsImported, 6);
    assert.equal(json.provenance.sourceFile, 'golden-six-months.json');
    assert.match(json.provenance.contentSha256, /^[0-9a-f]{64}$/);
    // The same records via CSV share the observation identity: NOOP.
    const csv = fileImport(dbPath, 'golden-six-months.csv');
    assert.equal(csv.telemetry.batchStatus, 'NOOP');
    assert.equal(csv.telemetry.recordsSkippedIdempotent, 6);
    assert.equal(rows().length, 6);
    for (const raw of rows().map((r) => JSON.parse(r.raw_value))) {
      assert.equal(raw.sourceFile, 'golden-six-months.json');
      assert.ok(!JSON.stringify(raw).includes(FUNNEL), 'basename only');
    }
    return funnelValues(rows());
  });
  const fromCsv = withDb(({ dbPath, rows }) => {
    assert.equal(fileImport(dbPath, 'golden-six-months.csv').telemetry.recordsImported, 6);
    return funnelValues(rows());
  });
  assert.deepEqual(fromCsv, fromJson);
  assert.ok(fromJson.every(([, , , n]) => n === 6));
});

test('file import: CSV with empty cell imports unknown, not zero', () => withDb(({ dbPath, rows }) => {
  assert.equal(fileImport(dbPath, 'partial-with-empty-cells.csv').telemetry.recordsImported, 1);
  const value = JSON.parse(rows()[0].normalized_value);
  assert.equal(value.purchases, 0);
  assert.ok(!('addToCart' in value));
}));

test('file import: formula cell, unmapped ASIN-looking id, missing mapping, bad format, oversize -> coded rejection, nothing persisted', () => withDb(({ dir, dbPath, rows }) => {
  assert.equal(fileImport(dbPath, 'formula.csv').error, 'INVALID_SOURCE_DATA');
  assert.equal(fileImport(dbPath, 'unmapped.json').error, 'UNMAPPED_PRODUCT_IDENTITY');
  assert.equal(fileImport(dbPath, 'golden-six-months.json', { mappingPath: null }).error, 'UNMAPPED_PRODUCT_IDENTITY');
  assert.equal(fileImport(dbPath, 'mapping.json', { format: 'xml' }).error, 'INVALID_SOURCE_DATA');
  assert.equal(fileImport(dbPath, 'golden-six-months.json', { maxBytes: 64 }).error, 'INVALID_SOURCE_DATA');
  const notArray = join(dir, 'obj.json');
  writeFileSync(notArray, '{"sessions": 1}');
  assert.equal(importStorefrontFunnelFile({ filePath: notArray, source: 's', mappingPath: join(FUNNEL, 'mapping.json'), dbPath }).error, 'INVALID_SOURCE_DATA');
  assert.equal(rows().length, 0);
}));
