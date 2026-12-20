"use client";

import { useEffect, useState } from "react";
import { realErrorMessage, runRealDecision } from "@/lib/pi-core-client";
import type { CoreDecisionResponse } from "@/types/core";
import { t, type Locale } from "@/lib/i18n";
import { DecisionResults } from "./DecisionResults";

type RunState =
  | { phase: "loading" }
  | { phase: "error"; message: string; code?: string }
  | { phase: "no_capture"; message: string }
  | { phase: "success"; data: CoreDecisionResponse };

// Decision Intelligence over the REAL acquisition path — the synthesis/
// payoff of the whole report, not a separate opt-in module the user has to
// discover and manually trigger. Runs automatically as soon as the subject
// itself is analyzed; adding competitor ASINs/URLs afterward sharpens it
// with a direct comparison but is never a prerequisite to seeing Lagrange's
// baseline assessment. Same real-acquisition-only contract as
// RealProductPanel — no new paid runs, honest "no_capture" state. For the
// always-available, zero-cost demo path, see FixtureDecisionPanel.
export function DecisionPanel({
  subjectInput,
  locale,
  onDecisionLoaded,
}: {
  subjectInput: string;
  locale: Locale;
  onDecisionLoaded?: (data: CoreDecisionResponse) => void;
}) {
  const [competitorText, setCompetitorText] = useState("");
  // Initial state IS "loading" — the effect below fires the baseline request
  // as soon as the component mounts, so there's no separate "idle" phase to
  // represent and no synchronous setState needed inside the effect itself
  // (React flags that as a footgun; see react-hooks/set-state-in-effect).
  const [run, setRun] = useState<RunState>({ phase: "loading" });

  async function fetchDecision(competitorInputs: string[]) {
    const result = await runRealDecision(subjectInput, competitorInputs, locale);
    if (result.ok) {
      setRun({ phase: "success", data: result.data });
      onDecisionLoaded?.(result.data);
    } else if (result.kind === "no_capture") {
      setRun({ phase: "no_capture", message: result.message });
    } else {
      setRun({ phase: "error", message: result.message, code: result.code });
    }
  }

  useEffect(() => {
    let cancelled = false;
    runRealDecision(subjectInput, [], locale).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setRun({ phase: "success", data: result.data });
        onDecisionLoaded?.(result.data);
      } else if (result.kind === "no_capture") {
        setRun({ phase: "no_capture", message: result.message });
      } else {
        setRun({ phase: "error", message: result.message, code: result.code });
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectInput]);

  const competitorInputs = competitorText
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter((s) => s !== "");

  function handleCompareClick() {
    setRun({ phase: "loading" }); // a normal event handler, not an effect — fine here
    fetchDecision(competitorInputs);
  }

  return (
    <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">{t(locale, "decision.title")}</h3>

      {run.phase === "loading" && <p className="mt-2 text-sm text-zinc-500">{t(locale, "decision.loading")}</p>}
      {run.phase === "error" && (
        <div>
          <p className="mt-2 text-sm text-red-300">{realErrorMessage(locale, run.code)}</p>
          <details className="mt-1 text-xs text-red-400/70">
            <summary className="cursor-pointer">{t(locale, "evidence.technical")}</summary>
            <p className="mt-1 font-mono">{run.code ? `${run.code}: ` : ""}{run.message}</p>
          </details>
        </div>
      )}
      {run.phase === "no_capture" && (
        <p className="mt-2 text-sm text-zinc-400">{t(locale, "decision.subjectNoCapture")}</p>
      )}
      {run.phase === "success" && <DecisionResults data={run.data} locale={locale} />}

      <div className="mt-4 border-t border-zinc-800 pt-3">
        <p className="text-xs text-zinc-500">{t(locale, "decision.sharpenReal")}</p>
        <label htmlFor="competitor-input" className="mt-2 block text-xs text-zinc-400">
          {t(locale, "decision.competitorInputLabel")}
        </label>
        <textarea
          id="competitor-input"
          value={competitorText}
          onChange={(e) => setCompetitorText(e.target.value)}
          placeholder={t(locale, "decision.competitorPlaceholder")}
          rows={2}
          spellCheck={false}
          className="mt-2 w-full border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
        />
        <button
          type="button"
          onClick={handleCompareClick}
          disabled={run.phase === "loading" || competitorInputs.length === 0}
          className="mt-2 shrink-0 border border-zinc-100 bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:border-zinc-700 disabled:bg-zinc-800 disabled:text-zinc-500"
        >
          {run.phase === "loading" ? t(locale, "decision.comparing") : t(locale, "decision.compareButton")}
        </button>
      </div>
    </section>
  );
}
