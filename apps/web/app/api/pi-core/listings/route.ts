import { requireApiUser, STAFF } from "@/lib/auth/dal";
import { NextResponse } from "next/server";
import { piCoreBaseUrl } from "@/lib/pi-core-server";

// Thin proxy to Core's GET /v1/amazon/listings — every distinct product
// analyzed so far, newest-first. Powers the "Recently analyzed" list so a
// returning user can find a past analysis without retyping its exact URL.
export async function GET(request: Request) {
  // Staff only: verified here, not just in proxy.ts.
  const auth = await requireApiUser(request, STAFF);
  if (auth instanceof Response) return auth;
  const base = piCoreBaseUrl();
  try {
    const res = await fetch(`${base}/v1/amazon/listings`, { cache: "no-store" });
    const body = await res.json();
    return NextResponse.json(body, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { error: { code: "CORE_UNREACHABLE", message: err instanceof Error ? err.message : "Core is unreachable" } },
      { status: 502 },
    );
  }
}
