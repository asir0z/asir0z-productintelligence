import type { ReportModel } from "@/types/core";
import { t, type Locale } from "@/lib/i18n";
import { EvidenceSources } from "./EvidenceSources";

export function IntelligenceInsights({ report, locale }: { report: ReportModel; locale: Locale }) {
  const { intelligenceMode, intelligenceProvider } = report.sourceMetadata;
  if (intelligenceMode === "DETERMINISTIC_ONLY") return null;

  return (
    <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5" aria-label={t(locale, "intelligence.title")}>
      <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">{t(locale, "intelligence.title")}</h3>
      {intelligenceProvider && <p className="mt-1 text-xs text-zinc-500">{t(locale, "intelligence.provider", { provider: intelligenceProvider })}</p>}
      {intelligenceMode === "PROVIDER_UNAVAILABLE" ? (
        <p role="status" className="mt-2 text-sm text-amber-400">{t(locale, "intelligence.unavailable")}</p>
      ) : report.intelligenceInsights.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">{t(locale, "intelligence.empty")}</p>
      ) : (
        <>
          <p className="mt-2 text-xs text-zinc-500">{t(locale, "intelligence.context")}</p>
          <ul className="mt-3 space-y-4">
            {report.intelligenceInsights.map((insight) => {
              const metrics = report.metrics.filter(m => insight.relatedMetricKeys.includes(m.key));
              const findings = report.findings.filter(f => f.id && insight.relatedFindingIds.includes(f.id));
              const themes = report.customerThemes.filter(theme => insight.relatedThemeEvidenceIds.includes(theme.evidenceId));
              const hasContext = metrics.length + findings.length + themes.length > 0;
              return (
                <li key={insight.id} className="text-sm text-zinc-300">
                  <p className="text-xs text-zinc-500">{t(locale, `intelligence.${insight.tier}`)} · {insight.provider}</p>
                  <p className="mt-1 whitespace-pre-wrap break-words">{insight.summary}</p>
                  {hasContext ? (
                    <details className="mt-1 text-xs text-zinc-400">
                      <summary className="cursor-pointer underline decoration-dotted hover:text-zinc-200">{t(locale, "intelligence.basis")}</summary>
                      <ul className="mt-2 space-y-2 border-l border-zinc-700 pl-3">
                        {metrics.map(metric => <li key={metric.key}>{metric.label}<EvidenceSources ids={metric.evidenceIds} locale={locale} /></li>)}
                        {findings.map(finding => <li key={finding.id}>{finding.claim}<EvidenceSources ids={finding.evidence_ids ?? finding.evidenceIds ?? []} locale={locale} /></li>)}
                        {themes.map(theme => <li key={theme.evidenceId}>{theme.theme}<EvidenceSources ids={[theme.evidenceId]} locale={locale} /></li>)}
                      </ul>
                    </details>
                  ) : <p className="mt-1 text-xs text-zinc-500">{t(locale, "intelligence.uncited")}</p>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
