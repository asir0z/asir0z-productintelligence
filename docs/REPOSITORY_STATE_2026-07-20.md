# portfolio-product-intelligence — Repository State — 2026-07-20

**Belge türü:** Mevcut durum arşivi (manifest değildir)  
**Kaynak:** Repository incelemesi + canlı Docker/n8n doğrulaması (20 Temmuz 2026)  
**Amaç:** Repository’nin o anki gerçekliğini kaydetmek — yapı, workflow’lar, teknik borç, sınırlamalar

Kalıcı Cursor Agent davranışı için tek kaynak: `docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md`

**Platform:** `portfolio-product-intelligence` (Product Intelligence platformu)
**Samplebrand:** ilk tenant ve doğrulama ortamı — ürün kimliği değil

Bu belge yeni manifest, kural veya mimari önerisi içermez.

---

# 1. Repository Durumu

## Mevcut amaç

Amazon ürün URL/ASIN girdisinden müşteri yorumlarını toplayıp AI ile analiz eden, yönetici PDF raporu üreten ve Telegram (birincil MVP) veya HTTP webhook ile teslim eden **Product Intelligence** sistemidir. Uzun vadeli hedef: müşteri geri bildirimlerini ticari kararlara dönüştürmek; bugün yalnızca doğrulanabilir MVP parçaları geliştirilir.

Git remote adı: `portfolio-product-intelligence`. UI/marka metinlerinde **Portfolio Product Intelligence** geçer.

## Ana klasör yapısı

| Yol | Rol |
|-----|-----|
| `docker-compose.yml` | n8n + Gotenberg stack |
| `.env.example` / `.env` | Ortam değişkenleri (`.env` commit edilmez) |
| `workflows/` | n8n workflow export JSON (Git kaynağı) |
| `templates/` | HTML rapor şablonu referansı |
| `scripts/` | Export, backup, restore, manager (PS1 + sh) |
| `apps/web/` | Next.js demo panel (Compose dışı) |
| `docs/` | Karar log, handoff, cursor manifest, onboarding, arşiv |
| `backup/` | Yerel snapshot (gitignore) |
| `.tmp/` | Yerel import kopyası (AI Team OS router) |

## Aktif modüller

| Modül | Durum |
|-------|--------|
| Docker stack (n8n + Gotenberg) | Çalışır (yerel) |
| Product Intelligence pipeline | Workflow export + canlı n8n volume |
| Telegram Product Report | Export mevcut; canlı n8n'de **inactive** |
| Web Product Report | Export + canlı n8n'de **active** |
| AI Team OS Telegram Router | Export + canlı n8n'de **active** (echo only, LLM yok) |
| Next.js web UI | Repo'da mevcut; demo mod; ayrı `npm run dev` |

## Tamamlanmış sistemler

- Docker Compose: n8n + Gotenberg + external volume `n8n_data`
- Workflow export/import ve Git disiplini (scriptler)
- Product Intelligence: Apify → Gemini → HTML → Gotenberg PDF
- `brand_context` (Decision 5); Samplebrand hardcode prompt/mock'tan kaldırıldı
- PDF/Telegram caption'da top 3 actions (Decision 4)
- Phoenix assessment, Server Preparation (Deployment Playbook onaylandı — ayrı dosya değil, Morty onayı)
- AI Team OS Task 2: Telegram echo router (`/morty test` → statik yanıt)

## Devam eden çalışmalar

| Konu | Durum |
|------|--------|
| Telegram-first MVP validation (90 gün) | Karar aktif; gerçek kullanıcı kanıtı yok |
| Founder Telegram acceptance test | `TELEGRAM_ALLOWED_USER_IDS` + `/morty test` ve/veya PDF raporu — pending |
| Production server deployment | Infrastructure yok; playbook hazır, deploy bekliyor |
| `apps/web` | Branch'te geliştirildi; n8n entegrasyonu bilinçli ertelendi |

## Deneysel / durdurulmuş alanlar

| Alan | Durum |
|------|--------|
| **AI Team OS** (Morty/Rick/Trickster LLM rolleri, `/team`) | **Geliştirme durduruldu** — yalnızca Task 2 echo router kaldı |
| Intelligence Core extraction | Deferred (Decision log) |
| Report store, queue, dashboard | Deferred |
| Web ↔ n8n API entegrasyonu | Deferred (Decision 1) |

## Teknik borçlar (gerçek)

- Git workflow export'ları ile canlı `n8n_data` volume drift (active state, olası eski prompt içeriği)
- `Product_Intelligence.json`: `Get dataset items` sabit `datasetId` — runtime doğrulama gerekir
- `Strategy Consultant` node workflow'da tanımlı ama ana akışa bağlı değil (ölü node)
- `Build HTML Report` inline HTML; `templates/report-template.html` ile senkron drift riski
- `n8nio/n8n:latest` tag pin yok
- Gotenberg host port `3001` dışarı açık
- Web Product Report: auth yok (MVP)
- `.env.example` içinde `TELEGRAM_ALLOWED_USER_IDS` yok (local `.env`'de kullanılıyor)
- `apps/web` API sözleşmesi (JSON + pdf_url) ile n8n Web Report (PDF binary) uyumsuz

## Bilinen sorunlar

- Production sunucu, domain, public IP, SSH yok
- Sıfır doğrulanmış ödeme yapan kullanıcı (Decision log)
- Aynı Telegram bot token ile iki active `telegramTrigger` çakışır (şu an Product Report inactive, AI Team OS + Web aktif — farklı trigger tipleri)
- AI Team OS router: boş `TELEGRAM_ALLOWED_USER_IDS` → tüm mesajlar `Unauthorized.`

---

# 2. Mevcut Teknoloji Yığını

**Repository'de gerçekten bulunanlar** (varsayım yok):

| Bileşen | Mevcut mu | Detay |
|---------|-----------|--------|
| Docker | Evet | Docker Compose v2 |
| Docker Compose | Evet | `docker-compose.yml` — 2 servis |
| n8n | Evet | `n8nio/n8n:latest`; canlı sürüm **2.30.7** (volume) |
| Gotenberg | Evet | `gotenberg/gotenberg:8-chromium` |
| n8n workflow'ları | Evet | 4 export + canlı 4 workflow |
| Apify | Evet | n8n node + credential; Amazon scraper actor |
| Google Gemini | Evet | n8n `@n8n/n8n-nodes-langchain` + `googlePalmApi` credential |
| Telegram | Evet | n8n `telegramTrigger` + `telegram` send nodes |
| Next.js | Evet | `apps/web` — Node 20+, ayrı process |
| HTML → PDF | Evet | Gotenberg Chromium endpoint |
| External Docker volume | Evet | `n8n_data` |
| SQLite | Evet | n8n iç DB (`database.sqlite` volume içinde); ayrı uygulama DB yok |
| Python servisleri | **Hayır** | Repo'da `.py` dosyası yok |
| PostgreSQL / Redis / Queue | **Hayır** | Bilinçli rejected/deferred |
| MCP sunucusu | **Hayır** | Workflow'larda `"availableInMCP": false` |
| WhatsApp entegrasyonu | **Hayır** | Yalnızca arşiv belgede alternatif kanal hipotezi |
| CRM entegrasyonu | **Hayır** | — |
| Tailscale | Ortam | `.env.example` yorumunda geçer; yerel kurulumda `WEBHOOK_URL` Tailscale hostname kullanılmış olabilir — repo'da Tailscale config dosyası yok |

---

# 3. AI Ekosistemi

## Repository'de kod olarak bulunan AI yapısı

| Yapı | Amaç | Mevcut durum | İlişki |
|------|------|--------------|--------|
| **Review Intelligence Engine** (n8n agent) | Amazon yorum verisinden yapılandırılmış JSON analiz | Product Intelligence workflow'unda **aktif akışta** | Gemini + Structured Output Parser |
| **Strategy Consultant** (n8n agent) | Stratejik rapor metni (markdown) | Node **var**, ana akışa **bağlı değil** (ölü) | Decision 4: ayrı pipeline activate edilmedi |
| **AI Team OS — Morty komutu** | `/morty` Telegram komutu | Echo router only; **LLM yok**, Morty rolü yok | AI Team OS **durduruldu** |
| **Rick / Trickster** | AI Team OS planında tanımlı | **Repo'da implementasyon yok** | — |
| **Morty / Rick / Trickster (operasyonel roller)** | Planlama/sprint/mimari karar (sohbet rolleri) | Cursor/Founder süreç rolleri; **kod değil** | Samplebrand ChatGPT / Morty onay döngüsü |

**Özet:** Gerçek AI çalışması Product Intelligence içindeki Gemini agent(lar)dır. Rick/Morty/Trickster Telegram AI agent'ları **henüz bağlanmadı**; AI Team OS geliştirmesi durduruldu.

---

# 4. Product Intelligence

## Bugün çözebildiği problemler (teknik olarak)

- Amazon ürün sayfası + yorum verisi çekme (Apify)
- Yorumlardan yapılandırılmış analiz (skor, özet, güçlü/zayıf, aksiyonlar, riskler)
- Yönetici PDF raporu üretimi (Gotenberg)
- Telegram üzerinden PDF teslimi (Telegram Product Report workflow — inactive olabilir)
- HTTP webhook üzerinden PDF binary (Web Product Report — active, auth yok)
- Opsiyonel `brand_context` ile tenant-ton ayarı
- Demo web arayüzünde mock rapor gösterimi

## Henüz çözemedikleri

- Gerçek kullanıcı / ödeme kanıtı
- Outcome tracking (spreadsheet süreci founder-owned, repo'da yok)
- Web UI'dan canlı rapor üretimi (entegrasyon deferred)
- Çoklu marketplace
- Rapor geçmişi / persistence
- Queue / eşzamanlı iş yükü yönetimi
- Production deploy (sunucu yok)
- AI Team OS çoklu rol danışmanlığı (`/rick`, `/trickster`, `/team`)
- Canonical marketplace model (Apify ham şeması doğrudan kullanılıyor)

---

# 5. Aktif Bilgi Kaynakları

| Kaynak | Kullanım | Mevcut mu |
|--------|----------|-----------|
| Amazon ürün + yorum verisi | Apify actor → Product Intelligence | Evet |
| Müşteri yorumları | Apify üzerinden; analiz girdisi | Evet |
| n8n workflow state | `n8n_data` volume (sqlite) | Evet |
| Workflow export JSON | `workflows/` Git | Evet |
| HTML rapor şablonu | `templates/` + workflow inline HTML | Evet |
| `docs/DECISION_LOG.md` | Ürün/mühendislik kararları | Evet |
| `docs/archive/` | Tarihsel planlama (aktif rehber değil) | Evet |
| WhatsApp analizleri | — | **Hayır** |
| CRM | — | **Hayır** |
| Samplebrand web sitesi / iç veri | — | **Hayır** (repo'da yok) |
| Vector DB / agent memory dosyaları | AI Team OS planında | **Hayır** (implement edilmedi) |

---

# 6. Çalışan Workflow'lar

## Git export (`workflows/`) — export `active` bayrağı

| Workflow | Git `active` | Amaç |
|----------|--------------|------|
| Product Intelligence | false | Çekirdek analiz sub-workflow |
| Telegram Product Report | false | Telegram → PDF MVP |
| Web Product Report | false | HTTP webhook → PDF |
| AI Team OS — Telegram Router | (export'ta false olabilir) | `/morty` echo router |

## Canlı n8n (20 Temmuz 2026 — volume doğrulandı)

| Workflow | Live `active` | Amaç | Bağımlılıklar |
|----------|---------------|------|----------------|
| Product Intelligence | **true** | Apify + Gemini + Gotenberg PDF | Apify, Gemini credentials; Gotenberg container |
| Telegram Product Report | **false** | Telegram ASIN/URL → PDF | Telegram, Gemini, Apify; sub: Product Intelligence |
| Web Product Report | **true** | POST webhook → PDF binary | Sub: Product Intelligence; public URL |
| AI Team OS — Telegram Router | **true** | Auth + `/morty` parse + statik yanıt | Telegram credential; `TELEGRAM_ALLOWED_USER_IDS` env |

**Not:** Git export ile live volume **senkron olmayabilir**. Operasyon öncesi n8n UI veya export ile doğrula.

---

# 7. Bilinen Eksikler

## Yeni agent'ın bilmesi gerekenler

- Production infrastructure (VPS, domain, SSH, SSL) yok
- Founder live Telegram round-trip kanıtı yok
- `TELEGRAM_ALLOWED_USER_IDS` production/local checklist'te explicit olmalı
- Credential'lar yalnızca n8n volume'da; Git'te secret yok — deploy'da UI veya backup restore gerekir
- AI Team OS Task 3+ **yetkisiz / durduruldu**
- Ek planlama **Morty onayı ile kapalı** — infrastructure gelene kadar
- `apps/web/components/PdfDownloadLink.tsx` — working tree'de commit edilmemiş değişiklik olabilir (durumu `git status` ile doğrula)
- Samplebrand ürün kimliği olarak **koddan çıkarıldı**; pilot tenant olarak Execution Constitution'da geçer

## Bekleyen kararlar

- Production Server Deployment (infrastructure sonrası yetki)
- Web entegrasyonu (90 gün deferred)
- AI Team OS devamı (şu an durduruldu)

## Geçici çözümler

- Web UI demo mock veri
- Web webhook auth yok
- Tailscale veya benzeri ile public webhook (ortam bazlı, repo'da sabit değil)
- Spreadsheet outcome tracking (repo dışı)

---

# 8. Cross-Project Bilgisi (Example Stack)

**Repository içinde "Example Stack" referansı bulunmuyor** (grep: 0 eşleşme).

Samplebrand / Product Intelligence reposu (`portfolio-product-intelligence`) bu workspace'te tek proje olarak duruyor. Example Stack ile paylaşılan altyapı, credential veya deployment bilgisi **bu repository'den doğrulanamaz**.

Cross-project bilgi gerekiyorsa Founder'dan ayrı kaynak istenmeli.

---

# 9. Bootstrap ve governance (referans)

Bootstrap sırası ve Cursor Agent davranışı **yalnızca** Operating Manifest’te tanımlıdır:

`docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md`

Operasyonel notlar: `docs/HANDOFF.md` (§10a). Bu belge yalnızca mevcut gerçeklik snapshot’ıdır.

---

# Ek: Hızlı referans

| Ne | Nerede |
|----|--------|
| Stack başlat | `docker compose up -d` |
| n8n UI | `:5678` |
| Gotenberg health | `:3001/health` |
| Web demo | `apps/web` → `npm run dev` → `:3000` |
| Aktif branch | `git branch --show-current` |
| Governance | `docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md` |

---

*Bu belge 20 Temmuz 2026 itibarıyla repository ve canlı n8n snapshot'ına dayanır. Deploy veya büyük değişiklik sonrası güncellenmelidir.*
