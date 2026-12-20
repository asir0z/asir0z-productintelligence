#!/usr/bin/env node
// One-time, re-runnable OWNER bootstrap (Node 24, runs .ts directly).
//
//   node scripts/bootstrap-owner.ts --email owner@example.com            # prompts twice, hidden
//   node scripts/bootstrap-owner.ts --email owner@example.com --password-file /run/secrets/owner
//   printf '%s\n' "$PW" | node scripts/bootstrap-owner.ts --email ...     # non-interactive stdin
//
// E-mail: --email or LAGRANGE_OWNER_EMAIL. Database: --db or
// LAGRANGE_AUTH_DB_PATH. Re-running with the same e-mail is a no-op (exit 0);
// a different e-mail while an OWNER exists is refused (exit 2). The password
// is never printed, logged or accepted as a command-line argument.
import { readFileSync } from "node:fs";
import { authDbPath } from "../lib/auth/config.ts";
import { closeAuthDb, openAuthDb } from "../lib/auth/db.ts";
import { getOwner, bootstrapOwner, UserError } from "../lib/auth/users.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stderr.write(question);
    let value = "";
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      process.stderr.write("\n");
    };
    const onData = (chunk: string) => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n") { cleanup(); resolve(value); return; }
        if (c === "\u0003") { cleanup(); reject(new Error("İptal edildi.")); return; }
        if (c === "\u007f" || c === "\b") value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function readStdinLine(): Promise<string> {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return data.split(/\r?\n/)[0] ?? "";
}

async function readPassword(): Promise<string> {
  const file = arg("--password-file");
  if (file) return readFileSync(file, "utf8").split(/\r?\n/)[0] ?? "";
  if (process.stdin.isTTY) {
    const first = await promptHidden("OWNER parolası (en az 12 karakter): ");
    const second = await promptHidden("Parolayı tekrar girin: ");
    if (first !== second) throw new UserError("MISMATCH", "Parolalar eşleşmiyor.");
    return first;
  }
  return readStdinLine();
}

async function main(): Promise<number> {
  const email = arg("--email") ?? process.env.LAGRANGE_OWNER_EMAIL ?? "";
  const dbPath = arg("--db") ?? authDbPath();
  const db = openAuthDb(dbPath);
  try {
    // Re-run without needing the password again when the same owner exists.
    const owner = getOwner(db);
    if (owner && owner.email === email.trim().toLowerCase()) {
      console.log(`OWNER zaten mevcut: ${owner.email}; değişiklik yapılmadı.`);
      return 0;
    }
    const password = await readPassword();
    const result = await bootstrapOwner(db, { email, password });
    console.log(result.status === "created" ? `OWNER oluşturuldu: ${result.email}` : `OWNER zaten mevcut: ${result.email}; değişiklik yapılmadı.`);
    return 0;
  } catch (err) {
    const code = err instanceof UserError ? err.code : "ERROR";
    console.error(`Bootstrap başarısız [${code}]: ${err instanceof Error ? err.message : "bilinmeyen hata"}`);
    return code === "OWNER_EXISTS" ? 2 : 1;
  } finally {
    closeAuthDb(dbPath);
  }
}

process.exitCode = await main();
