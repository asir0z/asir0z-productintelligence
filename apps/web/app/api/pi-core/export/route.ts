import { requireApiUser, STAFF } from "@/lib/auth/dal";
import { NextResponse } from "next/server";
import { piCoreBaseUrl } from "@/lib/pi-core-server";

// Thin proxy to Core's POST /v1/amazon/export. Forwards the posted bundle
// verbatim and relays Core's rendered artifact (text/plain or text/html)
// with its Content-Disposition intact — all report formatting stays in Core
// (core/src/rendering/report-export.js). No analysis is run here or there.
export async function POST(request: Request) {
  // Staff only: verified here, not just in proxy.ts.
  const auth = await requireApiUser(request, STAFF);
  if (auth instanceof Response) return auth;
  const base = piCoreBaseUrl();
  const raw = await request.text();

  try {
    const res = await fetch(`${base}/v1/amazon/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw,
      cache: "no-store",
    });

    const contentType = res.headers.get("content-type") ?? "application/octet-stream";
    if (contentType.includes("application/json")) {
      // An error envelope from Core — relay it as-is.
      return NextResponse.json(await res.json(), { status: res.status });
    }

    const body = await res.text();
    return new NextResponse(body, {
      status: res.status,
      headers: {
        "Content-Type": contentType,
        ...(res.headers.get("content-disposition")
          ? { "Content-Disposition": res.headers.get("content-disposition") as string }
          : {}),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: "CORE_UNREACHABLE", message: err instanceof Error ? err.message : "Core is unreachable" } },
      { status: 502 },
    );
  }
}
