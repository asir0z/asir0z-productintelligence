import { requireApiUser, STAFF } from "@/lib/auth/dal";
import { NextResponse } from "next/server";
import { piCoreBaseUrl } from "@/lib/pi-core-server";
import type { CoreStatus } from "@/types/core";

// Combines Core's /health and /ready into one honest status object for the
// UI. Never fabricates a "reachable" status — a fetch failure (Core not
// running) is reported as-is so the UI can show a real offline state.
export async function GET(request: Request) {
  // Staff only: verified here, not just in proxy.ts.
  const auth = await requireApiUser(request, STAFF);
  if (auth instanceof Response) return auth;
  const base = piCoreBaseUrl();
  try {
    const [healthRes, readyRes] = await Promise.all([
      fetch(`${base}/health`, { cache: "no-store" }),
      fetch(`${base}/ready`, { cache: "no-store" }),
    ]);
    const health = healthRes.ok ? await healthRes.json() : null;
    const ready = await readyRes.json().catch(() => null);
    const status: CoreStatus = { reachable: true, health, ready };
    return NextResponse.json(status);
  } catch (err) {
    const status: CoreStatus = {
      reachable: false,
      health: null,
      ready: null,
      error: err instanceof Error ? err.message : "Core is unreachable",
    };
    return NextResponse.json(status, { status: 200 });
  }
}
