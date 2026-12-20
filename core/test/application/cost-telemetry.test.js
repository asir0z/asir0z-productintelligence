import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { decideAmazonProduct } from '../../src/application/decide-product.js';

const HERE = dirname(dirname(fileURLToPath(import.meta.url)));
const FIXTURE_1 = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const FIXTURE_2 = join(HERE, 'fixtures', 'amazon', 'raw-product-changed.json');
const FIXTURE_3 = join(HERE, 'fixtures', 'amazon', 'raw-product-empty.json');

function setupTempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'telemetry-test-'));
  return {
    dbPath: join(dir, 'test.sqlite'),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('FOCUSED + missing subject -> attempts subject, drops competitors', async () => {
  const { dbPath, cleanup } = setupTempDb();
  try {
    const result = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0COMPETIR'],
      executionScope: 'FOCUSED',
      freshnessPolicy: 'REUSE',
      fixturePath: FIXTURE_1,
      competitorFixturePaths: [FIXTURE_2],
      allowNewRun: true,
      requestSource: 'test',
      dbPath,
    });

    assert.equal(result.ok, true);
    assert.ok(result.telemetry);
    const { telemetry } = result;

    assert.equal(telemetry.acquisition.planned, 1);
    assert.equal(telemetry.acquisition.attempted, 1);
    assert.equal(telemetry.acquisition.succeeded, 1);
    assert.equal(telemetry.acquisition.failed, 0);
    assert.equal(telemetry.acquisition.outOfScope, 1);
    assert.equal(telemetry.acquisition.cacheReused, 0);
    assert.equal(telemetry.planReconciliation, 'MATCHED');
    assert.equal(telemetry.model.attempted, 0);
  } finally {
    cleanup();
  }
});

test('FULL + partial cache -> reuses subject, acquires competitor', async () => {
  const { dbPath, cleanup } = setupTempDb();
  try {
    // 1. Prime the cache with the subject
    await decideAmazonProduct({
      input: 'B0FIXTURE1',
      executionScope: 'FOCUSED',
      freshnessPolicy: 'REUSE',
      fixturePath: FIXTURE_1,
      allowNewRun: true,
      requestSource: 'test',
      dbPath,
    });

    // 2. Run FULL with a competitor
    const result = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0COMPETIR'],
      executionScope: 'FULL',
      freshnessPolicy: 'REUSE',
      fixturePath: FIXTURE_1,
      competitorFixturePaths: [FIXTURE_2],
      allowNewRun: true,
      requestSource: 'test',
      dbPath,
    });

    assert.equal(result.ok, true);
    const { telemetry } = result;

    assert.equal(telemetry.acquisition.planned, 1); // Only competitor
    assert.equal(telemetry.acquisition.attempted, 1);
    assert.equal(telemetry.acquisition.succeeded, 1);
    assert.equal(telemetry.acquisition.cacheReused, 1); // Subject
    assert.equal(telemetry.acquisition.avoidedByReuse, 1); // Subject
    assert.equal(telemetry.planReconciliation, 'MATCHED');

    // Deterministic pipeline execution check: comparison must be populated
    assert.ok(result.comparison, 'Comparison must exist when competitor is acquired');
  } finally {
    cleanup();
  }
});

test('FULL + all cached -> 0 acquisitions', async () => {
  const { dbPath, cleanup } = setupTempDb();
  try {
    // 1. Prime the cache with subject and competitor
    await decideAmazonProduct({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0COMPETIR'],
      executionScope: 'FULL',
      freshnessPolicy: 'REUSE',
      fixturePath: FIXTURE_1,
      competitorFixturePaths: [FIXTURE_2],
      allowNewRun: true,
      requestSource: 'test',
      dbPath,
    });

    // 2. Run again
    const result = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0COMPETIR'],
      executionScope: 'FULL',
      freshnessPolicy: 'REUSE',
      fixturePath: FIXTURE_1,
      competitorFixturePaths: [FIXTURE_2],
      allowNewRun: true, // Should still not do acquisition
      requestSource: 'test',
      dbPath,
    });

    assert.equal(result.ok, true);
    const { telemetry } = result;

    assert.equal(telemetry.acquisition.planned, 0);
    assert.equal(telemetry.acquisition.attempted, 0);
    assert.equal(telemetry.acquisition.succeeded, 0);
    assert.equal(telemetry.acquisition.cacheReused, 2);
    assert.equal(telemetry.acquisition.avoidedByReuse, 2);
    assert.equal(telemetry.planReconciliation, 'MATCHED');

    // Pipeline outputs
    assert.ok(result.decision);
    assert.ok(result.comparison);
  } finally {
    cleanup();
  }
});

test('FULL + FORCE -> always acquires', async () => {
  const { dbPath, cleanup } = setupTempDb();
  try {
    // 1. Prime the cache
    await decideAmazonProduct({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0COMPETIR'],
      executionScope: 'FULL',
      freshnessPolicy: 'REUSE',
      fixturePath: FIXTURE_1,
      competitorFixturePaths: [FIXTURE_2],
      allowNewRun: true,
      requestSource: 'test',
      dbPath,
    });

    // 2. Run with FORCE
    const result = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0COMPETIR'],
      executionScope: 'FULL',
      freshnessPolicy: 'FORCE',
      fixturePath: FIXTURE_1,
      competitorFixturePaths: [FIXTURE_2],
      allowNewRun: true, // REQUIRED for FORCE
      requestSource: 'test',
      dbPath,
    });

    assert.equal(result.ok, true);
    const { telemetry } = result;

    assert.equal(telemetry.acquisition.planned, 2);
    assert.equal(telemetry.acquisition.attempted, 2);
    assert.equal(telemetry.acquisition.cacheReused, 0);
    assert.equal(telemetry.acquisition.avoidedByReuse, 0);
    assert.equal(telemetry.planReconciliation, 'MATCHED');
  } finally {
    cleanup();
  }
});

test('provider failure -> correctly reconciled', async () => {
  const { dbPath, cleanup } = setupTempDb();
  try {
    // Passing no fixture paths with allowNewRun=true will try apify without token and throw ERROR
    const result = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      executionScope: 'FOCUSED',
      freshnessPolicy: 'REUSE',
      allowNewRun: true,
      requestSource: 'test',
      dbPath,
    });

    assert.equal(result.ok, false);
    const { telemetry } = result;

    assert.ok(telemetry, 'Telemetry must be exposed on failure');
    assert.equal(telemetry.acquisition.planned, 1);
    assert.equal(telemetry.acquisition.attempted, 1);
    assert.equal(telemetry.acquisition.succeeded, 0);
    assert.equal(telemetry.acquisition.failed, 1);
    assert.equal(telemetry.planReconciliation, 'EXECUTION_FAILURE');
  } finally {
    cleanup();
  }
});

test('LLM invocation -> correctly tracks success and failure', async () => {
  const { dbPath, cleanup } = setupTempDb();
  try {
    let callCount = 0;
    const dummyProvider = {
      name: 'dummy',
      async analyze() {
        callCount++;
        if (callCount === 2) throw new Error('Boom');
        return { insights: [{ summary: 'good', tier: 'INFERRED' }] };
      }
    };

    // 1. Success
    const result1 = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      executionScope: 'FOCUSED',
      freshnessPolicy: 'REUSE',
      fixturePath: FIXTURE_1,
      allowNewRun: true,
      intelligenceProvider: dummyProvider,
      requestSource: 'test',
      dbPath,
    });

    assert.equal(result1.ok, true);
    assert.equal(result1.telemetry.model.attempted, 1);
    assert.equal(result1.telemetry.model.succeeded, 1);
    assert.equal(result1.telemetry.model.failed, 0);

    // 2. Failure (using FORCE to ensure we run acquisition and thus the provider)
    const result2 = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      executionScope: 'FOCUSED',
      freshnessPolicy: 'FORCE',
      fixturePath: FIXTURE_1,
      allowNewRun: true,
      intelligenceProvider: dummyProvider,
      requestSource: 'test',
      dbPath,
    });

    // Provider failure doesn't fail the whole run, it just logs telemetry error
    assert.equal(result2.ok, true);
    assert.equal(result2.telemetry.model.attempted, 1);
    assert.equal(result2.telemetry.model.succeeded, 0);
    assert.equal(result2.telemetry.model.failed, 1);
  } finally {
    cleanup();
  }
});

test('Legacy missing cache with allowNewRun=false returns early with no telemetry mismatch', async () => {
  const { dbPath, cleanup } = setupTempDb();
  try {
    const result = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      executionScope: 'FOCUSED',
      freshnessPolicy: 'REUSE',
      allowNewRun: false,
      requestSource: 'test',
      dbPath,
    });

    assert.equal(result.ok, false);
    // It throws NO_REUSABLE_CAPTURE when calling analyzeAmazonProduct
    // Our plan planned 1 provider call, but we threw during analyzeAmazonProduct execution inside Apify connector?
    // Wait, the Apify connector throws NO_REUSABLE_CAPTURE when it tries to acquire.
    // That means it IS attempted!
    assert.equal(result.telemetry.acquisition.planned, 1);
    assert.equal(result.telemetry.acquisition.attempted, 1);
    assert.equal(result.telemetry.acquisition.failed, 1);
    assert.equal(result.telemetry.planReconciliation, 'EXECUTION_FAILURE');
  } finally {
    cleanup();
  }
});

test('Duplicate competitor skips provider call', async () => {
  const { dbPath, cleanup } = setupTempDb();
  try {
    const result = await decideAmazonProduct({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0FIXTURE1', 'B0FIXTURE1'],
      executionScope: 'FULL',
      freshnessPolicy: 'REUSE',
      fixturePath: FIXTURE_1,
      allowNewRun: true,
      requestSource: 'test',
      dbPath,
    });

    assert.equal(result.ok, true);
    // The subject gets acquired. The competitors are duplicates.
    assert.equal(result.telemetry.acquisition.planned, 1);
    assert.equal(result.telemetry.acquisition.attempted, 1);
    // The duplicates just get marked out-of-scope or DUPLICATE_SUBJECT, not attempted
  } finally {
    cleanup();
  }
});
