// Server-only helper shared by the app/api/pi-core/* route handlers. Never
// imported from client components — the Core base URL is a local address,
// not a secret, but proxying server-side keeps the browser from needing CORS
// support in core/src/server.js and keeps one place that knows the URL.
export function piCoreBaseUrl(): string {
  // Runtime server configuration must not be frozen into a production build
  // like NEXT_PUBLIC_* values are. Keep the old name as a migration fallback.
  return (process.env.PI_CORE_API_URL ?? process.env.NEXT_PUBLIC_PI_CORE_API_URL ?? "http://127.0.0.1:8890").replace(/\/+$/, "");
}
