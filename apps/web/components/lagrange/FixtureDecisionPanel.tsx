"use client";

import { useEffect, useState } from "react";
import { runFixtureDecision } from "@/lib/pi-core-client";
import type { CoreDecisionResponse, FixtureDescriptor } from "@/types/core";
import { t, fixtureLabel, type Locale } from "@/lib/i18n";
import { DecisionResults } from "./DecisionResults";

type RunState =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "success"; data: CoreDecisionResponse };

// The always-available, zero-cost demo path for Decision Intelligence — the
// synthesis/payoff of the report, not a separate opt-in module. Runs
// automatically as soon as a demo capture is selected; picking other bounded
// fixture captures as "competitors" afterward sharpens it with a direct
// comparison, entirely offline. This is what makes the full Product ->
// Temporal -> Customer -> Competitors -> Decision story demonstrable without
// depending on live/cached real marketplace data being available at demo
// time (see FixturePanel, the "demo" tab in LagrangeConsole).
export function FixtureDecisionPanel({
  subject,
  otherFixtures,
  locale,
  onDecisionLoaded,
}: {
  subject: FixtureDescriptor;
  otherFixtures: FixtureDescriptor[];
  locale: Locale;
  onDecisionLoaded?: (data: CoreDecisionResponse) => void;
}) {
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  // Initial state IS "loading" — see DecisionPanel.tsx for why.
  const [run, setRun] = useState<RunState>({ phase: "loading" });

  function toggle(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function fetchDecision(selected: Set<string>) {
    if (!subject.asin) return;
    const competitors = otherFixtures
      .filter((f) => selected.has(f.key) && f.asin)
      .map((f) => ({ asin: f.asin as string, fixtureKey: f.key }));
    const result = await runFixtureDecision({ asin: subject.asin, fixtureKey: subject.key, competitors, locale });
    if (result.ok) {
      setRun({ phase: "success", data: result.data });
      onDecisionLoaded?.(result.data);
    } else {
      setRun({ phase: "error", message: result.error });
    }
  }

  useEffect(() => {
    if (!subject.asin) return;
    let cancelled = false;
    runFixtureDecision({ asin: subject.asin, fixtureKey: subject.key, competitors: [], locale }).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setRun({ phase: "success", data: result.data });
        onDecisionLoaded?.(result.data);
      } else {
        setRun({ phase: "error", message: result.error });
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject.key]);

  function handleCompareClick() {
    setRun({ phase: "loading" }); // a normal event handler, not an effect — fine here
    fetchDecision(selectedKeys);
  }

  return (
    <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">
        {t(locale, "decision.titleDemo")}
      </h3>

      {run.phase === "loading" && <p className="mt-2 text-sm text-zinc-500">{t(locale, "decision.loading")}</p>}
      {run.phase === "error" && (
        <p className="mt-2 text-sm text-red-300">{t(locale, "decision.somethingWrong", { message: run.message })}</p>
      )}
      {run.phase === "success" && <DecisionResults data={run.data} locale={locale} />}

      <div className="mt-4 border-t border-zinc-800 pt-3">
        <p className="text-xs text-zinc-500">{t(locale, "decision.sharpenDemo")}</p>

        {otherFixtures.length > 0 ? (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {otherFixtures.map((fixture) => (
              <label
                key={fixture.key}
                className="flex cursor-pointer items-start gap-2 border border-zinc-800 bg-zinc-900/40 p-2.5 text-sm hover:border-zinc-700"
              >
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={selectedKeys.has(fixture.key)}
                  onChange={() => toggle(fixture.key)}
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
        ) : (
          <p className="mt-3 text-xs text-zinc-600">{t(locale, "decision.noOtherFixtures")}</p>
        )}

        <button
          type="button"
          onClick={handleCompareClick}
          disabled={run.phase === "loading" || selectedKeys.size === 0}
          className="mt-3 shrink-0 border border-zinc-100 bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:border-zinc-700 disabled:bg-zinc-800 disabled:text-zinc-500"
        >
          {run.phase === "loading" ? t(locale, "decision.comparing") : t(locale, "decision.compareButtonDemo")}
        </button>
      </div>
    </section>
  );
}
