import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { clientIp, isSameOriginRequest, safeNextPath } from "../../lib/auth/request.ts";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const h = (headers: Record<string, string>) => ({ get: (name: string) => headers[name.toLowerCase()] ?? null });

test("CSRF: state-changing requests need a same-origin (or explicitly allowed) Origin", () => {
  assert.equal(isSameOriginRequest(h({ origin: "https://lagrange.example.invalid", host: "lagrange.example.invalid" })), true);
  assert.equal(isSameOriginRequest(h({ origin: "https://evil.example", host: "lagrange.example.invalid" })), false);
  assert.equal(isSameOriginRequest(h({ host: "lagrange.example.invalid" })), false, "missing Origin rejected");
  assert.equal(isSameOriginRequest(h({ origin: "null", host: "lagrange.example.invalid" })), false);
  assert.equal(isSameOriginRequest(h({ origin: "https://lagrange.example.invalid", host: "x", "sec-fetch-site": "cross-site" })), false);
  assert.equal(isSameOriginRequest(h({ origin: "https://lagrange.example.invalid", host: "127.0.0.1:3000", "x-forwarded-host": "lagrange.example.invalid" })), true);

  process.env.LAGRANGE_ALLOWED_ORIGINS = "https://lagrange.example.invalid";
  try {
    assert.equal(isSameOriginRequest(h({ origin: "https://lagrange.example.invalid", host: "lagrange-web:3000" })), true);
    assert.equal(isSameOriginRequest(h({ origin: "https://other.example.invalid", host: "lagrange-web:3000" })), false);
  } finally {
    delete process.env.LAGRANGE_ALLOWED_ORIGINS;
  }
});

test("open redirect: post-login target is a same-site path only", () => {
  assert.equal(safeNextPath("/console/users"), "/console/users");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "", undefined, 42, "/login?next=/x"]) {
    assert.equal(safeNextPath(bad), "/console", String(bad));
  }
});

test("client IP: proxy headers are trusted only when configured", () => {
  const headers = h({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1, 10.0.0.1" });
  delete process.env.LAGRANGE_TRUST_PROXY;
  assert.equal(clientIp(headers), "unknown");
  process.env.LAGRANGE_TRUST_PROXY = "cloudflare";
  assert.equal(clientIp(headers), "203.0.113.7");
  process.env.LAGRANGE_TRUST_PROXY = "forwarded";
  assert.equal(clientIp(headers), "198.51.100.1");
  delete process.env.LAGRANGE_TRUST_PROXY;
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test("route inventory: every API route is authenticated except the explicit public allow-list", () => {
  const PUBLIC = new Set(["app/api/health/route.ts", "app/demo/rapor/route.ts"]);
  const routes = walk(join(WEB, "app")).filter((p) => p.endsWith("route.ts")).map((p) => relative(WEB, p).replace(/\\/g, "/"));
  assert.ok(routes.length >= 12);
  for (const route of routes) {
    const src = readFileSync(join(WEB, route), "utf8");
    const handlers = src.match(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g) ?? [];
    if (PUBLIC.has(route)) {
      assert.ok(!/export (async )?function (POST|PUT|PATCH|DELETE)\b/.test(src), `${route} public routes are read-only`);
      continue;
    }
    const guards = src.match(/await requireApiUser\(request, (STAFF|OWNER_ONLY)\)/g) ?? [];
    assert.ok(handlers.length > 0 && guards.length === handlers.length, `${route}: every handler must call requireApiUser`);
  }
});

test("pages and owner actions enforce roles on the server", () => {
  const read = (p: string) => readFileSync(join(WEB, p), "utf8");
  assert.match(read("app/console/page.tsx"), /requirePageUser\(STAFF, "\/console"\)/);
  assert.match(read("app/console/users/developer"), /requirePageUser\(OWNER_ONLY, "\/console\/users"\)/);
  assert.match(read("app/legacy-demo/page.tsx"), /requirePageUser\(STAFF, "\/legacy-demo"\)/);
  const actions = read("lib/auth/actions.ts");
  for (const name of ["createAdminAction", "setUserActiveAction", "revokeSessionsAction"]) {
    const body = actions.slice(actions.indexOf(`export async function ${name}`));
    assert.match(body.slice(0, 200), /await requireActionUser\(OWNER_ONLY\)/, name);
  }
  assert.doesNotMatch(read("app/page.tsx"), /LagrangeConsole/, "console is not on the public landing page");
});
