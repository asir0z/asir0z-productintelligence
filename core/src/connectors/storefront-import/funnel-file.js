// Thin local-file adapter for LOCAL_FUNNEL_IMPORT: one canonical CSV layout
// over the shared bounded-read / CSV tokenizer of the operational adapter.
// No ingestion rules live here; values are never evaluated (a cell such as
// "=1+1" stays a string and fails count validation in the importer).
import { OperationalFileError, parseCsvRows } from '../operational-import/operational-file.js';

export const FUNNEL_CSV_HEADERS = Object.freeze([
  'externalProductId',
  'periodStart',
  'periodEnd',
  'measurementDefinition',
  'impressions',
  'sessions',
  'productViews',
  'addToCart',
  'checkoutStarts',
  'purchases',
]);
const FUNNEL_CSV_REQUIRED_HEADERS = ['externalProductId', 'periodStart', 'periodEnd'];
const COUNT_COLUMNS = ['impressions', 'sessions', 'productViews', 'addToCart', 'checkoutStarts', 'purchases'];
const INTEGER = /^\d+$/;

const invalid = (message) => new OperationalFileError('INVALID_SOURCE_DATA', message);

// Canonical CSV: exact header names (no fuzzy matching), each at most once.
// An empty cell is UNKNOWN and is left out of the record — never zero.
export function parseFunnelCsv(text) {
  const rows = parseCsvRows(text);
  if (rows.length === 0) throw invalid('CSV file is empty');
  const header = rows[0];
  const seen = new Set();
  for (const name of header) {
    if (!FUNNEL_CSV_HEADERS.includes(name)) throw invalid('CSV header contains an unsupported column');
    if (seen.has(name)) throw invalid('CSV header contains a duplicate column');
    seen.add(name);
  }
  for (const required of FUNNEL_CSV_REQUIRED_HEADERS) {
    if (!seen.has(required)) throw new OperationalFileError('MISSING_REQUIRED_FIELD', `CSV header is missing ${required}`);
  }

  const observations = [];
  const recordRefs = [];
  rows.slice(1).forEach((cells, i) => {
    const rowNumber = i + 2; // 1-based, header is row 1
    if (cells.length !== header.length) throw invalid(`CSV row ${rowNumber} has ${cells.length} columns, expected ${header.length}`);
    const cell = Object.fromEntries(header.map((name, c) => [name, cells[c]]));
    const record = { externalProductId: cell.externalProductId, periodStart: cell.periodStart, periodEnd: cell.periodEnd };
    if (cell.measurementDefinition) record.measurementDefinition = cell.measurementDefinition;
    for (const column of COUNT_COLUMNS) {
      const value = cell[column] ?? '';
      if (value === '') continue;
      record[column] = INTEGER.test(value) ? Number(value) : value;
    }
    observations.push(record);
    recordRefs.push(`row ${rowNumber}`);
  });
  return { observations, recordRefs };
}
