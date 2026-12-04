# ZZ Geo MCP Server (`zz-geo-mcp`) 操作指南

`zz-geo-mcp` 将 ZZ Geo 全生命周期能力（共 **46 个工具**）以标准 MCP（`stdio` JSON-RPC 2.0）暴露给本地 Agent（Antigravity、Claude Code、Codex、Cursor、OpenClaw 等）。

> **核心定位：纯 MCP 零 Key 优先 + 只读审批 Dashboard**
> - **零第三方 API Key 开箱跑全链路**：宿主 Agent 直接使用自身大模型完成分析、原子语义判定、诊断、文章与报告撰写，并派出浏览器子智能体访问各 AI 平台网页端采集真实回答，通过 MCP 写回 ZZ Geo；ZZ Geo 负责**不可变证据账本、跨客户平台并发租约、确定性 V2 指标算法、Dashboard 人工审批门禁与本地 HTML/PDF/Word 渲染**。
> - **云端 API 与 HRouter 为可选高级项**：仅当需要 7×24 无人值守云端批量定时监测时，才需在 Dashboard「系统与接入 → 密钥与模型」配置 5 大搜索平台与 HRouter API Key。

---

## 一、推荐标准工作流（零 Key 纯 MCP + 浏览器子智能体）

1. **检查服务状态**
   - 调用 `geo_system_health` 确认本地 API、数据库、日志服务健康及待审批数量。
   - 调用 `geo_browser_platforms(action="list")` 查看 9 大 AI 网页平台（`deepseek_web`、`kimi_web`、`doubao_web`、`qwen_web`、`yuanbao_web`、`chatgpt_web`、`perplexity_web`、`claude_web`、`gemini_web`）当前的全局并发上限、冷却间隔与待采队列。

2. **创建客户与激活监测范围（严格 `projectId` 隔离）**
   - 调用 `geo_list_projects` 检查客户是否已存在；不存在则调用 `geo_create_project`。
   - 调用 `geo_run_website_audit` 执行受控官网审计；若本机代理 Fake-IP 拦截或站点高度 JS 渲染，可用浏览器实测官网后调用 `geo_submit_website_audit` 写回官网证据。
   - 调用 `geo_confirm_project_scope` 确认品牌别名、竞品与监测问题，将客户状态激活为 `active`。
   - 调用 `geo_upsert_customer_knowledge` 与 `geo_search_and_upsert_vault` 录入经过核验的客户事实（`usableForPublic=true` 的 Vault 笔记自动生成 `public_knowledge` 审批门禁，绝不自批）。

3. **多客户并行浏览器子智能体采样（零 Key）**
   - 调用 `geo_create_capture_batch(projectId, kind="quick_audit" | "baseline", captureMode="agent_browser", platforms=["deepseek_web", ...], accountCategory="anonymous" | "logged_in_user")` 创建冻结配置批次。
   - 派发子智能体循环调用 `geo_claim_browser_capture` 领取任务：
     - **服务端跨客户全局按平台限流**：多客户并行时，同一 AI 网页端不会超并发或突发高频请求；遇到 `platform_busy` / `platform_cooldown` 时按 `retryAfterSeconds` 等待或切去领取其他平台。
     - **强制会话隔离（防串味）**：每个任务必须按返回的 `isolationPolicy` 使用**全新独立对话或无痕上下文**，严禁复用其他客户或上一题的聊天窗口。
     - **诚实处理登录与验证码**：遇登录墙或人机校验时**严禁绕过**——立即停止并调用 `geo_submit_batch_capture` 诚实上报 `status="login_required"` 或 `"challenge_required"`（或暂停交由用户在可见浏览器完成）。
   - 每次提问拿到完整回答与可见引用来源后，立即调用 `geo_submit_batch_capture` 写入不可变证据，全部样本完成后批次自动收敛为 `complete` / `partial`。

4. **零 Key 语义判定与确定性 V2 指标快照**
   - 调用 `geo_get_batch` 读取该批次所有 `complete` 回答。
   - 由宿主 Agent 生成严格符合 `geo.semantic-observation.v1` 的逐条原子语义判定（所有 `evidenceSpans` 必须逐字摘自原文），调用 `geo_submit_semantic_judgments(batchId, observations, finalize=true)`。
   - 服务端执行严格原文片段 + 品牌白名单校验，立即运行 2000 次 Bootstrap 与覆盖门槛算法，冻结确定性 V2 `MetricSnapshot`。

5. **零 Key 诊断、文章与报告工作流（经 Dashboard 人工审批）**
   - 可调用 `geo_diagnose_batch(mode="rule")` 生成确定性规则诊断，或调用 `geo_submit_agent_draft(purpose="diagnosis" | "remediation" | "report_narrative" | "quality_review" | "optimization_article")` 提交结构化草稿。
   - 所有草稿均以 `status="awaiting_approval"` 进入 Dashboard **「审批中心」**，MCP 严禁自批。
   - 调用 `geo_list_pending_approvals` 提醒用户在 Dashboard 审批报告叙述与质检结论；两者批准后，调用 `geo_advance_report_workflow` 与 `geo_list_and_get_reports(action="request_pdf")` 即可在本地无 Key 冻结 SHA-256 报告快照并渲染 HTML / PDF / Word。

6. **同条件复测与口径隔离**
   - 整改发布并通过 `geo_manage_publications` 登记人工回执后，调用 `geo_create_capture_batch(kind="retest", compareToBatchId=<基线ID>)` 自动逐字段复用冻结配置。
   - `agent_browser` 批次只与同模式同账号口径的 `agent_browser` 基线比较，绝不与云端 API 批次混比。

---

## 二、硬性红线（任何情况下不得违反）

1. **客户绝对隔离**：所有读写必须显式核对 `projectId`，绝不跨客户混用证据、知识或浏览器会话上下文。
2. **证据不可变**：`query_captures`、网页审计、原始归档和冻结报告快照均为只追加证据，禁止篡改或删除；重跑请新建批次。
3. **零 Mock 零伪造**：严禁伪造搜索回答、引用链接、截图哈希或指标；失败必须诚实记录真实失败码。
4. **绝不自批高风险项**：`public_knowledge` 门禁、`agent_runs` 诊断/文章/报告草稿、对外评论回复草稿均必须由用户在 ZZ Geo Dashboard「审批中心」人工点击批准。
5. **严禁绕过验证码与私网抓取限制**：遇验证码立即停止并诚实上报；服务端官网抓取始终阻止私网/保留 IP（本机代理 Fake-IP 场景可使用浏览器观测后调用 `geo_submit_website_audit`）。
