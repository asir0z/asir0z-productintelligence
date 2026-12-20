// Extends the PKG-01..03 identify -> acquire -> normalize -> persist flow
// (inspectAmazonProduct, unchanged and still independently usable) into:
//
//   identify -> acquire -> normalize -> persist snapshot
//     -> deterministic analyze -> persist analysis (+ findings)
//     -> intelligence synthesis (default: null/no-op provider)
//     -> build + persist canonical ReportModel
//
// inspectAmazonProduct is composed, not modified — the existing
// `inspect-amazon` CLI command and its tests are untouched by this file.

import { inspectAmazonProduct } from './inspect-amazon-product.js';
import { analyzeListingSnapshot, localEvidenceIdsOf, LOCAL_EVIDENCE_METRIC_KEYS, ANALYZER_ID } from '../analysis/deterministic-analyzer.js';
import { analyzeCustomerThemes } from '../analysis/voice-of-customer-analyzer.js';
import { diffAnalyses } from '../analysis/analysis-diff.js';
import { buildMetricHistory } from '../analysis/metric-history.js';
import { assessRatingTrajectory } from '../analysis/rating-trajectory.js';
import { assessSatisfactionDrivers } from '../analysis/satisfaction-drivers.js';
import { metricAnomaliesForResponse } from '../analysis/metric-anomalies.js';
import { createNullIntelligenceProvider } from '../intelligence/null-intelligence-provider.js';
import { assertValidIntelligenceProvider, sanitizeInsightCitations, dropDuplicateInsights } from '../intelligence/intelligence-provider.js';
import { toProductIdentity } from '../domain/product-identity.js';
import { createAnalysisResult } from '../domain/analysis-result.js';
import { buildReportModel } from '../domain/report-model.js';
import { listingCurrencyMarketplace, withCanonicalStoredCurrency } from './stored-currency.js';

export async function analyzeAmazonProduct({
  input,
  connector,
  repo,
  tenantId,
  storeId,
  channelAccountId,
  canonicalProductName,
  acquireOptions = {},
  intelligenceProvider = createNullIntelligenceProvider(),
}) {
  assertValidIntelligenceProvider(intelligenceProvider);

  const acquisition = await inspectAmazonProduct({
    input,
    connector,
    repo,
    tenantId,
    storeId,
    channelAccountId,
    canonicalProductName,
    acquireOptions,
  });

  return analyzeAcquiredListing({ acquisition, repo, intelligenceProvider });
}

// The latest saved analysis is stale when any locally imported evidence type
// (operational_sales, storefront_funnel) differs from the set that analysis
// was computed over (a local import happened after it). Evidence ids, not
// timestamps: an import in the same millisecond as the analysis must still
// be detected.
export function isSavedAnalysisStale({ repo, listingId }) {
  const latest = repo.getLatestAnalysisForListing(listingId);
  if (!latest) return false;
  let metrics = [];
  try {
    metrics = JSON.parse(latest.metrics_json ?? '[]');
  } catch {
    metrics = [];
  }
  return Object.keys(LOCAL_EVIDENCE_METRIC_KEYS).some((evidenceType) => {
    const consumed = localEvidenceIdsOf(metrics, evidenceType);
    const current = repo.getEvidenceByListing(listingId, { evidenceType }).map((row) => row.id).sort();
    return consumed.length !== current.length || consumed.some((id, i) => id !== current[i]);
  });
}

// Local re-analysis: re-runs the exact same analysis over evidence already
// stored for this listing (the latest analyzed public snapshot plus all
// locally imported evidence) and persists a new analysis + report. It never
// touches a connector — derived-analysis freshness is not evidence
// acquisition freshness, so no provider (paid) call can happen here.
export async function reanalyzeStoredListing({
  repo,
  listingId,
  intelligenceProvider = createNullIntelligenceProvider(),
}) {
  assertValidIntelligenceProvider(intelligenceProvider);
  const listing = repo.getListing(listingId);
  const latestAnalysis = repo.getLatestAnalysisForListing(listingId);
  const latestReport = repo.getReportsByListing(listingId)[0];
  if (!listing || !latestAnalysis?.snapshot_id || !latestReport) {
    throw new Error('reanalyzeStoredListing requires a listing with a persisted analysis, snapshot, and report');
  }
  const storedReport = JSON.parse(latestReport.report_json);
  const identity = storedReport.identity;
  const acquisition = {
    identity: {
      platform: identity.platform,
      asin: identity.externalId,
      canonicalUrl: identity.canonicalUrl ?? null,
      marketplace: identity.marketplace,
      originalInput: identity.originalInput ?? null,
    },
    listing,
    snapshot: repo.getSnapshot(latestAnalysis.snapshot_id),
    evidence: repo.getEvidenceBySnapshot(latestAnalysis.snapshot_id),
    provenance: storedReport.sourceMetadata?.provenance ?? null,
  };
  return analyzeAcquiredListing({ acquisition, repo, intelligenceProvider });
}

async function analyzeAcquiredListing({ acquisition, repo, intelligenceProvider }) {
  assertValidIntelligenceProvider(intelligenceProvider);

  // Most recent prior analysis for this listing, captured BEFORE this run's
  // is persisted — so a re-capture can report what changed since last time.
  // Deterministic even when generated_at values tie (see repository.js).
  // Stored rows are read with their price currencies resolved through this
  // listing's storefront (stored-currency.js), so an analysis persisted with
  // the actor's "$" and one persisted with "USD" compare as the same currency.
  const currencyMarketplace = listingCurrencyMarketplace({
    canonicalUrl: acquisition.listing.canonical_url,
    marketplace: acquisition.identity?.marketplace,
  });
  const previousAnalysisRow = withCanonicalStoredCurrency(
    repo.getLatestAnalysisForListing(acquisition.listing.id),
    currencyMarketplace
  );

  // Locally imported evidence (seller operational, storefront funnel) is not
  // part of a public snapshot: it is imported per product period, so every
  // stored row for the listing joins this snapshot's evidence. Aggregation
  // safety lives in the analyzers.
  const localEvidence = Object.keys(LOCAL_EVIDENCE_METRIC_KEYS)
    .flatMap((evidenceType) => repo.getEvidenceByListing(acquisition.listing.id, { evidenceType }));
  const combinedEvidence = [...acquisition.evidence, ...localEvidence];

  const { metrics: productMetrics, findings: productFindingDrafts, warnings } = analyzeListingSnapshot({
    evidence: combinedEvidence,
    sourceObservedAt: acquisition.provenance?.sourceObservedAt ?? null,
  });

  // Voice-of-Customer OBSERVED tier — same deterministic-analysis contract as
  // above (Metric + Finding drafts, evidence-cited), just over
  // `customer_review_theme` evidence instead of listing/rating evidence. Its
  // metric/findings are merged into the same analysis so they participate in
  // metricHistory/diff/trajectory for free; `themes` (the CustomerTheme
  // objects themselves) are carried separately since they are neither a
  // Metric nor a Finding.
  const voc = analyzeCustomerThemes({ evidence: acquisition.evidence });
  const metrics = [...productMetrics, voc.metric];
  const findingDrafts = [...productFindingDrafts, ...voc.findings];

  const analysisRow = repo.createAnalysis({
    listingId: acquisition.listing.id,
    snapshotId: acquisition.snapshot.id,
    analyzer: ANALYZER_ID,
    metrics,
    warnings,
  });

  // Findings persist through the same evidence-backed findings/finding_evidence
  // tables Product Intelligence already uses (see repository.js#createFinding)
  // — deterministic analysis is just another producer of Findings, not a new
  // parallel concept.
  // repo.createFinding's returned row doesn't inline evidence_ids (they live
  // in the finding_evidence link table, already persisted by that call) —
  // attach the draft's evidenceIds onto the in-memory row so downstream
  // report building doesn't need a second read-back per finding.
  const findings = findingDrafts.map((f) => ({
    ...repo.createFinding({
      listingId: acquisition.listing.id,
      canonicalProductId: acquisition.listing.canonical_product_id,
      findingType: f.findingType,
      claim: f.claim,
      importance: f.importance,
      confidence: f.confidence,
      method: f.method,
      evidenceIds: f.evidenceIds,
    }),
    evidence_ids: f.evidenceIds,
  }));

  const identity = toProductIdentity(acquisition.identity);
  let intelligenceMode = intelligenceProvider.name === 'null' ? 'DETERMINISTIC_ONLY' : 'PROVIDER_SYNTHESIS';

  // The provider only ever sees already-persisted deterministic state and
  // returns insights layered on top — it cannot mutate metrics/findings.
  // A provider failure (missing credential, network error, malformed
  // response) degrades to zero insights rather than failing the whole
  // report: deterministic metrics/findings are already persisted by this
  // point and must never depend on provider availability.
  let insights = [];
  let intelligenceError = null;
  try {
    const result = await intelligenceProvider.analyze({
      identity,
      listing: acquisition.listing,
      metrics,
      findings,
      customerThemes: voc.themes,
    });
    // A provider is only trusted to hand back an array here — anything else
    // (null/undefined already degrade via ??, but a string/object/number is
    // a contract violation, not "no insights") is treated exactly like a
    // thrown error: degrade to zero insights, never let a malformed shape
    // propagate into ReportModel.intelligenceInsights.
    if (!Array.isArray(result?.insights)) {
      throw new Error(`provider "${intelligenceProvider.name}" returned a non-array insights field`);
    }
    // The provider's own prompt is not a correctness boundary — strip any
    // citation that doesn't resolve to something actually in the context it
    // was given, and drop an insight outright if every citation it claimed
    // was fabricated. Applies to every provider, not just OpenAI.
    insights = dropDuplicateInsights(
      sanitizeInsightCitations(result.insights, { metrics, findings, customerThemes: voc.themes })
    );
  } catch (err) {
    intelligenceError = err.message;
    intelligenceMode = 'PROVIDER_UNAVAILABLE';
  }

  const analysisResult = createAnalysisResult({
    id: analysisRow.id,
    listingId: analysisRow.listing_id,
    snapshotId: analysisRow.snapshot_id,
    analyzer: analysisRow.analyzer,
    metrics,
    findingIds: findings.map((f) => f.id),
    warnings,
    generatedAt: analysisRow.generated_at,
  });

  // Deterministic diff vs the previous analysis (null on a first capture).
  // Layered on top of the fresh metrics/findings — it never changes them.
  let changeSince = null;
  if (previousAnalysisRow) {
    let previousMetrics = [];
    try {
      previousMetrics = JSON.parse(previousAnalysisRow.metrics_json ?? '[]');
    } catch {
      previousMetrics = [];
    }
    changeSince = {
      previousAnalysisId: previousAnalysisRow.id,
      previousGeneratedAt: previousAnalysisRow.generated_at,
      changes: diffAnalyses({ previous: { metrics: previousMetrics }, current: { metrics } }),
    };
  }

  // Whole-trajectory deterministic history across every analysis of this
  // listing (the one just persisted included). Recomputed on demand from the
  // already-persisted analyses/metrics_json — not stored on the ReportModel
  // (it is cross-analysis derived state, and persisting it would duplicate
  // history into every report row). Null until a listing has >= 2 analyses;
  // analysis-diff.js#changeSince already covers "vs the one previous".
  // getAnalysesByListing is newest-first (generated_at DESC, rowid DESC);
  // reversed it is exact chronological insertion order — the tiebreak
  // buildMetricHistory needs when two analyses share a generated_at ms.
  const chronologicalAnalyses = repo
    .getAnalysesByListing(acquisition.listing.id)
    .slice()
    .reverse()
    .map((row) => withCanonicalStoredCurrency(row, currencyMarketplace));
  const metricHistory = buildMetricHistory({ analyses: chronologicalAnalyses });

  // Deterministic "getting better or worse for buyers?" read over the series
  // above (rating-trajectory-v1), and the WHY behind it — which star buckets
  // moved (satisfaction-drivers-v1). Like metricHistory, both are recomputed
  // on demand and never persisted onto the ReportModel; null until >= 2
  // analyses carry the inputs they need.
  const ratingTrajectory = assessRatingTrajectory({ metricHistory });
  const satisfactionDrivers = assessSatisfactionDrivers({ analyses: chronologicalAnalyses });
  // metric-anomalies-v1 over the same series, judged per source observation;
  // recomputed on demand like the above, never persisted. Null until >= 2
  // analyses.
  const metricAnomalies = metricAnomaliesForResponse({ analyses: chronologicalAnalyses });

  const reportModel = buildReportModel({
    identity,
    listing: acquisition.listing,
    analysisResult,
    findings,
    insights,
    customerThemes: voc.themes,
    intelligenceMode,
    changeSince,
    sourceMeta: {
      provenance: acquisition.provenance ?? null,
      intelligenceProvider: intelligenceProvider.name,
      ...(intelligenceError ? { intelligenceError } : {}),
    },
  });

  const reportRow = repo.createReport({
    listingId: acquisition.listing.id,
    analysisId: analysisRow.id,
    intelligenceMode,
    reportModel,
  });

  return {
    ...acquisition,
    analysis: analysisRow,
    analysisResult,
    metrics,
    findings,
    warnings,
    insights,
    customerThemes: voc.themes,
    changeSince: reportModel.changeSince,
    metricHistory,
    ratingTrajectory,
    satisfactionDrivers,
    metricAnomalies,
    report: reportRow,
    reportModel,
  };
}
