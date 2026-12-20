// Persistence-only application boundary. No connector, acquisition, fixture,
// provider, analysis persistence, or schema initialization is reachable here.
import { applicableMetrics } from '../domain/metric-applicability.js';
import { openReadOnlyDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';
import { diffAnalyses } from '../analysis/analysis-diff.js';
import { compareAnalyses } from '../analysis/history-analyzer.js';
import { buildMetricHistory } from '../analysis/metric-history.js';
import { assessRatingTrajectory } from '../analysis/rating-trajectory.js';
import { assessSatisfactionDrivers } from '../analysis/satisfaction-drivers.js';
import { metricAnomaliesForResponse } from '../analysis/metric-anomalies.js';
import { canonicalizeMetricCurrencies, listingCurrencyMarketplace } from './stored-currency.js';

export class SavedReadError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function fail(code, message, status) {
  throw new SavedReadError(code, message, status);
}

function parse(value, code) {
  try {
    return JSON.parse(value);
  } catch {
    fail(code, 'Stored JSON is malformed.');
  }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const areStrings = (value) => Array.isArray(value) && value.every((entry) => typeof entry === 'string');

function validMetrics(metrics) {
  return Array.isArray(metrics) && metrics.every((metric) => isObject(metric)
    && typeof metric.key === 'string'
    && ['AVAILABLE', 'UNAVAILABLE'].includes(metric.state)
    && typeof metric.label === 'string'
    && (metric.value === null || isObject(metric.value))
    && areStrings(metric.evidenceIds));
}

function validateReport(report) {
  if (!isObject(report) || !isObject(report.identity) || !isObject(report.summary)
    || !isObject(report.evidence) || !isObject(report.sourceMetadata)
    || !['metrics', 'findings', 'risks', 'opportunities', 'intelligenceInsights']
      .every((key) => Array.isArray(report[key]))) {
    fail('UNSUPPORTED_STORED_REPORT', 'Stored report shape is unsupported.');
  }
  if (typeof report.identity.externalId !== 'string'
    || typeof report.generatedAt !== 'string'
    || !validMetrics(report.metrics)
    || !areStrings(report.evidence.citedEvidenceIds)
    || !areStrings(report.sourceMetadata.warnings)
    || !report.findings.every((finding) => isObject(finding) && typeof finding.claim === 'string')
    || (Object.hasOwn(report, 'customerThemes') && (!Array.isArray(report.customerThemes)
      || !report.customerThemes.every((theme) => isObject(theme)
        && typeof theme.theme === 'string'
        && typeof theme.evidenceId === 'string'
        && areStrings(theme.quotes))))
    || !report.intelligenceInsights.every((insight) => isObject(insight)
      && typeof insight.summary === 'string'
      && areStrings(insight.relatedMetricKeys)
      && areStrings(insight.relatedFindingIds)
      && areStrings(insight.relatedThemeEvidenceIds))
    || (report.changeSince != null && (!isObject(report.changeSince)
      || !Array.isArray(report.changeSince.changes)
      || !report.changeSince.changes.every((change) => isObject(change)
        && typeof change.summary === 'string')))) {
    fail('MALFORMED_STORED_REPORT', 'Stored canonical report is malformed.');
  }
}

function classifySource(reference) {
  if (reference?.startsWith('fixture:')) return 'fixture';
  if (reference?.startsWith('apify:')) return 'provider-backed';
  return 'unknown';
}

export function readSavedReport({ listingId, reportId = null, dbPath } = {}) {
  let db;
  try {
    db = openReadOnlyDb(dbPath);
    db.exec('BEGIN');
    const repo = createRepository(db);
    const listing = repo.getListing(listingId);
    if (!listing) fail('LISTING_NOT_FOUND', 'Saved listing was not found.', 404);

    const row = reportId ? repo.getReport(reportId) : repo.getReportsByListing(listingId)[0];
    if (!row || row.listing_id !== listingId) fail('REPORT_NOT_FOUND', 'Saved report was not found.', 404);

    const analysis = repo.getAnalysis(row.analysis_id);
    if (!analysis || analysis.listing_id !== listingId) {
      fail('ANALYSIS_MISSING', 'Saved report analysis is unavailable.');
    }

    const report = parse(row.report_json, 'MALFORMED_STORED_REPORT');
    validateReport(report);
    const marketplace = listingCurrencyMarketplace({
      canonicalUrl: report.identity.canonicalUrl,
      marketplace: report.identity.marketplace,
    });
    const analyses = repo.getAnalysesThroughAnalysis(analysis.id).map((stored) => {
      const metrics = parse(stored.metrics_json, 'MALFORMED_STORED_ANALYSIS');
      if (!validMetrics(metrics)) fail('MALFORMED_STORED_ANALYSIS', 'Stored analysis metrics are malformed.');
      return {
        analysisId: stored.id,
        generatedAt: stored.generated_at,
        analyzer: stored.analyzer,
        metrics: applicableMetrics(canonicalizeMetricCurrencies(metrics, marketplace)),
      };
    });

    const provenance = report.sourceMetadata.provenance;
    const sourceReference = typeof provenance?.sourceReference === 'string'
      ? provenance.sourceReference
      : '';
    const citedClasses = new Set(report.evidence.citedEvidenceIds
      .map((id) => repo.getEvidence(id))
      .filter((evidence) => evidence?.listing_id === listingId)
      .map((evidence) => classifySource(evidence.source_reference)));
    const sourceClass = sourceReference
      ? classifySource(sourceReference)
      : citedClasses.size === 1 ? [...citedClasses][0] : 'unknown';
    const unavailableSections = Object.hasOwn(report, 'customerThemes') ? [] : ['customerThemes'];
    const observed = provenance?.sourceObservedAt;
    const sourceObservedAt = typeof observed === 'string'
      && Number.isFinite(Date.parse(observed))
      && Date.parse(observed) <= Date.parse(analysis.generated_at)
      ? observed
      : null;

    // Safe explicit projection. Never return source references, provider/run
    // identifiers, private paths, snapshot payloads, or provider errors.
    // Reports persisted before metric applicability carried non-applicable
    // optional-family metrics; the same rule normalizes them on read so the
    // completeness universe never depends on when a report was saved.
    const metrics = applicableMetrics(canonicalizeMetricCurrencies(report.metrics, marketplace));
    const reportModel = {
      identity: report.identity,
      summary: {
        ...report.summary,
        metricCount: metrics.length,
        availableMetricCount: metrics.filter((m) => m.state === 'AVAILABLE').length,
      },
      evidence: report.evidence,
      findings: report.findings,
      risks: report.risks,
      opportunities: report.opportunities,
      intelligenceInsights: report.intelligenceInsights,
      customerThemes: report.customerThemes ?? [],
      generatedAt: row.generated_at,
      changeSince: analyses[1] ? {
        previousAnalysisId: analyses[1].analysisId,
        previousGeneratedAt: analyses[1].generatedAt,
        changes: diffAnalyses({ current: analyses[0], previous: analyses[1] }),
      } : null,
      metrics,
      sourceMetadata: {
        analyzer: report.sourceMetadata.analyzer,
        intelligenceMode: row.intelligence_mode,
        analysisId: analysis.id,
        snapshotId: null,
        warnings: report.sourceMetadata.warnings,
        provenance: { sourceClass, sourceObservedAt },
      },
    };
    if (reportModel.changeSince) {
      reportModel.changeSince.changeCount = reportModel.changeSince.changes.length;
    }

    const history = {
      listingId,
      analysisCount: analyses.length,
      ...compareAnalyses({ current: analyses[0], previous: analyses[1] ?? null }),
    };
    const chronological = analyses.slice().reverse();
    const metricHistory = buildMetricHistory({ analyses: chronological });

    return {
      piMeta: {
        runId: null,
        requestId: null,
        analysisId: analysis.id,
        reportId: row.id,
        identity: reportModel.identity,
        generatedAt: row.generated_at,
        intelligenceMode: row.intelligence_mode,
      },
      saved: {
        listingId,
        reportId: row.id,
        analysisId: analysis.id,
        reportGeneratedAt: row.generated_at,
        analysisGeneratedAt: analysis.generated_at,
        sourceClass,
        sourceObservedAt,
        unavailableSections,
      },
      listing: { id: listing.id, platform: listing.platform, externalId: listing.external_id },
      reportModel,
      history,
      metricHistory,
      ratingTrajectory: assessRatingTrajectory({ metricHistory }),
      satisfactionDrivers: assessSatisfactionDrivers({ analyses: chronological }),
      // Same anchored analyses as metricHistory: anomalies as of this saved
      // report's own analysis, never later ones.
      metricAnomalies: metricAnomaliesForResponse({ analyses: chronological }),
    };
  } catch (error) {
    if (error instanceof SavedReadError) throw error;
    fail('DATABASE_UNAVAILABLE', 'Saved database or required schema is unavailable.', 503);
  } finally {
    db?.close();
  }
}
