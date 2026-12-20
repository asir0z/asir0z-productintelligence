import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildReportSections, renderReportText, renderReportHtml } from '../src/rendering/report-export.js';
import { localizeReason, t } from '../src/rendering/report-i18n.js';
import { analyzeListingSnapshot } from '../src/analysis/deterministic-analyzer.js';
import { buildMetricHistory } from '../src/analysis/metric-history.js';

// TR export localization for the BSR (category_rank) category-change reason
// emitted by analysis-diff.js, and locale-correct Turkish uppercase for the
// TXT section headings (e.g. "KAYITLI GEÇMİŞ SONUÇ", never "GEÇMIŞ").

const CAT_CHANGED = 'category changed (Mugs -> Teapots); rank change not computed';
const CAT_MISSING = 'category not recorded for at least one observation; rank change not computed';

function bundle({ changes = [], saved = null } = {}) {
  const reportModel = {
    identity: { platform: 'amazon', externalId: 'B0SYNCATC1', marketplace: 'US' },
    summary: { title: 'SYNTHETIC Category-Change Mug', metricCount: 1, availableMetricCount: 1 },
    metrics: [
      { key: 'category_rank', label: 'Best Sellers Rank', state: 'AVAILABLE', value: { category: 'Teapots', rank: 60, ranks: [{ category: 'Teapots', rank: 60 }] }, reason: null },
    ],
    findings: [],
    sourceMetadata: { analyzer: 'deterministic-v1', warnings: [], provenance: { sourceClass: 'fixture' } },
    changeSince: changes.length
      ? { previousAnalysisId: 'prev-1', previousGeneratedAt: '2026-10-13T00:01:00.000Z', changeCount: changes.length, changes }
      : null,
    generatedAt: '2026-10-13T00:02:00.000Z',
  };
  return {
    reportModel,
    history: { baseline: null, summary: { note: 'n/a' }, changes: [] },
    metricHistory: null,
    ratingTrajectory: null,
    satisfactionDrivers: null,
    ...(saved ? { saved } : {}),
  };
}

const bsrChange = (note) => ({
  key: 'category_rank',
  label: 'Best Sellers Rank',
  changeType: 'incomparable',
  field: 'rank',
  from: 128,
  to: 60,
  fromUnit: 'Mugs',
  toUnit: 'Teapots',
  note,
  summary: `Best Sellers Rank: ${note}`,
});

const SAVED = {
  listingId: 'l1',
  reportId: 'r1',
  analysisId: 'a1',
  reportGeneratedAt: '2026-10-13T00:02:00.000Z',
  analysisGeneratedAt: '2026-10-13T00:02:00.000Z',
  sourceClass: 'fixture',
  sourceObservedAt: null,
  unavailableSections: [],
};

test('localizeReason TR: BSR category change keeps category names verbatim', () => {
  assert.equal(localizeReason('tr', CAT_CHANGED), 'kategori değişti (Mugs -> Teapots); sıralama değişimi hesaplanmadı');
  assert.equal(
    localizeReason('tr', 'category changed (Kitchen & Dining -> Coffee Cups & Mugs); rank change not computed'),
    'kategori değişti (Kitchen & Dining -> Coffee Cups & Mugs); sıralama değişimi hesaplanmadı',
  );
});

test('localizeReason TR: missing-category BSR reason is translated', () => {
  assert.equal(localizeReason('tr', CAT_MISSING), 'en az bir gözlemde kategori kaydedilmemiş; sıralama değişimi hesaplanmadı');
});

test('localizeReason: EN is unaffected, existing quoted/currency patterns unchanged, unrelated text verbatim', () => {
  assert.equal(localizeReason('en', CAT_CHANGED), CAT_CHANGED);
  assert.equal(localizeReason('en', CAT_MISSING), CAT_MISSING);
  assert.equal(
    localizeReason('tr', 'category changed ("Mugs" -> "Teapots"); rank change not computed across different categories'),
    'kategori değişti ("Mugs" -> "Teapots"); farklı kategoriler arasında sıralama değişimi hesaplanmadı',
  );
  assert.equal(
    localizeReason('tr', 'currency changed (USD -> EUR); numeric price change not computed'),
    'para birimi değişti (USD -> EUR); sayısal fiyat değişimi hesaplanmadı',
  );
  // near-miss shapes are not swallowed by the new pattern
  assert.equal(localizeReason('tr', 'category changed (Mugs -> Teapots); rank change not computed!'), 'category changed (Mugs -> Teapots); rank change not computed!');
  assert.equal(localizeReason('tr', 'category changed Mugs -> Teapots'), 'category changed Mugs -> Teapots');
});

test('TR TXT and HTML exports localize the BSR category-change reason; no raw English leaks', () => {
  const built = buildReportSections(bundle({ changes: [bsrChange(CAT_CHANGED)] }), { locale: 'tr' });
  const txt = renderReportText(built);
  const html = renderReportHtml(built);
  for (const out of [txt, html]) {
    assert.match(out, /kategori değişti \(Mugs -(>|&gt;) Teapots\); sıralama değişimi hesaplanmadı/);
    assert.doesNotMatch(out, /category changed|rank change not computed/);
    assert.doesNotMatch(out, /\b68\b/); // never a fabricated 128 -> 60 delta
  }
});

test('EN TXT and HTML exports keep the original English reason', () => {
  const built = buildReportSections(bundle({ changes: [bsrChange(CAT_CHANGED)] }), { locale: 'en' });
  assert.match(renderReportText(built), /Best Sellers Rank: category changed \(Mugs -> Teapots\); rank change not computed/);
  assert.match(renderReportHtml(built), /category changed \(Mugs -&gt; Teapots\); rank change not computed/);
});

test('TR TXT saved heading uses Turkish uppercase (GEÇMİŞ), EN heading unchanged', () => {
  const tr = renderReportText(buildReportSections(bundle({ saved: SAVED }), { locale: 'tr' }));
  assert.match(tr, /^KAYITLI GEÇMİŞ SONUÇ$/m);
  assert.doesNotMatch(tr, /GEÇMIŞ/);
  const en = renderReportText(buildReportSections(bundle({ saved: SAVED }), { locale: 'en' }));
  assert.match(en, /^SAVED HISTORICAL RESULT$/m);
  assert.doesNotMatch(en, /İ/);
});

test('TR HTML keeps the mixed-case heading and lang="tr" for CSS uppercase', () => {
  const html = renderReportHtml(buildReportSections(bundle({ saved: SAVED }), { locale: 'tr' }));
  assert.match(html, /<html lang="tr">/);
  assert.match(html, /<h2>Kayıtlı geçmiş sonuç<\/h2>/);
});

// --- L-1: the analyzer's actual invalid-evidence reason ---------------------

const INVALID_REASON = 'category_rank evidence contains no valid category and positive integer rank';
const INVALID_REASON_TR = 'kategori sıralaması (BSR) kanıtı geçerli bir kategori ve pozitif tam sayı sıralaması içermiyor';

function analyzedBsr(entries) {
  const row = { id: 'e-bsr', evidence_type: 'category_rank', raw_value: JSON.stringify(entries), normalized_value: JSON.stringify(entries), confidence: null };
  return analyzeListingSnapshot({ evidence: [row] }).metrics.find((m) => m.key === 'category_rank');
}

test('L-1: every reason the BSR analyzer emits has a Turkish translation; EN stays verbatim', () => {
  const invalid = analyzedBsr([{ category: '', rank: 0 }, { category: 'Mugs', rank: '12.5' }]);
  const missing = analyzeListingSnapshot({ evidence: [] }).metrics.find((m) => m.key === 'category_rank');
  assert.equal(invalid.reason, INVALID_REASON);
  assert.equal(localizeReason('tr', invalid.reason), INVALID_REASON_TR);
  assert.equal(localizeReason('en', invalid.reason), INVALID_REASON);
  assert.equal(localizeReason('tr', missing.reason), 'kategori sıralaması (BSR) kanıtı yakalanmadı');
  assert.equal(localizeReason('en', missing.reason), 'no category_rank evidence captured');
});

test('L-1: TR TXT/HTML export of a real UNAVAILABLE BSR metric shows the Turkish reason, EN the original', () => {
  const metric = analyzedBsr([{ category: 'Mugs', rank: '-5' }]);
  assert.equal(metric.state, 'UNAVAILABLE');
  const b = bundle();
  b.reportModel.metrics = [metric];
  const tr = buildReportSections(b, { locale: 'tr' });
  for (const out of [renderReportText(tr), renderReportHtml(tr)]) {
    assert.ok(out.includes(`Kategori sıralaması (BSR): ${INVALID_REASON_TR}`), out);
    assert.ok(!out.includes(INVALID_REASON));
  }
  const en = buildReportSections(b, { locale: 'en' });
  for (const out of [renderReportText(en), renderReportHtml(en)]) {
    assert.ok(out.includes(`Best Sellers Rank: ${INVALID_REASON}`));
  }
});

// --- M-1: export messaging for a trend-ineligible BSR history --------------

test('M-1: export of a BSR history on a repeated source time states no trend verdict and stays neutral (EN/TR)', () => {
  const observedAt = '2026-10-12T00:00:00.000Z';
  const point = (i, rank) => ({
    analysisId: `a${i}`,
    generatedAt: `2026-10-13T0${i}:00:00.000Z`,
    metrics: [
      { key: 'category_rank', label: 'Best Sellers Rank', state: 'AVAILABLE', value: { category: 'Mugs', rank, ranks: [{ category: 'Mugs', rank }] }, unit: 'Mugs', evidenceIds: [] },
      { key: 'source_freshness', label: 'Source freshness', state: 'AVAILABLE', value: { ageHours: 1, tier: 'fresh', observedAt }, evidenceIds: [] },
    ],
  });
  const metricHistory = buildMetricHistory({ analyses: [point(0, 141), point(1, 94)] });
  assert.equal(metricHistory.sourceObservations.trendEligible, false);
  for (const locale of ['en', 'tr']) {
    const b = bundle();
    b.metricHistory = metricHistory;
    const built = buildReportSections(b, { locale });
    for (const out of [renderReportText(built), renderReportHtml(built)]) {
      assert.ok(out.includes(t(locale, 'history.noTrendVerdict')), `${locale}: no-verdict notice`);
      assert.ok(out.includes(t(locale, 'history.sharedTimeWarning')), `${locale}: shared-time warning`);
      assert.doesNotMatch(out, /improv|regress|iyileş|geril/i, `${locale}: no rank verdict words`);
    }
    assert.match(renderReportText(built), locale === 'en' ? /141 → 94 \[decreasing\]/ : /141 → 94 \[düşüyor\]/);
  }
});
