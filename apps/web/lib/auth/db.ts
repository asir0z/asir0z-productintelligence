// Auth database: users, sessions and failed-login records in a dedicated
// SQLite file (node:sqlite, no native addon). Separate from Core's
// product-intelligence.db — the web app never opens Core's database.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { authDbPath } from "./config.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'ADMIN')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
-- At most one OWNER, enforced by the database itself.
CREATE UNIQUE INDEX IF NOT EXISTS users_single_owner ON users(role) WHERE role = 'OWNER';

-- id is the SHA-256 of the session token; the token itself is never stored.
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_failures (
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_failures_key_at ON login_failures(key, at);
`;

const open = new Map<string, DatabaseSync>();

export function openAuthDb(dbPath: string = authDbPath()): DatabaseSync {
  const existing = open.get(dbPath);
  if (existing) return existing;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  open.set(dbPath, db);
  return db;
}

export function closeAuthDb(dbPath: string): void {
  const db = open.get(dbPath);
  if (!db) return;
  db.close();
  open.delete(dbPath);
}
