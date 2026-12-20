import type { MetricAnomalies, MetricAnomaly, MetricAnomalyCheck } from "@/types/core";
import type { Locale } from "@/lib/i18n";
import { formatInteger, t } from "@/lib/i18n";
import { StatusPill } from "./StatusPill";

// Anomalies exactly as Core's metric-anomalies-v1 judged them (history and
// saved-report reads). Nothing is recomputed here; the only presentation logic is wording.
// A check that could not be evaluated is never shown as "no anomaly": the
// empty states name how many checks were actually evaluated, and every
// non-evaluated check is listed with its reason.
export function MetricAnomaliesSection({ anomalies, locale }: { anomalies: MetricAnomalies | null; locale: Locale }) {
  return (
    <section className="border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5" data-section="anomalies">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-400">{t(locale, "section.anomalies")}</h3>
      {anomalies === null ? (
        <p className="mt-2 text-sm text-zinc-500">{t(locale, "anomalies.need2")}</p>
      ) : (
        <AnomaliesBody anomalies={anomalies} locale={locale} />
      )}
    </section>
  );
}

function AnomaliesBody({ anomalies, locale }: { anomalies: MetricAnomalies; locale: Locale }) {
  const evaluated = anomalies.checks.filter((c) => c.status === "evaluated").length;
  return (
    <>
      <p className="mt-2 text-xs text-zinc-500">
        {t(locale, "anomalies.summary", {
          found: anomalies.anomalyCount,
          latest: anomalies.latestAnomalyCount,
          evaluated,
          total: anomalies.checks.length,
        })}
      </p>

      {anomalies.anomalyCount === 0 ? (
        evaluated === 0 ? (
          <p className="mt-2 text-sm font-medium text-amber-400">{t(locale, "anomalies.nothingEvaluated")}</p>
        ) : (
          <p className="mt-2 text-sm text-zinc-400">{t(locale, "anomalies.noneEvaluated", { evaluated })}</p>
        )
      ) : (
        <ul className="mt-3 space-y-2">
          {anomalies.anomalies.map((anomaly) => (
            <AnomalyItem key={`${anomaly.type}:${anomaly.observedAt}`} anomaly={anomaly} locale={locale} />
          ))}
        </ul>
      )}
      {anomalies.omittedAnomalyCount > 0 && (
        <p className="mt-2 text-xs text-zinc-500">{t(locale, "anomalies.omitted", { count: anomalies.omittedAnomalyCount })}</p>
      )}

      <details className="mt-3 text-xs text-zinc-400" open={evaluated < anomalies.checks.length}>
        <summary className="cursor-pointer underline decoration-dotted">{t(locale, "anomalies.checks")}</summary>
        <ul className="mt-2 space-y-1">
          {anomalies.checks.map((check) => (
            <CheckRow key={check.type} check={check} locale={locale} />
          ))}
        </ul>
        <p className="mt-2 text-zinc-600">{t(locale, "anomalies.basis")}</p>
      </details>
    </>
  );
}

function AnomalyItem({ anomaly, locale }: { anomaly: MetricAnomaly; locale: Locale }) {
  const tone = anomaly.favorable === true ? "ok" : anomaly.favorable === false ? "error" : "warn";
  const isBsr = anomaly.metricKey === "category_rank";
  const direction = isBsr ? t(locale, `anomalies.bsr.${anomaly.direction}`) : t(locale, `anomalies.direction.${anomaly.direction}`);
  return (
    <li className="flex items-start gap-2 text-sm text-zinc-300" data-anomaly={anomaly.type}>
      <StatusPill tone={tone}>{t(locale, `anomalies.type.${anomaly.type}`)}</StatusPill>
      <div className="min-w-0">
        <span>
          {formatAnomalyValue(anomaly, anomaly.previous.value, locale)} → {formatAnomalyValue(anomaly, anomaly.current.value, locale)}
        </span>
        <span className="ml-2 text-xs text-zinc-500">
          {direction}
          {isBsr && anomaly.change.ratio !== undefined
            ? ` · ${t(locale, "anomalies.ratio", { ratio: anomaly.change.ratio })}`
            : anomaly.change.pct !== null
              ? ` · ${anomaly.change.pct > 0 ? "+" : ""}${anomaly.change.pct}%`
              : ""}
        </span>
        {anomaly.latest && (
          <span className="ml-2 text-xs font-medium text-amber-400">{t(locale, "anomalies.latest")}</span>
        )}
        <p className="mt-0.5 font-mono text-xs text-zinc-500">
          {t(locale, "anomalies.observedAt", { at: anomaly.current.observedAt })} ·{" "}
          {t(locale, "anomalies.comparedWith", { at: anomaly.previous.observedAt })}
        </p>
      </div>
    </li>
  );
}

function CheckRow({ check, locale }: { check: MetricAnomalyCheck; locale: Locale }) {
  const tone = check.status === "evaluated" ? (check.anomalyCount > 0 ? "warn" : "ok") : check.status === "conflicting_observations" ? "error" : "neutral";
  return (
    <li className="flex flex-wrap items-center gap-2" data-check={check.type} data-status={check.status}>
      <span className="w-56 shrink-0 text-zinc-400">{t(locale, `anomalies.type.${check.type}`)}</span>
      <StatusPill tone={tone}>{t(locale, `anomalies.status.${check.status}`)}</StatusPill>
      <span className="text-zinc-600">
        {t(locale, "anomalies.observations", { count: check.observations, required: check.requiredObservations })}
      </span>
    </li>
  );
}

function formatAnomalyValue(anomaly: MetricAnomaly, value: number, locale: Locale): string {
  if (anomaly.metricKey === "category_rank") {
    return `#${formatInteger(locale, value)}${anomaly.unit ? ` (${anomaly.unit})` : ""}`;
  }
  if (anomaly.metricKey === "review_volume") return formatInteger(locale, value);
  return `${value}${anomaly.unit ? ` ${anomaly.unit}` : ""}`;
}
