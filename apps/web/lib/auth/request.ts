// Request helpers shared by route handlers and server actions.
//
// CSRF for route handlers: a state-changing request must carry an Origin
// header whose host equals the request host (Host / X-Forwarded-Host) or an
// explicitly allowed origin (LAGRANGE_ALLOWED_ORIGINS). Together with the
// SameSite=Lax session cookie this rejects cross-site form/fetch posts.
// Server Actions are covered by Next's own Origin/Host check.

type HeaderSource = { get(name: string): string | null };

export function allowedOriginHosts(): string[] {
  return (process.env.LAGRANGE_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((s) => s.replace(/^https?:\/\//, "").replace(/\/+$/, ""));
}

export function isSafeMethod(method: string): boolean {
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

export function isSameOriginRequest(headers: HeaderSource): boolean {
  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  const origin = headers.get("origin");
  if (!origin || origin === "null") return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const requestHost = (headers.get("x-forwarded-host") ?? headers.get("host") ?? "").split(",")[0].trim().toLowerCase();
  if (requestHost !== "" && originHost === requestHost) return true;
  return allowedOriginHosts().includes(originHost);
}

// Client IP for rate limiting. Proxy headers are only trusted when the
// deployment says which proxy sits in front (the container publishes its
// port on loopback only, so the proxy is the only client).
export function clientIp(headers: HeaderSource): string {
  const trust = process.env.LAGRANGE_TRUST_PROXY;
  if (trust === "cloudflare") {
    const ip = headers.get("cf-connecting-ip");
    if (ip) return ip.trim().slice(0, 64);
  }
  if (trust === "forwarded") {
    const ip = headers.get("x-forwarded-for")?.split(",")[0];
    if (ip) return ip.trim().slice(0, 64);
  }
  return "unknown";
}

// Post-login redirect target: same-site relative paths only.
export function safeNextPath(value: unknown, fallback = "/console"): string {
  if (typeof value !== "string" || value === "") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || value.includes("\n")) return fallback;
  if (value.startsWith("/login")) return fallback;
  return value.slice(0, 512);
}
