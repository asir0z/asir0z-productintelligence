#!/usr/bin/env node
// Generates the public synthetic demo report served at /demo/rapor by running
// the offline Core demo (core/demo/samplebrand-demo.js) and copying its HTML into
// apps/web/demo-assets/. Offline: the demo uses a throwaway temp database,
// refuses the application DB, and gets no key/token-like environment variable.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");
const CORE_DEMO = join(WEB, "..", "..", "core", "demo", "samplebrand-demo.js");
const OUT_DIR = join(WEB, "demo-assets");
const FILE = "samplebrand-demo-report.tr.html";

const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)S?$/i.test(key) || /^LAGRANGE_AMAZON_/.test(key)) delete env[key];
}

const tmp = mkdtempSync(join(tmpdir(), "lagrange-demo-build-"));
try {
  execFileSync(process.execPath, [CORE_DEMO, "--out", tmp], { env, stdio: ["ignore", "ignore", "inherit"] });
  const html = readFileSync(join(tmp, FILE), "utf8");
  if (!html.includes("DEMO / SYNTHETIC")) throw new Error("generated report is missing the synthetic-data banner");
  mkdirSync(OUT_DIR, { recursive: true });
  copyFileSync(join(tmp, FILE), join(OUT_DIR, FILE));
  console.log(`demo report: ${join("demo-assets", FILE)}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
