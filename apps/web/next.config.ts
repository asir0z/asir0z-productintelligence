import type { NextConfig } from "next";
import path from "node:path";

// Extra origins allowed to invoke Server Actions (comma-separated hosts),
// e.g. "lagrange.example.invalid". Same-origin requests need no entry; this only
// matters when a proxy rewrites Host. Read at build and at `next start`.
const allowedOrigins = (process.env.LAGRANGE_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim().replace(/^https?:\/\//, "").replace(/\/+$/, ""))
  .filter(Boolean);

const isProd = process.env.NODE_ENV === "production";

const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Framing and plugin/base/form hijacking are blocked for every page. Script
  // sources are not restricted here (Next's inline bootstrap would need nonces).
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  ...(isProd ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  // Browser-safe renderers are shared with core/ at the repository root.
  turbopack: { root: path.resolve(__dirname, "../..") },
  outputFileTracingRoot: path.resolve(__dirname, "../.."),
  // Self-contained server for the Docker image (apps/web/Dockerfile).
  output: "standalone",
  poweredByHeader: false,
  experimental: {
    serverActions: { allowedOrigins, bodySizeLimit: "64kb" },
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Authenticated pages and Core proxy responses must never be cached.
      { source: "/console/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
      { source: "/api/pi-core/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
      // The public synthetic demo report has no scripts: lock it down completely
      // (a later rule with the same key overrides the global CSP above).
      {
        source: "/demo/rapor",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" }],
      },
    ];
  },
  // Lagrange (native shell + direct browser use) loads this dev server via
  // http://127.0.0.1:3000, not http://localhost:3000 — Core's own HTTP
  // boundary (core/src/server.js) binds 127.0.0.1 by default, so Lagrange's
  // defaults match it. Without this, `next dev`'s Turbopack dev-origin
  // safety check silently blocks /_next/static/* chunks for that origin:
  // the page still returns 200 with server-rendered HTML, but client JS
  // never loads, so nothing ever hydrates — a real, easy-to-miss local bug
  // (production `next start` is unaffected; this only applies to `next dev`).
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
