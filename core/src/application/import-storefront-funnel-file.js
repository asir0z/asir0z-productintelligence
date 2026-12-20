// Local file -> importStorefrontFunnelEvidence(). Composes the shared file
// adapters (bounded read, canonical JSON array, explicit identity mapping)
// and the funnel CSV layout with the single ingestion boundary; adds no
// ingestion rules. Never throws for bad input.
import { initDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';
import { bootstrapDefaultContext } from './bootstrap-context.js';
import { emptyTelemetry, rejected } from './import-operational-evidence.js';
import { importStorefrontFunnelEvidence } from './import-storefront-funnel-evidence.js';
import {
  DEFAULT_MAX_IMPORT_BYTES,
  OperationalFileError,
  formatFromPath,
  parseOperationalJson,
  readBoundedFile,
  readIdentityMapping,
} from '../connectors/operational-import/operational-file.js';
import { parseFunnelCsv } from '../connectors/storefront-import/funnel-file.js';

const fileRejection = (code, message, provenance) =>
  rejected(emptyTelemetry(0), [{ code, message, recordIndex: null, recordRef: null, field: null }], provenance);

export function importStorefrontFunnelFile({
  filePath,
  format = null,
  source,
  mappingPath,
  dbPath = undefined,
  dryRun = false,
  maxBytes = DEFAULT_MAX_IMPORT_BYTES,
}) {
  const resolvedFormat = format ?? formatFromPath(filePath ?? '');
  const provenance = { source: source ?? null, sourceFile: null, contentSha256: null, format: resolvedFormat, importedAt: null };
  if (resolvedFormat !== 'json' && resolvedFormat !== 'csv') {
    return fileRejection('INVALID_SOURCE_DATA', 'format must be json or csv', provenance);
  }
  if (!mappingPath) {
    return fileRejection('UNMAPPED_PRODUCT_IDENTITY', 'an explicit identity mapping file is required', provenance);
  }

  let file;
  let parsed;
  let mapping;
  try {
    file = readBoundedFile(filePath, { maxBytes });
    provenance.sourceFile = file.fileName;
    provenance.contentSha256 = file.contentSha256;
    // The canonical JSON layout (a top-level array of records) is shared.
    parsed = resolvedFormat === 'json' ? parseOperationalJson(file.text) : parseFunnelCsv(file.text);
    mapping = readIdentityMapping(mappingPath);
  } catch (err) {
    if (err instanceof OperationalFileError) return fileRejection(err.code, err.message, provenance);
    return fileRejection('INVALID_SOURCE_DATA', 'source file could not be read', provenance);
  }

  const db = initDb(dbPath);
  try {
    const repo = createRepository(db);
    const { channelAccount } = bootstrapDefaultContext(db, repo);
    const identityResolver = (externalProductId) => {
      if (!mapping.has(externalProductId)) return null;
      return repo.getListingByExternalId({ channelAccountId: channelAccount.id, externalId: mapping.get(externalProductId) });
    };
    return importStorefrontFunnelEvidence(parsed, {
      db,
      repo,
      identityResolver,
      source,
      sourceFile: file.fileName,
      contentSha256: file.contentSha256,
      format: resolvedFormat,
      dryRun,
    });
  } finally {
    db.close();
  }
}
