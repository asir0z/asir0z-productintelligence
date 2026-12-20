// End-to-end security test against the real production server
// (.next/standalone, NODE_ENV=production). Requires `npm run build` first.
// Uses a temp auth DB and random passwords held only in memory; Core is
// pointed at a closed port, so no Core or provider call can happen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createUser } from "../../lib/auth/users.ts";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SERVER = join(WEB, ".next", "standalone", "apps", "web", "server.js");

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

function keyFreeEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)S?$/i.test(k) || /^LAGRANGE_/.test(k) || /^PI_/.test(k)) delete env[k];
  }
  return { ...env, ...extra };
}

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// Hidden inputs of the n-th <form> (progressive-enhancement Server Action fields).
function formFields(html: string, index = 0): [string, string][] {
  const forms = html.match(/<form[\s\S]*?<\/form>/g) ?? [];
  const form = forms[index];
  assert.ok(form, `form #${index} present`);
  const fields: [string, string][] = [];
  for (const input of form.match(/<input\b[^>]*>/g) ?? []) {
    if (!/type="hidden"/.test(input)) continue;
    const name = input.match(/name="([^"]*)"/)?.[1];
    const value = input.match(/value="([^"]*)"/)?.[1] ?? "";
    if (name) fields.push([unescape(name), unescape(value)]);
  }
  return fields;
}

test("lagrange-web production server: auth, roles, CSRF, logout, brute force, public demo", { timeout: 180_000 }, async (t) => {
  assert.ok(existsSync(SERVER), "run `npm run build` before the e2e test");
  const dir = mkdtempSync(join(tmpdir(), "lagrange-e2e-"));
  const dbPath = join(dir, "auth.db");
  const ownerEmail = "owner@example.test";
  const ownerPassword = randomBytes(18).toString("base64url");
  const adminEmail = "admin@example.test";
  const adminPassword = randomBytes(18).toString("base64url");
  let server: ChildProcess | null = null;
  t.after(async () => {
    if (server && server.exitCode === null) {
      const exited = new Promise((r) => server!.once("exit", r));
      server.kill();
      await exited;
    }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold the file briefly */ }
  });

  const boot = spawnSync(process.execPath, [join(WEB, "scripts", "bootstrap-owner.ts"), "--email", ownerEmail, "--db", dbPath], {
    input: `${ownerPassword}\n`, encoding: "utf8", env: keyFreeEnv({}),
  });
  assert.equal(boot.status, 0, boot.stderr);
  {
    const db = new DatabaseSync(dbPath);
    await createUser(db, { email: adminEmail, password: adminPassword, role: "ADMIN" });
    db.close();
  }

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [SERVER], {
    env: keyFreeEnv({
      NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1", NEXT_TELEMETRY_DISABLED: "1",
      LAGRANGE_AUTH_DB_PATH: dbPath,
      LAGRANGE_DEMO_REPORT_PATH: join(WEB, "demo-assets", "samplebrand-demo-report.tr.html"),
      PI_CORE_API_URL: "http://127.0.0.1:9", // closed port: Core is never reachable here
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  server.stdout?.on("data", (d) => { logs += d; });
  server.stderr?.on("data", (d) => { logs += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }

  const get = (path: string, cookie?: string) => fetch(base + path, { redirect: "manual", headers: cookie ? { cookie } : {} });
  async function submit(path: string, fields: [string, string][], { cookie, origin = base }: { cookie?: string; origin?: string | null } = {}) {
    const body = new FormData();
    for (const [k, v] of fields) body.append(k, v);
    const headers: Record<string, string> = {};
    if (cookie) headers.cookie = cookie;
    if (origin) headers.origin = origin;
    return fetch(base + path, { method: "POST", body, headers, redirect: "manual" });
  }
  async function login(email: string, password: string, origin: string | null = base) {
    const page = await (await get("/login")).text();
    return submit("/login", [...formFields(page), ["email", email], ["password", password]], { origin });
  }
  const sessionCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("__Host-lagrange_session="));

  await t.test("public pages, headers and demo are reachable without login", async () => {
    const home = await get("/");
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /Amazon ürünleriniz için kanıta bağlı kararlar/);
    assert.match(html, /href="mailto:owner@example\.invalid\?subject=Lagrange%20eri%C5%9Fim%20talebi"/);
    assert.doesNotMatch(html, /LagrangeConsole|api\/pi-core/);
    assert.equal(home.headers.get("x-frame-options"), "DENY");
    assert.match(home.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
    assert.match(home.headers.get("strict-transport-security") ?? "", /max-age=/);
    assert.equal(home.headers.get("x-powered-by"), null);

    const demo = await get("/demo");
    assert.equal(demo.status, 200);
    assert.match(await demo.text(), /DEMO \/ SYNTHETIC/);
    const report = await get("/demo/rapor");
    assert.equal(report.status, 200);
    assert.match(report.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    assert.match(await report.text(), /DEMO \/ SYNTHETIC/);
    assert.equal((await fetch(`${base}/demo/rapor`, { method: "POST" })).status, 405, "public demo is read-only");
  });

  await t.test("protected pages and APIs reject anonymous and forged sessions", async () => {
    const consolePage = await get("/console");
    assert.equal(consolePage.status, 307);
    assert.equal(consolePage.headers.get("location"), "/login?next=%2Fconsole");
    assert.equal((await get("/legacy-demo")).status, 307);
    assert.equal((await get("/api/pi-core/status")).status, 401);
    const forged = `__Host-lagrange_session=${"A".repeat(43)}`;
    assert.equal((await get("/api/pi-core/status", forged)).status, 401, "proxy passes, DAL rejects");
    assert.equal((await get("/console", forged)).status, 307);
  });

  let ownerCookie = "";
  await t.test("login: wrong password is generic; correct password sets a hardened session cookie", async () => {
    const wrong = await login(ownerEmail, "definitely-not-the-password");
    assert.equal(sessionCookie(wrong), undefined);
    assert.match(await wrong.text(), /E-posta veya parola hatalı/);

    const crossSite = await login(ownerEmail, ownerPassword, "https://evil.example");
    assert.equal(sessionCookie(crossSite), undefined, "cross-origin Server Action rejected");

    const ok = await login(ownerEmail, ownerPassword);
    assert.equal(ok.status, 303);
    const setCookie = sessionCookie(ok);
    assert.ok(setCookie, "session cookie set");
    assert.match(setCookie!, /HttpOnly/i);
    assert.match(setCookie!, /Secure/i);
    assert.match(setCookie!, /SameSite=lax/i);
    assert.match(setCookie!, /Path=\//);
    assert.doesNotMatch(setCookie!, /Domain=/i);
    ownerCookie = setCookie!.split(";")[0];

    const db = new DatabaseSync(dbPath);
    const ids = (db.prepare("SELECT id FROM sessions").all() as { id: string }[]).map((r) => r.id);
    db.close();
    assert.ok(!ids.includes(ownerCookie.split("=")[1]), "raw token not stored");
  });

  await t.test("OWNER: console, user management and Core proxy (CSRF-checked) work", async () => {
    const consolePage = await get("/console", ownerCookie);
    assert.equal(consolePage.status, 200);
    assert.match(await consolePage.text(), /Lagrange konsol/);
    const users = await get("/console/users", ownerCookie);
    assert.equal(users.status, 200);
    assert.match(await users.text(), new RegExp(adminEmail.replace(".", "\\.")));

    const status = await get("/api/pi-core/status", ownerCookie);
    assert.equal(status.status, 200);
    assert.equal((await status.json()).reachable, false, "Core is not reachable from this test");

    const post = (origin?: string) => fetch(`${base}/api/pi-core/report`, {
      method: "POST", redirect: "manual",
      headers: { cookie: ownerCookie, "content-type": "application/json", ...(origin ? { origin } : {}) },
      body: JSON.stringify({ input: "B0FIXTURE1" }),
    });
    assert.equal((await post()).status, 403, "no Origin -> CSRF rejected");
    assert.equal((await post("https://evil.example")).status, 403, "foreign Origin -> CSRF rejected");
    const same = await post(base);
    assert.equal(same.status, 502, "authorized + same-origin reaches the proxy; Core is down");
  });

  await t.test("ADMIN: console allowed, OWNER-only pages refused", async () => {
    const res = await login(adminEmail, adminPassword);
    const cookie = sessionCookie(res)!.split(";")[0];
    assert.equal((await get("/console", cookie)).status, 200);
    const users = await get("/console/users", cookie);
    assert.equal(users.status, 307);
    assert.equal(users.headers.get("location"), "/console?yetki=yok");
  });

  await t.test("logout revokes the session server-side", async () => {
    const page = await (await get("/console", ownerCookie)).text();
    const forms = page.match(/<form[\s\S]*?<\/form>/g) ?? [];
    const logoutIndex = forms.findIndex((f) => f.includes("Çıkış yap"));
    assert.ok(logoutIndex >= 0);
    const out = await submit("/console", formFields(page, logoutIndex), { cookie: ownerCookie });
    assert.equal(out.status, 303);
    assert.match(out.headers.get("location") ?? "", /\/login\?cikis=1/);
    assert.match(sessionCookie(out) ?? "", /Max-Age=0|Expires=Thu, 01 Jan 1970/i);
    assert.equal((await get("/api/pi-core/status", ownerCookie)).status, 401, "old cookie no longer valid");
    assert.equal((await get("/console", ownerCookie)).status, 307);
  });

  await t.test("brute force: five failures lock the account even for the right password", async () => {
    for (let i = 0; i < 5; i++) await login(ownerEmail, `wrong-password-${i}`);
    const locked = await login(ownerEmail, ownerPassword);
    assert.equal(sessionCookie(locked), undefined);
    assert.match(await locked.text(), /Çok fazla başarısız deneme/);
  });

  assert.ok(!logs.includes(ownerPassword) && !logs.includes(adminPassword), "passwords never logged");
});
