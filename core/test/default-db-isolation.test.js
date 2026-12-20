// Regression: the test suite must never create, migrate or write the
// application database (data/product-intelligence.db). Before this guard,
// agent-boundary tests reached it through processAgentRequest's implicit
// default path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORBID_DEFAULT_DB_ENV, defaultDbPath, initDb, openReadOnlyDb } from '../src/persistence/db.js';
import { processAgentRequest } from '../src/application/agent-boundary.js';

const CORE = join(dirname(fileURLToPath(import.meta.url)), '..');

// Fingerprint without opening the file as a database.
const fingerprint = () => {
  const p = defaultDbPath();
  if (!existsSync(p)) return 'absent';
  const s = statSync(p);
  return `${s.size}:${s.mtimeMs}`;
};

function withGuard(fn) {
  const original = process.env[FORBID_DEFAULT_DB_ENV];
  process.env[FORBID_DEFAULT_DB_ENV] = '1';
  try {
    return fn();
  } finally {
    if (original === undefined) delete process.env[FORBID_DEFAULT_DB_ENV];
    else process.env[FORBID_DEFAULT_DB_ENV] = original;
  }
}

test('npm test loads the isolation setup, and the guard is active in this run', () => {
  const pkg = JSON.parse(readFileSync(join(CORE, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.test, /--import \.\/test-support\/isolated-env\.js/);
  if (process.env.npm_lifecycle_event === 'test') assert.equal(process.env[FORBID_DEFAULT_DB_ENV], '1');
});

test('with the guard, the application database is refused implicitly and by explicit path', () => withGuard(() => {
  const before = fingerprint();
  assert.throws(() => initDb(), new RegExp(FORBID_DEFAULT_DB_ENV));
  assert.throws(() => initDb(defaultDbPath()), new RegExp(FORBID_DEFAULT_DB_ENV));
  assert.throws(() => openReadOnlyDb(), new RegExp(FORBID_DEFAULT_DB_ENV));
  assert.equal(fingerprint(), before);

  // Explicit temporary and in-memory databases keep working.
  initDb(':memory:').close();
  const dir = mkdtempSync(join(tmpdir(), 'pi-isolation-'));
  try {
    initDb(join(dir, 'test.db')).close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}));

test('the agent boundary without a dbPath cannot reach the application database', async () => {
  const original = process.env[FORBID_DEFAULT_DB_ENV];
  process.env[FORBID_DEFAULT_DB_ENV] = '1';
  const before = fingerprint();
  try {
    const result = await processAgentRequest({
      request: { subjectInput: 'B012345678', capabilities: ['CUSTOMER_SATISFACTION'] },
      requestSource: 'test',
      apifyToken: null,
    }).catch((err) => ({ ok: false, thrown: err }));
    assert.notEqual(result.ok, true);
  } finally {
    if (original === undefined) delete process.env[FORBID_DEFAULT_DB_ENV];
    else process.env[FORBID_DEFAULT_DB_ENV] = original;
  }
  assert.equal(fingerprint(), before);
});
