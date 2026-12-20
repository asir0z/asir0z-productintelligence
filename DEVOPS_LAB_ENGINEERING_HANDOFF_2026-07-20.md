# Engineering Handoff — Product Intelligence → Example Stack

**Date:** 20 July 2026  
**From:** Product Intelligence engineering (Cursor / application repository)  
**To:** Example Stack engineering (Ubuntu Server, deployment, operations)  
**Scope:** Communication package — **not** Product Intelligence repository documentation

This document is self-contained. Example Stack does not need access to prior chat history, session summaries, or the repository to understand the current engineering situation.

---

## 1. Executive Summary

**portfolio-product-intelligence** is a Product Intelligence platform in early MVP validation. The application team has completed a governance and documentation consolidation phase. The product is **not production-deployed**. There is no VPS, public domain, or production SSH baseline yet.

**Your phase begins now:** infrastructure, host operations, deployment reliability, networking, observability, backup, and security at the server level.

**What you should not redo:** platform identity decisions, Cursor governance architecture, documentation layer separation, Telegram-first product bets, or “should we rewrite the app stack” discussions — those are settled unless new evidence appears.

**What you must validate on metal:** Docker host behavior, public webhook reachability, TLS, firewall, volume backup/restore, credential handling in production, and deploy/rollback under real infrastructure.

---

## 2. What the Product Is

### 2.1 Identity

| Concept | Definition |
|---------|------------|
| **Product / platform** | `portfolio-product-intelligence` — Portfolio Product Intelligence |
| **Purpose** | Turn marketplace customer feedback into measurable commercial decisions through automated analysis and executive reporting |
| **Samplebrand** | First tenant, first real customer, first production validation environment — **not** the product name |
| **Current connector** | Amazon (via Apify actor in n8n workflow) |
| **Primary delivery channel (90-day window)** | Telegram |
| **Secondary MVP channel** | HTTP webhook (PDF binary; no auth today) |
| **Deferred** | Web UI ↔ n8n integration, dashboard, queue, report store, second marketplace |

```text
portfolio-product-intelligence
        ↓
Platform (analysis, scoring, PDF generation)
        ↓
Capabilities
        ↓
Connectors (Amazon / Apify today)
        ↓
Delivery Channels (Telegram primary; HTTP webhook MVP)
        ↓
Tenant configuration (brand_context, allowed user IDs)
        ↓
Samplebrand (first tenant)
        ↓
Future customers
```

**Why Samplebrand is not the product:** Early development risked embedding tenant-specific behavior as platform architecture. Decision: validate with one tenant, generalize only with evidence. Samplebrand-specific branding was removed from prompts and code paths; optional `brand_context` handles tenant tone without hardcoding identity.

### 2.2 Maturity (honest assessment)

| Dimension | Level |
|-----------|--------|
| Product validation | Low — zero paying users; no validated usage loop |
| Application MVP | Medium — core pipeline exists and runs locally |
| Governance / docs | High — baseline stable after audit |
| Production operations | None — no production host |
| Observability | None — no monitoring stack defined in app repo |
| Security hardening | MVP — webhook auth absent on HTTP path; secrets in n8n volume |

### 2.3 Current architecture (application)

```text
Amazon URL/ASIN
      ↓
n8n workflow (Apify → Gemini AI → HTML → Gotenberg PDF)
      ↓
Telegram and/or HTTP webhook
```

**Runtime components (Docker Compose in application repo):**

| Service | Image | Host port | Internal / notes |
|---------|-------|-----------|------------------|
| **n8n** | `n8nio/n8n:latest` (unpinned) | 5678 | Workflow UI, API, Telegram triggers, credentials store |
| **Gotenberg** | `gotenberg/gotenberg:8-chromium` | 3001 → container 3000 | HTML→PDF; n8n uses `http://gotenberg:3000` on Docker network |
| **Persistent data** | External volume `n8n_data` | — | SQLite DB, encryption key, credentials — **critical** |

**Outside Compose:** `apps/web` — Next.js demo on port 3000; **not** integrated with live n8n; demo/mock mode.

**Git remote:** `portfolio-product-intelligence` (GitHub: `portfolio/portfolio-product-intelligence`)

---

## 3. Engineering Evolution — Why Governance Happened

### 3.1 Starting problem

The repository began as a working Product Intelligence MVP (Docker + n8n + workflows) but lacked a **single engineering operating model**. Over time this created:

- **Duplicate authority** — HANDOFF and other docs repeated Cursor rules that belonged in one place
- **Samplebrand-centric framing** — repository state and handoff language implied Samplebrand was the product
- **Bootstrap ambiguity** — different documents told future agents to start in different orders
- **Documentation drift** — operational facts, governance rules, and historical planning mixed together

None of this blocked local development. It **would** block safe scaling — especially when DevOps, Cursor, and founders each read different “sources of truth.”

### 3.2 What was done (reasoning, not just changelog)

**Step 1 — Operating Manifest**  
Created a permanent Cursor Agent operating system: not a prompt, but **how engineers/agents think, decide within bounds, and act**. Introduced the eight-stage Thinking Model so implementation is not the first instinct.

**Step 2 — Documentation layers**  
Separated permanent behavior, current reality, active work, and decision history into distinct documents with **one responsibility each**.

**Step 3 — Legacy cleanup**  
No separate “old manifest files” existed. The real issue was **competing content** inside living docs. Duplicate bootstrap and agent rules were removed; Repository State was renamed from Samplebrand-centric to platform-neutral (`REPOSITORY_STATE_*.md`).

**Step 4 — Final audit**  
Repository-wide pass aligned README, HANDOFF, onboarding, and Repository State to platform identity and eliminated remaining duplicate bootstrap/governance text.

**Step 5 — Working agreement (next phase)**  
Explicit shift: **documentation is stable; engineering is default.** No new governance docs unless a concrete gap appears.

### 3.3 Why simplify rather than add more docs

More documents had been creating **interpretation cost** without improving deployability. The team optimized for **one authoritative location per topic** so DevOps does not need to reconcile HANDOFF rules vs manifest rules vs onboarding vs archive.

Git history preserves old wording; **active docs should not duplicate history.**

---

## 4. Operating Manifest — What DevOps Needs to Know

**Location in app repo:** `docs/cursor/PORTFOLIO_PRODUCT_INTELLIGENCE_CURSOR_AGENT.md`

Example Stack does **not** operate under this manifest for host work. You need to understand it because it defines **how the application team and Cursor will behave** when touching the repo — which affects what you can expect from them during deploy integration.

### 4.1 Why it exists

Without it, each Cursor session reinvented priorities, expanded scope, or rewrote working systems. The manifest solves **behavioral consistency** across months of application engineering.

### 4.2 What it is not

- Not a deployment runbook (that belongs in DevOps + HANDOFF operational sections)
- Not product strategy (Founder / AI Engineer)
- Not infrastructure policy (Example Stack)
- Not a prompt — it is long-lived governance

### 4.3 What it owns

- Thinking Model (Observe → Learn)
- Bootstrap order for application/Cursor work
- Platform vs connector vs delivery vs tenant classification
- Preserve-existing-systems discipline
- Operator vs Cursor vs AI Engineer vs DevOps **decision boundaries**
- Documentation minimalism policy
- Done vs Success definitions for application work

### 4.4 Thinking Model

```text
Observe
    ↓
Understand
    ↓
Model
    ↓
Challenge
    ↓
Propose
    ↓
Implement
    ↓
Validate
    ↓
Learn
```

**Engineering reasoning:** Most damage came from jumping to Implement after skimming files. Challenge and Propose force explicit rollback plans and scope checks before edits — critical when `n8n_data` and live credentials are involved.

### 4.5 Bootstrap philosophy (application team)

Application engineers and Cursor start with: README → Manifest → Repository State → HANDOFF → Decision Log → code/runtime.

**DevOps implication:** When you need application context, HANDOFF and Repository State are the operational snapshots; manifest explains *how* the app team will respond to your requests.

### 4.6 Ownership model (immutable for app repo)

| Domain | Owner |
|--------|-------|
| Business objective, final approval | Founder / Operator |
| Product architecture | AI Engineer |
| Application implementation | Cursor Agent (under manifest) |
| **Host, network, TLS, firewall, production deploy execution** | **Example Stack** |
| n8n workflows, templates, apps/web, compose file (as application definition) | Product Intelligence repo |

**Critical boundary:** Product Intelligence defines *what* runs in Compose; DevOps defines *where* and *how* it runs safely in production.

---

## 5. Repository Governance (application repo)

Each document has exactly one job:

| Document | Single responsibility |
|----------|----------------------|
| **README** | Repository definition, stack setup, scripts, webhook contracts, folder map |
| **Operating Manifest** | Permanent Cursor/application engineering behavior |
| **REPOSITORY_STATE_*.md** | Dated snapshot of facts: workflows, drift, debt, live vs export state |
| **HANDOFF** | Active work, blockers, deploy playbook summary, operational notes |
| **DECISION_LOG** | Why decisions were made; active vs deferred |
| **Session summaries** (`docs/cursor/*_SESSION_SUMMARY_*.md`) | Historical engineering records — **not** bootstrap, **not** governance |
| **archive/** | Historical product planning (90-day constitution etc.) — not active guidance |

**Why one responsibility:** Prevents DevOps from reading HANDOFF for deploy steps and accidentally treating Phoenix-era narrative as current law. **Decision Log + HANDOFF + README** are your primary application-repo inputs for infrastructure planning.

---

## 6. Legacy Cleanup — What Actually Happened

### 6.1 Expectation vs reality

Expected: delete old agent manifest files.  
Reality: **no separate legacy manifest files** — conflict lived inside HANDOFF §10 rules, Repository State §9 bootstrap, and Samplebrand-centric naming.

### 6.2 Migrated

- Operational reminders (export discipline, Telegram-first, secrets, role boundaries) → HANDOFF §10a
- Bootstrap authority → Operating Manifest only; other docs reference it

### 6.3 Deleted

- No files deleted; **duplicate governance text** removed from active docs

### 6.4 Preserved

- Operating Manifest
- AI Team OS workflow export (development **stopped**; echo router remains — do not treat as product roadmap)
- EXECUTION_CONSTITUTION in archive (historical 90-day product bets; Decision Log is active)
- PDF templates still say “Amazon Product Intelligence” (MVP output branding — not repo identity)

### 6.5 Why Git history sufficed

Renames and content moves are recoverable from commits (`c96a5bc` manifest package, `a5538d6` legacy cleanup, `8a24eb7` final audit). No need for parallel “museum” docs in active paths.

### 6.6 Why this matters for DevOps

You inherit a repo where **application engineers will not spawn new governance docs** during your deploy phase — they should focus on making the stack work on Ubuntu. Your runbooks live in Example Stack; the app repo stays application-scoped.

---

## 7. Product Engineering Philosophy (fixed assumptions)

Principles now guiding application work:

- **Validate with one tenant. Generalize with evidence.**
- **Existing code is intentional until proven otherwise** — extend, don’t rewrite
- **Evidence before abstraction** — no queue, DB, multi-marketplace until milestones hit
- **Small, reversible changes**
- **Spreadsheet before database** (outcome tracking)
- **Telegram-first for 90 days** — web integration deferred
- **Five-user paid pilot** before SaaS billing
- **Platform / connector / delivery / tenant** classification before every change

**Implementation is not the first instinct** — because n8n volume state, credential encryption, and workflow active flags are easy to break silently.

---

## 8. Documentation Philosophy (lesson for Example Stack too)

After multiple sessions the team concluded:

- More documentation ≠ more clarity
- Governance is **stable** — exceptions only for real gaps
- Default mode: **Build → Measure → Learn → Improve**, not Discuss → Document → Reorganize
- New summaries/manifests/handoffs require proof of confusion, not habit

**For Example Stack:** Prefer one deploy runbook, one monitoring baseline, one backup policy — not parallel docs that restate the same ownership. Same anti-pattern the app team just removed.

---

## 9. DevOps Boundary — Detailed Split

### 9.1 Example Stack owns (your phase)

| Area | Examples |
|------|----------|
| **Ubuntu Server** | OS hardening, users, SSH, updates |
| **Docker host** | Engine, Compose, resource limits, restart policies |
| **Networking** | Public IP, DNS, reverse proxy, firewall rules |
| **TLS / certificates** | HTTPS termination for n8n webhooks |
| **Deployment** | Clone repo, env injection, `docker compose up`, health gates |
| **Observability** | Logs aggregation, uptime checks, alerts |
| **Monitoring** | n8n health, Gotenberg health, disk, container restarts |
| **Backup / DR** | `n8n_data` volume snapshots, restore drills, off-site copies |
| **Security** | Expose minimal ports; protect 5678/3001; secret injection |
| **Runtime reliability** | Rollback execution, incident response on host |

### 9.2 Product Intelligence repo continues to own

| Area | Examples |
|------|----------|
| n8n workflow JSON exports | `workflows/*.json` |
| Product Intelligence pipeline logic | Apify, Gemini, PDF assembly |
| HTML templates | `templates/` |
| Application Compose definition | `docker-compose.yml`, `.env.example` |
| Operational scripts | export/backup/manager scripts (host-agnostic helpers) |
| Web demo app | `apps/web` (not in Compose today) |
| Product/decision history | Decision Log, HANDOFF content for app milestones |

### 9.3 Shared coordination surface

| Topic | App team provides | DevOps provides |
|-------|-------------------|-----------------|
| Public webhook URL | Required value for `WEBHOOK_URL` / Telegram | DNS + TLS + routing |
| Credentials | n8n UI or restored volume | Secure delivery, backup, rotation process |
| Deploy acceptance | Telegram PDF smoke test definition | Infrastructure to run test |
| Rollback | Workflow export in Git | Volume snapshot restore + compose restart |

**Do not duplicate DevOps certification workflows inside the app repo.** Cross-project infra details are **not verifiable from Product Intelligence repo alone.**

---

## 10. Current Repository Health (honest)

### 10.1 Strengths

- Working local Docker stack (n8n + Gotenberg)
- Clear governance baseline and documentation layers
- Workflow exports in Git with save/export scripts
- Product decisions captured in Decision Log
- Deploy playbook **conceptually approved** (summarized in HANDOFF — not a separate committed file)
- Platform identity consistent across active docs
- `brand_context` prevents tenant brand leakage in analysis

### 10.2 Technical debt (application — you inherit)

| Item | Risk for DevOps |
|------|-----------------|
| Git workflow export ≠ live `n8n_data` active state | Deploy from Git alone may wrong active flags |
| `n8nio/n8n:latest` unpinned | Surprise upgrades on pull |
| Gotenberg on host port 3001 | Should be internal-only in production |
| Web Product Report webhook **no auth** | Do not expose publicly without mitigation |
| HTTP web vs demo API contract mismatch | Web UI not production path anyway |
| Fixed Apify dataset ID in workflow | Runtime failure if actor behavior changes |
| AI Team OS router may be active in volume | Telegram bot webhook conflict if multiple triggers active |
| `.env.example` missing `TELEGRAM_ALLOWED_USER_IDS` | Documented gap for router auth |

### 10.3 Maturity scores

| Area | Score | Note |
|------|-------|------|
| Documentation | 8/10 | Stable; session summaries historical only |
| Application engineering | 6/10 | MVP works locally; validation thin |
| Operations | 2/10 | No prod host, no automated backup in prod |
| Security | 4/10 | MVP assumptions; needs hardening plan |
| Observability | 1/10 | Health endpoints exist; no central monitoring |

---

## 11. Active Product Decisions (do not reopen without evidence)

From Decision Log — **active**:

| Decision | Implication for DevOps |
|----------|------------------------|
| Telegram-first (90 days) | Prioritize Telegram webhook reliability over web UI ingress |
| Spreadsheet before database | No PostgreSQL/Redis requirement from product team now |
| Five-user paid pilot | Scale expectations low initially |
| Single Operating Manifest governance | App team won’t add parallel agent docs during deploy |
| Final audit baseline | Doc structure is intentional — update in place, don’t fork |

**Deferred (do not implement because infra is ready):** Intelligence Core extraction, report store, job queue, web↔n8n fix, dashboard, multi-marketplace.

**Implemented:** `brand_context`, top 3 actions in PDF/Telegram caption.

---

## 12. Workflows (application knowledge DevOps must respect)

| Workflow | Role | Production note |
|----------|------|-----------------|
| `Product_Intelligence.json` | Core sub-workflow | Must be active for reports |
| `Telegram_Product_Report.json` | Telegram MVP delivery | Primary validation path |
| `Web_Product_Report.json` | HTTP PDF binary | Active in live volume may differ from Git — verify |
| `AI_Team_OS_Telegram_Router.json` | Echo `/morty test` only | **Development stopped** — watch Telegram trigger conflicts |

**Telegram rule:** Only **one** active `telegramTrigger` per bot token.

**Health checks today:**

- n8n: `http://<host>:5678/healthz`
- Gotenberg: `http://<host>:3001/health` (prefer internal network in prod)

---

## 13. Environment Variables (application contract)

From `.env.example` pattern (secrets **not** in Git):

| Variable | Purpose |
|----------|---------|
| `N8N_HOST`, `N8N_PROTOCOL`, `N8N_PORT` | n8n public identity |
| `WEBHOOK_URL` | **Critical** — Telegram/webhooks must reach this HTTPS base |
| `TZ`, `GENERIC_TIMEZONE` | e.g. Europe/Istanbul |
| `TELEGRAM_ALLOWED_USER_IDS` | Router auth — used in practice; may be missing from example file |

**Volume:** `docker volume create n8n_data` — must exist before first deploy.

---

## 14. Approved Deploy Sequence (from HANDOFF — operational baseline)

When infrastructure exists:

1. Install Docker + Compose on Ubuntu host  
2. Create `n8n_data` volume  
3. Clone `portfolio-product-intelligence`  
4. Create production `.env` — **`WEBHOOK_URL` = public HTTPS**  
5. `docker compose up -d`  
6. Health check n8n + Gotenberg  
7. Import/sync credentials; activate workflows in n8n UI  
8. Telegram smoke → PDF acceptance  
9. Backup volume + verify workflow export matches Git  

**Deploy incomplete unless:** health OK, Telegram reachable, PDF delivered, backup taken, exports synced.

**Rollback concept:** stop containers → restore volume snapshot → restore workflow export → restart → verify Telegram.

---

## 15. Next Phase — Why Infrastructure Is Primary Now

Governance answered: *how do we engineer without ambiguity?*  
It did not answer: *does this run safely on the internet for a real tenant?*

**Governance is complete for now** because further doc work would not move validation forward.

**Infrastructure is primary because:**

- Telegram MVP cannot be validated without public webhook  
- Founder acceptance tests are blocked on host/DNS/TLS  
- Backup/restore must be proven on real volumes  
- Security assumptions (open ports, no webhook auth) must be decided at host boundary  

### 15.1 Success for Example Stack

| Success signal | Meaning |
|----------------|---------|
| Production stack healthy | n8n + Gotenberg stable on Ubuntu |
| Public HTTPS webhook works | Telegram delivers to n8n |
| End-to-end PDF test passes | Product Intelligence pipeline validated on server |
| Backup + restore drilled | `n8n_data` recoverable |
| Monitoring/alerts baseline | Not flying blind on disk/container failures |
| Minimal attack surface | Only required ports exposed |
| Clear handback to app team | Env documented; no mystery drift |

**Not success:** new governance docs, re-architecting n8n workflows, or standing up PostgreSQL “for later.”

---

## 16. What DevOps Should Treat as Immutable

Unless Founder + evidence say otherwise:

1. **Platform identity** — `portfolio-product-intelligence`; Samplebrand = first tenant only  
2. **Application stack choice** — n8n + Gotenberg + external volume (not rewrite to custom services)  
3. **Telegram-first product bet** — infra supports Telegram before web dashboard ingress  
4. **Single manifest governance** in app repo — don’t add competing Cursor docs  
5. **Decision Log deferrals** — no queue/DB/multi-marketplace because infra is ready  
6. **AI Team OS stopped** — don’t expand Telegram router into multi-agent system  
7. **Documentation layers** — update in place; don’t create parallel handoffs in app repo  

---

## 17. Git State (reference for clone/checkout)

**Active development branch (at handoff time):** `cursor/portfolio-web-dashboard`  
**Main branch:** `main`

Recent engineering commits (application governance):

| Hash | Summary |
|------|---------|
| `c96a5bc` | Operating manifest + HANDOFF + Repository State |
| `5a0cd15` | Manifest session summary (historical) |
| `a5538d6` | Legacy agent cleanup |
| `8a24eb7` | Final engineering audit |
| `c7c3700` | Cleanup session summary (historical) |

**Uncommitted application work known at handoff:** `apps/web/components/PdfDownloadLink.tsx` — unrelated to deploy; do not assume it is production-ready.

---

## 18. Lessons Learned (transferable to Example Stack)

1. **Avoid duplicate authority** — one runbook, one owner per decision type  
2. **One source of truth per topic** — deploy facts in DevOps; product facts in Decision Log  
3. **Evidence before abstraction** — don’t build HA/K8s before first Telegram PDF on VPS  
4. **Preserve working systems** — migrate volumes; don’t recreate n8n from scratch without backup  
5. **Engineering over documentation** — deploy first; document what actually worked  
6. **Clear ownership** — host vs application stops thrash during incidents  
7. **Incremental evolution** — pin images after first successful prod deploy; don’t pre-optimize  
8. **Separate historical from active** — archive old plans; don’t let them drive firewall rules  
9. **Validate rollback before celebrating deploy** — especially for `n8n_data`  
10. **WEBHOOK_URL is not a detail** — it is the product’s public nervous system  

---

## 19. First Questions DevOps Should Answer on Day One

1. Where will public HTTPS terminate and what is the canonical `WEBHOOK_URL`?  
2. Which ports are exposed vs Docker-internal only?  
3. What is the backup frequency and restore RTO for `n8n_data`?  
4. How are n8n credentials injected or restored in prod?  
5. Which workflows are active after deploy — Git export or volume truth?  
6. Is only one Telegram trigger active per bot token?  
7. What is the smoke test script/checklist for “deploy accepted”?  
8. Who approves production `.env` changes — Operator only?  

---

## 20. Closing

Product Intelligence engineering spent its recent phase making the **application repository legible and governable**. That work is intentionally finished for now.

Example Stack now owns the **critical path to validation**: a reliable Ubuntu host where a real seller can receive a real PDF via Telegram — and where the team can restore that system after failure.

The application team will continue workflow and product iteration under the Operating Manifest. You should expect **focused diffs, evidence-first questions, and minimal new documentation** from them.

When infrastructure is ready, the first shared milestone is not “server exists” — it is **Telegram acceptance test passed with backup completed**.

---

*End of Example Stack engineering handoff — 20 July 2026*
