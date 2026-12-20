-- Provider-independent evidence revisions. Evidence stays append-only: a
-- revised observation is a NEW row that cites the row it replaces through
-- supersedes_evidence_id. The superseded row is never updated or deleted, so
-- provenance and the audit trail survive; default reads (repository.js
-- #getEvidenceByListing) return only rows nobody supersedes.
--
-- Additive: existing rows get NULL (they supersede nothing). The partial
-- unique index keeps every revision chain linear — one row can be superseded
-- at most once.
ALTER TABLE evidence ADD COLUMN supersedes_evidence_id TEXT REFERENCES evidence(id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_evidence_supersedes
  ON evidence(supersedes_evidence_id)
  WHERE supersedes_evidence_id IS NOT NULL;
