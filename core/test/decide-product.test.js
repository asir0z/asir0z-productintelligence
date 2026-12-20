import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { decideAmazonProduct } from '../src/application/decide-product.js';
import { initDb } from '../src/persistence/db.js';
import { createRepository } from '../src/persistence/repository.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const CHANGED_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-changed.json');

test('requires a requestSource', async () => {
  await assert.rejects(() => decideAmazonProduct({ input: 'B0FIXTURE1', dbPath: ':memory:' }), /requires a requestSource/);
});

test('subject only (no competitors) — real fixture VoC complaint flows into a MEDIUM decision item with honest missing-evidence', async () => {
  const result = await decideAmazonProduct({
    input: 'B0FIXTURE1',
    fixturePath: RAW_FIXTURE,
    requestSource: 'test',
    dbPath: ':memory:',
  });
  assert.equal(result.ok, true);
  assert.equal(result.comparison, null);
  assert.ok(result.decision.items.length >= 1);
  const complaint = result.decision.items.find((i) => i.observation.toLowerCase().includes('packaging'));
  assert.ok(complaint);
  assert.equal(complaint.confidence, 'MEDIUM');
  assert.ok(complaint.missingEvidence.some((m) => m.includes('competitor')));
  assert.ok(result.decision.missingEvidence.some((m) => m.includes('competitor')));
});

test('subject + a real competitor — comparison feeds Decision Intelligence end to end', async () => {
  const result = await decideAmazonProduct({
    input: 'B0FIXTURE1',
    fixturePath: RAW_FIXTURE,
    competitorInputs: ['B0COMPARE1'],
    competitorFixturePaths: [CHANGED_FIXTURE],
    requestSource: 'test',
    dbPath: ':memory:',
  });
  assert.equal(result.ok, true);
  assert.ok(result.comparison);
  assert.equal(result.comparison.subjects.length, 2);
  assert.deepEqual(result.competitorErrors, []);
  assert.equal(result.decision.inputsUsed.competitor, true);
  // Same domain factory / same shape as compareAmazonProducts's own
  // comparison output — must not silently diverge from createComparisonResult.
  assert.ok(result.comparison.id);
  assert.ok(result.comparison.generatedAt);
});

test('a failing competitor input does not fail the whole decision — falls back to comparison=null with the error recorded', async () => {
  const result = await decideAmazonProduct({
    input: 'B0FIXTURE1',
    fixturePath: RAW_FIXTURE,
    competitorInputs: ['NOTANASIN'],
    requestSource: 'test',
    dbPath: ':memory:',
    apifyToken: null,
  });
  assert.equal(result.ok, true);
  assert.equal(result.comparison, null);
  assert.equal(result.competitorErrors.length, 1);
});

test('a "competitor" that resolves to the same listing as the subject is rejected, not silently compared against itself', async () => {
  const result = await decideAmazonProduct({
    input: 'B0FIXTURE1',
    fixturePath: RAW_FIXTURE,
    competitorInputs: ['B0FIXTURE1'], // same ASIN as the subject
    competitorFixturePaths: [CHANGED_FIXTURE],
    requestSource: 'test',
    dbPath: ':memory:',
  });
  assert.equal(result.ok, true);
  assert.equal(result.comparison, null);
  assert.equal(result.competitorErrors.length, 1);
  assert.equal(result.competitorErrors[0].code, 'DUPLICATE_SUBJECT');
});

test('an unparseable competitor input is reported as INVALID_INPUT, so the UI can show its localized guidance', async () => {
  const result = await decideAmazonProduct({
    input: 'B0FIXTURE1',
    fixturePath: RAW_FIXTURE,
    competitorInputs: ['bogus'],
    competitorFixturePaths: [null],
    requestSource: 'test',
    dbPath: ':memory:',
  });
  assert.equal(result.ok, true);
  assert.equal(result.competitorErrors.length, 1);
  assert.equal(result.competitorErrors[0].code, 'INVALID_INPUT');
});

test('temporal integrity: decision operations reuse the existing subject observation instead of duplicating it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-decide-temporal-reuse-'));
  const dbPath = join(dir, 'pi.db');

  // Need runAmazonReport for explicit captures
  const { runAmazonReport } = await import('../src/application/run-amazon-report.js');

  try {
    // A. Explicit Capture 1 once
    const cap1 = await runAmazonReport({
      input: 'B0FIXTURE1',
      fixturePath: RAW_FIXTURE,
      allowNewRun: true, // explicit
      requestSource: 'test',
      dbPath,
    });
    assert.equal(cap1.ok, true);

    const checkCounts = (expectedAnalyses, expectedSnapshots, label) => {
      const db = initDb(dbPath);
      const repo = createRepository(db);
      const analyses = repo.getAnalysesByListing(cap1.listing.id);
      const snapshots = db.prepare(`SELECT * FROM snapshots WHERE listing_id = ?`).all(cap1.listing.id);
      db.close();
      assert.equal(analyses.length, expectedAnalyses, `${label} - analyses`);
      assert.equal(snapshots.length, expectedSnapshots, `${label} - snapshots`);
    };

    checkCounts(1, 1, 'A. After explicit capture 1');

    // B. Baseline decision/read after Capture 1
    const dec1 = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      fixturePath: RAW_FIXTURE, // Even if provided, it shouldn't be read!
      requestSource: 'test',
      dbPath,
    });
    assert.equal(dec1.ok, true);
    assert.equal(dec1.subjectReport.changeSince, null);
    checkCounts(1, 1, 'B. After first decision');

    // C. Repeat baseline decision/read
    const dec2 = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      fixturePath: RAW_FIXTURE,
      requestSource: 'test',
      dbPath,
    });
    assert.equal(dec2.ok, true);
    checkCounts(1, 1, 'C. After second decision');

    // D. Explicit Capture 2 once
    const cap2 = await runAmazonReport({
      input: 'B0FIXTURE1',
      fixturePath: CHANGED_FIXTURE,
      allowNewRun: true,
      requestSource: 'test',
      dbPath,
    });
    assert.equal(cap2.ok, true);
    checkCounts(2, 2, 'D. After explicit capture 2');

    // E. Baseline decision/read after Capture 2
    const dec3 = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      fixturePath: RAW_FIXTURE, // A decision API shouldn't change the latest accepted state
      requestSource: 'test',
      dbPath,
    });
    assert.equal(dec3.ok, true);
    assert.equal(dec3.subjectReport.changeSince.changeCount > 0, true, 'uses latest accepted subject state with changes');
    checkCounts(2, 2, 'E. After third decision');

    // F. Repeat it
    const dec4 = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      fixturePath: RAW_FIXTURE,
      requestSource: 'test',
      dbPath,
    });
    assert.equal(dec4.ok, true);
    checkCounts(2, 2, 'F. After fourth decision');

  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('evidence graph integrity: every DecisionItem.evidenceIds resolves to a real, persisted evidence row belonging to a listing actually in this decision', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-decide-evidence-'));
  const dbPath = join(dir, 'pi.db');
  try {
    const result = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      fixturePath: RAW_FIXTURE,
      competitorInputs: ['B0COMPETE1'],
      competitorFixturePaths: [join(HERE, 'fixtures', 'amazon', 'raw-product-competitor.json')],
      requestSource: 'test',
      dbPath,
    });
    assert.equal(result.ok, true);
    assert.ok(result.decision.items.length > 0, 'this scenario is expected to produce at least one decision item');

    const db = initDb(dbPath);
    const repo = createRepository(db);
    const validListingIds = new Set(result.comparison.subjects.map((s) => s.id));
    assert.equal(validListingIds.size, 2); // subject + the one distinct competitor

    const allCitedIds = result.decision.items.flatMap((item) => item.evidenceIds);
    assert.ok(allCitedIds.length > 0);

    for (const evidenceId of allCitedIds) {
      const row = repo.getEvidence(evidenceId);
      assert.ok(row, `DecisionItem cites evidence id "${evidenceId}" which does not exist in the evidence table — dangling reference`);
      assert.ok(
        validListingIds.has(row.listing_id),
        `evidence "${evidenceId}" belongs to listing "${row.listing_id}", which is not one of the listings actually in this decision (${[...validListingIds]}) — cross-listing evidence contamination`
      );
    }
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a HIGH-confidence item\'s context names the competitor by its real product title, never a raw internal listing id', async () => {
  // Regression for a defect a real rendered-browser usability pass caught
  // (not the unit-level fake-subject test above, which could pass even if
  // the real listing.title -> comparison.subjects[].label wiring broke):
  // the generated context string used to read `subject "e1e95b7f-..."
  // leads` — a raw UUID with zero meaning to any reader.
  const competitorFixture = join(HERE, 'fixtures', 'amazon', 'raw-product-competitor.json');
  const result = await decideAmazonProduct({
    input: 'B0FIXTURE1',
    fixturePath: RAW_FIXTURE,
    competitorInputs: ['B0COMPETE1'],
    competitorFixturePaths: [competitorFixture],
    requestSource: 'test',
    dbPath: ':memory:',
  });
  assert.equal(result.ok, true);
  const item = result.decision.items.find((i) => i.confidence === 'HIGH');
  assert.ok(item, 'expected a HIGH-confidence item for this fixture pairing');
  assert.match(item.context, /Demo Mass-Market Ceramic Mug/);
  // Every Core-generated id in this codebase is a UUID (see domain/ids.js) —
  // assert none leaked into the human-facing context string.
  assert.doesNotMatch(item.context, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
});
