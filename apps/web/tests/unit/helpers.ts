import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeAuthDb, openAuthDb } from "../../lib/auth/db.ts";

// A fresh auth database in a temp directory; never the app's data/auth.db.
export function tempAuthDb() {
  const dir = mkdtempSync(join(tmpdir(), "lagrange-auth-test-"));
  const path = join(dir, "auth.db");
  const db = openAuthDb(path);
  return {
    db,
    path,
    dir,
    cleanup() {
      closeAuthDb(path);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const OWNER_PASSWORD = "correct horse battery staple";
export const ADMIN_PASSWORD = "another long passphrase";
