import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

import {
  parseCsvRows,
  parseOperationalCsv,
  parseOperationalJson,
  readBoundedFile,
  readIdentityMapping,
} from '../src/connectors/operational-import/operational-file.js';
import { importOperationalFile } from '../src/application/import-operational-file.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';
import { bootstrapDefaultContext } from '../src/application/bootstrap-context.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures', 'operational');
const MAP = join(FIX, 'mapping.json');

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'pi-opimport-'));
  const dbPath = join(dir, 'test.db');
  const db = initDb(dbPath);
  const repo = createRepository(db);
  const { tenant, channelAccount } = bootstrapDefaultContext(db, repo);
  const listing = repo.upsertListing({
    channelAccountId: channelAccount.id,
    canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: 'P' }).id,
    platform: 'amazon',
    externalId: 'B0FIXTURE1',
  });
  db.close();
  const rows = () => {
    const d = initDb(dbPath);
    try {
      return createRepository(d).getEvidenceByListing(listing.id, { evidenceType: 'operational_sales' });
    } finally {
      d.close();
    }
  };
  return { dir, dbPath, rows, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const metric = (rows, key) => analyzeListingSnapshot({ evidence: rows }).metrics.find((m) => m.key === key);

test('CSV parser: quoted fields, escaped quotes, embedded commas/newlines, CRLF', () => {
  const rows = parseCsvRows('a,b,c\r\n"x,1","he said ""hi""","multi\nline"\r\n\r\n');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['x,1', 'he said "hi"', 'multi\nline']]);
  assert.throws(() => parseCsvRows('a\n"open'), /unterminated/);
  assert.throws(() => parseCsvRows('a\n"x"y'), /after a closing quote/);
  assert.throws(() => parseCsvRows('a\nx"y'), /quote inside/);
});

test('CSV canonical headers: exact, no duplicates, required present, unknown rejected', () => {
  assert.throws(() => parseOperationalCsv('externalProductId,periodStart,periodEnd,periodEnd\n'), /duplicate/);
  assert.throws(() => parseOperationalCsv('ExternalProductId,periodStart,periodEnd\n'), /unsupported column/);
  assert.throws(() => parseOperationalCsv('externalProductId,periodStart,periodEnd,refundAmount\n'), /unsupported column/);
  assert.throws(() => parseOperationalCsv('externalProductId,periodStart\n'), (e) => e.code === 'MISSING_REQUIRED_FIELD');
  assert.throws(() => parseOperationalCsv('externalProductId,periodStart,periodEnd\nA,2026-01-01\n'), /row 2 has 2 columns/);
});

test('CSV empty cells are UNKNOWN (absent), never zero; formula-like cells stay strings', () => {
  const { observations, recordRefs } = parseOperationalCsv(readFileSync(join(FIX, 'valid.csv'), 'utf8'));
  assert.deepEqual(recordRefs, ['row 2', 'row 3']);
  assert.equal(observations[0].grossRevenue.amount, 9000.5);
  assert.equal('returnUnits' in observations[1], false);
  const formula = parseOperationalCsv(readFileSync(join(FIX, 'formula.csv'), 'utf8'));
  assert.equal(formula.observations[0].unitsSold, '=SUM(A1:A9)');
});

test('JSON canonical layout is a top-level array only', () => {
  assert.equal(parseOperationalJson('[{"a":1}]').observations.length, 1);
  assert.throws(() => parseOperationalJson('{"observations":[]}'), /top-level array/);
  assert.throws(() => parseOperationalJson('nope'), /not valid JSON/);
});

test('bounded read: size limit, basename only, SHA-256 of the exact bytes', () => {
  const file = readBoundedFile(join(FIX, 'valid.json'));
  assert.equal(file.fileName, 'valid.json');
  assert.equal(file.contentSha256, createHash('sha256').update(readFileSync(join(FIX, 'valid.json'))).digest('hex'));
  assert.throws(() => readBoundedFile(join(FIX, 'valid.json'), { maxBytes: 10 }), (e) => e.code === 'INVALID_SOURCE_DATA' && /10-byte import limit/.test(e.message));
  assert.throws(() => readBoundedFile(FIX), (e) => e.code === 'INVALID_SOURCE_DATA');
  assert.equal(readIdentityMapping(MAP).get('SELLER-SKU-001'), 'B0FIXTURE1');
});

test('file import: JSON and CSV feed the same importer and derive the same metric family', () => {
  const env = tempDb();
  try {
    const json = importOperationalFile({ filePath: join(FIX, 'valid.json'), source: 'seller-json', mappingPath: MAP, dbPath: env.dbPath });
    assert.equal(json.status, 'SUCCESS');
    assert.equal(json.telemetry.recordsImported, 1);
    assert.equal(json.provenance.sourceFile, 'valid.json');
    assert.match(json.provenance.contentSha256, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(json).includes(FIX), 'no absolute path in the result');
    const rows = env.rows();
    assert.equal(metric(rows, 'units_sold').value.count, 500);
    assert.deepEqual(metric(rows, 'gross_revenue').value, { amount: 15950, currency: 'USD' });
    assert.equal(metric(rows, 'return_rate').value.ratio, 13);
  } finally {
    env.cleanup();
  }

  const env2 = tempDb();
  try {
    const csv = importOperationalFile({ filePath: join(FIX, 'valid.csv'), source: 'seller-csv', mappingPath: MAP, dbPath: env2.dbPath });
    assert.equal(csv.status, 'SUCCESS');
    assert.equal(csv.telemetry.recordsImported, 2);
    const rows = env2.rows();
    assert.equal(JSON.parse(rows[0].raw_value).recordRef, 'row 2');
    assert.equal(metric(rows, 'units_sold').value.count, 500);
    assert.deepEqual(metric(rows, 'gross_revenue').value, { amount: 15000.5, currency: 'USD' });
    // row 3 has unknown returns while it has sales -> rate stays unknown
    assert.equal(metric(rows, 'return_rate').state, 'UNAVAILABLE');
  } finally {
    env2.cleanup();
  }
});

test('file import: synthetic failure fixtures map to coded rejections and persist nothing', () => {
  const env = tempDb();
  try {
    const cases = [
      ['unmapped.json', 'UNMAPPED_PRODUCT_IDENTITY'],
      ['missing-identity.json', 'MISSING_REQUIRED_FIELD'],
      ['bad-period.json', 'INVALID_SOURCE_DATA'],
      ['bad-currency.json', 'INVALID_SOURCE_DATA'],
      ['formula.csv', 'INVALID_SOURCE_DATA'],
    ];
    for (const [file, code] of cases) {
      const r = importOperationalFile({ filePath: join(FIX, file), source: 'seller-a', mappingPath: MAP, dbPath: env.dbPath });
      assert.equal(r.status, 'REJECTED', file);
      assert.equal(r.error, code, file);
    }
    assert.equal(env.rows().length, 0);

    assert.equal(importOperationalFile({ filePath: join(FIX, 'valid.json'), source: 'seller-a', mappingPath: MAP, dbPath: env.dbPath }).telemetry.batchStatus, 'IMPORTED');
    const reimport = importOperationalFile({ filePath: join(FIX, 'valid.json'), source: 'seller-a', mappingPath: MAP, dbPath: env.dbPath });
    assert.equal(reimport.telemetry.batchStatus, 'NOOP');
    assert.equal(reimport.telemetry.recordsSkippedIdempotent, 1);
    assert.equal(importOperationalFile({ filePath: join(FIX, 'conflicting.json'), source: 'seller-a', mappingPath: MAP, dbPath: env.dbPath }).error, 'CONFLICTING_OBSERVATION');
    assert.equal(importOperationalFile({ filePath: join(FIX, 'overlapping.json'), source: 'seller-a', mappingPath: MAP, dbPath: env.dbPath }).error, 'OVERLAPPING_PERIOD');
    assert.equal(importOperationalFile({ filePath: join(FIX, 'adjacent.json'), source: 'seller-a', mappingPath: MAP, dbPath: env.dbPath }).telemetry.recordsImported, 1);
    assert.equal(env.rows().length, 2);

    // no mapping file, unknown format, oversized file
    assert.equal(importOperationalFile({ filePath: join(FIX, 'valid.json'), source: 'seller-a', dbPath: env.dbPath }).error, 'UNMAPPED_PRODUCT_IDENTITY');
    assert.equal(importOperationalFile({ filePath: join(FIX, 'mapping.txt'), source: 'seller-a', mappingPath: MAP, dbPath: env.dbPath }).error, 'INVALID_SOURCE_DATA');
    assert.equal(importOperationalFile({ filePath: join(FIX, 'valid.json'), source: 'seller-a', mappingPath: MAP, dbPath: env.dbPath, maxBytes: 16 }).error, 'INVALID_SOURCE_DATA');
    assert.equal(env.rows().length, 2);
  } finally {
    env.cleanup();
  }
});

test('CROSS-SOURCE OVERLAP != ADDITIVE SALES: two sources for the same January never sum to 200', () => {
  const env = tempDb();
  try {
    const jan = join(env.dir, 'jan.json');
    writeFileSync(jan, JSON.stringify([{ externalProductId: 'SELLER-SKU-001', periodStart: '2026-01-01', periodEnd: '2026-02-01', unitsSold: 100, returnUnits: 4, grossRevenue: { amount: 1000, currency: 'USD' } }]));
    assert.equal(importOperationalFile({ filePath: jan, source: 'source-a', mappingPath: MAP, dbPath: env.dbPath }).status, 'SUCCESS');
    assert.equal(metric(env.rows(), 'units_sold').value.count, 100);
    // ingestion of the second source is allowed (the evidence may coexist)...
    assert.equal(importOperationalFile({ filePath: jan, source: 'source-b', mappingPath: MAP, dbPath: env.dbPath }).status, 'SUCCESS');
    const rows = env.rows();
    assert.equal(rows.length, 2);
    // ...but aggregation refuses to combine them
    for (const key of ['units_sold', 'gross_revenue', 'return_rate']) {
      const m = metric(rows, key);
      assert.equal(m.state, 'UNAVAILABLE', key);
      assert.equal(m.value, null, key);
      assert.match(m.reason, /^MULTIPLE_OVERLAPPING_OPERATIONAL_SOURCES:/, key);
      assert.deepEqual([...m.evidenceIds].sort(), rows.map((r) => r.id).sort(), key);
    }
  } finally {
    env.cleanup();
  }
});

test('cross-source NON-overlap is still not one additive series', () => {
  const rows = [
    { id: 'a', evidence_type: 'operational_sales', source_type: 'manual_import', source_reference: 'local-import:a', normalized_value: JSON.stringify({ periodStart: '2026-01-01', periodEnd: '2026-02-01', unitsSold: 100 }) },
    { id: 'b', evidence_type: 'operational_sales', source_type: 'manual_import', source_reference: 'local-import:b', normalized_value: JSON.stringify({ periodStart: '2026-02-01', periodEnd: '2026-03-01', unitsSold: 100 }) },
  ];
  const m = metric(rows, 'units_sold');
  assert.equal(m.state, 'UNAVAILABLE');
  assert.match(m.reason, /^MULTIPLE_OPERATIONAL_SOURCES:/);
});

test('analysis-time currency mismatch is reported with a deterministic CURRENCY_MISMATCH reason', () => {
  const rows = [
    { id: 'a', evidence_type: 'operational_sales', normalized_value: JSON.stringify({ periodStart: '2026-01-01', periodEnd: '2026-02-01', grossRevenue: { amount: 1, currency: 'USD' } }) },
    { id: 'b', evidence_type: 'operational_sales', normalized_value: JSON.stringify({ periodStart: '2026-02-01', periodEnd: '2026-03-01', grossRevenue: { amount: 1, currency: 'EUR' } }) },
  ];
  assert.match(metric(rows, 'gross_revenue').reason, /^CURRENCY_MISMATCH:/);
});
