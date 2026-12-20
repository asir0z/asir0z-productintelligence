import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildReportSections,
  renderReportText,
  renderReportHtml,
  exportFilename,
} from '../src/rendering/report-export.js';

// A compact but representative /v1/amazon/history bundle.
function bundle(overrides = {}) {
  const reportModel = {
    identity: { platform: 'amazon', externalId: 'B0FIXTURE1', canonicalUrl: 'https://amazon.ca/dp/B0FIXTURE1', marketplace: 'CA' },
    summary: { title: 'Demo Handmade Ceramic Mug', brand: 'Demo Samplebrand', metricCount: 15, availableMetricCount: 13 },
    metrics: [
      { key: 'price_observation', label: 'Price observation', state: 'AVAILABLE', value: { amount: 34.9, currency: 'USD' }, reason: null },
      { key: 'rating_quality', label: 'Rating quality', state: 'AVAILABLE', value: { rating: 4.4, tier: 'good' }, reason: null },
      { key: 'review_volume', label: 'Review volume', state: 'AVAILABLE', value: { count: 246, tier: 'high' }, reason: null },
      {
        key: 'customer_satisfaction',
        label: 'Customer satisfaction',
        state: 'AVAILABLE',
        value: { satisfiedShare: 0.82, dissatisfiedShare: 0.09, neutralShare: 0.09, netSatisfaction: 0.73, tier: 'solid', evidenceStrength: 'high' },
        reason: null,
      },
      { key: 'evidence_confidence', label: 'Evidence confidence', state: 'UNAVAILABLE', value: null, reason: 'no evidence row carries an explicit confidence score' },
    ],
    findings: [{ finding_type: 'notable_discount', claim: 'Priced 12.53% below list price.' }],
    sourceMetadata: {
      analyzer: 'deterministic-v1',
      intelligenceMode: 'DETERMINISTIC_ONLY',
      snapshotId: 'snap-secret-uuid',
      analysisId: 'ana-secret-uuid',
      warnings: ['evidence confidence unknown: no evidence row carries an explicit confidence score'],
      provenance: { sourceReference: 'fixture:/Users/developer/Projects/secret/core/test/fixtures/amazon/raw-product.json' },
    },
    changeSince: null,
    generatedAt: '2026-09-05T18:00:00.000Z',
  };
  return {
    reportModel,
    history: { baseline: null, summary: { note: 'First analysis — no baseline yet.' }, changes: [] },
    metricHistory: null,
    ratingTrajectory: null,
    satisfactionDrivers: null,
    ...overrides,
  };
}

// --- structure ----------------------------------------------------------

test('buildReportSections requires a reportModel', () => {
  assert.throws(() => buildReportSections({}), /requires a bundle with a reportModel/);
  assert.throws(() => buildReportSections(null), /requires a bundle with a reportModel/);
});

test('text report has the Lagrange / PORTFOLIO header and the expected sections', () => {
  const text = renderReportText(buildReportSections(bundle()));
  assert.match(text, /LAGRANGE — PRODUCT INTELLIGENCE REPORT/);
  assert.match(text, /Product Intelligence by PORTFOLIO/);
  assert.match(text, /Demo Handmade Ceramic Mug/);
  assert.match(text, /B0FIXTURE1/);
  for (const heading of ['PRODUCT', 'PRICE', 'RATINGS & REVIEWS', 'DATA QUALITY', 'CUSTOMER SATISFACTION', 'WHAT MOVED', 'RATING TRAJECTORY', 'FINDINGS', 'WARNINGS', 'HISTORY', 'UNAVAILABLE DATA']) {
    assert.match(text, new RegExp(heading));
  }
});

test('an UNAVAILABLE metric renders its reason, never a fabricated 0', () => {
  const text = renderReportText(buildReportSections(bundle()));
  assert.match(text, /Evidence confidence: unavailable — no evidence row carries an explicit confidence score/);
  // the UNAVAILABLE-data section calls it out again explicitly
  assert.match(text, /UNAVAILABLE DATA[\s\S]*Evidence confidence: no evidence row carries an explicit confidence score/);
});

test('missing history / drivers / trajectory say so plainly', () => {
  const text = renderReportText(buildReportSections(bundle()));
  assert.match(text, /WHAT MOVED\n-+\nNeeds at least two analyses/);
  assert.match(text, /RATING TRAJECTORY\n-+\nNeeds at least two analyses/);
  assert.match(text, /HISTORY\n-+\nNeeds at least two analyses/);
});

test('history export distinguishes analyses from shared source-observation times', () => {
  const b = bundle({
    metricHistory: {
      analysisCount: 3,
      firstAnalysisAt: '2026-09-01T00:00:00.000Z',
      lastAnalysisAt: '2026-09-03T00:00:00.000Z',
      spanHours: 48,
      sourceObservations: {
        knownAnalysisCount: 3,
        distinctSourceObservationCount: 2,
        unknownAnalysisCount: 0,
        sharedSourceObservationTime: true,
        trendEligible: false,
        trendIneligibilityReason: 'shared_source_time',
      },
      metrics: [],
    },
  });
  const text = renderReportText(buildReportSections(b));

  assert.match(text, /3 analyses, 2026-09-01T00:00:00.000Z/);
  assert.match(text, /2 distinct source observation time\(s\)/);
  assert.match(text, /Some analyses share a source observation time and may reuse evidence/);
  assert.match(text, /No marketplace-trend verdict/);
});

// --- security ---------------------------------------------------------

test('no internal path / id / provenance string ever reaches the output', () => {
  const built = buildReportSections(bundle());
  const text = renderReportText(built);
  const html = renderReportHtml(built);
  for (const out of [text, html]) {
    assert.doesNotMatch(out, /\/Users\//);
    assert.doesNotMatch(out, /fixture:\//);
    assert.doesNotMatch(out, /snap-secret-uuid/);
    assert.doesNotMatch(out, /ana-secret-uuid/);
    assert.doesNotMatch(out, /raw-product\.json/);
  }
  // the coarse, safe label is used instead
  assert.match(text, /Data:\s+fixture capture \(sample data\)/);
});

test('a reused-run provenance renders a safe label, not the run/dataset ids', () => {
  const b = bundle();
  b.reportModel.sourceMetadata.provenance = { sourceReference: 'apify:run:RUN123/dataset:DS456', reused: true };
  const text = renderReportText(buildReportSections(b));
  assert.match(text, /reused marketplace capture/);
  assert.doesNotMatch(text, /RUN123/);
  assert.doesNotMatch(text, /DS456/);
});

test('a canonicalUrl is only emitted when it is a plain https amazon /dp/ URL', () => {
  const b = bundle();
  b.reportModel.identity.canonicalUrl = 'javascript:alert(1)//amazon.com/dp/B0FIXTURE1';
  const text = renderReportText(buildReportSections(b));
  assert.doesNotMatch(text, /javascript:/);
  assert.doesNotMatch(text, /Source URL/);
});

// --- html -----------------------------------------------------------

test('html is a self-contained document with a title and no unresolved template markers', () => {
  const html = renderReportHtml(buildReportSections(bundle()));
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<title>Lagrange B0FIXTURE1 2026-09-05<\/title>/);
  assert.match(html, /<style>/); // inline CSS, nothing external
  assert.doesNotMatch(html, /\{\{[a-z_]+\}\}/i);
  assert.doesNotMatch(html, /<link|<script src=/i);
});

test('html escapes markup in a hostile product title', () => {
  const b = bundle();
  b.reportModel.summary.title = '<img src=x onerror=alert(1)> & "quoted"';
  const html = renderReportHtml(buildReportSections(b));
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;quoted&quot;/);
});

// --- turkish / long title --------------------------------------------

test('Turkish characters pass through the text report verbatim (UTF-8)', () => {
  const b = bundle();
  b.reportModel.summary.title = 'Ürün İğnesi — şöğüçÇ Ölçü';
  const text = renderReportText(buildReportSections(b));
  assert.match(text, /Ürün İğnesi — şöğüçÇ Ölçü/);
});

test('a very long product title does not throw and is present', () => {
  const b = bundle();
  b.reportModel.summary.title = 'A'.repeat(600);
  const text = renderReportText(buildReportSections(b));
  assert.match(text, /A{600}/);
});

// --- filename -------------------------------------------------------

test('exportFilename is Lagrange_<asin>_<date>.<ext>, sanitized', () => {
  assert.equal(exportFilename(bundle(), 'txt'), 'Lagrange_B0FIXTURE1_2026-09-05.txt');
  assert.equal(exportFilename(bundle(), 'html'), 'Lagrange_B0FIXTURE1_2026-09-05.html');

  const evil = bundle();
  evil.reportModel.identity.externalId = '../../../etc/passwd';
  assert.equal(exportFilename(evil, 'txt'), `Lagrange_report_2026-09-05.txt`);

  const badExt = exportFilename(bundle(), '../sh');
  assert.equal(badExt, 'Lagrange_B0FIXTURE1_2026-09-05.txt');
});

test('renderReportText is deterministic for the same bundle', () => {
  const b = bundle();
  assert.equal(renderReportText(buildReportSections(b)), renderReportText(buildReportSections(b)));
});

// --- localization (tr) ------------------------------------------------------

test('tr locale localizes headings, labels, vocabulary and the unavailable reason', () => {
  const en = renderReportText(buildReportSections(bundle(), { locale: 'en' }));
  const tr = renderReportText(buildReportSections(bundle(), { locale: 'tr' }));

  assert.notEqual(en, tr, 'tr output must differ from en (content, not just <html lang>)');

  // Turkish document chrome + section headings (uppercased by the renderer)
  assert.match(tr, /LAGRANGE — ÜRÜN ZEKÂSI RAPORU/);
  assert.match(tr, /PORTFOLIO Ürün Zekâsı/);
  assert.match(tr, /^ÜRÜN$/m);
  assert.match(tr, /^FİYAT$/m); // locale-correct Turkish uppercase (i -> İ)
  assert.match(tr, /MÜŞTER[İIı] MEMNUN[İIı]YET[İIı]/);
  assert.match(tr, /B[İIı]L[İIı]NMEYEN VER[İIı]LER/);

  // Turkish row labels
  assert.match(tr, /Pazar yeri: /);
  assert.match(tr, /Puan: 4\.4 yıldız \(iyi\)/);
  assert.match(tr, /Yorum hacmi: 246 yorum \(yüksek\)/);
  assert.match(tr, /Seviye: sağlam/);

  // Turkish "unavailable — <reason>" (never a fabricated 0)
  assert.match(tr, /Kanıt güveni: bilinmiyor — /);
  assert.doesNotMatch(tr, /unavailable — /);

  // no leftover English section headings
  assert.doesNotMatch(tr, /\bCUSTOMER SATISFACTION\b|\bRATING TRAJECTORY\b|\bUNAVAILABLE DATA\b/);
});

test('tr locale still leaks nothing internal and keeps the safe source label', () => {
  const built = buildReportSections(bundle(), { locale: 'tr' });
  const text = renderReportText(built);
  const html = renderReportHtml(built);
  for (const out of [text, html]) {
    assert.doesNotMatch(out, /\/Users\//);
    assert.doesNotMatch(out, /fixture:\//);
    assert.doesNotMatch(out, /snap-secret-uuid/);
    assert.doesNotMatch(out, /ana-secret-uuid/);
  }
  assert.match(text, /Veri:\s+örnek kayıt \(örnek veri\)/);
  assert.match(html, /<html lang="tr">/);
  assert.match(html, /Yazdır \/ PDF olarak kaydet/);
});

test('a currency-incomparable change never leaks raw English into a tr report, and never a fabricated delta', () => {
  const changeSince = {
    previousAnalysisId: 'prev-1',
    previousGeneratedAt: '2026-09-01T00:00:00.000Z',
    changeCount: 1,
    changes: [
      {
        key: 'price_observation',
        label: 'Price observation',
        changeType: 'incomparable',
        field: 'amount',
        from: 100,
        to: 400,
        fromUnit: 'USD',
        toUnit: 'TRY',
        note: 'currency changed (USD -> TRY); numeric price change not computed',
        summary: 'Price observation: currency changed (USD -> TRY); numeric price change not computed',
      },
    ],
  };
  const enBundle = bundle();
  enBundle.reportModel.changeSince = changeSince;
  const trBundle = bundle();
  trBundle.reportModel.changeSince = changeSince;

  const en = renderReportText(buildReportSections(enBundle, { locale: 'en' }));
  const tr = renderReportText(buildReportSections(trBundle, { locale: 'tr' }));

  assert.match(en, /Price observation: currency changed \(USD -> TRY\); numeric price change not computed/);
  assert.match(tr, /Fiyat gözlemi: para birimi değişti \(USD -> TRY\); sayısal fiyat değişimi hesaplanmadı/);
  // never a fabricated "300" or "+300%" delta from blending 100 USD and 400 TRY
  assert.doesNotMatch(tr, /\b300\b/);
  assert.doesNotMatch(en, /\b300\b/);
  assert.doesNotMatch(tr, /numeric price change not computed/); // no raw English leak
});

test('a currency-incomparable price/list-price coherence change localizes without a raw English leak', () => {
  const changeSince = {
    previousAnalysisId: 'prev-1',
    previousGeneratedAt: '2026-09-01T00:00:00.000Z',
    changeCount: 1,
    changes: [
      {
        key: 'price_list_price_coherence',
        label: 'Price vs list-price coherence',
        changeType: 'incomparable',
        field: 'difference',
        from: 5,
        to: -40,
        fromUnit: 'USD',
        toUnit: 'TRY',
        note: 'currency changed (USD -> TRY); numeric change not computed',
        summary: 'Price vs list-price coherence: currency changed (USD -> TRY); numeric change not computed',
      },
    ],
  };
  const trBundle = bundle();
  trBundle.reportModel.changeSince = changeSince;
  const tr = renderReportText(buildReportSections(trBundle, { locale: 'tr' }));
  assert.match(tr, /para birimi değişti \(USD -> TRY\); sayısal değişim hesaplanmadı/);
  assert.doesNotMatch(tr, /numeric change not computed/);
});

test('an unknown locale falls back to en', () => {
  const en = renderReportText(buildReportSections(bundle(), { locale: 'en' }));
  const weird = renderReportText(buildReportSections(bundle(), { locale: 'de' }));
  assert.equal(en, weird);
});

test('en output is unchanged by the localization refactor (spot checks)', () => {
  const text = renderReportText(buildReportSections(bundle(), { locale: 'en' }));
  assert.match(text, /Rating: 4\.4 stars \(good\)/);
  assert.match(text, /Review volume: 246 reviews \(high\)/);
  assert.match(text, /Evidence confidence: unavailable — no evidence row carries an explicit confidence score/);
});

// --- provider interpretations (AI section) ---------------------------------

function providerBundle(sourceOverrides = {}, insights = []) {
  const b = bundle();
  b.reportModel.findings = [{ id: 'f-1', finding_type: 'notable_discount', claim: 'Priced 12.53% below list price.' }];
  b.reportModel.customerThemes = [{ evidenceId: 'ev-theme-1', theme: 'Glaze quality', polarity: 'praise' }];
  b.reportModel.intelligenceInsights = insights;
  b.reportModel.sourceMetadata = {
    ...b.reportModel.sourceMetadata,
    intelligenceMode: 'PROVIDER_SYNTHESIS',
    intelligenceProvider: 'openai',
    ...sourceOverrides,
  };
  return b;
}

test('deterministic-only reports carry no AI interpretation section (no-provider mode unchanged)', () => {
  for (const locale of ['en', 'tr']) {
    const built = buildReportSections(bundle(), { locale });
    assert.ok(!built.sections.some((s) => /AI interpretation|Yapay zekâ yorumu/.test(s.heading)));
  }
});

test('provider insights render verbatim with tier, provider and only their real cited evidence', () => {
  const b = providerBundle({}, [
    { id: 'i-1', provider: 'openai', tier: 'RECOMMENDED', summary: 'Lean on the discount in listing copy.',
      relatedMetricKeys: ['price_observation', 'invented-metric'], relatedFindingIds: ['f-1', 'invented-finding'],
      relatedThemeEvidenceIds: ['ev-theme-1'] },
    { id: 'i-2', provider: 'openai', tier: 'INFERRED', summary: 'Buyers appear price-sensitive.',
      relatedMetricKeys: [], relatedFindingIds: [], relatedThemeEvidenceIds: [] },
  ]);
  const text = renderReportText(buildReportSections(b, { locale: 'en' }));
  assert.match(text, /AI INTERPRETATION/);
  assert.match(text, /Provider: openai/);
  assert.match(text, /\[Recommendation · openai\] Lean on the discount in listing copy\. — cites: Price observation; .*Priced 12\.53% below list price\.; Glaze quality/);
  assert.match(text, /\[Inference · openai\] Buyers appear price-sensitive\. — no specific context cited\./);
  assert.doesNotMatch(text, /invented/);

  const tr = renderReportText(buildReportSections(b, { locale: 'tr' }));
  assert.match(tr, /YAPAY ZEKÂ YORUMU/);
  assert.match(tr, /\[Öneri · openai\] Lean on the discount in listing copy\. — dayanak: /);
  assert.match(tr, /\[Çıkarım · openai\] Buyers appear price-sensitive\. — belirli bir bağlam belirtilmemiş\./);
  assert.doesNotMatch(tr, /AI INTERPRETATION|cites:|no specific context/);
});

test('provider failure renders an explicit status and never leaks intelligenceError', () => {
  const b = providerBundle({ intelligenceMode: 'PROVIDER_UNAVAILABLE', intelligenceError: 'HTTP 503 from https://internal.example/v1 key=sk-secret' });
  for (const out of [renderReportText(buildReportSections(b)), renderReportHtml(buildReportSections(b))]) {
    assert.match(out, /AI interpretation is unavailable\. Deterministic metrics and findings remain available\./);
    assert.doesNotMatch(out, /503|internal\.example|sk-secret/);
  }
});

test('a provider that returned nothing says so instead of inventing content', () => {
  const text = renderReportText(buildReportSections(providerBundle({}, [])));
  assert.match(text, /The provider returned no usable interpretations for this evidence\./);
});

test('a legacy saved report without stored themes says "not stored", never "none found"', () => {
  for (const [locale, notStored, empty] of [
    ['en', /Customer themes were not stored in this legacy report/, /No customer themes found/],
    ['tr', /Bu eski raporda müşteri temaları kaydedilmemiş/, /Müşteri teması bulunamadı/],
  ]) {
    const legacy = bundle();
    legacy.reportModel.customerThemes = [];
    legacy.saved = { unavailableSections: ['customerThemes'] };
    const text = renderReportText(buildReportSections(legacy, { locale }));
    assert.match(text, notStored);
    assert.doesNotMatch(text, empty);

    const fresh = bundle();
    fresh.reportModel.customerThemes = [];
    assert.match(renderReportText(buildReportSections(fresh, { locale })), empty);
  }
});
