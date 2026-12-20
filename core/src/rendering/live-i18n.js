// Localizes the LIVE JSON API responses (/v1/amazon/history, /v1/amazon/
// decision, /v1/amazon/compare) in place, reusing the exact same
// recomposition functions the TXT/HTML exporter already uses and has
// already been validated against (report-export.js, finding-i18n.js,
// comparison-i18n.js, decision-i18n.js) — one source of truth for what
// Turkish a given piece of Core-generated prose becomes, whether the
// caller is the exporter or the on-page web UI.
//
// EN (default, locale omitted): returns the response object completely
// unchanged — same references, byte-identical to before this module
// existed. Analysis/domain objects in the database are never touched;
// localization happens only at this response-shaping layer, on a request-
// by-request basis.
import { normalizeLocale, localizeReason, metricLabel, enumLabel } from './report-i18n.js';
import { localizeFindingClaim } from './finding-i18n.js';
import { trajectoryRationale, driversRationale, changeSinceLine } from './report-export.js';
import { localizeComparisonResult } from './comparison-i18n.js';
import { localizeDecisionOutput } from './decision-i18n.js';

// Closed analytical enums only. Free-text source values (seller names,
// titles, quotations) must never be translated by a generic string lookup.
export function localizeMetricFieldValue(metricKey, field, value, locale) {
  if (typeof value !== 'string' || normalizeLocale(locale) === 'en') return value;
  const group = {
    tier: metricKey === 'source_freshness' ? 'fresh' : 'tier',
    shape: 'shape', classification: 'cls', evidenceStrength: 'strength',
  }[field];
  if (group) return enumLabel(locale, group, value);
  if (field === 'reason') return localizeReason(locale, value);
  return value;
}

function localizeReportModel(reportModel, locale) {
  if (!reportModel || normalizeLocale(locale) === 'en') return reportModel;
  const ctx = { metrics: reportModel.metrics, customerThemes: reportModel.customerThemes };
  return {
    ...reportModel,
    metrics: (reportModel.metrics ?? []).map((metric) => ({
      ...metric,
      label: metricLabel(locale, metric.key, metric.label),
      reason: localizeReason(locale, metric.reason),
    })),
    findings: (reportModel.findings ?? []).map((f) => ({ ...f, claim: localizeFindingClaim(f, ctx, locale) })),
    changeSince: reportModel.changeSince
      ? {
          ...reportModel.changeSince,
          changes: (reportModel.changeSince.changes ?? []).map((c) => ({ ...c, summary: changeSinceLine(c, locale) })),
        }
      : reportModel.changeSince,
    sourceMetadata: reportModel.sourceMetadata
      ? { ...reportModel.sourceMetadata, warnings: (reportModel.sourceMetadata.warnings ?? []).map((w) => localizeReason(locale, w)) }
      : reportModel.sourceMetadata,
  };
}

export function localizeHistoryResponse(response, locale) {
  if (!response || normalizeLocale(locale) === 'en') return response;
  return {
    ...response,
    reportModel: localizeReportModel(response.reportModel, locale),
    history: response.history ? {
      ...response.history,
      changes: (response.history.changes ?? []).map((change) => ({
        ...change,
        label: metricLabel(locale, change.key, change.label),
        reason: localizeReason(locale, change.reason),
      })),
    } : response.history,
    metricHistory: response.metricHistory ? {
      ...response.metricHistory,
      metrics: (response.metricHistory.metrics ?? []).map((series) => ({
        ...series, label: metricLabel(locale, series.key, series.label),
      })),
    } : response.metricHistory,
    ratingTrajectory: response.ratingTrajectory
      ? {
          ...response.ratingTrajectory,
          rationale: trajectoryRationale(response.ratingTrajectory, locale),
          signals: response.ratingTrajectory.signals.map((signal) => ({
            ...signal, label: metricLabel(locale, signal.key, signal.label),
          })),
        }
      : response.ratingTrajectory,
    satisfactionDrivers: response.satisfactionDrivers
      ? { ...response.satisfactionDrivers, rationale: driversRationale(response.satisfactionDrivers, locale) }
      : response.satisfactionDrivers,
  };
}

export function localizeDecisionResponse(response, locale) {
  if (!response || normalizeLocale(locale) === 'en') return response;
  return {
    ...response,
    decision: localizeDecisionOutput(response.decision, { reportModel: response.subjectReport }, locale),
    subjectReport: localizeReportModel(response.subjectReport, locale),
    comparison: localizeComparisonResult(response.comparison, locale),
  };
}

export function localizeCompareResponse(response, locale) {
  if (!response || normalizeLocale(locale) === 'en') return response;
  return { ...response, comparison: localizeComparisonResult(response.comparison, locale) };
}
