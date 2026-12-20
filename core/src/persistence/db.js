import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

// core/ sits at the repo root alongside apps/, docs/, workflows/ — data/ is a
// sibling of core/, not inside it, so it isn't specific to this package.
export function defaultDbPath() {
  const coreRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  return join(coreRoot, '..', 'data', 'product-intelligence.db');
}

// Test isolation: with PI_FORBID_DEFAULT_DB=1 (set for the whole `npm test`
// run by test-support/isolated-env.js) the application database is refused,
// whether reached implicitly or by passing its path, so a test can never
// create or migrate data/product-intelligence.db. Unset in normal runs.
export const FORBID_DEFAULT_DB_ENV = 'PI_FORBID_DEFAULT_DB';

function assertDefaultDbAllowed(dbPath) {
  if (process.env[FORBID_DEFAULT_DB_ENV] !== '1') return;
  if (dbPath === ':memory:' || resolve(dbPath) !== resolve(defaultDbPath())) return;
  throw new Error(`the default application database is disabled in this process (${FORBID_DEFAULT_DB_ENV}=1); pass an explicit temporary dbPath`);
}

function ensureParentDir(dbPath) {
  if (dbPath === ':memory:') return;
  mkdirSync(dirname(dbPath), { recursive: true });
}

function listMigrations() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

// Opens (creating if needed) the database and applies any migration not yet
// recorded in schema_migrations. Safe to call repeatedly — already-applied
// migrations are skipped, and every migration's own DDL uses IF NOT EXISTS.
export function initDb(dbPath = defaultDbPath()) {
  assertDefaultDbAllowed(dbPath);
  ensureParentDir(dbPath);
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    db.prepare('SELECT id FROM schema_migrations').all().map((row) => row.id)
  );

  for (const file of listMigrations()) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    db.exec('BEGIN;');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(
        file,
        new Date().toISOString()
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  return db;
}

// Strict persistence reads: never create a file, directory, schema, or
// migration. Callers must fail when the persisted database/schema is absent.
export function openReadOnlyDb(dbPath = defaultDbPath()) {
  if (dbPath === ':memory:') throw new Error('read-only persistence requires an existing database');
  assertDefaultDbAllowed(dbPath);
  return new DatabaseSync(dbPath, { readOnly: true });
}

export function getHealth(db) {
  try {
    const migrationCount = db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n;
    return { database: 'healthy', schema_version: migrationCount };
  } catch (err) {
    return { database: 'error', schema_version: null, error: String(err.message ?? err) };
  }
}

export function getReadiness(db) {
  try {
    const health = getHealth(db);
    if (health.database !== 'healthy') return { ...health, ready: false };

    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
    const foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all().length;
    return {
      ready: integrity === 'ok' && foreignKeyViolations === 0,
      database: integrity === 'ok' ? 'healthy' : 'error',
      schema_version: health.schema_version,
      integrity,
      foreign_key_violations: foreignKeyViolations,
    };
  } catch (err) {
    return {
      ready: false,
      database: 'error',
      schema_version: null,
      integrity: 'error',
      foreign_key_violations: null,
      error: String(err.message ?? err),
    };
  }
}
