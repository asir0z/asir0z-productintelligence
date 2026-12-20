// Login flow, framework-free so it is unit-testable. One generic failure
// reason for unknown e-mail, wrong password and inactive account (no account
// enumeration); unknown e-mails still pay the full hash cost.
import type { DatabaseSync } from "node:sqlite";
import { MAX_PASSWORD_LENGTH, dummyPasswordHash, verifyPassword } from "./password.ts";
import { clearLoginFailures, isLoginBlocked, recordLoginFailure } from "./rate-limit.ts";
import { createSession, type SessionUser } from "./session.ts";
import { findUserByEmail, normalizeEmail } from "./users.ts";

export type LoginResult =
  | { ok: true; token: string; expiresAt: number; user: SessionUser }
  | { ok: false; reason: "INVALID" | "LOCKED" };

export async function attemptLogin(
  db: DatabaseSync,
  { email, password, ip }: { email: unknown; password: unknown; ip: string },
  now: number = Date.now(),
): Promise<LoginResult> {
  const normalized = normalizeEmail(email) ?? "invalid";
  const pass = typeof password === "string" && password.length <= MAX_PASSWORD_LENGTH ? password : "";

  if (isLoginBlocked(db, { email: normalized, ip }, now)) {
    await verifyPassword(pass, await dummyPasswordHash());
    return { ok: false, reason: "LOCKED" };
  }

  const user = normalized === "invalid" ? null : findUserByEmail(db, normalized);
  const verified = await verifyPassword(pass, user?.password_hash ?? await dummyPasswordHash());
  if (!user || !verified || user.active !== 1 || pass === "") {
    recordLoginFailure(db, { email: normalized, ip }, now);
    return { ok: false, reason: "INVALID" };
  }

  clearLoginFailures(db, normalized);
  // A fresh token on every login (session fixation is not possible).
  const { token, expiresAt } = createSession(db, user.id, now);
  return { ok: true, token, expiresAt, user: { id: user.id, email: user.email, role: user.role } };
}
