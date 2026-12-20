# Samplebrand Demo: 2026-10-11 (Pazar)

> **DEMO / SYNTHETIC.** Bu demodaki ürün, fiyat, yorum, rakip ve satıcı (satış/trafik) değerlerinin **hepsi uydurma fixture verisidir**. "Demo Samplebrand Store" yalnızca bir yer tutucu isimdir. Demo, Samplebrand'nin gerçek satışları, trafiği veya kârlılığı hakkında **hiçbir iddia içermez**.

Amaç: Bir Amazon satıcısı olarak Samplebrand'nin Lagrange'dan bugün hangi sorulara cevap alabileceğini ve gerçek SP-API bağlantısı kurulunca nelerin ekleneceğini göstermek.

## 1. Tek komut

```powershell
cd C:\Users\developer\.researchhub-agent\repos\portfolio-productintelligence\core
npm run demo:samplebrand
# veya çıktı klasörünü seçerek:
npm run demo:samplebrand -- --out ..\demo-output
```

- Gereksinim: Node.js ≥ 22.5 (yerleşik `node:sqlite`). Yeni bağımlılık yok.
- Tamamen çevrimdışı çalışır.
  - Her çalıştırmada **yeni bir geçici veritabanı** açılır ve sonunda silinir.
  - Uygulama veritabanı (`data/product-intelligence.db`) bu süreçte reddedilir.
  - Anahtar, token, secret veya parola gibi görünen tüm ortam değişkenleri (`OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `APIFY_TOKEN` vb.) ve `LAGRANGE_AMAZON_*` değişkenleri süreçten çıkarılır.
  - Sağlayıcı ve model çağrısı sayısı 0'dır. Ağ kullanılmaz; HTML yerelde üretilir.
- Çıktılar (varsayılan olarak `%TEMP%\lagrange-samplebrand-demo-<zaman>\`):
  - `samplebrand-demo-report.tr.html`: **tek sayfalık Türkçe rapor (v3)**: yönetici özeti ve üç senaryonun hepsi burada; ayrıntılar aşağıda.
  - `contract-1-market.json`, `contract-2-versus-weaker.json`, `contract-3-seller-data.json`: `ProductIntelligenceResponse` v1.0
- Demo, `core/test/samplebrand-demo.test.js` ile `npm test` içinde doğrulanır. Test, üç senaryonun HTML'de olduğunu ve UUID/sır/yol bulunmadığını da kontrol eder.

### HTML rapor (v3)
- **Uyarılar:** Sekme başlığı `DEMO / SYNTHETIC · Lagrange · Samplebrand demo`. Kırmızı uyarı bandı ve gezinme çubuğu sayfanın üstüne sabittir. Her bölümün başında ayrıca sentetik veri uyarısı var.
- **Bölümler:** **Yönetici özeti** · Ürün özeti · **A** Güçlü rakip · **B** Zayıf rakip · **C** Satıcı verisi · Karar sınıfları · Sınırlar.
- **Yönetici özeti:** Yalnızca kontratlardan türetilir:
  - senaryo başına üretilen kararlar
  - satıcı verisiyle yeni ölçülen 5 ve bilinmeyen 8 metrik
  - karar sınıfı, öncelik, güven ve yeterliliğin değişip değişmediği
  - bilgi eksiklerinin durumu
  - bilinmeyenler
- **İş dili:**
  - Oran farkları yüzde puan olarak yazılır: memnun payı farkı 0,08 → "8 yüzde puan", 0,05 → "5 yüzde puan".
  - Puan farkı yıldız cinsinden; paylar yüzde olarak yazılır ("%82").
  - İç alan adları (`customer_satisfaction`, `evidenceStrength`) sunum metninde sade Türkçeye çevrilir.
- **Kaynak alıntıları:** Orijinal dilde (İngilizce) korunur. Yanında "Türkçe açıklama (çeviri)" etiketli çeviri bulunur.
- **Yazdırma/PDF:**
  - A4; zorunlu sayfa sonu yok, bu yüzden yarı boş sayfa oluşmaz.
  - Tablo başlıkları her sayfada tekrar eder.
  - Satırlar, karar kartları ve başlıklar mümkün olduğunca bölünmez.
  - Uyarı renkleri baskıda korunur.
- **Kararlar:** Türkçe kart olarak gösterilir: sınıf, öncelik, güven, kanıt yeterliliği, gözlem, bağlam, öneri, beklenen sonuç, doğrulama metrikleri, öncelik gerekçesi, kanıtlar, bilgi eksikleri, sonraki en iyi bilgi.
- **Kanıtlar:** İç kimlikler (UUID) gösterilmez. Her kanıt "kim · hangi ölçüt · değer · kaynak" olarak yazılır. Örnek: "Demo Mass-Market Ceramic Mug · Puan kalitesi: 4,6 yıldız · Kamuya açık ürün sayfası kaydı (demoda sentetik fixture)".
- **Senaryo C:**
  - Metrikler önce/sonra yan yana gösterilir.
  - Kanıt kapsamı ayrı satırlarda verilir: ölçülen 15 → 20 (+5), uygulanabilir (payda) 17 → 30 (+13).
  - Raporda "kapsam yüzdesi iyileşmesi ya da kötüleşmesi değildir" notu var (%88,2 ve %66,7 farklı paydalara sahip).
  - Yeni ölçülen 5 metrik ve bilinmeyen 8 metrik ayrı listelenir.
  - Bilgi eksiklerinin durumu: "Daraldı (hâlâ açık)" veya "Açık kaldı".
  - İade, gelir ve kârlılık: `Bilinmiyor`.
- Veri olmayan her alan `Bilinmiyor` yazar. TEHDİT'in üretilmediği "Karar sınıfları" bölümünde açıkça yazar.
- **Yapı:** Düz HTML/CSS; framework, JavaScript veya dış kaynak yok. Yazdırmaya uygun.

Kullanılan yüzeyler:

| Yüzey | Ne için kullanılıyor |
|---|---|
| `runProductIntelligence` | `bin/lagrange.js` CLI'ının ve HTTP'nin kullandığı motor |
| `importAmazonSalesAndTraffic` | SP-API smoke'unun kullandığı içe aktarma sınırı |
| `core/demo/samplebrand-report.js` | Kontratlardan HTML üreten saf fonksiyon. Metrik veya karar hesaplamaz; motorun Türkçe metinlerini (`decision-i18n`, `comparison-i18n`, `report-i18n`) kullanır, kalan sabit motor cümlelerini demo katmanında Türkçeye eşler. |

Yeni mimari yok.

## 2. Akış ve konuşma notları

### Bölüm 1: Pazar analizi
Gösterilen: ürün, fiyat ve liste fiyatı/indirim, puan, yorum sayısı, memnuniyet dağılımı, BSR, alıntılı müşteri temaları, rakip karşılaştırması (`B0COMPETE1`, sentetik kitlesel ürün).

- Her karşılaştırma satırı ADVANTAGE / DISADVANTAGE / PARITY / INCOMPARABLE olarak sınıflanır. Örneğin farklı yorum hacimleri karşılaştırılamaz.
- Fiyatta "dezavantaj" yalnızca yöndür (daha yüksek fiyat); el yapımı konumlandırma için bilinçli bir tercih olabilir. Motor da bunu açıkça sınırlar.
- Temalar yorumlardan **alıntıyla** gelir; uydurma alıntı yoktur.
- BSR artık bir metrik (`category_rank`): rakip karşılaştırmasına, geçmiş serisine ve anomali kontrollerine giriyor, ama henüz karar girdisi değil.

### Bölüm 2: Karar zekâsı
- **Senaryo A (güçlü rakip):**
  - **WEAKNESS** (ambalaj şikâyeti + rakip memnuniyette önde, HIGH/HIGH)
  - **OPPORTUNITY** (el yapımı görünüm övgüsü)
- **Senaryo B (zayıf rakip `B0DEMOWEAK`, yalnızca demo için sentetik):** Aynı övgü bu kez **ADVANTAGE** olur; ayrıca puan liderliği ADVANTAGE olarak çıkar.
  - Konuşma notu: karar, rakibe göre değişir.
- **THREAT** sözleşmede tanımlı ama mevcut kurallar henüz üretmiyor. Demo bunu açıkça yazar.
- Her kararın yanında şunlar gösterilir:
  - öncelik, güven, kanıt yeterliliği (PARTIAL/SUFFICIENT)
  - beklenen sonuç, doğrulama metrikleri
  - **bilgi eksikleri** ve "sonraki en iyi bilgi"
- Konuşma notu: Lagrange neyi bilmediğini de söyler.

### Bölüm 3: Satıcı verisi (SP-API, fixture)
Resmi Sales & Traffic şemasında, uydurma Ocak raporu ve sıfır aktiviteli Şubat raporu yüklenir. Ardından sağlayıcı çağrısı yapılmadan (REUSE) yeniden analiz edilir.

- **Yeni metrikler:**
  - satılan adet 120
  - oturum 1.500
  - sayfa görüntüleme 2.100
  - sipariş kalemi 100 (adet değil)
  - oturum→satın alma %6,67
- **Kanıt kapsamı:** ölçülen metrik 15 → 20, uygulanabilir metrik 17 → 30.
  - Payda genişledi; bu bir yüzde iyileşmesi olarak sunulmaz.
  - 13 yeni alandan 5'i ölçüldü, 8'i "Bilinmiyor".
- **OPPORTUNITY'nin bilgi eksiği daralır:** Dönüşüm artık ölçülüyor, ama temaya **atfedilmiyor**; nedensellik iddiası yok.
- **WEAKNESS (ambalaj) değişmez:** Sales & Traffic iade verisi içermez, bu yüzden iade oranı bilinmiyor.
- **Bilinmeyen ≠ sıfır:** Gelir, iade, sepete ekleme ve gösterim "bilinmiyor" olarak kalır.

## 3. Demo sırasında örnek sorular

| Soru | Bugün nasıl cevaplanıyor |
|---|---|
| Müşteriler ürünümden memnun mu? | Bölüm 1: puan, dağılım, net memnuniyet |
| Müşteriler en çok neyden şikâyet ediyor, neyi seviyor? | Bölüm 1 temalar + Bölüm 2 WEAKNESS/OPPORTUNITY |
| Rakibime göre nerede gerideyim, nerede öndeyim? | Bölüm 1 karşılaştırma + Bölüm 2 Senaryo A/B |
| Önce neyi düzeltmeliyim? | Bölüm 2 öncelik sırası (WEAKNESS: HIGH) |
| Bu karara ne kadar güvenebilirim, ne eksik? | Bölüm 2 yeterlilik + bilgi eksikleri |
| Ürün sayfam ziyareti satışa çeviriyor mu? | Bölüm 3, **gerçek veri için SP-API bağlantısı gerekli** |
| Ambalaj şikâyeti iadeleri artırıyor mu? | **Henüz cevaplanamıyor**: iade raporu (FBA returns, ayrı rol) gerekir |
| Ne kadar kazanıyorum? | **Cevaplanmıyor**: gelir eşlemesi vergi doğrulamasını bekliyor; kârlılık kapsam dışı |

## 4. Bilinen sınırlamalar

- **Veriler sentetik.** Gerçek Samplebrand ürünü veya rakibi hiç analiz edilmedi.
  - Gerçek kamuya açık veri, ücretli bir sağlayıcı (Apify) gerektirir ve bu demoda kullanılmadı.
  - Fixture'ın pazar yeri alanı `UNKNOWN`.
- **THREAT üretilmiyor.** Taksonomide var, kural yok.
- **BSR** metrik olarak ölçülüyor ve karşılaştırılıyor, ama karar kurallarına girmiyor.
- **Dil:**
  - HTML raporu Türkçe.
  - Kaynak verisi orijinal dilinde (İngilizce) kalır: yorum alıntıları, tema adları, tema özetleri, ürün adları.
  - Fixture'daki sabit alıntı ve özetlerin yanında "çeviri" etiketli Türkçe açıklama var. Gerçek veride bilinmeyen yeni alıntılar için çeviri yoktur, yalnızca orijinal gösterilir.
  - Konsol çıktısındaki karar metinleri hâlâ İngilizce; sunumda HTML kullanılmalı.
- **Satıcı kanıtları:** Kaynak kayıt düzeyinde değil, türetilen metrik düzeyinde açıklanır (ör. "Oturum → satın alma oranı: %6,67 (100 / 1.500) … (2 kaynak kaydı)"). İç rapor satırlarının değerleri kontratta yer almaz.
- **Görsel kontrol (v3, 2026-10-08):** Yerel headless Chrome ile render edildi (arka plan ağı kapalı, geçici profil).
  - Ekran görünümü (1280 px) ve yazdırma stili (A4 genişliği, Senaryo C) gözle incelendi.
  - PDF çıktısı 9 A4 sayfa. **PDF sayfa kesme noktaları ayrı ayrı görüntülenemedi**: bu makinede PDF→görüntü aracı yok.
  - Görüşmeden önce tarayıcıda Ctrl+P önizlemesiyle bir kez bakın.
- **SP-API:**
  - Yalnızca fixture ile doğrulandı.
  - Brand Analytics rolü, gerçek doküman şekli, raporlama saat dilimi ve `orderedProductSales`'in vergi durumu **doğrulanmadı**.
  - Revizyon (supersede) mekanizması hazır ama Amazon'a bağlanmadı.
- **Nedensellik ve tahmin yok:** Atıf veya nedensellik iddiası üretilmez; tek dönem tahmin için yeterli değil.

## 5. Canlı SP-API bağlantısı için yetkilendirme kontrol listesi

Ayrıntılar: `docs/providers/amazon-auth.md` ve `docs/providers/amazon-live-smoke.md`. Bunlar görüşmede Samplebrand ile birlikte yapılacak adımlar. Lagrange tarayıcı yetkilendirmesini otomatikleştirmez.

- [ ] Samplebrand hesabının **Primary User**'ı görüşmede hazır.
- [ ] Hangi pazar yeri? (ör. amazon.com `ATVPDKIKX0DER`, amazon.com.tr `A33AVAJ2PDY3EV`). Kodda resmi marketplace ID listesi var; tahmin edilmez, sorulur.
- [ ] Hesapta **Brand Registry** ve **Brand Analytics** erişimi var mı? `GET_SALES_AND_TRAFFIC_REPORT` bu rolü ister. Rol yoksa smoke `BLOCKED_PERMISSION` döner ve sağlayıcı seçimi yeniden değerlendirilir (yedek: Shopify).
- [ ] Geliştirici kaydı ve **private** SP-API uygulaması (draft yeterli) Brand Analytics rolüyle oluşturuldu mu? Amazon tarafında onay süresi olabilir; Pazar'dan önce durumu teyit edin.
- [ ] Uygulamanın yetkilendirme limiti kontrol edildi.
- [ ] Seller Central → *Apps and Services → Develop Apps* → **Authorize app** ile refresh token alındı.
- [ ] Refresh token, client ID ve client secret **yalnızca** bir secret store'a konuldu. Repoya, CLI argümanına, sohbete veya loglara yazılmadı.
- [ ] Tek bir shell'e export edildi:
  - `LAGRANGE_AMAZON_SP_API_CLIENT_ID`, `..._CLIENT_SECRET`, `..._REFRESH_TOKEN`
  - `..._ACCOUNT_REF` (opak, ör. `samplebrand-main`), `..._MARKETPLACE_ID`
  - `LAGRANGE_AMAZON_SMOKE_CHILD_ASIN`
- [ ] Ay seçildi: tamamlanmış bir ay, ör. `2026-09`.
- [ ] Komut, yalnızca operatör tarafından ve bilinçli olarak çalıştırılır:
  `LAGRANGE_AMAZON_LIVE_SMOKE=1 node core/src/cli.js amazon-smoke-sales-traffic --month 2026-09 > smoke-result.json`
  - Salt-okunur ve tek seferliktir; izole geçici DB kullanır; çıktı yalnızca durumlar ve alan adlarıdır, iş verisi içermez.
- [ ] Sonuç değerlendirmesi:
  - `SUCCESS`: Step 4 kapanır.
  - `BLOCKED_PERMISSION`: rol yok.
  - `BLOCKED_AUTH_CONFIGURATION`: kimlik bilgisi eksik veya geçersiz.
  - `TARGET_NOT_PRESENT`: ASIN raporda yok.
- [ ] Görüşme sonrası: gerekiyorsa refresh token iptal edilir veya döndürülür (rotation operatörün sorumluluğunda).

## 6. Görüşme öncesi kontrol

- [ ] Bir gün önce `npm run demo:samplebrand` çalıştırıldı, HTML rapor tarayıcıda açılıp kontrol edildi.
  - Demo, anahtar içeren ortam değişkenleri çıkarılmış bir shell'de çalıştırılmalı.
  - Bu makinede `OPENAI_API_KEY` ve `OPENROUTER_API_KEY` tanımlı. Demo bu anahtarları okumaz ve çağrı yapmaz, ama ekran paylaşımında görünmemeli.
- [ ] `npm test` yeşil (paralel yükte nadiren dalgalanan loopback testi tek başına tekrar çalıştırılabilir).
- [ ] Ekran paylaşımında sırlar görünmüyor; secret store penceresi kapalı.
- [ ] Demo kendi geçici DB'sini sonunda siler (tasarım gereği). Çıktı klasörü (`%TEMP%\lagrange-samplebrand-demo-<zaman>`) silinmez.

## 7. Sunum akışı (5–7 dakika)

Hazırlık:
- Tarayıcıda `samplebrand-demo-report.tr.html` açık olmalı; sunum bu tek sayfa ve üstteki gezinme çubuğu (A · B · C) üzerinden yapılır.
- Terminal isteğe bağlı: `npm run demo:samplebrand` canlı çalıştırılabilir (birkaç saniye sürer).
- İlk cümle her zaman veri uyarısıdır.

**0:00–0:30 · Açılış ve uyarı**
> "Göstereceğim her rakam uydurma demo verisi; sizin gerçek satışlarınız veya hesabınız değil. Amaç, gerçek verinizle hangi soruların cevaplanabileceğini göstermek."
- Ekran: HTML'in üstündeki kırmızı DEMO / SYNTHETIC bandı ve hemen altındaki **Yönetici özeti** (tüm sunumun tek ekranlık özeti; kapanışta da buraya dönülebilir).

**0:30–1:30 · Lagrange hangi problemi çözüyor?**
> "Amazon satıcısı çok veri görüyor ama 'şimdi ne yapmalıyım ve buna ne kadar güvenebilirim' sorusunun cevabı dağınık: puanlar, yorumlar, rakip sayfaları, Seller Central raporları. Lagrange bunları tek yerde birleştiriyor ve her öneriyi kanıtına bağlıyor. Bilmediği şeyi de açıkça söylüyor."
- Vurgu: kanıta dayalı, deterministik; yapay zekâ tahmini yok (rapor girişinde: "Analiz deterministiktir; yapay zekâ modeli kullanılmadı").

**1:30–2:30 · Hangi verileri analiz ediyor? (Bölüm 1)**
- Ekran: HTML'de "Ürün özeti", ardından "A · Güçlü rakip" bölümündeki karşılaştırma tablosu.
- Kamuya açık ürün sayfası:
  - fiyat ve indirim
  - puan ve 246 yorum
  - memnuniyet dağılımı (%82 memnun)
  - BSR (Mugs #128)
  - yorumlardan çıkarılan temalar ve **kaynak alıntıları** (bu demoda sentetik fixture; orijinal dilinde, yanında Türkçe çevirisiyle)
- Rakip karşılaştırması: her satır avantaj / dezavantaj / karşılaştırılamaz.
> "Fiyatta 'dezavantaj' sadece yön; el yapımı ürün için yüksek fiyat bilinçli bir tercih olabilir. Sistem 'bu tek başına daha iyi ürün demek değil' diye kendini sınırlıyor."

**2:30–4:00 · Hangi kararları ve kanıtları üretiyor? (Bölüm 2)**
- Ekran: HTML'de "A · Güçlü rakip" karar kartları, ardından "B · Zayıf rakip"; sonunda "Karar sınıfları".
- Bir kartta "Kanıtlar" listesini gösterin: her kanıt, kime ait olduğu, değeri ve kaynağıyla yazılı.
- Senaryo A:
  - **ZAYIFLIK (yüksek öncelik):** Ambalaj şikâyeti + rakip memnuniyette önde.
    - Öneri, beklenen sonuç ve doğrulama metriği yanında yazıyor.
  - **FIRSAT:** El yapımı görünüm övgüsü konumlandırmada kullanılabilir.
- Senaryo B (daha zayıf, sentetik rakip): Aynı övgü bu kez **AVANTAJ** olur.
  > "Karar, kime karşı yarıştığınıza göre değişiyor."
- Her kararda **kanıt yeterliliği** (KISMİ / YETERLİ) ve **bilgi boşluğu** var.
  > "Ambalaj şikâyeti yorumlarla destekleniyor ama ticari büyüklüğü bilinmiyor; iade oranı olmadan bunu söyleyemeyiz."
- Rakip farkı iş diliyle okunur: "Rakip memnun payında 8 yüzde puan önde" (Senaryo A); zayıf rakibe karşı biz 5 yüzde puan öndeyiz (Senaryo B).
- Dürüstlük notu: Dört sınıftan **TEHDİT** tanımlı ama henüz üretilmiyor.

**4:00–5:30 · Satıcı hesabı bağlanırsa ne değişiyor? (Bölüm 3)**
- Ekran: HTML'de "C · Satıcı verisi": önce/sonra metrik tablosu ve "Bilgi eksikleri: hangisi kapandı, hangisi açık?" tablosu.
- Amazon'un resmi Sales & Traffic raporu biçiminde (yine uydurma) iki ay yüklendi. Sonra hiçbir dış çağrı yapmadan yeniden analiz edildi.
  - Yeni metrikler (yalnızca sentetik örnek): satılan adet 120, oturum 1.500, sayfa görüntüleme 2.100, sipariş kalemi 100, oturum→satın alma %6,67.
  - Kanıt kapsamı: ölçülen metrik 15 → 20, uygulanabilir metrik 17 → 30.
    > "Bu bir yüzde iyileşmesi değil: satıcı verisi 13 yeni ölçüm alanı açtı, 5'ini ölçebildik, 8'i bu raporda yok ve sıfır değil, bilinmiyor."
- FIRSAT kararının bilgi boşluğu **daraldı**: Dönüşüm artık ölçülüyor.
  - Ama sistem bunu övgüye **atfetmiyor**; nedensellik iddiası yok.
- ZAYIFLIK değişmedi: Bu rapor iade içermiyor.
  > "Doğru veriyi bağladıkça kararlar güçleniyor; bağlamadığımız yerde sistem tahmin uydurmuyor."
- Gelir bilinçli olarak "bilinmiyor": Amazon tutarının vergi durumu canlı raporla doğrulanmadı.

**5:30–6:30 · Henüz neyi yapamıyor?**
- Gerçek Samplebrand verisiyle hiç çalışmadı. Canlı SP-API bağlantısı henüz doğrulanmadı.
- İade oranı, gelir, kârlılık, reklam verisi yok. Tahmin ve nedensellik yok.
- TEHDİT sınıfı ve BSR'ye dayalı karar henüz yok. Kaynak alıntıları orijinal dilinde (İngilizce).

**6:30–7:00 · Sonraki adım (talep)**
> "Bugün sizinle birlikte salt-okunur, tek ürün ve tek ay için bir bağlantı testi yapabiliriz. Test hiçbir şey değiştirmez, iş verisi çıktısı vermez; sadece bağlantının ve yetkinin çalıştığını gösterir."
- Bölüm 5'teki kontrol listesine geçilir:
  - Primary User
  - pazar yeri
  - Brand Registry / Brand Analytics
  - private uygulama ve refresh token (sadece secret store)

Sık sorulabilecek sorular için §3 tablosu kullanılır. Cevap "henüz değil" ise neden ve hangi verinin gerektiği söylenir.
