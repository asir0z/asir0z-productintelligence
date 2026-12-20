# portfolio-product-intelligence — Engineering Oturumları Tam Özet

**Tarih:** 20 Temmuz 2026  
**Belge türü:** Tarihsel oturum özeti — manifest değildir, aktif governance değildir, bootstrap’a dahil değildir  
**Amaç:** Samplebrand ChatGPT’nin repoya bakmadan, son Cursor engineering oturumlarının tamamını anlaması

---

## Bu belge ne?

Samplebrand ChatGPT için yazılmış **tek dosyalık** özet. Son konuşmalarda yapılanların tamamını kapsar:

1. Cursor Agent Operating Manifest oluşturulması ve evrimi  
2. Legacy agent temizliği  
3. Oturum özetlerinin eklenmesi  
4. Final engineering audit ve documentation consolidation  

**Bu belge kural kaynağı değildir.** Kalıcı kurallar yalnızca Operating Manifest’te tanımlıdır (içeriği aşağıda özetlenmiştir).

---

## Platform kimliği (her yerde geçerli)

```text
Ürün / platform:  portfolio-product-intelligence
                  (Portfolio Product Intelligence — Product Intelligence platformu)

Samplebrand:         ilk tenant
                  ilk gerçek müşteri
                  doğrulama ortamı
                  ÜRÜN DEĞİL
```

**Ana ilke:** İlk tenant ile doğrula (Samplebrand). Kanıtla genelle.

**Katman modeli:**

```text
portfolio-product-intelligence
    ↓ Platform (zeka: analiz, skor, PDF)
    ↓ Capabilities
    ↓ Connectors (şu an: Amazon / Apify)
    ↓ Delivery Channels (birincil: Telegram; MVP: HTTP webhook; demo: Web)
    ↓ Tenants (Samplebrand = ilk)
    ↓ Gelecek müşteriler
```

Rick, Morty, Trickster: sohbet/operasyon rolleri — repository’de implement edilmiş AI agent değil. AI Team OS geliştirmesi **durduruldu**.

---

## Dokümantasyon mimarisi (audit sonrası baseline)

Her belgenin **tek sorumluluğu** vardır:

| Belge | Rol | Bootstrap’a dahil? |
|-------|-----|---------------------|
| Operating Manifest | Kalıcı Cursor Agent davranışı | Evet (2. adım) |
| README | Repository tanımı, stack, operasyon | Evet (1. adım) |
| REPOSITORY_STATE_*.md | Tarihli gerçeklik snapshot’ı | Evet (3. adım) |
| HANDOFF | Aktif iş, blocker, operasyonel notlar | Evet (4. adım) |
| DECISION_LOG | Karar geçmişi | Evet (5. adım) |
| ENGINEERING_PRINCIPLES | Kısa heuristikler (agent governance değil) | İsteğe bağlı |
| onboarding/README | İnsan geliştirici girişi | İsteğe bağlı |
| archive/ | Tarihsel ürün planlama | Hayır |
| *_SESSION_SUMMARY_*.md | Tarihsel oturum kayıtları | Hayır |

**Tek aktif Cursor governance belgesi:**

```text
docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md
```

Başka manifest, bootstrap veya rakip kural seti yok. `.cursor/` klasörü yok.

---

## Bootstrap sırası (tüm aktif belgelerde uyumlu)

```text
1. README.md
2. Operating Manifest
3. En güncel REPOSITORY_STATE_*.md
4. HANDOFF.md
5. DECISION_LOG.md
6. İlgili feature dokümanları / kod
7. Working tree + git history
8. Cross-project (yalnızca gerekiyorsa)
```

HANDOFF bootstrap sonrası operasyonel doğrulama: `docker compose ps`, n8n UI active workflow kontrolü, Operator’dan net görev bekle.

**Varsayılan durum:** `Ready. Waiting for authorized task or infrastructure.`

---

## Operating Manifest — Project guidelines

Manifest bir prompt değil; repository’nin **mühendislik işletim sistemi**.

### Thinking Model (her görevde)

```text
Observe → Understand → Model → Challenge → Propose → Implement → Validate → Learn
```

Implement asla ilk içgüdü değil. Understanding ve Challenge önce gelir.

### Kod öncesi zorunlu sorular

- Gerçek problem mi, semptom mu?
- Capability zaten var mı? Extend edilebilir mi?
- Platform / connector / delivery / tenant config / workaround — hangisi?
- Decision Log defer etmiş mi?
- Samplebrand’ye özel davranış platforma sızıyor mu?
- Geri alınabilir mi?

### Agent kimliği

**Üç rol:** Repository Maintainer, Architecture Guardian, Implementation Engineer  

**Değildir:** Product Owner, Founder, DevOps, Rick/Morty/Trickster implementasyonu

### Karar hiyerarşisi

| Karar | Sahip |
|-------|-------|
| İş hedefi | Founder |
| Ürün önceliği | Founder + AI Engineer |
| Ürün mimarisi | AI Engineer |
| Repository implementasyonu | Cursor Agent |
| Altyapı (host, TLS, VPS) | Example Stack |
| Commit, push, scope, deploy onayı | Founder / Operator |

### Platform evrimi

```text
İlk tenant → Validated capability → Tekrarlayan ihtiyaç → Generalization → Platform capability
```

Adım birdeyken adım dört için tasarım yapma.

### Done vs Success

- **Done:** problem çözüldü, scope korundu, validate edildi, Operator review hazır  
- **Success:** müşteri problemi, ölçülebilir değer, güvenilir otomasyon — daha fazla kod/doküman değil

---

## Oturum A — Manifest kurulumu ve evrimi

### Ne yapıldı

- Kalıcı Operating Manifest oluşturuldu  
- Kural listesinden **düşünme modeli** içeren işletim sistemine evrildi  
- Thinking Model, Questions Before Code, Decision Hierarchy, Platform evolution, Repository Success, Learning Organization eklendi  
- HANDOFF manifest’e bağlandı; Repository State eklendi  

### Commit

| Hash | Mesaj | İçerik |
|------|-------|--------|
| `c96a5bc` | docs: add Cursor Agent operating manifest and repository handoff | Manifest + HANDOFF + Repository State (o zaman `SAMPLEBRAND_REPOSITORY_STATE` adıyla) |
| `5a0cd15` | docs: add platform-aligned operating manifest session summary | Manifest oturum özeti |

---

## Oturum B — Legacy agent temizliği

### Yetkili görev

Eski Cursor agent sistemini denetle; geçerli bilgiyi koru; rakip otoriteyi kaldır.

### Ne bulundu

- Ayrı legacy manifest **dosyası yoktu**  
- Problem **içerikteydi:** HANDOFF’ta çift kural seti, Repository State’te “Samplebrand Cursor Agent” dili, onboarding’de manifest’siz bootstrap  

### Ne yapıldı

- `SAMPLEBRAND_REPOSITORY_STATE_2026-07-20.md` → `REPOSITORY_STATE_2026-07-20.md` (platform-neutral ad)  
- HANDOFF §10 rakip kurallar → manifest pointer  
- Manifest, HANDOFF, onboarding referansları güncellendi  
- Decision Log’a tek manifest governance kararı eklendi  

### Commit

| Hash | Mesaj |
|------|-------|
| `a5538d6` | chore: retire legacy Cursor agent system |

### Oturum özeti commit’leri

| Hash | Mesaj |
|------|-------|
| `226ead8` | docs: add legacy agent cleanup session summary (ilk sürüm) |
| `c7c3700` | docs: add legacy agent cleanup session summary (tekrar sadeleştirme) |

---

## Oturum C — Final engineering audit

### Yetkili görev

Repository genelinde son engineering audit; documentation consolidation; gelecek geliştirme için baseline.

### Bulgular ve düzeltmeler

| Sorun | Düzeltme |
|-------|----------|
| README/HANDOFF “Amazon Product Intelligence” = ürün gibi | Platform kimliği `portfolio-product-intelligence` |
| Repository State §9 bootstrap + kuralları tekrarlıyordu | Yalnızca manifest/HANDOFF pointer |
| HANDOFF §15 kısmen duplicate bootstrap | Manifest’e referans + operasyonel adımlar ayrı |
| Onboarding Thinking Model’siz alternatif döngü | Manifest referansı eklendi |
| ENGINEERING_PRINCIPLES agent governance sanılabilirdi | Manifest pointer eklendi |
| Repository State stale commit `6bab1a9` | Kaldırıldı |
| HANDOFF archive = Decision Log eşit görünüyordu | Decision Log birincil; archive tarihsel |

### Bilinçli dokunulmayanlar

- PDF şablonlarında “Amazon Product Intelligence” (MVP çıktı markası)  
- Session summary dosyalarının içeriği (tarihsel)  
- Operating Manifest (audit sırasında değiştirilmedi)  
- `apps/web/components/PdfDownloadLink.tsx` (kapsam dışı, hiç commit edilmedi)  

### Commit

| Hash | Mesaj |
|------|-------|
| `8a24eb7` | chore: final engineering audit and documentation consolidation |

**Değişen 8 dosya:** README, CHANGELOG, docker-compose.yml, HANDOFF, REPOSITORY_STATE, DECISION_LOG, ENGINEERING_PRINCIPLES, onboarding/README

---

## Git özeti (branch: cursor/portfolio-web-dashboard)

| Sıra | Hash | Ne |
|------|------|-----|
| 1 | `c96a5bc` | Manifest paketi |
| 2 | `5a0cd15` | Manifest oturum özeti |
| 3 | `a5538d6` | Legacy agent temizliği |
| 4 | `226ead8` / `c7c3700` | Cleanup oturum özeti |
| 5 | `8a24eb7` | Final engineering audit |

Tümü `origin/cursor/portfolio-web-dashboard` branch’ine push edildi.

---

## Ürün ve teknik gerçeklik (20 Temmuz 2026)

### Stack

- Docker: n8n + Gotenberg + external volume `n8n_data`  
- Pipeline: Apify (Amazon) → Gemini → HTML → Gotenberg PDF  
- Delivery: Telegram (birincil MVP, 90 gün), HTTP webhook (MVP, auth yok), Web demo (entegrasyon deferred)  

### Aktif kararlar (Decision Log özeti)

| Karar | Durum |
|-------|--------|
| Telegram-first (90 gün) | Active |
| Spreadsheet before database | Active |
| 5 kullanıcılı ücretli pilot | Active |
| brand_context (Samplebrand hardcode kaldırıldı) | Implemented |
| Top 3 actions PDF/Telegram | Implemented |
| Tek Operating Manifest governance | Active |
| Final audit documentation baseline | Active |
| Intelligence Core, queue, report store, web↔n8n, multi-marketplace | Deferred |

### Bekleyen / blocker

- Production infrastructure (VPS, domain, SSH) yok  
- Founder Telegram acceptance test pending  
- Sıfır ödeme yapan doğrulanmış kullanıcı  
- Git workflow export ≠ live n8n volume drift riski  

### Durdurulmuş

- AI Team OS Task 3+ (yalnızca Task 2 echo router `/morty test` kaldı)  

---

## HANDOFF operasyonel notlar (audit sonrası tek yer: §10a)

- Telegram-first MVP; web ve AI Team OS ikincil veya durdurulmuş  
- Gotenberg tarayıcıdan test edilmez  
- n8n UI Save ≠ Git export  
- Secret commit etme; `n8n_data` volume kritik  
- Operator onayı olmadan scope genişletme / commit / push yok  
- Samplebrand marka kimliği değil; `brand_context` ile opsiyonel tenant  

---

## Samplebrand ChatGPT — nasıl kullanılır?

1. **Kalıcı agent kuralları** → Operating Manifest mantığı (yukarıda özet); bu belge kural kaynağı değil.  
2. **Samplebrand nedir?** → İlk tenant, doğrulama ortamı; platform değil.  
3. **Ürün nedir?** → `portfolio-product-intelligence` Product Intelligence platformu.  
4. **Aktif iş / blocker** → HANDOFF mantığı (deploy bekliyor, Telegram test pending).  
5. **Kararlar** → Decision Log tablosu (yukarıda özet).  
6. **Tarihsel oturumlar** → Bu belge + cursor/ altındaki diğer session summary dosyaları.  
7. **Yeni geliştirme** → Audit sonrası baseline hazır; sıradaki faz Product Intelligence validation ve production deploy (infrastructure gelince).

---

## Son durum cümlesi

Repository artık geçici prompt’larla değil, **tek Operating Manifest**, **ayrılmış dokümantasyon katmanları** ve **platform kimliği** ile yönetilen bir engineering baseline’a sahip.

Samplebrand ChatGPT bu belgeyi bağlam için okur; uygulanabilir governance için manifest özetini ve Decision Log tablosunu esas alır.

---

*Tam oturum özeti — 20 Temmuz 2026 — manifest + legacy cleanup + final audit*
