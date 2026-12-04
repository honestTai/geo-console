# GEO Console Project Map

纯 MCP 零 Key 优先 + `agent_browser` 正式批次链路（2026-12-04，迁移 `0039_zero_key_mcp_browser_batches.sql`）：`packages/evidence/src/{schema,semantic}.ts` 与 `packages/core/src/schema.ts` 新增 9 大 AI 网页平台（`browserPlatformIds`、`AGENT_BROWSER_ADAPTER_VERSION = "agent-browser.v1"`）、`captureMode: "agent_browser"` 与 `semantic.modelProvider: "mcp_agent"`，并新增 `browser_platform_policies` 表；`apps/worker/src/zero-key-mcp.ts`、`service.ts`、`measurement.ts`、`agent.ts`（`submitExternalAgentDraft`）与 `report-snapshots.ts` 实现零 Key 浏览器正式批次、跨客户按平台全局并发/间隔/日上限租约协调、不可变网页证据与原子语义判定写回、浏览器官网审计写回及无 HRouter 报告工作流推进；`apps/mcp-server` 升级至 46 个工具；Web Dashboard（`McpConnect.tsx`、`Settings.tsx`、`Monitoring.tsx`、`Evidence.tsx`、`Report.tsx`）切为零 Key 优先，云端密钥与 HRouter 降级为可选高级项。

单管理员 + 本地 MCP + 只读 Dashboard（2026-12-04，迁移 `0038_single_admin_dashboard_mcp.sql`）：彻底移除 RBAC 角色/权限管理与多成员管理（删除 `apps/worker/src/{rbac,member-access,authorization/configuration}.ts`、`/api/rbac/*`、`/api/users*` 及前端 `RbacManagement/AuthorizationConfiguration/Members/CustomerManagement/Onboarding/ScopeEditor/Workbench/KnowledgeBase`）；保留单工作区管理员（本机免登 / 远端单口令或 `GEO_API_TOKEN`）与 `authorization/resources.ts` 按 `project_id` 的严格客户隔离与封档/逻辑删除写保护。新增 `apps/mcp-server`（`@geo/mcp-server`：现 46 个全链路 stdio JSON-RPC 2.0 工具 + `SKILL.md` + `geo://guide/workflow` 资源，`scripts/geo.ts` 增加 `mcp` / `mcp-config`），后端补充 `/api/mcp/info` 与 4 条 P4–P5 直连写入接口。Web 前端（`DashboardModeContext` + `App.tsx` + `Management.tsx` + `DashboardHubs.tsx` + `McpConnect.tsx`）收敛为「客户看板（6 视图：总览看板/监测与趋势/证据中心/官网与诊断/知识与内容/报告与归因）」+「系统与接入（4 视图：审批中心/MCP 接入/云端密钥（可选）/运行与审计日志）」极致只读 Dashboard，仅保留数据观测、证据报告查阅、人工门禁审批与按需平台密钥设置。

单工作区开源模式（迁移 `0037_single_workspace_no_multitenant.sql`）：移除多租户管理与 `/api/organizations*` 路由。

多 Agent 协作平台（P1–P6）：migration `0032-0036` → `packages/core/src/{agent-platform,kb-vault,browser-capture,comment-workflow,auto-verification}.ts`（Agent 注册/批准/主控、Runner 令牌、事件路由、Mission 确认、业务门禁、任务租约/幂等/熔断、三层知识库 Vault、独立口径浏览器采样 `geo.browser-capture.v1`、读者评论闭环与问答沉淀、发布回执同配置复测配对汇总）→ `apps/worker/src/agent-platform-{service,routes,mcp,mcp-p4p6,vault,extensions}.ts`、`article-quality.ts` 与 `publications.ts`（机构边界 + 客户范围校验、按能力最小权限绑定的 MCP 工具、Vault 引用失效联动、`verified` 发布工单自动发 `publication.verified` 事件）→ `apps/runner`（`@geo/runner`：长轮询接单、续租、`acp-client.ts`、`mcp-stdio-bridge.ts`、`isolation.ts` T2 隔离、`vault-mirror.ts` `0444` 只读镜像、`browser-probe.ts` 本机回环 CDP 探针）→ Web `AgentPlatform{,Missions,Vault,Extensions}.tsx`（`page.agent_platform` 菜单）。`authorization/resources.ts` 注册 `platform_agent`/`agent_runner`/`agent_task`/`agent_event`/`agent_mission`/`agent_gate`/`kb_note`/`comment_thread`/`reply_draft`；`project-lifecycle.ts` 与 `queue-recovery.ts` 接入未结束 `agent_tasks` 检查与过期租约收敛。设计见 `docs/multi-agent-platform-design.md`。

源码跳转：Login/AccountControl → GitHub Release `v0.2.0`（首版 `v0.1.0`，未来版本需同步），官网/README → GitHub 仓库与 Releases/latest；Web.Caddyfile 将旧 source 路径 302 至 GitHub。完整性校验仍使用本地源码归档，GitHub Release 上传版本 ZIP/校验文件（`zzgeo-v0.2.0.zip` + `.sha256`），见 `docs/releases/v0.2.0.md`。

搜索入口：`build-public-docs.mjs` → `build-discovery.mjs` → robots/sitemap/llms.txt/full/Markdown 与三页 canonical/JSON-LD；`check-discovery.mjs` 校验。`docker/caddy/Web.Caddyfile` 管理别名重定向、Markdown MIME、非搜索页面 noindex 与静态 404；见 `docs/search-discovery.md`。不要把体验地址、业务证据或虚构指标放入公开 AI 说明。

官网 Demo：独立 `apps/web/preview.html` + `src/preview/` 复用 Shell/Page/ThemeProvider/antd，`vite.preview.config.ts` 构建到 `landing/interactive/`，正式入口不导入 Demo。20 个菜单在内存中模拟 CRUD/状态/导出，不调用 API，CSP 禁止 connect，嵌入 iframe 不授予 same-origin。公开业务数据仍禁止 mock。Docker 自构建入口位于 `docker/quickstart/`，与维护者制品升级分开，见 `docs/docker-quickstart.md`。

完整开源：`scripts/export-source.mjs`（含 `README.zh-CN.md` 与 `apps/mcp-server`）→ 完整源码目录 → `package-source.py` → `landing/source/` ZIP/哈希。AGPL-3.0-only 覆盖项目自有代码，第三方保留原许可；所有 Web/API/Workers/MCP Server/Runner/packages/桌面及 migration 开放，不再有社区展示层白名单或私有核心。`Login.tsx` 的登录/账号区指向当前版本 GitHub Release（`v0.2.0`）。官网移除在线体验链接，改邮件申请，赞助与公开实测标的为 HRouter。`public-guide-data.mjs` 是当前 23 章帮助内容源，`build-public-docs.mjs` 生成 HTML/Markdown 并以同一 HTML 渲染 PDF；22 张实景截图位于 `help/assets/current/`。源码包不含 Git、运行环境数据或账号信息，详见 `docs/public-distribution.md`。

品牌等待：`ui/BrandLoading.tsx/css` 提供 Z 描绘标记和字标，ThemeProvider 通过 ConfigProvider 统一 Spin/Table/Button/Select 指示器；App、ViewBoundary、趋势/设置/归因/证据/文章详情消费同一展示件。保留 Page 延迟、具体业务状态和错误重试，见 docs/ui-refinement.md。

全工作台参考布局：Shell(256/64/48 尺寸及顶栏导航) → Page(唯一 H1/操作) → shared primitives/theme(表格/空态/表单/统计)；Remediation 用 TaskManagementLayout 做主列表、已完成折叠、统计和运行区，任务详情复用 TaskItem 抽屉。无新增后端/迁移/队列行为，运行状态不能推断 Worker 在线。布局验证见 docs/content-operations.md。

内容运营：migration 0028-0031 → `article-quality.ts/articles.ts`（版本、质检、审核和导出）、`customer-knowledge.ts`（资料版本与批准）、`publications.ts`（人工渠道、工单与回执）、`project-operations.ts`（权限内待办/业务反馈）。`content-routes.ts` 由已授权的 API dispatcher 调用；新增资源登记在 authorization/resources。`semantic-runtime.ts` 独立一槽执行 article_quality；`queue-recovery.ts` 收尾耗尽租约。Web 对应 ArticleQuality、CustomerKnowledge、Publications、OperationsOverview；App/lazy-views/workspace-views 装配，theme/Shell 为用户指定浅色蓝色。事实边界、恢复和测试见 `docs/content-operations.md`。

客户生命周期：`project-lifecycle.ts`（锁定、重授权、任务检查、封档/逻辑删除）→ `project-state.ts` + authorization HTTP/artifact/execution → migration 0027 数据库写保护；CustomerManagement/ProjectLifecycleDialog 管理筛选和二次确认，access 的 ProjectReadOnlyContext 控制工作台动作。新项目子表须补充写保护映射。实现与回滚边界见 `docs/customer-management.md`。

界面与文案：Page.css 统一提示上下间距，primitives Pagination 管理页码/每页条数，Articles.css 管理抽屉列宽和证据长文本；文案审阅范围见 `docs/ui-refinement.md`。Agent v9 增加自然行文要求，生成内容仍绑定原证据与审核流程。

自适应文章事实源：`agent.ts ARTICLE_WRITING_GUIDANCE` 与提交边界 → `evidence/publication.ts contentStrategy` → `PublicationPlan` 编辑/预览 → `report-reader/report-word-reader`。按实际问题决定形式与篇幅，不设统一长文门槛；旧 JSON 缺字段只披露，不回填。沿用 0026 的 JSON 列。

客户解释链：`metrics/communication.ts` → Web `MetricLabel/MeasurementExplanation`、worker `report.ts/report-reader.ts/report-word-reader.ts`；`report-followup.ts` 保留任务与冻结配对对比。`report-evidence.ts` + `website-evidence.getEvidenceReference` 负责全文附录与准确历史定位。`evidence/publication.ts` → agent/articles + migration 0026 → `PublicationPlan/Articles` → report-snapshots。先读 `docs/reader-report-workflow.md`；解释不得写回正式指标，来源不等于引用、份额不等于市场份额。

Agent 的 `read_project_context` 通过 `agent-measurement-context.ts` 提供运行绑定的 metricSnapshot、frozenBatchConfig 和 readerGuide；问题校验使用冻结问题，不能拿当前资料或最新解析覆盖运行绑定版本。

机构客户目录：`core/access.ts` + migration 0025 注册 `page.customers`；Web `ui/workspace-views.ts` 维护页面/图标/项目页权限注册，`lazy-views.tsx` 按需加载 `CustomerManagement`；App/Management 只装配，CreateProject 是客户首页与客户管理共用的建档弹窗，ProjectProfileEditor 接受列表摘要。列表/新建/编辑继续复用 service/project-profile 和原有授权边界，0027 增加封档/逻辑删除，不支持跨机构转移。验收与发布见 `docs/customer-management.md`。

客户/官网/额度链：`project-profile.ts` + migration 0024 → `ProjectProfileEditor` / Onboarding / Overview；`capture-progress.ts` → cloud-runner/service → Monitoring；`crawler.ts` → `website-discovery.ts`（XML 类型、嵌套、限额）、`public-http.ts`（DNS 固定与压缩上限）、`website-screenshot.ts`（受控浏览器）、`website-report.ts` / `report-branding.ts`（审计与最终报告）。`website-evidence.ts` + authorization/resources → WebsiteEvidenceViewer / AuditEvidenceDrawer，让历史审计/快照引用可打开且跨项目不可读。操作与兼容说明见 `docs/website-audit-and-capture-recovery.md`。

完整回答辅助解读：evidence `answer-analysis.ts` → worker `answer-analysis-model.ts` / `answer-analysis.ts` → Semantic Worker 独立槽 → Web `AnswerAnalysis` / `ui/answer-analysis` / `useAnswerAnalysis`（EvidenceDetail 装配）。Core migration 0023 保存独立运行/尝试及授权，GET 不调用模型，POST 固定异步身份。与 measurement/metrics 解耦，不改正式排名。`tools/answer-analysis-eval` 是可选 Python 离线标注评测；详情见 `docs/answer-analysis.md`。

## 工具链

- Node.js `24.x`，根 `packageManager` 固定 pnpm 11；所有命令使用 `corepack pnpm`。
- Turborepo 编排 build/check-types/test；Biome 负责 TS/CSS lint 与格式。
- `scripts/check-skill-drift.mjs` 根据重大变更的任务文件推导影响面，检查对应 docs/skill reference 是否同步。
- 本机默认 PGlite；存在 `DATABASE_URL` 时切换 PostgreSQL。
- 本机对象写入 `GEO_DATA_DIR/artifacts`；`GEO_OBJECT_STORE=s3` 时使用 S3 兼容存储。

## 运行拓扑

```text
Browser -> Caddy -> static landing (/)
                 -> static help + PDF (/help/)
                 -> React Web (/app/)
                 -> API (apps/worker/src/index.ts) -> PGlite/PostgreSQL
                                                  -> local/S3 artifacts
API/Workers -> Log Service -> structured service_logs
Capture Worker -> frozen provider adapter -> raw response + QueryCapture v2
Agent Worker   -> background HRouter Agent / browser fallback -> pending structured draft -> human approval
Report Worker  -> immutable snapshot -> Playwright PDF -> artifact store
Tauri WebView  -> local Pi Agent -> controlled Responses relay + business-tool RPC -> API
```

Tauri 2 桌面客户端加载同一个工作台构建，是所有角色的正式客户端；浏览器保留同步调试。交互式工作台 Agent 在 WebView 内运行 `pi-agent-core`，每个桌面会话独立执行；模型流通过 Tauri Channel 访问服务端受控 Responses 代理，工具通过服务端 RPC 复用现有业务 service。页面导航、API 策略、会话、证据和审批仍以服务器为事实源，HRouter Key、数据库和文件不进入客户端。

本机 `corepack pnpm geo start` 启动独立 Log Service、包含四个队列执行器的组合 API 进程和 Vite Web，避免多进程 PGlite 目录争用；Log Service 使用独立本机 PGlite。服务器 PostgreSQL Compose 将 Log/API/四个 Worker/Web/Caddy 分开，只有 Caddy 暴露 80/443。

## 所有者地图

| 关注点 | 首要事实来源 | 主要消费端 |
| --- | --- | --- |
| 数据库接口、迁移执行 | `packages/core/src/database.ts`、`packages/core/migrations/` | 所有 Worker/API |
| 表、枚举、冻结配置 | `packages/core/src/schema.ts` | service、workers、tests |
| Capture 租约 | `packages/core/src/repository.ts` | `cloud-runner.ts` |
| 证据 JSON 契约 | `packages/evidence/src/schema.ts` | adapters、cloud runner、metrics、reports |
| 五平台协议 | `packages/search-providers/src/*.ts` | `apps/worker/src/providers.ts` |
| V2 语义与指标快照 | `packages/evidence/src/semantic.ts`、`apps/worker/src/measurement.ts`、`semantic-runtime.ts`、`0019_visibility_v2.sql` | Semantic Worker、证据中心审核、API、报告 |
| 指标分母与汇总 | `packages/metrics/src/visibility.ts` | batch/report UI |
| HTTP、RBAC、租户隔离、公开分享 | `apps/worker/src/index.ts`、`auth.ts`、`tenancy.ts` | `apps/web/src/api.ts` |
| 动态权限目录与分页 | `apps/worker/src/rbac.ts`、`pagination.ts`、`permissions/authorization_policies/roles` migration | API、Web/Tauri 导航与列表 |
| Web 外壳与页头导航 | `apps/web/src/components/Shell.tsx`、`Page.tsx`、`ui/navigation.tsx` | 全部页面；顶栏客户切换/授权页面下拉，Page 只渲染唯一主标题；原证据/批次/工作台定位不变 |
| 结构化运行日志 | `packages/logging`、`apps/log-service`、`service_logs` migration | API、Capture/Agent/Report Worker、Web 日志中心 |
| 行业问题知识库 | `apps/worker/src/knowledge-base.ts`、`packages/core/src/schema.ts` | onboarding、Web 知识库 |
| 配置导入导出（平台设置/知识库/监测范围） | `apps/worker/src/config-transfer.ts`、`apps/web/src/ui/transfer.tsx`、`apps/web/src/ui/scope-bundle.ts` | Settings、知识库、ScopeEditor |
| 项目、批次、诊断、整改、漂移 | `apps/worker/src/service.ts` | API、Web（整改中心任务/Agent 草稿分面板切换） |
| 官网抓取与审计 | `apps/worker/src/crawler.ts` | onboarding、audit、diagnosis、verification |
| Provider 配置与密钥 | `apps/worker/src/providers.ts`、`packages/core/src/secrets.ts` | Settings、Capture Worker |
| Agent 工具与审批 | `apps/worker/src/agent.ts`、`agent-jobs.ts` | Agent Worker、Web |
| Agent 联网搜索证据 | `apps/worker/src/web-search.ts`（HRouter `web_search` 请求/解析/落库、独立检索并行执行、`WEB_SEARCH_LIMITS` 配额与退化、按模型测试记录、竞品联网核实 `verifyCompetitors`）、`web_search_evidence` 与 `web_search_controls` migration | 工作台会话、`prompt_research/customer_profile` 草稿、建档分析、Settings、证据中心“联网搜索”分区 |
| AI 工作台会话与协调 | `apps/worker/src/workbench.ts`（工具、`propose_questions` 候选与服务端确认写入、服务端兼容回合、长轮询事件快照、协调器、计划步骤状态、快捷指令排序、工具调用 ID 与事件裁剪 `toolEventDetails`）、`desktop-agent.ts`（桌面回合租约、受控 Responses 代理、工具 RPC 与幂等结果）、`agent-jobs.ts`（浏览器兼容回合优先、双 I/O 槽位）、相关 migration | Tauri 本地 Agent、Agent Worker、Web Workbench（本地文本流 + 服务端事件恢复；联网搜索合成 SearchCard 展示检索词与来源链接） |
| 候选问题确认卡 | `apps/web/src/components/ScopeProposalCard.tsx`（可勾选/可编辑表格、竞品确认、知识库同步开关） | Workbench |
| Agent 草稿展示与审批卡 | `apps/web/src/components/AgentDraft.tsx`（按用途分节渲染、`AgentDraftCard`）、`hooks/useEvidenceIndex.ts`（批次报告索引 + 项目联网搜索索引） | Diagnosis、Remediation、Report、Onboarding |
| 优化文章 | `apps/worker/src/articles.ts`、`optimization_articles` 表、`agent.ts optimization_article` purpose | Web Articles、工作台 |
| 报告证据索引与引用 | `apps/worker/src/report.ts buildEvidenceIndex`、`report-snapshots.ts citationMarks`、`docx.ts` | Report/PDF/Word/CSV、Web EvidenceRef |
| 报告快照/PDF/Word/分享 | `apps/worker/src/report-snapshots.ts`、`report.ts`、`docx.ts` | Report Worker、Web |
| 归因 CSV | `apps/worker/src/attribution.ts` | Attribution view |
| 对象存储 | `apps/worker/src/object-store.ts` | captures、snapshots、PDF |
| 工作台 UI | `apps/web/src/`(App.tsx 外壳 + components/ 视图 + ui/primitives + hooks)、`styles.css` | browser |
| 桌面 Agent、原生流与签名更新 | `apps/web/src/desktop-agent.ts`、`apps/desktop/src-tauri`、`apps/web` 更新入口 | macOS/Windows/Linux 用户 |
| 静态官网与帮助中心 | `landing/`、`landing/help/`、`scripts/capture-help-screenshots.mjs` | browser root/help paths; no API/DB access |
| 本机 CLI | `scripts/geo.ts` | setup/start/doctor/backup |
| 本机组合 Worker | `apps/worker/src/local-workers.ts` | 仅 `GEO_LOCAL_COMBINED=true`；生产禁用 |
| 防飘逸检查 | `scripts/check-skill-drift.mjs`、`references/drift-control.md` | 重大功能变更交付 |
| 服务器发布 | `deploy/package.sh`（本地 Linux server artifact + Web dist）、`install.sh`、`geo-console`、`compose.yaml`、`docker/Dockerfile.artifacts`（本地构建）、`docker/Dockerfile`（服务器仅 ADD/COPY） | installer/management command |

## 业务数据流

1. 项目创建后抓取官网证据（最多 40 页、4 路并发，24 小时内重试复用快照），生成画像、竞品和 Prompt 候选；竞品候选以 `pending` 落库后在后台逐个联网核实（结论回写 `competitors.verification`，未通过的在建档页标“待确认”）；人工确认后项目进入 active，确认沿用未变化问题/竞品的 ID，确认时可把新问题回流到行业知识库。成员不知道该监测什么时，可在建档页“后台联网出题”（`prompt_research` 草稿，批准后进入候选列表）或到工作台让 Agent 用 `web_search` 联网研究买家问法；工作台以 `propose_questions` 提交候选，成员在表格里改字、勾选后确认，服务端写入范围并启用项目。
2. 创建批次时读取已批准范围和启用 Provider，将完整配置写入 `experiment_batches.config` 与 hash，并为每个采样创建 capture job。
3. Capture Worker 只按冻结 Provider 契约执行；原始响应先写对象存储，再以唯一 `job_id` 插入 QueryCapture v2，最后完成 job 和批次状态。执行抛错走 `failJob` 并刷新批次；Worker 每分钟清扫租约过期且重试用尽的任务，批次总会收敛。周期监测到期时按当前范围构造配置，可比才复测否则新建基线，失败原因写在计划上。
4. 成功 API Capture 异步进入受限 Semantic Worker，经确定性校验/独立复核或人工审核后生成 V2 MetricSnapshot。GET 只读快照；问题/平台等权、覆盖门槛和配对区间决定正式漂移；报告及其草稿绑定当前快照。V1 计算不再调用。
5. finding 转整改任务；技术类任务重跑官网审计验收，其余任务的发布 URL 必须在客户域名下并重新抓取形成网站快照，再进行相同 baseline config 的 retest。
6. 报告叙述必须包含证据化口碑与 GEO 建议；批准后系统自动排队绑定该 run 的质量检查，质量检查批准通过后自动冻结 payload/hash 并进入 PDF/Word 队列；质检未通过时重试即重新生成叙述。分享链接只存 token hash，支持过期与撤销。
7. 归因 CSV 按 `sourceType + csv` 内容 hash 防重复，和 GEO 指标并列展示，不自动声称因果。

## Web 工作台

`App.tsx` 的组件注册表只负责把服务端 `navigation_key` 映射到真实组件（含 `workbench`、`articles`），并通过 `ui/navigation.tsx` 提供跨视图跳转（证据定位、批次定位 `openBatch`、工作台预填指令）；标签、顺序和可见性来自 `/api/rbac/navigation`。切换业务视图会重新拉取项目，AI 监测页停留期间定期刷新批次列表，工作台拿到 `current_batch_id` 时立即刷新——后台创建的批次不依赖整页刷新。工作台 events 路由在原权限路径上支持最长 25 秒的长轮询并同时返回会话快照；浏览器兼容会话通过它接收模型与工具增量，桌面会话则立即显示本地 Agent 文本流，并用该路由恢复服务端工具事件、最终消息和会话状态。桌面运行时按会话动态加载并在工作台空闲时预载，单客户端可同时保留多个活动会话，不经过 Agent Worker 的双槽队列。AI 监测页内“批次记录/同配置趋势/周期监测/调用成本”用 Segmented 分面板互斥展示（Monitoring.tsx，监测任务活动条与漂移告警保持常驻）。`useAgentRunPolling` 可指定触发轮询的 run 状态（文章页把 `awaiting_approval` 也算进去），建档页在竞品核实 `pending` 期间轮询项目，报告页 PDF 前台等待超时后转入快照轮询。工作台包含业务页面、机构管理、超管机构状态和分层 RBAC 编辑器。运营列表统一分页，运行日志使用不累积全部结果的游标翻页。证据回答使用安全结构化 Markdown；报告使用单一可续跑工作流展示叙述、质检、冻结和文档状态。

图表、KPI 与平台卡只消费真实 API 响应；无批次时使用空状态，视觉 fixture 不得进入 `apps/web/public` 或正式构建。App 只做装配，组件、类型、权限、分页和反馈遵循 frontend reference。用户指定的蓝色浅色主题由 theme/Shell/styles 管理，状态用语义色，次级内容平铺。建档编辑同步以实际范围内容变化为依据，普通项目轮询不清空本地编辑。共享业务规则归所属 package/worker service。

`landing/` 是独立开源官网，部署在根路径；`landing/help/` 是公开帮助中心和同源 PDF，登录页、客户列表与工作台顶栏可打开它；`apps/web` 使用 Vite base `/app/`。公开官网只展示脱敏截图与邮件体验申请，不请求业务 API。帮助截图通过独立浏览器会话从实际界面取证，在公开前遮盖客户身份、业务内容、凭据及长 ID，保留真实空状态；完整源码下载在同源 `/source/`。

API 使用 same-origin Cookie。公开面只有登录、健康检查和带 token 的报告分享；Artifact 需要登录。运行时不按固定角色判断：`authorization_policies` 匹配 HTTP 方法和路径模板，用户有效权限来自机构上限与多角色并集，项目和 Artifact 再校验客户范围，Artifact 另需对应文件功能权限；未登记路由默认拒绝。


## 成员与 RBAC 事实源（2026-09-06）

`auth.ts` 管理账号生命周期/密码/域审计，`member-access.ts` 在事务内校验可授予权限和客户范围，`rbac.ts` 管理角色与机构上限，`0020_membership_rbac.sql` 提供稳定默认角色键与新路由。`Members.tsx`、`hooks/useMemberOptions.ts` 消费服务端可分配选项；`RbacManagement.tsx` 保留跨页角色/客户选择和被机构上限暂停的角色定义。`usePagination.ts` 拒绝过期响应并显示失败，`App.tsx` 刷新身份，`Login.tsx` 提供自己修改密码。排障先看有效权限与机构上限，不按角色显示名称推断权限。参考 `docs/rbac-demo-verification-2026-09-06.md`。

### 授权 V2 路由

- 纯权限/范围/委派算法：`packages/authorization/src/index.ts`。
- HTTP/文件/后台授权：`apps/worker/src/authorization/{index,principal,policies,resources,execution}.ts`；配置与无副作用诊断：`configuration.ts`。不要向旧 permission_routes 或复制角色 if 判断继续扩展。
- 授权管理 UI：`AuthorizationConfiguration.tsx`，由 `RbacManagement.tsx` 装配；成员管理继续在 Members。
- 契约：`0021_authorization_kernel.sql` + `schema.ts`；设计与扩展步骤：`docs/rbac-v2.md`；安全回归：`authorization-kernel.test.ts` 和纯内核测试。

### 全功能审查新增事实源

- 最终回答/实际引用/检索词：search-providers/common.ts responseSearchEvidence/outputText，ADAPTER_VERSION=cloud-search.v2。
- 旧采集合同隔离：worker/capture-contract.ts；影响 getBatch、重解析、审批与报告。
- 错误响应：worker/api-errors.ts；不要回显未知异常消息或把可恢复前置条件写为 500。
- 角色系统边界：0022_tenant_role_boundaries.sql + core/access.ts；默认角色不得包含 system_only。
- 页面按需加载：web/lazy-views.tsx + components/ViewBoundary.tsx；保持桌面/机构工作区同一注册表。
- 全功能真实验收与限制：docs/full-audit-2026-09-06.md。
