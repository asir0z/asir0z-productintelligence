// Failed-login throttling, persisted in the auth DB. Two independent keys:
// the e-mail (stops guessing one account's password from many IPs) and the
// client IP (stops one source spraying many accounts). Only failures count;
// a successful login clears that e-mail's failures.
import type { DatabaseSync } from "node:sqlite";
import { LOGIN_WINDOW_MS, MAX_FAILURES_PER_EMAIL, MAX_FAILURES_PER_IP } from "./config.ts";

const emailKey = (email: string) => `email:${email}`;
const ipKey = (ip: string) => `ip:${ip}`;

function failuresSince(db: DatabaseSync, key: string, since: number): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE key = ? AND at > ?").get(key, since) as { n: number };
  return row.n;
}

export function isLoginBlocked(db: DatabaseSync, { email, ip }: { email: string; ip: string }, now: number = Date.now()): boolean {
  const since = now - LOGIN_WINDOW_MS;
  return failuresSince(db, emailKey(email), since) >= MAX_FAILURES_PER_EMAIL
    || failuresSince(db, ipKey(ip), since) >= MAX_FAILURES_PER_IP;
}

export function recordLoginFailure(db: DatabaseSync, { email, ip }: { email: string; ip: string }, now: number = Date.now()): void {
  const insert = db.prepare("INSERT INTO login_failures (key, at) VALUES (?, ?)");
  insert.run(emailKey(email), now);
  insert.run(ipKey(ip), now);
  db.prepare("DELETE FROM login_failures WHERE at <= ?").run(now - LOGIN_WINDOW_MS);
}

export function clearLoginFailures(db: DatabaseSync, email: string): void {
  db.prepare("DELETE FROM login_failures WHERE key = ?").run(emailKey(email));
}
