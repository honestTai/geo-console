<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero.zh-CN.svg">
  <img src="docs/assets/hero.zh-CN-light.svg" alt="ZZ Geo">
</picture>

### 纯 MCP 零 Key 优先的开源 GEO 证据工作台 & 多 Agent 协作平台

**品牌有没有出现在 AI 回答里？无需任何第三方 API Key，挂载本地 MCP 让你的 AI Agent 驱动浏览器实测留证、定位官网与内容差距、经人工审批后同配置复测。**

[![License](https://img.shields.io/badge/license-AGPL--3.0--only-blue?style=flat-square)](LICENSE.md)
[![Version](https://img.shields.io/badge/release-v0.2.0-0A66C2?style=flat-square)](docs/releases/v0.2.0.md)
[![Zero-Key MCP](https://img.shields.io/badge/MCP%20Tools-46%20%C2%B7%20Zero--Key%20Ready-10B981?style=flat-square)](apps/mcp-server/SKILL.md)
[![AI Platforms](https://img.shields.io/badge/AI%20%E5%B9%B3%E5%8F%B0-9%20%E7%BD%91%E9%A1%B5%E7%AB%AF%20%2B%205%20%E4%BA%91%E7%AB%AF%20API-orange?style=flat-square)](docs/search-provider-adapters.md)
[![操作手册](https://img.shields.io/badge/%E6%93%8D%E4%BD%9C%E6%89%8B%E5%86%8C-23%20%E7%AB%A0-lightgrey?style=flat-square)](docs/user-guide.md)
[![自行部署](https://img.shields.io/badge/%E9%83%A8%E7%BD%B2-Docker%20%C2%B7%20%E6%9C%AC%E6%9C%BA%E6%A1%8C%E9%9D%A2-2496ED?style=flat-square)](docs/docker-quickstart.md)

**[快速开始](#-快速开始) · [HRouter 真实实测案例](#-真实实战案例hrouter-首轮零-key-geo-公开实测) · [核心能力](#-核心能力) · [零 Key MCP 架构](#-纯-mcp-零-key-与多-agent-协作平台) · [开发文档](#-开发文档)**

[English](README.md) · **简体中文**

</div>

> 浏览器网页端正式采样（`agent_browser`，9 大 AI 网页平台）与云端联网 API 采样（`llm_search_api`，5 大可选供应商）采用独立冻结契约，**严格互斥隔离、永不混比**，且均不等同于消费端 App 个性化回答。同配置复测用于配对比较，**不单独证明因果效果**，不保证收录或排名。

## ❤️ 赞助商与公开实测标的

| 项目 | 简介 |
| :--- | :--- |
| [![HRouter](landing/assets/hrouter-sponsor.svg)](https://hrouter.net/) | **[HRouter](https://hrouter.net/)**：面向开发者的 AI 编程模型按量计费网关 —— 一把 API Key 直连 **Claude、OpenAI Codex / GPT、Google Gemini、DeepSeek**，零月费订阅，提供 [模型价格与 24h 实时状态](https://hrouter.net/models/) 与 [24h Claude 指纹验真](https://hrouter.net/verify/)，一键接入 [Claude Code](https://hrouter.net/docs/claude-code/)、[Codex CLI](https://hrouter.net/docs/codex/)、[Gemini CLI](https://hrouter.net/docs/gemini-cli/) 与 [DeepSeek](https://hrouter.net/docs/deepseek/)。同时作为 ZZ Geo `v0.2.0` 的真实公开实测案例。 |

## ✨ 为什么用 ZZ Geo v0.2.0

**⚡ 零 Key 开箱即用。** 彻底摆脱“必须先买齐 5 家搜索 API + 云端大模型 Key 才能启动”的门槛：把本地 `zz-geo-mcp`（46 个工具）接入你正在用的 Claude Code / Cursor / Codex / Antigravity，由本地 Agent 驱动浏览器子智能体完成采样、官网体检、V2 语义打分、诊断整改与报告起草；云端搜索 API 与 HRouter 降级为可选高级配置。

**🔎 证据优先、严禁造假。** 回答原文、206+ 真实引用链接、冻结配置、跨客户平台租约、审批裁决与报告快照全部只追加留档。遇到登录墙、验证码或额度耗尽一律如实记录，**绝不绕过验证码，绝不用合成数据补齐**。

**🛡️ 极简只读 Dashboard + 人工审批红线。** 移除重型多租户与 RBAC 成员管理，只保留单工作区管理员 + 严格按客户 `project_id` 隔离的 2 空间 10 视图只读看板；所有高风险动作（对外知识核准、诊断/整改/报告草稿、对外评论回复）一律进入 Dashboard「审批中心」由人把关，MCP 严禁自批。

## 🧭 零 Key 纯 MCP 全闭环

```mermaid
flowchart LR
    A[本地 Agent 调用 MCP 建档与官网体检] --> B[浏览器子智能体跨客户安全租约实测]
    B --> C[原文与引用入库 + 严格原文片段 V2 语义判定]
    C --> D[确定性 V2 指标快照与规则/深度诊断]
    D --> E[提交诊断/整改/报告草稿至审批中心]
    E --> F[人工在 Dashboard 审核批准]
    F --> G[人工发布与回执]
    G --> H[同配置复测与冻结 PDF/Word 交付]
```

## 📊 真实实战案例：HRouter 首轮零 Key GEO 公开实测

本仓库以下数据与界面截图均来自 **2026-12-04 使用 ZZ Geo `v0.2.0` 零 Key 模式对 [HRouter](https://hrouter.net/) 完成的真实首轮实测**（0 个第三方 API Key，全部原文、引用链接与官网体检记录均真实落库，不脱敏、不造假）：

- **实测配置**：12 个开发者真实高频问题（9 个不点名买方选型/技术问题 + 3 个点名品牌/对比问题），在 **ChatGPT 网页端** 与 **腾讯元宝网页端** 匿名新会话共获取 **24/24 完整回答**、**206 条可点击最终引用链接**、**24/24 原文严格校验的 V2 语义判定**（批次 `ed236679-3215-4974-96ce-8328adbf58d3`，快照 `90c866f9-570e-429d-8d36-b184c0b7a23a`）。同期匿名探针中 Perplexity、Kimi、DeepSeek 触发登录墙、豆包触发匿名频控，已如实记为受阻批次，未混入本轮可比指标。

| 核心确定性 V2 指标（快速基线，每题 1 次） | 综合（24 答） | ChatGPT 网页端（12 答） | 腾讯元宝网页端（12 答） |
| :--- | ---: | ---: | ---: |
| 综合品牌提及率 | **29.2%**（7/24） | **25.0%**（3/12） | **33.3%**（4/12） |
| 综合推荐率（全为隐性推荐） | **8.3%**（2/24） | **8.3%**（1/12） | **8.3%**（1/12） |
| 明确推荐率 / 首位推荐率 | **0.0%** / **0.0%** | **0.0%** / **0.0%** | **0.0%** / **0.0%** |
| 官网最终引用率（`hrouter.net`） | **20.8%**（5/24） | **25.0%**（3/12） | **16.7%**（2/12） |
| 5 品牌监测名单内声量份额（非市场份额） | **27.5%** | **22.5%** | **32.5%** |

- **一针见血的真实业务发现（点名 vs 不点名撕裂 + 官网实测 85/100）**：
  1. **不点名选型近乎隐身 + 定位误判**：3 个点名问题双平台提及率 **100%**（6/6）、官网引用率 **83.3%**（5/6）；但 9 个不点名问题（18 答）提及率仅 **5.6%**（1/18，ChatGPT **0/9**，元宝仅在 Q2 提及 1 次且**误将其归类为“自建型 Tauri 桌面端”**）。同期竞品 OpenRouter 双平台均达 **58.3%**、硅基流动均达 **25.0%**。
  2. **最大差异化亮点 `/verify/`（24h Claude 指纹验真）在“防掺假”问题双平台零曝光**，全部引用被第三方评测站与竞品占据。
  3. **四家横向对比出现明显信任缺口**：ChatGPT 对比表将 HRouter 的 6 项核心能力全标“需核实 / 暂不下结论”；腾讯元宝未引用任何 HRouter 页面，直言“公开资料太少、无稳定 SLA 可查、不建议作为主力”。
  4. **官网 `/models/` 24h 实时状态不可抓取**：ChatGPT 已抓到价格表，却明确表示“无法独立取得实时可用率数值”，需补齐 SSR / 静态 HTML 状态摘要。
  5. **两项立即可修的官网技术告警**：`https://hrouter.net/llms.txt` 缺少 `charset=utf-8` 响应头导致默认解码中文乱码；首页 H1 后半句「接入所有前沿模型」被包在 `aria-hidden="true"` 中导致语义树丢失半句主标题。

## 🖼️ 真实界面预览（HRouter 实测现场）

| 项目总览看板（HRouter 真实 V2 指标） | 证据中心（24 份实测回答与 206 条引用） |
| :--- | :--- |
| ![项目总览看板](landing/help/assets/current/overview.jpg) | ![证据中心](landing/help/assets/current/evidence.jpg) |
| **本地零 Key MCP 接入中心（46 工具）** | **审批中心（待人工批准的 3 份草稿）** |
| ![本地 MCP 接入中心](landing/help/assets/current/mcp-connect.jpg) | ![审批中心](landing/help/assets/current/agent-platform.jpg) |

截图来自 2026-12-04 ZZ Geo `v0.2.0` 运行真实 HRouter 数据的实际界面，未做数据美化，空状态与受阻记录如实保留。完整 23 章图文说明见[操作手册](docs/user-guide.md)。

## 🧩 核心能力

| 能力 | 工作方式 |
| :--- | :--- |
| 零 Key 纯 MCP 全链路（`@geo/mcp-server`） | 提供 **46 个**标准 MCP `2025-03-26` stdio 工具与内置 `SKILL.md`（`corepack pnpm geo mcp-config` 一键导出配置），供 Claude Code / Cursor / Codex / Antigravity 直接完成建档、浏览器正式批次采样、官网体检、V2 语义打分、诊断整改、知识库 Vault、文章发布、报告冻结与 P4–P6 扩展；刻意不暴露高风险自批工具 |
| 9 大 AI 网页平台 + 跨客户安全租约 | 原生支持 `chatgpt_web`、`yuanbao_web`、`deepseek_web`、`kimi_web`、`doubao_web`、`qwen_web`、`perplexity_web`、`claude_web`、`gemini_web` 正式浏览器批次（`agent-browser.v1`），服务端 `browser_platform_policies` 统一协调多客户并行时的单平台并发上限、冷却间隔、日配额与强制空白会话隔离 |
| 极致只读 Dashboard | 顶栏收敛为 **「客户看板（6 视图）」** 与 **「系统与接入（审批中心 / MCP 接入 / 云端密钥与模型（可选） / 运行与审计日志）」** 2 空间 10 视图，支持 `840px–1440px+` 桌面端多断点自适应，聚焦看数、查证据/报告与人工审批 |
| 单管理员鉴权与客户隔离 | 彻底移除多租户与重型 RBAC/成员管理：本机零配置单管理员免登，远端单口令或 `GEO_API_TOKEN` 鉴权，全部数据与证据文件严格按客户 `project_id` 隔离并保留封档只读/逻辑删除保护 |
| 可选云端 5 大联网 API | 按需启用 DeepSeek、Kimi、豆包火山方舟、通义千问 DashScope、元宝搜索源 + 混元合成以及 HRouter 云端模型，用于无人值守云端定时采集；与浏览器网页端批次严格隔离 |
| 证据与确定性 V2 指标 | 回答原文只追加留档，区分浏览来源与最终引用（`isCitation=true`），支持本地零 Key 语义判定写回（`mcp_agent`，强校验原文 UTF-16 片段）与人工覆盖审核 |
| 官网审计、整改与冻结报告 | 支持浏览器实测体检回传与服务端受控爬虫双轨体检、双轨整改验收、客户知识不可变修订、自适应文章写作与审核质检、人工发布回执、同配置配对复测及零 Key 冻结 HTML / 中文 PDF / Word / CSV 报告 |
| 多 Agent 协作平台（P1–P6） | 可插拔 CLI Agent（ACP / `cli-exec` / 内置 CLI）、本地 Runner 与 T2 隔离、总控 Mission 计划确认、Obsidian 式三层知识库 Vault（支持 `0444` 只读本地镜像）、读者评论闭环与发布后自动复测 |

## 🤖 纯 MCP 零 Key 与多 Agent 协作平台

ZZ Geo `v0.2.0` 采用 **「纯 MCP 零 Key 优先 + 浏览器子智能体实测 + 极简只读 Dashboard 人工审批」** 架构（迁移 `0032`–`0039`）：

- **开箱即用的 46 工具本地 stdio MCP（`apps/mcp-server`）**：在仓库根目录运行 `corepack pnpm geo mcp-config` 复制 JSON 挂载到 Claude Code / Cursor / Codex / Antigravity，零 API Key 直连本机 `127.0.0.1:3010`（远端支持 `GEO_API_TOKEN` 或管理员口令），完整指引见 [apps/mcp-server/SKILL.md](apps/mcp-server/SKILL.md)。
- **跨客户多平台并发隔离与诚实受阻**：多客户同时做 GEO 时，每个浏览器子智能体通过 `geo_claim_browser_capture` / `geo_release_browser_capture` 领取平台租约，后端自动执行全局单平台并发锁、冷却间隔与日上限控制，并下发强制空白会话隔离指令；遇登录墙或风控诚实回传 `login_required` / `challenge_required`。
- **Agent 无关 CLI 接入与本地 Runner**：支持通过 **ACP（stdio JSON-RPC）** 或 **`cli-exec`** 接入任意 CLI Agent，本地 `@geo/runner` 提供 T2 隔离（`0700` 工作目录、剥离宿主密钥）、幂等工具调用与预算熔断。
- **Obsidian 式三层知识库 Vault**：服务端 PostgreSQL 为唯一事实源，分 `raw`（只追加原始层）、`wiki`（双链图谱、中英文 GIN 全文检索、三档风险审批、一键回滚与失效联动）和 `schema`（仅人工可改），支持同步为本地 `0444` 只读 Obsidian Markdown 镜像。
- **评论闭环与发布后自动复测**：覆盖 GitHub Issues / 公众号 / X / 站内评论的敏感转人工、公开知识引用校验与问答自动沉淀；发布工单人工复核为 `verified` 后自动校验客户官网域名并复用原基线完整 `config` 发起同配置 `retest`。

完整架构与实现清单见 [多 Agent 协作平台设计文档](docs/multi-agent-platform-design.md)、[架构与数据边界](docs/architecture.md) 与 [操作手册（23 章）](docs/user-guide.md)。

## 🚀 快速开始

### 1. 零 Key 本地源码启动（最推荐，3 分钟跑通）

要求 Node.js 24、Corepack、pnpm 11（推荐 macOS / Linux / Windows WSL；PGlite 仅用于本地开发与个人使用）：

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @geo/worker exec playwright install chromium
corepack pnpm geo setup
corepack pnpm geo start
```

> macOS 自动使用系统钥匙串保存主密钥；Linux / WSL 首次初始化请先设置固定的 `GEO_DATA_DIR` 与 32 字节 Base64 `GEO_MASTER_KEY` 并妥善保存（切勿每次重启重新生成）。

启动后访问本机只读 Dashboard：`http://127.0.0.1:3000/app/`（API 端口 `3010`，日志服务 `3020`），然后导出本地 MCP 配置挂载到你的 AI 客户端：

```bash
corepack pnpm geo mcp-config
```

挂载后无需填写任何第三方 API Key，直接对你的本地 Agent 说：「新建客户 `https://your-site.com` 并做一轮零 Key GEO」，Agent 会自动完成建档、浏览器采集、官网体检、V2 指标计算，并将诊断、整改与报告草稿送入 Dashboard **「审批中心」** 等你拍板。

### 2. Docker 一键启动（适合团队/服务器自部署）

参考 [Docker 一键启动](docs/docker-quickstart.md)：

```bash
bash docker/quickstart/start.sh
```

Windows：`powershell -ExecutionPolicy Bypass -File docker/quickstart/start.ps1`。首次输入管理员邮箱即自动生成随机密钥并启动九个服务，访问 `http://localhost:8080/app/`。如需云端定时无人值守采集，可在「系统与接入 → 云端密钥与模型（可选）」按需填入 5 家联网 API 与 HRouter 密钥。

### 3. 本地编译 macOS 桌面应用（`ZZ Geo.app`）与挂载本地 Runner

- **编译直连本机后端的 macOS 桌面应用（`ZZ Geo.app`）**：

```bash
GEO_DESKTOP_SERVER_ORIGIN="http://127.0.0.1:3010" \
corepack pnpm --filter @geo/desktop exec tauri build --bundles app -c '{"bundle":{"createUpdaterArtifacts":false}}'
```

- **挂载本地 Runner 执行节点（用于 ACP / Obsidian 只读镜像）**：

```bash
GEO_API_URL="http://127.0.0.1:3010" \
GEO_RUNNER_TOKEN="<你的Runner令牌>" \
GEO_VAULT_MIRROR_DIR="$HOME/zzgeo-vault-mirror" \
corepack pnpm --filter @geo/runner start
```

服务器部署、备份、更新与回滚见[部署文档](docs/deployment.md)。

## 📚 开发文档

- **[v0.2.0 发布说明](docs/releases/v0.2.0.md)**：纯零 Key MCP 升级要点、HRouter 首轮真实公开实测与升级边界。
- **[本地 MCP 接入与操作指南](apps/mcp-server/SKILL.md)**：46 个 MCP 工具完整调用顺序、跨客户平台并发租约与人工审批红线。
- **[操作手册](docs/user-guide.md)**：**23 个章节、22 张真实界面截图**（同源生成在线帮助中心与 A4 PDF）。
- **[架构与数据边界](docs/architecture.md)**：纯 MCP 零 Key 优先、单管理员客户隔离、服务分工与证据边界。
- **[能力矩阵](docs/capability-matrix.md)**：全模块已实现能力与验证边界总览。
- **[指标口径](docs/visibility-measurement-v2.md)**：V2 分母、汇总、`agent_browser` / `mcp_agent` 契约与配对比较条件。
- **[多 Agent 协作平台设计](docs/multi-agent-platform-design.md)**：P0–P6 蓝图、ACP/MCP 网关、T2 隔离、知识库 Vault、评论与自动复测闭环。
- **[供应商适配](docs/search-provider-adapters.md)** · **[内容运营](docs/content-operations.md)**：可选云端联网 API 协议、知识版本与人工发布门禁。
- **[部署](docs/deployment.md) · [运维](docs/operations.md)**：服务器安装、恢复与排障。
- **[贡献指南](CONTRIBUTING.md)**：贡献与验证要求。

提交修改前运行：

```bash
corepack pnpm check-types
corepack pnpm test
corepack pnpm build
corepack pnpm lint
corepack pnpm license-check
```

## 📄 开源协议与商业使用

项目自有源码采用 [AGPL-3.0-only](LICENSE.md)，允许依协议使用、修改、部署和商业使用。企业内部业务、客户服务和收费服务本身不会产生购买额外软件许可证的要求。

修改版通过网络与用户交互时，应按 AGPL 第 13 条向这些用户显著提供对应源码的免费获取方式。分发时也需履行适用条款；具体义务以许可证全文为准。第三方代码保留原许可，详见 [NOTICE](NOTICE) 与[第三方声明](THIRD_PARTY_NOTICES.md)。

开源不等于公开客户数据、账号、密钥、数据库和原始采集证据。服务器、存储和第三方 API 费用由使用者承担。

## 🤝 体验与技术服务

官方体验环境采用人工开通方式，不在公开文档中提供登录地址。请说明团队、用途和希望体验的流程，通过 **[honest.tai@outlook.com](mailto:honest.tai@outlook.com?subject=ZZ%20Geo%20申请体验账号)** 私下申请账号。

部署、培训、维护、定制开发及赞助合作也可联系同一邮箱。服务是可选项，不是使用开源功能的前置条件；范围、周期和费用另行约定。

## 🧰 更多项目

<table>
<tr>
<td width="50%" valign="top">

### [HRouter Desktop](https://github.com/honestTai/HRouter-Desktop)
**少配置，多写代码。**

本地优先的桌面工作台，管理 AI 编程 Agent 的供应商、密钥、配置档与模型路由。

[下载 macOS / Windows →](https://github.com/honestTai/HRouter-Desktop/releases/latest)

</td>
<td width="50%" valign="top">

### [SeeHTML AI](https://github.com/honestTai/seehtml-ai)
**一个想法 → HTML → 演示文稿或视频。**

在本地工作区用 AI 创建并打磨 HTML，预览后导出 PPTX、图片或 MP4。

[了解创作流程 →](https://github.com/honestTai/seehtml-ai)

</td>
</tr>
<tr>
<td width="50%" valign="top">

### [Rent Project](https://github.com/honestTai/rent-project)
**从租赁订单到履约交付。**

商品、订单、电子合同、分期账单与运营管理。

[查看图文导览 →](https://github.com/honestTai/rent-project/blob/main/docs/SHOWCASE.md)

</td>
<td width="50%" valign="top">

### [motion-library](https://github.com/honestTai/motion-library)
**给视频开发用的动效库。**

152 张配方卡、209 条样片、Remotion 源码和 agent skill。

[浏览动效库 →](https://github.com/honestTai/motion-library)

</td>
</tr>
</table>

| 仓库 | 作用 | 类型 |
| :--- | :--- | :--- |
| [**hrouter-market-pulse**](https://github.com/honestTai/hrouter-market-pulse) | A 股、港股、美股的市场研究工作台与 Codex 插件。 | 项目 |
| [**hrouter-canvas**](https://github.com/honestTai/hrouter-canvas) | 面向编程 Agent 的无限画布生图。 | 项目 |
| [**tauri-markdown-reader**](https://github.com/honestTai/tauri-markdown-reader) | 阅读、搜索、编辑本地 Markdown，并导出 Word 或 PDF。 | 项目 |

[全部公开仓库 →](https://github.com/honestTai)

---

<div align="center">

Made by **[honestTai](https://github.com/honestTai)** · [HRouter](https://hrouter.net/) · [更多项目](https://github.com/honestTai)

**觉得有用，欢迎 Star；有想法，欢迎到 Issues 交流。**

</div>

## 📈 项目动态

当前 Star / Fork 数量与留存事件历史，计划每日更新。

<a href="https://www.star-history.com/#honestTai/geo-console&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=honestTai/geo-console&type=Date&theme=dark">
    <img src="https://api.star-history.com/svg?repos=honestTai/geo-console&type=Date" alt="geo-console 的 Star 历史">
  </picture>
</a>

[每日实测趋势](https://raw.githubusercontent.com/honestTai/honestTai/main/assets/metrics/geo-console-daily.svg) · [数据口径](https://github.com/honestTai/honestTai/blob/main/data/METHODOLOGY.zh-CN.md)

<sub>历史曲线仅重建当前仍保留的 Star 与可见 Fork，并非过去每日净总量。每日实测总量自 2026-10-06 开始，不伪造回填。</sub>
