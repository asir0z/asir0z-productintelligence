import { generateId, nowIso } from '../domain/ids.js';

// Thin persistence API. Application/connector code should go through this
// rather than writing raw SQL — kept to only what PKG-01 tests need.
export function createRepository(db) {
  return {
    createTenant({ name }) {
      const row = { id: generateId(), name, created_at: nowIso() };
      db.prepare('INSERT INTO tenants (id, name, created_at) VALUES (?, ?, ?)').run(
        row.id,
        row.name,
        row.created_at
      );
      return row;
    },

    createStore({ tenantId, name }) {
      const row = { id: generateId(), tenant_id: tenantId, name, created_at: nowIso() };
      db.prepare('INSERT INTO stores (id, tenant_id, name, created_at) VALUES (?, ?, ?, ?)').run(
        row.id,
        row.tenant_id,
        row.name,
        row.created_at
      );
      return row;
    },

    createChannelAccount({ storeId, platform, externalAccountId = null, displayName = null }) {
      const row = {
        id: generateId(),
        store_id: storeId,
        platform,
        external_account_id: externalAccountId,
        display_name: displayName,
        created_at: nowIso(),
      };
      db.prepare(
        `INSERT INTO channel_accounts (id, store_id, platform, external_account_id, display_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(row.id, row.store_id, row.platform, row.external_account_id, row.display_name, row.created_at);
      return row;
    },

    createCanonicalProduct({ tenantId, name }) {
      const row = { id: generateId(), tenant_id: tenantId, name, created_at: nowIso() };
      db.prepare(
        'INSERT INTO canonical_products (id, tenant_id, name, created_at) VALUES (?, ?, ?, ?)'
      ).run(row.id, row.tenant_id, row.name, row.created_at);
      return row;
    },

    // Upserts on (channel_account_id, external_id) — re-importing the same
    // marketplace listing updates it in place rather than duplicating it.
    upsertListing({
      channelAccountId,
      canonicalProductId,
      platform,
      externalId,
      canonicalUrl = null,
      title = null,
      brand = null,
      status = 'active',
    }) {
      const existing = db
        .prepare('SELECT * FROM listings WHERE channel_account_id = ? AND external_id = ?')
        .get(channelAccountId, externalId);

      const now = nowIso();

      if (existing) {
        db.prepare(
          `UPDATE listings
           SET canonical_product_id = ?, canonical_url = ?, title = ?, brand = ?, status = ?, last_captured_at = ?
           WHERE id = ?`
        ).run(canonicalProductId, canonicalUrl, title, brand, status, now, existing.id);
        return this.getListing(existing.id);
      }

      const row = {
        id: generateId(),
        channel_account_id: channelAccountId,
        canonical_product_id: canonicalProductId,
        platform,
        external_id: externalId,
        canonical_url: canonicalUrl,
        title,
        brand,
        status,
        first_captured_at: now,
        last_captured_at: now,
        created_at: now,
      };
      db.prepare(
        `INSERT INTO listings
           (id, channel_account_id, canonical_product_id, platform, external_id, canonical_url, title, brand, status, first_captured_at, last_captured_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        row.id,
        row.channel_account_id,
        row.canonical_product_id,
        row.platform,
        row.external_id,
        row.canonical_url,
        row.title,
        row.brand,
        row.status,
        row.first_captured_at,
        row.last_captured_at,
        row.created_at
      );
      return row;
    },

    getListing(id) {
      return db.prepare('SELECT * FROM listings WHERE id = ?').get(id) ?? null;
    },

    getListingByExternalId({ channelAccountId, externalId }) {
      return (
        db
          .prepare('SELECT * FROM listings WHERE channel_account_id = ? AND external_id = ?')
          .get(channelAccountId, externalId) ?? null
      );
    },

    // Every distinct product ever analyzed, newest-first by last capture —
    // powers a "recently analyzed" list so a returning user can find a
    // product again without having to remember/retype its exact URL or
    // ASIN. One row per LISTING (a distinct product), not per analysis —
    // this table stays small even as analyses/reports grow with repeated
    // captures of the same listing, so no index is added for this yet.
    //
    // Each row is tagged with dataSource ('fixture' | 'real' | 'unknown'),
    // read from its most recent evidence row's source_reference prefix —
    // the exact same signal report-export.js#safeSourceLabel already uses
    // to distinguish "fixture capture (sample data)" from a real
    // marketplace capture, applied per-listing instead of per-report. A
    // listing analyzed only through the demo/fixture path never has a
    // reusable real capture, so surfacing this honestly up front (never by
    // hiding the listing) is what lets a "recently analyzed" list stay
    // truthful about what clicking it will actually do.
    getRecentListings({ limit = 20 } = {}) {
      const listings = db.prepare('SELECT * FROM listings ORDER BY last_captured_at DESC LIMIT ?').all(limit);
      const latestSourceStmt = db.prepare(
        'SELECT source_reference FROM evidence WHERE listing_id = ? ORDER BY captured_at DESC, rowid DESC LIMIT 1'
      );
      return listings.map((row) => {
        const ref = latestSourceStmt.get(row.id)?.source_reference ?? null;
        const dataSource = ref === null ? 'unknown' : ref.startsWith('fixture:') ? 'fixture' : 'real';
        return { ...row, dataSource };
      });
    },

    createSnapshot({ listingId, capturedAt = nowIso(), rawPayload }) {
      const row = {
        id: generateId(),
        listing_id: listingId,
        captured_at: capturedAt,
        raw_payload: typeof rawPayload === 'string' ? rawPayload : JSON.stringify(rawPayload),
        created_at: nowIso(),
      };
      db.prepare(
        'INSERT INTO snapshots (id, listing_id, captured_at, raw_payload, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(row.id, row.listing_id, row.captured_at, row.raw_payload, row.created_at);
      return row;
    },

    getSnapshot(id) {
      return db.prepare('SELECT * FROM snapshots WHERE id = ?').get(id) ?? null;
    },

    recordEvidence({
      listingId,
      snapshotId = null,
      evidenceType,
      sourceType,
      sourceMethod = null,
      sourceReference = null,
      rawValue = null,
      normalizedValue = null,
      confidence = null,
      sensitivity = 'PUBLIC',
      capturedAt = nowIso(),
      // Id of the row this one revises (append-only; see migration 004).
      supersedesEvidenceId = null,
    }) {
      const row = {
        id: generateId(),
        listing_id: listingId,
        snapshot_id: snapshotId,
        evidence_type: evidenceType,
        source_type: sourceType,
        source_method: sourceMethod,
        source_reference: sourceReference,
        raw_value: rawValue,
        normalized_value: normalizedValue,
        confidence,
        sensitivity,
        captured_at: capturedAt,
        created_at: nowIso(),
        supersedes_evidence_id: supersedesEvidenceId,
      };
      db.prepare(
        `INSERT INTO evidence
           (id, listing_id, snapshot_id, evidence_type, source_type, source_method, source_reference, raw_value, normalized_value, confidence, sensitivity, captured_at, created_at, supersedes_evidence_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        row.id,
        row.listing_id,
        row.snapshot_id,
        row.evidence_type,
        row.source_type,
        row.source_method,
        row.source_reference,
        row.raw_value,
        row.normalized_value,
        row.confidence,
        row.sensitivity,
        row.captured_at,
        row.created_at,
        row.supersedes_evidence_id
      );
      return row;
    },

    getEvidence(id) {
      return db.prepare('SELECT * FROM evidence WHERE id = ?').get(id) ?? null;
    },

    // Insertion order (rowid) keeps reads deterministic when captured_at ties.
    // Superseded rows (a later row revises them) are excluded unless
    // includeSuperseded is set; they stay stored as the audit trail.
    getEvidenceByListing(listingId, { evidenceType = null, includeSuperseded = false } = {}) {
      const current = includeSuperseded
        ? ''
        : ' AND NOT EXISTS (SELECT 1 FROM evidence s WHERE s.supersedes_evidence_id = e.id)';
      if (evidenceType) {
        return db
          .prepare(`SELECT e.* FROM evidence e WHERE e.listing_id = ? AND e.evidence_type = ?${current} ORDER BY e.rowid`)
          .all(listingId, evidenceType);
      }
      return db.prepare(`SELECT e.* FROM evidence e WHERE e.listing_id = ?${current} ORDER BY e.rowid`).all(listingId);
    },

    getEvidenceBySnapshot(snapshotId) {
      return db.prepare('SELECT * FROM evidence WHERE snapshot_id = ? ORDER BY rowid').all(snapshotId);
    },

    recordReview({
      listingId,
      externalReviewId = null,
      rating = null,
      title = null,
      body = null,
      reviewDate = null,
      verifiedPurchase = null,
      variant = null,
      helpfulVotes = null,
      sourceSnapshotId = null,
      capturedAt = nowIso(),
    }) {
      const row = {
        id: generateId(),
        listing_id: listingId,
        external_review_id: externalReviewId,
        rating,
        title,
        body,
        review_date: reviewDate,
        verified_purchase: verifiedPurchase === null ? null : verifiedPurchase ? 1 : 0,
        variant,
        helpful_votes: helpfulVotes,
        source_snapshot_id: sourceSnapshotId,
        captured_at: capturedAt,
        created_at: nowIso(),
      };
      db.prepare(
        `INSERT INTO reviews
           (id, listing_id, external_review_id, rating, title, body, review_date, verified_purchase, variant, helpful_votes, source_snapshot_id, captured_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        row.id,
        row.listing_id,
        row.external_review_id,
        row.rating,
        row.title,
        row.body,
        row.review_date,
        row.verified_purchase,
        row.variant,
        row.helpful_votes,
        row.source_snapshot_id,
        row.captured_at,
        row.created_at
      );
      return row;
    },

    getReview(id) {
      return db.prepare('SELECT * FROM reviews WHERE id = ?').get(id) ?? null;
    },

    createFinding({
      listingId = null,
      canonicalProductId = null,
      findingType,
      claim,
      importance = null,
      confidence = null,
      method = null,
      evidenceIds = [],
    }) {
      const row = {
        id: generateId(),
        listing_id: listingId,
        canonical_product_id: canonicalProductId,
        finding_type: findingType,
        claim,
        importance,
        confidence,
        method,
        created_at: nowIso(),
      };
      db.prepare(
        `INSERT INTO findings
           (id, listing_id, canonical_product_id, finding_type, claim, importance, confidence, method, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        row.id,
        row.listing_id,
        row.canonical_product_id,
        row.finding_type,
        row.claim,
        row.importance,
        row.confidence,
        row.method,
        row.created_at
      );

      const linkStmt = db.prepare(
        'INSERT INTO finding_evidence (finding_id, evidence_id) VALUES (?, ?)'
      );
      for (const evidenceId of evidenceIds) {
        linkStmt.run(row.id, evidenceId);
      }

      return row;
    },

    getFindingEvidenceIds(findingId) {
      return db
        .prepare('SELECT evidence_id FROM finding_evidence WHERE finding_id = ?')
        .all(findingId)
        .map((r) => r.evidence_id);
    },

    createRecommendation({
      listingId = null,
      recommendedAction,
      reason = null,
      priority = null,
      confidence = null,
      expectedImpact = null,
      measurementSuggestion = null,
      status = 'proposed',
      findingIds = [],
    }) {
      const row = {
        id: generateId(),
        listing_id: listingId,
        recommended_action: recommendedAction,
        reason,
        priority,
        confidence,
        expected_impact: expectedImpact,
        measurement_suggestion: measurementSuggestion,
        status,
        created_at: nowIso(),
      };
      db.prepare(
        `INSERT INTO recommendations
           (id, listing_id, recommended_action, reason, priority, confidence, expected_impact, measurement_suggestion, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        row.id,
        row.listing_id,
        row.recommended_action,
        row.reason,
        row.priority,
        row.confidence,
        row.expected_impact,
        row.measurement_suggestion,
        row.status,
        row.created_at
      );

      const linkStmt = db.prepare(
        'INSERT INTO recommendation_findings (recommendation_id, finding_id) VALUES (?, ?)'
      );
      for (const findingId of findingIds) {
        linkStmt.run(row.id, findingId);
      }

      return row;
    },

    getRecommendationFindingIds(recommendationId) {
      return db
        .prepare('SELECT finding_id FROM recommendation_findings WHERE recommendation_id = ?')
        .all(recommendationId)
        .map((r) => r.finding_id);
    },

    startRun({ listingId = null, source = null }) {
      const row = {
        id: generateId(),
        listing_id: listingId,
        status: 'running',
        started_at: nowIso(),
        source,
        created_at: nowIso(),
      };
      db.prepare(
        `INSERT INTO sync_runs (id, listing_id, status, started_at, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(row.id, row.listing_id, row.status, row.started_at, row.source, row.created_at);
      return row;
    },

    finishRun({ runId, status, evidenceCount = null, reviewCount = null, provider = null, error = null }) {
      db.prepare(
        `UPDATE sync_runs
         SET status = ?, completed_at = ?, evidence_count = ?, review_count = ?, provider = ?, error = ?
         WHERE id = ?`
      ).run(status, nowIso(), evidenceCount, reviewCount, provider, error, runId);
      return this.getRun(runId);
    },

    getRun(id) {
      return db.prepare('SELECT * FROM sync_runs WHERE id = ?').get(id) ?? null;
    },

    createAnalysis({ listingId, snapshotId = null, analyzer, metrics, warnings = [], generatedAt = nowIso() }) {
      const row = {
        id: generateId(),
        listing_id: listingId,
        snapshot_id: snapshotId,
        analyzer,
        metrics_json: JSON.stringify(metrics),
        warnings_json: JSON.stringify(warnings),
        generated_at: generatedAt,
        created_at: nowIso(),
      };
      db.prepare(
        `INSERT INTO analyses (id, listing_id, snapshot_id, analyzer, metrics_json, warnings_json, generated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        row.id,
        row.listing_id,
        row.snapshot_id,
        row.analyzer,
        row.metrics_json,
        row.warnings_json,
        row.generated_at,
        row.created_at
      );
      return row;
    },

    getAnalysis(id) {
      return db.prepare('SELECT * FROM analyses WHERE id = ?').get(id) ?? null;
    },

    // generated_at is a millisecond ISO string; two analyses of one listing
    // can share it (batch re-analysis, a fast machine). rowid is the stable
    // tiebreaker — these rows are only ever inserted, never deleted, so it is
    // monotonic with insertion order and "newest first" stays total-ordered.
    getAnalysesByListing(listingId) {
      return db
        .prepare('SELECT * FROM analyses WHERE listing_id = ? ORDER BY generated_at DESC, rowid DESC')
        .all(listingId);
    },

    // Bound historical context by both persisted insertion order and
    // generation time. Later or backdated analyses must never leak into an
    // earlier saved report's interpretation.
    getAnalysesThroughAnalysis(analysisId) {
      return db.prepare(`SELECT a.* FROM analyses a JOIN analyses anchor ON anchor.id = ?
        WHERE a.listing_id = anchor.listing_id AND a.rowid <= anchor.rowid
          AND a.generated_at <= anchor.generated_at
        ORDER BY a.generated_at DESC, a.rowid DESC`).all(analysisId);
    },

    // The most recent analysis for a listing, or null. Used to pick the
    // baseline for the deterministic changeSince diff — it must be exactly
    // one, deterministically, even when generated_at values tie.
    getLatestAnalysisForListing(listingId) {
      return (
        db
          .prepare('SELECT * FROM analyses WHERE listing_id = ? ORDER BY generated_at DESC, rowid DESC LIMIT 1')
          .get(listingId) ?? null
      );
    },

    createReport({ listingId, analysisId = null, intelligenceMode = 'DETERMINISTIC_ONLY', reportModel, generatedAt = nowIso() }) {
      const row = {
        id: generateId(),
        listing_id: listingId,
        analysis_id: analysisId,
        intelligence_mode: intelligenceMode,
        report_json: JSON.stringify(reportModel),
        generated_at: generatedAt,
        created_at: nowIso(),
      };
      db.prepare(
        `INSERT INTO reports (id, listing_id, analysis_id, intelligence_mode, report_json, generated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        row.id,
        row.listing_id,
        row.analysis_id,
        row.intelligence_mode,
        row.report_json,
        row.generated_at,
        row.created_at
      );
      return row;
    },

    getReport(id) {
      return db.prepare('SELECT * FROM reports WHERE id = ?').get(id) ?? null;
    },

    getReportsByListing(listingId) {
      return db
        .prepare('SELECT * FROM reports WHERE listing_id = ? ORDER BY generated_at DESC, rowid DESC')
        .all(listingId);
    },
  };
}
