// Browser-side client for the Lagrange local UI.
// Analysis responses stay canonical (EN). Shared Core rendering composes the
// selected locale in the browser, without rerunning or mutating analysis. Calls this Next.js app's
// own /api/pi-core/* proxy routes (never Core directly — see
// app/api/pi-core/*/route.ts), which forward to core/src/server.js. Every
// function returns Core's real response shape or an honest failure — never
// a fabricated fallback value standing in for real data.
import { t } from "@/lib/i18n";
import type {
  CoreDecisionResponse,
  CoreErrorResponse,
  CoreHistoryResponse,
  CoreSavedReportResponse,
  CoreReportResponse,
  CoreEvidence,
  CoreStatus,
  FixtureDescriptor,
  RecentListing,
} from "@/types/core";

export type CoreResult<T> = { ok: true; data: T } | { ok: false; error: string };

// Real-product outcome: success, an honest "nothing to analyze yet"
// (Core's NO_REUSABLE_CAPTURE — not a failure), or a genuine error.
export type RealResult<T> =
  | { ok: true; data: T }
  | { ok: false; kind: "no_capture"; message: string }
  | { ok: false; kind: "error"; message: string; code?: string };

// A malformed-input error is Core's own validation vocabulary ("Input is
// neither a valid ASIN nor a valid URL"), not evidence — recompose it in the
// requested locale like any other business-facing string, same as
// DecisionResults.tsx already does per-competitor via error.code. Any other
// code falls back to the raw message (still shown, just not fabricated).
export function realErrorMessage(locale: "en" | "tr" | undefined, code: string | undefined): string {
  if (code === "INVALID_INPUT" || code === "INVALID_REQUEST") return t(locale ?? "en", "error.invalidInput");
  return t(locale ?? "en", "decision.somethingWrong");
}

async function asCoreResult<T>(res: Response): Promise<CoreResult<T>> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: `The server returned an unexpected response (HTTP ${res.status})` };
  }
  if (!res.ok) {
    const err = body as CoreErrorResponse;
    return { ok: false, error: err?.error?.message ?? `The request failed (HTTP ${res.status})` };
  }
  return { ok: true, data: body as T };
}

async function asRealResult<T>(res: Response): Promise<RealResult<T>> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, kind: "error", message: `The server returned an unexpected response (HTTP ${res.status})` };
  }
  if (res.ok) return { ok: true, data: body as T };

  const err = body as CoreErrorResponse;
  const code = err?.error?.code;
  const message = err?.error?.message ?? `The request failed (HTTP ${res.status})`;
  if (code === "NO_REUSABLE_CAPTURE" || res.status === 422) {
    return { ok: false, kind: "no_capture", message };
  }
  return { ok: false, kind: "error", message, code };
}

export async function fetchCoreStatus(): Promise<CoreStatus> {
  try {
    const res = await fetch("/api/pi-core/status", { cache: "no-store" });
    return (await res.json()) as CoreStatus;
  } catch (err) {
    return { reachable: false, health: null, ready: null, error: err instanceof Error ? err.message : "unreachable" };
  }
}

export async function fetchFixtures(): Promise<CoreResult<{ fixtures: FixtureDescriptor[] }>> {
  const res = await fetch("/api/pi-core/fixtures", { cache: "no-store" });
  return asCoreResult(res);
}

// Every distinct product analyzed so far, newest-first — lets a returning
// user find a past analysis again without retyping its exact URL/ASIN.
// Core's listings table doesn't distinguish fixture-sourced from real
// acquisitions at the listing level, so a demo capture run through the
// same UI shows up here too — self-evident in practice since its title is
// literally "Demo Handmade Ceramic Mug" etc, not mistakable for a real
// product.
export async function fetchRecentListings(): Promise<CoreResult<{ listings: RecentListing[] }>> {
  const res = await fetch("/api/pi-core/listings", { cache: "no-store" });
  return asCoreResult(res);
}

export async function fetchSavedReport(
  listingId: string,
  reportId: string | null,
): Promise<CoreResult<CoreSavedReportResponse>> {
  const query = new URLSearchParams({ listingId });
  if (reportId) query.set("reportId", reportId);
  try {
    return asCoreResult(await fetch(`/api/pi-core/saved-report?${query}`, { cache: "no-store" }));
  } catch {
    return { ok: false, error: "Saved report could not be loaded." };
  }
}

// Resolves one evidence id — already cited by a metric/finding/decision
// item — back to what was actually observed (raw value, captured at).
export async function fetchEvidence(id: string): Promise<CoreResult<CoreEvidence>> {
  const res = await fetch("/api/pi-core/evidence", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  return asCoreResult(res);
}

export async function runReport(params: { asin: string; fixtureKey: string; locale?: "en" | "tr" }): Promise<CoreResult<CoreReportResponse>> {
  const res = await fetch("/api/pi-core/report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ asin: params.asin, fixtureKey: params.fixtureKey, locale: "en" }),
  });
  return asCoreResult(res);
}

export async function runHistory(params: { asin: string; fixtureKey: string; locale?: "en" | "tr" }): Promise<CoreResult<CoreHistoryResponse>> {
  const res = await fetch("/api/pi-core/history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ asin: params.asin, fixtureKey: params.fixtureKey, locale: "en" }),
  });
  return asCoreResult(res);
}

export type ExportResult =
  | { ok: true; blob: Blob; filename: string; text: string }
  | { ok: false; error: string };

// Ask Core to render the report bundle the UI already holds as a shareable
// artifact ("txt" or "html"). Core does the formatting; nothing is
// re-analyzed. Returns the bytes plus the filename Core chose.
export async function exportReport(
  report: CoreHistoryResponse & { decision?: CoreDecisionResponse | null },
  format: "txt" | "html",
  locale: "en" | "tr",
): Promise<ExportResult> {
  let res: Response;
  try {
    res = await fetch("/api/pi-core/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ format, locale, report }),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "export request failed" };
  }
  if (!res.ok) {
    let message = `Export failed (HTTP ${res.status})`;
    try {
      const body = (await res.json()) as CoreErrorResponse;
      message = body?.error?.message ?? message;
    } catch {
      /* non-JSON error body */
    }
    return { ok: false, error: message };
  }
  const text = await res.text();
  const disposition = res.headers.get("content-disposition") ?? "";
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] ?? `Lagrange_report.${format === "html" ? "html" : "txt"}`;
  const type = format === "html" ? "text/html" : "text/plain";
  return { ok: true, blob: new Blob([text], { type: `${type};charset=utf-8` }), filename, text };
}

// Real-product path: forward the raw pasted string as `input` (a URL or a
// bare ASIN) and let Core normalize it. No fixtureKey — this exercises the
// real acquisition path, which is bounded to cached / already-completed data
// and never starts a new billable run (see core/src/connectors/amazon/
// apify-source.js). A "no reusable capture" answer comes back as
// { ok: false, kind: "no_capture" }, not an error.
export async function runRealHistory(input: string, locale?: "en" | "tr"): Promise<RealResult<CoreHistoryResponse>> {
  let res: Response;
  try {
    res = await fetch("/api/pi-core/history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input, locale: "en" }),
    });
  } catch {
    return { ok: false, kind: "error", message: t(locale ?? "en", "request.connectionInterrupted") };
  }
  return asRealResult(res);
}

// Decision Intelligence over the real acquisition path: the subject plus an
// optional set of competitor inputs. Same "no reusable capture" honesty as
// runRealHistory — a subject or every competitor with nothing cached comes
// back as { ok: false, kind: "no_capture" }, not a hard error. A single
// failing competitor does not fail the whole request (see
// competitorErrors on the success payload).
export async function runRealDecision(
  input: string,
  competitorInputs: string[],
  locale?: "en" | "tr",
): Promise<RealResult<CoreDecisionResponse>> {
  let res: Response;
  try {
    res = await fetch("/api/pi-core/decision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input, competitorInputs, locale: "en" }),
    });
  } catch {
    return { ok: false, kind: "error", message: t(locale ?? "en", "request.connectionInterrupted") };
  }
  return asRealResult(res);
}

// Fixture-backed Decision Intelligence — the always-available, zero-cost
// demo path (see FixtureDecisionPanel). `competitors` pairs each selected
// competitor fixture's own ASIN with its fixtureKey; Core's fixtureKey
// override makes acquisition fully offline/deterministic, so this never
// returns "no_capture" (that outcome is specific to the real, cached-only
// acquisition path — see runRealDecision).
export async function runFixtureDecision(params: {
  asin: string;
  fixtureKey: string;
  competitors: { asin: string; fixtureKey: string }[];
  locale?: "en" | "tr";
}): Promise<CoreResult<CoreDecisionResponse>> {
  let res: Response;
  try {
    res = await fetch("/api/pi-core/decision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asin: params.asin,
        fixtureKey: params.fixtureKey,
        competitorInputs: params.competitors.map((c) => c.asin),
        competitorFixtureKeys: params.competitors.map((c) => c.fixtureKey),
        locale: "en",
      }),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "decision request failed" };
  }
  return asCoreResult(res);
}
