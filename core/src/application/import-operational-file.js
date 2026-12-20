// Local file -> importOperationalEvidence(). Composes the thin file adapters
// (bounded read, canonical JSON/CSV parse, explicit identity mapping) with the
// single ingestion boundary; adds no ingestion rules of its own. Never throws
// for bad input: returns the same structured result as the importer.
import { initDb } from '../persistence/db.js';
import { createRepository } from '../persistence/repository.js';
import { bootstrapDefaultContext } from './bootstrap-context.js';
import { importOperationalEvidence } from './import-operational-evidence.js';
import {
  DEFAULT_MAX_IMPORT_BYTES,
  OperationalFileError,
  formatFromPath,
  parseOperationalCsv,
  parseOperationalJson,
  readBoundedFile,
  readIdentityMapping,
} from '../connectors/operational-import/operational-file.js';

function fileRejection(code, message, provenance) {
  return {
    status: 'REJECTED',
    error: code,
    errors: [{ code, message, recordIndex: null, recordRef: null, field: null }],
    telemetry: {
      recordsRead: 0,
      recordsValidated: 0,
      recordsImported: 0,
      recordsSkippedIdempotent: 0,
      recordsRejected: 0,
      recordsPlanned: 0,
      batchStatus: 'REJECTED',
      dryRun: false,
      providerCalls: 0,
    },
    provenance,
  };
}

export function importOperationalFile({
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
    parsed = resolvedFormat === 'json' ? parseOperationalJson(file.text) : parseOperationalCsv(file.text);
    mapping = readIdentityMapping(mappingPath);
  } catch (err) {
    if (err instanceof OperationalFileError) return fileRejection(err.code, err.message, provenance);
    return fileRejection('INVALID_SOURCE_DATA', 'source file could not be read', provenance);
  }

  const db = initDb(dbPath);
  try {
    const repo = createRepository(db);
    const { channelAccount } = bootstrapDefaultContext(db, repo);
    // externalProductId (SKU, variant id, ...) -> mapped listing external id
    // (ASIN) -> an existing listing. Nothing is resolved implicitly.
    const identityResolver = (externalProductId) => {
      if (!mapping.has(externalProductId)) return null;
      return repo.getListingByExternalId({ channelAccountId: channelAccount.id, externalId: mapping.get(externalProductId) });
    };
    return importOperationalEvidence(parsed, {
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
