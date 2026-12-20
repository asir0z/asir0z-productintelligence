// Recomposes a Finding's claim in the requested locale from the structured
// data it cites — never by parsing or machine-translating the English
// `claim` string. Shared by report-export.js (TXT/HTML export) and the live
// HTTP API's response localization (server.js), so both surfaces agree on
// what Turkish a given finding_type produces — one source of truth, no
// drift between the two rendering paths.
//
// EN: returns finding.claim verbatim — byte parity with pre-i18n output.
// TR: recomposes from the metric the finding_type is known to cite (via
// `metrics`), or — for Voice-of-Customer findings — the CustomerTheme it
// cites (via `customerThemes`, matched by evidenceId). Falls back to the
// English claim for an unrecognized finding_type or missing citation, so a
// new/未知 finding type degrades gracefully instead of rendering blank.
//
// theme/summary are source-captured text (whatever the acquisition source
// reported — like a customer quote), never machine-translated: only the
// surrounding frame ("Recurring customer complaint theme ... quoted review
// fragments") localizes. See report-i18n.js's finding.recurring_* keys.
import { t, enumLabel, localizeReason, normalizeLocale } from './report-i18n.js';

function metricByKey(metrics, key) {
  return metrics?.find((m) => m && m.key === key) ?? null;
}

function pctNum(share) {
  return typeof share === 'number' ? Math.round(share * 100) : null;
}

export function localizeFindingClaim(finding, { metrics = [], customerThemes = [] } = {}, locale) {
  const claim = finding.claim ?? '';
  if (normalizeLocale(locale) === 'en') return claim;

  const type = finding.finding_type ?? finding.findingType ?? '';
  const m = (k) => metricByKey(metrics, k)?.value ?? null;

  if (type === 'sparse_data_warning') {
    const dc = m('data_completeness');
    if (dc) {
      return t(locale, 'finding.sparse_data_warning', {
        present: (dc.present ?? []).length,
        expected: (dc.present ?? []).length + (dc.missing ?? []).length,
        missing: (dc.missing ?? []).join(', ') || '—',
      });
    }
  } else if (type === 'sparse_review_volume_warning') {
    const rv = m('review_volume');
    if (rv) return t(locale, 'finding.sparse_review_volume_warning', { count: rv.count });
  } else if (type === 'weak_customer_satisfaction') {
    const cs = m('customer_satisfaction');
    if (cs) {
      return t(locale, 'finding.weak_customer_satisfaction', {
        tier: enumLabel(locale, 'tier', cs.tier),
        pos: pctNum(cs.satisfiedShare),
        neg: pctNum(cs.dissatisfiedShare),
      });
    }
  } else if (type === 'notable_discount') {
    const d = m('discount_relation');
    if (d) return t(locale, 'finding.notable_discount', { pct: d.discountPct, price: d.price, listPrice: d.listPrice, currency: d.currency ?? '' });
  } else if (type === 'rating_review_count_inconsistency') {
    const rc = m('rating_review_consistency');
    if (rc) return t(locale, 'finding.rating_review_count_inconsistency', { reason: localizeReason(locale, rc.reason) });
  } else if (type === 'recurring_customer_complaint' || type === 'recurring_customer_praise') {
    const evidenceIds = finding.evidence_ids ?? finding.evidenceIds ?? [];
    const theme = customerThemes.find((th) => evidenceIds.includes(th.evidenceId));
    if (theme) {
      const key = type === 'recurring_customer_complaint' ? 'finding.recurring_customer_complaint' : 'finding.recurring_customer_praise';
      return t(locale, key, { theme: theme.theme, quoteCount: theme.quoteCount, summaryPart: theme.summary ? `: ${theme.summary}` : '' });
    }
  }

  return claim;
}
