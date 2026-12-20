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
const RAW_FIXTURE = join(HERE, 'fixtures', 'amazon', 'raw-product.json');
const ANSI_ESCAPE = new RegExp(String.fromCharCode(0x1b) + '\\[');

// Every run in this file points at its own disposable DB via PI_DB_PATH, so
// it never reads or writes the shared dev database.
function runCli(args) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-report-'));
  const dbPath = join(dir, 'test.db');
  try {
    return execFileSync('node', [CLI, ...args], {
      cwd: CORE_ROOT,
      encoding: 'utf8',
      env: { ...process.env, PI_DB_PATH: dbPath },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('report-amazon --json prints only clean, parseable JSON to stdout — no ANSI/log leakage', () => {
  const stdout = runCli(['report-amazon', 'B0FIXTURE1', '--fixture', RAW_FIXTURE, '--json']);
  assert.doesNotMatch(stdout, ANSI_ESCAPE);
  const parsed = JSON.parse(stdout); // throws if anything else was interleaved
  assert.equal(parsed.identity.externalId, 'B0FIXTURE1');
  assert.ok(Array.isArray(parsed.metrics));
  assert.ok(Array.isArray(parsed.findings));
  assert.equal(parsed.sourceMetadata.intelligenceMode, 'DETERMINISTIC_ONLY');
});

test('report-amazon text mode prints a human summary, no APIFY_TOKEN needed with --fixture', () => {
  const stdout = runCli(['report-amazon', 'B0FIXTURE1', '--fixture', RAW_FIXTURE]);
  assert.match(stdout, /^Listing:/m);
  assert.match(stdout, /^Metrics:/m);
  assert.match(stdout, /^Findings:/m);
  assert.match(stdout, /^Intelligence:\s+DETERMINISTIC_ONLY/m);
});

test('inspect-amazon remains a separate, working command (report-amazon is additive)', () => {
  const stdout = runCli(['inspect-amazon', 'B0FIXTURE1', '--fixture', RAW_FIXTURE, '--json']);
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.listing.external_id, 'B0FIXTURE1');
  assert.ok(!('metrics' in parsed)); // inspect-amazon never gained analysis fields
});

test('usage error lists both commands and exits non-zero', () => {
  assert.throws(
    () => runCli([]),
    (err) => {
      assert.match(String(err.stderr), /inspect-amazon\|report-amazon/);
      assert.notEqual(err.status, 0);
      return true;
    }
  );
});
