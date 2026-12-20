-- Core Convergence phase: persist deterministic AnalysisResult and the
-- canonical ReportModel built from it, so both can be reconstructed without
-- re-running analysis. Additive only — no existing table is altered.
-- findings/finding_evidence (001) remain the persistence for evidence-backed
-- Finding rows; analyses.metrics_json/warnings_json carry the Metric values
-- an AnalysisResult computed (Metrics are analysis-private, unlike Findings,
-- so they don't need their own linking table).

CREATE TABLE IF NOT EXISTS analyses (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  snapshot_id TEXT REFERENCES snapshots(id),
  analyzer TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  generated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analyses_listing ON analyses(listing_id);

-- One canonical, medium-independent ReportModel snapshot. report_json is the
-- full structured shape from src/domain/report-model.js — never HTML/PDF
-- markup, which stays a presentation-layer concern outside core/.
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  analysis_id TEXT REFERENCES analyses(id),
  intelligence_mode TEXT NOT NULL DEFAULT 'DETERMINISTIC_ONLY',
  report_json TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_listing ON reports(listing_id);
