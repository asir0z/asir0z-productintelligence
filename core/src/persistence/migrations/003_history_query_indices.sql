-- Performance/scale: repository.js#getAnalysesByListing and
-- #getReportsByListing both filter by listing_id AND
-- ORDER BY generated_at DESC, rowid DESC. The 002 indices
-- (idx_analyses_listing, idx_reports_listing) only cover listing_id, so
-- every call — and analyze-product.js calls getAnalysesByListing on EVERY
-- analysis of a listing, to rebuild metric-history/rating-trajectory across
-- the listing's entire history — forces SQLite to filter via the index,
-- then sort the matched rows separately. That sort's cost grows with how
-- many analyses/reports a listing has accumulated, so a frequently
-- recaptured listing gets slower to analyze over its own lifetime, and the
-- cumulative cost across a listing's life grows faster than linearly.
--
-- Additive only, no semantics change: same rows, same order, same
-- unbounded "whole history" result — purely a query-plan fix. Composite
-- indices let SQLite satisfy listing_id + the generated_at DESC ordering
-- via an index scan instead of loading every matched row into a temp
-- b-tree to sort. (rowid can't be named as an explicit index column in
-- this SQLite build — "no such column: rowid"/"_rowid_"/"oid" all fail —
-- so the query's rowid DESC tiebreaker still costs a small in-memory sort,
-- but only among rows sharing the exact same generated_at millisecond,
-- never across a listing's whole history.)
CREATE INDEX IF NOT EXISTS idx_analyses_listing_generated
  ON analyses(listing_id, generated_at DESC);

CREATE INDEX IF NOT EXISTS idx_reports_listing_generated
  ON reports(listing_id, generated_at DESC);
