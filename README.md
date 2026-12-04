<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero.svg">
  <img src="docs/assets/hero-light.svg" alt="ZZ Geo">
</picture>

### A Zero-Key, MCP-First Open-Source GEO Evidence Workspace & Multi-Agent Platform

**Is your brand showing up in AI answers? Run a full GEO loop with zero third-party API keys — plug your local Agent into 46 stdio MCP tools to run real browser sampling, verify verbatim evidence, audit your site, draft fixes, and approve everything in a clean read-only Dashboard.**

[![License](https://img.shields.io/badge/license-AGPL--3.0--only-blue?style=flat-square)](LICENSE.md)
[![Release](https://img.shields.io/badge/release-v0.2.0-0A66C2?style=flat-square)](docs/releases/v0.2.0.md)
[![Zero-Key MCP](https://img.shields.io/badge/MCP%20Tools-46%20%C2%B7%20Zero--Key%20Ready-10B981?style=flat-square)](apps/mcp-server/SKILL.md)
[![AI Platforms](https://img.shields.io/badge/AI%20Platforms-9%20Web%20%2B%205%20Cloud%20APIs-orange?style=flat-square)](docs/search-provider-adapters.md)
[![Docs](https://img.shields.io/badge/user%20guide-23%20chapters-lightgrey?style=flat-square)](docs/user-guide.md)
[![Self-hosted](https://img.shields.io/badge/deploy-Docker%20%C2%B7%20Desktop-2496ED?style=flat-square)](docs/docker-quickstart.md)

**[Quick start](#-quick-start) · [Live HRouter Case Study](#-live-case-study-hrouter-zero-key-geo-round-1) · [Capabilities](#-capabilities) · [Zero-Key MCP Architecture](#-zero-key-mcp--multi-agent-platform) · [Docs](#-documentation)**

**English** · [简体中文](README.zh-CN.md)

</div>

> Formal browser-agent sampling (`agent_browser`, 9 AI web platforms) and optional cloud web-search API sampling (`llm_search_api`, 5 providers) use strictly separated frozen contracts and **never mix into the same metric baseline**; neither is equivalent to personalized mobile consumer-app answers. Matched retests support paired comparison, **not causal proof**. No guarantee of inclusion or ranking is made.

## ❤️ Sponsor & Public Benchmark Case

| Project | What it is |
| :--- | :--- |
| [![HRouter](landing/assets/hrouter-sponsor.svg)](https://hrouter.net/) | **[HRouter](https://hrouter.net/)**: pay-as-you-go AI coding API gateway — one API key for **Claude, OpenAI Codex / GPT, Google Gemini & DeepSeek** with live [Models & 24h Status](https://hrouter.net/models/), [24h Claude Fingerprint Verification](https://hrouter.net/verify/), and native setup for [Claude Code](https://hrouter.net/docs/claude-code/), [Codex CLI](https://hrouter.net/docs/codex/), [Gemini CLI](https://hrouter.net/docs/gemini-cli/) & [DeepSeek](https://hrouter.net/docs/deepseek/). Also used as ZZ Geo `v0.2.0`'s live public zero-key GEO case study below. |

## ✨ Why ZZ Geo v0.2.0

**⚡ Zero-Key out of the box.** No longer blocked by configuring 5 cloud search APIs + a cloud LLM key first. Connect `zz-geo-mcp` (46 tools) to Claude Code, Cursor, Codex, or Antigravity so your local Agent drives browser subagents, submits verbatim-checked V2 semantic observations, runs site audits, and prepares drafts. Cloud search APIs and HRouter remain optional for unattended cloud schedules.

**🔎 Evidence first, zero fabrication.** Original answers, clickable citations, frozen configs, cross-customer platform leases, approvals, and frozen report snapshots are append-only. Login walls, CAPTCHAs, and rate limits are recorded honestly — **never bypassed, never filled with synthetic data**.

**🛡️ Streamlined Read-Only Dashboard + Human Gates.** Heavy multi-tenant and RBAC/member overhead are completely removed in favor of single-admin + strict per-client `project_id` isolation across a crisp 2-space, 10-view desktop-adaptive Dashboard. High-risk actions (public Vault facts, diagnosis/remediation/report drafts, external replies) always require human approval in **Approvals Center**; MCP deliberately omits self-approval.

## 🧭 Zero-Key MCP Closed Loop

```mermaid
flowchart LR
    A[Local Agent via MCP: Client Setup & Site Audit] --> B[Browser Subagents via Cross-Customer Platform Leases]
    B --> C[Immutable Captures + Verbatim-Checked V2 Semantic Judgments]
    C --> D[Deterministic V2 MetricSnapshot & Rule/Deep Diagnosis]
    D --> E[Submit Diagnosis / Remediation / Report Drafts]
    E --> F[Human Review in Dashboard Approvals Center]
    F --> G[Manual Publication & Receipts]
    G --> H[Matched Retests & Frozen PDF/Word Reports]
```

## 📊 Live Case Study: HRouter Zero-Key GEO Round 1

All numbers and screenshots below come directly from a **real, unredacted zero-key GEO run on [HRouter](https://hrouter.net/) executed on 2026-12-04 using ZZ Geo `v0.2.0`** (0 third-party API keys, real fresh anonymous browser chats, 206 clickable citations preserved verbatim):

- **Scope & honest platform disclosure**: 12 high-intent developer prompts (9 unbranded buyer/discovery prompts + 3 branded/comparison prompts) sampled across **ChatGPT Web** and **Tencent Yuanbao Web** → **24/24 complete answers**, **206 clickable citations**, **24/24 valid verbatim-grounded V2 semantic observations** (batch `ed236679-3215-4974-96ce-8328adbf58d3`, snapshot `90c866f9-570e-429d-8d36-b184c0b7a23a`). Anonymously blocked platforms (Perplexity, Kimi, DeepSeek login walls; Doubao anonymous rate limit) were recorded honestly as blocked observations and excluded from comparable denominators.

| Deterministic V2 Metric (Quick Baseline, 1 repeat/prompt) | Overall (24 answers) | ChatGPT Web (12) | Yuanbao Web (12) |
| :--- | ---: | ---: | ---: |
| Brand Mention Rate | **29.2%** (7/24) | **25.0%** (3/12) | **33.3%** (4/12) |
| Recommendation Rate (implicit only) | **8.3%** (2/24) | **8.3%** (1/12) | **8.3%** (1/12) |
| Explicit / First Recommendation Rate | **0.0%** / **0.0%** | **0.0%** / **0.0%** | **0.0%** / **0.0%** |
| Official Site Citation Rate (`hrouter.net`) | **20.8%** (5/24) | **25.0%** (3/12) | **16.7%** (2/12) |
| Monitored Brand Share (5 brands only, not market share) | **27.5%** | **22.5%** | **32.5%** |

- **5 Concrete GEO & Technical Gaps Uncovered (plus 85/100 Real Browser Site Audit)**:
  1. **Unbranded invisibility & misclassification**: Branded prompts hit **100%** mention (6/6) and **83.3%** official citation (5/6), yet the 9 unbranded buyer prompts scored only **5.6%** (1/18 — ChatGPT **0/9**, Yuanbao **1/9** where it **misclassified HRouter as a self-hosted Tauri desktop switcher**). Competitors OpenRouter (**58.3%** on both) and SiliconFlow (**25.0%** on both) dominated unbranded discovery.
  2. **Biggest differentiator missed**: HRouter's real 24h Claude fingerprint verifier (`/verify/`) had **0 mentions** on both platforms for anti-tampering / model verification queries.
  3. **Head-to-head credibility gap**: In a 4-way comparison (OpenRouter vs AIHubMix vs SiliconFlow vs HRouter), ChatGPT marked all 6 HRouter criteria *"Needs verification"* and Yuanbao concluded *"too little public documentation/SLA, not recommended as primary"*.
  4. **Client-rendered 24h status unreadable to AI search**: ChatGPT crawled `hrouter.net/models/` and read pricing tables, yet explicitly noted it **could not read live 24h uptime metrics** — requiring SSR/static HTML snapshots.
  5. **2 immediate technical site fixes**: `https://hrouter.net/llms.txt` lacked `charset=utf-8` (causing mojibake), and the second half of homepage H1 was wrapped in `<span aria-hidden="true">`.

## 🖼️ Live Interface Preview (HRouter Real Run)

| Client Overview (Live HRouter V2 Metrics) | Evidence Center (24 Verbatim Answers & 206 Citations) |
| :--- | :--- |
| ![Client Overview](landing/help/assets/current/overview.jpg) | ![Evidence Center](landing/help/assets/current/evidence.jpg) |
| **Local Zero-Key MCP Connect (46 Tools)** | **Approvals Center (3 Pending Drafts)** |
| ![Local MCP Connect](landing/help/assets/current/mcp-connect.jpg) | ![Approvals Center](landing/help/assets/current/agent-platform.jpg) |

Screenshots show the live `v0.2.0` interface running HRouter's actual public benchmark data on 2026-12-04, with empty states and blocked records preserved honestly. See the [23-chapter illustrated user guide](docs/user-guide.md).

## 🧩 Capabilities

| Area | How it works |
| :--- | :--- |
| Zero-Key Full-Lifecycle MCP (`@geo/mcp-server`) | **46 standard MCP `2025-03-26` stdio tools** + built-in `SKILL.md` (`corepack pnpm geo mcp-config`) for Claude Code, Cursor, Codex, and Antigravity — drives client setup, formal `agent_browser` batches, browser site audits, verbatim-checked V2 semantic write-back, diagnosis, remediation, Vault, articles, report freezing, and P4–P6 extensions; deliberately omits high-risk self-approval |
| 9 AI Web Platforms + Cross-Customer Leases | Formal browser batches (`agent-browser.v1`) across `chatgpt_web`, `yuanbao_web`, `deepseek_web`, `kimi_web`, `doubao_web`, `qwen_web`, `perplexity_web`, `claude_web`, and `gemini_web`, coordinated by `browser_platform_policies` for global per-platform concurrency, cooldown intervals, daily caps, and mandatory `fresh_isolated_context` anti-contamination |
| Streamlined Read-Only Dashboard | 2-space, 10-view desktop-adaptive UI (**Client Dashboard** 6 views + **System & Connect** 4 views: Approvals / MCP Connect / Cloud Keys (Optional) / Logs) across `840px–1440px+`, focused strictly on observability, evidence/reports, and human approval gates |
| Single-Admin Auth & Client Isolation | Zero multi-tenant or heavy RBAC/member overhead: zero-config local single-admin mode, password or `GEO_API_TOKEN` auth for remote deployments, and strict per-client `project_id` isolation with archive/delete write guards |
| Optional 5 Cloud Web-Search APIs | DeepSeek, Kimi, Doubao / Volcengine Ark, Qwen DashScope, and Yuanbao search sources with Hunyuan synthesis (plus optional HRouter) for unattended cloud schedules — strictly separated from `agent_browser` baselines |
| Evidence & Deterministic V2 Metrics | Immutable original answers, browsed sources vs final citations (`isCitation=true`), zero-key `mcp_agent` semantic write-back with UTF-16 verbatim validation, and human semantic override |
| Site Audits, Remediation & Frozen Reports | Browser-submitted & server-crawled site audits, dual-track remediation verification, immutable customer knowledge revisions, adaptive articles with dual quality/editorial gates, manual publication receipts, matched-config retests, and zero-key frozen HTML / PDF / Word / CSV reports |
| Multi-Agent Collaboration Platform (P1–P6) | Pluggable CLI agents (ACP / `cli-exec` / builtin), local Runner (`@geo/runner`) with T2 isolation, Master Mission plan confirmation, Obsidian-style 3-layer Knowledge Vault (`0444` read-only mirror), comment reply workflow with Vault precipitation, and verified-receipt auto-retest |

## 🤖 Zero-Key MCP & Multi-Agent Platform

ZZ Geo `v0.2.0` uses a **Zero-Key MCP-first, Read-Only Dashboard + Human Approval** architecture (migrations `0032`–`0039`):

- **46-Tool Local stdio MCP (`apps/mcp-server`)**: Run `corepack pnpm geo mcp-config` to copy ready-to-paste JSON for Claude Code, Cursor, Codex, or Antigravity. Connects directly to local (`127.0.0.1:3010`) or remote (`GEO_API_TOKEN`) APIs with zero third-party keys required, while keeping all high-risk approvals inside **Approvals Center**. See [apps/mcp-server/SKILL.md](apps/mcp-server/SKILL.md).
- **Cross-Customer Per-Platform Lease Coordinator**: Parallel client GEO runs claim and release per-platform leases (`geo_claim_browser_capture` / `geo_release_browser_capture`) enforcing concurrency caps, cooldown intervals, daily limits, fresh isolated browser contexts, and honest `login_required` / `challenge_required` reporting.
- **Agent-agnostic CLI & Local Runner**: Connect any CLI agent via **ACP (stdio JSON-RPC)** or **`cli-exec`** with T2 process isolation (`0700` workdir, stripped host secrets), `(run_id, tool_call_id)` idempotency, and per-task circuit-breaker budgets.
- **Obsidian-Style Knowledge Vault**: Server PostgreSQL is the single source of truth across `raw` (append-only), `wiki` (versioned with backlinks, GIN FTS, 3-tier risk approval, one-click rollback, and stale-citation invalidation), and `schema` (human-only), synced locally as a `0444` read-only Obsidian Markdown mirror.
- **Comment Loop & Auto-Verification**: Sensitive comment auto-escalation, verified public citation checks, automatic `answered_question` Vault precipitation on receipt, and verified customer-domain publication auto-retest with mandatory non-causal disclosure.

See [Multi-Agent Platform Design](docs/multi-agent-platform-design.md), [Architecture](docs/architecture.md), and the [23-chapter User Guide](docs/user-guide.md).

## 🚀 Quick start

### 1. Local Zero-Key Source Run (Recommended — Ready in 3 Minutes)

Requirements: Node.js 24, Corepack, and pnpm 11 (macOS, Linux, or Windows WSL; PGlite is for local/personal use):

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @geo/worker exec playwright install chromium
corepack pnpm geo setup
corepack pnpm geo start
```

> macOS stores the master key in the system Keychain. On Linux/WSL, retain a fixed `GEO_DATA_DIR` and 32-byte Base64 `GEO_MASTER_KEY` across restarts.

Open the local Dashboard at `http://127.0.0.1:3000/app/` (API `3010`, Log Service `3020`), then export your local MCP config:

```bash
corepack pnpm geo mcp-config
```

Paste into Claude Code / Cursor / Codex / Antigravity and ask your Agent to create a client and run a zero-key GEO round — no third-party API keys needed. Review and approve drafts in **Approvals Center**.

### 2. Run with Docker (Self-Hosted)

Follow [Docker quick start](docs/docker-quickstart.md):

```bash
bash docker/quickstart/start.sh
```

On Windows: `powershell -ExecutionPolicy Bypass -File docker/quickstart/start.ps1`. Enter an admin email to generate random keys and start all nine services at `http://localhost:8080/app/`. Optional cloud search APIs and HRouter keys can be configured later under **System & Connect → Cloud Keys (Optional)**.

### 3. Local macOS Desktop App (`ZZ Geo.app`) & Runner

- **Build local macOS Desktop App (`ZZ Geo.app`)**:

```bash
GEO_DESKTOP_SERVER_ORIGIN="http://127.0.0.1:3010" \
corepack pnpm --filter @geo/desktop exec tauri build --bundles app -c '{"bundle":{"createUpdaterArtifacts":false}}'
```

- **Start a local Runner node** (for ACP / `0444` Obsidian Vault mirror):

```bash
GEO_API_URL="http://127.0.0.1:3010" \
GEO_RUNNER_TOKEN="<your-runner-token>" \
GEO_VAULT_MIRROR_DIR="$HOME/zzgeo-vault-mirror" \
corepack pnpm --filter @geo/runner start
```

See [deployment](docs/deployment.md) for server installation, backups, updates, and rollback.

## 📚 Documentation

Detailed guides are primarily in Chinese; use the language switch for the Chinese README.

- **[v0.2.0 Release Notes](docs/releases/v0.2.0.md)**: Zero-Key Pure MCP upgrade summary, live HRouter Round 1 results, and known boundaries.
- **[MCP Skill & Workflow Guide](apps/mcp-server/SKILL.md)**: All 46 stdio MCP tools, browser lease protocol, and approval boundaries.
- **[User guide](docs/user-guide.md)**: **23 chapters** and **22 real interface screenshots** (also generated into `landing/help/index.html` and A4 PDF).
- **[Architecture](docs/architecture.md)**: Zero-Key MCP mode, single-admin isolation, services, and evidence boundaries.
- **[Capability matrix](docs/capability-matrix.md)**: Implemented module inventory and verification boundaries.
- **[Measurement definitions](docs/visibility-measurement-v2.md)**: V2 denominators, `agent_browser` / `mcp_agent` contracts, and paired comparison rules.
- **[Multi-Agent Platform Design](docs/multi-agent-platform-design.md)**: Full P0–P6 blueprint, ACP/MCP gateway, T2 isolation, Vault, comment loop, and auto-verification.
- **[Provider adapters](docs/search-provider-adapters.md)** · **[Content operations](docs/content-operations.md)**: Optional cloud search APIs, knowledge revisions, and manual publication gates.
- **[Deployment](docs/deployment.md) · [Operations](docs/operations.md)**: Installation, recovery, troubleshooting.
- **[Contributing](CONTRIBUTING.md)**: Contribution and verification requirements.

Before sending a change, run:

```bash
corepack pnpm check-types
corepack pnpm test
corepack pnpm build
corepack pnpm lint
corepack pnpm license-check
```

## 📄 License, privacy, and services

Project-owned code is licensed under [AGPL-3.0-only](LICENSE.md). Consult the full license for use, modification, distribution, and network-service obligations; third-party code keeps its licenses in [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Open source does **not** mean publishing client data, accounts, credentials, databases, or original private evidence. Infrastructure, storage, and third-party API costs are yours.

Access to the official evaluation environment is arranged manually; no login address is published here. [Email honest.tai@outlook.com](mailto:honest.tai@outlook.com) with your team, intended use, and workflows to request access or discuss deployment, training, and customization.

## 🧰 More from honestTai

<table>
<tr>
<td width="50%" valign="top">

### [HRouter Desktop](https://github.com/honestTai/HRouter-Desktop)
**Less configuration. More coding.**

A local-first desktop workbench for AI coding agents, providers, keys, profiles, and model routes.

[Download for macOS / Windows →](https://github.com/honestTai/HRouter-Desktop/releases/latest)

</td>
<td width="50%" valign="top">

### [SeeHTML AI](https://github.com/honestTai/seehtml-ai)
**An idea → HTML → a presentation or video.**

Create and refine HTML with AI in a local workspace, preview the result, and export PPTX, images, or MP4.

[Explore the creative workflow →](https://github.com/honestTai/seehtml-ai)

</td>
</tr>
<tr>
<td width="50%" valign="top">

### [Rent Project](https://github.com/honestTai/rent-project)
**From a rental order to fulfillment.**

Products, orders, electronic contracts, installment bills, and operations.

[Take the visual tour →](https://github.com/honestTai/rent-project/blob/main/docs/SHOWCASE.md)

</td>
<td width="50%" valign="top">

### [motion-library](https://github.com/honestTai/motion-library)
**A motion library for video developers.**

152 recipe cards, 209 sample clips, Remotion source, and an agent skill.

[Browse the library →](https://github.com/honestTai/motion-library)

</td>
</tr>
</table>

| Repository | What it does | Type |
| :--- | :--- | :--- |
| [**hrouter-market-pulse**](https://github.com/honestTai/hrouter-market-pulse) | A market research workbench and Codex plugin for A-share, HK, and US markets. | Project |
| [**hrouter-canvas**](https://github.com/honestTai/hrouter-canvas) | Infinite-canvas image generation for coding agents. | Project |
| [**tauri-markdown-reader**](https://github.com/honestTai/tauri-markdown-reader) | Read, search, edit, and export local Markdown to Word or PDF. | Project |

[All public repositories →](https://github.com/honestTai)

---

<div align="center">

Made by **[honestTai](https://github.com/honestTai)** · [HRouter](https://hrouter.net/) · [More projects](https://github.com/honestTai)

**Star the project if it helps, and share your ideas in Issues.**

</div>

## 📈 Project activity

Star / Fork totals and retained-event history, scheduled to refresh daily.

<a href="https://www.star-history.com/#honestTai/geo-console&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=honestTai/geo-console&type=Date&theme=dark">
    <img src="https://api.star-history.com/svg?repos=honestTai/geo-console&type=Date" alt="Star history of geo-console">
  </picture>
</a>

[Observed daily totals](https://raw.githubusercontent.com/honestTai/honestTai/main/assets/metrics/geo-console-daily.svg) · [Methodology](https://github.com/honestTai/honestTai/blob/main/data/METHODOLOGY.md)

<sub>Historical curves reconstruct currently retained stars and visible forks, not historical net totals. Separate daily observations start on 2026-10-06; no fabricated backfill.</sub>
