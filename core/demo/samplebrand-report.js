// Samplebrand demo report (v3): one self-contained Turkish HTML page with the
// three scenarios the demo engine produced. Pure function over the real
// ProductIntelligenceResponse v1.0 contracts: it formats and translates,
// it never computes a metric or a decision. No framework, no external asset.
//
// Translation is demo-layer only: the engine's own Turkish strings are used
// where they exist (decision-i18n, comparison-i18n, report-i18n); the
// remaining fixed engine sentences are mapped below. Anything unmapped is
// rendered in English, visibly tagged, and returned in `untranslated` so the
// demo test fails instead of silently mixing languages.
import { localizeDecisionItem } from '../src/rendering/decision-i18n.js';
import { localizeComparisonDimension } from '../src/rendering/comparison-i18n.js';
import { metricLabel, t, unitLabel } from '../src/rendering/report-i18n.js';

export const DEMO_BANNER = 'DEMO / SYNTHETIC: bütün değerler uydurma fixture verisidir; gerçek Samplebrand satış, trafik veya kârlılık verisi DEĞİLDİR.';
const UNKNOWN = 'Bilinmiyor';

// ------------------------------------------------------------ formatting
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (x, d = 2) => (typeof x === 'number' ? x.toLocaleString('tr-TR', { maximumFractionDigits: d }) : UNKNOWN);
const pct = (x, d = 2) => (typeof x === 'number' ? `%${num(x * 100, d)}` : UNKNOWN);
const date = (iso) => (iso ? iso.slice(0, 10) : UNKNOWN);

// A comparison scalar in business language: shares as percentages, percent
// fields as percentages, everything else with its unit.
function fmtScalar(value, unit) {
  if (typeof value !== 'number') return UNKNOWN;
  if (unit === 'ratio') return `%${num(value * 100, 1)}`;
  if (unit === 'percent') return `%${num(value, 2)}`;
  return `${num(value)} ${unitLabel('tr', unit) ?? ''}`.trim();
}

// A gap between two subjects. Differences of shares/percentages are
// percentage points (0.08 share gap = 8 yüzde puan), never "%8".
const GAP_FORMAT = {
  customer_satisfaction: (g) => `${num(g * 100, 1)} yüzde puan`,
  discount_relation: (g) => `${num(g, 2)} yüzde puan`,
  rating_quality: (g) => `${num(g, 1)} yıldız`,
  review_volume: (g) => `${num(g, 0)} yorum`,
};
const formatGap = (dimensionKey, gap) => (typeof gap === 'number' ? (GAP_FORMAT[dimensionKey] ?? ((g) => num(g)))(gap) : UNKNOWN);

// Internal field names that leak into engine narrative -> plain Turkish.
// Applied to engine-generated sentences only, never to source quotes.
const PLAIN_TERMS = [
  [/customer_satisfaction üzerindeki evidenceStrength/g, 'müşteri memnuniyeti ölçümündeki kanıt gücü'],
  [/\bevidenceStrength\b/g, 'kanıt gücü'],
  [/\bcustomer_satisfaction\b/g, 'müşteri memnuniyeti'],
  [/\bdata_completeness\b/g, 'veri bütünlüğü'],
];
const plain = (text) => PLAIN_TERMS.reduce((s, [re, to]) => s.replace(re, to), String(text ?? ''));

// Turkish explanations for the fixed fixture source texts. Shown next to the
// original, always labelled as a translation; the original is never altered.
const THEME_GLOSS = { packaging: 'ambalaj', 'handmade look': 'el yapımı görünüm', durability: 'dayanıklılık' };
const SOURCE_GLOSS = {
  'Multiple customers reported the box arriving damaged.': 'Birden fazla müşteri kutunun hasarlı ulaştığını bildirdi.',
  'Customers love the artisanal, handmade appearance.': 'Müşteriler zanaatkâr, el yapımı görünümü çok seviyor.',
  'Arrived with a cracked lid, packaging was too thin.': 'Kapağı çatlak geldi, ambalaj çok inceydi.',
  'Box was crushed in transit, mug was fine though.': 'Kutu taşımada ezilmiş, kupa ise sağlamdı.',
  'Beautiful handmade finish, looks better than the photos.': 'Güzel el yapımı işçilik, fotoğraflardan daha iyi görünüyor.',
  'Love the imperfections, feels unique.': 'Kusurlarını seviyorum, benzersiz hissettiriyor.',
};
const themeLabel = (name) => (THEME_GLOSS[name] ? `${THEME_GLOSS[name]} (“${name}”)` : `“${name}”`);
const gloss = (translation) => `<span class="gloss">Türkçe açıklama (çeviri): ${esc(translation)}</span>`;
// Glosses for every known source sentence embedded in an engine sentence.
function glossesIn(text) {
  const found = Object.entries(SOURCE_GLOSS).filter(([en]) => String(text ?? '').includes(en.slice(0, -1)));
  return found.map(([, trText]) => gloss(trText)).join(' ');
}

const LEVEL = { HIGH: 'YÜKSEK', MEDIUM: 'ORTA', LOW: 'DÜŞÜK' };
const SUFFICIENCY = { SUFFICIENT: 'YETERLİ', PARTIAL: 'KISMİ', INSUFFICIENT: 'YETERSİZ' };
const DELTA = { ADVANTAGE: 'Avantaj', DISADVANTAGE: 'Dezavantaj', PARITY: 'Eşit', INCOMPARABLE: 'Karşılaştırılamaz' };
const PRIORITY_REASON = {
  RECURRING_NEGATIVE_CUSTOMER_SIGNAL: 'Tekrarlayan olumsuz müşteri sinyali',
  RECURRING_POSITIVE_CUSTOMER_SIGNAL: 'Tekrarlayan olumlu müşteri sinyali',
  COMPETITIVE_DISADVANTAGE: 'Rekabet dezavantajı',
  COMPETITIVE_ADVANTAGE: 'Rekabet avantajı',
};
const SELLER_METRIC_LABEL = {
  units_sold: 'Satılan adet',
  gross_revenue: 'Brüt gelir',
  return_rate: 'İade oranı',
  storefront_impressions: 'Gösterim',
  storefront_sessions: 'Oturum',
  product_view_count: 'Ürün sayfası görüntüleme',
  add_to_cart_count: 'Sepete ekleme',
  checkout_start_count: 'Ödeme başlatma',
  purchase_count: 'Satın alma (sipariş kalemi)',
  view_to_cart_rate: 'Görüntüleme → sepet oranı',
  cart_to_checkout_rate: 'Sepet → ödeme oranı',
  checkout_to_purchase_rate: 'Ödeme → satın alma oranı',
  session_to_purchase_rate: 'Oturum → satın alma oranı',
};
export const SELLER_METRIC_KEYS = Object.keys(SELLER_METRIC_LABEL);
const SELLER_SOURCE = 'Satıcı hesabı: Amazon SP-API Sales & Traffic raporu (demoda sentetik fixture; iç veri, yalnızca bu raporda)';
const PUBLIC_SOURCE = 'Kamuya açık ürün sayfası kaydı (demoda sentetik fixture)';

const label = (key, fallback) => SELLER_METRIC_LABEL[key] ?? metricLabel('tr', key, fallback ?? key);

function unknownReason(metric) {
  const r = metric?.reason ?? '';
  if (metric?.key === 'gross_revenue') return 'gelir alanı eşlenmedi: Amazon tutarının vergi durumu doğrulanmadı';
  if (metric?.key === 'return_rate') return 'iade adedi yok: Sales & Traffic raporu iade içermez';
  if (r.startsWith('NOT_OBSERVED')) return 'kaynak bu ölçüyü raporlamıyor';
  if (r.startsWith('MISSING_NUMERATOR') || r.startsWith('MISSING_DENOMINATOR')) return 'oranın bir tarafı gözlenmedi; tahmin edilmez';
  return 'kanıt yok';
}

function metricValue(metric) {
  if (!metric) return null;
  if (metric.state !== 'AVAILABLE' || metric.value == null) return null;
  const v = metric.value;
  switch (metric.key) {
    case 'session_to_purchase_rate':
    case 'view_to_cart_rate':
    case 'cart_to_checkout_rate':
    case 'checkout_to_purchase_rate':
      return `${pct(v.rate)} (${num(v.numerator, 0)} / ${num(v.denominator, 0)})`;
    case 'gross_revenue':
      return `${num(v.amount)} ${v.currency}`;
    case 'return_rate':
      return `%${num(v.ratio)}`;
    case 'price_observation':
      return `${num(v.amount)} ${v.currency}`;
    case 'rating_quality':
      return `${num(v.rating, 1)} yıldız`;
    case 'review_volume':
      return `${num(v.count, 0)} yorum`;
    case 'customer_satisfaction':
      return `memnun ${pct(v.satisfiedShare, 0)}, memnun değil ${pct(v.dissatisfiedShare, 0)}`;
    case 'discount_relation':
      return `liste fiyatının %${num(v.discountPct)} altında`;
    default:
      if (typeof v.count === 'number') return num(v.count, 0);
      return null;
  }
}

// ----------------------------------------------- engine sentence mapping
const EXACT = {
  'Subsequent observations show fewer negative theme signals and no further deterioration in the related metric.':
    'Sonraki gözlemlerde olumsuz tema sinyallerinin azalması ve ilgili metrikte daha fazla bozulma olmaması.',
  'Subsequent observations show fewer negative theme signals.': 'Sonraki gözlemlerde olumsuz tema sinyallerinin azalması.',
  'Subsequent observations maintain this positive theme.': 'Sonraki gözlemlerde bu olumlu temanın sürmesi.',
  'Subsequent observations maintain this positive theme and competitive lead.': 'Sonraki gözlemlerde bu olumlu temanın ve rekabet üstünlüğünün sürmesi.',
  'Return/damage-rate or operational incidence evidence is unavailable; the complaint theme is supported but its true commercial scale is unknown.':
    'İade/hasar oranı veya operasyonel sıklık kanıtı yok; şikâyet teması destekleniyor ama gerçek ticari ölçeği bilinmiyor.',
  'Conversion, engagement, and preference-lift evidence are unavailable; the positive theme exists but its actual impact on buyer behavior is unproven.':
    'Dönüşüm, etkileşim ve tercih artışı kanıtı yok; olumlu tema var ama alıcı davranışına gerçek etkisi kanıtlanmadı.',
  'acquire operational return/damage-rate metrics to determine if the review theme represents a broad operational failure or a vocal minority':
    'Temanın yaygın bir operasyonel sorun mu yoksa sesli bir azınlık mı olduğunu anlamak için operasyonel iade/hasar oranı verisi edinin.',
  'acquire conversion or engagement metrics to validate whether emphasizing this attribute drives material business value':
    'Bu özelliği öne çıkarmanın anlamlı iş değeri yaratıp yaratmadığını doğrulamak için dönüşüm veya etkileşim verisi edinin.',
  'acquire controlled comparison or experiment evidence to determine whether this praised attribute affects buyer behavior; preference lift requires an experiment or survey':
    'Övülen özelliğin alıcı davranışını etkileyip etkilemediğini anlamak için kontrollü karşılaştırma veya deney kanıtı edinin; tercih artışı deney ya da anket gerektirir.',
  'A competitor comparison was available but did not establish a clear competitive lead on a related dimension.':
    'Rakip karşılaştırması vardı ancak ilgili bir ölçütte net bir rekabet üstünlüğü göstermedi.',
  'Consider leveraging this recurring customer praise in product positioning or marketing.':
    'Bu tekrarlayan müşteri övgüsünü ürün konumlandırmasında veya pazarlamada kullanmayı değerlendirin.',
};

function dimTr(dimensionKey, fallback) {
  const v = t('tr', `comparison.dimension.${dimensionKey}`);
  return v === `comparison.dimension.${dimensionKey}` ? fallback : v;
}

const PATTERNS = [
  [/^Recurring customer praise theme "(.+)" \((\d+) quoted review fragments\): (.*)$/s,
    (m) => `Tekrarlayan müşteri övgüsü: "${m[1]}" (${m[2]} yorum alıntısı). Kaynak özeti: ${m[3]}`],
  [/^Storefront funnel behavior is observed across imported periods \(session-to-purchase rate ([\d.]+)% \((\d+) purchases of (\d+) sessions\)\), but these aggregate outcomes are not attributed to this praised theme; whether it influences buyer behavior is unproven, and preference lift remains unmeasured\.$/,
    (m) => `Mağaza hunisi içe aktarılan dönemlerde gözlendi (oturum → satın alma %${num(Number(m[1]))}: ${m[3]} oturumda ${m[2]} satın alma), ancak bu toplu sonuç övülen temaya atfedilmiyor; alıcı davranışını etkilediği kanıtlanmadı ve tercih artışı ölçülmedi.`],
];

function decisionTexts(item) {
  const p = item.messageParams ?? {};
  const dim = p.dimensionKey ? dimTr(p.dimensionKey, p.dimensionLabel) : null;
  const gap = p.dimensionKey ? formatGap(p.dimensionKey, p.gap) : null;
  switch (item.messageKey) {
    case 'complaint_disadvantage':
      // Same facts as the engine's Turkish template, with the gap in business units.
      return {
        context: `"${dim}" ölçütünde "${p.leaderLabel}" bu ürünün ${gap} önünde; bu ürün, şikâyet konusunun ilgili olduğu ölçütte geride kalıyor.`,
      };
    case 'praise_advantage':
      return {
        context: `"${dim}" ölçütünde bu ürün rakiplerin ${gap} önünde; olumlu müşteri teması bu avantajla örtüşüyor.`,
        opportunity: `Mevcut "${dim}" avantajını güçlendirmek için bu tekrarlayan övgüyü konumlandırmada öne çıkarın.`,
      };
    case 'pure_advantage':
      return {
        observation: `Bu ürün, "${dim}" ölçütünde rakiplerin ${gap} önünde.`,
        opportunity: `"${dim}" ölçütündeki bu rekabet üstünlüğünü koruyun.`,
        expectedOutcome: `"${dim}" ölçütündeki rekabet üstünlüğünün korunması.`,
      };
    default:
      return {};
  }
}

function makeTranslator(untranslated) {
  return (raw) => {
    if (raw == null || raw === '') return null;
    // Engine sentences can end a source summary with a doubled period.
    const text = raw.replace(/\.\.(?=\s|$)/g, '.');
    if (EXACT[text]) return esc(EXACT[text]);
    for (const [re, fn] of PATTERNS) {
      const m = text.match(re);
      if (m) return esc(fn(m));
    }
    // Already Turkish (from the engine's own i18n): heuristically, contains a Turkish-only letter.
    if (/[çğıöşüÇĞİÖŞÜ]/.test(text)) return esc(plain(text));
    untranslated.add(text);
    return `<span class="en" title="çeviri yok">EN</span> ${esc(text)}`;
  };
}

// ------------------------------------------------------- evidence index
// Maps evidence ids to human descriptions (who, what, value, source) so no
// internal id ever reaches the page. The most specific description wins:
// the review theme itself, then the comparison value, then the decision's
// own verification metrics, then other measured metrics, then the rest.
function evidenceIndex(contract, preferredKeys = []) {
  const index = new Map();
  const add = (id, text) => { if (id && !index.has(id)) index.set(id, text); };
  const publicIds = new Set((contract.evidence ?? []).map((e) => e.evidenceId));
  const sourceOf = (id, fallback) => (publicIds.has(id) ? PUBLIC_SOURCE : fallback);
  for (const th of contract.intelligence.customerThemes ?? []) {
    add(th.evidenceId, `Müşteri yorum teması ${themeLabel(th.theme)} (${th.sentiment === 'negative' ? 'olumsuz' : th.sentiment === 'positive' ? 'olumlu' : th.sentiment}), ${th.quoteCount} alıntı, ör. “${th.quotes?.[0] ?? ''}” · ${PUBLIC_SOURCE}`);
  }
  const cmp = contract.intelligence.comparison;
  for (const d of cmp?.dimensions ?? []) {
    const dimLabel = localizeComparisonDimension(d, 'tr').label;
    for (const v of d.values ?? []) {
      const val = v.state === 'AVAILABLE' ? fmtScalar(v.scalarValue, v.unit) : UNKNOWN;
      for (const id of v.evidenceIds ?? []) add(id, `${v.label} · ${dimLabel}: ${val} · ${sourceOf(id, PUBLIC_SOURCE)}`);
    }
  }
  const metrics = contract.intelligence.metrics;
  const rank = (m) => (preferredKeys.includes(m.key) ? 0 : metricValue(m) ? 1 : 2);
  for (const m of [...metrics].sort((a, b) => rank(a) - rank(b))) {
    const value = metricValue(m) ?? UNKNOWN;
    const seller = SELLER_METRIC_KEYS.includes(m.key);
    const period = m.value?.periodStart ? ` · dönem ${date(m.value.periodStart)} – ${date(m.value.periodEnd)}` : '';
    for (const id of m.evidenceIds ?? []) add(id, `${label(m.key, m.label)}: ${value}${period} · ${seller ? SELLER_SOURCE : sourceOf(id, PUBLIC_SOURCE)}`);
  }
  return (id) => index.get(id) ?? `${UNKNOWN} (bu kanıt için açıklama yok)`;
}

// Same description from several source rows (e.g. two monthly reports) -> one line.
function describeEvidence(ids, describe) {
  const counts = new Map();
  for (const id of ids) {
    const text = describe(id);
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return [...counts].map(([text, n]) => (n > 1 ? `${text} (${n} kaynak kaydı)` : text));
}

// ------------------------------------------------------------ fragments
const decisionsOf = (c) => [c.decisions.primaryDecision, ...c.decisions.alternatives].filter(Boolean);
const synthetic = (what) => `<p class="synthetic">${esc(DEMO_BANNER)}${what ? ` <strong>${esc(what)}</strong>` : ''}</p>`;
const list = (items) => (items.length ? `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>` : `<p class="muted">${UNKNOWN}</p>`);

function productSummary(c, ranks) {
  const m = (k) => c.intelligence.metrics.find((x) => x.key === k);
  const rows = [
    ['Ürün', `${esc(c.summary.title)} (${esc(c.subject.externalId)})`],
    ['Marka / satıcı', `${esc(c.summary.brand ?? UNKNOWN)} / ${esc(m('seller_availability')?.value?.sellerName ?? UNKNOWN)} <span class="muted">(yer tutucu isim)</span>`],
    ['Pazar yeri', c.subject.marketplace && c.subject.marketplace !== 'UNKNOWN' ? esc(c.subject.marketplace) : UNKNOWN],
    ['Fiyat', `${esc(metricValue(m('price_observation')) ?? UNKNOWN)}${m('discount_relation') ? ` · ${esc(metricValue(m('discount_relation')))}` : ''}`],
    ['Puan', esc(metricValue(m('rating_quality')) ?? UNKNOWN)],
    ['Yorum', esc(metricValue(m('review_volume')) ?? UNKNOWN)],
    ['Memnuniyet', esc(metricValue(m('customer_satisfaction')) ?? UNKNOWN)],
    ['BSR', ranks?.length ? esc(ranks.map((r) => `${r.category} #${r.rank}`).join(', ')) + ' <span class="muted">(metrik olarak ölçülüyor ve rakiple karşılaştırılıyor; henüz karar girdisi değil)</span>' : UNKNOWN],
  ];
  const quote = (q) => `<li><q lang="en">${esc(q)}</q>${SOURCE_GLOSS[q] ? ` ${gloss(SOURCE_GLOSS[q])}` : ''}</li>`;
  const themes = (c.intelligence.customerThemes ?? []).map((th) =>
    `<li><span class="pill ${th.sentiment === 'negative' ? 'neg' : 'pos'}">${th.sentiment === 'negative' ? 'olumsuz' : 'olumlu'}</span> <strong>${esc(themeLabel(th.theme))}</strong> · ${th.quoteCount} alıntı
      <br><span class="muted">Kaynak özeti:</span> <span lang="en">${esc(th.summary)}</span>${SOURCE_GLOSS[th.summary] ? ` ${gloss(SOURCE_GLOSS[th.summary])}` : ''}
      <ul class="quotes">${th.quotes.map(quote).join('')}</ul></li>`);
  return `<table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
    <h4>Müşteri yorum temaları</h4><p class="muted">Alıntılar ve özetler kaynaktaki orijinal dilinde (İngilizce) korunur; Türkçe açıklamalar çeviridir.</p><ul>${themes.join('')}</ul>`;
}

function comparisonTable(c, ranks) {
  const cmp = c.intelligence.comparison;
  if (!cmp) return `<p class="muted">Rakip karşılaştırması: ${UNKNOWN}</p>`;
  const subjectId = cmp.subjects[0].id;
  const [ours, theirs] = [cmp.subjects[0].label, cmp.subjects[1]?.label ?? UNKNOWN];
  const rows = cmp.dimensions.map((raw) => {
    const d = localizeComparisonDimension(raw, 'tr');
    const a = raw.values.find((v) => v.subjectId === subjectId);
    const b = raw.values.find((v) => v.subjectId !== subjectId);
    // A BSR scalar is a rank within a category ("#128 · Mugs"), not a quantity.
    const fmt = (v) => (v?.state !== 'AVAILABLE' ? UNKNOWN
      : raw.key === 'category_rank' ? `#${v.scalarValue} · ${v.unit}` : fmtScalar(v.scalarValue, v.unit));
    const cls = a?.deltaClassification ?? 'INCOMPARABLE';
    return `<tr><td>${esc(d.label)}</td><td>${esc(fmt(a))}</td><td>${esc(fmt(b))}</td><td><span class="delta ${cls.toLowerCase()}">${DELTA[cls] ?? cls}</span></td><td class="muted">${esc(plain(d.implication ?? ''))}</td></tr>`;
  });
  // The engine compares BSR itself (comparison-v1:category_rank); keep the
  // informational row only for contracts that predate that dimension.
  const engineHasBsr = cmp.dimensions.some((d) => d.key === 'category_rank');
  const bsr = ranks && !engineHasBsr ? `<tr><td>BSR (kategori sırası)</td><td>${esc(ranks.subject ?? UNKNOWN)}</td><td>${esc(ranks.competitor ?? UNKNOWN)}</td><td><span class="delta incomparable">Analiz edilmiyor</span></td><td class="muted">Yalnızca bilgi; motor BSR'yi henüz karşılaştırmıyor.</td></tr>` : '';
  return `<table class="grid"><thead><tr><th>Ölçüt</th><th>${esc(ours)}</th><th>${esc(theirs)}</th><th>Bizim için</th><th>Sınır / yorum</th></tr></thead><tbody>${rows.join('')}${bsr}</tbody></table>
    <p class="muted">Fiyatta "Dezavantaj" yalnızca yöndür (daha yüksek fiyat); el yapımı konumlandırma için bilinçli bir tercih olabilir.</p>`;
}

function decisionCard(item, c, tr, n) {
  const loc = localizeDecisionItem(item, { reportModel: { metrics: c.intelligence.metrics, customerThemes: c.intelligence.customerThemes } }, 'tr');
  const own = decisionTexts(item);
  const describe = evidenceIndex(c, item.verificationMetricKeys ?? []);
  const text = (field) => (own[field] ? esc(own[field]) : tr(loc[field]));
  const evidence = describeEvidence(item.evidenceIds, describe).map(esc);
  const verify = item.verificationMetricKeys.map((k) => esc(label(k)));
  const rows = [
    ['Gözlem', `${text('observation')}${own.observation ? '' : ` ${glossesIn(item.observation)}`}`],
    ['Bağlam', text('context') ?? `<span class="muted">${UNKNOWN}</span>`],
    ['Öneri', text('opportunity')],
    ['Beklenen sonuç', own.expectedOutcome ? esc(own.expectedOutcome) : tr(item.expectedOutcome) ?? UNKNOWN],
    ['Doğrulama metrikleri', verify.join(', ') || UNKNOWN],
    ['Öncelik gerekçesi', (item.priorityReasons ?? []).map((r) => esc(PRIORITY_REASON[r] ?? r)).join(', ') || UNKNOWN],
    ['Doğrulama stratejisi', item.verificationStrategy && item.verificationStrategy !== 'UNKNOWN' ? esc(item.verificationStrategy) : UNKNOWN],
  ];
  return `<article class="decision ${item.classification.toLowerCase()}">
    <header><span class="cls">${esc(t('tr', `decision.classification.${item.classification}`))}</span>
      <span class="tag">#${n}</span><span class="tag">Öncelik: ${LEVEL[item.priority] ?? UNKNOWN}</span><span class="tag">Güven: ${LEVEL[item.confidence] ?? UNKNOWN}</span><span class="tag">Kanıt yeterliliği: ${SUFFICIENCY[item.decisionSufficiency] ?? UNKNOWN}</span></header>
    <table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
    <h4>Kanıtlar</h4>${list(evidence)}
    <h4>Bilgi eksikleri</h4>${list((item.knowledgeGaps ?? []).map(tr))}
    <h4>Sonraki en iyi bilgi</h4>${list((item.nextBestInformation ?? []).map(tr))}
  </article>`;
}

function coverage(contracts) {
  const seen = new Set(contracts.flatMap((c) => decisionsOf(c).map((d) => d.classification)));
  const rows = ['OPPORTUNITY', 'WEAKNESS', 'ADVANTAGE', 'THREAT'].map((cls) => {
    const status = seen.has(cls)
      ? 'Bu demoda üretildi'
      : cls === 'THREAT' ? 'Üretilmedi: sözleşmede tanımlı, ancak mevcut karar kuralları henüz TEHDİT üretmiyor' : 'Bu senaryolarda üretilmedi';
    return `<tr><td>${esc(t('tr', `decision.classification.${cls}`))} <span class="muted">(${cls})</span></td><td>${status}</td></tr>`;
  });
  return `<table class="grid"><thead><tr><th>Karar sınıfı</th><th>Durum</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

// What the seller data changed, derived only from the two contracts.
function sellerDelta(before, after) {
  const m = (c, k) => c.intelligence.metrics.find((x) => x.key === k);
  const newKeys = SELLER_METRIC_KEYS.filter((k) => m(after, k) && !m(before, k));
  const measured = newKeys.filter((k) => metricValue(m(after, k))).map((k) => ({ key: k, value: metricValue(m(after, k)) }));
  const unknown = newKeys.filter((k) => !metricValue(m(after, k))).map((k) => ({ key: k, reason: unknownReason(m(after, k)) }));
  const ratio = (s) => { const [a, b] = String(s).split('/').map(Number); return Number.isFinite(a) && Number.isFinite(b) && b > 0 ? { a, b } : null; };
  const decisions = decisionsOf(after).map((a) => {
    const b = decisionsOf(before).find((x) => x.messageKey === a.messageKey && x.observation === a.observation) ?? null;
    const same = JSON.stringify(b?.knowledgeGaps ?? []) === JSON.stringify(a.knowledgeGaps ?? []);
    const gapStatus = same ? 'OPEN' : (a.knowledgeGaps ?? []).length === 0 ? 'CLOSED' : 'NARROWED';
    const changed = b ? ['classification', 'priority', 'confidence', 'decisionSufficiency'].filter((f) => a[f] !== b[f]) : ['new'];
    return { after: a, before: b, gapStatus, changed };
  });
  return { newKeys, measured, unknown, before: ratio(before.quality.dataCompleteness), after: ratio(after.quality.dataCompleteness), decisions };
}
const GAP_STATUS = {
  OPEN: '<span class="delta disadvantage">Açık kaldı</span>',
  NARROWED: '<span class="delta parity">Daraldı (hâlâ açık)</span>',
  CLOSED: '<span class="delta advantage">Kapandı</span>',
};

function subjectOf(item) {
  const theme = item.observation.match(/theme "([^"]+)"/);
  if (theme) return themeLabel(theme[1]);
  const p = item.messageParams ?? {};
  return p.dimensionKey ? `"${dimTr(p.dimensionKey, p.dimensionLabel)}" ölçütü` : UNKNOWN;
}
const decisionLine = (d) => `<strong>${esc(t('tr', `decision.classification.${d.classification}`))}</strong> · ${esc(subjectOf(d))} · öncelik ${LEVEL[d.priority] ?? UNKNOWN} · kanıt yeterliliği ${SUFFICIENCY[d.decisionSufficiency] ?? UNKNOWN}`;

function completenessBlock(delta) {
  const { before: b, after: a, measured, unknown } = delta;
  if (!b || !a) return `<p class="muted">Kanıt kapsamı: ${UNKNOWN}</p>`;
  return `<table class="grid compact"><thead><tr><th>Kanıt kapsamı</th><th>Önce</th><th>Sonra</th><th>Fark</th></tr></thead><tbody>
    <tr><td>Ölçülen metrik</td><td>${b.a}</td><td>${a.a}</td><td>+${a.a - b.a}</td></tr>
    <tr><td>Uygulanabilir metrik (payda)</td><td>${b.b}</td><td>${a.b}</td><td>+${a.b - b.b}</td></tr></tbody></table>
    <p class="note"><strong>Nasıl okunmalı:</strong> ${b.a}/${b.b} ile ${a.a}/${a.b} farklı paydalara sahip (${pct(b.a / b.b, 1)} ve ${pct(a.a / a.b, 1)}). Bu bir kapsam yüzdesi iyileşmesi ya da kötüleşmesi değildir. Satıcı verisi ${a.b - b.b} yeni ölçüm alanı açtı: ${measured.length} tanesi ölçüldü, ${unknown.length} tanesi kaynakta yok, yani "${UNKNOWN}" (sıfır değil).</p>
    <div class="cols"><div><h4>Yeni ölçülen metrikler (${measured.length}) · sentetik</h4><ul>${measured.map((x) => `<li>${esc(label(x.key))}: <strong>${esc(x.value)}</strong></li>`).join('')}</ul></div>
    <div><h4>Yeni uygulanabilir ama bilinmeyen (${unknown.length})</h4><ul>${unknown.map((x) => `<li>${esc(label(x.key))}: ${UNKNOWN} <span class="muted">(${esc(x.reason)})</span></li>`).join('')}</ul></div></div>`;
}

function executiveSummary({ market, versusWeak, seller }) {
  const delta = sellerDelta(market, seller);
  const competitorOf = (c) => c.intelligence.comparison?.subjects?.[1]?.label ?? UNKNOWN;
  const row = (name, c) => `<tr><td>${name}</td><td>${esc(competitorOf(c))}</td><td><ul>${decisionsOf(c).map((d) => `<li>${decisionLine(d)}</li>`).join('')}</ul></td></tr>`;
  const unchanged = delta.decisions.filter((d) => d.changed.length === 0).length;
  const gapLines = delta.decisions.map((d) => `<li>${esc(t('tr', `decision.classification.${d.after.classification}`))} · ${esc(subjectOf(d.after))}: ${GAP_STATUS[d.gapStatus]}</li>`);
  const seen = new Set([market, versusWeak, seller].flatMap((c) => decisionsOf(c).map((d) => d.classification)));
  return `<table class="grid"><thead><tr><th>Senaryo</th><th>Rakip (sentetik)</th><th>Üretilen kararlar</th></tr></thead><tbody>
    ${row('A · Güçlü rakip', market)}${row('B · Zayıf rakip', versusWeak)}${row('C · Satıcı verisiyle', seller)}</tbody></table>
    <div class="cols"><div><h3>Satıcı verisi eklenince</h3><ul>
      <li>Yeni ölçülen ${delta.measured.length} metrik (sentetik örnek): ${delta.measured.map((x) => `${esc(label(x.key))} ${esc(x.value)}`).join('; ')}.</li>
      <li>Yeni uygulanabilir ama bilinmeyen ${delta.unknown.length} metrik: ${delta.unknown.map((x) => esc(label(x.key))).join(', ')}.</li>
      <li>Kararların sınıfı, önceliği, güveni ve kanıt yeterliliği: ${unchanged === delta.decisions.length ? 'değişmedi' : `${delta.decisions.length - unchanged} kararda değişti`}.</li>
      <li>Bilgi eksikleri:<ul>${gapLines.join('')}</ul></li></ul></div>
    <div><h3>Bilinmeyenler</h3><ul>
      <li>${delta.unknown.filter((x) => ['return_rate', 'gross_revenue'].includes(x.key)).map((x) => esc(label(x.key))).join(' ve ')}: ${UNKNOWN}.</li>
      <li>Kârlılık: ${UNKNOWN} (maliyet, ücret ve reklam verisi kapsam dışı).</li>
      <li>Nedensellik: iddia edilmiyor; dönüşüm hiçbir temaya atfedilmiyor.</li>
      ${seen.has('THREAT') ? '' : '<li>TEHDİT kararı: üretilmedi (kural henüz yok).</li>'}
      <li>Gerçek Samplebrand verisi ve canlı SP-API doğrulaması: yok.</li></ul></div></div>`;
}

function sellerSection(before, after, tr) {
  const m = (c, k) => c.intelligence.metrics.find((x) => x.key === k);
  const delta = sellerDelta(before, after);
  const rows = SELLER_METRIC_KEYS.map((k) => {
    const b = m(before, k);
    const a = m(after, k);
    const bv = b ? (metricValue(b) ?? `${UNKNOWN} (${unknownReason(b)})`) : 'Uygulanamaz (satıcı verisi yok)';
    const av = a ? (metricValue(a) ?? `${UNKNOWN} (${unknownReason(a)})`) : 'Uygulanamaz';
    const status = metricValue(a) ? '<span class="delta advantage">Yeni ölçüldü</span>' : `<span class="delta incomparable">${UNKNOWN}</span>`;
    return `<tr><td>${esc(label(k))}</td><td>${esc(bv)}</td><td>${esc(av)}</td><td>${status}</td></tr>`;
  });
  const gapRows = delta.decisions.map(({ after: a, before: b, gapStatus }) => {
    const bg = b?.knowledgeGaps ?? [];
    const ag = a.knowledgeGaps ?? [];
    return `<tr><td><strong>${esc(t('tr', `decision.classification.${a.classification}`))}</strong> · ${esc(subjectOf(a))}</td>
      <td>${list(bg.map(tr))}</td><td>${gapStatus === 'OPEN' ? '<p class="muted">(aynı)</p>' : list(ag.map(tr))}</td><td>${GAP_STATUS[gapStatus]}<br><span class="muted">Yeterlilik: ${SUFFICIENCY[b?.decisionSufficiency] ?? UNKNOWN} → ${SUFFICIENCY[a.decisionSufficiency] ?? UNKNOWN}</span></td></tr>`;
  });
  const tel = after.execution?.telemetry ?? {};
  return `
    ${completenessBlock(delta)}
    <table class="kv"><tr><th>Genel karar yeterliliği</th><td>${SUFFICIENCY[before.decisions.sufficiency] ?? UNKNOWN} → ${SUFFICIENCY[after.decisions.sufficiency] ?? UNKNOWN}</td></tr>
    <tr><th>Yeniden analiz</th><td>Yerel (REUSE): sağlayıcı çağrısı ${num(tel.acquisitionAttempted ?? 0, 0)}, model çağrısı ${num(tel.modelAttempted ?? 0, 0)}</td></tr></table>
    <h3>Metrikler: önce / sonra</h3>
    <table class="grid"><thead><tr><th>Metrik</th><th>Önce (yalnızca kamuya açık veri)</th><th>Sonra (+ sentetik satıcı verisi)</th><th>Durum</th></tr></thead><tbody>${rows.join('')}</tbody></table>
    <p class="muted">120 adet, 1.500 oturum, %6,67 dönüşüm gibi değerler yalnızca SENTETİK örnektir. "Sipariş kalemi" adet değildir (120 adet ≠ 100 sipariş kalemi).</p>
    <h3>Bilgi eksikleri: hangisi kapandı, hangisi açık?</h3>
    <table class="grid"><thead><tr><th>Karar</th><th>Önce</th><th>Sonra</th><th>Durum</th></tr></thead><tbody>${gapRows.join('')}</tbody></table>
    <h3>Doğrulanmamış, bu yüzden sonuç üretilmeyenler</h3>
    <ul><li><strong>İade oranı: ${UNKNOWN}.</strong> Sales & Traffic iade içermez; FBA iade raporu ayrı rol ister.</li>
    <li><strong>Gelir: ${UNKNOWN}.</strong> Amazon tutarının vergi içerip içermediği canlı raporla doğrulanmadı; eşlenmedi.</li>
    <li><strong>Kârlılık: ${UNKNOWN}.</strong> Maliyet, ücret ve reklam verisi kapsam dışı.</li>
    <li><strong>Nedensellik: yok.</strong> Dönüşüm ölçülüyor ama hiçbir temaya atfedilmiyor.</li></ul>`;
}

const CSS = `
:root{color-scheme:light;--ink:#18181b;--muted:#71717a;--line:#e4e4e7;--red:#b00020}
*{box-sizing:border-box}body{font:14px/1.55 -apple-system,"Segoe UI",Arial,sans-serif;color:var(--ink);margin:0;background:#fafafa}
.top{position:sticky;top:0;z-index:5;background:#fff;border-bottom:1px solid var(--line)}
.banner{background:var(--red);color:#fff;padding:10px 20px;font-weight:600}
nav{display:flex;gap:6px;flex-wrap:wrap;padding:8px 20px}nav a{padding:6px 12px;border:1px solid var(--ink);color:var(--ink);text-decoration:none;font-size:13px}nav a:hover{background:var(--ink);color:#fff}
main{max-width:1100px;margin:0 auto;padding:20px}
section{background:#fff;border:1px solid var(--line);padding:20px;margin:0 0 20px;scroll-margin-top:110px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:18px;margin:0 0 6px}h3{font-size:14px;margin:18px 0 6px;text-transform:uppercase;letter-spacing:.04em;color:#52525b}h4{font-size:13px;margin:12px 0 4px}
.lead{color:#3f3f46;margin:0 0 12px}.muted{color:var(--muted)}.synthetic{background:#fdecee;border-left:4px solid var(--red);padding:8px 12px;margin:0 0 14px;color:#7a0016;font-weight:600}
table{border-collapse:collapse;width:100%;margin:6px 0}th,td{text-align:left;vertical-align:top;padding:6px 8px;border-bottom:1px solid var(--line)}
table.kv th{width:28%;color:var(--muted);font-weight:500}table.grid thead th{background:#f4f4f5;font-weight:600}
.decision{border:1px solid var(--line);border-left:6px solid #a1a1aa;padding:12px 14px;margin:12px 0;background:#fff}
.decision.weakness{border-left-color:#d97706}.decision.opportunity{border-left-color:#2563eb}.decision.advantage{border-left-color:#16a34a}.decision.threat{border-left-color:var(--red)}
.decision header{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:6px}.cls{font-weight:700;font-size:15px;margin-right:6px}
.tag,.pill,.delta{display:inline-block;white-space:nowrap;padding:1px 8px;border-radius:10px;font-size:12px;background:#f4f4f5;border:1px solid var(--line)}
.pill.neg,.delta.disadvantage{background:#fef3c7;border-color:#f59e0b}.pill.pos,.delta.advantage{background:#dcfce7;border-color:#22c55e}.delta.parity{background:#e0f2fe;border-color:#38bdf8}.delta.incomparable{background:#f4f4f5}
.en{background:#fee2e2;color:#991b1b;font-size:11px;padding:0 4px}ul{margin:4px 0;padding-left:20px}
.gloss{display:block;color:#3f3f46;font-size:12px;font-style:italic}ul.quotes{margin-top:4px}q{font-style:italic}
.note{background:#fffbeb;border-left:4px solid #f59e0b;padding:8px 12px;margin:8px 0}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}table.compact{width:auto;min-width:50%}
footer{color:var(--muted);font-size:12px;text-align:center;padding:10px 0 30px}
@media (max-width:700px){main{padding:10px}table.kv th{width:40%}.cols{grid-template-columns:1fr}}
/* Print / PDF: one continuous document, no forced page breaks, so no
   half-empty pages. Table headers repeat on every page; rows, decision
   cards and headings are kept together where they fit. Colours of the
   synthetic warnings are kept. */
@page{size:A4;margin:12mm 11mm}
@media print{
  html,body{background:#fff}body{font-size:10.5px;line-height:1.4}
  .top{position:static;border:0}nav{display:none}.banner{padding:6px 10px}
  main{max-width:none;padding:0}
  section{border:0;padding:0;margin:0 0 12px;break-inside:auto}
  section + section{border-top:2px solid var(--ink);padding-top:8px}
  h1,h2,h3,h4{break-after:avoid-page;page-break-after:avoid}
  thead{display:table-header-group}tfoot{display:table-footer-group}
  tr,th,td,li{break-inside:avoid;page-break-inside:avoid}
  .decision{break-inside:avoid-page;page-break-inside:avoid;margin:8px 0;padding:8px 10px}
  .synthetic,.note,table.kv,table.compact,.cols>div{break-inside:avoid-page}
  .banner,.synthetic,.note,.pill,.delta,.tag,table.grid thead th{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  th,td{padding:3px 6px}.cols{gap:10px}footer{padding:6px 0 0}
}`;

// ----------------------------------------------------------------- page
// contracts: { market, versusWeak, seller } (ProductIntelligenceResponse v1.0)
// ranks: { subject, strong, weak } -> arrays of { category, rank } or null
export function renderSamplebrandDemoHtml({ market, versusWeak, seller, ranks = {}, generatedAt = new Date().toISOString() }) {
  const untranslated = new Set();
  const tr = makeTranslator(untranslated);
  const rankText = (r) => (r?.length ? r.map((x) => `${x.category} #${x.rank}`).join(', ') : null);
  const cards = (c) => decisionsOf(c).map((d, i) => decisionCard(d, c, tr, i + 1)).join('');
  const competitorOf = (c) => c.intelligence.comparison?.subjects?.[1]?.label ?? UNKNOWN;

  const html = `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DEMO / SYNTHETIC · Lagrange · Samplebrand demo</title><style>${CSS}</style></head>
<body>
<div class="top"><div class="banner">${esc(DEMO_BANNER)}</div>
<nav aria-label="Bölümler"><a href="#yonetici-ozeti">Yönetici özeti</a><a href="#ozet">Ürün özeti</a><a href="#senaryo-a">A · Güçlü rakip</a><a href="#senaryo-b">B · Zayıf rakip</a><a href="#senaryo-c">C · Satıcı verisi</a><a href="#kapsam">Karar sınıfları</a><a href="#sinirlar">Sınırlar</a></nav></div>
<main>
<section id="yonetici-ozeti"><h1>Lagrange · Ürün Zekâsı: Samplebrand demo</h1>
<p class="lead">Kanıta bağlı kararlar: her öneri, dayandığı veriyi ve neyi henüz bilmediğini gösterir. Analiz deterministiktir; yapay zekâ modeli kullanılmadı.</p>
<h2>Yönetici özeti</h2>${synthetic('Yönetici özeti')}${executiveSummary({ market, versusWeak, seller })}</section>

<section id="ozet"><h2>Ürün özeti</h2>
${synthetic('Ürün özeti')}${productSummary(market, ranks.subject)}</section>

<section id="senaryo-a"><h2>Senaryo A · Güçlü rakip karşısında</h2>
<p class="lead">Rakip: ${esc(competitorOf(market))}. Beklenen tablo: ZAYIFLIK ve FIRSAT.</p>
${synthetic('Senaryo A')}<h3>Rakip karşılaştırması</h3>${comparisonTable(market, { subject: rankText(ranks.subject), competitor: rankText(ranks.strong) })}
<h3>Kararlar</h3><p class="muted">Genel kanıt yeterliliği: ${SUFFICIENCY[market.decisions.sufficiency] ?? UNKNOWN}</p>${cards(market)}</section>

<section id="senaryo-b"><h2>Senaryo B · Daha zayıf bir rakip karşısında</h2>
<p class="lead">Rakip: ${esc(competitorOf(versusWeak))} (yalnızca demo için sentetik). Aynı ürün, farklı rakip: karar sınıfı değişir.</p>
${synthetic('Senaryo B')}<h3>Rakip karşılaştırması</h3>${comparisonTable(versusWeak, { subject: rankText(ranks.subject), competitor: rankText(ranks.weak) })}
<h3>Kararlar</h3><p class="muted">Genel kanıt yeterliliği: ${SUFFICIENCY[versusWeak.decisions.sufficiency] ?? UNKNOWN}</p>${cards(versusWeak)}</section>

<section id="senaryo-c"><h2>Senaryo C · Satıcı verisi öncesi / sonrası</h2>
<p class="lead">Satıcı hesabı (Amazon SP-API Sales & Traffic) bağlandığında ne değişir? Resmi rapor biçiminde, uydurma iki aylık veri (Ocak + sıfır aktiviteli Şubat) içe aktarıldı ve dış çağrı yapılmadan yeniden analiz edildi. Rakip: ${esc(competitorOf(seller))}.</p>
${synthetic('Senaryo C')}${sellerSection(market, seller, tr)}
<h3>Satıcı verisiyle kararlar</h3>${cards(seller)}</section>

<section id="kapsam"><h2>Karar sınıfları</h2>${synthetic()}${coverage([market, versusWeak, seller])}</section>

<section id="sinirlar"><h2>Henüz yapamadıkları</h2>${synthetic()}
<ul><li>Gerçek Samplebrand ürünü, rakibi veya satıcı verisi bu raporda <strong>yok</strong>; tümü sentetik fixture.</li>
<li>Canlı SP-API bağlantısı doğrulanmadı: Brand Analytics rolü, gerçek rapor biçimi, raporlama saat dilimi ve gelirin vergi durumu ${UNKNOWN}.</li>
<li>İade oranı, gelir ve kârlılık: ${UNKNOWN}. Tahmin ve nedensellik iddiası üretilmez.</li>
<li>TEHDİT kararı henüz üretilmiyor; BSR karar kurallarına girmiyor.</li>
<li>Pazar yeri fixture'da ${UNKNOWN}. Kaynak özetleri ve yorum alıntıları orijinal dilinde (İngilizce) gösterilir.</li></ul></section>
</main>
<footer>${esc(DEMO_BANNER)} · Oluşturma: ${esc(date(generatedAt))} · Çevrimdışı demo, ProductIntelligenceResponse v${esc(market.schemaVersion)}</footer>
</body></html>
`;
  return { html, untranslated: [...untranslated] };
}
