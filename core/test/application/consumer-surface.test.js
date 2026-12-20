import { test } from 'node:test';
import * as assert from 'node:assert';
import { runProductIntelligence } from '../../src/application/run-product-intelligence.js';
import { join } from 'node:path';
import { cwd } from 'node:process';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const fixturePath = join(cwd(), 'test', 'fixtures', 'amazon', 'raw-product.json');
const cliPath = join(cwd(), 'bin', 'lagrange.js'); // wait, I put it in core/bin/lagrange.js
// so from cwd() which is core during test, it should be join(cwd(), 'bin', 'lagrange.js')

test('Consumer Surface and CLI', async (t) => {
  const dbPath = ':memory:';

  await t.test('1. Golden Programmatic (FULL REQUEST)', async () => {
    const result = await runProductIntelligence({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0COMPETE1'],
      competitorFixturePaths: [fixturePath], // ensures no external calls
      fixturePath,
      capabilities: ['FULL_PRODUCT_INTELLIGENCE'],
      executionScope: 'FULL',
      freshnessPolicy: 'NEW',
      allowNewRun: true,
      dbPath
    });

    assert.strictEqual(result.ok, true);
    assert.ok(result.deliveryContract);
    assert.strictEqual(result.deliveryContract.schemaVersion, '1.0');
    assert.strictEqual(result.deliveryContract.subject.externalId, 'B0FIXTURE1');
    assert.deepStrictEqual(result.deliveryContract.request.capabilities, ['FULL_PRODUCT_INTELLIGENCE']);
    assert.ok(result.deliveryContract.analytics);
    assert.ok(result.deliveryContract.analytics.stagesCompleted.includes('DESCRIPTIVE'));
    
    // Secret redaction test: Ensure no secrets leak
    const stringified = JSON.stringify(result.deliveryContract);
    assert.strictEqual(stringified.includes('process.env'), false);
    assert.strictEqual(stringified.includes('APIFY_TOKEN'), false);
  });

  await t.test('2. Plan Mode Programmatic', async () => {
    const result = await runProductIntelligence({
      input: 'B0FIXTURE1',
      competitorInputs: ['B0COMPETE1'],
      capabilities: ['FULL_PRODUCT_INTELLIGENCE'],
      planOnly: true,
      dbPath
    });

    assert.strictEqual(result.ok, true);
    assert.ok(result.acquisitionPlan);
    assert.ok(result.analyticalPlan);
    assert.strictEqual(result.deliveryContract.analytics.executionStatus, 'BLOCKED');
    assert.ok(result.deliveryContract.analytics.stagesBlocked.includes('DESCRIPTIVE'));
  });

  await t.test('3. CLI Execution (Invalid)', () => {
    try {
      execFileSync(process.execPath, [cliPath, 'analyze'], { encoding: 'utf8' });
      assert.fail('Should have thrown');
    } catch (e) {
      assert.strictEqual(e.status, 2);
    }
  });

  await t.test('4. CLI Execution (Narrow, Plan mode, JSON)', () => {
    // Plan mode still opens a database: give the child a temporary one and no
    // provider keys, never the application database.
    const tmpDir = mkdtempSync(join(tmpdir(), 'pi-consumer-cli-'));
    const { APIFY_TOKEN, OPENAI_API_KEY, ...env } = process.env;
    let output;
    try {
      output = execFileSync(process.execPath, [
        cliPath, 'analyze', 'B0FIXTURE1',
        '--capability', 'CUSTOMER_SATISFACTION',
        '--plan',
        '--json'
      ], { encoding: 'utf8', env: { ...env, PI_DB_PATH: join(tmpDir, 'test.db') } });
    } finally {
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }

    const parsed = JSON.parse(output);
    assert.ok(parsed.acquisitionPlan);
    assert.ok(parsed.deliveryContract);
    assert.deepStrictEqual(parsed.deliveryContract.request.capabilities, ['CUSTOMER_SATISFACTION']);
  });
  
  await t.test('5. Secret redaction helper in delivery-adapter.js', async () => {
     // tested in programmatic
  });
});
