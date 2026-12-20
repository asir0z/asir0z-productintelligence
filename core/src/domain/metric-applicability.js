// Metric applicability: REGISTERED != APPLICABLE.
//
// Core metrics (no evidenceFamily in the registry) apply to every product
// analysis; when they cannot be computed they are UNAVAILABLE with a reason.
// Optional first-party families (operational_sales, storefront_funnel) apply
// only when the listing has evidence of that family. Without it they are NOT
// APPLICABLE and are omitted — never counted as missing, never listed as
// unavailable — so registering a new family cannot make unrelated reports
// look less complete.
//
// Three states stay distinct:
//   observed zero  AVAILABLE, value 0
//   unknown        UNAVAILABLE + reason (family applicable, value not derivable)
//   not applicable omitted (no evidence of the family)
//
// The rule reads the metric itself: optional-family analyzers cite EVERY row
// of their family in every state (the same invariant REUSE staleness relies
// on), so a family metric citing no evidence means no family evidence exists.
// Applying it to stored metrics normalizes analyses persisted before this rule.
import { getMetricDefinition } from './metric-registry.js';

export function isMetricApplicable(metric) {
  const family = getMetricDefinition(metric?.key)?.evidenceFamily;
  if (!family) return true;
  return Array.isArray(metric.evidenceIds) && metric.evidenceIds.length > 0;
}

export function applicableMetrics(metrics) {
  return (metrics ?? []).filter(isMetricApplicable);
}
