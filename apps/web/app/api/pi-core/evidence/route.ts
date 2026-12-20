import { requireApiUser, STAFF } from "@/lib/auth/dal";
import { NextResponse } from "next/server";
import { piCoreBaseUrl } from "@/lib/pi-core-server";

// Thin proxy to Core's POST /v1/amazon/evidence — resolves one evidence id
// (already cited by a metric/finding/decision item) back to what was
// actually observed. Closes the CLAIM -> WHY? -> EVIDENCE -> SOURCE/
// OBSERVATION chain at the point an id used to be a dead end.
export async function POST(request: Request) {
  // Staff only: verified here, not just in proxy.ts.
  const auth = await requireApiUser(request, STAFF);
  if (auth instanceof Response) return auth;
  const base = piCoreBaseUrl();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_REQUEST", message: "request body is not valid JSON" } },
      { status: 400 },
    );
  }

  try {
    const res = await fetch(`${base}/v1/amazon/evidence`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const responseBody = await res.json();
    return NextResponse.json(responseBody, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { error: { code: "CORE_UNREACHABLE", message: err instanceof Error ? err.message : "Core is unreachable" } },
      { status: 502 },
    );
  }
}
