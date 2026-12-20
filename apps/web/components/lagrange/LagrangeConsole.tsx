"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { fetchCoreStatus } from "@/lib/pi-core-client";
import type { CoreStatus } from "@/types/core";
import { localeStore, setLocale as persistLocale, t, LOCALES, type Locale } from "@/lib/i18n";
import { RealProductPanel } from "./RealProductPanel";
import { FixturePanel } from "./FixturePanel";
import { StatusPill } from "./StatusPill";

type Mode = "real" | "demo";

export function LagrangeConsole() {
  const [status, setStatus] = useState<CoreStatus | null>(null);
  const [mode, setMode] = useState<Mode>("real");

  // Locale via an external store: the server snapshot is always
  // DEFAULT_LOCALE, the client re-reads localStorage/navigator on mount —
  // no effect-driven setState, no hydration mismatch.
  const locale = useSyncExternalStore(
    localeStore.subscribe,
    localeStore.getSnapshot,
    localeStore.getServerSnapshot,
  );

  // The locale store is the single source of truth for the document language
  // (screen-reader pronunciation, CSS text-transform casing); the server
  // renders DEFAULT_LOCALE, this syncs the client choice — including after reload.
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    let cancelled = false;
    async function refreshStatus() {
      const s = await fetchCoreStatus();
      if (!cancelled) setStatus(s);
    }
    refreshStatus();
    const interval = setInterval(refreshStatus, 8000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const coreOnline = Boolean(status?.reachable && status.ready?.ready);

  function switchLocale(next: Locale) {
    persistLocale(next);
  }

  return (
    <div className="space-y-6">
      <div className="mb-8 max-w-2xl">
        <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">{t(locale, "intro.title")}</h2>
        <p className="mt-3 text-sm leading-relaxed text-zinc-400 sm:text-base">{t(locale, "intro.body")}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CoreStatusBanner status={status} locale={locale} />
        <div className="flex gap-1">
          {LOCALES.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={locale === l}
              onClick={() => switchLocale(l)}
              className={`border px-2 py-1 text-xs font-medium uppercase ${
                locale === l
                  ? "border-zinc-400 bg-zinc-800 text-zinc-100"
                  : "border-zinc-800 bg-zinc-900/40 text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div role="tablist" className="flex gap-1">
          {(["real", "demo"] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`border px-3 py-1.5 text-sm font-medium ${
                mode === m
                  ? "border-zinc-300 bg-zinc-200 text-zinc-950"
                  : "border-zinc-800 bg-zinc-900/40 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
              }`}
            >
              {t(locale, m === "real" ? "mode.real" : "mode.demo")}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-zinc-500">
          {t(locale, mode === "real" ? "mode.hint.real" : "mode.hint.demo")}
        </p>
      </div>

      {mode === "real" ? (
        <RealProductPanel locale={locale} coreOnline={coreOnline} onSwitchToDemo={() => setMode("demo")} />
      ) : (
        <FixturePanel locale={locale} coreOnline={coreOnline} />
      )}
    </div>
  );
}

// A business user's first-ever impression of the product should not be raw
// ops jargon ("/health ok", "schema v2"). Default to one calm, plain-language
// signal; the technical breakdown (endpoint-by-endpoint status, schema
// version) is one click away for the analyst/developer persona, not gone.
function CoreStatusBanner({ status, locale }: { status: CoreStatus | null; locale: Locale }) {
  const [showDetails, setShowDetails] = useState(false);

  if (!status) {
    return <StatusPill tone="neutral">{t(locale, "status.checking")}</StatusPill>;
  }

  const allReady = status.reachable && Boolean(status.ready?.ready);
  const tone = !status.reachable ? "error" : allReady ? "ok" : "warn";
  const label = !status.reachable
    ? t(locale, "status.unavailable")
    : allReady
      ? t(locale, "status.ready")
      : t(locale, "status.starting");

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={tone}>{label}</StatusPill>
        <button
          type="button"
          onClick={() => setShowDetails((v) => !v)}
          className="text-xs text-zinc-500 underline decoration-dotted hover:text-zinc-300"
        >
          {showDetails ? t(locale, "status.hideDetails") : t(locale, "status.details")}
        </button>
      </div>
      {showDetails && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          {!status.reachable ? (
            <span>{status.error}</span>
          ) : (
            <>
              <span>
                {t(locale, "status.api")}: {status.health ? t(locale, "status.apiOk") : t(locale, "status.apiNoResponse")}
              </span>
              <span>·</span>
              <span>
                {t(locale, "status.database")}:{" "}
                {status.ready?.ready ? t(locale, "status.databaseReady") : t(locale, "status.databaseNotReady")}
              </span>
              {status.ready?.schema_version !== undefined && (
                <>
                  <span>·</span>
                  <span>Schema v{status.ready.schema_version}</span>
                </>
              )}
              <span>·</span>
              <span>{process.env.NEXT_PUBLIC_PI_CORE_API_URL ?? "http://127.0.0.1:8890"}</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
