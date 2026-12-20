# Product Intelligence — Aggregate Rating / Star Distribution Consistency Audit

Tarih: 2026-08-31

Durum: **IMPLEMENTED / doğrulama başarılı**

Dal: `core/rating-consistency`

## Başlangıç ve koruma

- PR #5 normal merge stratejisiyle birleştirildi: merge commit `e6efe3b`.
- Local `main`, `origin/main` ile `git pull --ff-only` kullanılarak eşitlendi.
- Yeni mission canonical başlangıcı: `main @ e6efe3b`.
- Claude/Codex evidence dosyaları `.claude-yolo/`, `.codex-yolo/` ve
  `MISSION.md` korunarak commit dışında bırakıldı.
- Reset, clean, force-push veya history rewrite yapılmadı.
- Paid/live acquisition çağrısı: **0**.

## Kaynak evidence

Reported aggregate rating, Amazon/Apify payload'ındaki numeric `stars`
alanıdır. Normalizer bunu mevcut `rating` Evidence satırında saklar:

- `source_type`: `third_party_provider`
- `source_method`: `apify`
- `raw_value`: provider'ın bildirdiği rating
- `normalized_value`: aynı finite numeric rating
- source reference/provenance: mevcut acquisition referansı

Karşılaştırılan ikinci kaynak, yeni bir model yaratılmadan mevcut
`rating_distribution` / `rating-distribution-v1` Evidence değeridir.

## Weighted mean ve uncertainty

Count kaynağında:

```text
weighted_mean = Σ(star × count[star]) / representedTotal
```

Bu değer exact kabul edilir; implied interval `[mean, mean]` olur.

Percentage kaynağında her bucket'ın görünen değeri ve display increment'ı
normalizasyonda korunur. Integer `62` için nearest-whole-percent interval'ı
`61.5%..62.5%`; `62.1` için `62.05%..62.15%` olur. Bucket interval'ları
`0..100%` ile clamp edilir ve latent beş payın toplamı **tam 100%** olmak
zorundadır.

Implied weighted-mean minimumu, mümkün kalan payı önce düşük yıldızlara;
maksimumu önce yüksek yıldızlara dağıtan bounded linear optimization ile
hesaplanır. Bu greedy çözüm lineer objective ve sıralı `1..5` katsayıları
nedeniyle exact'tır.

Reported aggregate `stars` actor/UI şekli bir ondalık precision taşır; nearest
`0.1` rating olarak modellenir:

```text
reported_range = [max(1, rating - 0.05), min(5, rating + 0.05)]
```

## Exact metric definition

Metric key: `rating_distribution_consistency`

Versioned method: `rating-distribution-consistency-v1`

İki interval için:

1. `implied.max < reported.min` ise:
   - classification: `distribution_below_reported`
   - `minimumDeviation = reported.min - implied.max`
2. `implied.min > reported.max` ise:
   - classification: `distribution_above_reported`
   - `minimumDeviation = implied.min - reported.max`
3. Implied interval bütünüyle reported interval içindeyse:
   - classification: `consistent_with_rounding`
   - `minimumDeviation = 0`
4. Interval'lar yalnızca kısmen overlap ediyorsa:
   - metric `UNAVAILABLE`
   - reason: mevcut precision consistency veya deviation belirlemeye yetmiyor

`minimumDeviation`, yalnızca matematiksel olarak garanti edilen en küçük
rating-point ayrımıdır; point-estimate farkı veya şüphe skoru değildir.

Gerçek fixture sonucu:

- reported: `4.4`, interval `4.35..4.45`
- implied distribution interval: `4.28..4.34`
- classification: `distribution_below_reported`
- guaranteed minimum deviation: `0.01 rating_points`

## Unavailable / malformed ayrımı

Metric şu durumlarda `UNAVAILABLE` olur:

- `rating` veya `rating_distribution` Evidence eksik
- rating finite numeric değil veya `1..5` dışında
- distribution `MALFORMED` veya `EMPTY`
- eski persisted `rating-distribution-v1` bucket'larında precision metadata yok
- bucket bounds toplam=100 constraint'ını sağlayamıyor
- interval'lar kısmen overlap ediyor ve precision karar vermeye yetmiyor

Unknown, malformed, empty, insufficient precision ve gerçek zero deviation
birbirine dönüştürülmez.

## False-positive sınırı

Bu metric yalnızca iki aggregate source alanının rounding-aware matematiksel
ilişkisini tarif eder. Kod ve method metni açıkça şunları iddia etmez:

- manipulation
- fraud / fake review
- authenticity
- product quality
- herhangi bir causation

`outside_rounding_tolerance`, kaynak alanların açıklanan rounding modeli altında
ayrık olduğunu belirtir; nedenini açıklamaz.

## Analyzer, diff ve history

- Deterministic analyzer metric'i yalnızca mevcut `rating` ve
  `rating_distribution` Evidence ID'lerini cite ederek üretir.
- Numeric history mevcut `metric-history-v1` içinde `minimumDeviation` değerini
  `rating_points` birimiyle izler.
- `UNAVAILABLE`/insufficient-precision capture history'de null gap'tir.
- Categorical change-only timeline `classification` değişimini izler.
- Analysis diff numeric deviation delta'sını ve classification değişimini
  additive note olarak üretir.
- Persisted report JSON ve eski analizler backward-compatible kalır; precision
  metadata'sı olmayan eski distribution için metric dürüstçe unavailable olur.

## Validation

| Gate | Sonuç |
|---|---|
| `cd core && npm test` | PASS — **160/160** |
| Test delta | baseline 149, **+11** |
| Disposable DB migrations | PASS — `001_initial.sql`, `002_analysis_reports.sql` |
| SQLite integrity check | PASS — `ok` |
| SQLite foreign-key check | PASS — ihlal yok |
| Fixture CLI JSON smoke | PASS |
| Web typecheck | PASS |
| Web lint | PASS — warning yok |
| Web production build | PASS |
| `npm audit --audit-level=high` | PASS — **0 vulnerability** |
| Secret-pattern scan | PASS |
| `git diff --check` | PASS |

İlk geliştirme koşusunda 158/159 test geçti. Yeni test, displayed `0%`
bucket'ın latent `0..0.5%` pay taşıyabileceğini expectation'da hesaba katmamıştı;
konservatif alt sınır `4.395` yerine matematiksel doğru `4.370` olarak
düzeltildi. Final core koşusu 160/160 PASS'tir. Pre-existing veya environmental
failure yoktur.

## Değişiklik politikası

- DB/schema migration: **yok**
- Dependency update/upgrade: **yok**
- Web UI değişikliği: **yok**; core-backed doğal rating yüzeyi bulunmuyor
- AI/Researchhub/clientapp contract: **yok**
- Cleanup: bilinmeyen/generated/evidence dosyası silinmedi
- Kaçınılabilir warning: **0**

## Git teslimi

- Code commit: `40552c4 feat(core): compare aggregate rating with star distribution`
- Audit commit: `8b0d342 docs: audit rating distribution consistency`
- PR: [#6](https://example.invalid/portfolio/portfolio-productintelligence/pull/6) — açık ve **merge edilmedi**.
