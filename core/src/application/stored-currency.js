// Read-time currency canonicalization for persisted analyses.
//
// Analyses persisted before c179a94 carry the actor's display symbol as the
// currency of their price metrics ({"amount":29.9,"currency":"$"}); analyses
// after it carry the ISO code ("USD"). Read side by side, the history
// surfaces (analysis-diff, metric-history, history-analyzer) would report the
// same price as a currency change. This resolves a stored symbol through the
// listing's storefront exactly as the normalizer now does — in memory only.
// The persisted analysis rows, and the evidence rows' raw/normalized values,
// are never rewritten. A unit that cannot be resolved without guessing is
// left exactly as stored, so a genuine mismatch stays visible.

import { marketplaceForUrl } from '../connectors/amazon/amazon-input.js';
import { normalizeCurrencyCode } from '../connectors/amazon/currency.js';

// The storefront a listing's prices were observed on: its canonical URL, then
// the identity's marketplace hint. Null when neither names one.
export function listingCurrencyMarketplace({ canonicalUrl = null, marketplace = null } = {}) {
  return marketplaceForUrl(canonicalUrl) ?? (marketplace && marketplace !== 'UNKNOWN' ? marketplace : null);
}

export function canonicalizeMetricCurrencies(metrics, marketplace) {
  if (!Array.isArray(metrics)) return metrics;
  return metrics.map((metric) => {
    const stored = metric?.value?.currency;
    if (typeof stored !== 'string') return metric;
    const iso = normalizeCurrencyCode(stored, marketplace);
    if (!iso || iso === stored) return metric;
    return {
      ...metric,
      value: { ...metric.value, currency: iso },
      ...(metric.unit === stored ? { unit: iso } : {}),
    };
  });
}

// A persisted analysis row ({ ..., metrics_json }) with its metrics'
// currencies canonicalized; the same row object when nothing changes.
export function withCanonicalStoredCurrency(row, marketplace) {
  if (!row || typeof row.metrics_json !== 'string') return row;
  let metrics;
  try {
    metrics = JSON.parse(row.metrics_json);
  } catch {
    return row;
  }
  const canonical = canonicalizeMetricCurrencies(metrics, marketplace);
  if (canonical.every((m, i) => m === metrics[i])) return row;
  return { ...row, metrics_json: JSON.stringify(canonical) };
}
