// Server-side sessions. The browser holds a 256-bit random token in an
// httpOnly cookie; the database stores only its SHA-256, so a leaked auth DB
// does not yield usable session cookies. Logout and deactivation delete rows,
// so revocation is immediate (no stateless token that outlives logout).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isProduction, SESSION_IDLE_MS, SESSION_TOUCH_MS, SESSION_TTL_MS, type Role } from "./config.ts";

export type SessionUser = { id: string; email: string; role: Role };
export type ValidSession = { user: SessionUser; expiresAt: number };

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createSession(db: DatabaseSync, userId: string, now: number = Date.now()): { token: string; expiresAt: number } {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + SESSION_TTL_MS;
  db.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)")
    .run(hashSessionToken(token), userId, now, expiresAt, now);
  return { token, expiresAt };
}

export function validateSession(db: DatabaseSync, token: string | undefined | null, now: number = Date.now()): ValidSession | null {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
  const id = hashSessionToken(token);
  const row = db.prepare(
    `SELECT s.expires_at, s.last_seen_at, u.id AS user_id, u.email, u.role, u.active
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ?`,
  ).get(id) as { expires_at: number; last_seen_at: number; user_id: string; email: string; role: Role; active: number } | undefined;
  if (!row) return null;
  if (row.active !== 1 || now >= row.expires_at || now - row.last_seen_at >= SESSION_IDLE_MS) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    return null;
  }
  if (now - row.last_seen_at >= SESSION_TOUCH_MS) {
    db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(now, id);
  }
  return { user: { id: row.user_id, email: row.email, role: row.role }, expiresAt: row.expires_at };
}

export function invalidateSession(db: DatabaseSync, token: string | undefined | null): void {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return;
  db.prepare("DELETE FROM sessions WHERE id = ?").run(hashSessionToken(token));
}

export function invalidateUserSessions(db: DatabaseSync, userId: string): void {
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function pruneExpiredSessions(db: DatabaseSync, now: number = Date.now()): void {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ? OR last_seen_at <= ?").run(now, now - SESSION_IDLE_MS);
}

export type CookieOptions = {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
  expires: Date;
};

// SameSite=Lax: the cookie is not sent on cross-site POSTs; mutating route
// handlers additionally verify the Origin header (lib/auth/origin.ts) and
// Server Actions get Next's built-in Origin/Host check.
export function sessionCookieOptions(expiresAt: number): CookieOptions {
  return { httpOnly: true, secure: isProduction(), sameSite: "lax", path: "/", expires: new Date(expiresAt) };
}

export function newUserId(): string {
  return randomUUID();
}
