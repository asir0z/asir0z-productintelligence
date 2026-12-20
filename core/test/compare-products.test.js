import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareAmazonProducts } from '../src/application/compare-products.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const CHANGED_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-changed.json');
const SPARSE_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product-sparse.json');

test('requires a requestSource', async () => {
  await assert.rejects(
    () => compareAmazonProducts({ inputs: ['B0FIXTURE1', 'B0COMPARE1'], dbPath: ':memory:' }),
    /requires a requestSource/
  );
});

test('fewer than 2 inputs returns INVALID_INPUT without touching the database', async () => {
  const result = await compareAmazonProducts({ inputs: ['B0FIXTURE1'], requestSource: 'test', dbPath: ':memory:' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'INVALID_INPUT');
});

test('compares 2 real fixture-backed subjects end to end, deterministically', async () => {
  const result = await compareAmazonProducts({
    inputs: ['B0FIXTURE1', 'B0COMPARE1'],
    fixturePaths: [RAW_FIXTURE, CHANGED_FIXTURE],
    requestSource: 'test',
    dbPath: ':memory:',
  });

  assert.equal(result.ok, true);
  assert.equal(result.comparison.subjects.length, 2);
  assert.deepEqual(result.subjectErrors, []);

  const ratingDim = result.comparison.dimensions.find((d) => d.key === 'rating_quality');
  assert.equal(ratingDim.state, 'AVAILABLE');
  assert.ok(ratingDim.leaderSubjectId);

  const vocDim = result.comparison.dimensions.find((d) => d.key === 'customer_theme_coverage');
  assert.ok(vocDim); // Competitor Intelligence composes with Voice of Customer for free

  // Each subject's own full single-product report is still available.
  assert.equal(result.subjects.length, 2);
  assert.ok(result.subjects[0].reportModel.customerThemes);
});

test('supports 3+ subjects in one comparison', async () => {
  const result = await compareAmazonProducts({
    inputs: ['B0FIXTURE1', 'B0COMPARE1', 'B0COMPARE2'],
    fixturePaths: [RAW_FIXTURE, CHANGED_FIXTURE, SPARSE_FIXTURE],
    requestSource: 'test',
    dbPath: ':memory:',
  });
  assert.equal(result.ok, true);
  assert.equal(result.comparison.subjects.length, 3);
  const ratingDim = result.comparison.dimensions.find((d) => d.key === 'rating_quality');
  // sparse fixture has no rating -> PARTIAL, not silently dropped
  assert.equal(ratingDim.state, 'PARTIAL');
});

test('one failing subject (bad ASIN) does not fail the whole comparison as long as 2+ succeed', async () => {
  const result = await compareAmazonProducts({
    inputs: ['B0FIXTURE1', 'B0COMPARE1', 'NOTANASIN'],
    fixturePaths: [RAW_FIXTURE, CHANGED_FIXTURE, null],
    requestSource: 'test',
    dbPath: ':memory:',
    apifyToken: null,
  });
  assert.equal(result.ok, true);
  assert.equal(result.comparison.subjects.length, 2);
  assert.equal(result.subjectErrors.length, 1);
  assert.equal(result.subjectErrors[0].input, 'NOTANASIN');
});

test('fewer than 2 subjects succeeding reports INSUFFICIENT_SUBJECTS with the per-subject errors', async () => {
  const result = await compareAmazonProducts({
    inputs: ['B0FIXTURE1', 'NOTANASIN', 'ALSOBAD'],
    fixturePaths: [RAW_FIXTURE, null, null],
    requestSource: 'test',
    dbPath: ':memory:',
    apifyToken: null,
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'INSUFFICIENT_SUBJECTS');
  assert.equal(result.subjectErrors.length, 2);
});

test('two inputs resolving to the SAME listing (same ASIN) are deduplicated, not compared against themselves', async () => {
  const result = await compareAmazonProducts({
    inputs: ['B0FIXTURE1', 'B0FIXTURE1'],
    fixturePaths: [RAW_FIXTURE, CHANGED_FIXTURE],
    requestSource: 'test',
    dbPath: ':memory:',
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'INSUFFICIENT_SUBJECTS');
  assert.equal(result.subjectErrors.length, 1);
  assert.equal(result.subjectErrors[0].code, 'DUPLICATE_SUBJECT');
});

test('a duplicate among 3 inputs is dropped but the comparison still proceeds with the 2 distinct subjects', async () => {
  const result = await compareAmazonProducts({
    inputs: ['B0FIXTURE1', 'B0FIXTURE1', 'B0COMPARE1'],
    fixturePaths: [RAW_FIXTURE, CHANGED_FIXTURE, CHANGED_FIXTURE],
    requestSource: 'test',
    dbPath: ':memory:',
  });
  assert.equal(result.ok, true);
  assert.equal(result.comparison.subjects.length, 2);
  assert.equal(result.subjectErrors.length, 1);
  assert.equal(result.subjectErrors[0].code, 'DUPLICATE_SUBJECT');
});
