// The primitive later reused by the pi TUI, machine CLI, Telegram, and n8n:
// input -> identify -> acquire -> normalize -> persist. No UI logic here.
//
// Idempotent per (channelAccountId, externalId): re-inspecting the same
// listing reuses its existing CanonicalProduct and Listing row, adding a new
// Snapshot/Evidence/SyncRun rather than duplicating the listing identity.
export async function inspectAmazonProduct({
  input,
  connector,
  repo,
  tenantId,
  storeId,
  channelAccountId,
  canonicalProductName,
  acquireOptions = {},
}) {
  const identity = connector.identify(input);
  const run = repo.startRun({ source: 'apify' });

  try {
    const existingListing = repo.getListingByExternalId({ channelAccountId, externalId: identity.asin });
    const canonicalProductId = existingListing
      ? existingListing.canonical_product_id
      : repo.createCanonicalProduct({ tenantId, name: canonicalProductName ?? identity.asin }).id;

    const { rawPayload, provenance } = await connector.acquire(input, acquireOptions);
    const normalized = connector.normalize(rawPayload, identity, {
      sourceReference: provenance?.sourceReference ?? null,
    });

    const listing = repo.upsertListing({
      channelAccountId,
      canonicalProductId,
      ...normalized.listing,
    });

    const snapshot = repo.createSnapshot({ listingId: listing.id, rawPayload: normalized.snapshot.rawPayload });

    const evidence = normalized.evidence.map((e) =>
      repo.recordEvidence({
        listingId: listing.id,
        snapshotId: snapshot.id,
        evidenceType: e.evidenceType,
        sourceType: e.sourceType,
        sourceMethod: e.sourceMethod,
        sourceReference: e.sourceReference,
        rawValue: JSON.stringify(e.rawValue),
        normalizedValue: JSON.stringify(e.normalizedValue),
        confidence: e.confidence,
        sensitivity: e.sensitivity,
      })
    );

    const reviews = normalized.reviews.map((r) => repo.recordReview({ listingId: listing.id, ...r }));

    const finishedRun = repo.finishRun({
      runId: run.id,
      status: 'completed',
      evidenceCount: evidence.length,
      reviewCount: reviews.length,
      provider: 'apify',
    });

    return { identity, listing, snapshot, evidence, reviews, run: finishedRun, provenance };
  } catch (err) {
    repo.finishRun({ runId: run.id, status: 'failed', error: err.message });
    throw err;
  }
}
