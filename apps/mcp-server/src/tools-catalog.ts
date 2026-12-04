export type McpToolDefinition = {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
};

const PROVIDER_ENUM = ["deepseek_api", "kimi_api", "doubao_api", "qwen_api", "yuanbao_hunyuan"];
const BROWSER_PLATFORM_ENUM = [
	"deepseek_web",
	"kimi_web",
	"doubao_web",
	"qwen_web",
	"yuanbao_web",
	"chatgpt_web",
	"perplexity_web",
	"claude_web",
	"gemini_web",
];
const ALL_CAPTURE_PLATFORMS = [...BROWSER_PLATFORM_ENUM, ...PROVIDER_ENUM];

export const GEO_MCP_TOOLS: readonly McpToolDefinition[] = [
	// =========================================================================
	// 1. System Health & Provider Settings
	// =========================================================================
	{
		name: "geo_system_health",
		description: "检查 ZZ Geo API、数据库、对象存储、日志服务健康状态，以及当前已配置平台、客户总数和待人工审批数量",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "geo_get_settings",
		description: "读取五个 AI 搜索平台（DeepSeek/Kimi/豆包/千问/元宝混元）与 HRouter 分析模型的当前配置（密钥已脱敏）",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "geo_configure_provider",
		description: "配置或启停指定 AI 搜索平台的模型、Endpoint、选项与密钥（元宝混元支持主/副两个凭据）",
		inputSchema: {
			type: "object",
			required: ["providerId", "enabled", "model", "endpoint"],
			properties: {
				providerId: { type: "string", enum: PROVIDER_ENUM },
				enabled: { type: "boolean" },
				model: { type: "string", minLength: 1 },
				endpoint: { type: "string", minLength: 1 },
				secondaryEndpoint: { type: "string" },
				apiKey: { type: "string", minLength: 10 },
				secondaryApiKey: { type: "string", minLength: 10 },
				options: { type: "object" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_test_provider",
		description: "测试指定 AI 搜索平台的真实网络连通性与模型可用性",
		inputSchema: {
			type: "object",
			required: ["providerId"],
			properties: {
				providerId: { type: "string", enum: PROVIDER_ENUM },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_configure_hrouter",
		description:
			"配置 HRouter 分析/报告模型（须为 GPT 系列）、Base URL、思考强度与可选 API Key，支持保存后自动连通性测试",
		inputSchema: {
			type: "object",
			properties: {
				baseUrl: { type: "string" },
				model: { type: "string" },
				thinkingLevel: { type: "string", enum: ["minimal", "low", "medium", "high", "xhigh"] },
				apiKey: { type: "string", minLength: 10 },
				runTest: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},

	// =========================================================================
	// 2. Customer Projects & Scope (strictly isolated by projectId)
	// =========================================================================
	{
		name: "geo_list_projects",
		description: "分页列出工作区下全部客户项目，支持按名称/域名搜索及按状态筛选（all/open/archived）",
		inputSchema: {
			type: "object",
			properties: {
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
				search: { type: "string" },
				status: { type: "string", enum: ["all", "open", "archived"] },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_get_project",
		description: "读取指定客户的完整档案：品牌信息、别名、竞品、监测问题、批次列表、官网审计、诊断发现与整改任务",
		inputSchema: {
			type: "object",
			required: ["projectId"],
			properties: {
				projectId: { type: "string", minLength: 1 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_create_project",
		description: "创建新客户项目（官网 URL 选填，支持品牌别名、已知竞品、行业与业务说明）",
		inputSchema: {
			type: "object",
			required: ["name", "region", "language"],
			properties: {
				name: { type: "string", minLength: 1 },
				websiteUrl: { type: "string" },
				region: { type: "string", minLength: 1, description: "例如 CN、US" },
				language: { type: "string", minLength: 1, description: "例如 zh-CN、en-US" },
				industry: { type: "string" },
				businessFocus: { type: "string" },
				aliases: { type: "array", items: { type: "string" } },
				knownCompetitors: { type: "array", items: { type: "string" } },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_update_project_profile",
		description: "更新客户基础资料（名称、官网 URL、地区、语言、行业、业务说明；不改历史冻结批次与证据）",
		inputSchema: {
			type: "object",
			required: ["projectId", "name", "region", "language"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				name: { type: "string", minLength: 1 },
				websiteUrl: { type: ["string", "null"] },
				region: { type: "string", minLength: 1 },
				language: { type: "string", minLength: 1 },
				industry: { type: ["string", "null"] },
				businessFocus: { type: ["string", "null"] },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_analyze_project_website",
		description: "抓取客户官网（最多 40 页，24 小时内复用快照）并自动分析业务画像、竞品候选与监测问题候选",
		inputSchema: {
			type: "object",
			required: ["projectId"],
			properties: {
				projectId: { type: "string", minLength: 1 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_confirm_project_scope",
		description: "确认或更新客户监测范围（别名、竞品、监测问题列表），激活项目并可选将新问题同步写入行业问题知识库",
		inputSchema: {
			type: "object",
			required: ["projectId", "aliases", "competitors", "prompts"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				aliases: { type: "array", items: { type: "string" } },
				competitors: {
					type: "array",
					items: {
						type: "object",
						required: ["name", "domain"],
						properties: {
							id: { type: "string" },
							name: { type: "string" },
							domain: { type: "string" },
							aliases: { type: "array", items: { type: "string" } },
						},
					},
				},
				prompts: {
					type: "array",
					items: {
						type: "object",
						required: ["question"],
						properties: {
							id: { type: "string" },
							question: { type: "string" },
							intent: { type: "string" },
							topic: { type: "string" },
							persona: { type: "string" },
							tags: { type: "array", items: { type: "string" } },
							libraryQuestionId: { type: ["string", "null"] },
						},
					},
				},
				syncLibrary: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_manage_project_lifecycle",
		description:
			"对客户执行封档（archive，只读归档）或逻辑删除（delete，不可恢复展示），必须传入准确客户名称 confirmName 二次确认",
		inputSchema: {
			type: "object",
			required: ["projectId", "action", "confirmName"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				action: { type: "string", enum: ["archive", "delete"] },
				confirmName: { type: "string", minLength: 1 },
			},
			additionalProperties: false,
		},
	},

	// =========================================================================
	// 3. AI Visibility Capture & Monitoring
	// =========================================================================
	{
		name: "geo_create_capture_batch",
		description:
			"发起 AI 可见性采集批次（quick_audit 快审 / baseline 正式基线 / retest 同配置复测）。默认推荐使用 captureMode='agent_browser'（零第三方 Key，由本地浏览器子智能体采样）；也可使用 captureMode='llm_search_api' 走云端 API。",
		inputSchema: {
			type: "object",
			required: ["projectId", "kind"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				kind: { type: "string", enum: ["quick_audit", "baseline", "retest"] },
				captureMode: {
					type: "string",
					enum: ["agent_browser", "llm_search_api"],
					description: "agent_browser 为零 Key 浏览器子智能体模式（推荐）；llm_search_api 为云端 API 模式",
				},
				accountCategory: {
					type: "string",
					enum: ["anonymous", "logged_in_user"],
					description: "仅 agent_browser 模式：声明匿名会话还是已登录用户会话（冻结入可比契约）",
				},
				semanticMode: {
					type: "string",
					enum: ["mcp_agent", "hrouter"],
					description: "agent_browser 默认 mcp_agent（零 Key 本地语义提交）；云端模式默认 hrouter",
				},
				agentModelId: { type: "string", description: "可选：记录执行本地语义判定的宿主模型标识" },
				compareToBatchId: { type: "string" },
				platforms: { type: "array", items: { type: "string", enum: ALL_CAPTURE_PLATFORMS } },
				repeats: { type: "integer", minimum: 1, maximum: 10 },
				executionWindowMinutes: { type: "array", items: { type: "integer", minimum: 0, maximum: 43200 } },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_browser_platforms",
		description: "查看或配置各 AI 网页端的跨客户全局并发上限、最小采样间隔（秒）与每日采样上限，防止多客户并行触发风控",
		inputSchema: {
			type: "object",
			required: ["action"],
			properties: {
				action: { type: "string", enum: ["list", "configure"] },
				platform: { type: "string", enum: BROWSER_PLATFORM_ENUM },
				maxConcurrency: { type: "integer", minimum: 1, maximum: 5 },
				minIntervalSeconds: { type: "integer", minimum: 0, maximum: 600 },
				dailyCap: { type: "integer", minimum: 1, maximum: 5000 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_claim_browser_capture",
		description:
			"在跨客户平台并发/冷却租约协调下，领取下一条待采集的 agent_browser 批次样本，返回冻结问题、平台网址与强制会话隔离指令",
		inputSchema: {
			type: "object",
			properties: {
				projectId: { type: "string" },
				batchId: { type: "string" },
				platforms: { type: "array", items: { type: "string", enum: BROWSER_PLATFORM_ENUM } },
				workerId: { type: "string", description: "子智能体执行者标识，用于区分并发租约" },
				leaseSeconds: { type: "integer", minimum: 30, maximum: 900 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_release_browser_capture",
		description: "在放弃或暂停执行时释放已领取的浏览器批次采样租约，归还队列供其他子智能体继续",
		inputSchema: {
			type: "object",
			required: ["jobId"],
			properties: {
				jobId: { type: "string", minLength: 1 },
				workerId: { type: "string" },
				reason: { type: "string" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_submit_batch_capture",
		description:
			"将浏览器子智能体采集到的真实网页回答（或诚实失败码如 challenge_required/login_required/rate_limited）作为不可变证据写入正式 agent_browser 批次",
		inputSchema: {
			type: "object",
			required: ["batchId", "jobId", "status", "domSummaryHash"],
			properties: {
				batchId: { type: "string", minLength: 1 },
				jobId: { type: "string", minLength: 1 },
				workerId: { type: "string" },
				status: {
					type: "string",
					enum: [
						"complete",
						"no_answer",
						"login_required",
						"challenge_required",
						"rate_limited",
						"page_contract_changed",
						"timeout",
						"failed",
					],
				},
				answerText: { type: ["string", "null"] },
				sources: {
					type: "array",
					items: {
						type: "object",
						required: ["url"],
						properties: {
							url: { type: "string" },
							title: { type: ["string", "null"] },
							isCitation: { type: "boolean" },
						},
						additionalProperties: false,
					},
				},
				queryFanOut: { type: "array", items: { type: "string" } },
				sourceVisibility: { type: "string", enum: ["available", "partial", "unavailable"] },
				fanoutVisibility: { type: "string", enum: ["available", "partial", "unavailable"] },
				pageUrl: { type: "string" },
				domSummaryHash: { type: "string", minLength: 1 },
				screenshotSha256: { type: ["string", "null"] },
				screenshotLocalRef: { type: ["string", "null"] },
				browserInfo: { type: "object" },
				latencyMs: { type: "integer", minimum: 0 },
				failureCode: { type: ["string", "null"] },
				failureMessage: { type: ["string", "null"] },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_submit_semantic_judgments",
		description:
			"零 Key 模式：由本地 Agent 提交批次回答的原子语义判定（原文片段经服务端严格校对）并立即计算确定性 V2 MetricSnapshot",
		inputSchema: {
			type: "object",
			required: ["batchId", "observations"],
			properties: {
				batchId: { type: "string", minLength: 1 },
				finalize: { type: "boolean", default: true },
				agentModelId: { type: "string" },
				observations: {
					type: "array",
					minItems: 1,
					items: {
						type: "object",
						required: ["captureId", "observation"],
						properties: {
							captureId: { type: "string", minLength: 1 },
							observation: { type: "object" },
						},
						additionalProperties: false,
					},
				},
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_submit_agent_draft",
		description:
			"零 Key 模式：由本地 Agent 直接提交待人工审批的结构化业务草稿（diagnosis/remediation/content_brief/report_narrative/quality_review/optimization_article/prompt_research/customer_profile），服务端严格校验证据归属并写入 Dashboard「审批中心」（永不自批）",
		inputSchema: {
			type: "object",
			required: ["projectId", "purpose", "draft", "evidenceIds"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				purpose: {
					type: "string",
					enum: [
						"customer_profile",
						"prompt_research",
						"diagnosis",
						"remediation",
						"content_brief",
						"report_narrative",
						"quality_review",
						"optimization_article",
					],
				},
				batchId: { type: ["string", "null"] },
				targetTaskId: { type: ["string", "null"] },
				targetRef: { type: ["object", "null"] },
				draft: { type: "object" },
				evidenceIds: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 },
				agentModelId: { type: "string" },
				agentSummary: { type: "string" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_submit_website_audit",
		description:
			"当服务端受控抓取被本机代理 Fake-IP 拦截或官网为纯客户端渲染时，由浏览器子智能体提交实测观测到的官网 GEO 审计证据（须匹配客户官网域名）",
		inputSchema: {
			type: "object",
			required: ["projectId", "requestedUrl", "checks"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				requestedUrl: { type: "string", minLength: 1 },
				finalUrl: { type: "string" },
				status: { type: "integer", minimum: 100, maximum: 599 },
				title: { type: ["string", "null"] },
				metaDescription: { type: ["string", "null"] },
				h1Count: { type: "integer", minimum: 0 },
				canonical: { type: ["string", "null"] },
				structuredDataTypes: { type: "array", items: { type: "string" } },
				robotsTxt: { type: "object" },
				sitemap: { type: "object" },
				llmsTxt: { type: "object" },
				checks: { type: "array", items: { type: "object" }, minItems: 1 },
				screenshotSha256: { type: ["string", "null"] },
				observedNote: { type: "string" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_get_batch",
		description: "查询批次采集进度、冻结配置、V2 指标快照、平台覆盖度与采集证据列表",
		inputSchema: {
			type: "object",
			required: ["batchId"],
			properties: {
				batchId: { type: "string", minLength: 1 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_get_project_trends",
		description: "查看客户同配置历史基线与复测趋势（可选指定对比基准 batchId）",
		inputSchema: {
			type: "object",
			required: ["projectId"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				batchId: { type: "string" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_list_drift_alerts",
		description: "查看客户正式漂移告警列表（可选同时读取项目调用成本汇总）",
		inputSchema: {
			type: "object",
			required: ["projectId"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
				includeCosts: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_save_monitoring_schedule",
		description: "配置或启停客户周期自动监测计划（周期天数、平台列表、重复次数）",
		inputSchema: {
			type: "object",
			required: ["projectId", "enabled", "frequencyDays", "platforms", "repeats"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				enabled: { type: "boolean" },
				frequencyDays: { type: "integer", minimum: 1, maximum: 90 },
				platforms: { type: "array", items: { type: "string", enum: PROVIDER_ENUM }, minItems: 1 },
				repeats: { type: "integer", minimum: 1, maximum: 10 },
				executionWindowMinutes: { type: "array", items: { type: "integer", minimum: 0, maximum: 43200 } },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_reparse_measurement",
		description: "对批次触发重新解析 V2 语义指标（只生成新派生快照，严禁修改原始 query_captures 证据）",
		inputSchema: {
			type: "object",
			required: ["batchId"],
			properties: {
				batchId: { type: "string", minLength: 1 },
			},
			additionalProperties: false,
		},
	},

	// =========================================================================
	// 4. Evidence, Website Audit, Diagnosis & Remediation
	// =========================================================================
	{
		name: "geo_get_evidence_reference",
		description: "按证据 ID 读取官网审计/网页快照证据详情，或读取/触发某条回答的完整语义解读",
		inputSchema: {
			type: "object",
			required: ["projectId"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				evidenceId: { type: "string", description: "官网审计或网页快照证据 ID" },
				batchId: { type: "string", description: "查看回答辅助解读时传入" },
				captureId: { type: "string", description: "查看或触发回答辅助解读时传入" },
				triggerAnalysis: { type: "boolean", description: "true 时为该 capture 排队生成回答辅助解读" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_run_website_audit",
		description: "对客户官网执行 GEO/可抓取性技术审计（受控抓取，拒绝私网与 Loopback）",
		inputSchema: {
			type: "object",
			required: ["projectId"],
			properties: {
				projectId: { type: "string", minLength: 1 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_diagnose_batch",
		description:
			"基于已完成批次运行差距诊断：mode='rule' 立即生成规则诊断，mode='model' 排队生成深度模型诊断草稿（待 Dashboard 审批）",
		inputSchema: {
			type: "object",
			required: ["batchId"],
			properties: {
				batchId: { type: "string", minLength: 1 },
				mode: { type: "string", enum: ["rule", "model"], default: "rule" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_create_remediation_tasks",
		description: "将批次诊断发现批量转化为可执行整改任务",
		inputSchema: {
			type: "object",
			required: ["projectId", "batchId"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				batchId: { type: "string", minLength: 1 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_update_remediation_task",
		description:
			"更新整改任务状态（todo/in_progress/published/done，verified 须走验收工具）、发布 URL、负责人或内容草稿",
		inputSchema: {
			type: "object",
			required: ["taskId"],
			properties: {
				taskId: { type: "string", minLength: 1 },
				status: { type: "string", enum: ["todo", "in_progress", "published", "done"] },
				owner: { type: ["string", "null"] },
				dueDate: { type: ["string", "null"] },
				publishedUrl: { type: ["string", "null"] },
				contentBrief: { type: ["string", "null"] },
				draftContent: { type: ["string", "null"] },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_verify_remediation_task",
		description: "对整改任务执行自动验收（技术类重跑官网审计；内容类校验发布 URL 属于客户域名并抓取页面快照）",
		inputSchema: {
			type: "object",
			required: ["taskId"],
			properties: {
				taskId: { type: "string", minLength: 1 },
			},
			additionalProperties: false,
		},
	},

	// =========================================================================
	// 5. Knowledge Base (Industry Library, Customer Assets & 3-Layer Vault)
	// =========================================================================
	{
		name: "geo_list_knowledge_questions",
		description: "查询行业共享问题知识库（支持按行业和关键词筛选）",
		inputSchema: {
			type: "object",
			properties: {
				industry: { type: "string" },
				search: { type: "string" },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_add_knowledge_question",
		description: "向行业共享问题知识库新增一条标准问题",
		inputSchema: {
			type: "object",
			required: ["industry", "question"],
			properties: {
				industry: { type: "string", minLength: 1 },
				question: { type: "string", minLength: 1 },
				intent: { type: "string" },
				topic: { type: "string" },
				persona: { type: "string" },
				tags: { type: "array", items: { type: "string" } },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_list_customer_knowledge",
		description: "列出指定客户的知识资产（产品规格、客户案例、FAQ 与审核状态）",
		inputSchema: {
			type: "object",
			required: ["projectId"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				status: { type: "string" },
				search: { type: "string" },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_upsert_customer_knowledge",
		description: "创建或修订客户知识资产（提交后进入草稿待审状态，须人工在 Dashboard 核准后才可对外引用）",
		inputSchema: {
			type: "object",
			required: ["projectId", "title", "kind", "content", "sourceNote"],
			properties: {
				projectId: { type: "string", minLength: 1 },
				assetId: { type: "string", description: "提供时为修订现有资产，省略时为新建" },
				title: { type: "string", minLength: 1 },
				kind: { type: "string", enum: ["product", "case", "fact", "material"] },
				content: { type: "string", minLength: 1 },
				sourceNote: { type: "string", minLength: 1, description: "事实出处与核验说明（必填）" },
				sourceUrl: { type: ["string", "null"] },
				validUntil: { type: ["string", "null"], description: "可选 ISO-8601 带时区有效期，如 2027-06-01T00:00:00Z" },
				expectedRevision: { type: "integer", minimum: 1, description: "修订现有资产时必须传入当前版本号" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_search_and_upsert_vault",
		description:
			"操作三层结构化知识库 Vault：list 检索笔记、get 读取单条笔记与反向链接、create/revise 提交新笔记或修订（对外公开高风险修订自动入人工门禁，MCP 不自批）",
		inputSchema: {
			type: "object",
			required: ["action"],
			properties: {
				action: { type: "string", enum: ["list", "get", "create", "revise"] },
				projectId: { type: "string" },
				noteId: { type: "string" },
				slug: { type: "string", description: "可选相对路径标识，如 products/hrouter-overview" },
				layer: { type: "string", enum: ["raw", "wiki"] },
				noteType: {
					type: "string",
					enum: [
						"customer_fact",
						"product",
						"case",
						"faq",
						"decision",
						"answered_question",
						"entity",
						"topic",
						"index",
						"raw_source",
					],
				},
				status: { type: "string", enum: ["draft", "approved", "withdrawn", "archived"] },
				usableForPublicOnly: { type: "boolean" },
				search: { type: "string" },
				title: { type: "string" },
				contentMarkdown: { type: "string" },
				frontmatter: { type: "object" },
				tags: { type: "array", items: { type: "string" } },
				parentRevision: { type: "integer", minimum: 1, description: "revise 时必须提供当前最新版本号" },
				sources: {
					type: "array",
					items: {
						type: "object",
						required: ["kind"],
						properties: {
							kind: { type: "string", enum: ["evidence", "url", "raw_note", "legacy_asset"] },
							refId: { type: "string" },
							url: { type: "string" },
							note: { type: "string" },
						},
						additionalProperties: false,
					},
				},
				links: { type: "array", items: { type: "string" } },
				usableForPublic: { type: "boolean" },
				validUntil: { type: ["string", "null"] },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
			},
			additionalProperties: false,
		},
	},

	// =========================================================================
	// 6. Articles, Manual Publications, Reports & Attribution
	// =========================================================================
	{
		name: "geo_manage_articles",
		description:
			"管理优化文章：list 列表、get 详情、generate 按批次生成文章草稿、update 编辑正文/计划、quality 触发文章质检",
		inputSchema: {
			type: "object",
			required: ["action"],
			properties: {
				action: { type: "string", enum: ["list", "get", "generate", "update", "quality"] },
				projectId: { type: "string" },
				batchId: { type: "string" },
				articleId: { type: "string" },
				status: { type: "string" },
				title: { type: "string" },
				bodyMarkdown: { type: "string" },
				publicationPlan: { type: "object" },
				includeCustomerKnowledge: { type: "boolean" },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_manage_publications",
		description:
			"管理人工发布渠道与发布工单：list_channels/save_channel/list_orders/create_order/transition（仅登记人工交付回执，不自动代发文）",
		inputSchema: {
			type: "object",
			required: ["action"],
			properties: {
				action: {
					type: "string",
					enum: ["list_channels", "save_channel", "list_orders", "create_order", "transition"],
				},
				projectId: { type: "string" },
				channelId: { type: "string" },
				orderId: { type: "string" },
				name: { type: "string" },
				channelType: { type: "string" },
				targetUrl: { type: "string" },
				articleId: { type: "string" },
				notes: { type: "string" },
				status: { type: "string" },
				publishedUrl: { type: "string" },
				receiptNote: { type: "string" },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_advance_report_workflow",
		description: "推进批次复测报告工作流（排队生成叙述草稿 → 质检 → 冻结快照 → PDF；人工停点请在 Dashboard 审批）",
		inputSchema: {
			type: "object",
			required: ["batchId"],
			properties: {
				batchId: { type: "string", minLength: 1 },
				restart: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_list_and_get_reports",
		description: "查询客户冻结报告快照列表、获取单份报告详情，或为冻结快照触发 PDF 渲染",
		inputSchema: {
			type: "object",
			required: ["action"],
			properties: {
				action: { type: "string", enum: ["list", "get", "request_pdf", "pdf_status"] },
				projectId: { type: "string" },
				batchId: { type: "string" },
				reportId: { type: "string" },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_manage_attribution",
		description: "查询客户业务归因数据或导入归因 CSV（ga4/gsc/form/phone/manual，与 GEO 指标并列展示、不做因果承诺）",
		inputSchema: {
			type: "object",
			required: ["action", "projectId"],
			properties: {
				action: { type: "string", enum: ["list", "import_csv"] },
				projectId: { type: "string", minLength: 1 },
				sourceType: { type: "string", enum: ["ga4", "gsc", "form", "phone", "manual"] },
				fileName: { type: "string" },
				csv: { type: "string" },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
			},
			additionalProperties: false,
		},
	},

	// =========================================================================
	// 7. P4-P6 Extensions & Human Approval Visibility
	// =========================================================================
	{
		name: "geo_browser_capture",
		description:
			"独立口径本地浏览器采样（geo.browser-capture.v1）：status 查配置与配额、configure 配回环 CDP、refresh_runtime 报健康度、submit 提交采样证据（支持 dryRun，遇验证码须诚实报 captcha_required）、list 查记录",
		inputSchema: {
			type: "object",
			required: ["action"],
			properties: {
				action: { type: "string", enum: ["status", "configure", "refresh_runtime", "submit", "list"] },
				projectId: { type: "string" },
				profileId: { type: "string" },
				name: { type: "string" },
				browserType: { type: "string", enum: ["chrome_cdp", "webbridge", "playwright_local"] },
				cdpUrl: { type: "string" },
				accountCategory: { type: "string", enum: ["anonymous", "logged_in_user"] },
				rateLimitPerMinute: { type: "integer", minimum: 1, maximum: 60 },
				dailyCap: { type: "integer", minimum: 1, maximum: 5000 },
				enabled: { type: "boolean" },
				runtimeStatus: { type: "string", enum: ["ready", "degraded", "offline"] },
				diagnostics: { type: "object" },
				platform: { type: "string" },
				queryText: { type: "string" },
				region: { type: "string" },
				language: { type: "string" },
				browserInfo: { type: "object" },
				status: { type: "string", enum: ["complete", "failed"] },
				failureCode: {
					type: "string",
					enum: ["captcha_required", "login_required", "ui_changed", "blocked", "render_timeout", "rate_limited"],
				},
				answerText: { type: "string" },
				visibleSources: { type: "array", items: { type: "object" } },
				domSummaryHash: { type: "string" },
				screenshotSha256: { type: "string" },
				screenshotLocalRef: { type: "string" },
				dryRun: { type: "boolean" },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_comment_workflow",
		description:
			"读者评论闭环（P5）：status 查来源、configure_source 配来源、list_threads/get_thread 查讨论串、ingest 同步评论、submit_draft 提交回复草稿（带公开引用，须用户在 Dashboard 批准）、record_receipt 登记已批准回复的外发回执",
		inputSchema: {
			type: "object",
			required: ["action"],
			properties: {
				action: {
					type: "string",
					enum: [
						"status",
						"configure_source",
						"list_threads",
						"get_thread",
						"ingest",
						"submit_draft",
						"record_receipt",
					],
				},
				projectId: { type: "string" },
				sourceId: { type: "string" },
				sourceKind: { type: "string", enum: ["github_issues", "wechat_official", "x_replies", "site_comments"] },
				name: { type: "string" },
				targetRef: { type: "string" },
				enabled: { type: "boolean" },
				threadId: { type: "string" },
				draftId: { type: "string" },
				externalThreadId: { type: "string" },
				externalMessageId: { type: "string" },
				articleId: { type: "string" },
				title: { type: "string" },
				threadUrl: { type: "string" },
				authorHandle: { type: "string" },
				bodyText: { type: "string" },
				messageUrl: { type: "string" },
				classification: { type: "string", enum: ["unclassified", "question", "feedback", "spam", "sensitive"] },
				replyMarkdown: { type: "string" },
				citationRefs: { type: "array", items: { type: "string" } },
				escalatedNoBasis: { type: "boolean" },
				externalReplyUrl: { type: "string" },
				externalReplyId: { type: "string" },
				note: { type: "string" },
				dryRun: { type: "boolean" },
				status: { type: "string" },
				page: { type: "integer", minimum: 1 },
				pageSize: { type: "integer", minimum: 1, maximum: 100 },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_verification_workflow",
		description:
			"发布回执自动复测验证（P6）：status 查策略与配对摘要、configure_policy 配置观测窗口与自动触发策略、trigger 基于已核验发布工单触发同配置复测（支持 dryRun）",
		inputSchema: {
			type: "object",
			required: ["action"],
			properties: {
				action: { type: "string", enum: ["status", "configure_policy", "trigger"] },
				projectId: { type: "string" },
				autoTriggerOnVerifiedReceipt: { type: "boolean" },
				observationWindowHours: { type: "integer", minimum: 0, maximum: 720 },
				publishAutomationLevel: { type: "string", enum: ["L0", "L1", "L2"] },
				publicationOrderId: { type: "string" },
				contentMatchVerified: { type: "boolean" },
				dryRun: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_list_pending_approvals",
		description:
			"只读查看全部等待用户在 Dashboard 人工审批的事项（业务门禁 agent_gates、待审批评论讨论串、Mission 与指定客户的待审批 Agent 草稿）。MCP 严禁代用户自批。",
		inputSchema: {
			type: "object",
			properties: {
				projectId: { type: "string", description: "传入时附带该客户待审批的 agent_runs 草稿" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "geo_workflow_guide",
		description: "返回 ZZ Geo 全链路 MCP 操作手册与红线约束（客户隔离、证据不可变、人工审批边界）",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
];
