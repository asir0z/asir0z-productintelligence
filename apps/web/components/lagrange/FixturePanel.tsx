"use client";

import { useEffect, useState } from "react";
import { fetchFixtures, runHistory } from "@/lib/pi-core-client";
import type { CoreHistoryResponse, FixtureDescriptor, CoreDecisionResponse } from "@/types/core";
import { t, fixtureLabel, type Locale } from "@/lib/i18n";
import { ReportSections } from "./ReportSections";
import { FixtureDecisionPanel } from "./FixtureDecisionPanel";
import { StatusPill } from "./StatusPill";

type RunState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "success"; data: CoreHistoryResponse; fixture: FixtureDescriptor };

// The demo / testing surface. Runs the same real Core pipeline, but against
// bounded, source-controlled fixture captures — sample data, explicitly
// labelled as such so it can never be mistaken for a live marketplace
// reading.
export function FixturePanel({ locale, coreOnline }: { locale: Locale; coreOnline: boolean }) {
  const [fixtures, setFixtures] = useState<FixtureDescriptor[] | null>(null);
  const [fixturesError, setFixturesError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [run, setRun] = useState<RunState>({ phase: "idle" });
  const [decisionData, setDecisionData] = useState<CoreDecisionResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchFixtures().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setFixtures(result.data.fixtures);
        setSelectedKey((current) => current ?? result.data.fixtures[0]?.key ?? null);
      } else {
        setFixturesError(result.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedFixture = fixtures?.find((f) => f.key === selectedKey) ?? null;

  async function handleRun() {
    if (!selectedFixture?.asin) return;
    setRun({ phase: "loading" });
    setDecisionData(null);
    const result = await runHistory({ asin: selectedFixture.asin, fixtureKey: selectedFixture.key, locale });
    if (result.ok) {
      setRun({ phase: "success", data: result.data, fixture: selectedFixture });
    } else {
      setRun({ phase: "error", message: result.error });
    }
  }

  return (
    <div className="space-y-6">
      <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <StatusPill tone="warn">{t(locale, "badge.demo")}</StatusPill>
          <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">
            {t(locale, "fixture.title")}
          </h3>
        </div>
        <p className="mt-1 text-xs text-amber-400">{t(locale, "fixture.sampleWarning")}</p>

        {fixturesError && (
          <p className="mt-3 text-xs text-red-400">{t(locale, "fixture.loadError", { message: fixturesError })}</p>
        )}

        {fixtures && (
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {fixtures.map((fixture) => (
              <label
                key={fixture.key}
                className={`flex cursor-pointer items-start gap-2 border p-3 text-sm ${
                  selectedKey === fixture.key
                    ? "border-zinc-400 bg-zinc-800/60"
                    : "border-zinc-800 bg-zinc-900/40 hover:border-zinc-700"
                }`}
              >
                <input
                  type="radio"
                  name="fixture"
                  className="mt-1"
                  checked={selectedKey === fixture.key}
                  onChange={() => setSelectedKey(fixture.key)}
                />
                <span>
                  <span className="block font-medium text-zinc-200">{fixtureLabel(fixture, locale)}</span>
                  <span className="block text-xs text-zinc-500">
                    {fixture.title ?? t(locale, "fixture.unknownTitle")} · {fixture.asin ?? t(locale, "fixture.unknownAsin")}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={handleRun}
          disabled={!coreOnline || !selectedFixture || run.phase === "loading"}
          className="mt-4 border border-zinc-100 bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:border-zinc-700 disabled:bg-zinc-800 disabled:text-zinc-500"
        >
          {run.phase === "loading" ? t(locale, "fixture.running") : t(locale, "fixture.run")}
        </button>
        {!coreOnline && (
          <p className="mt-2 text-xs text-amber-400">{t(locale, "real.coreOffline")}</p>
        )}
      </section>

      {run.phase === "error" && (
        <section className="border border-red-900 bg-red-950/40 p-4">
          <p className="text-sm text-red-300">{t(locale, "decision.somethingWrong", { message: run.message })}</p>
        </section>
      )}

      {run.phase === "success" && (
        <>
          <ReportSections data={run.data} decision={decisionData} locale={locale} dataMode="fixture" />
          {fixtures && (
            // Keep assessment attached to the completed report, even while
            // the user selects a different capture for their next analysis.
            <FixtureDecisionPanel
              key={run.fixture.key}
              subject={run.fixture}
              // Filter by ASIN, not just fixture key: capture_1/2/3 are
              // temporal snapshots of the SAME listing (same asin) — picking
              // one as a "competitor" of another would upsert a second
              // analysis onto the subject's own listing row instead of a
              // distinct comparison subject, corrupting its temporal
              // history. Only a genuinely different product is offerable.
              otherFixtures={fixtures.filter((f) => f.key !== run.fixture.key && f.asin !== run.fixture.asin)}
              locale={locale}
              onDecisionLoaded={setDecisionData}
            />
          )}
        </>
      )}
    </div>
  );
}
