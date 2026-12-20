"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fetchRecentListings, fetchSavedReport, realErrorMessage, runRealHistory } from "@/lib/pi-core-client";
import { previewAmazonInput } from "@/lib/amazon-input";
import { t, type Locale } from "@/lib/i18n";
import type { CoreHistoryResponse, RecentListing, CoreDecisionResponse } from "@/types/core";
import { ReportSections } from "./ReportSections";
import { DecisionPanel } from "./DecisionPanel";
import { StatusPill } from "./StatusPill";

type RunState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error"; message: string; code?: string }
  | { phase: "no_capture"; message: string; input: string }
  | { phase: "success"; data: CoreHistoryResponse; input: string };

// The primary Lagrange surface: paste a real Amazon product URL or ASIN,
// press Analyze. The raw string goes to Core untouched — Core owns
// normalization (URL → ASIN, marketplace provenance). This path only ever
// reads cached / already-completed marketplace data; it never starts a new
// paid acquisition, so a product with no reusable data comes back as an
// honest empty state, not a failure and not silently-substituted fixture data.
export function RealProductPanel({
  locale,
  coreOnline,
  onSwitchToDemo,
}: {
  locale: Locale;
  coreOnline: boolean;
  onSwitchToDemo: () => void;
}) {
  const [input, setInput] = useState("");
  const [run, setRun] = useState<RunState>({ phase: "idle" });
  const [recentListings, setRecentListings] = useState<RecentListing[]>([]);
  const [decisionData, setDecisionData] = useState<CoreDecisionResponse | null>(null);

  const requestVersion = useRef(0);

  const preview = useMemo(() => previewAmazonInput(input), [input]);
  const trimmed = input.trim();

  async function runAnalysis(rawInput: string) {
    const version = ++requestVersion.current;
    setRun({ phase: "loading" });
    setDecisionData(null);
    const result = await runRealHistory(rawInput, locale);
    if (version !== requestVersion.current) return;
    if (result.ok) {
      setRun({ phase: "success", data: result.data, input: rawInput });
    } else if (result.kind === "no_capture") {
      setRun({ phase: "no_capture", message: result.message, input: rawInput });
    } else {
      setRun({ phase: "error", message: result.message, code: result.code });
    }
  }

  async function handleAnalyze() {
    if (trimmed === "" || !coreOnline || run.phase === "loading") return;
    await runAnalysis(trimmed);
  }

  async function handleSelectRecent(listing: RecentListing) {
    const version = ++requestVersion.current;
    setRun({ phase: "loading" });
    setDecisionData(null);
    const result = await fetchSavedReport(listing.listingId, listing.reportId);
    if (version !== requestVersion.current) return;
    setRun(result.ok
      ? { phase: "success", data: result.data, input: listing.canonicalUrl ?? listing.asin }
      : { phase: "error", message: result.error, code: "SAVED_READ_FAILED" });
  }

  // Fetched once on mount, not re-fetched after every analysis — a
  // returning-user convenience list, not a live-updating dashboard. Only
  // shown before a report is on screen so it never competes for attention
  // with an active result (progressive disclosure: the list is the entry
  // point, not something to keep re-litigating once the user has moved on).
  useEffect(() => {
    let cancelled = false;
    fetchRecentListings().then((result) => {
      if (cancelled || !result.ok) return;
      setRecentListings(result.data.listings);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-6">
      <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">
          {t(locale, "real.title")}
        </h3>

        <label htmlFor="real-input" className="mt-3 block text-xs text-zinc-500">
          {t(locale, "real.inputLabel")}
        </label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input
            id="real-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAnalyze();
            }}
            placeholder={t(locale, "real.placeholder")}
            spellCheck={false}
            // min-w-0 so a long pasted URL can't push the Analyze button out
            // of the flex row (and off-screen in a narrow native window).
            className="w-full min-w-0 flex-1 border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={!coreOnline || trimmed === "" || run.phase === "loading"}
            className="shrink-0 border border-zinc-100 bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:border-zinc-700 disabled:bg-zinc-800 disabled:text-zinc-500"
          >
            {run.phase === "loading" ? t(locale, "real.analyzing") : t(locale, "real.analyze")}
          </button>
        </div>

        <p className="mt-2 text-xs text-zinc-500">
          {trimmed === ""
            ? t(locale, "real.needInput")
            : preview.kind === "asin"
              ? t(locale, "real.detected", { asin: preview.asin, marketplace: "?" })
              : preview.kind === "url" && preview.asin
                ? t(locale, "real.detected", { asin: preview.asin, marketplace: preview.marketplace ?? "?" })
                : preview.kind === "url"
                  ? t(locale, "real.detectedUrl", { marketplace: preview.marketplace ?? "?" })
                  : t(locale, "real.notRecognized")}
        </p>

        {!coreOnline && <p className="mt-2 text-xs text-amber-400">{t(locale, "real.coreOffline")}</p>}
      </section>

      {run.phase === "idle" && recentListings.length > 0 && (
        <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">
            {t(locale, "recent.title")}
          </h3>
          <ul className="mt-3 space-y-2">
            {recentListings.map((listing) => (
              <li key={listing.listingId}>
                <button
                  type="button"
                  onClick={() => handleSelectRecent(listing)}
                  disabled={!coreOnline}
                  className="flex w-full min-w-0 items-center justify-between gap-3 border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-left transition hover:border-zinc-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm text-zinc-200">{listing.title ?? listing.asin}</span>
                      {listing.dataSource === "fixture" && (
                        <span
                          title={t(locale, "recent.sampleDataHint")}
                          className="shrink-0 border border-amber-800 bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-400"
                        >
                          {t(locale, "recent.sampleDataBadge")}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs text-zinc-600">
                      {t(locale, "recent.lastAnalyzed", { date: listing.lastCapturedAt })}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-zinc-500 underline decoration-dotted">
                    {t(locale, "recent.view")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {run.phase === "error" && (
        <section className="border border-red-900 bg-red-950/40 p-4">
          <p className="text-sm text-red-300">{realErrorMessage(locale, run.code)}</p>
          <details className="mt-2 text-xs text-red-400/70">
            <summary className="cursor-pointer">{t(locale, "evidence.technical")}</summary>
            <p className="mt-1 font-mono">{run.code ? `${run.code}: ` : ""}{run.message}</p>
          </details>
        </section>
      )}

      {run.phase === "no_capture" && (
        <section className="border border-zinc-700 bg-zinc-900/40 p-4 sm:p-5">
          <div className="flex items-start gap-2">
            <StatusPill tone="neutral">{t(locale, "nodata.pill")}</StatusPill>
            <p className="text-sm font-medium text-zinc-200">{t(locale, "nodata.title")}</p>
          </div>
          <p className="mt-2 text-sm text-zinc-400">{t(locale, "nodata.body")}</p>
          <p className="mt-3 text-xs text-zinc-500">{t(locale, "nodata.next")}</p>
          <button
            type="button"
            onClick={onSwitchToDemo}
            className="mt-3 border border-zinc-600 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-400 hover:bg-zinc-700"
          >
            {t(locale, "nodata.tryDemo")}
          </button>
          <details className="mt-3 text-xs text-zinc-500">
            <summary className="cursor-pointer text-zinc-400">{t(locale, "nodata.identity")}</summary>
            <pre className="mt-1 whitespace-pre-wrap font-mono text-zinc-500">{run.input}</pre>
            <p className="mt-1 font-mono text-zinc-600">{run.message}</p>
          </details>
        </section>
      )}

      {run.phase === "success" && (
        <>
          <ReportSections data={run.data} decision={decisionData} locale={locale} dataMode={run.data.saved ? "saved" : "cached"} />
          {/* Typing the next input must not change the completed report
              or trigger a decision for a different subject. */}
          {run.data.saved ? (
            <p className="border border-zinc-800 p-4 text-sm text-zinc-400">
              {t(locale, "saved.decisionUnavailable")}
            </p>
          ) : <DecisionPanel key={run.input} subjectInput={run.input} locale={locale} onDecisionLoaded={setDecisionData} />}
        </>
      )}
    </div>
  );
}
