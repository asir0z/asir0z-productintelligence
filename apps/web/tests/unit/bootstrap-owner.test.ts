import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OWNER_PASSWORD } from "./helpers.ts";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = join(WEB, "scripts", "bootstrap-owner.ts");

function run(args: string[], input?: string) {
  const env = { ...process.env };
  delete env.LAGRANGE_OWNER_EMAIL;
  delete env.LAGRANGE_AUTH_DB_PATH;
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: WEB, env, input, encoding: "utf8" });
}

test("bootstrap-owner CLI: creates once, re-run is a no-op, second owner refused, password never echoed", () => {
  const dir = mkdtempSync(join(tmpdir(), "lagrange-bootstrap-test-"));
  const db = join(dir, "auth.db");
  try {
    const first = run(["--email", "Owner@Example.com", "--db", db], `${OWNER_PASSWORD}\n`);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /OWNER oluşturuldu: owner@example\.com/);

    const again = run(["--email", "owner@example.com", "--db", db]);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /zaten mevcut/);

    const other = run(["--email", "other@example.com", "--db", db], `${OWNER_PASSWORD}\n`);
    assert.equal(other.status, 2);
    assert.match(other.stderr, /OWNER_EXISTS/);

    const pwFile = join(dir, "pw");
    writeFileSync(pwFile, "short\n");
    const weak = run(["--email", "x@example.com", "--db", join(dir, "other.db"), "--password-file", pwFile]);
    assert.equal(weak.status, 1);
    assert.match(weak.stderr, /WEAK_PASSWORD/);

    for (const r of [first, again, other, weak]) {
      assert.ok(!r.stdout.includes(OWNER_PASSWORD) && !r.stderr.includes(OWNER_PASSWORD), "password never printed");
    }
    assert.ok(!readFileSync(db).toString("latin1").includes(OWNER_PASSWORD));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
