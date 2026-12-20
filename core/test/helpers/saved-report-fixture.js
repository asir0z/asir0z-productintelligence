import { initDb } from '../../src/persistence/db.js';
import { createRepository } from '../../src/persistence/repository.js';
import { bootstrapDefaultContext } from '../../src/application/bootstrap-context.js';
import { buildReportModel } from '../../src/domain/report-model.js';
import { diffAnalyses } from '../../src/analysis/analysis-diff.js';

// Seed persisted canonical work directly. No acquisition or provider even in setup.
// priceFor(i) / observedAtFor(i) vary the five analyses; observedAtFor adds a
// source_freshness metric (its absence is the legacy/unknown-time case).
export function seedSavedReports(dbPath, {
  sourceReference = 'fixture:/private/sample.json',
  sourceObservedAt = null,
  priceFor = (i) => 29.9 + i,
  observedAtFor = null,
} = {}) {
  const db = initDb(dbPath);
  const repo = createRepository(db);
  const { tenant, channelAccount } = bootstrapDefaultContext(db, repo);
  const product = repo.createCanonicalProduct({ tenantId: tenant.id, name: 'Saved mug' });
  const listing = repo.upsertListing({ channelAccountId: channelAccount.id, canonicalProductId: product.id,
    platform: 'amazon', externalId: 'B0SAVED001', title: 'Saved ceramic mug', canonicalUrl: 'https://www.amazon.com/dp/B0SAVED001' });
  const snapshot = repo.createSnapshot({ listingId: listing.id, rawPayload: {} });
  const evidence = repo.recordEvidence({ listingId: listing.id, snapshotId: snapshot.id,
    evidenceType: 'price', sourceType: 'manual_import', sourceReference, rawValue: '29.90', normalizedValue: '29.90', confidence: 1 });
  const finding = repo.createFinding({ listingId: listing.id, findingType: 'price_observation', claim: 'Saved price evidence', evidenceIds: [evidence.id] });
  const analyses = [], reports = [];
  for (let i = 0; i < 5; i++) {
    const generatedAt = `2020-01-0${i + 2}T00:00:00.000Z`;
    const metrics = [{ key: 'price_observation', label: 'Price', state: 'AVAILABLE', value: { amount: priceFor(i), currency: 'USD' }, unit: 'USD', evidenceIds: [evidence.id], confidence: 1, reason: null }];
    if (observedAtFor) {
      metrics.push({ key: 'source_freshness', label: 'Source freshness', state: 'AVAILABLE', value: { ageHours: 1, tier: 'fresh', observedAt: observedAtFor(i) }, evidenceIds: [], confidence: 1, reason: null });
    }
    const a = repo.createAnalysis({ listingId: listing.id, snapshotId: snapshot.id, analyzer: 'deterministic-v1', metrics, generatedAt });
    const previous = analyses.at(-1);
    const report = buildReportModel({ identity: { platform: 'amazon', externalId: listing.external_id, canonicalUrl: listing.canonical_url, marketplace: 'amazon.com' }, listing,
      analysisResult: { id: a.id, snapshotId: snapshot.id, analyzer: a.analyzer, metrics, warnings: [] },
      findings: [{ ...finding, evidence_ids: [evidence.id] }], generatedAt,
      sourceMeta: { provenance: { sourceReference, sourceObservedAt, runId: 'private-provider-id' }, intelligenceError: 'secret /private/token' },
      changeSince: previous ? { previousAnalysisId: previous.id, previousGeneratedAt: previous.generated_at,
        changes: diffAnalyses({ previous: { metrics: JSON.parse(previous.metrics_json) }, current: { metrics } }) } : null });
    analyses.push(a);
    reports.push(repo.createReport({ listingId: listing.id, analysisId: a.id, reportModel: report, generatedAt }));
  }
  db.close();
  return { listing, evidence, analyses, reports };
}


