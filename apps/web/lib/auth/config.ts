// Auth configuration. Framework-free: imported by Next (lib/auth/dal.ts,
// server actions, route handlers), by Node scripts (scripts/bootstrap-owner.ts)
// and by tests (node --test, Node 24 type stripping). Erasable TypeScript
// only, relative imports with explicit .ts extensions.
//
// Nothing here is a secret. Sessions are random server-side tokens stored
// hashed in the auth database, so there is no session-signing secret to leak.
import path from "node:path";

export const ROLES = ["OWNER", "ADMIN"] as const;
export type Role = (typeof ROLES)[number];

// Absolute lifetime and idle timeout of a session.
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
// last_seen_at is refreshed at most this often (one write per window).
export const SESSION_TOUCH_MS = 5 * 60 * 1000;

// Brute-force protection: failed logins counted per e-mail and per client IP
// inside a sliding window. Persisted in the auth DB, so a restart does not
// reset the counters.
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const MAX_FAILURES_PER_EMAIL = 5;
export const MAX_FAILURES_PER_IP = 30;

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

// Production must name its database explicitly (a mounted volume); a missing
// variable is a configuration error, never a silent fallback inside the image.
export function authDbPath(): string {
  const configured = process.env.LAGRANGE_AUTH_DB_PATH;
  if (configured && configured.trim() !== "") return path.resolve(configured);
  if (isProduction()) throw new Error("LAGRANGE_AUTH_DB_PATH must be set in production");
  return path.resolve(process.cwd(), "data", "auth.db");
}

// `__Host-` prefix: browsers only accept it with Secure, Path=/ and no Domain,
// so the cookie can never be scoped to a parent domain. Plain HTTP local
// development cannot use Secure cookies reliably, hence the dev name.
export const PROD_SESSION_COOKIE = "__Host-lagrange_session";
export const DEV_SESSION_COOKIE = "lagrange_session";
export function sessionCookieName(): string {
  return isProduction() ? PROD_SESSION_COOKIE : DEV_SESSION_COOKIE;
}
