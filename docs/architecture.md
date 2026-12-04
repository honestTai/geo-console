# 架构与数据边界

纯 MCP 零 Key 优先 + 浏览器子智能体正式批次链路（2026-12-04，迁移 `0039_zero_key_mcp_browser_batches.sql`）：将运行模式演进为「纯 MCP 零 Key 优先，云端搜索 API 与 HRouter 降级为可选高级项」。`packages/evidence` 与 `packages/core` 新增 9 个 AI 网页端平台标识（`deepseek_web`、`kimi_web`、`doubao_web`、`qwen_web`、`yuanbao_web`、`chatgpt_web`、`perplexity_web`、`claude_web`、`gemini_web`）与 `captureMode: "agent_browser"`（适配器版本 `agent-browser.v1`），在冻结批次契约与 `surfaces` 中与云端 `llm_search_api` 严格互斥，永不混比；`semantic.modelProvider` 新增 `"mcp_agent"` 允许零 HRouter Key 完成 V2 语义测量与报告冻结。新增 `browser_platform_policies` 表及 `apps/worker/src/zero-key-mcp.ts`：实现跨客户按平台的全局并发上限、最小采样间隔与日上限租约协调（`POST /api/agent-platform/browser-batches/claim` / `release`，下发强制 `fresh_isolated_context` 会话隔离与遇验证码诚实停顿策略）、不可变批次浏览器证据写回（`POST /api/batches/:batchId/browser-captures`）、MCP 原子语义判定写回与即时确定性 V2 `MetricSnapshot` 计算（`POST /api/batches/:batchId/semantic-observations`）、浏览器官网 GEO 审计证据写回（`POST /api/projects/:projectId/audit/agent-submit`），以及 `agent.ts` 的零 Key 结构化草稿提交（`POST /api/projects/:projectId/agent-runs/submit-draft`，始终以 `awaiting_approval` 入 Dashboard「审批中心」，永不自批）。`apps/mcp-server` 扩展至 46 个工具；`report-snapshots.ts` 在未配置 HRouter 时返回 `awaiting_mcp_narrative` / `awaiting_mcp_quality` 并支持本地零 Key 冻结与 HTML/PDF/Word 渲染。

单管理员 + 本地 MCP + 只读 Dashboard 架构（2026-12-04，迁移 `0038_single_admin_dashboard_mcp.sql`）：彻底移除重型 RBAC 角色/权限管理与多成员管理（删除 `rbac.ts`、`member-access.ts`、`authorization/configuration.ts`、`/api/rbac/*`、`/api/users*`、`RbacManagement`、`Members`、`Onboarding`、`Workbench`、`CustomerManagement`、`KnowledgeBase` 等重配置页），收敛为「单工作区管理员（本机免登 / 远端单口令或 `GEO_API_TOKEN`）+ 客户项目 `project_id` 严格隔离」模型。新增独立本地 stdio MCP Server（`apps/mcp-server`，`@geo/mcp-server`，现 46 个全链路工具 + 内置 `SKILL.md` + `corepack pnpm geo mcp` / `mcp-config`），供 Claude Code / Cursor / Codex / Antigravity 直接完成建档、范围确认、采集、审计、诊断整改、知识库/Vault、文章发布、报告归因与 P4–P6 扩展（并补充 4 条 P4–P5 直连 HTTP 策略及 `/api/mcp/info`）；MCP 刻意不暴露高风险自批工具。Web/桌面端重构为极致只读 Dashboard（`DashboardModeContext`）：顶栏收敛为「客户看板 / 系统与接入」2 空间共 10 视图（客户看板 6 视图：总览看板 / 监测与趋势 / 证据中心 / 官网与诊断 / 知识与内容 / 报告与归因；系统与接入 4 视图：审批中心 / MCP 接入 / 密钥与模型（可选） / 运行与审计日志），界面仅保留看数、查证据/报告、人工审批门禁与按需填写云端密钥。

单工作区开源模式（迁移 `0037_single_workspace_no_multitenant.sql`）：开源版移除多租户管理页面（`OrganizationManagement.tsx`）、多租户接口（`/api/organizations*`）、登录页机构 ID 及“机构授权上限”配置，保留默认单工作区 `'default'` 作为底层兼容锚点。

多 Agent 协作平台（P1–P6 全量闭环，迁移 `0032-0036`）：新增机构级 Agent 注册与不可变版本（`agents/agent_versions/org_agent_settings`）、本地设备令牌（`runners`，仅存 SHA-256）、统一事件收件箱与只追加路由规则（`event_inbox/routing_rules`）、总控指令与只追加计划版本（`missions/mission_versions`，须人工确认才派发子任务）、业务门禁与不可变裁决记录（`agent_gates/decision_records`）、带租约与单任务熔断预算的任务/运行记录（`agent_tasks/agent_task_runs`）、按 `(run_id, tool_call_id)` 幂等的工具调用与草案产出表（`agent_task_tool_calls/agent_task_artifacts`）、Obsidian 式结构化知识库 Vault（`kb_schema_versions/kb_notes/kb_note_revisions/kb_note_reviews/kb_links`）、独立口径本机浏览器采样（`browser_capture_profiles/browser_captures`，`geo.browser-capture.v1`、`consumer_app_equivalent=false`，绝不混入正式 API `experiment_batches/query_captures/metric_snapshots`）、读者评论闭环（`comment_sources/comment_threads/comment_messages/reply_drafts/reply_receipts`）与发布后自动复测验证（`verification_policies/publication_verifications`）。Vault 以服务端 PostgreSQL 为唯一事实源：原始层 `raw` 只追加不可改；维护层 `wiki` 执行父修订防冲突与三档风险裁定（对外事实须人工批准才置 `usable_for_public=true`）；笔记修改/撤回/过期使下游文稿、回复草稿与 `article_quality` 自动标记失效。P4–P6 采用类 `douyin-video-mcp` 的受控 MCP 工具配置与 `dryRun` 预检机制（`agent-platform-mcp-p4p6.ts`、`agent-platform-extensions.ts`）：`capture.browser` 仅限本机回环 CDP/WebBridge、禁传任何 Cookie/密码且遇验证码诚实记录 `captcha_required` 停机；`reply.comment` 同步去重评论、敏感评论自动转人工门禁、对外回复草稿强校验公开有效引用与禁因果承诺，须经人工批准后才可登记回执并自动沉淀 `answered_question` 进 Vault；`publications.ts` 在发布工单人工复核（`verified`）时发出 `publication.verified` 事件，`verify.*` 核验回执属于客户官网域名后通过 `createBatch(kind='retest')` 逐字段复用原基线 `config` 创建复测并同步 `measurement_drift_observations` 非因果配对区间。本地 `@geo/runner` 额外提供本机回环 CDP `/json/version` 无状态探针（`browser-probe.ts`）与 `0444` 只读 Obsidian 镜像（`vault-mirror.ts`）；Web “Agent 总控台”（`AgentPlatform*.tsx`）承载门禁、Mission、Vault 及浏览器采样/读者评论/自动复测轻量化可视面板。设计见 `docs/multi-agent-platform-design.md`。

v0.2.0（首版 v0.1.0）源码与版本下载统一到 GitHub。Login/AccountControl 指向对应 Release（当前 `v0.2.0`），并在新标签打开；官网、许可页与 README 指向仓库/Releases。Web Caddy 将旧 source 路径重定向，不再直接返回站内 ZIP；业务接口与权限不变。

官网搜索与 AI 资料入口由 `scripts/build-discovery.mjs` 生成，与帮助内容源联动；JSON-LD 只描述实际公开产品，不含虚构评分或价格。Web Caddy 仅业务 SPA 使用首页回退，公开静态缺失资源返回 404。详见 `docs/search-discovery.md`，业务 API/证据/权限保持不变。

2026-09-09 官网交互更新：独立 React Demo 复用 AppShell、Page 与主题，通过独立 Vite 构建输出，不进入正式应用入口。所有菜单只操作内存模拟记录，不调用数据库、Provider 或业务 API。iframe opaque origin + CSP connect-src none，静态 interactive 路径允许 CORS 载入资源；无新增业务授权。客户自行部署使用独立 Docker quickstart Compose，详见 `docs/docker-quickstart.md`。

完整开源发行（2026-09-09 起，2026-12-04 升级 v0.2.0 零 Key 纯 MCP 架构与 23 章实景手册）：项目自有代码采用 AGPL-3.0-only，所有 Web/API/Worker/MCP Server/Runner/package/桌面源码与 migration 同时开放。`scripts/export-source.mjs` 导出干净完整源码，`package-source.py` 生成带哈希的 ZIP，随 GitHub Release（`zzgeo-v0.2.0.zip`）与内部校验路径发布，Login/AccountControl 指向当前版本 Release。官网与帮助不公开体验地址，采用邮件申请账号。`public-guide-data.mjs` 是当前 23 章帮助内容源，生成 HTML/Markdown 并以同一 HTML 渲染 PDF，22 张实景截图（含 HRouter 公开实测界面）位于 `landing/help/assets/current/`。业务接口、队列和证据语义见 `docs/public-distribution.md`。

前端等待展示由 `ui/BrandLoading` 与 ThemeProvider 的 antd 配置统一：完整品牌字标覆盖应用和内容占位，紧凑 Z 标记覆盖 Spin/Table/Button/Select。Page 延迟与数据挂载保持，业务任务的实际进度/失败/权限仍由原服务和视图负责，未改变 API、队列或数据库契约。交互与无障碍规范见 `docs/ui-refinement.md`。

全工作台视觉布局统一由 Shell/Page/theme/primitives 管理：256px 白侧栏、64px 顶栏、48px 桌面留白、30px H1，客户和页面切换在顶栏。TaskManagementLayout 是 Remediation 的展示组件，任务列表和详情抽屉继续调用原接口；运行摘要使用现有 AgentRun 分页，不新增 Worker 心跳、全局队列或回收站契约。此次布局重排不改变原始证据和后台流程。

内容运营新增：`content-routes.ts` → `article-quality.ts/articles.ts`、`customer-knowledge.ts`、`publications.ts`、`project-operations.ts`。0028-0031 保存文章不可变版本、质检与审核历史、客户知识版本、人工发布渠道/工单/回执。Semantic Worker 增加独立一槽文章质检，无新部署服务。前端通过原有 React/antd、动态权限导航和白色侧栏/蓝色主题提供文章、资料与发布工作台。当前仅人工发布，不保存第三方登录凭据、不执行外部发文。详见 `docs/content-operations.md`。

客户生命周期由 `project-lifecycle.ts` 事务处理，`project-state.ts` 接入 HTTP/文件/后台授权。0027 增加封档时间、逻辑删除时间及数据库写保护；封档后只读，删除后所有项目访问入口关闭，证据行与对象继续保留。状态切换前确认没有未结束任务，并停用周期计划；详细并发与发布约束见 `docs/customer-management.md`。Web 通过项目只读上下文控制动作，机构设置仍使用机构权限。

文章交付结构与正文写法分离：Agent 绑定实际建议/问题/证据，按发布位置选择自由形式，并在 `publicationPlan.contentStrategy` 保存形式理由与篇幅依据；不再强制采购者、固定字数或两段大纲。Web/PDF/Word 共用该冻结计划，旧内容不回填。新提交必填策略，历史 schema 兼容；没有新增模型调用、服务或 migration。见 `docs/reader-report-workflow.md`。

客户可读闭环：共享 `metrics/communication` → Web `MetricLabel/MeasurementExplanation` 和 `report-reader/report-word-reader`，只解释冻结指标，不改变正式计算。`report-evidence` 补齐同客户历史引用后冻结；v4 新模板可跳转全文，旧对象不改。`evidence-reference` 仅定位元数据。`evidence/publication` → Agent 内容分类 → article 行锁编辑 → 冻结文章计划，0026 为可空字段加法。见 `docs/reader-report-workflow.md`。

机构客户管理：`ui/workspace-views.ts` 注册 `customers` → `CustomerManagement`（按需加载），在机构工作区与客户工作台共用同一页面；列表复用 `/api/projects` 的机构/成员范围过滤，创建和编辑复用 `CreateProject` / `ProjectProfileEditor`。migration 0025 增加 `page.customers` 菜单及列表读取策略，不授权监测/证据详情或写操作；详见 `docs/customer-management.md`。

官网选填与可追溯审计：`project-profile` 仅更新客户现值；migration 0024 允许空官网/域名，批次与报告继续冻结身份。`capture-progress` 对明确额度错误做批次/平台内任务收尾，不改 Capture；API 返回下个采样窗口和任务进度，语义队列不再影响采集状态。`crawler` → `website-discovery` / `public-http` → `website-screenshot` / `website-report` 保存追加型源文件、截图和报告；人工与 Agent 共用此管线，证据 API 与 artifacts 均校验项目归属。详细安全、恢复和发布边界见 `docs/website-audit-and-capture-recovery.md`。

完整回答辅助解读：证据中心按需 POST → `answer_analysis` job → Semantic Worker 独立 1 槽 → 只追加分析尝试 → GET/原文高亮。正式测量仍保留 2 槽和唯一指标算法；辅助解读不改 Capture、冻结 config 或 MetricSnapshot。Python 仅用于离线标注评测，无新增生产服务。完整契约、0023 migration 和授权见 `docs/answer-analysis.md`。

## 运行组件

```text
浏览器 -> Caddy HTTPS -> /      完整开源官网与体验申请
                    -> /help/  公开操作手册、脱敏截图与同源 PDF
                    -> /app/  React 工作台
                    -> /api/  API :3010 -> PostgreSQL
                                         -> S3 兼容证据存储
                              Log Service :3020 -> PostgreSQL service_logs
                              Capture Worker -> 五家联网 API
                              Semantic Worker -> 严格原子语义 -> MetricSnapshot V2
桌面 Tauri -> 本地 Pi Agent -> API 受控 Responses 代理 -> HRouter GPT
                         \-> API 业务工具 RPC -> PostgreSQL / Workers
                              Agent Worker   -> 后台草稿、定时报告、浏览器调试回合
                              Report Worker  -> Playwright PDF
```

Tauri 2 桌面客户端是所有用户的正式产品：正式版嵌入 Web 构建，开发版加载本机工作台，并在 WebView 内运行 `pi-agent-core` 交互 Agent。模型请求通过 Tauri Channel 或开发期同源 fetch 流式调用服务端受控 Responses 代理；服务端覆盖模型、系统提示、工具白名单、缓存键和租户范围，HRouter Key 不进入客户端。浏览器入口保留服务端 Agent 作为同步调试兼容。两种入口消费同一动态导航、API 权限、业务数据和分页契约；桌面只保存非敏感 client id，会话 transcript、证据、审批和业务状态仍在服务器。桌面更新包使用 GEO 独立 minisign 密钥签名，客户端内置公钥并从 HTTPS 更新清单检查、下载和重启安装。

本机使用同一业务代码，但 PGlite 不允许多个进程争用同一目录：API 进程内组合运行 Capture/Agent/Report 队列，独立 Log Service 使用 `${GEO_DATA_DIR}/log-service` 下的单独 PGlite，Web 仍为独立 Vite 进程。生产 PostgreSQL 继续运行八个独立 Compose 服务。

- `landing`：静态官网及 `/help/` 操作手册。交互演示与帮助截图全部标注为演示/脱敏数据，不访问业务 API、不写数据库、不作为指标或证据；帮助页和随 release 发布的 A4 PDF 使用同一份 HTML 内容，截图可由 `scripts/capture-help-screenshots.mjs` 在独立 WebBridge 会话中重新取证。
- `apps/web`：发布在 `/app/` 的客户建档、监测、证据、官网审计、诊断、整改、归因、报告和机构管理工作台。
- `apps/worker/src/index.ts`：机构会话、请求级租户作用域、RBAC、超管机构切换、项目 API、周期调度和审计日志。
- `apps/log-service`：内网结构化运行日志采集、租户查询、CSV 导出、分页与保留期清理；不接收证据正文或凭据。
- `capture-worker.ts`：按数据库租约领取 `capture` 任务，只调用冻结配置中的供应商；执行抛错走 `failJob`（重排或失败并刷新批次），每分钟清扫租约过期且重试用尽的任务。
- `agent-worker.ts`：执行后台 `agent_draft`、定时报告所需草稿和浏览器调试会话的 `agent_session_turn`；桌面 `execution_target='desktop'` 会话不会进入该队列。每 5 秒运行一次工作台协调：自动批准工作台产生的草稿、检查等待批次/Agent/报告；桌面会话只登记待客户端领取的续跑回合，浏览器兼容会话才重新入队。
- `report-worker.ts`：在已批准 Agent 报告叙述与质量检查后领取 `report_document` 任务，以冻结快照生成 PDF 与 Word 后写对象存储。
- `packages/search-providers`：五个平台的真实 API 协议与失败分类。
- `packages/evidence`：`QueryCapture v1/v2` 不可变证据契约。
- `packages/metrics`：品牌匹配后的确定性指标与等权平台汇总。
- `packages/core`：PGlite/PostgreSQL 共用迁移、Schema、租约、信封加密和批次可比性。
- `packages/logging`：跨进程日志类型、脱敏、批量缓冲、内部服务客户端和 Trace ID 关联。

单工作区开源授权链路为：启用权限目录 -> 自定义角色 -> 用户多角色权限并集 -> 全部客户或指定客户范围；历史管理员、分析师和只读字段只用于迁移默认角色，不参与运行时授权。页面导航来自 `permissions`，API、文件、后台动作和逐工具策略来自 `authorization_policies`（`permission_routes` 仅用于迁移），未登记 API（含已移除的 `/api/organizations*` 多租户路由）默认拒绝。系统保留唯一超管账号负责系统级策略与角色配置；所有业务数据与证据文件下载均按客户范围与功能权限双重校验，不再提供多租户切换、封禁或机构授权上限配置。

旧 `consumer_surface` 证据仍可只读查看。新批次只创建 `llm_search_api` v2 证据；两种口径不会进入同一个冻结批次或趋势比较。每个新批次冻结端点、模型、协议、搜索策略、搜索工具和适配器版本，Capture Worker 只读取该冻结契约；缺少完整契约的历史基线不能用于新复测。

## 工作台信息架构

- 顶栏提供「客户看板 / 系统与接入」2 空间切换器与实时待审批徽标，全站由 `DashboardModeContext` 保障极致只读看数与人工审批边界：
  - **客户看板**：未选客户时展示客户大厅（附 3 步 MCP 接入指引，无新建表单）；进入客户后左侧固定 2 组 6 视图（可见性观测：总览看板 / 监测与趋势 / 证据中心；审计与交付：官网与诊断 / 知识与内容 / 报告与归因），所有创建与配置均通过本地 Agent 调用 `apps/mcp-server` 完成。
  - **系统与接入**：左侧固定 2 组 4 视图（审批与接入：审批中心 / MCP 接入；密钥与运维：密钥与模型 / 运行与审计日志），彻底移除 RBAC 权限配置、成员管理与多租户页面。
- 业务 API 仍由 `authorization_policies` 与 `authorization/resources.ts` 执行未登记路由默认拒绝、客户 `project_id` 归属校验与封档/逻辑删除写保护，单管理员及 `GEO_API_TOKEN` Bearer 令牌可完整调用全部 MCP 工具。
- 所有运营列表使用有界服务端分页或游标分页；报告正文和固定 Provider 目录不是无限列表。
- 工作台前端按视图拆分：`App.tsx` 只做认证/项目/视图装配，`components/` 一视图一文件，共享类型、权限门控、分页与反馈原件分别收敛在 `types.ts`、`access.tsx`、`ui/primitives.tsx`、`hooks/`。UI 使用 antd 6、蓝色主操作、白色侧栏和 zh-CN locale；状态保留语义色，内容区次级分组用小节平铺。规则见 `references/frontend.md`(geo-development skill)。
- 登录页、客户列表和工作台顶栏提供帮助入口，在新标签打开公开 `/help/`。帮助中心按所有已实现页面维护逐按钮说明、禁用条件、证据/审批边界和排障；公开截图必须先替换客户、域名、邮箱、输入值和长 ID，不得携带线上凭据或客户内容。
- 平台设置用本地真实品牌 Logo 的平台导航切换五个平台，每次只渲染当前平台表单；HRouter GPT 配置保持独立。
- 桌面使用固定侧栏；390px 移动端使用可横向滚动的底部图标导航，避免菜单增加后压缩点击目标。
- 总览和监测图表只渲染 API 返回的真实、可比批次数据；没有数据时显示空状态，不内置示例客户或指标。
- 项目数据不是打开客户时的一次性快照：切换业务视图会重新拉取项目，AI 监测页在停留期间定期刷新批次列表并在批次详情状态与列表不一致时同步；工作台会话拿到 `current_batch_id` 时立即刷新，“查看批次”通过 `openBatch` 跳转并选中该批次。Agent、周期监测或其他成员创建的批次因此无需整页刷新即可出现。AI 监测页内“批次记录/同配置趋势/周期监测/调用成本”分面板互斥展示（Segmented 带计数），监测任务活动条与待处理漂移告警在面板外常驻。
- Agent 草稿（诊断、整改规划、内容简报、报告叙述、质检、文章）统一由 `components/AgentDraft.tsx` 按用途分节渲染：首屏只放结论摘要与概览标签（大纲/事实缺口/证据条数），完整草稿收进“查看草稿详情”；证据 ID 显示为 `EvidenceRef` 引用、任务 ID 显示为任务标题、其余 ID 走 `IdChip`，不再按 JSON 键名平铺英文字段或裸 UUID。整改中心内“整改任务 / Agent 草稿”用 Segmented 分面板互斥展示并带计数，有待审批草稿时默认停在草稿面板。
- AI 监测运行面板以批次状态、预期样本数和 `query_captures` 生成真实进度与采集日志；重新运行会创建实际批次，不使用前端动画伪造后台结果。
- 复测报告先显示管理摘要、核心指标和整改前后对比，再进入证据、叙述与导出等详细内容。
- 官网与工作台共用一个 Web 镜像但目录隔离：`/srv` 是官网，本地生成的 Vite dist 位于 `/srv/app`。官网“进入工作台”只导航到 `/app/`。
- 官网展示脱敏实际界面，产品截图支持标签切换，旧演示地址转为体验申请说明；公开页面不连接业务 API，也不暴露托管体验入口。

## 核心流程

1. 抓取客户 Sitemap 及最多 40 个公开同域页面（首页先抓，其余 4 路并发），拒绝私网、Loopback 和非 HTTP(S) 地址；24 小时内已有快照的项目重试建档时直接复用快照，不重新抓取。
2. HRouter GPT 仅根据网页证据生成画像、竞品候选、主题、Persona 和购买问题；无效、与客户相同或重复的候选域名在写库前过滤；竞品候选以 `pending` 落库并在建档请求返回后由后台经 `web_search` 逐个核实域名与行业，建档页轮询到结论；用户确认后项目才启用。
3. 快审固定每平台每题 1 次。正式基线默认 3 次并分布在 0、4、24 小时窗口；重复次数超过 3 时在同一天内平均分布，不会把批次拖到多天以后。
4. 批次冻结客户、竞品、问题、平台、模型、协议、搜索策略、地区、重复次数、时间窗口和适配器版本。
5. Capture Worker 保存回答、来源、Query Fan-out 可见性、原始响应、Request ID、Token、延迟、成本可见性、内容哈希和失败码。
6. 指标由代码确定性计算；HRouter Agent 逐条校验其他模型回答及其来源，并生成口碑正负信号、GEO 优化建议和报告叙述草稿。
7. 人工批准报告叙述后，系统自动排队绑定该版本的 HRouter Agent 质量检查；质量检查人工批准且通过后，自动冻结快照并排队 PDF/Word。质量检查结论为 blocked 时，再次推进会重新生成叙述（新叙述批准后自动绑定新的质检），不会对同一份叙述反复质检；有新叙述在途时旧叙述不再被冻结。诊断、整改、内容与报告草稿都不自动发布或修改客户网站。
8. 验收方式由任务来源决定：技术类结论重跑官网审计（无阻断项才通过，记录 `verified_audit_id`），其余任务发布真实页面后重新抓取验收，发布地址必须在客户官网域名（含子域名）下；“已验收”状态只能由验收动作写入。复测必须复制正式基线完整配置，基线冻结的适配器版本与当前 Worker 不一致时拒绝创建复测。
9. 只有已批准叙述与通过的质量检查才能冻结报告 payload 与 SHA-256；Report Worker 再确定性生成 PDF/Word，另提供 CSV、JSON 和可撤销分享链接。定时批次会依序创建 Agent 任务，等待人工批准后再继续冻结与导出。
10. 报告分析包含 `evidenceIndex`：每条回答/快照/审计证据按采集时间编号，正文、PDF、Word 和 CSV 用 `[n]` 引用并附带平台、问题、采样次数、时间与引用网址；口碑来源 URL 去掉供应商追踪片段；模型夹带的英文推理草稿不进入“AI 如何描述品牌”。
11. 优化文章：以已批准报告叙述的每条 GEO 建议为目标，`optimization_article` Agent 读取该建议引用的证据与官网快照生成 Markdown 草稿，物化到 `optimization_articles`（每条建议一篇，重复生成覆盖为新版本）。文章只是可编辑草稿，发布由成员完成后填写地址。

## AI 工作台

`agent_sessions.execution_target` 区分 `desktop/server`。正式桌面新会话不创建 `agent_session_turn` job，而由创建者的客户端用 60 秒租约领取待运行回合；WebView 内的 pi-agent-core 恢复 `transcript` 并运行模型/工具循环，每 20 秒续租。服务端以 `desktop_agent_tool_calls(session_id,tool_call_id)` 保存工具幂等结果并续租长工具，客户端或 WebView 崩溃后可恢复未完成 tool result，不重复写业务。`agent_session_events.event_seq` 由会话行原子递增，客户端事件另有 `client_event_id` 去重。模型输出在桌面本地立即显示，最终消息与 transcript 按序回写；events 长轮询仍用于跨刷新恢复、服务端工具进度和浏览器兼容。

桌面 Responses 代理只接受当前用户、客户端和回合租约，把已持久化会话与客户端输入交给 HRouter 时强制使用服务端模型、系统提示、受限工具表、`parallel_tool_calls=true`、会话缓存键和输出上限；SSE 用量由服务端解析并计入项目成本。工作台工具继续只复用现有 service：`suggest_questions/propose_questions`、`create_batch`、`run_site_audit`、`run_rule_diagnosis`、`run_agent_draft`、`advance_report`、`generate_articles`、`verify_batch`、证据读取和 `web_search`。这些是服务端业务 RPC：桌面不能直接访问数据库、任意 HTTP、文件或 SQL。`advance_report` 只负责推进/等待服务端报告状态，PDF/Word 仍由 Report Worker 根据已冻结快照生成。

“帮我出监测问题”是工作台的第二条主流程：Agent 读取项目、建档候选与知识库候选后，把研究拆成 2–4 个独立问题并在同一工具批次并行调用 `web_search`（买家选型问法、价格/资质/售后疑虑、地区场景、竞品被推荐语境），等待时间取决于最慢的一次而不是逐次相加；每条搜索仍分别落证据与费用。Agent 汇总成按意图排列的候选，用 `propose_questions` 交给成员——前端渲染成可勾选、可改字、可增删的表格（问题、意图、主题、角色、来源与证据依据，未建档项目还有候选竞品），成员确认后服务端直接 `confirmProject` 写入新版本范围并启用项目，可选把新问题回流到客户行业知识库；模型没有直接写范围的工具。成员“不采用”时把原因作为工具结果交回 Agent 调整。联网搜索有回合/会话上限，连续两次未触发或失败后工具自身返回“联网不可用”，Agent 改用官网快照与知识库出题并写明局限。项目问题不足 5 个或未启用时“帮我出监测问题”快捷指令置顶。

`ask_user` 与 `wait_for` 都以 `terminate` 结束当前本地回合并把 `waiting` 写入服务器。用户回答或协调器发现批次 `complete/partial`、Agent run 终态、报告 PDF 就绪后，桌面会话写入 `desktop_pending_trigger/message` 并在客户端在线时领取续跑；客户端离线时保持可恢复，历史浏览器会话仍入队 `agent_session_turn(resume)`。`auto_approve=true` 时协调器代表会话创建者批准该会话产生的草稿，`agent_runs.approved_via='workbench'` 且审计日志带 `sessionId`；关闭自动模式则回到 `waiting_user`。文章草稿仍由服务器后台物化，PDF/Word 仍由 Report Worker 生成，因此桌面关闭不会中断已排队的采集、草稿或文档任务。

`agent_sessions.plan` 是右侧“执行进度”的事实源：工具创建步骤时写 `running`，`wait_for` 只把已有步骤（`waiting.stepKey`）置为等待，不再另起“等待…”条目；报告叙述/质检/PDF 的等待都归入 `advance_report` 维护的 `report` 步骤。协调器唤醒会话时按结果把等待步骤改为 `done/failed`（partial 批次、被拒绝或失败的 run 写入 `detail`），并追加 `step` 事件；会话结束后仍在后台生成的优化文章步骤由协调器在全部 run 落地后收尾。前端不再把“会话已完成但步骤仍 running”渲染为失败，只有会话本身失败/终止时才这样标记。

## 不变量

### 原始证据不可变

`query_captures` 及 `raw_artifact_key` 指向的对象只新增不覆盖。解析变化时重算派生数据；不修改回答、来源或失败状态。S3 桶应开启版本控制和服务端加密。

### 失败不拉低品牌率

品牌提及、首位推荐和声量只在有回答的平台内计算。总览等权汇总有效平台，并同时显示有效平台数、数据覆盖率和失败率。来源不可见时引用率为 `null`，不是 0。漂移告警同样跳过基线或复测中没有成功回答的平台：鉴权失败、限流导致的“0%”不是下跌。

### 可比性严格

复测只能选择 `baseline`。项目范围或平台配置变化会建立新基线。快审、正式基线和复测永不直接比较。确认监测范围沿用未变化条目的 ID（问题按 ID/文本、竞品按 ID/域名匹配当前活动版本，只有新增条目拿新 ID，去掉的归档），因此零修改保存不会切断趋势；周期监测到期时先按当前范围与平台配置构造基线配置，与最近完成/部分完成基线可比才复测，否则新建基线，新增的问题不会被旧基线遗漏。

### 队列收敛

Capture 任务执行抛错时由 `failJob` 重新排队或标记失败并刷新批次；Capture Worker 每分钟清扫租约过期且重试用尽的任务，批次因此总会收敛到 `complete/partial`，不会永久停在“采集中”。周期监测到期创建批次失败时把原因写在计划上（`last_error/failure_count`）并写运行日志，一小时后重试，界面提示“已启用但未能运行”。

### Agent 最小权限

Pi SDK 没有 Bash、任意文件、任意 SQL 或开放 HTTP 工具。网页和回答被标记为不可信内容。草稿中的证据 ID、问题 ID 和任务 ID必须属于当前项目；未知 ID 拒绝入库。审批在事务内先以 `status='awaiting_approval'` 守卫占住 run 行再物化，手动审批与协调器自动审批并发时只有一次生效，其余以明确错误失败并回滚。

联网只通过 `web_search` 工具：pi-ai 的 openai-responses 适配器不透传 OpenAI 托管的 `web_search`，也不保留 `url_citation`，所以该工具单独向 HRouter `/responses` 发一次带 `tools:[{type:"web_search"}]`、默认强制 `tool_choice` 的请求（被拒绝时回退 auto），把触发的搜索、归纳文本与来源 URL 落成一条只追加的 `web_search_evidence`（含原始响应、用量、失败原因）。工具协议为 `openai-responses.web_search.v3`，单次归纳最多 1200 output token；同一模型回复中的独立搜索并行执行。只有 `status='complete'` 的记录进入证据白名单并可被草稿引用；未触发/失败照样落库供审计。次数受 `WEB_SEARCH_LIMITS` 硬上限约束（工作台 8/回合、30/会话，草稿 10/次运行），连续两次未触发/失败后工具返回“不可用”而不是让模型继续重试。该工具只对 AI 工作台会话（可按会话关闭）、`prompt_research`/`customer_profile` 草稿和建档分析的竞品核实开放，报告叙述、质检、诊断仍只看批次证据。证据中心的“联网搜索”分区展示全部记录，草稿与候选表格里的 `[联网]` 引用可跳转。工作台会话流里 `web_search` 的工具事件由 `toolEventDetails` 按字段保留检索问题、阶段、实际检索词与来源链接（归纳全文只留在 `web_search_evidence`，其他工具结果超长仍整体截断预览），前端按 `toolCallId` 合并乱序完成的搜索并把连续几次搜索合成一张 SearchCard。

建档分析（`analyzeProject`）在画像与竞品候选之后，对每个竞品做一次联网核实：候选先以 `verification.status='pending'` 落库，建档请求随即返回，后台再搜索落证据并用一次结构化判断域名是否为其官网、是否同行业，结论回写 `competitors.verification`，未通过的候选在建档页标“待确认”；联网不可用只标“未联网核实”，不阻断建档。前端在有候选处于 `pending` 时轮询项目，超过 10 分钟仍是 `pending` 视为未核实。建档页另提供“后台联网出题”：排队一个非交互的 `prompt_research` 草稿（先保证有官网快照可引用），批准后只作为未确认候选进入问题列表，仍由成员确认；确认时可勾选“新问题同步写入行业知识库”，这是 Agent 候选进入共享知识的唯一途径（须有 `knowledge.manage`）。

报告口碑信号必须来自 AI 搜索回答中实际出现的评价。`cited` 信号的 URL 必须属于引用的回答证据；平台未开放来源时只能标为 `unavailable`，不能补造 URL。质量检查绑定最新已批准叙述的 run ID，未通过时禁止生成正式文档。

### 口径透明

DeepSeek、Kimi、豆包和通义是官方联网 API 结果。元宝平台固定显示“元宝搜索源 + 混元合成”。任何 API 结果都不冒充消费端 App。

## 安全边界

- 服务器仅暴露 Caddy 80/443；API、Worker 与 PostgreSQL 留在 Compose 网络。Windows/macOS/Linux 发布机使用本地 Docker Buildx 生成目标 Linux 的 `server-runtime.tar`（服务端 node_modules、源码、migration）和 Web dist；生产 `.env`/Secret 不进入 bundle。服务器保留含 Node、Playwright Chromium、中文字体和系统库的固定 Worker base，每次 release 的 Dockerfile 只用 `FROM` + `ADD/COPY` 重构 Worker/Web 镜像，不执行 pnpm、apt、Playwright 下载、Web build 或远程 pull。
- Web/Tauri 会话由 HttpOnly、SameSite=Strict Cookie 保护；所有资源入口执行活动机构和客户范围校验。系统超管是数据库唯一的显式布尔权限，不属于任何机构角色。
- 供应商与 HRouter Key 使用包含机构 ID 的 AES-256-GCM AAD 信封加密；环境变量 Key 只作为默认机构的引导配置，其他机构必须保存独立密钥。
- 分享链接仅存哈希，可设置过期并撤销。
- 所有写 API、Agent 审批和成员变更进入审计日志。
- API、Capture、Agent 和 Report 通过内部令牌向 Log Service 批量发送结构化运行日志。敏感键、Bearer/API token、回答正文、网页正文和原始响应均在客户端与服务端双重脱敏。
- `audit_logs` 是业务审计；`service_logs` 是可按机构和保留期清理的运行数据。运行日志清理不得触碰审计、Capture、网页、原始响应或报告证据。


## 可见度 V2 与本轮安全边界（2026-09-05）

指标只读 `metric_snapshots`，不再执行 V1 词法排名或在 GET 中调用 GPT。新批次原子冻结采样、Provider、Semantic 与 Metrics 契约；Capture 和 analysis 状态独立。`semantic_parse_runs/semantic_observations/semantic_selections` 管理只追加观察与当前选择，`measurement_drift_observations` 保留共同问题的配对变化和区间。报告 Agent、诊断、整改与报告绑定指标快照，重解析后的旧草稿不能批准为当前结论。完整公式、初始门槛、模型修订限制、队列协议和 API 见 `docs/visibility-measurement-v2.md`。

服务器新增独立 Semantic Worker；本机与其他三个执行器共用同一个 PGlite API 进程。语义模型没有联网或业务工具；报告叙述/质检必须人工审批。HTML 原始证据隔离下载，抓取绑定已验证 IP 并记录最终 URL，整改验收核对 HTTPS/访问项及最终发布域名。登录限流、异步密码哈希、请求体限制、事务内租约校验和不可恢复的会话取消标记共同构成边界。


## 成员/RBAC 边界修复（2026-09-06）

成员管理不等于角色授权超管。`member-access.ts` 在写事务内重读操作者，限制可授予的角色权限和客户范围；创建、停用、恢复、重置密码统一执行此边界，不能通过新建高权限用户间接提权。`roles.system_key` 区分稳定默认身份与可编辑名称，显式空角色不回退，新增用户默认无客户范围。机构授权只作为有效权限的交集上限，不删除角色定义；撤权和恢复不需要重建角色。角色/用户/机构修改在组织边界串行化，删除角色与并发成员分配不能互相覆盖。

前端成员只读/管理状态明确，权限身份定期刷新，分页保留跨页选择并拒绝过期响应。迁移 `0020_membership_rbac.sql` 与前后端必须同步发布。线上实测记录、清理边界和本地验证见 `docs/rbac-demo-verification-2026-09-06.md`；代码改动不代表已部署到 Demo。

## 统一授权内核 V2（2026-09-06）

`packages/authorization` 是不依赖 DB/HTTP 的授权语义层；Worker `authorization/` 实现单 SQL Principal、可信资源注册表、策略配置和同源解释器，`rbac.ts` 不再拥有独立运行时鉴权。登录绑定 credential_version 并在锁内复核密码，成员委派/UI 共享配置权限比较；后台执行者显式绑定并逐回合/逐工具重验。权限、功能策略与不可弱化的租户/项目/系统边界分离，超管可以在授权引擎界面管理目录和 OR/AND 条件、用版本防覆盖。新工具未登记即拒绝；workbench.run 不隐含其他域写权限。详见 `docs/rbac-v2.md`。

## 全功能审查修正（2026-09-06）

功能模块通过 lazy-views 注册按需载入，ViewBoundary 保留导航并处理 chunk/渲染失败；静态 hash 资源与 HTML 使用不同缓存策略，缺失脚本不再返回 HTML。成员页 Principal 批量单 SQL 替代 N+1，并保持作用域。API 用 api-errors 显式区分输入、资源、状态冲突和未知内部故障。采集协议 cloud-search.v2 只测量最终回答，浏览来源与最终引用分离；capture-contract 统一阻止旧合同进入新解析、审批和报告。0022 从组织/角色中移除不可生效的系统权限，并以数据库触发器守住此边界。完整部署/验收记录见 docs/full-audit-2026-09-06.md。

新批次冻结编译时 ADAPTER_VERSION，平台初始化仅同步版本字段，不覆盖用户模型、地址、开关和凭据。证据 UI、CSV、报告引用排行榜只将 isCitation=true 计为最终引用。http-routes 保持未匹配可选组为空串，避免重解析误入审核路由。approval-workflow 把已提交审批与独立授权的后续生成分开：审批成功而推进受阻返回 approved + blocked，不回滚或伪报审批失败；语义任务在排队、领取及调用前检查机构封禁。
