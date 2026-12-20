import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LOGIN_WINDOW_MS, MAX_FAILURES_PER_EMAIL, SESSION_IDLE_MS, SESSION_TTL_MS } from "../../lib/auth/config.ts";
import { attemptLogin } from "../../lib/auth/login.ts";
import { hashPassword, passwordPolicyError, verifyPassword } from "../../lib/auth/password.ts";
import { createSession, hashSessionToken, invalidateSession, validateSession } from "../../lib/auth/session.ts";
import { bootstrapOwner, createUser, getOwner, hasRole, setUserActive, UserError } from "../../lib/auth/users.ts";
import { ADMIN_PASSWORD, OWNER_PASSWORD, tempAuthDb } from "./helpers.ts";

test("password: scrypt hash format, verify, policy, tampered parameters rejected", async () => {
  const hash = await hashPassword(OWNER_PASSWORD);
  assert.match(hash, /^scrypt\$131072\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/);
  assert.ok(!hash.includes(OWNER_PASSWORD));
  assert.equal(await verifyPassword(OWNER_PASSWORD, hash), true);
  assert.equal(await verifyPassword("wrong password here", hash), false);
  assert.notEqual(await hashPassword(OWNER_PASSWORD), hash, "random salt");

  assert.match(passwordPolicyError("short") ?? "", /en az 12/);
  assert.match(passwordPolicyError(" leading space pw") ?? "", /boşluk/);
  assert.equal(passwordPolicyError(OWNER_PASSWORD), null);
  await assert.rejects(() => hashPassword("short"));

  const parts = hash.split("$");
  assert.equal(await verifyPassword(OWNER_PASSWORD, ["scrypt", 2 ** 24, 8, 1, parts[4], parts[5]].join("$")), false, "oversized N refused");
  assert.equal(await verifyPassword(OWNER_PASSWORD, "plain:" + OWNER_PASSWORD), false);
});

test("sessions: only the token hash is stored; absolute TTL, idle timeout and logout revoke", async (t) => {
  const { db, cleanup } = tempAuthDb();
  t.after(cleanup);
  const owner = await createUser(db, { email: "owner@example.com", password: OWNER_PASSWORD, role: "OWNER" });
  const now = 1_000_000_000_000;
  const { token, expiresAt } = createSession(db, owner.id, now);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(expiresAt, now + SESSION_TTL_MS);
  const ids = (db.prepare("SELECT id FROM sessions").all() as { id: string }[]).map((r) => r.id);
  assert.deepEqual(ids, [hashSessionToken(token)]);
  assert.ok(!ids.includes(token), "raw token never stored");

  assert.equal(validateSession(db, token, now + 1000)?.user.email, "owner@example.com");
  assert.equal(validateSession(db, token.slice(0, -1) + "x", now + 1000), null);
  for (const bad of ["", "short", "a".repeat(200), "../../etc", null, undefined]) assert.equal(validateSession(db, bad as string, now), null);

  // Idle timeout.
  assert.equal(validateSession(db, token, now + SESSION_IDLE_MS + 1), null);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n, 0, "expired row deleted");

  // Absolute lifetime even with activity.
  const s2 = createSession(db, owner.id, now);
  let at = now;
  while (at + SESSION_IDLE_MS / 2 < now + SESSION_TTL_MS) {
    at += SESSION_IDLE_MS / 2;
    assert.ok(validateSession(db, s2.token, at));
  }
  assert.equal(validateSession(db, s2.token, now + SESSION_TTL_MS), null);

  // Logout.
  const s3 = createSession(db, owner.id, now);
  invalidateSession(db, s3.token);
  assert.equal(validateSession(db, s3.token, now + 1), null);
});

test("login: generic failure, no enumeration, lockout per e-mail and per IP, success rotates token", async (t) => {
  const { db, cleanup } = tempAuthDb();
  t.after(cleanup);
  await createUser(db, { email: "owner@example.com", password: OWNER_PASSWORD, role: "OWNER" });
  const admin = await createUser(db, { email: "admin@example.com", password: ADMIN_PASSWORD, role: "ADMIN" });
  const now = 2_000_000_000_000;

  const unknown = await attemptLogin(db, { email: "nobody@example.com", password: OWNER_PASSWORD, ip: "1.1.1.1" }, now);
  const wrong = await attemptLogin(db, { email: "owner@example.com", password: "wrong password here", ip: "1.1.1.1" }, now);
  assert.deepEqual(unknown, { ok: false, reason: "INVALID" });
  assert.deepEqual(wrong, unknown, "unknown e-mail and wrong password are indistinguishable");

  const ok = await attemptLogin(db, { email: " Owner@Example.com ", password: OWNER_PASSWORD, ip: "1.1.1.1" }, now);
  assert.equal(ok.ok, true);
  const ok2 = await attemptLogin(db, { email: "owner@example.com", password: OWNER_PASSWORD, ip: "1.1.1.1" }, now);
  assert.ok(ok.ok && ok2.ok && ok.token !== ok2.token, "a new token per login");

  // Deactivated accounts fail like a wrong password.
  setUserActive(db, admin.id, false);
  assert.deepEqual(await attemptLogin(db, { email: "admin@example.com", password: ADMIN_PASSWORD, ip: "2.2.2.2" }, now), { ok: false, reason: "INVALID" });

  // Per-e-mail lockout: after N failures even the right password is refused, until the window passes.
  for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++) {
    await attemptLogin(db, { email: "owner@example.com", password: "wrong password here", ip: `10.0.0.${i}` }, now + 1);
  }
  assert.deepEqual(await attemptLogin(db, { email: "owner@example.com", password: OWNER_PASSWORD, ip: "3.3.3.3" }, now + 2), { ok: false, reason: "LOCKED" });
  const later = await attemptLogin(db, { email: "owner@example.com", password: OWNER_PASSWORD, ip: "3.3.3.3" }, now + LOGIN_WINDOW_MS + 10);
  assert.equal(later.ok, true, "lock expires with the window");

  // Per-IP lockout across many e-mails.
  for (let i = 0; i < 30; i++) {
    await attemptLogin(db, { email: `spray${i}@example.com`, password: "wrong password here", ip: "9.9.9.9" }, now + LOGIN_WINDOW_MS + 20);
  }
  assert.deepEqual(await attemptLogin(db, { email: "owner@example.com", password: OWNER_PASSWORD, ip: "9.9.9.9" }, now + LOGIN_WINDOW_MS + 30), { ok: false, reason: "LOCKED" });
});

test("users: single OWNER bootstrap is idempotent; roles; owner cannot be deactivated", async (t) => {
  const { db, path, cleanup } = tempAuthDb();
  t.after(cleanup);
  assert.deepEqual(await bootstrapOwner(db, { email: "Owner@Example.com", password: OWNER_PASSWORD }), { status: "created", email: "owner@example.com" });
  const hashBefore = (db.prepare("SELECT password_hash FROM users").get() as { password_hash: string }).password_hash;
  assert.deepEqual(await bootstrapOwner(db, { email: "owner@example.com", password: "a different long password" }), { status: "exists", email: "owner@example.com" });
  assert.equal((db.prepare("SELECT password_hash FROM users").get() as { password_hash: string }).password_hash, hashBefore, "re-run changes nothing");
  await assert.rejects(() => bootstrapOwner(db, { email: "other@example.com", password: OWNER_PASSWORD }), (e: unknown) => e instanceof UserError && e.code === "OWNER_EXISTS");
  assert.throws(() => db.prepare("INSERT INTO users (id, email, password_hash, role, active, created_at, updated_at) VALUES ('x', 'x@example.com', 'h', 'OWNER', 1, 0, 0)").run(), /UNIQUE/);

  const owner = getOwner(db)!;
  assert.throws(() => setUserActive(db, owner.id, false), (e: unknown) => e instanceof UserError && e.code === "OWNER_PROTECTED");
  await assert.rejects(() => createUser(db, { email: "owner@example.com", password: ADMIN_PASSWORD, role: "ADMIN" }), (e: unknown) => e instanceof UserError && e.code === "EMAIL_EXISTS");
  await assert.rejects(() => createUser(db, { email: "not-an-email", password: ADMIN_PASSWORD, role: "ADMIN" }), (e: unknown) => e instanceof UserError && e.code === "INVALID_EMAIL");

  // Deactivating an ADMIN revokes its sessions immediately.
  const admin = await createUser(db, { email: "admin@example.com", password: ADMIN_PASSWORD, role: "ADMIN" });
  const s = createSession(db, admin.id);
  setUserActive(db, admin.id, false);
  assert.equal(validateSession(db, s.token), null);

  assert.equal(hasRole({ role: "ADMIN" }, ["OWNER"]), false);
  assert.equal(hasRole({ role: "OWNER" }, ["OWNER", "ADMIN"]), true);
  assert.equal(hasRole(null, ["OWNER", "ADMIN"]), false);

  // Plaintext passwords never reach the database file.
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const bytes = readFileSync(path).toString("latin1");
  assert.ok(!bytes.includes(OWNER_PASSWORD) && !bytes.includes(ADMIN_PASSWORD));
});
