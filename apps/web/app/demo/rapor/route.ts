import { readDemoReport } from "@/lib/demo-report";

// Public, read-only, synthetic-only. GET serves a pre-generated static file;
// there is no POST and no Core/auth access. The report has no scripts, so the
// CSP forbids all script, connection and framing.
export const dynamic = "force-dynamic";

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Robots-Tag": "noindex, nofollow",
  "Cache-Control": "public, max-age=300",
  "X-Content-Type-Options": "nosniff",
};

export async function GET() {
  const html = await readDemoReport();
  if (!html) {
    return new Response("Demo raporu bu kurulumda üretilmemiş (scripts/build-demo-report.mjs).", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  return new Response(html, { status: 200, headers: HEADERS });
}
