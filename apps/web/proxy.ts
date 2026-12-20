import { NextResponse, type NextRequest } from "next/server";

// Optimistic gate only: redirects (pages) or rejects (API) requests that do
// not even carry a session cookie. It never decides that a request IS
// authorized — the real check (session lookup + role) runs in each page,
// Server Action and route handler through lib/auth/dal.ts.
const SESSION_COOKIES = ["__Host-lagrange_session", "lagrange_session"];

export function proxy(request: NextRequest) {
  const hasSessionCookie = SESSION_COOKIES.some((name) => request.cookies.has(name));
  if (hasSessionCookie) return NextResponse.next();

  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "sign in required" } }, { status: 401 });
  }
  const login = new URL("/login", request.url);
  login.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/console/:path*", "/legacy-demo/:path*", "/api/pi-core/:path*"],
};
