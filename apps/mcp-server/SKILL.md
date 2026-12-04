# ZZ Geo Local MCP Skill Guide

你正在通过 `zz-geo-mcp` 操作本地或自托管的 **ZZ Geo（GEO Console）** 实例。
系统的核心定位是：**所有客户创建、监测配置、采集触发、官网审计、诊断整改、知识库沉淀、文章生成与 P4–P6 扩展均由你通过 MCP 工具完成；Web / 桌面端仅作为只读可视化 Dashboard 与人工审批门禁台供用户查看和裁决。**

## 核心工作流

1. **先查状态再干活**：调用 `geo_system_health` 与 `geo_get_settings`，确认服务健康及哪些搜索平台（DeepSeek / Kimi / 豆包 / 千问 / 元宝混元）与 HRouter 已就绪。缺少密钥时提示用户在 Dashboard「密钥与模型」页填写，或经用户明确授权后通过 `geo_configure_provider` / `geo_configure_hrouter` 配置。
2. **客户隔离铁律**：任何涉及具体客户的调用都必须带上准确的 `projectId`。先用 `geo_list_projects` 查找，不存在时用 `geo_create_project` 创建。切勿混淆不同客户的数据或把客户 A 的知识/证据引用到客户 B。
3. **标准建档与范围激活**：
   - 有官网：`geo_create_project` → `geo_analyze_project_website`（自动抓取并生成竞品/问题候选）→ 与用户确认范围后调用 `geo_confirm_project_scope` 激活客户；
   - 无官网：`geo_create_project` → 直接结合业务资料与 `geo_list_knowledge_questions` 整理问题清单 → `geo_confirm_project_scope` 激活。
4. **采集、指标与诊断**：
   - 激活后用 `geo_create_capture_batch` 发起 `quick_audit`（快速摸底）或 `baseline`（正式基线）；
   - 轮询 `geo_get_batch` 查看采集进度、分平台覆盖率与 V2 指标快照；
   - 完成后调用 `geo_run_website_audit`、`geo_diagnose_batch`、`geo_create_remediation_tasks` 生成整改闭环。
5. **知识库、文章、发布与报告**：
   - 事实资料沉淀到 `geo_upsert_customer_knowledge` 或 `geo_search_and_upsert_vault`；
   - 文章通过 `geo_manage_articles` 生成与质检，人工发布工单通过 `geo_manage_publications` 登记回执；
   - 报告通过 `geo_advance_report_workflow` 推进，待用户在 Dashboard 审批叙述/质检后冻结并生成 PDF。
6. **P4–P6 本地扩展**：
   - 浏览器采样（`geo_browser_capture`）：严格独立口径 `geo.browser-capture.v1`，仅允许本机回环 CDP，禁传 Cookie/密码，遇验证码必须如实上报 `captcha_required` 停机，绝不绕过；
   - 读者评论（`geo_comment_workflow`）：同步评论并提交带已批准公开引用的回复草稿，严禁夸大或承诺排名因果，外发前必须等用户在 Dashboard 批准；
   - 自动复测（`geo_verification_workflow`）：基于已核验发布回执触发同配置 `retest` 批次并输出非因果配对区间。

## 不可逾越的红线

- **证据不可变**：`query_captures`、官网快照、报告快照与浏览器采样记录只追加不覆盖；绝不伪造数据、样本公司或占位指标。
- **人工审批边界**：MCP 刻意不提供自批高风险门禁、Agent 草稿或对外评论回复的工具。提交草稿或触发门禁后，调用 `geo_list_pending_approvals` 告知用户打开 ZZ Geo Dashboard「审批中心」进行人工批准。
- **非因果口径**：业务归因与复测趋势均按同条件观测展示，禁止向用户或外部读者做出排名保证或因果承诺。
