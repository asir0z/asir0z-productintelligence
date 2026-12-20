# Product Intelligence — Rating Polarization Denetimi

Tarih: 2026-08-31

Durum: **IMPLEMENTED / doğrulama başarılı**

Dal: `core/rating-polarization`

## Devralınan durum

- Canonical başlangıç: `main` / `7a8ebad26708a19700155bfebe9541a93a5bfc88`.
- Claude kod değişikliği bırakmamıştı. `.claude-yolo/` ve `MISSION.md` yalnızca
  unfinished görev/evidence dosyalarıydı; korundu, commit'e alınmadı.
- `.codex-yolo/` kullanıcı orchestration evidence'ı olarak korundu, commit'e
  alınmadı.
- Fetch sonrası `main` ile `origin/main` farkı `0/0` idi.
- Paid/live acquisition çağrısı: **0**.

## Kaynak şekli ve normalizasyon

Gerçek yerel fixture/workflow şekli:

```json
{
  "starsBreakdown": { "5star": 62, "4star": 20, "3star": 9, "2star": 5, "1star": 4 },
  "answeredQuestions": 3
}
```

Bare numeric `starsBreakdown` değerleri mevcut actor sözleşmesine uygun olarak
yüzde kabul edilir; integer oldukları için count tahmini yapılmaz. Beş bucket
zorunludur ve yüzde toplamı yuvarlama toleransıyla `95..105` olmalıdır.
Kaynak-drift için yalnızca açık `{count: n}` bucket şekli ayrıca kabul edilir.

`rating-distribution-v1` modeli:

- `availability`: `AVAILABLE | EMPTY | MALFORMED`
- `sourceUnit`: `percent | count | null`
- `representedTotal`: yalnızca count kaynağında savunulabilir toplam
- `stars["1".."5"]`: ayrı `count` ve normalize `share`
- ham değer ve provenance mevcut Evidence satırında aynen korunur

Semantik ayrım korunur: alan yoksa Evidence satırı yoktur; malformed kaynak
gerekçeli `MALFORMED`; beş geçerli sıfır bucket `EMPTY`; hiçbiri gerçek sıfır
share veya bilinmeyen değer gibi sunulmaz.

`answeredQuestions` kararlı non-negative integer semantiği nedeniyle
`answered_questions` Evidence olarak normalize edildi. Buna yapay bir kalite
metriği türetilmedi.

## Deterministik metrik

`rating_polarization` aşağıdaki kaynak-türetilmiş oranları taşır:

- `negativeShare = 1★ + 2★`
- `neutralShare = 3★`
- `positiveShare = 4★ + 5★`
- `extremeShare = 1★ + 5★`
- `score = 4 × negativeShare × positiveShare`

Score `0..1` aralığındadır: tek taraflı dağılımda `0`, negatif ve pozitif
kutuplar `0.5/0.5` olduğunda `1` olur. Nötr pay iki kampı da azaltır. Fitted
weight, AI veya açıklanamayan sabit yoktur.

Versioned `rating-polarization-v1` sınıfları:

- `centered`
- `broadly_positive`
- `broadly_negative`
- `mixed`
- `polarized`
- `j_shaped`

Eşikler kodda rasyonel oranlarla (`1/6`, `1/3`, `1/2`, `2/3`) açıkça ifade
edilir ve sınır testleri vardır. Bu sinyal fraud, authenticity veya ürün
kalitesi/causation iddiası değildir; yalnızca puan dağılımını tarif eder.

## History, diff ve sunum

- Numeric `score`, mevcut `metric-history-v1` motoruna eklendi; unavailable
  capture görünür gap olarak kalır.
- Shape, aynı history motorunun change-only categorical timeline'ına eklendi.
- Analysis diff score delta'sını ve varsa `shape A → B` değişimini eklemeli ve
  additive biçimde üretir.
- CLI zaten bütün metric'leri generic olarak gösterdiği için yeni metric text ve
  JSON raporunda ek kod olmadan görünür.
- Web uygulaması core rapor modeline bağlı doğal bir rating yüzeyi taşımıyor;
  unrelated redesign yapılmadı.
- Persisted report JSON'a yeni zorunlu alan veya schema migration eklenmedi;
  değişiklik additive ve eski raporlar okunabilir.

## Doğrulama

| Gate | Sonuç |
|---|---|
| `cd core && npm test` | PASS — **149/149** (baseline 137, +12) |
| Disposable DB migration | PASS — `001_initial.sql`, `002_analysis_reports.sql` |
| SQLite `integrity_check` / `foreign_key_check` | PASS — `ok` / ihlal yok |
| Fixture CLI JSON smoke | PASS — score `0.2952`, `broadly_positive` |
| `apps/web npm run typecheck` | PASS |
| `apps/web npm run lint` | PASS — warning yok |
| `apps/web npm run build` | PASS |
| `apps/web npm audit --audit-level=high` | PASS — **0 vulnerability** |
| Secret-pattern scan | PASS — credential/private-key eşleşmesi yok |
| `git diff --check` | PASS |

İlk geliştirme test koşusunda iki yeni expectation (`polarized`/`j_shaped`
ayrımı ve floating boundary) mission-caused FAIL oldu; kurallar netleştirilip
sınır fixture'ı düzeltilerek final koşuda kapatıldı. Pre-existing/environmental
failure yoktur.

Final gate orchestration'ında ilk birleşik komut `core/` dizininden web-relative
path kullandığı için core testi sonrası web adımları çalışmadı (OPERATOR / repo
dışı). Aynı web/doc gate'leri repo kökünden yeniden çalıştırıldı ve tamamı PASS.

## Değişiklik politikası

- Dependency update/upgrade: **yok**, ihtiyaç kanıtı yok.
- DB/schema migration: **yok**, Evidence/Metric JSON sözleşmeleri yeterli.
- Cleanup: yalnızca mission kapsamındaki yorum/capability senkronizasyonu;
  bilinmeyen veya generated dosya silinmedi.
- AI/Researchhub/clientapp: contract eklenmedi; deterministic/non-AI sınırı korundu.

## Git teslimi

- Kod commit'i: `138b1d6 feat(core): normalize rating distribution and derive polarization`
- Dokümantasyon commit'i: `0185707 docs: audit deterministic rating polarization slice`
- PR: [#5](https://example.invalid/portfolio/portfolio-productintelligence/pull/5) — açık, merge edilmedi.
