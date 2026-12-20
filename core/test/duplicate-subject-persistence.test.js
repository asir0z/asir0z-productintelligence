import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb } from '../src/persistence/db.js';
import { decideAmazonProduct } from '../src/application/decide-product.js';
import { compareAmazonProducts } from '../src/application/compare-products.js';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/amazon/${name}`, import.meta.url));
const first = fixture('raw-product.json');
const changed = fixture('raw-product-changed.json');
const competitor = fixture('raw-product-competitor.json');

for (const operation of ['decision', 'comparison']) {
  test(`${operation}: duplicate identity is rejected before opening its acquisition source`, async () => {
    const common = { requestSource: 'test', dbPath: ':memory:', apifyToken: null, eventSink: () => {} };
    const unreadable = fixture('does-not-exist.json');
    const result = operation === 'decision'
      ? await decideAmazonProduct({ ...common, input: 'B0FIXTURE1', fixturePath: first,
        competitorInputs: ['B0COMPETE1', 'https://amazon.com/dp/B0COMPETE1'],
        competitorFixturePaths: [competitor, unreadable] })
      : await compareAmazonProducts({ ...common,
        inputs: ['B0FIXTURE1', 'B0COMPETE1', 'https://amazon.com/dp/B0COMPETE1'],
        fixturePaths: [first, competitor, unreadable] });
    assert.equal(result.ok, true);
    assert.equal(result.comparison.subjects.length, 2);
    const errors = result.competitorErrors ?? result.subjectErrors;
    assert.deepEqual(errors.map(e => e.code), ['DUPLICATE_SUBJECT']);
  });

  test(`${operation}: rejected self/duplicate URLs cannot add snapshots, evidence, or analyses`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pi-duplicate-persistence-'));
    const dbPath = join(dir, 'test.db');
    try {
      const common = { requestSource: 'test', dbPath, apifyToken: null, allowNewRun: false, eventSink: () => {} };
      const result = operation === 'decision'
        ? await decideAmazonProduct({ ...common, input: 'B0FIXTURE1', fixturePath: first,
          competitorInputs: ['https://www.amazon.com/dp/B0FIXTURE1', 'B0COMPETE1', 'b0compete1'],
          competitorFixturePaths: [changed, competitor, changed] })
        : await compareAmazonProducts({ ...common,
          inputs: ['B0FIXTURE1', 'https://www.amazon.com/dp/B0FIXTURE1', 'B0COMPETE1', 'b0compete1'],
          fixturePaths: [first, changed, competitor, changed] });
      assert.equal(result.ok, true);
      assert.equal(result.comparison.subjects.length, 2);
      const errors = result.competitorErrors ?? result.subjectErrors;
      assert.equal(errors.filter(e => e.code === 'DUPLICATE_SUBJECT').length, 2);
      const db = initDb(dbPath);
      try {
        for (const table of ['snapshots', 'analyses', 'reports']) {
          const rows = db.prepare(`SELECT l.external_id, COUNT(*) AS n FROM ${table} r JOIN listings l ON l.id=r.listing_id GROUP BY l.id`).all();
          assert.equal(rows.length, 2);
          assert.ok(rows.every(row => row.n === 1), `${table}: each distinct product must be recorded exactly once; got ${JSON.stringify(rows)}`);
        }
        const persisted = db.prepare('SELECT metrics_json FROM analyses JOIN listings ON listings.id=analyses.listing_id WHERE external_id=?').get('B0FIXTURE1');
        const price = JSON.parse(persisted.metrics_json).find(m => m.key === 'price_observation');
        assert.equal(price.value.amount, 34.9, 'rejected capture must not replace the subject price');
        assert.equal(db.prepare('SELECT COUNT(DISTINCT snapshot_id) AS n FROM evidence').get().n, 2);
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      } finally { db.close(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
