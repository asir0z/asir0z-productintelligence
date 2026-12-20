// Thin local-file adapters for LOCAL_OPERATIONAL_IMPORT. They only read a
// bounded file, parse ONE canonical layout per format, and hand canonical
// records to importOperationalEvidence() — no ingestion rules live here.
// Values are never evaluated: a cell such as "=1+1" stays a string and then
// fails the importer's type validation. No directory scanning, archives, or
// spreadsheet formats.
import { createHash } from 'node:crypto';
import { openSync, readSync, fstatSync, closeSync } from 'node:fs';
import { basename } from 'node:path';

export const DEFAULT_MAX_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MiB
export const DEFAULT_MAX_MAPPING_BYTES = 1024 * 1024; // 1 MiB

export const CSV_HEADERS = Object.freeze([
  'externalProductId',
  'periodStart',
  'periodEnd',
  'unitsSold',
  'returnUnits',
  'grossRevenueAmount',
  'grossRevenueCurrency',
]);
const CSV_REQUIRED_HEADERS = ['externalProductId', 'periodStart', 'periodEnd'];

export class OperationalFileError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const invalid = (message) => new OperationalFileError('INVALID_SOURCE_DATA', message);

// Reads at most maxBytes + 1 bytes, so an oversized file is rejected without
// ever being loaded whole into memory.
export function readBoundedFile(filePath, { maxBytes = DEFAULT_MAX_IMPORT_BYTES } = {}) {
  let fd;
  try {
    fd = openSync(filePath, 'r');
  } catch {
    throw invalid('file could not be opened');
  }
  try {
    if (!fstatSync(fd).isFile()) throw invalid('path is not a regular file');
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = readSync(fd, buffer, length, buffer.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length > maxBytes) throw invalid(`file exceeds the ${maxBytes}-byte import limit`);
    const bytes = buffer.subarray(0, length);
    return {
      text: bytes.toString('utf8').replace(/^﻿/, ''),
      fileName: basename(filePath),
      contentSha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } finally {
    closeSync(fd);
  }
}

export function formatFromPath(filePath) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.csv')) return 'csv';
  return null;
}

// Canonical JSON: a top-level array of observation objects.
export function parseOperationalJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalid('file is not valid JSON');
  }
  if (!Array.isArray(parsed)) throw invalid('JSON import must be a top-level array of observations');
  return { observations: parsed, recordRefs: parsed.map((_, i) => `index ${i}`) };
}

// Minimal RFC-4180 subset: comma separator, double-quoted fields with ""
// escapes (commas/newlines allowed inside quotes), LF or CRLF line endings.
export function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let fieldStarted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          const next = text[i + 1];
          if (next !== undefined && next !== ',' && next !== '\n' && next !== '\r') {
            throw invalid('malformed CSV: characters after a closing quote');
          }
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      if (fieldStarted) throw invalid('malformed CSV: quote inside an unquoted field');
      quoted = true;
      fieldStarted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      fieldStarted = false;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      fieldStarted = false;
    } else {
      field += ch;
      fieldStarted = true;
    }
  }
  if (quoted) throw invalid('malformed CSV: unterminated quoted field');
  if (fieldStarted || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Blank lines carry no record.
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

const INTEGER = /^\d+$/;
const DECIMAL = /^\d+(\.\d+)?$/;

function csvNumber(value, pattern) {
  if (value === '') return undefined; // empty cell = UNKNOWN, never zero
  // Non-numeric text (including formula-like "=...", "+...", "-...", "@...")
  // is passed through as a string so the importer rejects it by type.
  return pattern.test(value) ? Number(value) : value;
}

// Canonical CSV: exact header names (no fuzzy matching), each at most once.
export function parseOperationalCsv(text) {
  const rows = parseCsvRows(text);
  if (rows.length === 0) throw invalid('CSV file is empty');
  const header = rows[0];
  const seen = new Set();
  for (const name of header) {
    if (!CSV_HEADERS.includes(name)) throw invalid('CSV header contains an unsupported column');
    if (seen.has(name)) throw invalid('CSV header contains a duplicate column');
    seen.add(name);
  }
  for (const required of CSV_REQUIRED_HEADERS) {
    if (!seen.has(required)) throw new OperationalFileError('MISSING_REQUIRED_FIELD', `CSV header is missing ${required}`);
  }

  const observations = [];
  const recordRefs = [];
  rows.slice(1).forEach((cells, i) => {
    const rowNumber = i + 2; // 1-based, header is row 1
    if (cells.length !== header.length) throw invalid(`CSV row ${rowNumber} has ${cells.length} columns, expected ${header.length}`);
    const cell = Object.fromEntries(header.map((name, c) => [name, cells[c]]));
    const record = {
      externalProductId: cell.externalProductId,
      periodStart: cell.periodStart,
      periodEnd: cell.periodEnd,
    };
    const unitsSold = csvNumber(cell.unitsSold ?? '', INTEGER);
    const returnUnits = csvNumber(cell.returnUnits ?? '', INTEGER);
    if (unitsSold !== undefined) record.unitsSold = unitsSold;
    if (returnUnits !== undefined) record.returnUnits = returnUnits;
    const amount = csvNumber(cell.grossRevenueAmount ?? '', DECIMAL);
    const currency = cell.grossRevenueCurrency ?? '';
    if (amount !== undefined || currency !== '') {
      record.grossRevenue = { amount, currency: currency === '' ? undefined : currency };
    }
    observations.push(record);
    recordRefs.push(`row ${rowNumber}`);
  });
  return { observations, recordRefs };
}

// Identity mapping file: a flat JSON object { "<externalProductId>": "<ASIN>" }.
export function readIdentityMapping(filePath, { maxBytes = DEFAULT_MAX_MAPPING_BYTES } = {}) {
  const { text } = readBoundedFile(filePath, { maxBytes });
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalid('identity mapping file is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw invalid('identity mapping must be a JSON object of externalProductId -> listing external id');
  }
  const mapping = new Map();
  for (const [from, to] of Object.entries(parsed)) {
    if (typeof to !== 'string' || to === '') throw invalid('identity mapping values must be non-empty strings');
    mapping.set(from, to);
  }
  return mapping;
}
