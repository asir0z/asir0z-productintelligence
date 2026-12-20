"use client";

import { useMemo, useState } from "react";
import type { CoreHistoryResponse, CustomerTheme, RatingTrajectory, SatisfactionDrivers, CoreDecisionResponse } from "@/types/core";
import type { Locale } from "@/lib/i18n";
import { t } from "@/lib/i18n";
import { localizeHistoryResponse } from "@/lib/core-rendering";
import { EvidenceSources } from "./EvidenceSources";
import { MetricCard } from "./MetricCard";
import { StatusPill } from "./StatusPill";
import { ReportActions } from "./ReportActions";
import { IntelligenceInsights } from "./IntelligenceInsights";
import { MetricAnomaliesSection } from "./MetricAnomaliesSection";

type DataMode = "fixture" | "cached" | "saved";

// Shared renderer for a Core history response — used by both the real-product
// panel and the demo/fixture panel. Every value here is exactly what Core
// returned; nothing is synthesized. The only presentation logic is glossing
// Core's machine words (trend enums) into readable language and separating
// "how it moved" (trajectory) from "where it ended up" (net change).
export function ReportSections({
  data: canonicalData,
  decision,
  locale,
  dataMode,
}: {
  data: CoreHistoryResponse;
  decision?: CoreDecisionResponse | null;
  locale: Locale;
  dataMode: DataMode;
}) {
  const data = useMemo(() => localizeHistoryResponse(canonicalData, locale), [canonicalData, locale]);
  const { reportModel, history, metricHistory, ratingTrajectory, satisfactionDrivers } = data;
  const identity = reportModel.identity;

  return (
    <>
      <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">
            {t(locale, "section.report")}
          </h3>
          <ReportActions report={canonicalData} decision={decision} locale={locale} />
        </div>

        <p className="mt-2 text-lg font-semibold text-white">
          {reportModel.summary.title ?? "—"}
        </p>

        <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          {identity.marketplace && identity.marketplace !== "UNKNOWN" && (
            <IdentityRow label={t(locale, "identity.marketplace")} value={identity.marketplace} />
          )}
          <IdentityRow label={t(locale, "identity.asin")} value={identity.externalId} mono />
          <IdentityRow
            label={t(locale, "identity.dataMode")}
            value={dataMode === "saved"
              ? t(locale, "saved.title")
              : dataMode === "fixture"
                ? t(locale, "identity.dataMode.fixture")
                : t(locale, "identity.dataMode.cached")}
          />
          <IdentityRow
            label={t(locale, "identity.generated")}
            value={canonicalData.saved?.reportGeneratedAt ?? reportModel.generatedAt}
            mono
          />
          {canonicalData.saved && <>
            <IdentityRow label={t(locale, "saved.analysisTime")} value={canonicalData.saved.analysisGeneratedAt} mono />
            <IdentityRow label={t(locale, "saved.source")} value={t(locale, `saved.source.${canonicalData.saved.sourceClass}`)} />
            <IdentityRow label={t(locale, "saved.observed")} value={canonicalData.saved.sourceObservedAt ?? t(locale, "saved.unknown")} mono />
          </>}
          {identity.canonicalUrl && (
            <IdentityRow label={t(locale, "identity.url")} value={identity.canonicalUrl} mono span2 />
          )}
        </dl>

        {canonicalData.saved && (
          <p className="mt-2 text-xs text-amber-400">{t(locale, "saved.context")}</p>
        )}

        <p className="mt-2 text-xs text-zinc-500">
          {t(locale, "report.metricsAvailable", { available: reportModel.summary.availableMetricCount, total: reportModel.summary.metricCount })}
        </p>
        {reportModel.evidence.citedEvidenceIds.length > 0 && (
          <p className="mt-1 text-xs text-zinc-600">
            {t(locale, "evidence.cited", { count: reportModel.evidence.citedEvidenceIds.length })}
          </p>
        )}

        {reportModel.findings.length > 0 && (
          <div className="mt-4">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{t(locale, "section.findings")}</h4>
            <ul className="mt-2 space-y-1">
              {reportModel.findings.map((finding, i) => {
                const evidenceIds = finding.evidence_ids ?? finding.evidenceIds ?? [];
                const type = finding.finding_type ?? finding.findingType ?? "";
                return (
                  <li key={i} className="flex items-start gap-2 text-sm text-zinc-300">
                    {finding.importance === "HIGH" && (
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" title={t(locale, "finding.highImportance")} />
                    )}
                    <div className="min-w-0" title={type || undefined}>
                      {finding.claim}
                      <EvidenceSources ids={evidenceIds} locale={locale} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {reportModel.sourceMetadata.warnings.length > 0 && (
          <p className="mt-3 text-xs text-amber-400">
            {t(locale, "report.warnings")}: {reportModel.sourceMetadata.warnings.join("; ")}
          </p>
        )}

        {/* The full metric grid comes AFTER the human-readable Findings, not
            before — a first-time user's eye should land on prose claims
            ("Listing is priced 12.53% below its list price") before a wall
            of technical cards. Collapsed to a small headline set by default
            (a purely positional cut, no per-metric curation — stays
            consistent with this file's "never drift from what Core computes"
            discipline) with an explicit expand, rather than 15+ cards always
            on screen regardless of relevance. */}
        <MetricGrid metrics={reportModel.metrics} locale={locale} />
      </section>

      <IntelligenceInsights report={reportModel} locale={locale} />

      {/* Temporal comes before Voice of Customer, matching the product's
          canonical Product -> Temporal -> Customer -> Competitor -> Decision
          narrative. "What changed" (below) merges what used to be two
          separate, largely-overlapping sections (a raw ungated diff and a
          favorable/unfavorable-classified view of the SAME comparison) into
          one — leading with the business-relevant classified view, folding
          the full raw list underneath only when there's something beyond
          what's already shown classified. */}
      <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">
          {t(locale, "section.changes")}
        </h3>
        {reportModel.changeSince === null ? (
          <p className="mt-2 text-sm text-zinc-500">{t(locale, "changes.firstObservation")}</p>
        ) : history.baseline === null || history.summary.materialChangeCount === 0 ? (
          reportModel.changeSince.changeCount === 0 ? (
            <p className="mt-2 text-sm text-zinc-500">{t(locale, "changes.noChange")}</p>
          ) : (
            <>
              <p className="mt-2 text-sm text-zinc-500">{t(locale, "changes.smallMovement")}</p>
              <ul className="mt-2 space-y-1">
                {reportModel.changeSince.changes.map((change, i) => (
                  <li key={i} className="text-sm text-zinc-400">
                    {change.summary}
                  </li>
                ))}
              </ul>
            </>
          )
        ) : (
          <>
            <p className="mt-2 text-xs text-zinc-500">
              {t(locale, "changes.classifiedSummary", {
                material: history.summary.materialChangeCount,
                compared: history.summary.comparedMetricCount,
                favorable: history.summary.favorableCount,
                unfavorable: history.summary.unfavorableCount,
              })}
            </p>
            <ul className="mt-2 space-y-1">
              {history.changes
                .filter((c) => c.material)
                .map((change, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-zinc-300">
                    <StatusPill tone={change.favorable === true ? "ok" : change.favorable === false ? "error" : "neutral"}>
                      {change.favorable === true
                        ? t(locale, "drivers.effect.favorable")
                        : change.favorable === false
                          ? t(locale, "drivers.effect.unfavorable")
                          : (change.transition ? t(locale, `changes.transition.${change.transition}`) : t(locale, "drivers.effect.neutral"))}
                    </StatusPill>
                    <div className="min-w-0">
                      {change.label}: {formatObservation(change.previous, change.transition === "incomparable" ? null : change.unit)} → {formatObservation(change.current, change.transition === "incomparable" ? null : change.unit)}
                      {change.pctChange !== null ? ` (${change.pctChange > 0 ? "+" : ""}${change.pctChange}%)` : ""}
                      {change.reason && <p className="mt-1 text-xs text-zinc-500">{change.reason}</p>}
                      {((change.previous.evidenceIds?.length ?? 0) > 0 || (change.current.evidenceIds?.length ?? 0) > 0) && (
                        <details className="mt-1 text-xs text-zinc-400">
                          <summary className="cursor-pointer underline decoration-dotted">{t(locale, "evidence.compareObservations")}</summary>
                          {(["previous", "current"] as const).map((side) => (
                            <div key={side} className="mt-2 border-l border-zinc-700 pl-2">
                              <p>{t(locale, `evidence.${side}`)}</p>
                              {(change[side].evidenceIds?.length ?? 0) > 0
                                ? <EvidenceSources ids={change[side].evidenceIds ?? []} locale={locale} />
                                : <p>{t(locale, "evidence.noneCited")}</p>}
                            </div>
                          ))}
                        </details>
                      )}
                    </div>
                  </li>
                ))}
            </ul>
          </>
        )}
      </section>

      <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">
          {t(locale, "section.trajectory")}
        </h3>
        {ratingTrajectory === null && satisfactionDrivers === null ? (
          <p className="mt-2 text-sm text-zinc-500">{t(locale, "history.need2")}</p>
        ) : (
          <>
            {ratingTrajectory && (
              <RatingTrajectoryBlock trajectory={ratingTrajectory} locale={locale} saved={!!canonicalData.saved} />
            )}
            {satisfactionDrivers && <SatisfactionDriversBlock drivers={satisfactionDrivers} locale={locale} />}
          </>
        )}
      </section>

      {/* History and saved-report reads carry metric-anomalies-v1; a response
          from an older Core does not, and then the section is omitted rather
          than shown empty. */}
      {canonicalData.metricAnomalies !== undefined && (
        <MetricAnomaliesSection anomalies={canonicalData.metricAnomalies} locale={locale} />
      )}

      {canonicalData.saved?.unavailableSections.includes("customerThemes") ? (
        <p className="border border-zinc-800 p-4 text-sm text-zinc-500">
          {t(locale, "saved.themesUnavailable")}
        </p>
      ) : <VoiceOfCustomerSection themes={reportModel.customerThemes} locale={locale} />}

      <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">
          {t(locale, "section.history")}
        </h3>
        {metricHistory === null ? (
          <p className="mt-2 text-sm text-zinc-500">{t(locale, "history.need2")}</p>
        ) : (
          <>
            <p className="mt-2 text-xs text-zinc-500">
              {t(locale, "history.analysisRange", { count: metricHistory.analysisCount, first: metricHistory.firstAnalysisAt ?? "—", last: metricHistory.lastAnalysisAt ?? "—", hours: metricHistory.spanHours ?? "—" })}
            </p>
            {metricHistory.sourceObservations && (
              <p className={`mt-1 text-xs ${metricHistory.sourceObservations.sharedSourceObservationTime ? "text-amber-400" : "text-zinc-500"}`}>
                {t(locale, "history.sourceObservationSummary", {
                  count: metricHistory.sourceObservations.distinctSourceObservationCount,
                  unknown: metricHistory.sourceObservations.unknownAnalysisCount,
                })}
                {metricHistory.sourceObservations.sharedSourceObservationTime && ` ${t(locale, "history.sharedTimeWarning")}`}
              </p>
            )}
            {metricHistory.sourceObservations && !metricHistory.sourceObservations.trendEligible && (
              <p className="mt-1 text-xs font-medium text-amber-400">{t(locale, "history.noTrendVerdict")}</p>
            )}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-zinc-800 text-left text-xs uppercase tracking-wide text-zinc-500">
                    <th className="py-1 pr-3">{t(locale, "history.col.metric")}</th>
                    <th className="py-1 pr-3">{t(locale, "history.col.first")}</th>
                    <th className="py-1 pr-3">{t(locale, "history.col.last")}</th>
                    <th className="py-1 pr-3">{t(locale, "history.col.trajectory")}</th>
                    <th className="py-1 pr-3">{t(locale, "history.col.net")}</th>
                  </tr>
                </thead>
                <tbody>
                  {metricHistory.metrics.map((series) => {
                    const isBsr = series.key === "category_rank";
                    // A colored rank improvement/regression verdict is a marketplace-trend
                    // claim, so it needs the same verified source times as every other
                    // trend verdict (rating-trajectory.js): an absent summary (legacy
                    // report) is unverified, never assumed eligible. Unverified BSR rows
                    // fall back to the neutral trend wording used for every other metric.
                    const bsrVerdict = isBsr && metricHistory.sourceObservations?.trendEligible === true;
                    const roundTrip =
                      series.trend === "fluctuating" && series.netChange !== null && series.netChange.abs === 0;
                    return (
                      <tr key={series.key} className="border-b border-zinc-900 align-top">
                        <td className="py-1.5 pr-3 text-zinc-300">{series.label}</td>
                        <td className="py-1.5 pr-3 font-mono text-zinc-400">
                          {series.first != null ? (isBsr ? `#${series.first}` : series.first) : "—"}
                        </td>
                        <td className="py-1.5 pr-3 font-mono text-zinc-400">
                          {series.last != null ? (isBsr ? `#${series.last}${series.unit ? ` (${series.unit})` : ""}` : series.last) : "—"}
                        </td>
                        <td className="py-1.5 pr-3 text-zinc-400">
                          {bsrVerdict ? (
                            series.trend === "decreasing" ? (
                              <span className="font-medium text-emerald-400">{t(locale, "history.bsr.improving")}</span>
                            ) : series.trend === "increasing" ? (
                              <span className="font-medium text-rose-400">{t(locale, "history.bsr.regressing")}</span>
                            ) : series.trend === "flat" ? (
                              <span>{t(locale, "history.bsr.unchanged")}</span>
                            ) : (
                              t(locale, `trend.${series.trend}`)
                            )
                          ) : (
                            t(locale, `trend.${series.trend}`)
                          )}
                          {roundTrip && (
                            <span className="mt-0.5 block text-xs text-zinc-500">{t(locale, "trend.roundTrip")}</span>
                          )}
                          {isBsr && !bsrVerdict && series.netChange && (
                            <span className="mt-0.5 block text-xs text-zinc-500">{t(locale, "history.bsr.unverifiedMovement")}</span>
                          )}
                          {isBsr && (series.unitTransitions?.length ?? 0) > 0 && (() => {
                            const latest = series.unitTransitions![series.unitTransitions!.length - 1];
                            return (
                              <span className="mt-0.5 block text-xs text-amber-400">
                                {t(locale, "history.bsr.categoryChanged", { from: latest.fromUnit ?? "—", to: latest.toUnit ?? "—" })}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="py-1.5 pr-3 font-mono text-zinc-400">
                          {bsrVerdict ? (
                            series.netChange ? (
                              series.netChange.abs < 0 ? (
                                <span className="font-medium text-emerald-400">
                                  {t(locale, "history.bsr.deltaImprovement", { delta: Math.abs(series.netChange.abs) })}
                                </span>
                              ) : series.netChange.abs > 0 ? (
                                <span className="font-medium text-rose-400">
                                  {t(locale, "history.bsr.deltaRegression", { delta: series.netChange.abs })}
                                </span>
                              ) : (
                                "0"
                              )
                            ) : "—"
                          ) : (
                            series.netChange
                              ? `${series.netChange.abs > 0 ? "+" : ""}${series.netChange.abs}${
                                  series.netChange.pct !== null ? ` (${series.netChange.pct}%)` : ""
                                }`
                              : "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {(() => {
              const bsrSeries = metricHistory.metrics.find((s) => s.key === "category_rank");
              if (!bsrSeries || bsrSeries.points.length === 0) return null;
              return (
                <details className="mt-3 text-xs text-zinc-400">
                  <summary className="cursor-pointer text-xs font-medium text-zinc-400 underline decoration-dotted hover:text-zinc-200">
                    {t(locale, "history.bsr.title")} ({bsrSeries.points.length})
                  </summary>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[480px] border-collapse text-xs">
                      <caption className="sr-only">{t(locale, "history.bsr.title")}</caption>
                      <thead>
                        <tr className="border-b border-zinc-800 text-left uppercase tracking-wide text-zinc-500">
                          <th scope="col" className="py-1 pr-2">{t(locale, "history.bsr.table.obs")}</th>
                          <th scope="col" className="py-1 pr-2">{t(locale, "history.bsr.table.time")}</th>
                          <th scope="col" className="py-1 pr-2">{t(locale, "history.bsr.table.rank")}</th>
                          <th scope="col" className="py-1 pr-2">{t(locale, "history.bsr.table.comparable")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bsrSeries.points.map((pt, idx) => (
                          <tr key={pt.analysisId || idx} className="border-b border-zinc-900">
                            <td className="py-1 pr-2 text-zinc-500">#{idx + 1}</td>
                            <td className="py-1 pr-2 font-mono text-zinc-400">{pt.generatedAt}</td>
                            <td className="py-1 pr-2 font-mono text-zinc-300">
                              {pt.value != null ? `#${pt.value}${pt.unit ? ` (${pt.unit})` : ""}` : t(locale, "metric.notAvailable")}
                            </td>
                            <td className="py-1 pr-2">
                              <StatusPill tone={pt.comparable ? "ok" : "warn"}>
                                {pt.comparable ? t(locale, "metric.available") : t(locale, "changes.transition.incomparable")}
                              </StatusPill>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              );
            })()}
            <p className="mt-2 text-xs text-zinc-600">{t(locale, "trend.legend")}</p>
          </>
        )}
      </section>
    </>
  );
}

const HEADLINE_METRIC_COUNT = 6;

function formatObservation(observation: { value: unknown; unit?: string | null }, fallbackUnit: string | null): string {
  if (observation.value == null) return "—";
  const unit = observation.unit === undefined ? fallbackUnit : observation.unit;
  if (unit === "rank" && typeof observation.value === "number") {
    return `#${observation.value}`;
  }
  return `${String(observation.value)}${unit ? ` ${unit}` : ""}`;
}

// A metric is "simple" if every field of its value is a primitive — no
// nested object/array (e.g. rating: 4.4, count: 246). "Complex" metrics
// (e.g. aggregate rating consistency's uncertaintyModel/reportedRange, all
// raw JSON) carry real technical detail that belongs behind "Show all
// metrics", not on the very first screen. This is a generic structural
// rule, not a hand-curated per-metric list — found via a real
// rendered-browser pass: a purely positional cut let the single most
// JSON-heavy card land in the default headline set by chance.
function isSimpleMetric(metric: CoreHistoryResponse["reportModel"]["metrics"][number]): boolean {
  if (metric.state !== "AVAILABLE" || metric.value === null || typeof metric.value !== "object") return true;
  if (metric.key === "category_rank") return true;
  return Object.values(metric.value).every((v) => v === null || typeof v !== "object");
}

function MetricGrid({
  metrics,
  locale,
}: {
  metrics: CoreHistoryResponse["reportModel"]["metrics"];
  locale: Locale;
}) {
  const [expanded, setExpanded] = useState(false);
  const ordered = expanded
    ? metrics
    : [...metrics.filter(isSimpleMetric), ...metrics.filter((m) => !isSimpleMetric(m))];
  const visible = expanded ? metrics : ordered.slice(0, HEADLINE_METRIC_COUNT);
  const hiddenCount = metrics.length - visible.length;

  return (
    <div className="mt-4">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((metric) => (
          <MetricCard key={metric.key} metric={metric} locale={locale} />
        ))}
      </div>
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="mt-2 text-xs text-zinc-500 underline decoration-dotted hover:text-zinc-300"
        >
          {t(locale, "metrics.showAll", { total: metrics.length, hidden: hiddenCount })}
        </button>
      )}
      {expanded && metrics.length > HEADLINE_METRIC_COUNT && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="mt-2 text-xs text-zinc-500 underline decoration-dotted hover:text-zinc-300"
        >
          {t(locale, "metrics.showFewer")}
        </button>
      )}
    </div>
  );
}

// Voice of Customer — OBSERVED-tier evidence only (source-clustered themes +
// quoted review fragments, see customer-theme.js). No interpretation here;
// this renders exactly what Core captured. theme.theme/.summary/.quotes are
// source-captured free text and stay verbatim, like a customer quote —
// never machine-translated. sentiment is a closed Core-assigned enum
// (CUSTOMER_THEME_SENTIMENTS), not free text, so its label localizes same
// as any other status word.
function VoiceOfCustomerSection({ themes, locale }: { themes: CustomerTheme[]; locale: Locale }) {
  return (
    <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">
        {t(locale, "section.voc")}
      </h3>
      {themes.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">
          {t(locale, "voc.empty")}
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {themes.map((theme) => (
            <li key={theme.evidenceId} className="border-l-2 border-zinc-800 pl-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-zinc-200">{theme.theme}</span>
                {theme.sentiment && (
                  <StatusPill
                    tone={theme.sentiment === "positive" ? "ok" : theme.sentiment === "negative" ? "error" : "neutral"}
                  >
                    {t(locale, `voc.sentiment.${theme.sentiment}`)}
                  </StatusPill>
                )}
                <span className="text-xs text-zinc-600">
                  {t(locale, theme.quoteCount === 1 ? "voc.quote" : "voc.quotes", { count: theme.quoteCount })}
                </span>
              </div>
              {theme.summary && <p className="mt-1 text-sm text-zinc-400">{theme.summary}</p>}
              {theme.quotes.length > 0 && (
                <ul className="mt-1.5 space-y-1">
                  {theme.quotes.map((quote, i) => (
                    <li key={i} className="text-xs italic text-zinc-500">
                      &ldquo;{quote}&rdquo;
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RatingTrajectoryBlock({ trajectory, locale, saved }: { trajectory: RatingTrajectory; locale: Locale; saved: boolean }) {
  const tone =
    trajectory.health === "improving"
      ? "ok"
      : trajectory.health === "eroding"
        ? "error"
        : trajectory.health === "volatile"
          ? "warn"
          : "neutral";
  const primary = trajectory.signals.filter((s) => s.weight === "primary");
  const context = trajectory.signals.filter((s) => s.weight === "context");

  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <StatusPill tone={tone}>{t(locale, `trajectory.health.${trajectory.health}`)}</StatusPill>
        <span className="text-xs text-zinc-500">
          {t(locale, saved ? "saved.historyCount" : "history.analysisCount", { count: trajectory.observations })}
          {trajectory.spanHours !== null ? ` · ${t(locale, "history.span", { hours: trajectory.spanHours })}` : ""}
        </span>
      </div>
      {/* Core's own deterministic sentence — rendered verbatim, like every other Core string. */}
      <p className="mt-2 text-sm text-zinc-300">{trajectory.rationale}</p>

      <ul className="mt-3 space-y-1 text-xs">
        {primary.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span className="w-40 shrink-0 text-zinc-500">{s.label ?? s.key}</span>
            <span className="text-zinc-400">
              {formatSignalValue(s.first, s.unit)} → {formatSignalValue(s.last, s.unit)}
            </span>
            <StatusPill
              tone={s.assessed === "up" ? "ok" : s.assessed === "down" ? "error" : "neutral"}
            >
              {s.assessed === "flat" && (s.observed === "up" || s.observed === "down")
                ? t(locale, `trajectory.immaterial.${s.observed}`)
                : t(locale, `trajectory.assessed.${s.assessed}`)}
            </StatusPill>
          </li>
        ))}
      </ul>

      {context.length > 0 && (
        <p className="mt-2 text-xs text-zinc-600">{t(locale, "trajectory.contextNote")}</p>
      )}
    </>
  );
}

function formatSignalValue(value: number | null, unit: string | null): string {
  if (value === null) return "—";
  if (unit === "ratio") return `${Math.round(value * 100)}%`;
  return `${value}${unit ? ` ${unit}` : ""}`;
}

function SatisfactionDriversBlock({ drivers, locale }: { drivers: SatisfactionDrivers; locale: Locale }) {
  const material = drivers.buckets.filter((b) => b.material);
  return (
    <div className="mt-4 border-t border-zinc-800 pt-3">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
        {t(locale, "trajectory.drivers")}
      </h4>
      {/* Core's own deterministic sentence, verbatim. */}
      <p className="mt-1 text-sm text-zinc-300">{drivers.rationale}</p>
      {material.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs">
          {material.map((b) => (
            <li key={b.star} className="flex items-center gap-2">
              <span className="w-16 shrink-0 text-zinc-500">{t(locale, "drivers.star", { star: b.star })}</span>
              <span className="font-mono text-zinc-400">
                {Math.round(b.from * 100)}% → {Math.round(b.to * 100)}%
              </span>
              <span className="font-mono text-zinc-500">
                ({b.delta > 0 ? "+" : ""}
                {Math.round(b.delta * 100)} {t(locale, "history.points")})
              </span>
              <StatusPill
                tone={b.effect === "favorable" ? "ok" : b.effect === "unfavorable" ? "error" : "neutral"}
              >
                {t(locale, `drivers.effect.${b.effect}`)}
              </StatusPill>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function IdentityRow({
  label,
  value,
  mono,
  span2,
}: {
  label: string;
  value: string | null;
  mono?: boolean;
  span2?: boolean;
}) {
  return (
    <div className={`flex justify-between gap-3 ${span2 ? "sm:col-span-2" : ""}`}>
      <dt className="text-zinc-500">{label}</dt>
      <dd className={`${mono ? "font-mono" : ""} truncate text-right text-zinc-300`}>{value ?? "—"}</dd>
    </div>
  );
}
