// Types mirroring the REAL shapes returned by core/src/server.js — see
// core/src/domain/{metric,finding,metric-change,report-model}.js and
// core/src/analysis/{analysis-diff,history-analyzer,metric-history}.js.
// This file must only describe fields Core actually returns; it must never
// invent a field to make the UI look more complete than the engine is.

export type MetricState = "AVAILABLE" | "UNAVAILABLE";

export interface CoreMetric {
  key: string;
  label: string;
  state: MetricState;
  // AVAILABLE metrics carry a structured value (shape varies per metric key,
  // e.g. { amount, currency } for price_observation); UNAVAILABLE carries a
  // reason instead — see deterministic-analyzer.js. Never guess a value from
  // one of these when the other is present.
  value: Record<string, unknown> | null;
  unit: string | null;
  confidence: number | null;
  method: string | null;
  reason: string | null;
  evidenceIds: string[];
  computedAt: string;
}

export interface CategoryRankEntry {
  category: string;
  rank: number;
}

export interface CategoryRankValue {
  category: string;
  rank: number;
  ranks?: CategoryRankEntry[];
}

export interface CoreFinding {
  id?: string;
  finding_type?: string;
  findingType?: string;
  claim: string;
  importance?: string;
  confidence?: number | null;
  method?: string | null;
  evidence_ids?: string[];
  evidenceIds?: string[];
}

// One entry of reportModel.changeSince.changes (analysis-diff.js) — a
// pre-formatted, deterministic `summary` is always present; render it
// directly rather than reconstructing display text from the raw fields.
export interface ChangeSinceEntry {
  key: string;
  label: string;
  changeType: "became_available" | "became_unavailable" | "value_changed" | string;
  summary: string;
  from?: unknown;
  to?: unknown;
  direction?: "up" | "down" | "flat";
  note?: string;
}

export interface ChangeSince {
  previousAnalysisId: string | null;
  previousGeneratedAt: string | null;
  changeCount: number;
  changes: ChangeSinceEntry[];
}

// customer-theme.js#createCustomerTheme — OBSERVED-tier Voice-of-Customer
// evidence: a source-clustered theme with quoted review fragments. Never
// AI-generated; see analysis/voice-of-customer-analyzer.js.
export interface CustomerTheme {
  theme: string;
  sentiment: "positive" | "negative" | "mixed" | "neutral" | null;
  summary: string | null;
  quotes: string[];
  quoteCount: number;
  evidenceId: string;
}

export interface ReportModel {
  identity: {
    platform: string;
    externalId: string;
    canonicalUrl: string | null;
    marketplace: string;
  };
  summary: {
    title: string | null;
    brand: string | null;
    status: string | null;
    metricCount: number;
    availableMetricCount: number;
    findingCount: number;
    insightCount: number;
  };
  evidence: { citedEvidenceIds: string[] };
  metrics: CoreMetric[];
  findings: CoreFinding[];
  risks: CoreFinding[];
  opportunities: CoreFinding[];
  intelligenceInsights: IntelligenceInsight[];
  customerThemes: CustomerTheme[];
  changeSince: ChangeSince | null;
  sourceMetadata: {
    analyzer: string;
    intelligenceMode: string;
    intelligenceProvider?: string;
    snapshotId: string | null;
    analysisId: string | null;
    warnings: string[];
  };
  generatedAt: string;
}

export interface IntelligenceInsight {
  id: string;
  provider: string;
  summary: string;
  tier: "INFERRED" | "RECOMMENDED";
  relatedMetricKeys: string[];
  relatedFindingIds: string[];
  relatedThemeEvidenceIds: string[];
  confidence: number | null;
  generatedAt: string;
}

// history-analyzer.js#createMetricChange — one entry of history.changes.
export interface HistoryMetricChange {
  key: string;
  label: string;
  unit: string | null;
  previous: { value: unknown; at: string | null; unit?: string | null; evidenceIds?: string[] };
  current: { value: unknown; at: string | null; unit?: string | null; evidenceIds?: string[] };
  delta: number | null;
  pctChange: number | null;
  direction: "up" | "down" | "flat" | null;
  favorable: boolean | null;
  material: boolean;
  transition: "became_available" | "became_unavailable" | "incomparable" | null;
  reason: string | null;
}

export interface ProductHistory {
  listingId: string;
  analysisCount: number;
  analyzer: string;
  baseline: { analysisId: string; generatedAt: string } | null;
  current: { analysisId: string; generatedAt: string } | null;
  changes: HistoryMetricChange[];
  findings: { changeType: string; metricKey: string; severity: string; claim: string }[];
  warnings: string[];
  summary: {
    comparedMetricCount: number;
    materialChangeCount: number;
    favorableCount: number;
    unfavorableCount: number;
    note: string;
  };
}

// metric-history.js#buildMetricHistory — the whole-trajectory view. null
// until a listing has >= 2 persisted analyses.
export interface MetricHistorySeries {
  key: string;
  label: string;
  unit: string | null;
  points: { analysisId: string; generatedAt: string; state: MetricState; value: number | null; comparable: boolean; unit?: string | null }[];
  observations: number;
  first: number | null;
  last: number | null;
  min: number | null;
  max: number | null;
  netChange: { abs: number; pct: number | null; direction: "up" | "down" | "flat" } | null;
  trend: "increasing" | "decreasing" | "flat" | "fluctuating" | "insufficient_data";
  availabilityTransitions: { at: string; analysisId: string; from: MetricState; to: MetricState }[];
  // category_rank only: category changes between consecutive ranked observations.
  unitTransitions?: { at: string; analysisId: string; fromUnit: string | null; toUnit: string | null }[];
}

export interface CategoricalHistorySeries {
  key: string;
  label: string;
  kind: "string" | "flag";
  timeline: { analysisId: string; generatedAt: string; value: unknown }[];
  distinctValues: number;
  changeCount: number;
  current: unknown;
}

export interface MetricHistory {
  historyId: string;
  analysisCount: number;
  sourceObservations?: {
    knownAnalysisCount: number;
    distinctSourceObservationCount: number;
    unknownAnalysisCount: number;
    sharedSourceObservationTime: boolean;
    chronologicallyIncreasing: boolean;
    trendEligible: boolean;
    trendIneligibilityReason: "unknown_source_time" | "shared_source_time" | "non_increasing_source_time" | "fewer_than_two_distinct_source_times" | null;
  };
  firstAnalysisAt: string | null;
  lastAnalysisAt: string | null;
  spanHours: number | null;
  trackedMetricKeys: string[];
  metrics: MetricHistorySeries[];
  categorical: CategoricalHistorySeries[];
}

// rating-trajectory.js#assessRatingTrajectory — a deterministic "getting
// better or worse for buyers?" read over the metric-history series. null
// until the listing has >= 2 analyses.
export interface RatingTrajectorySignal {
  key: string;
  label: string | null;
  weight: "primary" | "context";
  assessed: "up" | "down" | "flat" | "unavailable";
  // Raw signed movement (display only); absent on older Core responses.
  observed?: "up" | "down" | "flat" | "unavailable";
  first: number | null;
  last: number | null;
  unit: string | null;
  netChange: { abs: number; pct: number | null; direction: "up" | "down" | "flat" } | null;
  trend: MetricHistorySeries["trend"];
}

export interface RatingTrajectory {
  trajectoryId: string;
  observations: number;
  spanHours: number | null;
  health: "improving" | "eroding" | "volatile" | "stable" | "insufficient_data";
  signals: RatingTrajectorySignal[];
  rationale: string;
  method: string;
  evidenceStatus?: string;
}

// satisfaction-drivers.js#assessSatisfactionDrivers — which star buckets
// moved between the first and last observation. null until two observations
// carry a usable customer_satisfaction bucket set.
export interface SatisfactionDriverBucket {
  star: 1 | 2 | 3 | 4 | 5;
  from: number;
  to: number;
  delta: number;
  direction: "up" | "down" | "flat";
  material: boolean;
  effect: "favorable" | "unfavorable" | "neutral";
}

export interface SatisfactionDrivers {
  driversId: string;
  observations: number;
  from: { at: string | null; shares: Record<string, number> };
  to: { at: string | null; shares: Record<string, number> };
  buckets: SatisfactionDriverBucket[];
  headline: { star: number; delta: number; direction: "up" | "down" | "flat"; effect: string } | null;
  rationale: string;
  method: string;
}

// metric-anomalies.js#metricAnomaliesForResponse — the projection the report,
// history and saved-report responses carry (no `thresholds`; they are restated
// in `method`). Judged per source observation; null until >= 2 analyses.
export type MetricAnomalyType =
  | "price_all_time_low"
  | "price_sudden_change"
  | "rating_drop"
  | "review_count_jump"
  | "review_count_decrease"
  | "bsr_shift";

export type MetricAnomalyCheckStatus =
  | "evaluated"
  | "insufficient_data"
  | "unavailable"
  | "unknown_source_time"
  | "conflicting_observations";

export interface MetricAnomaly {
  type: MetricAnomalyType;
  metricKey: string;
  direction: "up" | "down";
  favorable: boolean | null;
  observedAt: string;
  analysisId: string;
  previous: { value: number; observedAt: string };
  current: { value: number; observedAt: string };
  change: { abs: number; pct: number | null; ratio?: number; perDay?: number; baselinePerDay?: number | null };
  unit: string | null;
  latest: boolean;
  rule: string;
  summary: string;
}

export interface MetricAnomalyCheck {
  type: MetricAnomalyType;
  metricKey: string;
  status: MetricAnomalyCheckStatus;
  observations: number;
  requiredObservations: number;
  anomalyCount: number;
}

export interface MetricAnomalies {
  anomaliesId: string;
  analysisCount: number;
  status: "evaluated" | "insufficient_data";
  anomalyCount: number;
  latestAnomalyCount: number;
  // The saved-report read carries only the most recent anomalies; anomalyCount
  // is the full total and omittedAnomalyCount the older ones left out.
  anomalies: MetricAnomaly[];
  omittedAnomalyCount: number;
  checks: MetricAnomalyCheck[];
  method: string;
}

export interface PiMeta {
  runId: string | null;
  requestId: string | null;
  analysisId: string;
  reportId: string;
  identity: ReportModel["identity"];
  generatedAt: string;
  intelligenceMode: string;
}

export interface CoreReportResponse {
  // The rest of the acquired raw payload (title/brand/price/... ) is spread
  // at top level for legacy-consumer compatibility (see server.js) — this
  // UI reads reportModel instead of relying on that spread shape.
  piMeta: PiMeta;
  metrics: CoreMetric[];
  findings: CoreFinding[];
  warnings: string[];
  reportModel: ReportModel;
  // Cross-analysis derived state (additive; each null until >= 2 analyses,
  // absent on responses from an older Core).
  metricHistory?: MetricHistory | null;
  ratingTrajectory?: RatingTrajectory | null;
  satisfactionDrivers?: SatisfactionDrivers | null;
  metricAnomalies?: MetricAnomalies | null;
}

export interface SavedReportMetadata {
  listingId: string;
  reportId: string;
  analysisId: string;
  reportGeneratedAt: string;
  analysisGeneratedAt: string;
  sourceClass: "fixture" | "provider-backed" | "unknown";
  sourceObservedAt: string | null;
  unavailableSections: string[];
}

export interface CoreSavedReportResponse extends CoreHistoryResponse {
  saved: SavedReportMetadata;
  metricAnomalies: MetricAnomalies | null;
  listing: { id: string; platform: string; externalId: string };
}

export interface CoreHistoryResponse {
  saved?: SavedReportMetadata;
  piMeta: PiMeta;
  reportModel: ReportModel;
  history: ProductHistory;
  metricHistory: MetricHistory | null;
  ratingTrajectory: RatingTrajectory | null;
  satisfactionDrivers: SatisfactionDrivers | null;
  // metric-anomalies-v1 from the history and saved-report reads. Absent
  // (undefined) only on responses from an older Core, where the Anomalies
  // section is not shown at all.
  metricAnomalies?: MetricAnomalies | null;
}

export interface CoreErrorResponse {
  error: { code: string; message: string; knownFixtureKeys?: string[] };
  runId?: string;
}

export interface FixtureDescriptor {
  key: string;
  label: string;
  asin: string | null;
  title: string | null;
}

export interface CoreEvidence {
  evidenceType: string;
  rawValue: string | null;
  normalizedValue: string | null;
  confidence: number | null;
  sourceType: string;
  capturedAt: string;
}

export interface RecentListing {
  listingId: string;
  reportId: string | null;
  asin: string;
  platform: string;
  title: string | null;
  canonicalUrl: string | null;
  firstCapturedAt: string;
  lastCapturedAt: string;
  // "fixture": only ever seen through the zero-cost demo path — no
  // reusable REAL capture exists, so analyzing it via the real (cache-
  // only) flow will honestly come back "no data yet". "real": has an
  // actual marketplace capture behind it. "unknown": no evidence at all
  // (shouldn't normally happen — defensive).
  dataSource: "fixture" | "real" | "unknown";
}

export interface CoreStatus {
  reachable: boolean;
  health: { status: string; service: string } | null;
  ready: { ready: boolean; database: string; schema_version?: number } | null;
  error?: string;
}

// analysis/comparison-analyzer.js — Competitor Intelligence. Each dimension
// is independent; PARTIAL/UNAVAILABLE states and null leaderSubjectId are
// real outcomes to render honestly, never coerced into a fabricated winner.
export interface ComparisonDimensionValue {
  subjectId: string;
  state: MetricState;
  value: Record<string, unknown> | null;
  scalarValue: number | null;
  unit: string | null;
  evidenceIds: string[];
}

export interface ComparisonDimension {
  key: string;
  label: string;
  state: MetricState | "PARTIAL";
  values: ComparisonDimensionValue[];
  observation: string | null;
  leaderSubjectId: string | null;
  gap: number | null;
  comparability?: "COMPARABLE" | "MISSING_UNITS" | "MISMATCHED_UNITS" | "INSUFFICIENT" | null;
  evidenceIds: string[];
  implication: string | null;
  method: string;
}

export interface ComparisonResult {
  id: string;
  subjects: { id: string; label: string | null }[];
  dimensions: ComparisonDimension[];
  generatedAt: string;
}

// domain/decision-output.js — Decision Intelligence.
export interface DecisionItem {
  id: string;
  observation: string;
  evidenceIds: string[];
  context: string | null;
  temporalSignal: string | null;
  opportunity: string;
  confidence: "LOW" | "MEDIUM" | "HIGH";
  missingEvidence: string[];
  nextBestInformation: string[];
  sourceDomains: string[];
}

export interface DecisionOutput {
  id: string;
  listingId: string;
  items: DecisionItem[];
  missingEvidence: string[];
  nextBestInformation: string[];
  inputsUsed: { product: boolean; competitor: boolean; customer: boolean; temporal: boolean };
  generatedAt: string;
}

export interface SubjectError {
  input: string;
  code: string;
  message: string;
}

export interface CoreCompareResponse {
  runId: string | null;
  requestId: string | null;
  comparison: ComparisonResult;
  subjects: { listing: { id: string; title: string | null; external_id: string }; reportModel: ReportModel }[];
  subjectErrors: SubjectError[];
}

export interface CoreDecisionResponse {
  runId: string | null;
  requestId: string | null;
  decision: DecisionOutput;
  subjectReport: ReportModel;
  comparison: ComparisonResult | null;
  competitorErrors: SubjectError[];
  evidence: Record<string, CoreEvidence>;
}
