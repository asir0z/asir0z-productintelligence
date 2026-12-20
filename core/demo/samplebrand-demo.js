#!/usr/bin/env node
// Samplebrand demo (2026-10-11): one offline command over existing surfaces.
//
//   npm run demo:samplebrand                 (from core/)
//   node demo/samplebrand-demo.js [--out <dir>] [--no-html]
//
// DEMO / SYNTHETIC. Every product, price, review, competitor and seller-data
// value comes from invented fixtures (test/fixtures, demo/fixtures). Nothing
// here is real Samplebrand data; "Demo Samplebrand Store" is a placeholder name.
//
// Safety: a fresh temporary database only (the application database is
// refused for this process), every key/token-like variable is removed from
// this process's environment, and nothing is fetched: the HTML report is
// rendered locally from the scenario contracts (demo/samplebrand-report.js).
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.PI_FORBID_DEFAULT_DB = '1';
for (const key of Object.keys(process.env)) {
  if (/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)S?$/i.test(key) || /^LAGRANGE_AMAZON_/.test(key)
    || ['PI_INTELLIGENCE_PROVIDER', 'PI_CORE_ALLOW_NEW_APIFY_RUN', 'LAGRANGE_OPENAI_LIVE_TEST'].includes(key)) delete process.env[key];
}

const { runProductIntelligence } = await import('../src/application/run-product-intelligence.js');
const { createExplicitAmazonIdentityResolver, importAmazonSalesAndTraffic } = await import('../src/application/import-amazon-sales-traffic.js');
const { bootstrapDefaultContext } = await import('../src/application/bootstrap-context.js');
const { initDb, openReadOnlyDb } = await import('../src/persistence/db.js');
const { createRepository } = await import('../src/persistence/repository.js');
const { renderSamplebrandDemoHtml } = await import('./samplebrand-report.js');

const CORE = join(dirname(fileURLToPath(import.meta.url)), '..');
const AMAZON = join(CORE, 'test', 'fixtures', 'amazon');
const SP_API = join(CORE, 'test', 'fixtures', 'amazon-sp-api');
const SUBJECT = { asin: 'B0FIXTURE1', fixture: join(AMAZON, 'raw-product.json') };
const STRONG = { asin: 'B0COMPETE1', fixture: join(AMAZON, 'raw-product-competitor.json') };
const WEAK = { asin: 'B0DEMOWEAK', fixture: join(CORE, 'demo', 'fixtures', 'competitor-weaker.synthetic.json') };
const US = 'ATVPDKIKX0DER';

// ------------------------------------------------------------------ output
const args = process.argv.slice(2);
const outArg = args.indexOf('--out');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const outDir = resolve(outArg >= 0 ? args[outArg + 1] : join(tmpdir(), `lagrange-samplebrand-demo-${stamp}`));
const html = !args.includes('--no-html');

const BANNER = 'DEMO / SYNTHETIC: bütün değerler uydurma fixture verisidir; gerçek Samplebrand satış, trafik veya kârlılık verisi DEĞİLDİR.';
const line = (s = '') => console.log(s);
const h1 = (s) => { line(); line('='.repeat(78)); line(s); line('='.repeat(78)); };
const h2 = (s) => { line(); line(`-- ${s}`); };
const pct = (x, d = 1) => (typeof x === 'number' ? `%${(x * 100).toFixed(d)}` : '?');
const metricOf = (c, key) => c.intelligence.metrics.find((m) => m.key === key);
const decisionsOf = (c) => [c.decisions.primaryDecision, ...c.decisions.alternatives].filter(Boolean);
const DELTA_TR = { ADVANTAGE: 'AVANTAJ', DISADVANTAGE: 'DEZAVANTAJ', PARITY: 'EŞİT', INCOMPARABLE: 'KARŞILAŞTIRILAMAZ' };
const silent = () => {};

function shortValue(dim, v) {
  if (v.state !== 'AVAILABLE') return 'yok';
  if (typeof v.scalarValue === 'number') return `${v.scalarValue}${v.unit && v.unit !== 'ratio' ? ` ${v.unit}` : ''}`;
  return JSON.stringify(v.value).slice(0, 24);
}

function categoryRank(dbPath, asin) {
  const db = openReadOnlyDb(dbPath);
  try {
    const row = db.prepare(
      `SELECT e.normalized_value AS v FROM evidence e JOIN listings l ON l.id = e.listing_id
       WHERE l.external_id = ? AND e.evidence_type = 'category_rank' ORDER BY e.rowid DESC LIMIT 1`
    ).get(asin);
    return row ? JSON.parse(row.v) : null;
  } finally {
    db.close();
  }
}

async function analyze(dbPath, { subjectFixture, competitors }) {
  const result = await runProductIntelligence({
    input: SUBJECT.asin,
    competitorInputs: competitors.map((c) => c.asin),
    fixturePath: subjectFixture,
    competitorFixturePaths: competitors.map((c) => c.fixture ?? null),
    apifyToken: null,
    requestSource: 'demo',
    dbPath,
    eventSink: silent,
  });
  if (!result.ok) throw new Error(`analysis failed: ${result.error?.code ?? 'UNKNOWN'}`);
  return result.deliveryContract;
}

function printDecision(item, n) {
  line(`  ${n}. [${item.classification}] öncelik=${item.priority} güven=${item.confidence} yeterlilik=${item.decisionSufficiency}`);
  line(`     Gözlem   : ${item.observation}`);
  if (item.context) line(`     Bağlam   : ${item.context}`);
  line(`     Öneri    : ${item.opportunity}`);
  if (item.expectedOutcome) line(`     Beklenen : ${item.expectedOutcome}`);
  if (item.verificationMetricKeys?.length) line(`     Doğrulama: ${item.verificationMetricKeys.join(', ')}`);
  for (const gap of item.knowledgeGaps ?? []) line(`     Bilgi eksiği: ${gap}`);
  for (const next of item.nextBestInformation ?? []) line(`     Sonraki en iyi bilgi: ${next}`);
}

// --------------------------------------------- Part 3 helper (fixture import)
function importSellerFixture(dbPath, file, { reportId, fetchedAt }) {
  const text = readFileSync(join(SP_API, file), 'utf8');
  const db = initDb(dbPath);
  try {
    const repo = createRepository(db);
    const { tenant, channelAccount } = bootstrapDefaultContext(db, repo);
    // The fixture report also carries a sibling child ASIN; it maps to its own listing.
    if (!repo.getListingByExternalId({ channelAccountId: channelAccount.id, externalId: 'B0SIBLING2' })) {
      repo.upsertListing({ channelAccountId: channelAccount.id, canonicalProductId: repo.createCanonicalProduct({ tenantId: tenant.id, name: 'sibling' }).id, platform: 'amazon', externalId: 'B0SIBLING2' });
    }
    const identityResolver = createExplicitAmazonIdentityResolver({
      repo,
      channelAccountId: channelAccount.id,
      mapping: { [`${US}:B0FIXTURE1`]: 'B0FIXTURE1', [`${US}:B0SIBLING2`]: 'B0SIBLING2' },
    });
    return importAmazonSalesAndTraffic(JSON.parse(text), {
      accountRef: 'demo-synthetic', marketplaceId: US, reportId, reportDocumentId: `demo.${reportId}`,
      documentSha256: createHash('sha256').update(text).digest('hex'), fetchedAt,
    }, { db, repo, identityResolver });
  } finally {
    db.close();
  }
}

// --------------------------------------------------------------------- run
const workDir = mkdtempSync(join(tmpdir(), 'lagrange-samplebrand-db-'));
const dbPath = join(workDir, 'demo.db');
try {
  h1('LAGRANGE · Samplebrand demo (2026-10-11)');
  line(BANNER);
  line(`Geçici veritabanı: ${dbPath} (demo sonunda silinir)`);

  // ============================================================ 1. MARKET
  const market = await analyze(dbPath, { subjectFixture: SUBJECT.fixture, competitors: [STRONG] });
  h1('1. PAZAR ANALİZİ: ürün, fiyat, puan, yorum, BSR, rakip');
  const price = metricOf(market, 'price_observation')?.value;
  const discount = metricOf(market, 'discount_relation')?.value;
  const rating = metricOf(market, 'rating_quality')?.value;
  const reviews = metricOf(market, 'review_volume')?.value;
  const sat = metricOf(market, 'customer_satisfaction')?.value;
  line(`Ürün   : ${market.summary.title} (${market.subject.externalId}), marka ${market.summary.brand}`);
  line(`Satıcı : ${metricOf(market, 'seller_availability')?.value?.sellerName ?? '?'} (yer tutucu isim)`);
  if (price) line(`Fiyat  : ${price.amount} ${price.currency}${discount ? ` (liste ${discount.listPrice} ${discount.currency}, indirim %${discount.discountPct})` : ''}`);
  if (rating && reviews) line(`Puan   : ${rating.rating}/5, ${reviews.count} değerlendirme`);
  if (sat) line(`Memnuniyet: memnun ${pct(sat.satisfiedShare)}, memnun değil ${pct(sat.dissatisfiedShare)}, net ${pct(sat.netSatisfaction)} (${sat.tier})`);
  for (const [label, asin] of [['BSR (bizim)', SUBJECT.asin], ['BSR (rakip)', STRONG.asin]]) {
    const ranks = categoryRank(dbPath, asin);
    line(`${label}: ${ranks ? ranks.map((r) => `${r.category} #${r.rank}`).join(', ') : 'yok'}`);
  }
  line('  Not: BSR bir metrik (category_rank) ve rakiple karşılaştırılıyor, ama henüz karar girdisi değil.');
  h2('Müşteri temaları (yorumlardan, alıntılarıyla)');
  for (const t of market.intelligence.customerThemes) line(`  ${t.sentiment === 'negative' ? '−' : '+'} ${t.theme}: ${t.summary} (${t.quoteCount} alıntı, ör. "${t.quotes[0]}")`);
  h2(`Rakip karşılaştırması: ${STRONG.asin} (sentetik, kitlesel pazar ürünü)`);
  const subjectId = market.intelligence.comparison.subjects[0].id;
  for (const dim of market.intelligence.comparison.dimensions) {
    const ours = dim.values.find((v) => v.subjectId === subjectId);
    const theirs = dim.values.find((v) => v.subjectId !== subjectId);
    line(`  ${dim.label.padEnd(40)} bizim=${shortValue(dim, ours).padEnd(15)} rakip=${shortValue(dim, theirs).padEnd(15)} → ${DELTA_TR[ours.deltaClassification] ?? ours.deltaClassification}`);
  }
  line('  Not: her boyut tek başına "daha iyi ürün" anlamına gelmez; motor bunu her satırda açıkça sınırlar.');
  line('  Fiyatta "dezavantaj" yalnızca yöndür (daha yüksek fiyat); el yapımı konumlandırma için bilinçli bir tercih olabilir.');

  // ======================================================== 2. DECISIONS
  h1('2. KARAR ZEKÂSI: OPPORTUNITY / THREAT / ADVANTAGE / WEAKNESS');
  line(`Karar yeterliliği (genel): ${market.decisions.sufficiency}; veri bütünlüğü: ${market.quality.dataCompleteness}`);
  h2(`Senaryo A: güçlü rakibe karşı (${STRONG.asin})`);
  decisionsOf(market).forEach((d, i) => printDecision(d, i + 1));

  const versusWeak = await analyze(dbPath, { subjectFixture: SUBJECT.fixture, competitors: [WEAK] });
  h2(`Senaryo B: daha zayıf bir rakibe karşı (${WEAK.asin}, yalnızca demo için SENTETİK)`);
  decisionsOf(versusWeak).forEach((d, i) => printDecision(d, i + 1));

  const seen = new Set([...decisionsOf(market), ...decisionsOf(versusWeak)].map((d) => d.classification));
  h2('Sınıf kapsamı');
  for (const cls of ['OPPORTUNITY', 'THREAT', 'ADVANTAGE', 'WEAKNESS']) {
    line(`  ${cls.padEnd(12)} ${seen.has(cls) ? 'üretildi' : cls === 'THREAT' ? 'sözleşmede tanımlı; mevcut kurallar henüz üretmiyor' : 'bu senaryolarda üretilmedi'}`);
  }

  // ====================================================== 3. SELLER DATA
  h1('3. SATICI VERİSİ: SP-API Sales & Traffic (fixture, SENTETİK)');
  line('Gerçek bağlantı kurulduğunda aynı içe aktarma sınırı kullanılır; burada resmi şema biçimindeki uydurma raporlar yükleniyor.');
  const jan = importSellerFixture(dbPath, 'sales-traffic-2026-01-us.json', { reportId: 'DEMO-2026-01', fetchedAt: '2026-02-03T08:00:00.000Z' });
  const feb = importSellerFixture(dbPath, 'sales-traffic-2026-02-us-zero.json', { reportId: 'DEMO-2026-02', fetchedAt: '2026-03-03T08:00:00.000Z' });
  line(`İçe aktarma: Ocak=${jan.batchStatus}, Şubat (sıfır aktivite)=${feb.batchStatus}`);
  const seller = await analyze(dbPath, { subjectFixture: null, competitors: [{ asin: STRONG.asin }] });
  line(`Yeniden analiz (REUSE): sağlayıcı çağrısı=${seller.execution.telemetry.acquisitionAttempted}, model çağrısı=${seller.execution.telemetry.modelAttempted}`);
  h2('Eklenen metrikler');
  const units = metricOf(seller, 'units_sold')?.value;
  const sessions = metricOf(seller, 'storefront_sessions')?.value;
  const views = metricOf(seller, 'product_view_count')?.value;
  const purchases = metricOf(seller, 'purchase_count')?.value;
  const conv = metricOf(seller, 'session_to_purchase_rate')?.value;
  if (units) line(`  Satılan adet            : ${units.count}`);
  if (sessions) line(`  Oturum (sessions)       : ${sessions.count}`);
  if (views) line(`  Sayfa görüntüleme       : ${views.count}`);
  if (purchases) line(`  Sipariş kalemi          : ${purchases.count} (adet değil)`);
  if (conv) line(`  Oturum→satın alma oranı : ${pct(conv.rate, 2)}`);
  line(`  Hâlâ bilinmeyen (sıfır değil): ${seller.limitations.unavailableMetrics.join(', ')}`);
  line(`Kanıt kapsamı (ölçülen / uygulanabilir metrik): ${market.quality.dataCompleteness} → ${seller.quality.dataCompleteness}`);
  line('  Payda genişledi (yeni metrik aileleri uygulanabilir oldu); bu bir kapsam yüzdesi iyileşmesi değildir.');
  h2('Kararlar satıcı verisiyle nasıl değişti');
  for (const after of decisionsOf(seller)) {
    const before = decisionsOf(market).find((d) => d.observation === after.observation);
    line(`  [${after.classification}] ${after.observation.slice(0, 70)}…`);
    line(`     yeterlilik ${before?.decisionSufficiency ?? '-'} → ${after.decisionSufficiency}; doğrulama metrikleri: ${after.verificationMetricKeys.join(', ')}`);
    const narrowed = before && JSON.stringify(before.knowledgeGaps) !== JSON.stringify(after.knowledgeGaps);
    line(`     bilgi eksiği ${narrowed ? 'DARALDI (yeni kanıtla)' : 'değişmedi'}`);
    if (narrowed) for (const gap of before.knowledgeGaps) line(`     Önce : ${gap}`);
    for (const gap of after.knowledgeGaps) line(`     ${narrowed ? 'Sonra' : 'Eksik'}: ${gap}`);
  }
  line('  Gelir (grossRevenue) bilinçli olarak BİLİNMİYOR: Amazon tutarının vergi içerip içermediği canlı raporla doğrulanmadı.');

  // ============================================================ outputs
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'contract-1-market.json'), JSON.stringify(market, null, 2));
  writeFileSync(join(outDir, 'contract-2-versus-weaker.json'), JSON.stringify(versusWeak, null, 2));
  writeFileSync(join(outDir, 'contract-3-seller-data.json'), JSON.stringify(seller, null, 2));
  let reportPath = null;
  if (html) {
    const ranks = { subject: categoryRank(dbPath, SUBJECT.asin), strong: categoryRank(dbPath, STRONG.asin), weak: categoryRank(dbPath, WEAK.asin) };
    const report = renderSamplebrandDemoHtml({ market, versusWeak, seller, ranks });
    if (report.untranslated.length > 0) {
      line();
      line(`UYARI: ${report.untranslated.length} motor cümlesi Türkçeye eşlenmedi; raporda "EN" etiketiyle gösteriliyor.`);
    }
    reportPath = join(outDir, 'samplebrand-demo-report.tr.html');
    writeFileSync(reportPath, report.html);
  }
  h1('ÇIKTILAR');
  line(`Klasör: ${outDir}`);
  line('  contract-*.json: ProductIntelligenceResponse v1.0 (her senaryo)');
  if (reportPath) line(`  HTML rapor (A + B + C senaryoları, Türkçe): ${reportPath}`);
  line();
  line(BANNER);
} finally {
  try { rmSync(workDir, { recursive: true, force: true }); } catch {}
}
