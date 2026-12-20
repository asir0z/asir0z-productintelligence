// Application service: read the persisted analysis history for one listing and
// return a deterministic change comparison (latest vs. the one before it).
//
// This is a pure READ over already-persisted `analyses` rows — it never
// acquires, never calls Apify/AI, and never writes. It composes with, but does
// not modify, the identify -> acquire -> normalize -> persist -> analyze ->
// report pipeline: run that (via runAmazonReport / report-amazon) as many times
// as you like, then ask this what changed.

import { initDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';
import { compareAnalyses } from '../analysis/history-analyzer.js';
import { listingCurrencyMarketplace, withCanonicalStoredCurrency } from './stored-currency.js';

function hydrate(row) {
  if (!row) return null;
  let metrics = [];
  try {
    metrics = JSON.parse(row.metrics_json ?? '[]');
  } catch {
    metrics = [];
  }
  return { analysisId: row.id, generatedAt: row.generated_at, analyzer: row.analyzer, metrics };
}

/**
 * @param {{ listingId:string, dbPath?:string, db?:object }} params
 *   Pass an open `db` to reuse a caller's connection (it will NOT be closed
 *   here); otherwise a `dbPath` (or the default) is opened and closed.
 * @returns comparison object from compareAnalyses, plus `listingId` and
 *   `analysisCount`. `baseline` is null when fewer than two analyses exist.
 */
export function compareProductHistory({ listingId, dbPath, db } = {}) {
  if (!listingId) {
    throw new Error('compareProductHistory requires a listingId');
  }

  const ownDb = !db;
  const database = db ?? initDb(dbPath);
  try {
    const repo = createRepository(database);
    // newest-first (see repository.js); price currencies resolved through the
    // listing's storefront, in memory only (stored-currency.js).
    const marketplace = listingCurrencyMarketplace({ canonicalUrl: repo.getListing(listingId)?.canonical_url });
    const rows = repo.getAnalysesByListing(listingId).map((row) => withCanonicalStoredCurrency(row, marketplace));
    const current = hydrate(rows[0]);
    const previous = hydrate(rows[1]);

    if (!current) {
      return {
        listingId,
        analysisCount: 0,
        analyzer: 'history-v1',
        baseline: null,
        current: null,
        changes: [],
        findings: [],
        warnings: [],
        summary: {
          comparedMetricCount: 0,
          materialChangeCount: 0,
          favorableCount: 0,
          unfavorableCount: 0,
          note: 'no analyses persisted for this listing yet',
        },
      };
    }

    return {
      listingId,
      analysisCount: rows.length,
      ...compareAnalyses({ current, previous }),
    };
  } finally {
    if (ownDb) database.close();
  }
}
