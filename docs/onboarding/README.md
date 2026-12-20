# Onboarding — portfolio-product-intelligence

Bu belge, projeye ilk kez katılan geliştiriciler için tek sayfalık başlangıç rehberidir.

**Platform:** `portfolio-product-intelligence` (Product Intelligence)
**Samplebrand:** ilk tenant ve doğrulama ortamı — repository ürün kimliği değil

## Projenin amacı

Amazon ürün URL/ASIN girdisinden müşteri yorumlarını toplayıp AI ile analiz eden, yönetici PDF raporu üreten ve Telegram (MVP) veya HTTP webhook ile teslim eden bir decision-intelligence MVP’sidir. Uzun vadeli vizyon dağınık müşteri geri bildirimini uygulanabilir ticari kararlara dönüştürmektir; bugün yalnızca doğrulanabilir parçalar geliştirilir.

## Mevcut MVP akışı

```text
Girdi (Telegram / HTTP webhook / manuel test)
  → Apify Amazon scraper
  → Gemini AI analizi
  → HTML rapor + Gotenberg PDF
  → Telegram veya PDF binary HTTP yanıtı
```

Web arayüzü (`apps/web`) şu an demo modunda; gerçek entegrasyon bilinçli olarak ertelenmiştir.

## Bilgi kaynaklarının önceliği

1. `README.md` — repository tanımı ve operasyon
2. `docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md` — Cursor Agent kalıcı işletim sistemi (repository geneli)
3. En güncel `docs/REPOSITORY_STATE_*.md` — mevcut gerçeklik snapshot’ı
4. `docs/HANDOFF.md` — aktif iş ve blocker’lar
5. `docs/DECISION_LOG.md` — ürün/mühendislik kararları
6. Çalışan kod (`workflows/`, `docker-compose.yml`, `apps/web/`)
7. `.env.example` ve konfigürasyon
8. `docs/archive/` — tarihsel; aktif rehber değil

Kod ile doküman çelişirse dokümana güvenme; çelişkiyi raporla.

## Çalışma prensibi

İnsan geliştirici için kısa döngü:

```text
Oku → Anla → Riski belirle → En küçük değişikliği uygula → Doğrula → Raporla
```

Cursor Agent oturumları Operating Manifest **Thinking Model**'ini kullanır (Observe → … → Learn).

- Küçük, geri alınabilir, test edilebilir diff’ler tercih edilir.
- Dashboard, queue, microservice, ikinci marketplace ve büyük refactor şimdilik kapsam dışıdır.
- Kanıt olmadan mimari genişletme yapılmaz.

## Önemli referans dosyalar

| Dosya | Ne için |
|-------|---------|
| `README.md` | Docker, scriptler, webhook sözleşmesi |
| `docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md` | Cursor Agent işletim manifestosu |
| `docs/HANDOFF.md` | Aktif iş, faz, blocker |
| `docs/REPOSITORY_STATE_*.md` | Tarihli repository gerçeklik snapshot’ı |
| `docker-compose.yml` | n8n + Gotenberg stack |
| `workflows/Product_Intelligence.json` | Çekirdek analiz pipeline |
| `workflows/Telegram_Product_Report.json` | MVP teslim kanalı |
| `workflows/Web_Product_Report.json` | HTTP wrapper (henüz web UI bağlı değil) |
| `templates/report-template.html` | Rapor şablonu referansı |
| `Manager.ps1` / `scripts/sh/manager.sh` | Operasyon menüsü |
| `docs/DECISION_LOG.md` | Aktif ürün/mühendislik kararları |
| `docs/ENGINEERING_PRINCIPLES.md` | Kısa mühendislik ilkeleri |

## İlk katılım adımları

1. **Önkoşullar:** Docker Desktop, `docker volume create n8n_data`, `.env` (`cp .env.example .env`).
2. **Stack’i başlat:** `docker compose up -d` veya `Manager.ps1` → 1.
3. **Sağlık kontrolü:** n8n `http://localhost:5678/healthz`, Gotenberg `http://localhost:3001/health`.
4. **Workflow’ları içe aktar/aktifleştir:** n8n UI → `Product Intelligence` ve `Telegram Product Report` (ve gerekiyorsa `Web Product Report`) → publish/activate.
5. **Credential’ları doğrula:** Apify, Google Gemini, Telegram — `Backup-Credentials.ps1` ile yedek almayı unutma.
6. **Pilot test:** Telegram’a Amazon URL veya ASIN gönder; PDF ve skor geldiğini doğrula.
7. **Export disiplini:** n8n’de Save ≠ Git. Değişiklik sonrası `Save Workflow to Git` veya `Export-Workflows.ps1` kullan.

Sorular için önce `docs/HANDOFF.md`, `docs/DECISION_LOG.md` ve çalışan kodu oku; belirsiz kalırsa açıkça sor.
