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
const SECOND = join(HERE, 'fixtures', 'amazon', 'raw-product-second-capture.json');
const ANSI_ESCAPE = new RegExp(String.fromCharCode(0x1b) + '\\[');

// Every run in this file points at its own disposable DB via PI_DB_PATH, so
// it never reads or writes the shared dev database.
function withTempDb(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-history-'));
  const dbPath = join(dir, 'test.db');
  const run = (args) =>
    execFileSync('node', [CLI, ...args], {
      cwd: CORE_ROOT,
      encoding: 'utf8',
      env: { ...process.env, PI_DB_PATH: dbPath },
    });
  try {
    return fn(run);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('history-amazon --json returns a clean metric-history trajectory after two report-amazon runs', () => {
  withTempDb((run) => {
    run(['report-amazon', 'B0FIXTURE1', '--fixture', RAW, '--json']);
    run(['report-amazon', 'B0FIXTURE1', '--fixture', SECOND, '--json']);

    const stdout = run(['history-amazon', 'B0FIXTURE1', '--json']);
    assert.doesNotMatch(stdout, ANSI_ESCAPE);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.externalId, 'B0FIXTURE1');
    assert.equal(parsed.history.historyId, 'metric-history-v1');
    assert.equal(parsed.history.analysisCount, 2);

    const byKey = Object.fromEntries(parsed.history.metrics.map((m) => [m.key, m]));
    assert.equal(byKey.price_observation.first, 34.9);
    assert.equal(byKey.price_observation.last, 31.9);
    assert.equal(byKey.price_observation.trend, 'decreasing');
    assert.equal(byKey.review_volume.trend, 'increasing');
  });
});

test('history-amazon text mode summarizes the trajectory; needs no APIFY_TOKEN and no --fixture', () => {
  withTempDb((run) => {
    run(['report-amazon', 'B0FIXTURE1', '--fixture', RAW]);
    run(['report-amazon', 'B0FIXTURE1', '--fixture', SECOND]);

    const stdout = run(['history-amazon', 'B0FIXTURE1']);
    assert.match(stdout, /^Listing:/m);
    assert.match(stdout, /^History:\s+2 analyses/m);
    assert.match(stdout, /price_observation: 34\.9 → 31\.9 USD \[decreasing\]/);
  });
});

test('history-amazon on an unknown listing is honest, not a crash', () => {
  withTempDb((run) => {
    const stdout = run(['history-amazon', 'B0FIXTURE9', '--json']);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.history, null);
    assert.match(parsed.reason, /not found/);
  });
});

test('history-amazon with a single prior analysis reports "need >= 2", not a fabricated trend', () => {
  withTempDb((run) => {
    run(['report-amazon', 'B0FIXTURE1', '--fixture', RAW]);
    const stdout = run(['history-amazon', 'B0FIXTURE1', '--json']);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.history, null);
  });
});

test('report-amazon text output gains a History line once a trajectory exists', () => {
  withTempDb((run) => {
    run(['report-amazon', 'B0FIXTURE1', '--fixture', RAW]);
    const stdout = run(['report-amazon', 'B0FIXTURE1', '--fixture', SECOND]);
    assert.match(stdout, /^History:\s+2 analyses over .*h — moving: /m);
  });
});

test('usage error lists all three commands', () => {
  assert.throws(
    () => execFileSync('node', [CLI], { cwd: CORE_ROOT, encoding: 'utf8' }),
    (err) => {
      assert.match(String(err.stderr), /inspect-amazon\|report-amazon\|history-amazon/);
      assert.notEqual(err.status, 0);
      return true;
    }
  );
});

test('history-amazon reports metric-anomalies-v1 alongside the history, judged per source observation', () => {
  withTempDb((run) => {
    run(['report-amazon', 'B0FIXTURE1', '--fixture', RAW]);
    run(['report-amazon', 'B0FIXTURE1', '--fixture', SECOND]);

    const parsed = JSON.parse(run(['history-amazon', 'B0FIXTURE1', '--json']));
    const anomalies = parsed.metricAnomalies;
    assert.equal(anomalies.anomaliesId, 'metric-anomalies-v1');
    assert.equal(anomalies.checks.length, 6);
    // Two observations are not enough to call anything a historical low.
    assert.equal(anomalies.checks.find((c) => c.type === 'price_all_time_low').status, 'insufficient_data');
    // The fixtures move reviews 246 -> 402 (+63%): the one anomaly; price -8.6% is under the 15% gate.
    assert.deepEqual(anomalies.anomalies.map((a) => [a.type, a.previous.value, a.current.value, a.latest]), [
      ['review_count_jump', 246, 402, true],
    ]);

    const text = run(['history-amazon', 'B0FIXTURE1']);
    assert.match(text, /^Anomalies:\s+1 found \(1 at the latest observation; 5\/6 checks evaluated\)/m);
    assert.match(text, /! review_count_jump \[latest\]/);
  });
});
