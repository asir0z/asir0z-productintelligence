// LOCAL_OPERATIONAL_IMPORT application boundary — the ONE ingestion entry
// point for seller operational evidence. File parsers and the CLI only adapt
// into importOperationalEvidence(); every ingestion rule (validation,
// identity resolution, idempotency, conflict, overlap, currency series,
// atomicity) lives here. Persists `operational_sales` rows into the existing
// evidence store; it never writes metrics, analyses, or decisions — those are
// derived later by the existing deterministic analysis.
//
// Grain: PRODUCT_PERIOD (one product, one half-open period [start, end)).
// Not ORDER, CUSTOMER, SESSION, or EXPERIMENT_UNIT.
import { createRepository } from '../persistence/repository.js';
import { validateOperationalSalesObservation } from '../domain/operational-evidence.js';
import { nowIso } from '../domain/ids.js';
import { importTransaction } from './import-transaction.js';

export const IMPORT_ERROR_CODES = Object.freeze([
  'INVALID_SOURCE_DATA',
  'MISSING_REQUIRED_FIELD',
  'UNMAPPED_PRODUCT_IDENTITY',
  'CURRENCY_MISMATCH',
  'OVERLAPPING_PERIOD',
  'CONFLICTING_OBSERVATION',
  'TRANSACTION_FAILED',
]);

const SOURCE_TYPE = 'manual_import';
export const SOURCE_LABEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RECORD_FIELDS = ['externalProductId', 'periodStart', 'periodEnd', 'unitsSold', 'returnUnits', 'grossRevenue'];
const OPERATIONAL_MEASURES = ['unitsSold', 'returnUnits', 'grossRevenue'];
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const CURRENCY_CODE = /^[A-Z]{3}$/;

export class ImportRecordError extends Error {
  constructor(code, message, field = null) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

function recordError(code, message, field) {
  throw new ImportRecordError(code, message, field);
}

// Date-only values are UTC midnight. Output is always a full ISO UTC string,
// so the same period written two ways has one identity.
export function normalizeInstant(value, field) {
  if (value === undefined || value === null || value === '') {
    recordError('MISSING_REQUIRED_FIELD', `${field} is required`, field);
  }
  if (typeof value !== 'string' || !(DATE_ONLY.test(value) || DATE_TIME.test(value))) {
    recordError('INVALID_SOURCE_DATA', `${field} must be an ISO-8601 date or date-time`, field);
  }
  const ms = Date.parse(DATE_ONLY.test(value) ? `${value}T00:00:00.000Z` : value);
  if (!Number.isFinite(ms)) recordError('INVALID_SOURCE_DATA', `${field} is not a valid date`, field);
  return new Date(ms).toISOString();
}

// Missing = UNKNOWN (kept absent, never coerced to zero); 0 = observed zero.
function normalizeCount(value, field) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    recordError('INVALID_SOURCE_DATA', `${field} must be a non-negative integer`, field);
  }
  return value;
}

function normalizeGrossRevenue(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    recordError('INVALID_SOURCE_DATA', 'grossRevenue must be an object { amount, currency }', 'grossRevenue');
  }
  const extra = Object.keys(value).filter((k) => k !== 'amount' && k !== 'currency');
  if (extra.length > 0) recordError('INVALID_SOURCE_DATA', 'grossRevenue has unsupported fields', 'grossRevenue');
  if (value.amount === undefined || value.amount === null) {
    recordError('MISSING_REQUIRED_FIELD', 'grossRevenue.amount is required when grossRevenue is present', 'grossRevenue.amount');
  }
  if (typeof value.amount !== 'number' || !Number.isFinite(value.amount) || value.amount < 0) {
    recordError('INVALID_SOURCE_DATA', 'grossRevenue.amount must be a non-negative number', 'grossRevenue.amount');
  }
  // No implicit currency, no FX conversion.
  if (value.currency === undefined || value.currency === null || value.currency === '') {
    recordError('MISSING_REQUIRED_FIELD', 'grossRevenue.currency is required', 'grossRevenue.currency');
  }
  if (typeof value.currency !== 'string' || !CURRENCY_CODE.test(value.currency)) {
    recordError('INVALID_SOURCE_DATA', 'grossRevenue.currency must be an ISO-4217 code such as USD', 'grossRevenue.currency');
  }
  return { amount: value.amount, currency: value.currency };
}

// One canonical record -> OperationalSalesObservation. Throws ImportRecordError
// whose message never echoes the record's values.
export function normalizeOperationalRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    recordError('INVALID_SOURCE_DATA', 'record must be an object', null);
  }
  const unknown = Object.keys(record).filter((k) => !RECORD_FIELDS.includes(k));
  if (unknown.length > 0) {
    recordError('INVALID_SOURCE_DATA', `unsupported field(s): ${unknown.length} not in the canonical schema`, null);
  }
  const { externalProductId } = record;
  if (externalProductId === undefined || externalProductId === null || externalProductId === '') {
    recordError('MISSING_REQUIRED_FIELD', 'externalProductId is required', 'externalProductId');
  }
  if (typeof externalProductId !== 'string' || externalProductId.trim() !== externalProductId || externalProductId.length > 128) {
    recordError('INVALID_SOURCE_DATA', 'externalProductId must be a trimmed string of at most 128 characters', 'externalProductId');
  }

  const observation = {
    externalProductId,
    periodStart: normalizeInstant(record.periodStart, 'periodStart'),
    periodEnd: normalizeInstant(record.periodEnd, 'periodEnd'),
  };
  if (Date.parse(observation.periodStart) >= Date.parse(observation.periodEnd)) {
    recordError('INVALID_SOURCE_DATA', 'periodStart must strictly precede periodEnd', 'periodEnd');
  }
  const unitsSold = normalizeCount(record.unitsSold, 'unitsSold');
  const returnUnits = normalizeCount(record.returnUnits, 'returnUnits');
  const grossRevenue = normalizeGrossRevenue(record.grossRevenue);
  if (unitsSold === undefined && returnUnits === undefined && grossRevenue === undefined) {
    recordError('MISSING_REQUIRED_FIELD', 'at least one of unitsSold, returnUnits, grossRevenue is required', null);
  }
  if (unitsSold !== undefined) observation.unitsSold = unitsSold;
  if (returnUnits !== undefined) observation.returnUnits = returnUnits;
  if (grossRevenue !== undefined) observation.grossRevenue = grossRevenue;

  try {
    validateOperationalSalesObservation(observation);
  } catch {
    recordError('INVALID_SOURCE_DATA', 'observation violates the operational sales contract', null);
  }
  return observation;
}

// Semantic values compared for idempotency. Absent stays absent, so a
// missing returnUnits never equals returnUnits = 0.
function semanticValue(obs) {
  return JSON.stringify({
    unitsSold: obs.unitsSold ?? null,
    hasUnitsSold: obs.unitsSold !== undefined,
    returnUnits: obs.returnUnits ?? null,
    hasReturnUnits: obs.returnUnits !== undefined,
    grossRevenue: obs.grossRevenue ? { amount: obs.grossRevenue.amount, currency: obs.grossRevenue.currency } : null,
  });
}

function overlaps(a, b) {
  return Date.parse(a.periodStart) < Date.parse(b.periodEnd) && Date.parse(b.periodStart) < Date.parse(a.periodEnd);
}

function samePeriod(a, b) {
  return Date.parse(a.periodStart) === Date.parse(b.periodStart) && Date.parse(a.periodEnd) === Date.parse(b.periodEnd);
}

// Opt-in revision policy, shared by the canonical import boundaries and free
// of provider assumptions: the caller (a provider adapter that knows when its
// data is provisional) decides the window. { revisableFrom } lets a changed
// value supersede a stored observation whose period starts at or after that
// instant. null (the default, and the rule for local file imports) keeps
// stored observations immutable: a changed value is CONFLICTING_OBSERVATION.
export function resolveRevisionPolicy(policy) {
  if (policy === undefined || policy === null) return null;
  if (typeof policy !== 'object' || Array.isArray(policy)) {
    throw new Error('revisionPolicy must be null or { revisableFrom }');
  }
  try {
    return { revisableFrom: normalizeInstant(policy.revisableFrom, 'revisableFrom') };
  } catch {
    throw new Error('revisionPolicy.revisableFrom must be an ISO-8601 date or date-time');
  }
}

export function isRevisable(policy, observation) {
  return policy !== null && Date.parse(observation.periodStart) >= Date.parse(policy.revisableFrom);
}

// A revision may change a measure (including to an observed 0) or add one,
// but never turn an observed measure into UNKNOWN: absence is not a retraction.
export function dropsObservedMeasure(previous, next, measures) {
  return measures.some((m) => previous[m] !== undefined && next[m] === undefined);
}

export const DROPPED_MEASURE_MESSAGE = 'a revision cannot replace an observed measure with unknown; send the observed value (0 when zero)';

export function operationalSourceReference(source) {
  return `local-import:${source}`;
}

export function emptyTelemetry(recordsRead = 0) {
  return {
    recordsRead,
    recordsValidated: 0,
    recordsImported: 0,
    recordsSkippedIdempotent: 0,
    recordsRejected: 0,
    recordsPlanned: 0,
    // Planned writes that supersede a stored observation (revision policy).
    recordsSuperseded: 0,
    batchStatus: 'REJECTED',
    dryRun: false,
    // Local ingestion is never acquisition.
    providerCalls: 0,
  };
}

export function rejected(telemetry, errors, provenance) {
  telemetry.batchStatus = 'REJECTED';
  telemetry.recordsImported = 0;
  telemetry.recordsPlanned = 0;
  telemetry.recordsSuperseded = 0;
  return { status: 'REJECTED', error: errors[0]?.code ?? 'INVALID_SOURCE_DATA', errors, telemetry, provenance };
}

// input: { observations: object[], recordRefs?: string[] } — recordRefs (from
// a file parser, e.g. "row 3") are parallel to observations.
// identityResolver(externalProductId) -> listing row | null. The importer
// never assumes externalProductId is itself a canonical listing identity.
export function importOperationalEvidence(input, {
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
  revisionPolicy = null,
} = {}) {
  const provenance = { source: source ?? null, sourceFile, contentSha256, format, importedAt };
  const batchError = (message) => rejected(
    emptyTelemetry(Array.isArray(input?.observations) ? input.observations.length : 0),
    [{ code: 'INVALID_SOURCE_DATA', message, recordIndex: null, recordRef: null, field: null }],
    provenance
  );

  if (!db || !repo) throw new Error('importOperationalEvidence requires a database handle (db)');
  if (typeof identityResolver !== 'function') throw new Error('importOperationalEvidence requires an identityResolver');
  const policy = resolveRevisionPolicy(revisionPolicy);
  if (typeof source !== 'string' || !SOURCE_LABEL_PATTERN.test(source)) {
    return batchError('source label must be 1-64 characters of letters, digits, ".", "_" or "-"');
  }
  if (!input || !Array.isArray(input.observations)) {
    return batchError('input must contain an observations array');
  }
  if (input.observations.length === 0) {
    return batchError('input contains no records');
  }

  const sourceReference = sourceReferenceOverride ?? operationalSourceReference(source);
  const telemetry = emptyTelemetry(input.observations.length);
  telemetry.dryRun = Boolean(dryRun);
  const errors = [];
  const rejectedIndexes = new Set();
  const refOf = (i) => input.recordRefs?.[i] ?? `record ${i}`;
  const fail = (i, code, message, field = null) => {
    errors.push({ code, message, recordIndex: i, recordRef: refOf(i), field });
    rejectedIndexes.add(i);
  };

  // 1. Per-record normalization + identity resolution.
  const accepted = [];
  input.observations.forEach((raw, i) => {
    let observation;
    try {
      observation = normalizeOperationalRecord(raw);
    } catch (err) {
      if (err instanceof ImportRecordError) return fail(i, err.code, err.message, err.field);
      return fail(i, 'INVALID_SOURCE_DATA', 'record could not be normalized');
    }
    let listing = null;
    try {
      listing = identityResolver(observation.externalProductId);
    } catch {
      listing = null;
    }
    if (!listing?.id) {
      return fail(i, 'UNMAPPED_PRODUCT_IDENTITY', 'externalProductId has no mapping to a known product listing', 'externalProductId');
    }
    accepted.push({ index: i, listingId: listing.id, observation });
  });

  // 2-4 run inside one IMMEDIATE transaction: checks read the same state the
  // writes commit against, and any failure persists nothing from the batch.
  const tx = importTransaction(db, externalTransaction);
  tx.begin();
  let committed = false;
  try {
    const storedCache = new Map();
    const storedFor = (listingId) => {
      if (!storedCache.has(listingId)) {
        storedCache.set(listingId, repo
          .getEvidenceByListing(listingId, { evidenceType: 'operational_sales' })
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

    // 2. Idempotency / conflict / overlap / revision against the CURRENT
    //    stored rows of THIS source and within the batch. Identity: source +
    //    externalProductId + period. Only a stored row can be superseded; two
    //    different values inside one batch are always a conflict.
    const toWrite = [];
    for (const item of accepted) {
      const { observation: obs } = item;
      const sameProduct = (other) => other.externalProductId === obs.externalProductId;
      const stored = storedFor(item.listingId).filter((s) => sameProduct(s.observation));
      const earlier = toWrite.filter((w) => w.listingId === item.listingId && sameProduct(w.observation)).map((w) => w.observation);

      let duplicate = false;
      let supersedesEvidenceId = null;
      let problem = null;
      for (const { id, observation: other } of stored) {
        if (samePeriod(other, obs)) {
          if (semanticValue(other) === semanticValue(obs)) duplicate = true;
          else if (!isRevisable(policy, obs)) problem = ['CONFLICTING_OBSERVATION', 'an observation for the same source, product, and period already exists with different values'];
          else if (dropsObservedMeasure(other, obs, OPERATIONAL_MEASURES)) problem = ['CONFLICTING_OBSERVATION', DROPPED_MEASURE_MESSAGE];
          else supersedesEvidenceId = id;
        } else if (overlaps(other, obs)) {
          problem = ['OVERLAPPING_PERIOD', 'period overlaps another observation for the same source and product'];
        }
        if (problem) break;
      }
      for (const other of problem ? [] : earlier) {
        if (samePeriod(other, obs)) {
          if (semanticValue(other) === semanticValue(obs)) duplicate = true;
          else problem = ['CONFLICTING_OBSERVATION', 'an observation for the same source, product, and period already exists with different values'];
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

    // 3. One currency per (listing, source) revenue series — a series that
    //    would need two currencies is rejected at ingestion, never summed.
    for (const item of toWrite) {
      const currency = item.observation.grossRevenue?.currency;
      if (!currency) continue;
      const seriesCurrencies = new Set([
        ...storedFor(item.listingId).map((s) => s.observation.grossRevenue?.currency).filter(Boolean),
        ...toWrite.filter((w) => w.listingId === item.listingId).map((w) => w.observation.grossRevenue?.currency).filter(Boolean),
      ]);
      if (seriesCurrencies.size > 1) {
        fail(item.index, 'CURRENCY_MISMATCH', 'gross revenue currency differs from other observations in this source series', 'grossRevenue.currency');
      }
    }

    telemetry.recordsRejected = rejectedIndexes.size;
    telemetry.recordsValidated = telemetry.recordsRead - rejectedIndexes.size;
    if (errors.length > 0) {
      tx.rollback();
      errors.sort((a, b) => a.recordIndex - b.recordIndex);
      return rejected(telemetry, errors, provenance);
    }

    // 4. Persist (or, in a dry run, only plan).
    telemetry.recordsPlanned = toWrite.length;
    telemetry.recordsSuperseded = toWrite.filter((w) => w.supersedesEvidenceId).length;
    if (!dryRun) {
      for (const item of toWrite) {
        repo.recordEvidence({
          listingId: item.listingId,
          supersedesEvidenceId: item.supersedesEvidenceId,
          evidenceType: 'operational_sales',
          sourceType,
          sourceMethod: sourceMethod ?? `local-operational-import-v1:${format}`,
          sourceReference,
          rawValue: JSON.stringify({
            recordRef: refOf(item.index),
            sourceFile,
            contentSha256,
            externalProductId: item.observation.externalProductId,
            canonicalListingId: item.listingId,
            ...(recordProvenance?.[item.index] ?? {}),
          }),
          normalizedValue: JSON.stringify(item.observation),
          sensitivity: 'BUSINESS_INTERNAL',
          // Capture (import) time, not the observation period.
          capturedAt: importedAt,
        });
        telemetry.recordsImported++;
      }
      tx.commit();
      committed = true;
    } else {
      tx.rollback();
      committed = true;
    }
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
