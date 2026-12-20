// Data Access Layer: the single place where pages, Server Actions and route
// handlers resolve the current user and enforce roles. proxy.ts only does an
// optimistic cookie-presence redirect; every protected entry point calls one
// of these functions itself (defence in depth — a proxy bypass grants nothing).
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { sessionCookieName, type Role } from "./config.ts";
import { openAuthDb } from "./db.ts";
import { isSafeMethod, isSameOriginRequest } from "./request.ts";
import { validateSession, type SessionUser } from "./session.ts";

export const STAFF: readonly Role[] = ["OWNER", "ADMIN"];
export const OWNER_ONLY: readonly Role[] = ["OWNER"];

export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(sessionCookieName())?.value;
  if (!token) return null;
  return validateSession(openAuthDb(), token)?.user ?? null;
});

// Pages: redirect to /login when signed out; to /console when the role is
// insufficient (an ADMIN opening an OWNER page).
export async function requirePageUser(roles: readonly Role[], currentPath: string): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(currentPath)}`);
  if (!roles.includes(user.role)) redirect("/console?yetki=yok");
  return user;
}

// Server Actions: reachable by direct POST, so they verify on their own.
export async function requireActionUser(roles: readonly Role[]): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user || !roles.includes(user.role)) throw new Error("FORBIDDEN");
  return user;
}

// Route handlers: returns the user, or a JSON error Response to return as-is.
export async function requireApiUser(request: Request, roles: readonly Role[]): Promise<SessionUser | Response> {
  if (!isSafeMethod(request.method) && !isSameOriginRequest(request.headers)) {
    return NextResponse.json({ error: { code: "CSRF_REJECTED", message: "cross-origin request rejected" } }, { status: 403 });
  }
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "sign in required" } }, { status: 401 });
  }
  if (!roles.includes(user.role)) {
    return NextResponse.json({ error: { code: "FORBIDDEN", message: "insufficient role" } }, { status: 403 });
  }
  return user;
}

