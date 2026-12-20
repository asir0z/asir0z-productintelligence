import { localizeDecisionResponse } from "@/lib/core-rendering";
import type { CoreDecisionResponse } from "@/types/core";
import { t, type Locale } from "@/lib/i18n";
import { EvidenceSources } from "./EvidenceSources";
import { StatusPill } from "./StatusPill";

const CONFIDENCE_TONE = { HIGH: "error", MEDIUM: "warn", LOW: "neutral" } as const;
const STATE_TONE = { AVAILABLE: "ok", PARTIAL: "warn", UNAVAILABLE: "neutral" } as const;

// Shared renderer for a Core decision response — used by both the real-input
// DecisionPanel (RealProductPanel) and the fixture-based FixtureDecisionPanel
// (FixturePanel/demo mode). Every value is exactly what Core returned;
// nothing here re-derives or embellishes a confidence/opportunity claim.
//
// UI labels use t(); analytical prose uses Core's same pure structured
// renderers as the HTTP and export paths. The canonical response remains
// unchanged so switching EN/TR never acquires data or creates history.
export function DecisionResults({ data: canonicalData, locale }: { data: CoreDecisionResponse; locale: Locale }) {
  const data = localizeDecisionResponse(canonicalData, locale);
  // decision.missingEvidence/nextBestInformation are a whole-synthesis-pass
  // signal (what's missing across product/customer/temporal/competitor),
  // distinct from an item's own missingEvidence/nextBestInformation (what
  // would strengthen that one claim) — but for a single-item decision the
  // two commonly say near-identical things in Core's own English, which a
  // real rendered-browser pass showed reading as literal copy-paste. Where
  // an entry is BYTE-IDENTICAL to one already shown per-item, it adds
  // nothing and is dropped; the two blocks also carry distinct labels
  // ("Missing evidence" vs "What we don't know yet", "Next best
  // information" vs "To complete the full picture") so a near-duplicate
  // that survives the filter still reads as intentional, not a glitch.
  const itemMissingEvidence = new Set(data.decision.items.flatMap((i) => i.missingEvidence));
  const itemNextBestInformation = new Set(data.decision.items.flatMap((i) => i.nextBestInformation));
  const overallMissingEvidence = data.decision.missingEvidence.filter((m) => !itemMissingEvidence.has(m));
  const overallNextBestInformation = data.decision.nextBestInformation.filter((m) => !itemNextBestInformation.has(m));

  return (
    <div className="mt-4 space-y-4">
      {data.competitorErrors.length > 0 && (
        <div className="text-xs text-amber-400" role="status">
          <p>{t(locale, "decision.competitorErrorCount", { count: data.competitorErrors.length })}</p>
          <ul className="mt-1 space-y-1">
            {data.competitorErrors.map((error, index) => (
              <li key={index} className="break-words">
                <span className="font-medium">{error.input}</span>: {t(locale,
                  error.code === "NO_REUSABLE_CAPTURE" ? "decision.competitorNoCapture"
                    : error.code === "DUPLICATE_SUBJECT" ? "decision.competitorDuplicate"
                      : error.code === "INVALID_INPUT" ? "decision.competitorInvalid"
                        : "decision.competitorFailed")}
                <details className="mt-1 text-zinc-500">
                  <summary className="cursor-pointer">{t(locale, "evidence.technical")}</summary>
                  <p>{error.code}: {error.message}</p>
                </details>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.comparison && (
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
            {t(locale, "decision.competitorComparison")}
          </h4>
          <div className="mt-2 space-y-2">
            {data.comparison.dimensions.map((dim) => {
              const isBsr = dim.key === "category_rank";
              const isMismatched = dim.comparability === "MISMATCHED_UNITS";
              // Only a BSR leader is a positional fact (lower rank in one category);
              // for price, rating or review count a "Leader" pill would be an overall
              // value judgment the neutral implication caveat explicitly avoids.
              const leader = isBsr && dim.leaderSubjectId
                ? data.comparison?.subjects.find((subject) => subject.id === dim.leaderSubjectId)
                : null;
              return (
                <div key={dim.key} className="border-l-2 border-zinc-800 pl-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-zinc-200">{dim.label}</span>
                    <StatusPill tone={STATE_TONE[dim.state]}>{t(locale, `decision.state.${dim.state}`)}</StatusPill>
                    {isMismatched && (
                      <StatusPill tone="warn">{t(locale, "comparison.mismatchedUnitsBadge")}</StatusPill>
                    )}
                    {leader && dim.gap !== null && (
                      <StatusPill tone="ok">
                        {t(locale, "comparison.leader", { name: leader.label ?? t(locale, "evidence.unnamedProduct"), gap: dim.gap })}
                      </StatusPill>
                    )}
                  </div>
                  {dim.observation && <p className="mt-1 text-zinc-400">{dim.observation}</p>}
                  {dim.implication && <p className="mt-1 text-xs text-zinc-600">{dim.implication}</p>}
                  {isBsr && (
                    <p className="mt-1 text-[11px] italic text-zinc-500">
                      {t(locale, "comparison.bsrMethodology")}
                    </p>
                  )}
                  {dim.evidenceIds.length > 0 && (
                    <details className="mt-1 text-xs text-zinc-400">
                      <summary className="cursor-pointer underline decoration-dotted">{t(locale, "evidence.compareProducts")}</summary>
                      {dim.values.map((value) => (
                        <div key={value.subjectId} className="mt-2 border-l border-zinc-700 pl-2">
                          <p>{data.comparison?.subjects.find((subject) => subject.id === value.subjectId)?.label ?? t(locale, "evidence.unnamedProduct")}</p>
                          {value.evidenceIds.length > 0
                            ? <EvidenceSources ids={value.evidenceIds} locale={locale} />
                            : <p>{t(locale, "evidence.noneCited")}</p>}
                        </div>
                      ))}
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div>
        <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          {t(locale, "decision.opportunities")}
        </h4>
        {data.decision.items.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">{t(locale, "decision.noOpportunities")}</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {data.decision.items.map((item) => (
              <li key={item.id} className="border-l-2 border-zinc-800 pl-3">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill tone={CONFIDENCE_TONE[item.confidence]}>
                    {t(locale, `decision.confidence.${item.confidence}`)}
                  </StatusPill>
                  <span className="text-xs text-zinc-600">
                    {item.sourceDomains.map((d) => t(locale, `decision.domain.${d}`)).join(" + ")}
                  </span>

                </div>
                <p className="mt-1 text-sm text-zinc-200">{item.observation}</p>
                <EvidenceSources ids={item.evidenceIds} locale={locale} />
                {item.context && (
                  <p className="mt-1 text-xs text-zinc-500">
                    {t(locale, "decision.context")}: {item.context}
                  </p>
                )}
                {item.temporalSignal && (
                  <p className="mt-1 text-xs text-zinc-500">
                    {t(locale, "decision.temporal")}: {item.temporalSignal}
                  </p>
                )}
                <p className="mt-1 text-sm text-zinc-300">
                  {t(locale, "decision.opportunity")}: {item.opportunity}
                </p>
                {item.missingEvidence.length > 0 && (
                  <p className="mt-1 text-xs text-amber-500">
                    {t(locale, "decision.missingEvidence")}: {item.missingEvidence.join("; ")}
                  </p>
                )}
                {item.nextBestInformation.length > 0 && (
                  <p className="mt-1 text-xs text-zinc-600">
                    {t(locale, "decision.nextBestInformation")}: {item.nextBestInformation.join("; ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {(overallMissingEvidence.length > 0 || overallNextBestInformation.length > 0) && (
          <div className="mt-3 border-t border-zinc-800 pt-2 text-xs text-zinc-400">
            {overallMissingEvidence.length > 0 && (
              <p>
                <span className="text-zinc-300">{t(locale, "decision.overallMissingEvidence")}:</span>{" "}
                {overallMissingEvidence.join("; ")}
              </p>
            )}
            {overallNextBestInformation.length > 0 && (
              <p className="mt-1">
                <span className="text-zinc-300">{t(locale, "decision.overallNextBestInformation")}:</span>{" "}
                {overallNextBestInformation.join("; ")}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
