<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero.zh-CN.svg">
  <img src="docs/assets/hero.zh-CN-light.svg" alt="ZZ Geo">
</picture>

### 给品牌团队与 GEO 机构用的证据工作台 & 多 Agent 协作平台

**品牌有没有出现在 AI 回答里？先采样留证，用受控多 Agent 与结构化知识库协作整改，再同配置复测。**

[![License](https://img.shields.io/badge/license-AGPL--3.0--only-blue?style=flat-square)](LICENSE.md)
[![Node](https://img.shields.io/badge/Node.js-24-339933?style=flat-square)](#本地源码开发)
[![pnpm](https://img.shields.io/badge/pnpm-11-F69220?style=flat-square)](#本地源码开发)
[![搜索供应商](https://img.shields.io/badge/%E6%90%9C%E7%B4%A2%E4%BE%9B%E5%BA%94%E5%95%86-5-orange?style=flat-square)](docs/search-provider-adapters.md)
[![操作手册](https://img.shields.io/badge/%E6%93%8D%E4%BD%9C%E6%89%8B%E5%86%8C-23%20%E7%AB%A0-lightgrey?style=flat-square)](docs/user-guide.md)
[![自行部署](https://img.shields.io/badge/%E9%83%A8%E7%BD%B2-Docker%20%C2%B7%20%E8%87%AA%E8%A1%8C%E9%83%A8%E7%BD%B2-2496ED?style=flat-square)](docs/docker-quickstart.md)

**[快速开始](#-快速开始) · [核心能力](#-核心能力) · [多 Agent 平台](#-多-agent-协作平台) · [开发文档](#-开发文档)**

[English](README.md) · **简体中文**

</div>

> 云端采样来自供应商联网 API，**不等同于消费端 App 的实际回答**；本机浏览器采样采用独立口径（`geo.browser-capture.v1`），**永不混入正式 API 基线**。同配置复测用于配对比较，**不单独证明因果效果**，不保证收录或排名。

## ❤️ 赞助商

| 赞助商 | 简介 |
| :--- | :--- |
| [![HRouter](landing/assets/hrouter-sponsor.svg)](https://hrouter.net/) | **[HRouter](https://hrouter.net/)**：面向开发者的 AI 编程模型按量计费网关 —— 一把 API Key 直连 **Claude、OpenAI Codex / GPT、Google Gemini、DeepSeek**，零月费订阅，提供 [模型价格与 24h 实时状态](https://hrouter.net/models/)，一键接入 [Claude Code](https://hrouter.net/docs/claude-code/)、[Codex CLI](https://hrouter.net/docs/codex/)、[Gemini CLI](https://hrouter.net/docs/gemini-cli/) 与 [DeepSeek](https://hrouter.net/docs/deepseek/)。 |

## ✨ 为什么用它

**🔎 证据优先。** 回答原文、冻结配置、来源、审批与报告快照都可回查。失败、未知和缺失**不会用合成数据补齐**。

**🔁 完整闭环。** 客户研究、采样、官网审计、整改、内容审核到同配置复测，都在同一套工作台里，每次优化都能回到具体问题。

**🏠 自己运行。** AGPL-3.0-only，自行部署。客户数据、密钥和数据库都留在你的基础设施里。

## 🧭 从问题到证据

```mermaid
flowchart LR
    A[客户资料与问题确认] --> B[联网 API 采样]
    B --> C[回答证据与指标]
    C --> D[官网审计与差距诊断]
    D --> E[整改与文章草稿]
    E --> F[质检和人工审核]
    F --> G[人工发布与回执]
    G --> H[同配置复测与报告]
```

## 🖼️ 界面预览

| 本地 MCP 接入中心 | 审批中心 |
| :--- | :--- |
| ![本地 MCP 接入中心](landing/help/assets/current/mcp-connect.jpg) | ![审批中心](landing/help/assets/current/agent-platform.jpg) |
| **结构化知识库 Vault** | **客户看板大厅** |
| ![结构化知识库 Vault](landing/help/assets/current/agent-vault.jpg) | ![客户看板大厅](landing/help/assets/current/customers.jpg) |

图片来自 2026-12-04 实际系统界面，业务数据已脱敏，空状态如实保留，不构成客户效果证明。完整 23 章页面说明见[图文操作手册](docs/user-guide.md)。

## 🧩 核心能力

| 能力 | 工作方式 |
| :--- | :--- |
| 本地全链路 MCP（`@geo/mcp-server`） | 提供 39 个标准 MCP 2025-03-26 stdio 工具与内置 `SKILL.md`（`corepack pnpm geo mcp-config` 一键导出配置），供 Claude Code / Cursor / Codex / Antigravity 直接完成建档、范围确认、采集、审计、诊断、知识库、文章发布、报告与 P4–P6 扩展；刻意不暴露高风险自批工具 |
| 极致只读 Dashboard | 顶栏收敛为「客户看板（6 视图）」与「系统与接入（审批中心 / MCP 接入 / 密钥与模型 / 运行与审计日志）」2 空间 10 视图，支持 840px–1440px+ 桌面端多断点自适应，聚焦看数、查证据/报告、人工审批与填密钥 |
| 单管理员鉴权与客户隔离 | 彻底移除多租户与重型 RBAC/成员管理：本机零配置单管理员免登，远端单口令或 `GEO_API_TOKEN` 鉴权，全部数据与证据文件严格按客户 `project_id` 隔离并保留封档只读/逻辑删除保护 |
| 多平台 V2 采样 | DeepSeek、Kimi、豆包火山方舟、通义千问 DashScope、元宝搜索源 + 混元合成，原子冻结 V2 契约 |
| 证据与语义指标 | 回答原文只追加留档，区分浏览来源与最终引用（`isCitation=true`），支持语义人工审核与按需全文解读 |
| 官网审计与整改 | 保留网页源文件、受控截图和审计报告，强制执行技术审计重跑与客户官网抓取双轨验收 |
| 内容运营与复测报告 | 客户知识不可变修订、自适应文章版本、独立内容审核与质量门禁、人工发布回执、逐字段同配置复测与冻结报告快照（HTML / 中文 PDF / Word / CSV / 归因） |
| 多 Agent 协作平台（P1–P6） | 可插拔 CLI Agent（ACP / `cli-exec` / 内置 CLI）、本地 Runner 与 T2 隔离、总控 Mission 计划确认、Obsidian 式三层知识库 Vault、独立浏览器采样（`geo.browser-capture.v1`）、评论回复闭环与发布后自动复测 |

元宝渠道采用“元宝搜索源 + 混元合成”。同配置复测减少条件差异，但不能单独证明整改的因果效果。

## 🤖 本地 MCP 与多 Agent 协作平台

ZZ Geo 采用 **「本地 Agent + MCP 驱动、界面极简只读 Dashboard + 人工审批」** 架构（迁移 `0032`–`0038`）：

- **开箱即用的本地 stdio MCP（`apps/mcp-server`）**：在仓库根目录运行 `corepack pnpm geo mcp-config` 即可复制标准 JSON 挂载到 Claude Code / Cursor / Codex / Antigravity，零配置直连本机 `127.0.0.1:3010`（远端支持 `GEO_API_TOKEN` 或管理员口令），同时将所有高风险审批权牢牢留在 Dashboard「审批中心」。

ZZ Geo 已完整实现与现有 RBAC V2、客户项目隔离、证据不可变边界和人工审批门禁深度融合的多 Agent 协作平台（P0–P6），并提供「客户工作台 / Agent 协作 / 系统管理」顶栏三空间清爽导航：

- **Agent 无关接入**：通过 **ACP（stdio JSON-RPC）** 或 **`cli-exec`** 接入 Claude Code、Codex CLI、DeepSeek Harness 或自研 CLI Agent；平台不替 Agent 选模型，自报模型与用量均标注未验证。
- **本地 Runner、T2 隔离与受控 MCP 网关**：`@geo/runner` 本机出站长轮询接单，为 T2 任务提供 `0700` 独立目录、宿主密钥剥离及沙箱隔离，仅经本机回环 MCP 代理开放按任务能力最小权限绑定的工具，支持 `(run_id, tool_call_id)` 幂等与预算熔断。
- **Obsidian 式三层知识库 Vault**：服务端 PostgreSQL 为唯一事实源，分 `raw`（只追加原始层）、`wiki`（双链图谱、中英文 GIN 全文检索、三档风险自动/人工审批、一键回滚与失效联动）和 `schema`（仅人工可改），并可同步为本地 `0444` 只读 Obsidian Markdown 镜像。
- **MCP 驱动的 P4–P6 闭环与轻量化可视面板**：
  - **P4 独立浏览器采样（`geo.browser-capture.v1`）**：Agent 通过受控 MCP 配置本机回环 CDP / WebBridge、执行本机无状态运行探针与 `dryRun` 预检，禁传 Cookie/密码、遇验证码诚实停机，绝不混入正式 API 指标。
  - **P5 读者评论闭环**：订阅 GitHub Issues / 公众号 / X / 站内评论，敏感评论自动转人工，技术回复草稿强校验已批公开知识引用与禁因果承诺，须经人工审批后登记回执并自动向 Vault 沉淀 `answered_question` 笔记。
  - **P6 发布后自动复测**：发布工单人工复核为 `verified` 自动发出 `publication.verified` 事件，强制校验回执属于客户官网域名并复用原基线完整 `config` 创建 `retest`，输出带非因果声明的配对观测区间。

完整架构与实现清单见 [多 Agent 协作平台设计文档](docs/multi-agent-platform-design.md) 与 [操作手册第 16–21 章](docs/user-guide.md)。

## 🚀 快速开始

### 1. Docker 一键启动

参考 [Docker 一键启动](docs/docker-quickstart.md)：

```bash
bash docker/quickstart/start.sh
```

Windows：`powershell -ExecutionPolicy Bypass -File docker/quickstart/start.ps1`。首次填写管理员邮箱，脚本生成随机密钥并启动九个服务。

### 2. 配置供应商

登录后先在平台设置配置供应商和 HRouter 模型，再建立客户与问题范围。采集、联网测试和模型调用可能产生费用。

### 3. 采样、整改、复测

确认问题并采样，核对证据与审计结果，人工发布整改内容，再用基线配置复测。

### 本地源码开发

要求 Node.js 24、Corepack、pnpm 11。命令在完整源码根目录执行。推荐 macOS、Linux 或 Windows WSL；PGlite 仅用于本地开发与测试。

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @geo/worker exec playwright install chromium
```

macOS 使用系统钥匙串保存主密钥。Linux/WSL 先提供一个安全保存的 32 字节 Base64 主密钥，并指定**新的独立数据目录**：

```bash
export GEO_DATA_DIR="$PWD/.geo-data"
# 仅首次初始化生成；请安全保存并在后续启动使用同一个值。
export GEO_MASTER_KEY="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))")"
corepack pnpm geo setup
corepack pnpm geo start
```

开发工作台默认在本机 3000 端口（`http://127.0.0.1:3000/app/`），API 在 3010 端口，日志服务在 3020 端口。启动前确认没有指向既有外部数据库的 `DATABASE_URL`；首次使用请保持未设置，使用新建 PGlite。**不要每次重启重新生成主密钥**，否则无法解密已保存的供应商凭据。原生 Windows 下进程调用兼容性有限，建议使用 WSL。

### 启动本地 Runner 与编译 macOS 桌面客户端

- **挂载本地 Runner 执行节点**（先在「Agent 协作 → Agent 与本地 Runner」签发令牌并一键复制启动命令）：

```bash
GEO_API_URL="http://127.0.0.1:3010" \
GEO_RUNNER_TOKEN="<你的Runner令牌>" \
GEO_VAULT_MIRROR_DIR="$HOME/zzgeo-vault-mirror" \
corepack pnpm --filter @geo/runner start
```

- **编译直连本机后端的 macOS 桌面应用（`ZZ Geo.app`）**：

```bash
GEO_DESKTOP_SERVER_ORIGIN="http://127.0.0.1:3010" \
corepack pnpm --filter @geo/desktop exec tauri build --bundles app -c '{"bundle":{"createUpdaterArtifacts":false}}'
```

服务器部署、备份、更新与回滚见[部署文档](docs/deployment.md)。

## 📚 开发文档

- **[操作手册](docs/user-guide.md)**：全新重写 **26 个章节、25 张实际界面截图**（同源生成在线帮助中心与 A4 PDF）。
- **[多 Agent 协作平台设计](docs/multi-agent-platform-design.md)**：P0–P6 完整蓝图、ACP/MCP 网关、T2 隔离、知识库 Vault、浏览器采样、评论与自动复测闭环。
- **[架构与数据边界](docs/architecture.md)**：服务分工、证据与授权边界。
- **[能力矩阵](docs/capability-matrix.md)**：全模块已实现能力与证据边界总览。
- **[指标口径](docs/visibility-measurement-v2.md)**：分母、汇总和比较条件。
- **[供应商适配](docs/search-provider-adapters.md)**：API 与采集协议。
- **[授权内核 V2](docs/rbac-v2.md)** · **[内容运营](docs/content-operations.md)**：权限模型、知识版本与人工发布门禁。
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
