// Recomposes a ComparisonResult (comparison-analyzer.js) in the requested
// locale purely from each dimension's own already-persisted structured
// fields (dim.values[] — state/scalarValue/unit per subject, PLUS each
// subject's real product label, never a raw listing id). comparison-
// analyzer.js is never touched, never re-run, never parsed — this only
// reads what it already computed. EN: returns the input completely
// unchanged (byte parity, same object references).
import { t, unitLabel, normalizeLocale } from './report-i18n.js';

// Falls back to the English value already on the object when no
// translation is registered for this dimension key — so an unrecognized/
// future dimension degrades to English rather than leaking a raw i18n key.
function localizedOrFallback(key, fallback, locale) {
  const val = t(locale, key);
  return val === key ? fallback : val;
}

function localizeValueList(dim, locale) {
  return dim.values
    .map((p) =>
      p.state === 'AVAILABLE'
        ? `${p.label}=${p.scalarValue}${p.unit ? ` ${unitLabel(locale, p.unit)}` : ''}`
        : `${p.label}=${t(locale, 'comparison.value.unavailable')}`
    )
    .join('; ');
}

// Reads dim.comparability rather than re-deriving comparable/mismatched from
// dim.values — a prior version recomputed it here independently of
// compareOneDimension (comparison-analyzer.js) and drifted out of sync with
// it (missing-currency subjects rendered as if directly comparable in a
// localized report even though leaderSubjectId/gap were already correctly
// null). Reading the already-computed field makes that class of drift
// impossible: there is exactly one place that decides comparability.
function localizeObservation(dim, locale, dimensionLabel) {
  if (dim.state === 'UNAVAILABLE') {
    return t(locale, 'comparison.observation.unavailable', { dimensionLabel });
  }
  const valueList = localizeValueList(dim, locale);

  if (dim.comparability === 'MISSING_UNITS') {
    return t(locale, 'comparison.observation.missingUnits', { dimensionLabel, valueList });
  }
  if (dim.comparability === 'MISMATCHED_UNITS') {
    const withScalar = dim.values.filter((p) => typeof p.scalarValue === 'number');
    const units = new Set(withScalar.map((p) => p.unit).filter(Boolean));
    return t(locale, 'comparison.observation.mismatchedUnits', { dimensionLabel, units: [...units].join(', ') });
  }
  if (dim.comparability === 'COMPARABLE') {
    const suffix = dim.state === 'PARTIAL' ? t(locale, 'comparison.observation.partialMultiple') : '';
    return t(locale, 'comparison.observation.values', { dimensionLabel, valueList, suffix });
  }
  const suffix = dim.state === 'PARTIAL' ? t(locale, 'comparison.observation.partialSingle') : '';
  return t(locale, 'comparison.observation.values', { dimensionLabel, valueList, suffix });
}

export function localizeComparisonDimension(dim, locale) {
  if (!dim || normalizeLocale(locale) === 'en') return dim;
  const dimensionLabel = localizedOrFallback(`comparison.dimension.${dim.key}`, dim.label, locale);
  return {
    ...dim,
    label: dimensionLabel,
    observation: localizeObservation(dim, locale, dimensionLabel),
    implication: dim.implication === null ? null : localizedOrFallback(`comparison.implication.${dim.key}`, dim.implication, locale),
  };
}

export function localizeComparisonResult(comparison, locale) {
  if (!comparison || normalizeLocale(locale) === 'en') return comparison;
  return { ...comparison, dimensions: comparison.dimensions.map((dim) => localizeComparisonDimension(dim, locale)) };
}
