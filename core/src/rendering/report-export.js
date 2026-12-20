// Turns a canonical /v1/amazon/history bundle (reportModel + history +
// metricHistory + ratingTrajectory + satisfactionDrivers, and metricAnomalies
// when present) into a shareable
// artifact — plain text or a print-ready HTML page. Pure formatting: it
// never re-runs analysis, never touches storage, never recomputes a metric.
// It consumes intelligence, it does not produce it.
//
// Evidence honesty is preserved: an UNAVAILABLE metric is rendered as
// "unavailable — <reason>", never a 0, and missing history/drivers say so
// plainly. Nothing internal leaks: no database paths, no fixture file
// paths, no tokens, no snapshot/analysis ids, no host addresses — the
// provenance is reduced to a coarse, safe label.
//
// Bilingual: every user-facing string here is localized through
// report-i18n.js (`locale: 'en' | 'tr'`). The EXPORTER owns all rendered
// prose — the trajectory/drivers/history/change lines are recomposed here
// from the structured data each object already carries, so the analysis
// layer stays language-neutral (English-by-default) and untouched. English
// output is byte-for-byte unchanged.

import { t, enumLabel, localizeReason, metricLabel, sourceLabel, unitLabel, normalizeLocale } from './report-i18n.js';
import { localizeFindingClaim } from './finding-i18n.js';
import { THRESHOLDS as ANOMALY_THRESHOLDS, validateMetricAnomalies } from '../analysis/metric-anomalies.js';

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function pctNum(share) {
  return typeof share === 'number' ? Math.round(share * 100) : null;
}

function pct(share) {
  return typeof share === 'number' ? `${Math.round(share * 100)}%` : '—';
}

function num(value) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '—';
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function parseEvidenceValue(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

function humanizeKey(key) {
  return String(key).replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function compactValue(value) {
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return value.map(compactValue).join(', ');
  if (isObject(value)) return Object.entries(value).map(([k, v]) => `${humanizeKey(k)}: ${compactValue(v)}`).join('; ');
  return String(value);
}

function evidenceTypeLabel(type, locale) {
  const key = `evidence.type.${type}`;
  const translated = t(locale, key);
  return translated === key ? humanizeKey(type) : translated;
}

function evidenceLines(ev, locale) {
  const type = ev.evidenceType ?? ev.type ?? 'evidence';
  const source = ev.sourceType ?? ev.source ?? t(locale, 'evidence.unknownSource');
  const value = parseEvidenceValue(ev.normalizedValue ?? ev.value ?? ev.rawValue);
  const observedAt = ev.capturedAt ?? ev.provenance?.sourceObservedAt;
  const lines = [];

  if ((type === 'price' || type === 'list_price') && isObject(value)) {
    lines.push(`${evidenceTypeLabel(type, locale)}: ${num(value.amount)} ${value.currency ?? ''}`.trim());
  } else if (type === 'rating') {
    lines.push(`${evidenceTypeLabel(type, locale)}: ${num(value)} ${t(locale, 'evidence.stars')}`);
  } else if (type === 'review_count') {
    lines.push(`${evidenceTypeLabel(type, locale)}: ${num(value)} ${t(locale, 'evidence.reviews')}`);
  } else if (type === 'answered_questions') {
    lines.push(`${evidenceTypeLabel(type, locale)}: ${num(value)}`);
  } else if (type === 'rating_distribution' && isObject(value?.stars)) {
    const stars = ['1', '2', '3', '4', '5'].map((star) => {
      const bucket = value.stars[star];
      const amount = typeof bucket?.share === 'number' ? `${round2(bucket.share * 100)}%`
        : bucket?.count !== null && bucket?.count !== undefined ? String(bucket.count) : '—';
      return `${star}★ ${amount}`;
    });
    lines.push(`${evidenceTypeLabel(type, locale)}: ${stars.join(' · ')}`);
  } else if (type === 'customer_review_theme' && isObject(value)) {
    lines.push(`${evidenceTypeLabel(type, locale)}: ${value.theme ?? '—'} · ${value.sentiment ?? '—'}`);
    if (value.summary) lines.push(`${t(locale, 'evidence.summary')}: ${value.summary}`);
    const quotes = Array.isArray(value.quotes) ? value.quotes : [];
    lines.push(`${t(locale, 'evidence.quoteCount')}: ${quotes.length}`);
    for (const quote of quotes) lines.push(`${t(locale, 'evidence.quote')}: "${quote}"`);
  } else {
    lines.push(`${evidenceTypeLabel(type, locale)}: ${compactValue(value)}`);
  }

  lines.push(`${t(locale, 'evidence.source')}: ${source}`);
  if (observedAt) lines.push(`${t(locale, 'evidence.observed')}: ${observedAt}`);
  return lines;
}

function cleanComposedPunctuation(value) {
  return String(value ?? '').replace(/([.!?])(?:[.!?])+$/, '$1');
}

// A coarse, non-identifying source label. Never emits the raw
// provenance.sourceReference (which can be a "fixture:/abs/path" or an
// "apify:run:<id>/dataset:<id>" string).
function safeSourceLabel(reportModel) {
  const provenance = reportModel?.sourceMetadata?.provenance;
  if (provenance?.sourceClass === 'fixture') return 'fixture capture (sample data)';
  if (provenance?.sourceClass === 'provider-backed') return 'saved provider-backed evidence';
  if (provenance?.sourceClass === 'unknown') return 'unknown / legacy provenance';
  const ref = typeof provenance?.sourceReference === 'string' ? provenance.sourceReference : '';
  if (provenance?.reused === true || ref.startsWith('apify:run:')) return 'reused marketplace capture';
  if (ref.startsWith('apify:actor:')) return 'fresh marketplace capture';
  if (ref.startsWith('fixture:')) return 'fixture capture (sample data)';
  return null;
}

// A canonical URL is only carried through if it is a plain https Amazon
// product URL — the exact shape amazon-input.js produces.
function safeCanonicalUrl(reportModel) {
  const url = reportModel?.identity?.canonicalUrl;
  if (typeof url !== 'string') return null;
  return /^https:\/\/(www\.)?amazon\.[a-z.]+\/dp\/[A-Z0-9]{10}$/.test(url) ? url : null;
}

function metricByKey(reportModel, key) {
  return reportModel.metrics?.find((m) => m && m.key === key) ?? null;
}

function formatMetricValue(metric, locale) {
  if (!metric) return '—';
  if (metric.state !== 'AVAILABLE') {
    return t(locale, 'value.unavailable', { reason: localizeReason(locale, metric.reason) ?? t(locale, 'value.noReason') });
  }
  const v = metric.value ?? {};
  const isEn = normalizeLocale(locale) === 'en';
  const cls = (group, value) => (isEn ? value : enumLabel(locale, group, value));
  switch (metric.key) {
    case 'price_observation':
      return `${num(v.amount)} ${v.currency ?? ''}`.trim();
    case 'discount_relation':
      return t(locale, 'value.discount', {
        pct: num(v.discountPct),
        price: num(v.price),
        listPrice: num(v.listPrice),
        currency: v.currency ?? '',
      }).replace(/ \)/g, ')');
    case 'price_list_price_coherence':
      return t(locale, 'value.coherence', {
        classification: cls('cls', v.classification),
        diff: num(v.difference),
        currency: v.currency ?? '',
      }).replace(/ \)/g, ')');
    case 'rating_quality':
      return t(locale, 'value.stars', { n: num(v.rating), tier: cls('tier', v.tier) });
    case 'review_volume':
      return t(locale, 'value.reviews', { n: num(v.count), tier: cls('tier', v.tier) });
    case 'answered_question_count':
      return t(locale, 'value.answered', { n: num(v.count) });
    case 'customer_satisfaction':
      return t(locale, 'value.satisfaction', {
        tier: cls('tier', v.tier),
        pos: pctNum(v.satisfiedShare) ?? '—',
        neg: pctNum(v.dissatisfiedShare) ?? '—',
        strength: cls('strength', v.evidenceStrength),
      });
    case 'rating_polarization':
      return t(locale, 'value.polarization', { shape: cls('shape', v.shape), score: num(v.score) });
    case 'rating_distribution_consistency':
      return t(locale, 'value.distConsistency', { classification: cls('cls', v.classification), dev: num(v.minimumDeviation) });
    case 'distribution_count_coverage':
      return t(locale, 'value.distCoverage', { classification: cls('cls', v.classification), diff: num(v.difference) });
    case 'data_completeness':
      return t(locale, 'value.dataCompleteness', { pct: typeof v.ratio === 'number' ? Math.round(v.ratio * 100) : '—' });
    case 'seller_availability':
      return String(v.sellerName ?? '—');
    case 'rating_review_consistency':
      return v.consistent === true
        ? t(locale, 'value.consistent')
        : v.reason
          ? t(locale, 'value.inconsistentWhy', { reason: localizeReason(locale, v.reason) })
          : t(locale, 'value.inconsistent');
    case 'source_freshness':
      return t(locale, 'value.freshness', { n: num(v.ageHours), tier: cls('fresh', v.tier) });
    case 'evidence_confidence':
      return t(locale, 'value.evidenceConfidence', { avg: num(v.averageConfidence), n: num(v.scoredCount) });
    case 'category_rank':
      return v.category && typeof v.rank === 'number' ? `#${num(v.rank)} (${v.category})` : '—';
    default: {
      const parts = Object.entries(v)
        .filter(([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value))
        .map(([k, value]) => `${k}: ${value}`);
      return parts.length ? parts.join(', ') : JSON.stringify(v);
    }
  }
}

// [finding_type] <claim>. Claim recomposition (EN passthrough / TR from
// structured data) is shared with the live-API localizer — see
// finding-i18n.js, which this delegates to so the two rendering surfaces
// never drift.
function findingLine(finding, reportModel, locale) {
  const type = finding.finding_type ?? finding.findingType ?? 'finding';
  const claim = cleanComposedPunctuation(localizeFindingClaim(finding, { metrics: reportModel.metrics, customerThemes: reportModel.customerThemes }, locale));
  return t(locale, 'finding.line', { type, claim });
}

// --- recomposed prose -----------------------------------------------------

function trajectorySignalNet(signal, locale) {
  const abs = signal.netChange?.abs ?? 0;
  const sign = abs > 0 ? '+' : '';
  if (signal.unit === 'ratio') {
    const unitWord = normalizeLocale(locale) === 'en' ? 'pts' : 'puan';
    return `${sign}${round2(abs * 100)} ${unitWord}`;
  }
  return `${sign}${abs}${signal.unit ? ` ${signal.unit}` : ''}`;
}

function trajectorySignalValue(value, unit) {
  if (value === null || value === undefined) return '—';
  return unit === 'ratio' ? `${Math.round(value * 100)}%` : String(value);
}

// Exported — reused by decision-i18n.js to recompose a DecisionItem's
// observation/temporalSignal for a temporal_only item, which is exactly
// this same trajectory rationale (see decision-analyzer.js's
// temporalOnlyItem). One source of truth, no drift between the two
// rendering surfaces.
export function trajectoryRationale(traj, locale) {
  // EN: keep the analyzer's own rationale verbatim (byte parity).
  if (normalizeLocale(locale) === 'en') return traj.rationale;
  if (traj.evidenceStatus && traj.evidenceStatus !== 'verified_chronological_source_times') {
    return t(locale, 'traj.rationaleUnverified');
  }
  const usable = (traj.signals ?? []).filter((s) => s.weight === 'primary' && s.assessed !== 'unavailable');
  if (usable.length === 0) return t(locale, 'traj.rationaleInsufficient');
  const ups = usable.filter((s) => s.assessed === 'up').length;
  const downs = usable.filter((s) => s.assessed === 'down').length;
  let verbKey = 'traj.verb.stable';
  if (traj.health === 'improving') verbKey = 'traj.verb.improving';
  else if (traj.health === 'eroding') verbKey = 'traj.verb.eroding';
  else if (traj.health === 'volatile') verbKey = 'traj.verb.volatile';
  else if (ups >= 1 && downs === 0) verbKey = 'traj.verb.improving';
  const signals = usable
    .map((s) =>
      t(locale, 'traj.signal', {
        label: metricLabel(locale, s.key, s.label),
        first: trajectorySignalValue(s.first, s.unit),
        last: trajectorySignalValue(s.last, s.unit),
        net: trajectorySignalNet(s, locale),
      }),
    )
    .join('; ');
  const span =
    traj.spanHours !== null && traj.spanHours !== undefined
      ? t(locale, 'traj.spanHours', { n: traj.observations, h: traj.spanHours })
      : t(locale, 'traj.span', { n: traj.observations });
  return t(locale, 'traj.rationale', { signals, verb: t(locale, verbKey), span });
}

// Exported — reused by live-i18n.js to localize the /v1/amazon/history
// response's satisfactionDrivers.rationale in place. One source of truth.
export function driversRationale(drivers, locale) {
  if (normalizeLocale(locale) === 'en') return drivers.rationale;
  const material = (drivers.buckets ?? []).filter((b) => b.material).sort((a, b) => a.star - b.star);
  if (material.length === 0) {
    return t(locale, 'drivers.none', { pts: 2, n: drivers.observations });
  }
  const parts = material.map((b) =>
    t(locale, b.direction === 'up' ? 'drivers.grew' : 'drivers.fell', {
      star: b.star,
      from: pct(b.from),
      to: pct(b.to),
      delta: `${b.delta > 0 ? '+' : ''}${round2(b.delta * 100)}`,
    }),
  );
  return `${parts[0].charAt(0).toUpperCase()}${parts[0].slice(1)}${parts.length > 1 ? `; ${parts.slice(1).join('; ')}` : ''}.`;
}

// changeSince (analysis-diff) line — EN keeps c.summary verbatim; TR recomposes.
const PCT_TRACK_KEYS = new Set(['price_observation', 'rating_quality', 'review_volume', 'answered_question_count']);

// Exported — reused by live-i18n.js to localize a
// /v1/amazon/history response's reportModel.changeSince.changes[].summary
// in place. One source of truth.
export function changeSinceLine(c, locale) {
  if (normalizeLocale(locale) === 'en') return c.summary;
  const label = metricLabel(locale, c.key, c.label);
  if (c.changeType === 'became_unavailable') {
    return t(locale, 'changes.becameUnavailable', { label, reason: c.note ? ` (${localizeReason(locale, c.note)})` : '' });
  }
  if (c.changeType === 'became_available') return t(locale, 'changes.becameAvailable', { label });
  if (c.changeType === 'flag_flipped') {
    const word = (val) => (val ? t(locale, 'value.consistent') : t(locale, 'value.inconsistent'));
    return t(locale, 'changes.flag', { label, from: word(c.from), to: word(c.to), reason: c.note ? ` (${localizeReason(locale, c.note)})` : '' });
  }
  if (c.changeType === 'string_changed') {
    return t(locale, 'changes.string', { label, from: c.from, to: c.to });
  }
  if (c.changeType === 'incomparable') {
    return t(locale, 'changes.incomparable', { label, reason: localizeReason(locale, c.note) ?? c.note });
  }
  // value_changed
  const unit = c.unit ? ` ${unitLabel(locale, c.unit)}` : '';
  if (c.direction === 'flat' && c.note) return t(locale, 'changes.currency', { label, from: String(c.from), to: String(c.to) });
  if (PCT_TRACK_KEYS.has(c.key) && c.pctChange !== null && c.pctChange !== undefined && c.direction !== 'flat') {
    return t(locale, 'changes.movedPct', {
      label,
      from: c.from,
      to: c.to,
      unit,
      dir: enumLabel(locale, 'assessed', c.direction),
      pct: Math.abs(c.pctChange),
    });
  }
  return t(locale, 'changes.movedAbs', { label, from: c.from, to: c.to, unit, abs: `${c.absChange > 0 ? '+' : ''}${c.absChange}` });
}

// Provider interpretations, with the same boundaries the web report applies
// (apps/web/components/lagrange/IntelligenceInsights.tsx): omitted entirely in
// DETERMINISTIC_ONLY mode, an explicit status line when the provider failed,
// and every insight carries its tier, provider and the deterministic
// metrics/findings/themes it cites -- or says plainly that it cites none.
// Insight text is printed verbatim (provider language), never re-phrased, and
// sourceMetadata.intelligenceError is never rendered (it can carry internal
// detail).
function buildIntelligenceSection(reportModel, locale) {
  const mode = reportModel.sourceMetadata?.intelligenceMode ?? 'DETERMINISTIC_ONLY';
  if (mode === 'DETERMINISTIC_ONLY') return null;
  const provider = reportModel.sourceMetadata?.intelligenceProvider ?? null;
  const section = { heading: t(locale, 'section.intelligence'), bullets: [] };
  const providerLine = provider ? [t(locale, 'intelligence.provider', { provider })] : [];
  if (mode === 'PROVIDER_UNAVAILABLE') {
    section.paragraphs = [...providerLine, t(locale, 'intelligence.unavailable')];
    return section;
  }
  const insights = Array.isArray(reportModel.intelligenceInsights) ? reportModel.intelligenceInsights : [];
  if (insights.length === 0) {
    section.paragraphs = providerLine;
    section.emptyText = t(locale, 'intelligence.empty');
    return section;
  }
  section.paragraphs = [...providerLine, t(locale, 'intelligence.context')];
  const metrics = reportModel.metrics ?? [];
  const findings = reportModel.findings ?? [];
  const themes = reportModel.customerThemes ?? [];
  section.bullets = insights.map((insight) => {
    const metricKeys = insight.relatedMetricKeys ?? [];
    const findingIds = insight.relatedFindingIds ?? [];
    const themeIds = insight.relatedThemeEvidenceIds ?? [];
    const basis = [
      ...metrics
        .filter((m) => metricKeys.includes(m.key))
        .map((m) => (locale === 'en' ? m.label ?? m.key : metricLabel(locale, m.key, m.label ?? m.key))),
      ...findings.filter((f) => f.id && findingIds.includes(f.id)).map((f) => findingLine(f, reportModel, locale)),
      ...themes.filter((th) => th.evidenceId && themeIds.includes(th.evidenceId)).map((th) => th.theme),
    ];
    const tier = t(locale, insight.tier === 'RECOMMENDED' ? 'intelligence.tier.RECOMMENDED' : 'intelligence.tier.INFERRED');
    const head = `[${tier} · ${insight.provider ?? provider ?? '—'}] ${insight.summary}`;
    return basis.length
      ? `${head} — ${t(locale, 'intelligence.basis', { basis: basis.join('; ') })}`
      : `${head} — ${t(locale, 'intelligence.uncited')}`;
  });
  return section;
}

// bundle: the /v1/amazon/history response shape. Returns a stable,
// ordered { meta, sections } intermediate that both the text and the HTML
// renderer consume — one source of truth for report structure.
// A caller-supplied bundle the exporter refuses to render. Its message is a
// short, controlled description safe to return to the caller (the export
// route does); no other error's text ever is.
export class ReportBundleError extends Error {}

export function buildReportSections(bundle, { locale: rawLocale = 'en' } = {}) {
  if (!isObject(bundle) || !isObject(bundle.reportModel)) {
    throw new ReportBundleError('buildReportSections requires a bundle with a reportModel');
  }
  // undefined: no Anomalies section; null: insufficient history; anything
  // else must be a well-formed metric-anomalies projection.
  if (bundle.metricAnomalies !== undefined && bundle.metricAnomalies !== null) {
    const problem = validateMetricAnomalies(bundle.metricAnomalies);
    if (problem) throw new ReportBundleError(problem);
  }
  const locale = normalizeLocale(rawLocale);
  const isEn = locale === 'en';
  const { reportModel, history, metricHistory, ratingTrajectory, satisfactionDrivers } = bundle;
  const summary = reportModel.summary ?? {};
  const identity = reportModel.identity ?? {};
  const mlabel = (key, fallback) => (isEn ? fallback : metricLabel(locale, key, fallback));

  const meta = {
    locale,
    title: summary.title ?? null,
    marketplace: identity.marketplace ?? null,
    asin: identity.externalId ?? null,
    canonicalUrl: safeCanonicalUrl(reportModel),
    generatedAt: reportModel.generatedAt ?? null,
    intelligenceMode: reportModel.sourceMetadata?.intelligenceMode ?? null,
    source: sourceLabel(locale, safeSourceLabel(reportModel)),
  };

  const sections = [];
  const mv = (key) => formatMetricValue(metricByKey(reportModel, key), locale);

  // --- Product -----------------------------------------------------------
  sections.push({
    heading: t(locale, 'section.product'),
    rows: [
      [t(locale, 'label.title'), meta.title ?? '—'],
      [t(locale, 'label.marketplace'), meta.marketplace ?? '—'],
      [t(locale, 'label.asin'), meta.asin ?? '—'],
      ...(meta.canonicalUrl ? [[t(locale, 'label.sourceUrl'), meta.canonicalUrl]] : []),
      [t(locale, 'label.seller'), mv('seller_availability')],
      [t(locale, 'label.analyzed'), meta.generatedAt ?? '—'],
      [t(locale, 'label.data'), meta.source ?? '—'],
      [t(locale, 'label.intelligenceMode'), meta.intelligenceMode ?? '—'],
    ],
  });

  if (bundle.saved) {
    sections.push({
      heading: isEn ? 'Saved historical result' : 'Kayıtlı geçmiş sonuç',
      rows: [
        [isEn ? 'Report generated' : 'Rapor oluşturulma zamanı', bundle.saved.reportGeneratedAt],
        [isEn ? 'Analysis generated' : 'Analiz oluşturulma zamanı', bundle.saved.analysisGeneratedAt],
        [
          isEn ? 'Source observation time (sample time for fixtures)' : 'Kaynak gözlem zamanı (örneklerde sentetik zaman)',
          bundle.saved.sourceObservedAt ?? (isEn ? 'Unknown' : 'Bilinmiyor'),
        ],
      ],
      bullets: [
        ...(bundle.saved.unavailableSections?.includes('customerThemes')
          ? [isEn
            ? 'Customer themes were not stored in this legacy report.'
            : 'Bu eski raporda müşteri temaları kaydedilmemiş.']
          : []),
        isEn
          ? 'Historical report: freshness is as reported at generation time. Analyses may reuse the same capture; analysis counts are not independent marketplace observation counts.'
          : 'Geçmiş rapor: güncellik raporun oluşturulduğu anı yansıtır. Analizler aynı kaydı kullanabilir; analiz sayıları bağımsız pazar gözlemi sayıları değildir.',
      ],
    });
  }

  // --- Overview --------------------------------------------------------
  sections.push({
    heading: t(locale, 'section.overview'),
    rows: [
      [
        t(locale, 'label.metricsAvailable'),
        t(locale, 'value.overviewMetrics', {
          available: summary.availableMetricCount ?? 0,
          total: summary.metricCount ?? reportModel.metrics?.length ?? 0,
        }),
      ],
      [t(locale, 'label.findings'), String((reportModel.findings ?? []).length)],
      [t(locale, 'label.warnings'), String((reportModel.sourceMetadata?.warnings ?? []).length)],
    ],
  });

  // --- Price -----------------------------------------------------------
  sections.push({
    heading: t(locale, 'section.price'),
    rows: [
      [t(locale, 'label.price'), mv('price_observation')],
      [t(locale, 'label.discount'), mv('discount_relation')],
      [t(locale, 'label.coherence'), mv('price_list_price_coherence')],
    ],
  });

  // --- Ratings & reviews --------------------------------------------------
  sections.push({
    heading: t(locale, 'section.ratings'),
    rows: [
      [t(locale, 'label.rating'), mv('rating_quality')],
      [t(locale, 'label.reviewVolume'), mv('review_volume')],
      [t(locale, 'label.answeredQuestions'), mv('answered_question_count')],
      [t(locale, 'label.polarization'), mv('rating_polarization')],
      [t(locale, 'label.distConsistency'), mv('rating_distribution_consistency')],
      [t(locale, 'label.distCoverage'), mv('distribution_count_coverage')],
    ],
  });

  // --- Data quality --------------------------------------------------
  sections.push({
    heading: t(locale, 'section.dataQuality'),
    rows: [
      [t(locale, 'label.dataCompleteness'), mv('data_completeness')],
      [t(locale, 'label.evidenceConfidence'), mv('evidence_confidence')],
      [t(locale, 'label.sourceFreshness'), mv('source_freshness')],
      [t(locale, 'label.ratingReviewConsistency'), mv('rating_review_consistency')],
    ],
  });

  // --- Customer satisfaction ------------------------------------------
  const cs = metricByKey(reportModel, 'customer_satisfaction');
  const csSection = { heading: t(locale, 'section.satisfaction'), rows: [] };
  if (cs?.state === 'AVAILABLE') {
    const v = cs.value;
    csSection.rows.push(
      [t(locale, 'label.tier'), isEn ? v.tier : enumLabel(locale, 'tier', v.tier)],
      [t(locale, 'label.positive'), pct(v.satisfiedShare)],
      [t(locale, 'label.negative'), pct(v.dissatisfiedShare)],
      [t(locale, 'label.neutral'), pct(v.neutralShare)],
      [t(locale, 'label.netSatisfaction'), pct(v.netSatisfaction)],
      [t(locale, 'label.evidenceStrength'), isEn ? String(v.evidenceStrength) : enumLabel(locale, 'strength', v.evidenceStrength)],
    );
  } else {
    csSection.paragraphs = [
      t(locale, 'satisfaction.unavailable', { reason: localizeReason(locale, cs?.reason) ?? t(locale, 'satisfaction.unavailableFallback') }),
    ];
  }
  sections.push(csSection);

  // --- What moved (satisfaction drivers) ------------------------------
  const driversSection = { heading: t(locale, 'section.whatMoved'), rows: [] };
  if (isObject(satisfactionDrivers)) {
    driversSection.paragraphs = [driversRationale(satisfactionDrivers, locale)];
    for (const b of satisfactionDrivers.buckets ?? []) {
      if (!b.material) continue;
      driversSection.rows.push([
        t(locale, 'label.starShare', { star: b.star }),
        t(locale, 'value.starShareMove', {
          from: pct(b.from),
          to: pct(b.to),
          sign: b.delta > 0 ? '+' : '',
          pts: Math.round(b.delta * 100),
          effect: isEn ? b.effect : enumLabel(locale, 'effect', b.effect),
        }),
      ]);
    }
  } else {
    driversSection.paragraphs = [t(locale, 'empty.drivers')];
  }
  sections.push(driversSection);

  // --- Rating trajectory --------------------------------------------------
  const trajectorySection = { heading: t(locale, 'section.trajectory'), rows: [] };
  if (isObject(ratingTrajectory)) {
    trajectorySection.paragraphs = [
      t(locale, 'traj.health', {
        health: isEn ? ratingTrajectory.health : enumLabel(locale, 'health', ratingTrajectory.health),
        rationale: trajectoryRationale(ratingTrajectory, locale),
      }),
    ];
    for (const s of ratingTrajectory.signals ?? []) {
      if (s.weight !== 'primary') continue;
      const range =
        s.assessed === 'unavailable'
          ? t(locale, 'value.noData')
          : `${pctOrNum(s.first, s.unit)} → ${pctOrNum(s.last, s.unit)}`;
      trajectorySection.rows.push([
        mlabel(s.key, s.label ?? s.key),
        s.assessed === 'flat' && (s.observed === 'up' || s.observed === 'down')
          ? t(locale, 'value.trajRowImmaterial', { range, observed: isEn ? s.observed : enumLabel(locale, 'assessed', s.observed) })
          : t(locale, 'value.trajRow', { range, assessed: isEn ? s.assessed : enumLabel(locale, 'assessed', s.assessed) }),
      ]);
    }
  } else {
    trajectorySection.paragraphs = [t(locale, 'empty.trajectory')];
  }
  sections.push(trajectorySection);

  // --- Findings --------------------------------------------------------
  sections.push({
    heading: t(locale, 'section.findings'),
    bullets: (reportModel.findings ?? []).map((f) => findingLine(f, reportModel, locale)),
    emptyText: t(locale, 'empty.findings'),
  });

  // --- Intelligence (provider interpretations) --------------------------
  const intelligenceSection = buildIntelligenceSection(reportModel, locale);
  if (intelligenceSection) sections.push(intelligenceSection);

  
  // --- Voice of Customer ------------------------------------------------
  const themes = reportModel.customerThemes ?? [];
  const vocSection = { heading: t(locale, 'section.voc') };
  if (themes.length === 0) {
    // A legacy saved report never stored themes: that is "unknown", not
    // "analyzed and none found".
    vocSection.emptyText = bundle.saved?.unavailableSections?.includes('customerThemes')
      ? t(locale, 'voc.notStored')
      : t(locale, 'voc.empty');
  } else {
    vocSection.blocks = themes.map((theme) => {
      const parts = [theme.theme];
      if (theme.sentiment) parts.push(t(locale, `voc.sentiment.${theme.sentiment}`));
      parts.push(t(locale, theme.quoteCount === 1 ? 'voc.quote' : 'voc.quotes', { count: theme.quoteCount }));
      
      const block = {
        heading: parts.join(' · '),
        paragraphs: []
      };
      if (theme.summary) block.paragraphs.push(theme.summary);
      if (theme.quotes && theme.quotes.length) {
        block.bullets = theme.quotes.map((q) => `"${q}"`);
      }
      return block;
    });
  }
  sections.push(vocSection);

  // --- Competitors & Decision -------------------------------------------
  if (bundle.decision) {
    const { comparison, decision } = bundle.decision;
    
    // Competitors
    if (comparison && comparison.dimensions && comparison.dimensions.length > 0) {
      const compSection = { heading: t(locale, 'decision.competitorComparison'), blocks: [] };
      compSection.blocks = comparison.dimensions.map((dim) => {
        const block = {
          heading: `${dim.label} [${t(locale, `decision.state.${dim.state}`)}]`,
          paragraphs: []
        };
        if (dim.observation) block.paragraphs.push(dim.observation);
        if (dim.implication) block.paragraphs.push(dim.implication);
        if (dim.evidenceIds && dim.evidenceIds.length) {
          const evList = dim.evidenceIds.flatMap(id => {
            const ev = bundle.decision.evidence && bundle.decision.evidence[id];
            if (!ev) return id;
            return evidenceLines(ev, locale);
          });
          block.bullets = block.bullets || [];
          block.bullets.push(`${t(locale, 'evidence.compareProducts')}:`);
          evList.forEach(e => block.bullets.push(`  - ${e}`));
        }
        return block;
      });
      sections.push(compSection);
    }
    
    // Opportunities
    if (decision && decision.items) {
      const oppSection = { heading: t(locale, 'decision.opportunities'), blocks: [] };
      if (decision.items.length === 0) {
        oppSection.emptyText = t(locale, 'decision.noOpportunities');
      } else {
        oppSection.blocks = decision.items.map((item, index) => {
          const doms = (item.sourceDomains || []).map((d) => t(locale, `decision.domain.${d}`)).join(' + ');
          const priorityTag = item.priority ? `[${item.priority}] ` : '';
          const block = {
            heading: `#${index + 1} ${priorityTag}[${t(locale, `decision.confidence.${item.confidence}`)}]${item.classification ? ` [${t(locale, `decision.classification.${item.classification}`)}]` : ''} ${doms}`,
            paragraphs: [cleanComposedPunctuation(item.observation)],
            bullets: []
          };
          if (item.evidenceIds && item.evidenceIds.length) {
            const evList = item.evidenceIds.flatMap(id => {
              const ev = bundle.decision.evidence && bundle.decision.evidence[id];
              if (!ev) return id;
              return evidenceLines(ev, locale);
            });
            block.bullets.push(`${t(locale, 'evidence.compareProducts')}:`);
            evList.forEach(e => block.bullets.push(`  - ${e}`));
          }
          if (item.context) block.bullets.push(`${t(locale, 'decision.context')}: ${item.context}`);
          if (item.temporalSignal) block.bullets.push(`${t(locale, 'decision.temporal')}: ${item.temporalSignal}`);
          if (item.opportunity) block.bullets.push(`${t(locale, 'decision.opportunity')}: ${item.opportunity}`);
          if (item.expectedOutcome) block.bullets.push(`${t(locale, 'decision.expectedOutcome')}: ${item.expectedOutcome}`);
          if (item.verificationMetricKeys && item.verificationMetricKeys.length > 0) {
            const metricsText = item.verificationMetricKeys.map(k => metricLabel(locale, k, k)).join(', ');
            block.bullets.push(`${t(locale, 'decision.verifyWith')}: ${metricsText}`);
          }
          if (item.decisionSufficiency) {
            block.bullets.push(`${t(locale, 'decision.decisionSufficiency')}: ${t(locale, `decision.sufficiency.${item.decisionSufficiency}`) || item.decisionSufficiency}`);
          }
          if (item.knowledgeGaps && item.knowledgeGaps.length) {
            block.bullets.push(`${t(locale, 'decision.itemKnowledgeGaps')}: ${item.knowledgeGaps.join('; ')}`);
          }
          if (item.missingEvidence && item.missingEvidence.length) {
            block.bullets.push(`${t(locale, 'decision.missingEvidence')}: ${item.missingEvidence.join('; ')}`);
          }
          if (item.nextBestInformation && item.nextBestInformation.length) {
            block.bullets.push(`${t(locale, 'decision.nextBestInformation')}: ${item.nextBestInformation.join('; ')}`);
          }
          return block;
        });
        
        // Overall missing info and sufficiency
        const itemMissing = new Set(decision.items.flatMap(i => i.missingEvidence || []));
        const itemNext = new Set(decision.items.flatMap(i => i.nextBestInformation || []));
        const itemGaps = new Set(decision.items.flatMap(i => i.knowledgeGaps || []));
        const overallMissing = (decision.missingEvidence || []).filter(m => !itemMissing.has(m));
        const overallNext = (decision.nextBestInformation || []).filter(m => !itemNext.has(m));
        const overallGaps = (decision.knowledgeGaps || []).filter(g => !itemGaps.has(g));
        
        {
          const overallBlock = { heading: t(locale, 'decision.knowledgeGaps'), bullets: [] };
          
          if (decision.decisionSufficiency) {
            overallBlock.bullets.push(`${t(locale, 'decision.aggregateSufficiency')}: ${t(locale, `decision.sufficiency.${decision.decisionSufficiency}`) || decision.decisionSufficiency}`);
          }
          if (overallGaps.length) {
            overallBlock.bullets.push(`${t(locale, 'decision.overallKnowledgeGaps')}: ${overallGaps.join('; ')}`);
          }
          
          if (overallMissing.length) {
            overallBlock.bullets.push(`${t(locale, 'decision.overallMissingEvidence')}: ${overallMissing.join('; ')}`);
          } else if (itemGaps.size === 0 && overallGaps.length === 0 && itemMissing.size === 0) {
            overallBlock.bullets.push(t(locale, 'decision.noMissingEvidence'));
          }
          
          if (overallNext.length) {
            overallBlock.bullets.push(`${t(locale, 'decision.overallNextBestInformation')}: ${overallNext.join('; ')}`);
          } else if (itemNext.size === 0) {
            overallBlock.bullets.push(t(locale, 'decision.noNextBestInformation'));
          }
          oppSection.blocks.push(overallBlock);
        }
      }
      sections.push(oppSection);
    }
  }

  // --- Warnings --------------------------------------------------------
  sections.push({
    heading: t(locale, 'section.warnings'),
    bullets: (reportModel.sourceMetadata?.warnings ?? []).map((w) => (isEn ? w : localizeReason(locale, w))),
    emptyText: t(locale, 'empty.warnings'),
  });

  // --- Changes since the previous observation ---------------------------
  const changeSince = reportModel.changeSince;
  const changesSection = { heading: t(locale, 'section.changes'), bullets: [] };
  if (!isObject(changeSince)) {
    changesSection.emptyText = t(locale, 'empty.changesFirst');
  } else if ((changeSince.changeCount ?? 0) === 0) {
    changesSection.emptyText = t(locale, 'empty.changesNone');
  } else {
    changesSection.bullets = (changeSince.changes ?? []).map((c) => changeSinceLine(c, locale));
  }
  sections.push(changesSection);

  // --- Classified changes -------------------------------------------------
  const classifiedSection = { heading: t(locale, 'section.classified'), bullets: [] };
  if (!isObject(history) || history.baseline === null || history.baseline === undefined) {
    classifiedSection.emptyText = t(locale, 'empty.classifiedNoBaseline');
  } else {
    const s = history.summary ?? {};
    classifiedSection.paragraphs = [
      t(locale, 'classified.summary', {
        material: s.materialChangeCount ?? 0,
        compared: s.comparedMetricCount ?? 0,
        favorable: s.favorableCount ?? 0,
        unfavorable: s.unfavorableCount ?? 0,
      }),
    ];
    classifiedSection.bullets = (history.changes ?? [])
      .filter((c) => c.material)
      .map((c) => {
        const label = mlabel(c.key, c.label);
        if (c.transition === 'became_unavailable') return t(locale, 'classified.becameUnavailable', { label });
        if (c.transition === 'became_available') return t(locale, 'classified.becameAvailable', { label });
        if (c.transition === 'incomparable') return t(locale, 'classified.incomparable', { label });
        const verdict = c.favorable === true ? 'favorable' : c.favorable === false ? 'unfavorable' : 'neutral';
        return t(locale, 'classified.moved', {
          label,
          from: c.previous?.value,
          to: c.current?.value,
          unit: c.unit ? ` ${unitLabel(locale, c.unit)}` : '',
          verdict: isEn ? verdict : enumLabel(locale, 'verdict', verdict),
        });
      });
  }
  sections.push(classifiedSection);

  // --- History summary --------------------------------------------------
  const historySection = { heading: t(locale, 'section.history'), rows: [] };
  if (!isObject(metricHistory)) {
    historySection.emptyText = t(locale, 'empty.history');
  } else {
    historySection.paragraphs = [
      t(locale, 'history.summary', {
        n: metricHistory.analysisCount,
        first: metricHistory.firstAnalysisAt,
        last: metricHistory.lastAnalysisAt,
      }) + (metricHistory.spanHours != null ? t(locale, 'history.span', { h: metricHistory.spanHours }) : ''),
    ];
    if (isObject(metricHistory.sourceObservations)) {
      historySection.paragraphs.push(t(locale, 'history.sourceSummary', {
        n: metricHistory.sourceObservations.distinctSourceObservationCount,
        unknown: metricHistory.sourceObservations.unknownAnalysisCount,
      }));
      if (metricHistory.sourceObservations.sharedSourceObservationTime) {
        historySection.paragraphs.push(t(locale, 'history.sharedTimeWarning'));
      }
      if (!metricHistory.sourceObservations.trendEligible) {
        historySection.paragraphs.push(t(locale, 'history.noTrendVerdict'));
      }
    }
    for (const m of metricHistory.metrics ?? []) {
      const label = mlabel(m.key, m.label ?? m.key);
      const trend = isEn ? m.trend : enumLabel(locale, 'trend', m.trend);
      if (m.observations < 2) {
        historySection.rows.push([label, t(locale, 'history.rowFew', { n: m.observations, trend })]);
        continue;
      }
      const net = m.netChange
        ? t(locale, 'history.net', {
            sign: m.netChange.abs > 0 ? '+' : '',
            abs: m.netChange.abs,
            pct: m.netChange.pct != null ? t(locale, 'history.netPct', { pct: m.netChange.pct }) : '',
          })
        : '';
      historySection.rows.push([label, t(locale, 'history.rowNet', { first: m.first, last: m.last, trend, net })]);
    }
  }
  sections.push(historySection);

  // --- Anomalies ------------------------------------------------------------
  // Only when the bundle carries the field at all: an older or reportModel-only
  // bundle (e.g. today's n8n Render Report body) renders exactly as before.
  if (bundle.metricAnomalies !== undefined) sections.push(buildAnomaliesSection(bundle.metricAnomalies, locale));

  // --- Unavailable data (called out explicitly) ------------------------
  const unavailable = (reportModel.metrics ?? [])
    .filter((m) => m && m.state !== 'AVAILABLE')
    .map((m) => `${mlabel(m.key, m.label ?? m.key)}: ${localizeReason(locale, m.reason) ?? t(locale, 'value.noReason')}`);
  sections.push({
    heading: t(locale, 'section.unavailable'),
    bullets: unavailable,
    emptyText: t(locale, 'empty.unavailableNone'),
  });

  return { meta, sections };
}

// --- Anomalies (metric-anomalies-v1) ---------------------------------------
// Rendered from the structured fields only. The anomaly's analysisId is an
// internal id and is never written out; rule text is composed from the same
// THRESHOLDS the detector uses, so EN and TR state the identical rule.
const ANOMALY_CHECK_ORDER = ['price_all_time_low', 'price_sudden_change', 'rating_drop', 'review_count_jump', 'review_count_decrease', 'bsr_shift'];

function anomalyValue(anomaly, value, locale) {
  if (typeof value !== 'number') return '—';
  if (anomaly.metricKey === 'category_rank') return `#${value}${anomaly.unit ? ` (${anomaly.unit})` : ''}`;
  if (anomaly.metricKey === 'review_volume') return `${value} ${unitLabel(locale, 'reviews')}`;
  return `${value}${anomaly.unit ? ` ${anomaly.unit}` : ''}`;
}

function anomalyRule(type, locale) {
  const th = ANOMALY_THRESHOLDS[type];
  if (!th) return '—';
  const vars = {
    price_all_time_low: { pct: th.minBelowPriorMinPct, n: th.minPriorObservations },
    price_sudden_change: { pct: th.minAbsPct },
    rating_drop: { stars: th.minDropStars },
    review_count_jump: { abs: th.minAbs, pct: th.minPct, mult: th.baselineMultiple, steps: th.minBaselineSteps },
    review_count_decrease: { abs: th.minAbs, pct: th.minPct },
    bsr_shift: { ratio: th.minRatio, abs: th.minAbsRanks },
  }[type];
  return t(locale, `anomalyRule.${type}`, vars);
}

// One anomaly -> [label, detail] for the section table.
function anomalyRow(anomaly, locale) {
  const isRank = anomaly.metricKey === 'category_rank';
  const change = anomaly.change ?? {};
  const changeText = isRank && typeof change.ratio === 'number'
    ? `, x${change.ratio}`
    : typeof change.pct === 'number' ? `, ${change.pct > 0 ? '+' : ''}${change.pct}%` : '';
  const label = `${enumLabel(locale, 'anomalyType', anomaly.type)}${anomaly.latest ? t(locale, 'anomaly.latestTag') : ''}`;
  return [label, t(locale, 'anomaly.line', {
    from: anomalyValue(anomaly, anomaly.previous?.value, locale),
    to: anomalyValue(anomaly, anomaly.current?.value, locale),
    direction: enumLabel(locale, 'anomalyDir', isRank ? `rank_${anomaly.direction}` : anomaly.direction),
    change: changeText,
    at: anomaly.current?.observedAt ?? '—',
    prevAt: anomaly.previous?.observedAt ?? '—',
    rule: anomalyRule(anomaly.type, locale),
  })];
}

function buildAnomaliesSection(metricAnomalies, locale) {
  const section = { heading: t(locale, 'section.anomalies'), rows: [] };
  if (!isObject(metricAnomalies)) {
    section.emptyText = t(locale, 'empty.anomalies');
    return section;
  }
  const checks = Array.isArray(metricAnomalies.checks) ? metricAnomalies.checks : [];
  const anomalies = Array.isArray(metricAnomalies.anomalies) ? metricAnomalies.anomalies : [];
  const evaluated = checks.filter((c) => c?.status === 'evaluated').length;
  section.paragraphs = [
    t(locale, 'anomaly.summary', {
      found: metricAnomalies.anomalyCount ?? anomalies.length,
      latest: metricAnomalies.latestAnomalyCount ?? anomalies.filter((a) => a.latest).length,
      evaluated,
      total: checks.length,
    }),
  ];
  if (anomalies.length === 0) {
    // "Not evaluated" is never presented as a clean "no anomaly" result.
    section.paragraphs.push(t(locale, evaluated === 0 ? 'anomaly.notEvaluated' : 'anomaly.noneEvaluated', { evaluated }));
  } else {
    section.rows = anomalies.map((a) => anomalyRow(a, locale));
  }
  if ((metricAnomalies.omittedAnomalyCount ?? 0) > 0) {
    section.paragraphs.push(t(locale, 'anomaly.omitted', { count: metricAnomalies.omittedAnomalyCount }));
  }
  const order = (type) => {
    const i = ANOMALY_CHECK_ORDER.indexOf(type);
    return i === -1 ? ANOMALY_CHECK_ORDER.length : i;
  };
  section.bullets = [...checks]
    .sort((a, b) => order(a?.type) - order(b?.type))
    .map((check) => t(locale, 'anomaly.checkRow', {
      type: enumLabel(locale, 'anomalyType', check?.type),
      status: enumLabel(locale, 'anomalyStatus', check?.status),
      n: check?.observations ?? 0,
      required: check?.requiredObservations ?? 0,
    }));
  section.paragraphs.push(t(locale, 'anomaly.method', { id: metricAnomalies.anomaliesId ?? 'metric-anomalies-v1' }));
  return section;
}

function pctOrNum(value, unit) {
  if (value === null || value === undefined) return '—';
  return unit === 'ratio' ? pct(value) : num(value);
}

// --- plain text -------------------------------------------------------------

// Turkish needs locale-aware casing (i -> İ, ı -> I); every other locale keeps
// the default toUpperCase().
function upperHeading(heading, locale) {
  return normalizeLocale(locale) === 'tr' ? heading.toLocaleUpperCase('tr-TR') : heading.toUpperCase();
}

function renderBlockText(block, locale, indent = '') {
  const lines = [];
  if (block.heading) lines.push(`${indent}${upperHeading(block.heading, locale)}`);
  if (block.paragraphs) {
    for (const p of block.paragraphs) lines.push(`${indent}${p}`);
  }
  if (block.rows && block.rows.length) {
    for (const [label, value] of block.rows) lines.push(`${indent}  ${label}: ${value}`);
  }
  if (block.bullets && block.bullets.length) {
    for (const b of block.bullets) lines.push(`${indent}  - ${b}`);
  }
  if (block.blocks && block.blocks.length) {
    for (const b of block.blocks) {
      lines.push('');
      lines.push(renderBlockText(b, locale, indent + '  '));
    }
  }
  return lines.join('\n');
}

function textSection(section, locale) {
  const lines = [upperHeading(section.heading, locale), '-'.repeat(section.heading.length)];
  if (section.paragraphs) for (const p of section.paragraphs) lines.push(p);
  if (section.rows && section.rows.length) {
    for (const [label, value] of section.rows) lines.push(`  ${label}: ${value}`);
  }
  if (section.bullets && section.bullets.length) {
    for (const b of section.bullets) lines.push(`  - ${b}`);
  }
  if (section.blocks && section.blocks.length) {
    for (const b of section.blocks) {
      lines.push('');
      lines.push(renderBlockText(b, locale));
    }
  }
  if ((!section.rows || !section.rows.length) && (!section.bullets || !section.bullets.length) && !section.paragraphs && (!section.blocks || !section.blocks.length)) {
    lines.push(section.emptyText ?? '(none)');
  } else if (section.bullets && !section.bullets.length && section.emptyText) {
    lines.push(`  ${section.emptyText}`);
  }
  return lines.join('\n');
}

export function renderReportText(built) {
  const { meta, sections } = built;
  const locale = meta.locale ?? 'en';
  const field = (key) => `${(t(locale, key) + ':').padEnd(14)}`;
  const header = [
    t(locale, 'doc.textTitle'),
    t(locale, 'doc.byline'),
    '',
    `${field('doc.field.product')}${meta.title ?? '—'}`,
    `${field('doc.field.marketplace')}${meta.marketplace ?? '—'}`,
    `${field('doc.field.asin')}${meta.asin ?? '—'}`,
    `${field('doc.field.generated')}${meta.generatedAt ?? '—'}`,
    '',
    '='.repeat(60),
  ].join('\n');
  return [header, ...sections.map((section) => textSection(section, locale))].join('\n\n') + '\n';
}

// --- print-ready HTML -----------------------------------------------------

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function renderBlockHtml(block, depth = 3) {
  const parts = [];
  const hTag = `h${Math.min(depth, 6)}`;
  if (block.heading) parts.push(`<${hTag}>${escapeHtml(block.heading)}</${hTag}>`);
  if (block.paragraphs) {
    for (const p of block.paragraphs) parts.push(`<p>${escapeHtml(p)}</p>`);
  }
  if (block.rows && block.rows.length) {
    parts.push('<table>');
    for (const [label, value] of block.rows) {
      parts.push(`<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`);
    }
    parts.push('</table>');
  }
  if (block.bullets && block.bullets.length) {
    parts.push(`<ul>${block.bullets.map(b => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`);
  }
  if (block.blocks && block.blocks.length) {
    for (const b of block.blocks) {
      parts.push(renderBlockHtml(b, depth + 1));
    }
  }
  return parts.join('');
}

function htmlSection(section) {
  const parts = [`<section><h2>${escapeHtml(section.heading)}</h2>`];
  for (const p of section.paragraphs ?? []) parts.push(`<p>${escapeHtml(p)}</p>`);
  if (section.rows && section.rows.length) {
    parts.push('<table>');
    for (const [label, value] of section.rows) {
      parts.push(`<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`);
    }
    parts.push('</table>');
  }
  if (section.bullets && section.bullets.length) {
    parts.push(`<ul>${section.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`);
  }
  if (section.blocks && section.blocks.length) {
    for (const b of section.blocks) {
      parts.push(renderBlockHtml(b, 3));
    }
  }
  if ((!section.rows || !section.rows.length) && !section.paragraphs && (!section.bullets || !section.bullets.length) && (!section.blocks || !section.blocks.length)) {
    parts.push(`<p class="muted">${escapeHtml(section.emptyText ?? '(none)')}</p>`);
  } else if (section.bullets && !section.bullets.length && section.emptyText) {
    parts.push(`<p class="muted">${escapeHtml(section.emptyText)}</p>`);
  }
  parts.push('</section>');
  return parts.join('');
}

const PRINT_CSS = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { font: 13px/1.5 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #18181b; margin: 0; padding: 32px; background: #fff; }
  header.report { border-bottom: 2px solid #18181b; padding-bottom: 12px; margin-bottom: 20px; }
  header.report .mark { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 1px solid #18181b; font-weight: 700; margin-right: 8px; vertical-align: middle; }
  header.report h1 { font-size: 18px; margin: 0; display: inline; vertical-align: middle; }
  header.report .sub { color: #71717a; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; margin-top: 6px; }
  header.report .meta { margin-top: 10px; font-size: 12px; color: #3f3f46; }
  header.report .meta span { display: inline-block; margin-right: 16px; }
  section { margin-bottom: 18px; page-break-inside: avoid; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #52525b; margin: 12px 0 6px; }
  h4 { font-size: 11px; color: #18181b; margin: 8px 0 4px; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: #52525b; border-bottom: 1px solid #e4e4e7; padding-bottom: 3px; margin: 0 0 8px; }
  p { margin: 4px 0; }
  p.muted { color: #71717a; }
  table { border-collapse: collapse; width: 100%; }
  th { text-align: left; color: #71717a; font-weight: 500; width: 34%; padding: 3px 8px 3px 0; vertical-align: top; }
  td { padding: 3px 0; }
  ul { margin: 4px 0; padding-left: 18px; }
  li { margin: 2px 0; }
  .toolbar { position: sticky; top: 0; background: #fff; padding: 8px 0 16px; }
  .toolbar button { font: inherit; padding: 6px 14px; border: 1px solid #18181b; background: #18181b; color: #fff; cursor: pointer; }
  footer.report { margin-top: 24px; border-top: 1px solid #e4e4e7; padding-top: 8px; color: #a1a1aa; font-size: 10px; }
  @media print { .toolbar { display: none; } body { padding: 0; } }
`;

export function renderReportHtml(built) {
  const { meta, sections } = built;
  const locale = meta.locale === 'tr' ? 'tr' : 'en';
  const titleText = `Lagrange ${meta.asin ?? ''} ${meta.generatedAt ? meta.generatedAt.slice(0, 10) : ''}`.trim();
  return `<!doctype html>
<html lang="${escapeHtml(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(titleText)}</title>
<style>${PRINT_CSS}</style>
</head>
<body>
<div class="toolbar"><button onclick="window.print()" type="button">${escapeHtml(t(locale, 'doc.printButton'))}</button></div>
<header class="report">
  <span class="mark" aria-hidden="true">L</span><h1>${escapeHtml(t(locale, 'doc.htmlTitle'))}</h1>
  <div class="sub">${escapeHtml(t(locale, 'doc.byline'))}</div>
  <div class="meta">
    <span><strong>${escapeHtml(meta.title ?? '—')}</strong></span>
    <span>${escapeHtml(meta.marketplace ?? '—')}</span>
    <span>${escapeHtml(meta.asin ?? '—')}</span>
    <span>${escapeHtml(meta.generatedAt ?? '—')}</span>
  </div>
</header>
${sections.map(htmlSection).join('\n')}
<footer class="report">${escapeHtml(t(locale, 'doc.footer'))}</footer>
</body>
</html>
`;
}

// --- filename ------------------------------------------------------------

export function exportFilename(bundle, ext) {
  const asinRaw = bundle?.reportModel?.identity?.externalId;
  const asin = typeof asinRaw === 'string' && /^[A-Za-z0-9]{1,20}$/.test(asinRaw) ? asinRaw : 'report';
  const generatedAt = bundle?.reportModel?.generatedAt;
  const date =
    typeof generatedAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(generatedAt)
      ? generatedAt.slice(0, 10)
      : new Date().toISOString().slice(0, 10);
  const safeExt = /^[a-z0-9]{1,5}$/.test(String(ext)) ? ext : 'txt';
  return `Lagrange_${asin}_${date}.${safeExt}`;
}
