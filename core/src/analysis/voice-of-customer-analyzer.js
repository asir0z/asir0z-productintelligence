// Deterministic (non-AI) Voice-of-Customer analysis over `customer_review_theme`
// evidence rows (see connectors/amazon/amazon-normalizer.js). Produces the
// OBSERVED tier only: CustomerTheme objects (evidence-cited, unmodified from
// what the source actor reported) plus a coverage Metric and threshold-based
// Findings for recurring, well-supported themes. No interpretation, no
// invented causation — matches deterministic-analyzer.js's philosophy
// exactly, just over a different evidence_type.
//
// A theme counts as "recurring" only once it has at least
// MIN_QUOTES_FOR_FINDING quoted review fragments — a theme mentioned once
// isn't yet a pattern, and the threshold is a plain integer, never fitted.
import { createMetric } from '../domain/metric.js';
import { createFindingDraft } from '../domain/finding.js';
import { createCustomerTheme, CUSTOMER_THEME_SENTIMENTS } from '../domain/customer-theme.js';

export const VOC_ANALYZER_ID = 'voice-of-customer-v1';
const MIN_QUOTES_FOR_FINDING = 2;

function parseNormalizedValue(row) {
  if (!row) return null;
  try {
    return JSON.parse(row.normalized_value ?? 'null');
  } catch {
    return null;
  }
}

function themeCoverageMetric(themes) {
  if (themes.length === 0) {
    return createMetric({
      key: 'customer_theme_coverage',
      label: 'Customer review theme coverage',
      state: 'UNAVAILABLE',
      reason: 'no customer_review_theme evidence captured',
    });
  }
  const bySentiment = { positive: 0, negative: 0, mixed: 0, neutral: 0, unknown: 0 };
  let quotedThemeCount = 0;
  for (const theme of themes) {
    bySentiment[theme.sentiment ?? 'unknown'] = (bySentiment[theme.sentiment ?? 'unknown'] ?? 0) + 1;
    if (theme.quoteCount > 0) quotedThemeCount += 1;
  }
  return createMetric({
    key: 'customer_theme_coverage',
    label: 'Customer review theme coverage',
    state: 'AVAILABLE',
    value: { themeCount: themes.length, quotedThemeCount, bySentiment },
    method: 'voice-of-customer-v1: count + sentiment split of source-clustered review themes; observation only',
    evidenceIds: themes.map((t) => t.evidenceId),
  });
}

function recurringThemeFindings(themes) {
  const findings = [];
  for (const theme of themes) {
    if (theme.quoteCount < MIN_QUOTES_FOR_FINDING) continue;
    if (theme.sentiment === 'negative') {
      findings.push(
        createFindingDraft({
          findingType: 'recurring_customer_complaint',
          claim: `Recurring customer complaint theme "${theme.theme}" (${theme.quoteCount} quoted review fragments)${theme.summary ? `: ${theme.summary}` : ''}.`,
          importance: 'HIGH',
          method: `${VOC_ANALYZER_ID}:theme_quote_threshold(>=${MIN_QUOTES_FOR_FINDING})`,
          evidenceIds: [theme.evidenceId],
        })
      );
    } else if (theme.sentiment === 'positive') {
      findings.push(
        createFindingDraft({
          findingType: 'recurring_customer_praise',
          claim: `Recurring customer praise theme "${theme.theme}" (${theme.quoteCount} quoted review fragments)${theme.summary ? `: ${theme.summary}` : ''}.`,
          importance: 'LOW',
          method: `${VOC_ANALYZER_ID}:theme_quote_threshold(>=${MIN_QUOTES_FOR_FINDING})`,
          evidenceIds: [theme.evidenceId],
        })
      );
    }
  }
  return findings;
}

// evidenceRows: the Evidence rows produced by this acquisition (already
// persisted, each carries a real id) — mirrors analyzeListingSnapshot's
// contract in deterministic-analyzer.js.
export function analyzeCustomerThemes({ evidence: evidenceRows }) {
  if (!Array.isArray(evidenceRows)) {
    throw new Error('analyzeCustomerThemes requires an evidence array');
  }
  const themeRows = evidenceRows.filter((row) => row.evidence_type === 'customer_review_theme');
  const themes = themeRows.map((row) => {
    const value = parseNormalizedValue(row) ?? {};
    // Source drift guard: an unrecognized sentiment string is treated as
    // unknown (null), never guessed into one of the known buckets and never
    // allowed to crash this analyzer for one row.
    const sentiment = CUSTOMER_THEME_SENTIMENTS.includes(value.sentiment) ? value.sentiment : null;
    return createCustomerTheme({
      theme: typeof value.theme === 'string' && value.theme !== '' ? value.theme : row.id,
      sentiment,
      summary: typeof value.summary === 'string' ? value.summary : null,
      quotes: Array.isArray(value.quotes) ? value.quotes.filter((q) => typeof q === 'string') : [],
      evidenceId: row.id,
    });
  });

  const metric = themeCoverageMetric(themes);
  const findings = recurringThemeFindings(themes);

  return { themes, metric, findings };
}
