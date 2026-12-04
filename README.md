<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero.svg">
  <img src="docs/assets/hero-light.svg" alt="ZZ Geo">
</picture>

### An evidence-led GEO workspace & multi-agent collaboration platform for brand teams

**Is your brand showing up in AI answers? Sample, keep the evidence, coordinate pluggable CLI agents with human gates, fix the gaps, then retest under matched conditions.**

[![License](https://img.shields.io/badge/license-AGPL--3.0--only-blue?style=flat-square)](LICENSE.md)
[![Node](https://img.shields.io/badge/Node.js-24-339933?style=flat-square)](#local-source-development)
[![pnpm](https://img.shields.io/badge/pnpm-11-F69220?style=flat-square)](#local-source-development)
[![Providers](https://img.shields.io/badge/search%20providers-5-orange?style=flat-square)](docs/search-provider-adapters.md)
[![Docs](https://img.shields.io/badge/user%20guide-23%20chapters-lightgrey?style=flat-square)](docs/user-guide.md)
[![Self-hosted](https://img.shields.io/badge/deploy-Docker%20%C2%B7%20self--hosted-2496ED?style=flat-square)](docs/docker-quickstart.md)

**[Quick start](#-quick-start) · [Capabilities](#-capabilities) · [Multi-Agent Platform](#-multi-agent-collaboration-platform) · [Docs](#-documentation)**

**English** · [简体中文](README.zh-CN.md)

</div>

> Cloud sampling uses official provider web-search APIs, **not consumer-app answers**; local browser capture uses an isolated contract (`geo.browser-capture.v1`) and **never mixes into official API baselines**. Matched retests support paired comparison, **not causal proof**. No guarantee of inclusion or ranking is made.

## ❤️ Sponsor

| Sponsor | What it is |
| :--- | :--- |
| [![HRouter](landing/assets/hrouter-sponsor.svg)](https://hrouter.net/) | **[HRouter](https://hrouter.net/)**: pay-as-you-go AI coding API gateway — one API key for **Claude, OpenAI Codex / GPT, Google Gemini & DeepSeek** with live [Models & 24h Status](https://hrouter.net/models/), native setup for [Claude Code](https://hrouter.net/docs/claude-code/), [Codex CLI](https://hrouter.net/docs/codex/), [Gemini CLI](https://hrouter.net/docs/gemini-cli/) & [DeepSeek](https://hrouter.net/docs/deepseek/). Also operated by the maintainer. |

## ✨ Why use it

**🔎 Evidence first.** Original answers, frozen configuration, sources, approvals, and report snapshots stay available for verification. Failures and unknowns are **never filled with synthetic data**.

**🔁 Closed loop.** One workspace covers client research, sampling, website audits, remediation, content review, and matched retests, so every change traces back to a concrete question.

**🏠 Yours to run.** Self-hosted under AGPL-3.0-only. Client data, credentials, and databases stay on your infrastructure.

## 🧭 From questions to evidence

```mermaid
flowchart LR
    A[Confirm client context and questions] --> B[Provider web-search API sampling]
    B --> C[Answer evidence and metrics]
    C --> D[Website audit and gap diagnosis]
    D --> E[Remediation and article drafts]
    E --> F[Quality checks and human review]
    F --> G[Manual publication and receipts]
    G --> H[Matched retests and reports]
```

## 🖼️ Interface preview

| Local MCP Connect | Approvals Center |
| :--- | :--- |
| ![Local MCP Connect](landing/help/assets/current/mcp-connect.jpg) | ![Approvals Center](landing/help/assets/current/agent-platform.jpg) |
| **Knowledge Vault** | **Client Dashboard Hall** |
| ![Knowledge Vault](landing/help/assets/current/agent-vault.jpg) | ![Client Dashboard Hall](landing/help/assets/current/customers.jpg) |

Screenshots show the actual interface (updated December 4, 2026), with sensitive business data removed and empty states preserved. They are not proof of customer outcomes. See the [23-chapter illustrated user guide](docs/user-guide.md).

## 🧩 Capabilities

| Area | How it works |
| :--- | :--- |
| Local Full-Lifecycle MCP (`@geo/mcp-server`) | 39 standard MCP 2025-03-26 stdio tools + built-in `SKILL.md` (`corepack pnpm geo mcp-config`) for Claude Code, Cursor, Codex, and Antigravity — handles client creation, scope confirmation, sampling, audits, diagnosis, knowledge, articles, reports, and P4–P6 extensions; deliberately omits self-approval gate tools |
| Streamlined Read-Only Dashboard | 2-space, 10-view desktop-adaptive UI (**Client Dashboard** 6 views + **System & Connect** 4 views: Approvals / MCP Connect / Keys & Models / Logs) focused strictly on observability, evidence & PDF reports, human approval gates, and provider API keys |
| Single-Admin Auth & Client Isolation | Zero multi-tenant or heavy RBAC/member overhead: zero-config local single-admin mode, password or `GEO_API_TOKEN` auth for remote deployments, and strict per-client `project_id` isolation with archive/delete write guards |
| Multi-provider V2 sampling | DeepSeek, Kimi, Doubao / Volcengine Ark, Qwen DashScope, and Yuanbao search sources with Hunyuan synthesis under frozen V2 contracts |
| Evidence and metrics | Preserve immutable original answers, distinguish browsed sources from final citations (`isCitation=true`), support semantic review and on-demand full-answer analysis |
| Website audits and remediation | Retain page sources, controlled screenshots, and audit reports; enforce dual-track acceptance (audit rerun / customer-domain crawl) |
| Content operations & Retesting | Immutable customer knowledge revisions, adaptive article versions, independent editorial & quality review, manual publication receipts, matched-config retests, frozen report snapshots (HTML / PDF / Word / CSV), and attribution comparison |
| Multi-Agent Collaboration Platform (P1–P6) | Pluggable CLI agents (ACP / `cli-exec` / builtin), local Runner (`@geo/runner`) with T2 isolation, Master Mission plan confirmation, Obsidian-style 3-layer Knowledge Vault, isolated browser capture (`geo.browser-capture.v1`), comment reply workflow with Vault precipitation, and verified-receipt auto-retest |

The Yuanbao channel combines Yuanbao search sources with Hunyuan synthesis. Reusing sampling configuration reduces condition differences; it does not independently establish the causal effect of content changes.

## 🤖 Local MCP & Multi-Agent Platform

ZZ Geo adopts an **Agent-first, Dashboard-light** architecture (migrations `0032`–`0038`):

- **Direct Local stdio MCP (`apps/mcp-server`)**: Run `corepack pnpm geo mcp-config` to copy ready-to-paste JSON for Claude Code, Cursor, Codex, or Antigravity. All 39 tools execute directly against your local (`127.0.0.1:3010`) or remote (`GEO_API_TOKEN`) API while keeping high-risk approvals exclusively inside the Dashboard **Approvals Center**.

- **Agent-agnostic CLI integration**: Connect Claude Code, Codex CLI, DeepSeek Harness, or custom CLI agents via **ACP (stdio JSON-RPC)** or **`cli-exec`**. The platform never selects models for agents—each agent uses its own model and self-reports metadata.
- **Controlled MCP Gateway & T2 Isolation**: Local `@geo/runner` nodes long-poll outbound over HTTPS, isolate T2 processes (`0700` workdir, stripped host secrets, optional OS user / macOS Seatbelt sandbox), and expose only capability-scoped MCP tools with `(run_id, tool_call_id)` idempotency and per-task circuit-breaker budgets.
- **Obsidian-Style Knowledge Vault**: Server PostgreSQL is the single source of truth across `raw` (append-only), `wiki` (versioned with backlinks, GIN FTS, 3-tier risk approval, one-click rollback, and stale-citation invalidation), and `schema` (human-only), synced locally as a `0444` read-only Obsidian Markdown mirror.
- **MCP-Driven P4–P6 Closed Loops**:
  - **P4 Isolated Browser Capture** (`geo.browser-capture.v1`): Local loopback-only CDP/WebBridge configuration, stateless health probe, `dryRun` precheck, daily caps, zero credential uploads, honest `captcha_required` stops, strictly separated from API metrics.
  - **P5 Comment Reply Closed Loop**: Source sync (`github_issues` / `wechat_official` / `x_replies` / `site_comments`), sensitive auto-escalation, verified public citation & anti-causal draft checks, mandatory human approval gates, and automatic `answered_question` precipitation into Vault on receipt.
  - **P6 Auto-Verification**: Verified publication orders emit `publication.verified`, validate customer-domain URLs, trigger exact-config `retest` batches, and track paired `measurement_drift_observations` with mandatory non-causal disclosure.

See [Multi-Agent Platform Design](docs/multi-agent-platform-design.md) and chapters 16–21 of the [User Guide](docs/user-guide.md).

## 🚀 Quick start

### 1. Run with Docker

Follow [Docker quick start](docs/docker-quickstart.md):

```bash
bash docker/quickstart/start.sh
```

On Windows: `powershell -ExecutionPolicy Bypass -File docker/quickstart/start.ps1`. The script asks for an administrator email, generates random keys, and starts nine services.

### 2. Configure providers

Sign in, set up providers and the HRouter model in platform settings, then define clients and question scopes. Collection, connectivity checks, and model calls may incur API charges.

### 3. Sample, remediate, retest

Confirm questions, run sampling, review evidence and audits, publish fixes manually, then retest with the baseline configuration.

### Local source development

Requirements: Node.js 24, Corepack, and pnpm 11. Run commands from the complete source root. Use macOS, Linux, or Windows WSL; PGlite is for local development and testing only.

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @geo/worker exec playwright install chromium
```

macOS stores the master key in the system keychain. On Linux/WSL, securely retain a 32-byte Base64 master key and choose a **new, separate data directory**:

```bash
export GEO_DATA_DIR="$PWD/.geo-data"
# Generate only for first-time initialization. Retain and reuse this exact key.
export GEO_MASTER_KEY="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))")"
corepack pnpm geo setup
corepack pnpm geo start
```

Startup prints the local workbench address on port 3000 (`http://127.0.0.1:3000/app/`), API on port 3010, and Log Service on port 3020. Make sure `DATABASE_URL` does not point to an existing external database; for first-time use, leave it unset and use a new PGlite database. **Do not regenerate the master key on every restart**: saved provider credentials would become unreadable. Native Windows process invocation has limitations; WSL is recommended.

### Local Runner & macOS Desktop Client

- **Start a local Runner node** (after issuing a runner token and copying the one-click command in **Agent Collaboration → Agents & Runners**):

```bash
GEO_API_URL="http://127.0.0.1:3010" \
GEO_RUNNER_TOKEN="<your-runner-token>" \
GEO_VAULT_MIRROR_DIR="$HOME/zzgeo-vault-mirror" \
corepack pnpm --filter @geo/runner start
```

- **Build local macOS Desktop App (`ZZ Geo.app`)** pointing to your local backend:

```bash
GEO_DESKTOP_SERVER_ORIGIN="http://127.0.0.1:3010" \
corepack pnpm --filter @geo/desktop exec tauri build --bundles app -c '{"bundle":{"createUpdaterArtifacts":false}}'
```

See [deployment](docs/deployment.md) for server installation, backups, updates, and rollback.

## 📚 Documentation

Detailed guides are primarily in Chinese; use the language switch for the original project introduction.

- **[User guide](docs/user-guide.md)**: completely rewritten **26 chapters** and **25 actual interface screenshots** (also generated into `landing/help/index.html` and A4 PDF).
- **[Multi-Agent Platform Design](docs/multi-agent-platform-design.md)**: full P0–P6 blueprint, ACP/MCP gateway, T2 isolation, Vault, browser capture, comment loop, and auto-verification.
- **[Architecture](docs/architecture.md)**: services, evidence, and data boundaries.
- **[Capability matrix](docs/capability-matrix.md)**: implemented module inventory and verification boundaries.
- **[Measurement definitions](docs/visibility-measurement-v2.md)**: denominators, aggregation, and comparison conditions.
- **[Provider adapters](docs/search-provider-adapters.md)**: API and collection contracts.
- **[RBAC V2](docs/rbac-v2.md)** · **[Content operations](docs/content-operations.md)**: authorization kernel, knowledge governance, and manual publication gates.
- **[Deployment](docs/deployment.md) · [Operations](docs/operations.md)**: installation, recovery, troubleshooting.
- **[Contributing](CONTRIBUTING.md)**: contribution and verification requirements.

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
