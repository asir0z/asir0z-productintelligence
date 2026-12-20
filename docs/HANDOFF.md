# HANDOFF — portfolio-product-intelligence

**Son güncelleme:** 20 Temmuz 2026  
**Amaç:** Aktif iş, faz, blocker ve operasyonel bağlam. Governance değildir — Cursor Agent davranışı yalnızca Operating Manifest’te tanımlıdır.

**Platform:** `portfolio-product-intelligence` · **Samplebrand:** ilk tenant ve doğrulama ortamı

---

## 1. Bu proje ne?

**Portfolio Product Intelligence** platformu: marketplace geri bildirimini analiz edip uygulanabilir ticari kararlara dönüştürmeyi hedefler.

**Bugünkü doğrulanmış MVP:** Amazon ürün URL/ASIN girdisinden müşteri yorumlarını toplayan, AI ile analiz eden, yönetici PDF raporu üreten ve **Telegram** (birincil kanal) veya HTTP webhook ile teslim eden pipeline.

Uzun vadeli vizyon: dağınık müşteri geri bildirimini ölçülebilir iş değerine dönüştürmek. **Bugün:** yalnızca doğrulanabilir MVP parçaları.

**Kullanıcı değeri:** Satıcı yorumlardan skor, özet, riskler ve öncelikli aksiyonlar içeren PDF raporu alır.

---

## 2. Şu an hangi fazdayız?

| Faz | Durum |
|-----|--------|
| Phoenix Assessment | Tamamlandı |
| AI Team OS (Telegram router MVP) | **Durduruldu** — Task 2 skeleton repo’da var, aktif geliştirme yok |
| Server Preparation | **Tamamlandı** — deploy playbook onaylandı |
| Production Server Deployment | **Bekliyor** — VPS/domain/SSH henüz yok |
| Product Intelligence MVP (Telegram PDF; Amazon connector) | Ana validated capability; Telegram-first (90 gün) |

**Morty kararı:** Ek planlama yok. Infrastructure gelince **Production Server Deployment** yetkilendirilecek.

---

## 3. Teknoloji stack

```text
Amazon URL/ASIN
      ↓
n8n workflow (Apify scrape → Gemini AI → HTML → Gotenberg PDF)
      ↓
Telegram veya HTTP webhook
```

| Bileşen | Konum | Port / erişim |
|---------|--------|----------------|
| **n8n** | Docker (`n8nio/n8n:latest`) | Host `5678`; workflow UI + API |
| **Gotenberg** | Docker (`gotenberg/gotenberg:8-chromium`) | Host `3001` → container `3000`; **UI yok**, sadece API |
| **n8n internal PDF URL** | Docker network | `http://gotenberg:3000` |
| **Web UI** | `apps/web` (Next.js) | `3000`; **Docker Compose’a dahil değil**; demo mod |
| **Kalıcı veri** | External Docker volume `n8n_data` | Workflow DB, credentials, encryption key |

---

## 4. Repository yapısı

```
n8n/
├── docker-compose.yml       # n8n + Gotenberg
├── .env.example             # Güvenli env şablonu (commit)
├── .env                     # Yerel secrets (commit ETME)
├── workflows/               # n8n workflow export JSON (Git kaynağı)
├── templates/               # HTML rapor şablonu (referans)
├── scripts/                 # Windows PowerShell + sh/ bash operasyon
├── Manager.ps1 / .bat       # Windows menü
├── apps/web/                # Next.js demo panel (ayrı npm process)
├── docs/
│   ├── HANDOFF.md           # Bu dosya
│   ├── REPOSITORY_STATE_2026-07-20.md  # Tarihli gerçeklik snapshot (en güncel REPOSITORY_STATE_*.md)
│   ├── DECISION_LOG.md      # Aktif kararlar
│   ├── cursor/
│   │   ├── PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md  # Tek Cursor governance (manifest)
│   │   └── *_SESSION_SUMMARY_*.md                        # Tarihsel oturum kayıtları
│   ├── ENGINEERING_PRINCIPLES.md
│   ├── onboarding/README.md
│   └── archive/             # Tarihsel; aktif rehber değil
└── backup/                  # Yerel snapshot (gitignore)
```

**Aktif branch (geliştirme):** `cursor/portfolio-web-dashboard`  
**Ana branch:** `main`

---

## 5. Workflow’lar (`workflows/`)

| Dosya | Rol | Not |
|-------|-----|-----|
| `Product_Intelligence.json` | Çekirdek pipeline (sub-workflow) | Apify + Gemini + Gotenberg PDF |
| `Telegram_Product_Report.json` | **Birincil Telegram girişi** — aktif export | Amazon URL/ASIN → PDF; `/help` destekli |
| `Web_Product_Report.json` | HTTP wrapper (ikincil) | `POST /webhook/reports/generate` → PDF binary; auth yok |

**AI Team OS Telegram Router:** emekli — export kaldırıldı (2026-07-22).

**Telegram bot kuralı:** Aynı bot token ile **yalnızca bir** `telegramTrigger` workflow active olabilir. Ürün botu = **Telegram Product Report**.

### Product Intelligence akışı

```text
Input (amazon_url, asin, chat_id?, brand_context?)
  → Apify Amazon Actor
  → Prepare AI Input
  → Review Intelligence Engine (Gemini + structured JSON)
  → Build HTML Report → Gotenberg → Finalize PDF
```

**Credential’lar (n8n UI):** Telegram account, Google Gemini(PaLM) Api account, Apify account 2

**`brand_context`:** Opsiyonel; boşsa nötr “Amazon satıcısı adına” tonu. Samplebrand hardcode kaldırıldı (Decision 5).

---

## 6. Docker — runtime (Example Stack)

**Canonical runtime:** Ubuntu Server · Example Stack `services/product-intelligence/`  
Windows geliştirme klonu olabilir; operasyonel kontrol düzlemi değildir.

```bash
cd portfolio-stack
./scripts/product-intelligence/stack.sh start|stop|status|logs
```

Bu repo'daki `docker-compose.yml` uygulama tanımıdır.

### Health check (runtime host)

- n8n: `http://127.0.0.1:5678/healthz`
- Gotenberg: `http://127.0.0.1:3001/health`

### Runtime `.env` (tipik)

| Değişken | Açıklama |
|----------|----------|
| `N8N_HOST` | Public hostname |
| `N8N_PROTOCOL` | `http` veya `https` |
| `N8N_PORT` | `5678` |
| `WEBHOOK_URL` | Telegram/webhook’ların gördüğü **public** base URL |
| `TZ` / `GENERIC_TIMEZONE` | `Europe/Istanbul` |

**Secret’ları commit etme.** `.env`, `backup/`, `n8n_data/` gitignore’da.

---

## 7. Web arayüzü (`apps/web`)

Ayrı process; Docker stack’inden bağımsız:

```bash
cd apps/web
npm install
cp .env.example .env.local
npm run dev   # http://localhost:3000
```

`NEXT_PUBLIC_REPORT_API_URL` tanımlı değilse **demo/mock mod**. Gerçek n8n entegrasyonu Decision 1 kapsamında **ertelendi**. Web client JSON + `pdf_url` bekliyor; n8n Web Product Report **PDF binary** döndürüyor — entegrasyon henüz uyumsuz.

---

## 8. Operasyon scriptleri

| Amaç | Product Intelligence | Example Stack |
|------|---------------------|------------|
| Stack start/stop/status/logs | — | `scripts/product-intelligence/stack.sh` |
| Workflow export → Git | `Export-Workflows.ps1` / `scripts/sh/export-workflows.sh` | — |
| Save to Git | `Save-WorkflowsToGit.ps1` / `scripts/sh/save-workflows-to-git.sh` | — |
| Workflow backup | `Backup-Workflows.ps1` / `scripts/sh/backup-workflows.sh` | `scripts/n8n/backup.sh` |
| Restore workflow | `Restore-Workflow.ps1` | `scripts/n8n/restore.sh` |

**Kaldırıldı (2026-07-22):** `Manager.ps1`, `Manager.bat`, `start.bat`, `stop.bat`, runtime `scripts/sh/{start,stop,status,manager}.sh`, `Show-DockerStatus.ps1`, `Show-DockerLogs.ps1`

**Kural:** n8n UI’da Save ≠ Git. Değişiklik sonrası export veya Save Workflow to Git kullan.

---

## 9. Aktif ürün kararları (90 gün)

Kaynak: `docs/DECISION_LOG.md` (aktif kararlar). Tarihsel bağlam: `docs/archive/phoenix-phase-one/EXECUTION_CONSTITUTION.md` (90 gün sözleşmesi; archive).

- **Telegram-first** — web entegrasyonu 90 gün boyunca engineering time almaz
- **Spreadsheet before database** — outcome tracking
- **5-user paid pilot** — ödeme kanıtı
- **`brand_context`** — tenant marka sızıntısı önlendi
- **Top 3 actions** — PDF + Telegram caption’da
- **Deferred:** Intelligence Core, queue, report store, dashboard, ikinci marketplace, web↔n8n fix

---

## 10. Cursor Agent governance

Repository genelinde Cursor Agent davranışı **yalnızca** şu belgede tanımlıdır:

`docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md`

Bu HANDOFF bölümü rakip kural seti değildir. Disiplin kuralları manifest içindeki **Working Discipline** ve **Thinking Model** bölümlerindedir.

---

## 10a. Operasyonel notlar

- Telegram-first MVP; web ve AI Team OS ikincil veya durdurulmuş
- Gotenberg tarayıcıdan test edilmez; n8n `:5678` ve Telegram bot test kanallarıdır
- Git’te Save ≠ n8n Save; workflow değişikliği sonrası export disiplini
- Secret commit etme; `n8n_data` volume felaket kurtarma hedefi
- Blocked vs Founder verification pending ayrımını koru
- Operator’dan açık görev olmadan yeni iş başlatma
- Samplebrand prompt/marka kimliği değil; `brand_context` ile opsiyonel tenant
- Rick / Morty / Trickster: sohbet/operasyon rolleri; repository agent’ları değil

---

## 11. Tamamlanan / bekleyen işler

### Tamamlandı

- Uygulama stack tanımı (n8n + Gotenberg); runtime ops Example Stack'a taşındı
- Product Intelligence + Telegram/Web wrapper workflow export’ları
- `brand_context`, top 3 actions
- Next.js demo UI (`apps/web`) — branch’te
- Telegram Product Report: `/help`, aktif export; AI Team OS router emekli
- Apify `datasetId` dinamik (`defaultDatasetId`)

### Bekliyor

| İş | Blocker |
|----|---------|
| Ubuntu runtime cutover | Example Stack stack deploy + workflow import |
| Amazon PDF Telegram acceptance test | Runtime cutover + manuel test |
| Production deploy | Public HTTPS webhook (DevOps) |
| Web ↔ n8n entegrasyonu | Decision 1 — deferred |

---

## 12. Production Deployment Playbook (özet)

Infrastructure hazır olunca sıra:

1. Docker + Compose kur  
2. `docker volume create n8n_data`  
3. Repo clone  
4. `.env` oluştur (production `WEBHOOK_URL` = public HTTPS)  
5. `docker compose up -d`  
6. Health check  
7. n8n credentials + workflow import/activate  
8. Telegram smoke → PDF acceptance  
9. Backup al  

### Acceptance Criteria (deploy “başarılı” sayılması)

- n8n healthy  
- Gotenberg healthy  
- Telegram webhook reachable  
- Telegram acceptance test passed  
- PDF delivered  
- Backup completed  
- Workflow export Git ile senkron  

Aksi halde deploy **incomplete**.

### Rollback (kısa)

1. Stop containers  
2. Restore volume snapshot  
3. Restore workflow export  
4. Restart stack  
5. Verify Telegram  
6. Report failure  

Önce geri dönüşü restor edilebilir kıl; production’da troubleshoot’a devam etme.

---

## 13. Bilinen riskler

| Risk | Not |
|------|-----|
| `n8n_data` volume kaybı | Kritik; encryption key + credentials burada |
| Yanlış `WEBHOOK_URL` | Telegram webhook çalışmaz |
| İki active Telegram workflow | Bot webhook çakışması |
| Git export ≠ live volume | Drift |
| Gotenberg `:3001` public | Production’da firewall/internal tercih |
| Web webhook auth yok | Public expose etme |
| `Get dataset items` sabit dataset ID | Product Intelligence — runtime doğrulama gerekir |

---

## 14. Önemli referanslar

| Dosya | Ne için |
|-------|---------|
| `README.md` | Docker, scriptler, webhook sözleşmesi |
| `docs/DECISION_LOG.md` | Aktif kararlar |
| `docs/HANDOFF.md` | Aktif iş, faz, blocker |
| `docs/REPOSITORY_STATE_2026-07-20.md` | Tarihli repository gerçeklik snapshot’ı |
| `docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md` | Cursor Agent kalıcı işletim manifestosu |
| `docs/ENGINEERING_PRINCIPLES.md` | Kısa ilkeler |
| `docs/onboarding/README.md` | Kısa onboarding |
| `docker-compose.yml` | Stack tanımı |
| `workflows/*.json` | Workflow kaynağı |

---

## 15. Cursor Agent bootstrap

Bootstrap sırası **yalnızca** Operating Manifest’te tanımlıdır (`docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md` → Bootstrap Order). Özet:

1. `README.md`
2. Operating Manifest
3. En güncel `docs/REPOSITORY_STATE_*.md`
4. Bu dosya + `docs/DECISION_LOG.md`
5. Working tree + git history

**Operasyonel doğrulama (bootstrap sonrası):**

- `docker compose ps` — stack ayakta mı?
- n8n UI (`:5678`) — hangi workflow'lar active?
- Operator'dan net görev bekle — scope genişletme
- Infrastructure yoksa production deploy **yapma**

```text
Default state: Ready. Waiting for authorized task or infrastructure.
```
