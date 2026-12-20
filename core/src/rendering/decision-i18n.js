// Recomposes a DecisionOutput (decision-analyzer.js) in the requested
// locale, dispatching on each DecisionItem's messageKey — a stable tag
// decision-analyzer.js attaches at construction time identifying which of
// its templates produced that item's context/opportunity, since (unlike
// comparison dimensions) that information isn't otherwise recoverable
// purely from the item's own observation/context/opportunity strings.
// decision-analyzer.js itself is never touched, never re-run; English
// output is the item exactly as returned today (byte parity).
import { t, enumLabel, normalizeLocale, localizeDecisionPhrase } from './report-i18n.js';
import { localizeFindingClaim } from './finding-i18n.js';
import { trajectoryRationale } from './report-export.js';

function localizedOrFallback(key, fallback, locale) {
  const val = t(locale, key);
  return val === key ? fallback : val;
}

// All three "recurring complaint" branches (complaint_disadvantage/
// complaint_no_comparison/complaint_no_advantage) share one observation
// source: a recurring_customer_complaint Finding's claim. finding_type is
// fixed by construction (complaintItems only ever maps over findings of
// that exact type — decision-analyzer.js) so it needs no messageParams.
const COMPLAINT_MESSAGE_KEYS = new Set(['complaint_disadvantage', 'complaint_no_comparison', 'complaint_no_advantage']);

function localizeObservation(item, reportModel, locale) {
  const p = item.messageParams ?? {};
  if (item.messageKey === 'weak_satisfaction') {
    return t(locale, 'decision.weakSatisfaction.observation', {
      tier: enumLabel(locale, 'tier', p.tier),
      satisfiedPct: p.satisfiedPct,
      dissatisfiedPct: p.dissatisfiedPct,
    });
  }
  if (item.messageKey === 'temporal_only' && p.ratingTrajectory) {
    return trajectoryRationale(p.ratingTrajectory, locale);
  }
  if (COMPLAINT_MESSAGE_KEYS.has(item.messageKey)) {
    return localizeFindingClaim(
      { finding_type: 'recurring_customer_complaint', claim: item.observation, evidence_ids: item.evidenceIds },
      { metrics: reportModel.metrics, customerThemes: reportModel.customerThemes },
      locale
    );
  }
  return item.observation;
}

function localizeTemporalSignal(item, locale) {
  if (item.temporalSignal === null) return null;
  const p = item.messageParams ?? {};
  return p.ratingTrajectory ? trajectoryRationale(p.ratingTrajectory, locale) : item.temporalSignal;
}

function localizeContextAndOpportunity(item, locale) {
  const p = item.messageParams ?? {};
  switch (item.messageKey) {
    case 'complaint_disadvantage': {
      const dimensionLabel = localizedOrFallback(`comparison.dimension.${p.dimensionKey}`, p.dimensionLabel, locale);
      return {
        context: t(locale, 'decision.disadvantage.context', { dimensionLabel, leaderLabel: p.leaderLabel, gap: p.gap }),
        opportunity: t(locale, 'decision.disadvantage.opportunity', { dimensionLabel }),
      };
    }
    case 'complaint_no_comparison':
      return { context: item.context, opportunity: t(locale, 'decision.noComparison.opportunity') };
    case 'complaint_no_advantage':
      return { context: t(locale, 'decision.noAdvantage.context'), opportunity: t(locale, 'decision.noAdvantage.opportunity') };
    case 'weak_satisfaction':
      return { context: item.context, opportunity: t(locale, 'decision.weakSatisfaction.opportunity') };
    case 'temporal_only':
      return { context: item.context, opportunity: t(locale, 'decision.temporalOnly.opportunity') };
    default:
      return { context: item.context, opportunity: item.opportunity };
  }
}

export function localizeDecisionItem(item, { reportModel = {} } = {}, locale) {
  if (!item || normalizeLocale(locale) === 'en') return item;
  const { context, opportunity } = localizeContextAndOpportunity(item, locale);
  return {
    ...item,
    observation: localizeObservation(item, reportModel, locale),
    context,
    temporalSignal: localizeTemporalSignal(item, locale),
    opportunity,
    missingEvidence: item.missingEvidence.map((s) => localizeDecisionPhrase(locale, s)),
    nextBestInformation: item.nextBestInformation.map((s) => localizeDecisionPhrase(locale, s)),
  };
}

export function localizeDecisionOutput(decisionOutput, { reportModel = {} } = {}, locale) {
  if (!decisionOutput || normalizeLocale(locale) === 'en') return decisionOutput;
  return {
    ...decisionOutput,
    items: decisionOutput.items.map((item) => localizeDecisionItem(item, { reportModel }, locale)),
    missingEvidence: decisionOutput.missingEvidence.map((s) => localizeDecisionPhrase(locale, s)),
    nextBestInformation: decisionOutput.nextBestInformation.map((s) => localizeDecisionPhrase(locale, s)),
  };
}
