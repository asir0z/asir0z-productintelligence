import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const ROOT = resolve(import.meta.dirname, "../../../..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

test("production image is standalone, non-root, and contains the owner bootstrap", () => {
  const dockerfile = read("apps/web/Dockerfile");
  assert.match(dockerfile, /npm ci/);
  assert.match(dockerfile, /\.next\/standalone/);
  assert.match(dockerfile, /USER 1001:1001/);
  assert.match(dockerfile, /scripts\/bootstrap-owner\.ts/);
  assert.doesNotMatch(dockerfile, /NEXT_PUBLIC_PI_CORE_API_URL/);
});

test("dedicated compose persists auth and hardens the web container", () => {
  const compose = read("compose.web.production.yml");
  assert.match(compose, /LAGRANGE_AUTH_DB_PATH: \/data\/auth\.db/);
  assert.match(compose, /web:\s*\n\s*<<: \*runtime-security\s*\n\s*build:/);
  assert.match(compose, /lagrange_auth_data:\/data/);
  assert.match(compose, /no-new-privileges:true/);
  assert.match(compose, /cap_drop:\s*\n\s*- ALL/);
  assert.match(compose, /read_only: true/);
  assert.match(compose, /127\.0\.0\.1:\$\{LAGRANGE_WEB_PORT:-3000\}:3000/);
  assert.match(compose, /profiles: \["admin"\]/);
  assert.match(compose, /\/run\/secrets\/owner_password/);
});
