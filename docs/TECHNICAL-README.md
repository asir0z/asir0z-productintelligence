# Lagrange Product Intelligence — Technical archive

> Anonymized engineering snapshot. Deployment descriptions below are historical. The exported workflows are inactive and require local configuration.

## Two things live in this repository right now

| | **Legacy production pipeline** | **New canonical core** (`core/`) |
|---|---|---|
| **Status** | **Live today.** This is what actually serves Telegram/PDF requests. | Not yet wired to production. Runs standalone via its own dev CLI/HTTP server. |
| **What it is** | n8n workflows (`workflows/*.json`) + Gotenberg + Telegram, described in the rest of this README | Marketplace-independent domain model, deterministic (non-AI) analysis, SQLite persistence, provider-neutral AI abstraction, an HTTP execution boundary — see [`core/README.md`](../core/README.md) |
| **AI** | OpenAI, called from inside the n8n workflow | None wired in — a `null` `IntelligenceProvider` only |
| **How they relate today** | Unchanged by `core/`'s existence — no *live* workflow was modified to call it | Independently testable/runnable; does not receive live Telegram/web traffic |

Do not assume `core/` powers production — it doesn't yet. The migration plan
from legacy nodes to core responsibilities (KEEP IN N8N / MIGRATE TO CORE /
REPLACE / RETIRE / DELIVERY ONLY, node by node) is
[`docs/planning/PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md`](planning/PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md).
The `feature/pi-production-integration` branch implements the first slice of
that plan (a repo-side, not-yet-live edit to `workflows/Product_Intelligence.json`
plus the HTTP boundary it calls) — see
[`docs/planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md`](planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md)
for exactly what is and isn't deployed. The rest of this README (below)
describes the **legacy production pipeline** only.

---

Local Docker stack for running [n8n](https://n8n.io/) workflows that analyze Amazon products and render executive PDF reports via [Gotenberg](https://gotenberg.dev/).

| Service | Port | Role |
|---------|------|------|
| **n8n** | `5678` | Workflow automation UI + API |
| **Gotenberg** | `3001` (host) | HTML → PDF conversion; n8n uses `http://gotenberg:3000` on the Docker network |
| **Web UI** (`apps/web`) | `3000` | Next.js dev server (separate from Docker stack) |

Persistent n8n data lives in the external Docker volume `n8n_data`. Templates live in `templates/`. Workflow exports live in `workflows/`.

**Runtime ownership:** Container start/stop, health checks, logs, TLS, and production deployment are owned by **[Example Stack](https://example.invalid/portfolio/portfolio-stack)** (`services/product-intelligence/`). This repository owns application behavior — workflows, templates, prompts, and validation.

---

## Runtime (Ubuntu / Example Stack)

Canonical operational environment:

```text
Ubuntu Server (Example Stack)
    → Docker
    → n8n + Gotenberg
    → Telegram (product bot)
```

Stack operations (on the Ubuntu host):

```bash
cd portfolio-stack
./scripts/product-intelligence/stack.sh start
./scripts/product-intelligence/stack.sh status
./scripts/product-intelligence/stack.sh logs
./scripts/product-intelligence/stack.sh stop
```

See `portfolio-stack/services/product-intelligence/README.md` for setup, proxy prerequisites, and credential import.

`docker-compose.yml` in this repository is the **application stack definition** (n8n + Gotenberg). Example Stack may mirror or deploy it — do not use Windows batch launchers from this repo.

---

## Application stack reference

`docker-compose.yml` defines:

| Service | Host (typical) | Internal (n8n) |
|---------|----------------|----------------|
| **n8n** | `5678` | — |
| **Gotenberg** | `3001` | `http://gotenberg:3000` |

Create the external volume once on the runtime host:

```bash
docker volume create n8n_data
```

Environment template: copy `.env.example` → `.env` on the **runtime host** (never commit `.env`).

Expected healthy endpoints on the host:

- n8n: `http://127.0.0.1:5678/healthz`
- Gotenberg: `http://127.0.0.1:3001/health`

---

## Workflow save, export, commit, and push

| Action | What it does | Where data goes |
|--------|----------------|-----------------|
| **Save (n8n UI)** | Persists the workflow in n8n | Docker volume `n8n_data` only — **not** Git |
| **Export** | Copies workflows out of n8n into JSON files | `workflows/*.json` on disk (may be uncommitted) |
| **Save Workflow to Git** | Export → show diff → commit (optional push) | Git history for `workflows/` |
| **Commit** | Records staged files in Git | Local repository |
| **Push** | Uploads commits to the remote | `origin` (only after explicit confirmation) |

Saving in the n8n editor **does not** update Git. Use **Export** or **Save Workflow to Git** when you want repository changes.

### Stable workflow filenames

Exports use readable names derived from the workflow title, for example `My_workflow.json`.

- Files are matched by the workflow **id** inside the JSON, not only by filename.
- Re-exporting the same workflow **overwrites** the existing file (no new random id filenames).
- An id suffix (`Name_{workflowId}.json`) is used **only** when two different workflows share the same title.
- Old id-suffixed copies for the same workflow are removed only after a successful write of the replacement.

### Export usage

**Windows (PowerShell):**

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Save-WorkflowsToGit.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\Export-Workflows.ps1
```

**Linux / macOS (bash):**

```bash
chmod +x scripts/sh/*.sh scripts/sh/lib/*.sh 2>/dev/null || true
./scripts/sh/save-workflows-to-git.sh
./scripts/sh/export-workflows.sh
```

Requires a running `n8n` container on the connected Docker host.

### Recovery when Docker is stopped

1. Start the stack on the runtime host: Example Stack `stack.sh start`.
2. Wait until `n8n` is healthy.
3. Re-run export or Save Workflow to Git.

If Docker is down, export/save-to-git abort with a clear error and do **not** modify Git.

Workflow JSON already committed in `workflows/` remains available even when Docker is stopped — you can still inspect or restore from Git.

### Backup (disaster recovery)

Timestamped snapshot under `backup/workflows/` (gitignored):

```powershell
# Windows
powershell -ExecutionPolicy Bypass -File .\scripts\Backup-Workflows.ps1
```

```bash
# macOS / Linux
./scripts/sh/backup-workflows.sh
```

### Import / restore

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Restore-Workflow.ps1
```

Or import manually in the n8n UI: **Workflows → Import**.

Credentials are backed up separately (`Backup-Credentials.ps1`) and are **not** committed. Restoring credentials requires the same n8n encryption key in the `n8n_data` volume.

**Save Workflow to Git** never stages `.env`, `n8n_data/`, `backup/`, credential dumps, or database files. Push always asks for confirmation.

---

## PDF generation architecture

```
Amazon data / AI analysis (n8n workflow)
        │
        ▼
 templates/report-template.html
   (placeholders: {{product_name}}, {{score}}, …)
        │
        ▼
 HTML report (filled by n8n)
        │
        ▼
 Gotenberg Chromium  →  POST /forms/chromium/convert/html
   http://gotenberg:3000   (from n8n container)
   http://localhost:3001   (from host)
        │
        ▼
 Executive PDF report
```

| Piece | Location |
|-------|----------|
| Report template | `templates/report-template.html` |
| Preview / sample | `templates/report-preview.html` |
| PDF engine | `gotenberg` service in `docker-compose.yml` |
| Orchestration | n8n workflow(s) in `workflows/` |

Both services share the Compose network `n8n_net`, so n8n can call Gotenberg by service name without leaving Docker.

---

## Web report webhook (n8n)

HTTP wrapper workflow for the web UI and future API clients. Keeps transport concerns out of `Product Intelligence` (same pattern as `Telegram Product Report`).

| Piece | Location |
|-------|----------|
| Wrapper workflow | `workflows/Web_Product_Report.json` |
| Core pipeline | `workflows/Product_Intelligence.json` (unchanged) |

### Endpoint

```http
POST http://localhost:5678/webhook/reports/generate
Content-Type: application/json
```

Production URL uses `WEBHOOK_URL` from `.env` (for example `https://your-host/webhook/reports/generate`).

### Request body

Preferred contract:

```json
{
  "marketplace": "amazon",
  "product_url": "https://www.amazon.com/dp/B0SAMPLE01",
  "product_id": "B0SAMPLE01",
  "brand_context": ""
}
```

Optional `brand_context` sets seller-specific tone for AI analysis (for example a pilot tenant name). Leave empty for neutral output.

Transition period — legacy fields also accepted:

```json
{
  "amazon_url": "https://www.amazon.com/dp/B0SAMPLE01",
  "asin": "B0SAMPLE01"
}
```

### Responses

| Case | HTTP | Body |
|------|------|------|
| Success | `200` | PDF binary (`Content-Type: application/pdf`) |
| Missing/invalid input | `400` | `{ "success": false, "error": "..." }` |

Binary property from Product Intelligence output: **`data`** (verified from `Finalize PDF` node export).

### Activation

Workflows are exported with `"active": false`. After import:

1. Open n8n → **Product Intelligence** → publish/activate (sub-workflow dependency)
2. Open n8n → **Web Product Report** → publish/activate
3. Confirm webhook URL in the Web Report Webhook node

Import via n8n UI (**Workflows → Import**) or:

```powershell
docker cp workflows/Web_Product_Report.json n8n:/tmp/Web_Product_Report.json
docker exec n8n n8n import:workflow --input=/tmp/Web_Product_Report.json
```

### Security (local / MVP only)

This webhook has **no authentication** in the current MVP scope. It is intended for local development and validation only — **not production-ready**. Do not expose it publicly without adding auth, rate limiting, and network controls.

---

## Web arayüzü (apps/web)

Next.js tabanlı **Portfolio Product Intelligence** paneli; Amazon URL veya ASIN ile rapor oluşturma arayüzü sağlar. n8n workflow'larına henüz bağlanmaz — API URL tanımlandığında gerçek moda geçer.

### Gereksinimler

- Node.js 20+
- npm

### Kurulum ve çalıştırma

```bash
cd apps/web
cp .env.example .env.local   # Windows: Copy-Item .env.example .env.local
# İsteğe bağlı: NEXT_PUBLIC_REPORT_API_URL=<n8n webhook URL>
npm install
npm run dev
```

Tarayıcı: [http://localhost:3000](http://localhost:3000)

`NEXT_PUBLIC_REPORT_API_URL` tanımlı değilse uygulama **demo modunda** yerel mock verisi kullanır.

### Komutlar

| Komut | Açıklama |
|-------|----------|
| `npm run dev` | Geliştirme sunucusu |
| `npm run build` | Üretim derlemesi |
| `npm run start` | Üretim sunucusu |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript denetimi |

### API entegrasyonu

Gerçek modda istemci `POST` JSON gönderir:

```json
{
  "amazon_url": "https://www.amazon.com/dp/B0SAMPLE01",
  "asin": "B0SAMPLE01"
}
```

Beklenen yanıt:

```json
{
  "success": true,
  "asin": "B0SAMPLE01",
  "product_name": "...",
  "score": 85,
  "pdf_url": "..."
}
```

---

## Documentation

| Document | Purpose |
|----------|---------|
| [`docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md`](cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md) | Sole active Cursor Agent operating manifest |
| [`docs/HANDOFF.md`](HANDOFF.md) | Active work, blockers, operational context |
| [`docs/REPOSITORY_STATE_2026-07-20.md`](REPOSITORY_STATE_2026-07-20.md) | Dated repository reality snapshot (see latest `REPOSITORY_STATE_*.md`) |
| [`docs/ENGINEERING_PRINCIPLES.md`](ENGINEERING_PRINCIPLES.md) | Active engineering principles |
| [`docs/DECISION_LOG.md`](DECISION_LOG.md) | Chronological decision record |
| [`docs/onboarding/README.md`](onboarding/README.md) | Developer onboarding (not Cursor governance) |
| [`docs/archive/`](archive/) | Historical planning (not active guidance) |
| `docs/cursor/*_SESSION_SUMMARY_*.md` | Historical engineering session records only |
| [`core/README.md`](../core/README.md) | New canonical core — domain model, analysis, persistence, HTTP boundary (not yet production) |
| [`docs/planning/PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md`](planning/PRODUCT-INTELLIGENCE-V1-CORE-CONVERGENCE-MIGRATION-MAP.md) | Legacy n8n node → core responsibility mapping |
| [`docs/planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md`](planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md) | Execution boundary design, deployment/rollback procedure, live-state drift found |

New documents require a clear reason they cannot live in the decision log, README, operating manifest, or code.

---

## Folder structure

```
portfolio-product-intelligence/
├── docker-compose.yml       # Application stack definition (n8n + Gotenberg)
├── .env.example             # Safe env template (commit)
├── docs/
├── core/                    # New canonical core — see core/README.md (not yet production)
├── apps/web/                # Next.js demo UI (separate process)
├── templates/
├── workflows/               # Exported workflow JSON (Git source) — legacy pipeline
├── scripts/
│   ├── Export-Workflows.ps1, Save-WorkflowsToGit.ps1, …
│   ├── lib/Common.ps1
│   └── sh/                  # export / backup / save-to-git (bash)
└── backup/                  # Local snapshots (gitignored)
```

Runtime operations: `portfolio-stack/scripts/product-intelligence/stack.sh`

---

## Troubleshooting

| Problem | Check |
|---------|-------|
| Containers won't start | Example Stack `stack.sh status`; volume `n8n_data` exists? `.env` on runtime host? |
| PDF fails in workflow | Gotenberg up? Use `http://gotenberg:3000` inside n8n, not `localhost` |
| Export/backup/save-to-git fails | Is `n8n` container running on the Docker host? |
| Wrong public URL | Fix `WEBHOOK_URL` / `N8N_HOST` in runtime `.env` (Example Stack) |
| Telegram webhook conflict | Only one active `telegramTrigger` per bot token — use **Telegram Product Report** |
| Logs | Example Stack `stack.sh logs` |

---

## Security

- Never commit `.env`, `backup/`, or `n8n_data/`.
- Workflow JSON may reference credential IDs but should not contain secret values.
- The `n8n_data` volume holds the live database and encryption key — include it in disaster recovery.
