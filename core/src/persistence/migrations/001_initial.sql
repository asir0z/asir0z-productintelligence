-- PKG-01: Product Intelligence domain foundation.
-- Marketplace-independent: no Amazon-specific columns. Platform-specific
-- identifiers (e.g. an ASIN) live in listings.external_id / listings.platform.

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stores_tenant ON stores(tenant_id);

CREATE TABLE IF NOT EXISTS channel_accounts (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  platform TEXT NOT NULL,
  external_account_id TEXT,
  display_name TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_channel_accounts_store_platform ON channel_accounts(store_id, platform);

CREATE TABLE IF NOT EXISTS canonical_products (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_canonical_products_tenant ON canonical_products(tenant_id);

-- One marketplace-specific representation of a product. Never the product itself.
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  channel_account_id TEXT NOT NULL REFERENCES channel_accounts(id),
  canonical_product_id TEXT NOT NULL REFERENCES canonical_products(id),
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL,
  canonical_url TEXT,
  title TEXT,
  brand TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  first_captured_at TEXT,
  last_captured_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (channel_account_id, external_id)
);
CREATE INDEX IF NOT EXISTS idx_listings_canonical_product ON listings(canonical_product_id);

-- Captured listing state at a point in time. raw_payload preserves the
-- acquisition source verbatim (JSON text) — normalization happens separately
-- into evidence/reviews so the original is never lost.
CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  captured_at TEXT NOT NULL,
  raw_payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_listing_captured ON snapshots(listing_id, captured_at);

-- Every meaningful normalized observation, with provenance. This is the
-- fundamental input to intelligence — never raw AI text.
CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  snapshot_id TEXT REFERENCES snapshots(id),
  evidence_type TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN (
    'official_api', 'public_web', 'third_party_provider', 'manual_import', 'csv', 'user_entry'
  )),
  source_method TEXT,
  source_reference TEXT,
  raw_value TEXT,
  normalized_value TEXT,
  confidence REAL,
  sensitivity TEXT NOT NULL DEFAULT 'PUBLIC' CHECK (sensitivity IN (
    'PUBLIC', 'BUSINESS_INTERNAL', 'PII', 'SECRET'
  )),
  captured_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_listing_type ON evidence(listing_id, evidence_type);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  external_review_id TEXT,
  rating REAL,
  title TEXT,
  body TEXT,
  review_date TEXT,
  verified_purchase INTEGER, -- 0/1, NULL = unknown
  variant TEXT,
  helpful_votes INTEGER,
  source_snapshot_id TEXT REFERENCES snapshots(id),
  captured_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (listing_id, external_review_id)
);

-- An evidence-backed interpretation. Not AI prose.
CREATE TABLE IF NOT EXISTS findings (
  id TEXT PRIMARY KEY,
  listing_id TEXT REFERENCES listings(id),
  canonical_product_id TEXT REFERENCES canonical_products(id),
  finding_type TEXT NOT NULL,
  claim TEXT NOT NULL,
  importance TEXT,
  confidence REAL,
  method TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_findings_product_type ON findings(canonical_product_id, finding_type);

CREATE TABLE IF NOT EXISTS finding_evidence (
  finding_id TEXT NOT NULL REFERENCES findings(id),
  evidence_id TEXT NOT NULL REFERENCES evidence(id),
  PRIMARY KEY (finding_id, evidence_id)
);

CREATE TABLE IF NOT EXISTS recommendations (
  id TEXT PRIMARY KEY,
  listing_id TEXT REFERENCES listings(id),
  recommended_action TEXT NOT NULL,
  reason TEXT,
  priority TEXT,
  confidence REAL,
  expected_impact TEXT,
  measurement_suggestion TEXT,
  status TEXT NOT NULL DEFAULT 'proposed',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recommendation_findings (
  recommendation_id TEXT NOT NULL REFERENCES recommendations(id),
  finding_id TEXT NOT NULL REFERENCES findings(id),
  PRIMARY KEY (recommendation_id, finding_id)
);

-- Audit/progress metadata for one acquisition+analysis pass. Not a job queue.
CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  listing_id TEXT REFERENCES listings(id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'partial', 'failed')),
  started_at TEXT NOT NULL,
  completed_at TEXT,
  source TEXT,
  evidence_count INTEGER,
  review_count INTEGER,
  provider TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_runs_listing_started ON sync_runs(listing_id, started_at);
