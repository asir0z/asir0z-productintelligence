# portfolio-product-intelligence — Legacy Agent Temizliği Oturum Özeti

**Tarih:** 20 Temmuz 2026  
**Belge türü:** Oturum özeti — manifest değildir, kalıcı kural değildir  
**Repository:** `portfolio-product-intelligence`  
**Amaç:** Bu belge, Cursor agent oturumunda yapılan legacy agent temizliği ve manifest çalışmasının tamamını Samplebrand ChatGPT’nin repoya bakmadan okuyabilmesi için tek dosyada anlatır.

---

## Bu belge ne değildir?

- Samplebrand’ye ait bir agent manifesti değildir
- Cursor’un kalıcı işletim sistemi değildir
- Yeni kural veya mimari önerisi içermez

**Platform kimliği:** `portfolio-product-intelligence` (Product Intelligence platformu)  
**Samplebrand:** yalnızca ilk tenant ve doğrulama ortamı — ürün değil

---

## Oturumun büyük resmi

Bu repository için iki büyük engineering oturumu tamamlandı:

### Oturum A — Operating Manifest kurulumu

Repository’ye kalıcı bir **Cursor Agent işletim sistemi** eklendi. Bu artık repository’nin mühendislik anayasası.

**Kalıcı belge:** `docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md`

**Git commit’leri:**
- `c96a5bc` — manifest paketi (manifest + HANDOFF + Repository State)
- `5a0cd15` — platform kimliğiyle uyumlu oturum özeti

### Oturum B — Legacy agent temizliği

**Cleanup commit:** `a5538d6` — `chore: retire legacy Cursor agent system`

Bu dosya (`LEGACY_AGENT_CLEANUP_SESSION_SUMMARY_2026-07-20.md`) Oturum B’nin tarihsel özetidir — bootstrap’a dahil değildir; aktif governance değildir.

---

## Oturum B’de ne bulundu?

Kapsamlı tarama yapıldı:

- `.cursor/` klasörü — **yok** (otomatik yüklenen Cursor kuralı yok)
- Ayrı legacy manifest dosyaları (`SAMPLEBRAND_CURSOR_AGENT.md` vb.) — **yok**
- Rakip governance — **vardı**, ama dosya olarak değil **içerik olarak**:
  - Repository State belgesinde “Samplebrand Cursor Agent” dili
  - HANDOFF içinde manifest ile çakışan “Agent çalışma kuralları” bölümü
  - Onboarding’de manifest’siz eski bootstrap sırası
  - README’de eksik dokümantasyon haritası

**Sonuç:** Silinecek ayrı manifest dosyası yoktu. Asıl problem **çift otorite** ve **Samplebrand-merkezli çerçeveleme** idi.

---

## Ne korundu? (Silinmedi)

| Dosya / sistem | Neden korundu |
|----------------|---------------|
| `docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md` | Tek aktif Cursor governance belgesi |
| `docs/cursor/OPERATING_MANIFEST_SESSION_SUMMARY_2026-07-20.md` | Manifest oturumunun tarihsel kaydı |
| `docs/archive/phoenix-phase-one/EXECUTION_CONSTITUTION.md` | Tarihsel ürün kararları (90 gün sözleşmesi); Cursor governance değil |
| `apps/web/AGENTS.md` | Yalnızca Next.js framework kuralları; repo geneli agent değil |
| `workflows/AI_Team_OS_Telegram_Router.json` | Durdurulmuş echo router; runtime artifact, governance değil |
| `docs/ENGINEERING_PRINCIPLES.md` | Kısa mühendislik heuristikleri |

Rick, Morty, Trickster: **sohbet/operasyon rolleri** — repository’de implement edilmiş AI agent değil. AI Team OS geliştirmesi **durduruldu**.

---

## Ne değiştirildi?

### 1. Repository State yeniden adlandırıldı ve düzeltildi

**Eski ad:** `docs/SAMPLEBRAND_REPOSITORY_STATE_2026-07-20.md`  
**Yeni ad:** `docs/REPOSITORY_STATE_2026-07-20.md`

**Neden:** Dosya adı ve giriş metni Samplebrand’yi ürün/platform gibi gösteriyordu (“Emekli edilen Samplebrand Cursor Agent…”). Platform kimliği `portfolio-product-intelligence` olmalı; Samplebrand yalnızca ilk tenant.

**İçerik değişiklikleri:**
- Başlık platform odaklı yapıldı
- “Manifest yazma” gibi artık geçersiz tavsiyeler kaldırıldı
- Bölüm 9, manifest-first bootstrap sırasına çekildi
- Operasyonel hatırlatmalar korundu (Telegram-first, export disiplini, secret yasağı, AI Team OS durdu vb.)

### 2. HANDOFF — rakip kural seti kaldırıldı

**Eski §10:** “Agent çalışma kuralları (Phoenix / Operation Build)” — 7 madde, manifest ile aynı kuralları tekrarlıyordu.

**Yeni §10:** “Cursor Agent governance” — tek cümlelik yönlendirme:
> Repository genelinde Cursor davranışı yalnızca Operating Manifest’te tanımlıdır.

**§15 bootstrap** manifest ile hizalandı:
1. README (gerekirse)
2. Operating Manifest
3. En güncel REPOSITORY_STATE
4. HANDOFF + DECISION_LOG
5. docker compose ps
6. n8n UI workflow kontrolü
7. Operator’dan net görev bekle
8. Infrastructure yoksa production deploy yapma

### 3. Operating Manifest — referans güncellemesi

Manifest içindeki tüm `SAMPLEBRAND_REPOSITORY_STATE_*.md` referansları `REPOSITORY_STATE_*.md` olarak güncellendi. Governance mantığı değişmedi; dosya adı platform kimliğiyle uyumlu hale geldi.

### 4. Onboarding güncellendi

`docs/onboarding/README.md`:
- Platform / Samplebrand ayrımı eklendi
- Bilgi kaynağı önceliğine manifest ve REPOSITORY_STATE eklendi
- Referans tablosuna manifest, HANDOFF, REPOSITORY_STATE eklendi

### 5. README güncellendi

Ana README dokümantasyon tablosuna eklendi:
- Operating Manifest
- HANDOFF
- REPOSITORY_STATE
- Onboarding (Cursor governance değil, developer onboarding)

Klasör yapısı şeması `docs/cursor/` ve yeni dosya adlarını yansıtacak şekilde güncellendi.

### 6. Decision Log’a governance kararı eklendi

Yeni kayıt:
> Single Cursor Agent Operating Manifest as sole repository-wide governance

Gerekçe: HANDOFF’taki çift bootstrap ve Samplebrand-merkezli agent çerçevelemesi belirsizlik yaratıyordu.

### 7. Manifest oturum özeti — küçük düzeltme

`OPERATING_MANIFEST_SESSION_SUMMARY_2026-07-20.md` içinde eski Repository State dosya adı yeni ada güncellendi (tarihsel kayıt tutarlılığı).

---

## Bilgi kaybı oldu mu?

**Hayır.** Silinen ayrı dosya yoktu. Taşınan bilgi:

| Eski konum | Bilgi | Yeni konum |
|------------|-------|------------|
| Repository State §9 | Operasyonel hatırlatmalar | Aynı belge, manifest-first bootstrap altında |
| HANDOFF §10 | Phoenix / Operation Build kuralları | Zaten manifest **Working Discipline** içinde — HANDOFF artık oraya yönlendiriyor |

Taşınmayan (bilinçli):
- Durdurulmuş AI Team OS planları
- Rick/Morty/Trickster kod agent’ı varsayımları
- Manifest’te zaten olan Thinking Model tekrarı
- Tarihsel EXECUTION_CONSTITUTION (archive’da kaldı)

---

## Repository’nin güncel dokümantasyon hiyerarşisi

```text
Operating Manifest
    → kalıcı Cursor Agent davranışı (nadiren değişir)

Repository State (REPOSITORY_STATE_YYYY-MM-DD.md)
    → o anki gerçeklik: workflow’lar, borç, sınırlamalar

HANDOFF
    → aktif iş, blocker, operasyonel bağlam

Decision Log
    → neden bu kararlar alındı

Session Summary (cursor/ altında, tarihli)
    → belirli oturumların tarihsel kaydı (bootstrap’a dahil değil)
    → örnek: OPERATING_MANIFEST_SESSION_SUMMARY_2026-07-20.md
    → örnek: LEGACY_AGENT_CLEANUP_SESSION_SUMMARY_2026-07-20.md (bu belge)
```

**Tek aktif Cursor governance belgesi:**
`docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md`

---

## Manifest’in özü (Samplebrand ChatGPT için kısa özet)

Manifest bir kural listesi değil, **düşünme modeli** içerir:

```text
Observe → Understand → Model → Challenge → Propose → Implement → Validate → Learn
```

**Ana ilke:** İlk tenant ile doğrula (Samplebrand). Kanıtla genelle.

**Platform katmanları:**
```text
portfolio-product-intelligence
    → Platform (zeka çekirdeği)
    → Connectors (Amazon/Apify şu an)
    → Delivery (Telegram birincil)
    → Tenants (Samplebrand = ilk)
```

**Agent üç roldür:** Repository Maintainer, Architecture Guardian, Implementation Engineer.

**Agent değildir:** Product Owner, Founder, DevOps, Rick/Morty/Trickster implementasyonu.

**Operator** commit, push, scope, destructive action onayını verir. Agent hazırlar, yetki bekler.

---

## Aktif ürün kararları (Decision Log özeti)

| Karar | Durum |
|-------|--------|
| Telegram-first (90 gün) | Active |
| Spreadsheet before database | Active |
| 5 kullanıcılı ücretli pilot | Active |
| brand_context (Samplebrand hardcode kaldırıldı) | Implemented |
| Top 3 actions PDF/Telegram | Implemented |
| Tek Operating Manifest governance | Active (yeni) |
| Intelligence Core, queue, report store, web↔n8n | Deferred |
| Multi-marketplace, dashboard | Deferred |

---

## Git durumu (20 Temmuz 2026 sonu)

**Branch:** `cursor/portfolio-web-dashboard`

| Commit | Ne yaptı |
|--------|----------|
| `c96a5bc` | Manifest paketi: manifest + HANDOFF + Repository State (eski adla) |
| `5a0cd15` | Manifest oturum özeti |
| `a5538d6` | Legacy agent temizliği (7 dosya; aşağıdaki liste) |
| *(bu belge)* | Legacy agent cleanup oturum özeti — `docs: add legacy agent cleanup session summary` |

**`a5538d6` kapsamında değişen dosyalar:**
- README.md
- docs/HANDOFF.md
- docs/DECISION_LOG.md
- docs/SAMPLEBRAND_REPOSITORY_STATE → docs/REPOSITORY_STATE (rename + içerik)
- docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md
- docs/cursor/OPERATING_MANIFEST_SESSION_SUMMARY_2026-07-20.md
- docs/onboarding/README.md

**Commit dışı (korundu):** `apps/web/components/PdfDownloadLink.tsx`

---

## Doğrulama (temizlik sonrası)

- Bootstrap sırası manifest, HANDOFF, onboarding, Repository State arasında uyumlu
- HANDOFF rakip kural seti taşımıyor; Samplebrand “Cursor Agent sahibi” dili kaldırıldı
- Secret/credential commit edilmedi
- Oturum özetleri bootstrap’a dahil değil (yukarıdaki hiyerarşi)

---

## Samplebrand ChatGPT için pratik kullanım

1. **Kalıcı agent davranışı** → Operating Manifest (bu belgede “Manifest’in özü” bölümünde özetlendi).
2. **Samplebrand** → İlk tenant ve doğrulama ortamı; platform değil.
3. **Ürün** → `portfolio-product-intelligence` Product Intelligence platformu.
4. **Rick/Morty/Trickster** → Sohbet/operasyon rolleri; repo agent’ı değil; AI Team OS durdu.
5. **Yeni Cursor oturumu** → Manifest → REPOSITORY_STATE → HANDOFF → DECISION_LOG; archive ile başlama.

**Varsayılan agent durumu:**
```text
Ready. Waiting for authorized task or infrastructure.
```

---

## Son cümle

Bu oturumun amacı “dosya silmek” değildi — **bilgiyi korumak, eski otoriteyi kaldırmak, tek bir Cursor işletim modeli bırakmak** idi.

Repository artık gelecek Cursor oturumlarının “hangi manifeste güveneceğim?” sorusunu sormadan başlayabileceği bir governance katmanına sahip.

---

*Oturum özeti — 20 Temmuz 2026 — legacy agent temizliği + manifest çalışması*
