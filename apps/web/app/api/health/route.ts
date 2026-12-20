import { NextResponse } from "next/server";
import { openAuthDb } from "@/lib/auth/db";

// Container health check. Public, but reveals nothing beyond up/down: it
// verifies the auth database is readable and never contacts Core.
export const dynamic = "force-dynamic";

export function GET() {
  try {
    openAuthDb().prepare("SELECT 1").get();
    return NextResponse.json({ status: "ok", service: "lagrange-web" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ status: "error", service: "lagrange-web" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
