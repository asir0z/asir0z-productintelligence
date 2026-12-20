// LOCAL_FUNNEL_IMPORT application boundary — the ONE ingestion entry point
// for storefront funnel evidence. File parsers and the CLI only adapt into
// importStorefrontFunnelEvidence(); validation, identity resolution,
// idempotency, conflict, overlap, series semantics, and atomicity live here.
// Persists `storefront_funnel` rows (BUSINESS_INTERNAL) into the existing
// evidence store; never writes metrics, analyses, or decisions.
//
// Grain: PRODUCT_PERIOD_FUNNEL (see domain/storefront-funnel.js). Shares the
// result/telemetry contract and strict period parsing with the operational
// importer.
import { createRepository } from '../persistence/repository.js';
import { nowIso } from '../domain/ids.js';
import { importTransaction } from './import-transaction.js';
import {
  FUNNEL_MEASURES,
  STOREFRONT_FUNNEL_EVIDENCE_TYPE,
  STOREFRONT_FUNNEL_SENSITIVITY,
  StorefrontFunnelError,
  createStorefrontFunnelObservation,
  funnelSeriesKey,
} from '../domain/storefront-funnel.js';
import {
  DROPPED_MEASURE_MESSAGE,
  ImportRecordError,
  SOURCE_LABEL_PATTERN,
  dropsObservedMeasure,
  emptyTelemetry,
  isRevisable,
  normalizeInstant,
  rejected,
  resolveRevisionPolicy,
} from './import-operational-evidence.js';

// Operational codes plus one funnel series rule.
export const FUNNEL_IMPORT_ERROR_CODES = Object.freeze([
  'INVALID_SOURCE_DATA',
  'MISSING_REQUIRED_FIELD',
  'UNMAPPED_PRODUCT_IDENTITY',
  'INCOMPATIBLE_SOURCE_SEMANTICS',
  'OVERLAPPING_PERIOD',
  'CONFLICTING_OBSERVATION',
  'TRANSACTION_FAILED',
]);

const SOURCE_TYPE = 'manual_import';
const RECORD_FIELDS = new Set(['externalProductId', 'periodStart', 'periodEnd', 'measurementDefinition', ...FUNNEL_MEASURES]);

export function funnelSourceReference(source) {
  return `local-import:${source}`;
}

function recordError(code, message, field = null) {
  throw new ImportRecordError(code, message, field);
}

// One canonical record -> the external product id plus a funnel record still
// lacking its canonical product (resolved separately). Throws
// ImportRecordError whose message never echoes the record's values.
export function normalizeFunnelRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) recordError('INVALID_SOURCE_DATA', 'record must be an object');
  const unknown = Object.keys(record).filter((k) => !RECORD_FIELDS.has(k));
  if (unknown.length > 0) recordError('INVALID_SOURCE_DATA', `unsupported field(s): ${unknown.length} not in the canonical funnel schema`);
  const { externalProductId } = record;
  if (externalProductId === undefined || externalProductId === null || externalProductId === '') {
    recordError('MISSING_REQUIRED_FIELD', 'externalProductId is required', 'externalProductId');
  }
  if (typeof externalProductId !== 'string' || externalProductId.trim() !== externalProductId || externalProductId.length > 128) {
    recordError('INVALID_SOURCE_DATA', 'externalProductId must be a trimmed string of at most 128 characters', 'externalProductId');
  }
  const fields = {
    periodStart: normalizeInstant(record.periodStart, 'periodStart'),
    periodEnd: normalizeInstant(record.periodEnd, 'periodEnd'),
  };
  if (record.measurementDefinition !== undefined) fields.measurementDefinition = record.measurementDefinition;
  for (const measure of FUNNEL_MEASURES) {
    if (record[measure] !== undefined) fields[measure] = record[measure];
  }
  return { externalProductId, fields };
}

function toObservation(fields, { canonicalProductId, source }) {
  try {
    return createStorefrontFunnelObservation({ ...fields, canonicalProductId, source });
  } catch (err) {
    if (err instanceof StorefrontFunnelError) recordError(err.code, err.message, err.field);
    throw err;
  }
}

// Absent stays absent: a missing measure never equals an observed 0.
function semanticValue(obs) {
  return JSON.stringify(FUNNEL_MEASURES.map((m) => (obs[m] === undefined ? null : [obs[m]])));
}

const samePeriod = (a, b) => Date.parse(a.periodStart) === Date.parse(b.periodStart) && Date.parse(a.periodEnd) === Date.parse(b.periodEnd);
const overlaps = (a, b) => Date.parse(a.periodStart) < Date.parse(b.periodEnd) && Date.parse(b.periodStart) < Date.parse(a.periodEnd);

// input: { observations: object[], recordRefs?: string[] }
// identityResolver(externalProductId) -> listing row | null. Never assumes the
// external id (SKU, variant, analytics product id) is a listing identity.
export function importStorefrontFunnelEvidence(input, {
  db,
  repo = db ? createRepository(db) : null,
  identityResolver,
  source,
  sourceFile = null,
  contentSha256 = null,
  format = 'in-memory',
  dryRun = false,
  importedAt = nowIso(),
  // Provider adapters (e.g. Amazon SP-API) persist through this same
  // boundary with their own source identity and per-record provenance.
  sourceType = SOURCE_TYPE,
  sourceReference: sourceReferenceOverride = null,
  sourceMethod = null,
  recordProvenance = null,
  externalTransaction = false,
  // See resolveRevisionPolicy: null keeps stored observations immutable.
  revisionPolicy = null,
} = {}) {
  const provenance = { source: source ?? null, sourceFile, contentSha256, format, importedAt };
  const batchError = (message) => rejected(
    emptyTelemetry(Array.isArray(input?.observations) ? input.observations.length : 0),
    [{ code: 'INVALID_SOURCE_DATA', message, recordIndex: null, recordRef: null, field: null }],
    provenance
  );

  if (!db || !repo) throw new Error('importStorefrontFunnelEvidence requires a database handle (db)');
  if (typeof identityResolver !== 'function') throw new Error('importStorefrontFunnelEvidence requires an identityResolver');
  const policy = resolveRevisionPolicy(revisionPolicy);
  if (typeof source !== 'string' || !SOURCE_LABEL_PATTERN.test(source)) {
    return batchError('source label must be 1-64 characters of letters, digits, ".", "_" or "-"');
  }
  if (!input || !Array.isArray(input.observations)) return batchError('input must contain an observations array');
  if (input.observations.length === 0) return batchError('input contains no records');

  const sourceReference = sourceReferenceOverride ?? funnelSourceReference(source);
  const telemetry = emptyTelemetry(input.observations.length);
  telemetry.dryRun = Boolean(dryRun);
  const errors = [];
  const rejectedIndexes = new Set();
  const refOf = (i) => input.recordRefs?.[i] ?? `record ${i}`;
  const fail = (i, code, message, field = null) => {
    errors.push({ code, message, recordIndex: i, recordRef: refOf(i), field });
    rejectedIndexes.add(i);
  };

  // 1. Per-record normalization, identity resolution, canonical contract.
  const accepted = [];
  input.observations.forEach((raw, i) => {
    try {
      const { externalProductId, fields } = normalizeFunnelRecord(raw);
      let listing = null;
      try {
        listing = identityResolver(externalProductId);
      } catch {
        listing = null;
      }
      if (!listing?.id) {
        return fail(i, 'UNMAPPED_PRODUCT_IDENTITY', 'externalProductId has no mapping to a known product listing', 'externalProductId');
      }
      accepted.push({ index: i, externalProductId, listingId: listing.id, observation: toObservation(fields, { canonicalProductId: listing.id, source }) });
    } catch (err) {
      if (err instanceof ImportRecordError) return fail(i, err.code, err.message, err.field);
      return fail(i, 'INVALID_SOURCE_DATA', 'record could not be normalized');
    }
  });

  // 2-4 inside one IMMEDIATE transaction: any failure persists nothing.
  const tx = importTransaction(db, externalTransaction);
  tx.begin();
  let committed = false;
  try {
    const storedCache = new Map();
    // Stored observations of THIS source for a listing (all definitions).
    const storedFor = (listingId) => {
      if (!storedCache.has(listingId)) {
        storedCache.set(listingId, repo
          .getEvidenceByListing(listingId, { evidenceType: STOREFRONT_FUNNEL_EVIDENCE_TYPE })
          .filter((row) => row.source_type === sourceType && row.source_reference === sourceReference)
          .map((row) => {
            try {
              return { id: row.id, observation: JSON.parse(row.normalized_value) };
            } catch {
              return null;
            }
          })
          .filter(Boolean));
      }
      return storedCache.get(listingId);
    };

    // 2. Series semantics, idempotency, conflict, overlap, revision against
    //    the CURRENT stored rows and the batch. Observation identity: source +
    //    canonical product + measurementDefinition + period. Only a stored
    //    row can be superseded; two values inside one batch always conflict.
    const conflict = ['CONFLICTING_OBSERVATION', 'an observation for the same source, product, definition, and period already exists with different values'];
    const toWrite = [];
    for (const item of accepted) {
      const obs = item.observation;
      const sameListing = (w) => w.listingId === item.listingId;
      const stored = storedFor(item.listingId);
      const earlier = toWrite.filter(sameListing).map((w) => w.observation);

      // One source series per product carries ONE measurement definition:
      // counts under different definitions are never stitched together.
      if ([...stored.map((s) => s.observation), ...earlier].some((o) => funnelSeriesKey(o) !== funnelSeriesKey(obs))) {
        fail(item.index, 'INCOMPATIBLE_SOURCE_SEMANTICS', 'measurementDefinition differs from other observations of this source and product', 'measurementDefinition');
        continue;
      }
      let duplicate = false;
      let supersedesEvidenceId = null;
      let problem = null;
      for (const { id, observation: other } of stored) {
        if (samePeriod(other, obs)) {
          if (semanticValue(other) === semanticValue(obs)) duplicate = true;
          else if (!isRevisable(policy, obs)) problem = conflict;
          else if (dropsObservedMeasure(other, obs, FUNNEL_MEASURES)) problem = ['CONFLICTING_OBSERVATION', DROPPED_MEASURE_MESSAGE];
          else supersedesEvidenceId = id;
        } else if (overlaps(other, obs)) {
          problem = ['OVERLAPPING_PERIOD', 'period overlaps another observation for the same source and product'];
        }
        if (problem) break;
      }
      for (const other of problem ? [] : earlier) {
        if (samePeriod(other, obs)) {
          if (semanticValue(other) === semanticValue(obs)) duplicate = true;
          else problem = conflict;
        } else if (overlaps(other, obs)) {
          problem = ['OVERLAPPING_PERIOD', 'period overlaps another observation for the same source and product'];
        }
        if (problem) break;
      }
      if (problem) {
        fail(item.index, problem[0], problem[1], 'periodStart');
        continue;
      }
      if (duplicate) {
        telemetry.recordsSkippedIdempotent++;
        continue;
      }
      toWrite.push({ ...item, supersedesEvidenceId });
    }

    telemetry.recordsRejected = rejectedIndexes.size;
    telemetry.recordsValidated = telemetry.recordsRead - rejectedIndexes.size;
    if (errors.length > 0) {
      tx.rollback();
      errors.sort((a, b) => a.recordIndex - b.recordIndex);
      return rejected(telemetry, errors, provenance);
    }

    // 3. Persist (or, in a dry run, only plan).
    telemetry.recordsPlanned = toWrite.length;
    telemetry.recordsSuperseded = toWrite.filter((w) => w.supersedesEvidenceId).length;
    if (!dryRun) {
      for (const item of toWrite) {
        repo.recordEvidence({
          listingId: item.listingId,
          supersedesEvidenceId: item.supersedesEvidenceId,
          evidenceType: STOREFRONT_FUNNEL_EVIDENCE_TYPE,
          sourceType,
          sourceMethod: sourceMethod ?? `local-funnel-import-v1:${format}`,
          sourceReference,
          rawValue: JSON.stringify({
            recordRef: refOf(item.index),
            sourceFile,
            contentSha256,
            externalProductId: item.externalProductId,
            canonicalListingId: item.listingId,
            ...(recordProvenance?.[item.index] ?? {}),
          }),
          normalizedValue: JSON.stringify(item.observation),
          sensitivity: STOREFRONT_FUNNEL_SENSITIVITY,
          // Capture (import) time, not the observation period.
          capturedAt: importedAt,
        });
        telemetry.recordsImported++;
      }
      tx.commit();
    } else {
      tx.rollback();
    }
    committed = true;
  } catch {
    if (!committed) {
      try {
        tx.rollback();
      } catch {
        // already rolled back
      }
    }
    telemetry.recordsImported = 0;
    return rejected(telemetry, [{
      code: 'TRANSACTION_FAILED',
      message: 'the batch could not be persisted; no records were imported',
      recordIndex: null,
      recordRef: null,
      field: null,
    }], provenance);
  }

  telemetry.batchStatus = telemetry.recordsPlanned > 0 ? 'IMPORTED' : 'NOOP';
  return { status: 'SUCCESS', error: null, errors: [], telemetry, provenance };
}
