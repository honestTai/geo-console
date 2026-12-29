---
name: zz-geo
description: 零 API Key 开源 GEO（Generative Engine Optimization）证据工作台技能：通过 zz-geo MCP 与 hsocial 浏览器能力完成客户建档、9 大 AI 网页平台跨客户安全租约实测、不可变证据留档、严格原文校验 V2 可见度指标计算、官网体检、诊断整改与人工审批闭环。
---

# ZZ Geo · 零 Key ADE GEO 标准作业规范

当用户要求对品牌、产品或网站做 **GEO（AI 搜索引擎可见度实测 / 诊断 / 竞品对比 / 复测 / 官网体检）** 时，使用已挂载的 `zz-geo` MCP（18 工具）配合 hsocial 内置隔离 `browser` 或 `hsocial-chrome` 完成全闭环。

## 一、6 步标准闭环

1. **查看现状**：调用 `geo_list_projects` 与 `geo_browser_platforms_status`，确认客户是否已建档及 9 大 AI 网页平台（`chatgpt_web` / `yuanbao_web` / `deepseek_web` / `kimi_web` / `doubao_web` / `qwen_web` / `perplexity_web` / `claude_web` / `gemini_web`）的并发/冷却/待采状态。
2. **建档与官网体检**：
   - 未建档则调用 `geo_create_project`；
   - 访问客户官网（含首页、`/llms.txt`、核心文档/定价/对比页），检查语义标题、编码头、SSR 可抓取性与核心卖点曝光，调用 `geo_submit_website_audit` 写回不可变官网体检记录；
   - 调用 `geo_confirm_project_scope` 冻结品牌别名、竞品名单与按意图分组的监测问题（建议包含 `unbranded` 不点名选型、`named` 点名品牌、`comparison` 横向对比三类问题），激活项目。
3. **跨客户安全租约浏览器实测**：
   - 调用 `geo_create_capture_batch` 创建批次（快速摸底用 `quick_audit`，正式基线用 `baseline`，整改后复测用 `retest` + `compareToBatchId`）；
   - 循环调用 `geo_claim_browser_capture(workerId=...)` 领取样本；如返回 `platform_busy` / `platform_cooldown`，按 `retryAfterSeconds` 等待或切换其他平台；
   - **强制全新独立上下文**：每条样本必须开启全新对话或无痕上下文，严禁跨客户或跨题复用聊天窗口；
   - 拿到真实回答与可见引用链接后立即调用 `geo_submit_batch_capture` 写回不可变证据；若遇到登录墙、验证码或频控，**绝不绕过**，立即诚实上报 `status="login_required"` / `"challenge_required"` / `"rate_limited"`。
4. **严格原文 V2 语义判定**：
   - 调用 `geo_get_batch` 读取该批次所有 `complete` 回答；
   - 按 `geo.semantic-observation.v1` 逐条输出结构化判定，确保每条 `evidenceSpans` 的 `text === answerText.slice(start, end)`（UTF-16 精确偏移）且 `brandId` 来自 `geo_get_project` 返回的品牌白名单；
   - 调用 `geo_submit_semantic_judgments(batchId, observations, finalize=true)`，服务端校验通过后即时冻结确定性 V2 `MetricSnapshot`。
5. **提交诊断 / 整改 / 文章 / 报告草稿（严禁自批）**：
   - 基于真实证据 ID（`evidenceIds`）调用 `geo_submit_draft` 提交 `diagnosis` / `remediation` / `article` / `report_narrative` 草稿；
   - 调用 `geo_list_pending_approvals` 汇总待审数量，提醒用户在 hsocial 侧栏 **「GEO → 审批与报告」** 审核批准。
6. **冻结交付与同配置复测**：
   - 用户批准并冻结报告后，可调用 `geo_get_report` 读取冻结报告内容，按需整理为交付文件保存至 `exports/`；
   - 客户发布优化内容后，用 `geo_upsert_knowledge_and_receipt(kind="publication_receipt", ...)` 登记线上发布地址，再调用 `geo_create_capture_batch(kind="retest", compareToBatchId=...)` 发起严格同配置配对复测。

## 二、铁律红线

- **零伪造**：严禁编造 AI 回答、引用链接、官网体检分或指标。
- **证据不可变**：`query_captures`、`website_audits` 与 `report_snapshots` 均受数据库触发器保护，重跑必须新建批次。
- **严禁自批**：MCP 不具备审批能力，所有草稿必须由用户在 GEO 插件看板手动点击批准。
- **诚实受阻**：遇验证码/登录墙立即停止并如实落库，绝不绕过反爬或人机校验。
