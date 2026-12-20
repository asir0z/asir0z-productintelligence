import { requireApiUser, STAFF } from "@/lib/auth/dal";
import { NextResponse } from "next/server";
import { piCoreBaseUrl } from "@/lib/pi-core-server";

export async function GET(request: Request) {
  // Staff only: verified here, not just in proxy.ts.
  const auth = await requireApiUser(request, STAFF);
  if (auth instanceof Response) return auth;
  const params = new URL(request.url).searchParams;
  const query = new URLSearchParams({ listingId: params.get("listingId") ?? "" });
  if (params.has("reportId")) query.set("reportId", params.get("reportId") ?? "");
  try {
    const response = await fetch(`${piCoreBaseUrl()}/v1/amazon/saved-report?${query}`, {
      cache: "no-store",
    });
    return NextResponse.json(await response.json(), { status: response.status });
  } catch {
    return NextResponse.json(
      { error: { code: "CORE_UNREACHABLE", message: "Core is unreachable" } },
      { status: 502 },
    );
  }
}

