import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { runProductIntelligence } from '../src/application/run-product-intelligence.js';
import { initDb } from '../src/persistence/db.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', 'src', 'cli.js');
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const OPS = join(HERE, 'fixtures', 'operational');

// No provider credentials reach the child: any acquisition attempt would fail.
const env = { ...process.env, APIFY_TOKEN: '', OPENAI_API_KEY: '', PI_DB_PATH: '' };
const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8' });
const operationalCount = (dbPath) => {
  const db = initDb(dbPath);
  try {
    return db.prepare("SELECT COUNT(*) AS n FROM evidence WHERE evidence_type = 'operational_sales'").get().n;
  } finally {
    db.close();
  }
};

test('CLI import-operational: dry run, real import, JSON purity, then REUSE analysis sees it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-cli-op-'));
  const dbPath = join(dir, 'cli.db');
  try {
    const seeded = await runProductIntelligence({ input: 'B0FIXTURE1', fixturePath: RAW_FIXTURE, requestSource: 'test', dbPath, eventSink: () => {} });
    assert.equal(seeded.ok, true);
    const base = ['import-operational', join(OPS, 'valid.json'), '--source', 'seller-a', '--map', join(OPS, 'mapping.json'), '--db', dbPath];

    // A. dry run (JSON): stdout is exactly one JSON document, nothing persisted
    const dry = cli([...base, '--dry-run', '--json']);
    assert.equal(dry.status, 0, dry.stderr);
    const dryResult = JSON.parse(dry.stdout);
    assert.equal(dryResult.status, 'SUCCESS');
    assert.equal(dryResult.telemetry.dryRun, true);
    assert.equal(dryResult.telemetry.recordsPlanned, 1);
    assert.equal(dryResult.telemetry.providerCalls, 0);
    assert.equal(operationalCount(dbPath), 0);

    // B. real import (human output): summary only, no raw dataset values
    const real = cli(base);
    assert.equal(real.status, 0, real.stderr);
    for (const label of ['Records read', 'Records validated', 'Records imported', 'Skipped (idempotent)', 'Records rejected', 'Batch status:        IMPORTED']) {
      assert.ok(real.stdout.includes(label), label);
    }
    assert.ok(!real.stdout.includes('15950') && !real.stdout.includes('SELLER-SKU-001'));
    assert.ok(!real.stdout.includes(OPS), 'no absolute source path');
    assert.equal(operationalCount(dbPath), 1);

    // re-import is an idempotent no-op
    const again = JSON.parse(cli([...base, '--json']).stdout);
    assert.equal(again.telemetry.batchStatus, 'NOOP');
    assert.equal(again.telemetry.recordsSkippedIdempotent, 1);

    // rejection -> exit 1, coded error, no stack trace, no values
    const bad = cli(['import-operational', join(OPS, 'conflicting.json'), '--source', 'seller-a', '--map', join(OPS, 'mapping.json'), '--db', dbPath, '--json']);
    assert.equal(bad.status, 1);
    const badResult = JSON.parse(bad.stdout);
    assert.equal(badResult.error, 'CONFLICTING_OBSERVATION');
    assert.ok(!bad.stdout.includes('    at ') && !bad.stderr.includes('    at '));
    assert.ok(!bad.stdout.includes('501'));
    assert.equal(operationalCount(dbPath), 1);

    // usage error -> exit 2
    assert.equal(cli(['import-operational', join(OPS, 'valid.json'), '--db', dbPath]).status, 2);

    // C. normal REUSE analysis: imported evidence visible, zero provider calls
    const reuse = await runProductIntelligence({ input: 'B0FIXTURE1', apifyToken: null, requestSource: 'test', dbPath, eventSink: () => {} });
    assert.equal(reuse.ok, true);
    const c = reuse.deliveryContract;
    assert.equal(c.schemaVersion, '1.0');
    assert.equal(c.execution.telemetry.acquisitionAttempted, 0);
    assert.equal(c.execution.telemetry.modelAttempted, 0);
    const m = (key) => c.intelligence.metrics.find((x) => x.key === key);
    assert.deepEqual(m('units_sold').value, { count: 500 });
    assert.deepEqual(m('gross_revenue').value, { amount: 15950, currency: 'USD' });
    assert.equal(m('return_rate').value.ratio, 13);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI import-operational --json keeps stdout pure on a rejected file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-cli-op-'));
  try {
    const out = execFileSync(process.execPath, [CLI, 'import-operational', join(OPS, 'unmapped.json'), '--source', 'x', '--map', join(OPS, 'mapping.json'), '--db', join(dir, 'x.db'), '--json'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    assert.fail(`expected non-zero exit, got stdout ${out}`);
  } catch (err) {
    if (err.code === 'ERR_ASSERTION') throw err;
    assert.equal(err.status, 1);
    assert.equal(JSON.parse(err.stdout).error, 'UNMAPPED_PRODUCT_IDENTITY');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
