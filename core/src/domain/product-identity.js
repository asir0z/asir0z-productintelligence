// Canonicalizes a connector-specific identity (e.g. Amazon's { asin }) into
// the marketplace-independent ProductIdentity shape the analysis/report
// layer works with. Connectors keep their own native field (asin, etsy
// listing id, ...) — this is the one place that translates it to
// `externalId` so nothing above the connector boundary needs to know the
// native field name.
export function toProductIdentity(connectorIdentity, { externalIdKey = 'asin' } = {}) {
  if (!connectorIdentity || typeof connectorIdentity !== 'object') {
    throw new Error('toProductIdentity requires a connector identity object');
  }
  const externalId = connectorIdentity[externalIdKey];
  if (typeof externalId !== 'string' || externalId === '') {
    throw new Error(`toProductIdentity: connector identity has no usable "${externalIdKey}"`);
  }
  return {
    platform: connectorIdentity.platform,
    externalId,
    canonicalUrl: connectorIdentity.canonicalUrl ?? null,
    marketplace: connectorIdentity.marketplace ?? 'UNKNOWN',
    originalInput: connectorIdentity.originalInput ?? null,
  };
}
