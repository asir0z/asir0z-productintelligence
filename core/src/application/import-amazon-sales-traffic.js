// Amazon Sales & Traffic document -> canonical evidence, through the SAME
// import boundaries as local first-party files (importOperationalEvidence,
// importStorefrontFunnelEvidence). No network, no auth, no SQL here: the
// normalizer maps provider semantics to canonical records, this function
// resolves identity explicitly and persists both families in ONE
// transaction (all-or-nothing per report document).
//
// Raw provider documents are never persisted; each evidence row carries safe
// provenance (report/document ids, document SHA-256, marketplace, opaque
// account reference, child ASIN, fetch time).
import { createRepository } from '../persistence/repository.js';
import { normalizeAmazonSalesAndTrafficReport, AMAZON_PROVIDER } from '../connectors/amazon-sp-api/sales-traffic-normalizer.js';
import { importOperationalEvidence, emptyTelemetry } from './import-operational-evidence.js';
import { importStorefrontFunnelEvidence } from './import-storefront-funnel-evidence.js';

// Existing evidence source_type vocabulary (schema CHECK): an official
// provider API is 'official_api'.
export const PROVIDER_SOURCE_TYPE = 'official_api';
const SOURCE_METHOD = `${AMAZON_PROVIDER}:sales-traffic-normalizer-v1`;

// Explicit identity: "<marketplaceId>:<childAsin>" -> listing external id.
// Nothing is resolved implicitly — not the same ASIN in another marketplace,
// not a seller SKU, not a parent ASIN.
export function createExplicitAmazonIdentityResolver({ repo, channelAccountId, mapping }) {
  const map = mapping instanceof Map ? mapping : new Map(Object.entries(mapping ?? {}));
  return ({ marketplaceId, childAsin }) => {
    const externalId = map.get(`${marketplaceId}:${childAsin}`);
    if (!externalId) return null;
    return repo.getListingByExternalId({ channelAccountId, externalId });
  };
}

function rejection(errors, provenance) {
  return {
    status: 'REJECTED',
    error: errors[0]?.code ?? 'INVALID_PROVIDER_RESPONSE',
    errors,
    telemetry: { operational: emptyTelemetry(0), funnel: emptyTelemetry(0), providerCalls: 0 },
    provenance,
  };
}

// metadata: { accountRef, marketplaceId, reportId, reportDocumentId,
// documentSha256, fetchedAt }. identityResolver({ marketplaceId, childAsin })
// -> listing | null.
export function importAmazonSalesAndTraffic(document, metadata, { db, repo = db ? createRepository(db) : null, identityResolver } = {}) {
  if (!db || !repo) throw new Error('importAmazonSalesAndTraffic requires a database handle (db)');
  if (typeof identityResolver !== 'function') throw new Error('importAmazonSalesAndTraffic requires an identityResolver');
  const provenance = {
    provider: AMAZON_PROVIDER,
    reportId: metadata?.reportId ?? null,
    reportDocumentId: metadata?.reportDocumentId ?? null,
    documentSha256: metadata?.documentSha256 ?? null,
    marketplaceId: metadata?.marketplaceId ?? null,
    fetchedAt: metadata?.fetchedAt ?? null,
  };

  const normalized = normalizeAmazonSalesAndTrafficReport(document, metadata);
  if (!normalized.ok) return rejection(normalized.errors, provenance);

  // Resolve every supported row before anything is persisted.
  const listings = new Map();
  const unmapped = [];
  for (const { childAsin, rowRef } of normalized.rows) {
    let listing = null;
    try {
      listing = identityResolver({ marketplaceId: normalized.marketplaceId, childAsin });
    } catch {
      listing = null;
    }
    if (listing?.id) listings.set(childAsin, listing);
    else unmapped.push({ code: 'IDENTITY_UNMAPPED', message: '(marketplaceId, childAsin) has no explicit mapping to a known listing', rowRef, field: 'childAsin' });
  }
  if (unmapped.length > 0) return rejection(unmapped, provenance);

  const shared = {
    db,
    repo,
    identityResolver: (childAsin) => listings.get(childAsin) ?? null,
    source: normalized.source,
    sourceType: PROVIDER_SOURCE_TYPE,
    sourceReference: normalized.sourceReference,
    sourceMethod: SOURCE_METHOD,
    contentSha256: provenance.documentSha256,
    format: 'amazon-sales-traffic-json',
    importedAt: provenance.fetchedAt ?? undefined,
    recordProvenance: normalized.provenance,
    externalTransaction: true,
  };
  const recordRefs = normalized.rows.map((r) => r.rowRef);

  db.exec('BEGIN IMMEDIATE;');
  try {
    const operational = importOperationalEvidence({ observations: normalized.operational, recordRefs }, shared);
    if (operational.status !== 'SUCCESS') {
      db.exec('ROLLBACK;');
      return { ...rejection(operational.errors, provenance), telemetry: { operational: operational.telemetry, funnel: emptyTelemetry(0), providerCalls: 0 } };
    }
    const funnel = importStorefrontFunnelEvidence({ observations: normalized.funnel, recordRefs }, shared);
    if (funnel.status !== 'SUCCESS') {
      db.exec('ROLLBACK;');
      return { ...rejection(funnel.errors, provenance), telemetry: { operational: operational.telemetry, funnel: funnel.telemetry, providerCalls: 0 } };
    }
    db.exec('COMMIT;');
    const imported = operational.telemetry.recordsImported + funnel.telemetry.recordsImported;
    return {
      status: 'SUCCESS',
      error: null,
      errors: [],
      batchStatus: imported > 0 ? 'IMPORTED' : 'NOOP',
      period: normalized.period,
      telemetry: { operational: operational.telemetry, funnel: funnel.telemetry, providerCalls: 0 },
      provenance,
    };
  } catch {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // already rolled back
    }
    return rejection([{ code: 'TRANSACTION_FAILED', message: 'the report could not be persisted; nothing was imported', rowRef: null, field: null }], provenance);
  }
}
