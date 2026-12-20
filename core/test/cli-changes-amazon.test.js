import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORE_ROOT = join(HERE, '..');
const CLI = join(CORE_ROOT, 'src', 'cli.js');
const RAW = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const CHANGED = join(HERE, 'fixtures', 'amazon', 'raw-product-changed.json');

function runCli(args) {
  return execFileSync('node', [CLI, ...args], { cwd: CORE_ROOT, encoding: 'utf8' });
}

function withTempDb(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-changes-'));
  const dbPath = join(dir, 'pi.db');
  try {
    fn(dbPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('first changes-amazon run for a listing: baseline is null, not an error', () => {
  withTempDb((dbPath) => {
    const stdout = runCli(['changes-amazon', 'B0FIXTURE1', '--fixture', RAW, '--db', dbPath, '--json']);
    const out = JSON.parse(stdout);
    assert.equal(out.baseline, null);
    assert.equal(out.analysisCount, 1);
    assert.match(out.summary.note, /nothing to compare/);
  });
});

test('second run against a changed capture: detects the rating drop and price rise as unfavorable', () => {
  withTempDb((dbPath) => {
    runCli(['changes-amazon', 'B0FIXTURE1', '--fixture', RAW, '--db', dbPath, '--json']);
    const stdout = runCli(['changes-amazon', 'B0FIXTURE1', '--fixture', CHANGED, '--db', dbPath, '--json']);
    const out = JSON.parse(stdout);

    assert.equal(out.analysisCount, 2);
    assert.ok(out.baseline, 'expected a baseline on the second run');
    const byKey = Object.fromEntries(out.changes.map((c) => [c.key, c]));
    assert.equal(byKey.rating_quality.direction, 'down');
    assert.equal(byKey.rating_quality.favorable, false);
    assert.equal(byKey.price_observation.direction, 'up');
    assert.equal(byKey.price_observation.favorable, false);
    assert.equal(byKey.review_volume.favorable, true);
    assert.ok(out.summary.unfavorableCount >= 2);
    assert.ok(out.warnings.length >= 2);
  });
});

test('changes-amazon --json prints only parseable JSON (no log/ANSI leakage)', () => {
  withTempDb((dbPath) => {
    const stdout = runCli(['changes-amazon', 'B0FIXTURE1', '--fixture', RAW, '--db', dbPath, '--json']);
    JSON.parse(stdout); // throws if anything else was interleaved
  });
});

test('usage error still lists inspect-amazon|report-amazon|history-amazon|changes-amazon and exits non-zero', () => {
  assert.throws(
    () => runCli([]),
    (err) => {
      assert.match(String(err.stderr), /inspect-amazon\|report-amazon\|history-amazon\|changes-amazon/);
      assert.notEqual(err.status, 0);
      return true;
    }
  );
});
