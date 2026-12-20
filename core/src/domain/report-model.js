import { nowIso } from './ids.js';

// One canonical structured report, independent of HTML/PDF/Telegram/Web/CLI
// presentation. A renderer (template fill, Telegram caption, CLI text) reads
// this shape — this module never produces markup.
//
// findings/insights are passed in already resolved (persisted Finding rows /
// IntelligenceInsight objects) — this is a pure assembly function, no I/O.
export function buildReportModel({
  identity,
  listing,
  analysisResult,
  findings = [],
  insights = [],
  customerThemes = [],
  intelligenceMode = 'DETERMINISTIC_ONLY',
  changeSince = null,
  sourceMeta = {},
  generatedAt = nowIso(),
}) {
  if (!identity || typeof identity !== 'object') {
    throw new Error('buildReportModel requires a ProductIdentity');
  }
  if (!listing || typeof listing !== 'object') {
    throw new Error('buildReportModel requires a listing');
  }
  if (!analysisResult || typeof analysisResult !== 'object') {
    throw new Error('buildReportModel requires an AnalysisResult');
  }

  const metrics = analysisResult.metrics ?? [];
  const availableMetrics = metrics.filter((m) => m.state === 'AVAILABLE');
  const unavailableMetrics = metrics.filter((m) => m.state === 'UNAVAILABLE');

  const risks = findings.filter((f) => isRiskFinding(f));
  const opportunities = findings.filter((f) => !isRiskFinding(f));

  return {
    identity: {
      platform: identity.platform,
      externalId: identity.externalId,
      canonicalUrl: identity.canonicalUrl,
      marketplace: identity.marketplace,
    },
    summary: {
      title: listing.title ?? null,
      brand: listing.brand ?? null,
      status: listing.status ?? null,
      metricCount: metrics.length,
      availableMetricCount: availableMetrics.length,
      findingCount: findings.length,
      insightCount: insights.length,
    },
    evidence: {
      // Full evidence rows live in persistence (evidence table); the report
      // model carries only the ids each metric/finding cites, so a reader
      // can trace every claim without duplicating raw provenance here.
      citedEvidenceIds: Array.from(
        new Set([...metrics.flatMap((m) => m.evidenceIds ?? []), ...findings.flatMap((f) => f.evidence_ids ?? f.evidenceIds ?? [])])
      ),
    },
    metrics,
    findings,
    risks,
    opportunities,
    intelligenceInsights: insights,
    // OBSERVED-tier Voice-of-Customer evidence (see domain/customer-theme.js)
    // — a subset of the recurring/notable ones already produced
    // recurring_customer_complaint/_praise Findings above; this carries every
    // captured theme, including ones below that finding threshold, so a
    // reader/UI can see full customer-theme coverage, not just the flagged
    // subset.
    customerThemes,
    // Deterministic diff against this listing's previous analysis
    // (src/analysis/analysis-diff.js), or null on a first-ever analysis.
    // Like intelligenceInsights, this is layered context — never a
    // substitute for the current metrics/findings.
    changeSince: normalizeChangeSince(changeSince),
    sourceMetadata: {
      analyzer: analysisResult.analyzer,
      intelligenceMode,
      snapshotId: analysisResult.snapshotId ?? null,
      analysisId: analysisResult.id ?? null,
      warnings: analysisResult.warnings ?? [],
      ...sourceMeta,
    },
    generatedAt,
  };
}

// changeSince arrives already computed (an array of change objects plus the
// previous analysis's id/timestamp) — this only shapes it into a stable
// report section with a derived count, or null when there is no prior
// analysis to compare against.
function normalizeChangeSince(changeSince) {
  if (!changeSince || typeof changeSince !== 'object') return null;
  const changes = Array.isArray(changeSince.changes) ? changeSince.changes : [];
  return {
    previousAnalysisId: changeSince.previousAnalysisId ?? null,
    previousGeneratedAt: changeSince.previousGeneratedAt ?? null,
    changeCount: changes.length,
    changes,
  };
}

// Findings from the deterministic analyzer use a small closed vocabulary of
// finding_type values ending in "_risk"/"_warning" for risk-classified
// claims; everything else is treated as an opportunity/observation. Kept
// here (not in the analyzer) since it's a report-presentation grouping
// choice, not an analysis fact.
function isRiskFinding(finding) {
  const type = finding.finding_type ?? finding.findingType ?? '';
  return /(risk|warning|inconsistency)$/.test(type);
}
