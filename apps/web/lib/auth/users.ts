// User accounts. There is no self-registration: the single OWNER is created
// by the bootstrap script (scripts/bootstrap-owner.ts), ADMIN accounts only
// by the OWNER (app/console/users). Roles: OWNER (everything, incl. user
// management) and ADMIN (console and Core proxy).
import type { DatabaseSync } from "node:sqlite";
import type { Role } from "./config.ts";
import { hashPassword, passwordPolicyError } from "./password.ts";
import { invalidateUserSessions, newUserId } from "./session.ts";

export type UserRow = { id: string; email: string; role: Role; active: number; created_at: number };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !EMAIL_PATTERN.test(email)) return null;
  return email;
}

export function findUserByEmail(db: DatabaseSync, email: string): (UserRow & { password_hash: string }) | null {
  const row = db.prepare("SELECT id, email, role, active, created_at, password_hash FROM users WHERE email = ?").get(email);
  return (row as (UserRow & { password_hash: string }) | undefined) ?? null;
}

export function getOwner(db: DatabaseSync): UserRow | null {
  const row = db.prepare("SELECT id, email, role, active, created_at FROM users WHERE role = 'OWNER'").get();
  return (row as UserRow | undefined) ?? null;
}

export function listUsers(db: DatabaseSync): UserRow[] {
  return db.prepare("SELECT id, email, role, active, created_at FROM users ORDER BY role DESC, created_at").all() as UserRow[];
}

export class UserError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function createUser(db: DatabaseSync, { email, password, role }: { email: string; password: string; role: Role }, now: number = Date.now()): Promise<UserRow> {
  const normalized = normalizeEmail(email);
  if (!normalized) throw new UserError("INVALID_EMAIL", "Geçerli bir e-posta adresi girin.");
  const policy = passwordPolicyError(password);
  if (policy) throw new UserError("WEAK_PASSWORD", policy);
  if (role !== "OWNER" && role !== "ADMIN") throw new UserError("INVALID_ROLE", "Geçersiz rol.");
  if (findUserByEmail(db, normalized)) throw new UserError("EMAIL_EXISTS", "Bu e-posta ile bir hesap zaten var.");
  if (role === "OWNER" && getOwner(db)) throw new UserError("OWNER_EXISTS", "Bir OWNER hesabı zaten var.");
  const passwordHash = await hashPassword(password);
  const id = newUserId();
  db.prepare("INSERT INTO users (id, email, password_hash, role, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)")
    .run(id, normalized, passwordHash, role, now, now);
  return { id, email: normalized, role, active: 1, created_at: now };
}

// Idempotent owner bootstrap: creates the OWNER once; re-running with the
// same e-mail changes nothing; a different e-mail is refused (one owner).
export async function bootstrapOwner(db: DatabaseSync, { email, password }: { email: string; password: string }): Promise<{ status: "created" | "exists"; email: string }> {
  const normalized = normalizeEmail(email);
  if (!normalized) throw new UserError("INVALID_EMAIL", "Geçerli bir owner e-posta adresi gerekli.");
  const owner = getOwner(db);
  if (owner) {
    if (owner.email === normalized) return { status: "exists", email: owner.email };
    throw new UserError("OWNER_EXISTS", "Farklı bir e-posta ile OWNER zaten tanımlı; değişiklik yapılmadı.");
  }
  const created = await createUser(db, { email: normalized, password, role: "OWNER" });
  return { status: "created", email: created.email };
}

// OWNER cannot be deactivated (it would lock everyone out of user management).
export function setUserActive(db: DatabaseSync, userId: string, active: boolean, now: number = Date.now()): void {
  const row = db.prepare("SELECT role FROM users WHERE id = ?").get(userId) as { role: Role } | undefined;
  if (!row) throw new UserError("NOT_FOUND", "Kullanıcı bulunamadı.");
  if (row.role === "OWNER") throw new UserError("OWNER_PROTECTED", "OWNER hesabı devre dışı bırakılamaz.");
  db.prepare("UPDATE users SET active = ?, updated_at = ? WHERE id = ?").run(active ? 1 : 0, now, userId);
  if (!active) invalidateUserSessions(db, userId);
}

export function hasRole(user: { role: Role } | null | undefined, allowed: readonly Role[]): boolean {
  return Boolean(user && allowed.includes(user.role));
}
