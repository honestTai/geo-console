import type { ExecutionActor } from "@geo/authorization";
import type { AnswerAnalysisContract, AnswerAnalysisResult, FrozenMeasurementContract } from "@geo/evidence";
import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigint,
	boolean,
	check,
	foreignKey,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	primaryKey,
	real,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";

const id = (name: string) => text(name).primaryKey();
const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const projectStatus = pgEnum("project_status", ["draft", "review", "active", "archived"]);
export const batchKind = pgEnum("batch_kind", ["quick_audit", "baseline", "retest"]);
export const batchStatus = pgEnum("batch_status", ["draft", "queued", "running", "complete", "partial"]);
export const jobStatus = pgEnum("job_status", ["pending", "leased", "complete", "failed"]);
export const captureStatus = pgEnum("capture_status", [
	"complete",
	"no_answer",
	"login_required",
	"challenge_required",
	"rate_limited",
	"page_contract_changed",
	"timeout",
	"auth_required",
	"search_not_triggered",
	"model_unavailable",
	"protocol_changed",
	"failed",
]);

export const searchProviderIds = ["deepseek_api", "kimi_api", "doubao_api", "qwen_api", "yuanbao_hunyuan"] as const;
export type SearchProviderId = (typeof searchProviderIds)[number];
export const browserPlatformIds = [
	"deepseek_web",
	"kimi_web",
	"doubao_web",
	"qwen_web",
	"yuanbao_web",
	"chatgpt_web",
	"perplexity_web",
	"claude_web",
	"gemini_web",
] as const;
export type BrowserPlatformId = (typeof browserPlatformIds)[number];
export const AGENT_BROWSER_ADAPTER_VERSION = "agent-browser.v1";

export type BrowserPlatformMeta = {
	id: BrowserPlatformId;
	label: string;
	url: string;
	disclosure: string;
};

export const browserPlatformDefinitions: Readonly<Record<BrowserPlatformId, BrowserPlatformMeta>> = {
	deepseek_web: {
		id: "deepseek_web",
		label: "DeepSeek 网页端",
		url: "https://chat.deepseek.com",
		disclosure: "本地浏览器子智能体访问 DeepSeek 网页端真实采集，与云端 API 口径严格分离。",
	},
	kimi_web: {
		id: "kimi_web",
		label: "Kimi 网页端",
		url: "https://www.kimi.com",
		disclosure: "本地浏览器子智能体访问 Kimi 网页端真实采集，与云端 API 口径严格分离。",
	},
	doubao_web: {
		id: "doubao_web",
		label: "豆包网页端",
		url: "https://www.doubao.com/chat/",
		disclosure: "本地浏览器子智能体访问豆包网页端真实采集，与云端 API 口径严格分离。",
	},
	qwen_web: {
		id: "qwen_web",
		label: "通义千问网页端",
		url: "https://tongyi.aliyun.com/qianwen/",
		disclosure: "本地浏览器子智能体访问通义千问网页端真实采集，与云端 API 口径严格分离。",
	},
	yuanbao_web: {
		id: "yuanbao_web",
		label: "腾讯元宝网页端",
		url: "https://yuanbao.tencent.com",
		disclosure: "本地浏览器子智能体访问腾讯元宝网页端真实采集，与元宝搜索源 + 混元 API 口径严格分离。",
	},
	chatgpt_web: {
		id: "chatgpt_web",
		label: "ChatGPT 网页端",
		url: "https://chatgpt.com",
		disclosure: "本地浏览器子智能体访问 ChatGPT 网页端真实采集。",
	},
	perplexity_web: {
		id: "perplexity_web",
		label: "Perplexity 网页端",
		url: "https://www.perplexity.ai",
		disclosure: "本地浏览器子智能体访问 Perplexity 网页端真实采集。",
	},
	claude_web: {
		id: "claude_web",
		label: "Claude 网页端",
		url: "https://claude.ai",
		disclosure: "本地浏览器子智能体访问 Claude 网页端真实采集。",
	},
	gemini_web: {
		id: "gemini_web",
		label: "Gemini 网页端",
		url: "https://gemini.google.com",
		disclosure: "本地浏览器子智能体访问 Gemini 网页端真实采集。",
	},
};

export type LegacyConsumerSurface = "deepseek" | "kimi";
export type CapturePlatform = SearchProviderId | BrowserPlatformId | LegacyConsumerSurface;
export type CaptureMode = "consumer_surface" | "llm_search_api" | "agent_browser";
export type CapabilityVisibility = "available" | "partial" | "unavailable";

export const organizations = pgTable("organizations", {
	id: id("id"),
	authzVersion: integer("authz_version").notNull().default(0),
	name: text("name").notNull(),
	suspendedAt: timestamp("suspended_at", { withTimezone: true }),
	suspendedReason: text("suspended_reason"),
	createdAt,
	updatedAt,
});

export const projects = pgTable("projects", {
	id: id("id"),
	organizationId: text("organization_id")
		.notNull()
		.default("default")
		.references(() => organizations.id),
	name: text("name").notNull(),
	websiteUrl: text("website_url"),
	domain: text("domain"),
	region: text("region").notNull(),
	language: text("language").notNull(),
	businessFocus: text("business_focus"),
	industry: text("industry"),
	aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
	profile: jsonb("profile").$type<Record<string, unknown> | null>(),
	status: projectStatus("status").notNull().default("draft"),
	archivedAt: timestamp("archived_at", { withTimezone: true }),
	deletedAt: timestamp("deleted_at", { withTimezone: true }),
	confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
	createdAt,
	updatedAt,
});

export const promptLibraryQuestions = pgTable(
	"prompt_library_questions",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		industry: text("industry").notNull(),
		question: text("question").notNull(),
		intent: text("intent").notNull(),
		topic: text("topic"),
		persona: text("persona"),
		tags: jsonb("tags").$type<string[]>().notNull().default([]),
		createdBy: text("created_by"),
		archivedAt: timestamp("archived_at", { withTimezone: true }),
		createdAt,
		updatedAt,
	},
	(table) => [
		uniqueIndex("prompt_library_active_question_unique")
			.on(table.organizationId, table.industry, table.question)
			.where(sql`${table.archivedAt} IS NULL`),
		index("prompt_library_organization_industry_idx").on(table.organizationId, table.industry, table.createdAt),
	],
);

/**
 * 建档分析后对竞品候选的联网核实结论；`confirmed` 之外都在建档页标为“待确认”。
 * `pending` 表示核实在建档请求返回后仍在后台进行，前端据此轮询项目。
 */
export type CompetitorVerification = {
	status: "pending" | "confirmed" | "domain_mismatch" | "industry_mismatch" | "unverified";
	note: string | null;
	evidenceId: string | null;
	checkedAt: string;
};

export const competitors = pgTable(
	"competitors",
	{
		id: id("id"),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		domain: text("domain").notNull(),
		aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
		approved: boolean("approved").notNull().default(false),
		verification: jsonb("verification").$type<CompetitorVerification | null>(),
		archivedAt: timestamp("archived_at", { withTimezone: true }),
		createdAt,
	},
	(table) => [
		uniqueIndex("competitors_active_project_domain_unique")
			.on(table.projectId, table.domain)
			.where(sql`${table.archivedAt} IS NULL`),
	],
);

export const prompts = pgTable(
	"prompts",
	{
		id: id("id"),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		libraryQuestionId: text("library_question_id").references(() => promptLibraryQuestions.id, {
			onDelete: "set null",
		}),
		question: text("question").notNull(),
		intent: text("intent").notNull(),
		topic: text("topic"),
		persona: text("persona"),
		tags: jsonb("tags").$type<string[]>().notNull().default([]),
		approved: boolean("approved").notNull().default(false),
		position: integer("position").notNull(),
		archivedAt: timestamp("archived_at", { withTimezone: true }),
		createdAt,
	},
	(table) => [index("prompts_project_idx").on(table.projectId)],
);

export const websiteSnapshots = pgTable(
	"website_snapshots",
	{
		id: id("id"),
		projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
		url: text("url").notNull(),
		domain: text("domain").notNull(),
		title: text("title"),
		contentText: text("content_text").notNull(),
		structuredData: jsonb("structured_data").$type<unknown[]>().notNull().default([]),
		contentHash: text("content_hash").notNull(),
		artifactKey: text("artifact_key"),
		fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
		createdAt,
	},
	(table) => [index("website_snapshots_project_idx").on(table.projectId)],
);

export type WebsiteAuditResult = {
	schemaVersion?: "geo.website-audit.v2";
	customer?: { name: string; websiteUrl: string | null; region: string; language: string; industry: string | null };
	evidence?: Array<{
		id: string;
		kind: "homepage" | "robots" | "sitemap" | "llms" | "screenshot" | "report";
		url: string | null;
		objectKey: string | null;
		contentType: string;
		contentHash: string | null;
		status: number | null;
		error: string | null;
		excerpt?: string;
	}>;
	screenshotMode?: "static_html_scripts_disabled" | "restricted_browser_render";
	limitations?: string[];
	requestedUrl: string;
	checkedAt: string;
	verdict: "ready" | "ready_with_warnings" | "blocked";
	score: number | null;
	transport: {
		https: { ok: boolean; status: number | null; error: string | null };
		httpFallback: { checked: boolean; ok: boolean; status: number | null; error: string | null };
		browserFallback: { checked: boolean; ok: boolean; status: number | null; error: string | null };
	};
	homepage: {
		auditedUrl: string | null;
		auditedWith: "standard_audit" | "browser_fallback" | null;
		title: string | null;
		description: string | null;
		canonical: string | null;
		language: string | null;
		h1Count: number;
		h2Count: number;
		wordCount: number;
		structuredDataTypes: string[];
		hasContactSignals: boolean;
		hasBrandMention: boolean;
		contentHash: string | null;
	};
	discovery: {
		robots: { ok: boolean; status: number | null; blockedBots: string[]; error: string | null };
		sitemap: {
			ok: boolean;
			status: number | null;
			urlCount: number;
			error: string | null;
			urls?: string[];
			documents?: Array<{ url: string; kind: string; status: number | null; error: string | null; urlCount: number }>;
			limited?: boolean;
			htmlSitemapUrls?: string[];
			navigationLinkCount?: number;
		};
		llmsTxt: { ok: boolean; status: number | null; error: string | null };
	};
	checks: Array<{
		id: string;
		label: string;
		status: "pass" | "warning" | "fail" | "skip";
		detail: string;
		weight: number;
		selector?: string;
		recommendation?: string;
		verification?: string;
		evidenceIds?: string[];
	}>;
};

export const websiteAudits = pgTable(
	"website_audits",
	{
		id: id("id"),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		requestedUrl: text("requested_url").notNull(),
		result: jsonb("result").$type<WebsiteAuditResult>().notNull(),
		resultHash: text("result_hash").notNull(),
		checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
		createdAt,
	},
	(table) => [index("website_audits_project_idx").on(table.projectId, table.checkedAt)],
);

export type FrozenBatchConfig = {
	measurement?: FrozenMeasurementContract;
	project: {
		name: string;
		websiteUrl?: string | null;
		domain: string;
		region: string;
		language: string;
		industry?: string | null;
		aliases: string[];
	};
	competitors: Array<{ id: string; name: string; domain: string; aliases: string[] }>;
	prompts: Array<{
		id: string;
		question: string;
		intent: string;
		topic?: string | null;
		persona?: string | null;
		tags: string[];
	}>;
	platforms: CapturePlatform[];
	repeats: number;
	captureMode?: "llm_search_api" | "agent_browser";
	collectorVersion?: string;
	runnerVersion?: string;
	samplingMode?: "quick" | "formal";
	executionWindows?: string[];
	browserCapture?: {
		accountCategory: "anonymous" | "logged_in_user";
		sessionIsolation: "fresh_isolated_context";
		adapterVersion: string;
	};
	providers?: Array<{
		id: SearchProviderId;
		endpoint?: string;
		secondaryEndpoint?: string;
		model: string;
		protocol: string;
		searchToolVersion: string;
		searchStrategy: Record<string, unknown>;
		adapterVersion?: string;
	}>;
};

export const experimentBatches = pgTable(
	"experiment_batches",
	{
		id: id("id"),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		kind: batchKind("kind").notNull(),
		compareToBatchId: text("compare_to_batch_id"),
		status: batchStatus("status").notNull().default("draft"),
		config: jsonb("config").$type<FrozenBatchConfig>().notNull(),
		configHash: text("config_hash").notNull(),
		startedAt: timestamp("started_at", { withTimezone: true }),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		createdAt,
	},
	(table) => [index("batches_project_idx").on(table.projectId)],
);

export const collectorNodes = pgTable("collector_nodes", {
	id: id("id"),
	name: text("name").notNull(),
	tokenHash: text("token_hash").notNull(),
	version: text("version").notNull(),
	capabilities: jsonb("capabilities").$type<string[]>().notNull().default([]),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
	revokedAt: timestamp("revoked_at", { withTimezone: true }),
	createdAt,
});

export type CaptureJobPayload = {
	sampleKey?: string;
	projectId: string;
	batchId: string;
	promptId: string;
	prompt: string;
	platform: CapturePlatform;
	attempt: number;
	region: string;
	locale: string;
	brands: Array<{ id: string; name: string; aliases: string[] }>;
};

export type AgentPurpose =
	| "customer_profile"
	| "prompt_research"
	| "diagnosis"
	| "remediation"
	| "content_brief"
	| "report_narrative"
	| "quality_review"
	| "optimization_article";

export type AgentThinkingLevel = "minimal" | "low" | "medium" | "high" | "xhigh";
export const agentThinkingLevels: AgentThinkingLevel[] = ["minimal", "low", "medium", "high", "xhigh"];

export type AgentJobPayload = {
	runId: string;
	targetTaskId: string | null;
};

/** AI 工作台一次对话回合：用户消息或依赖对象完成后的自动续跑。 */
export type AgentSessionTurnPayload = {
	sessionId: string;
	trigger: "user" | "resume" | "answer";
	message: string | null;
};

export type AgentSessionStatus = "idle" | "running" | "waiting_user" | "waiting_job" | "done" | "failed";
export type AgentExecutionTarget = "server" | "desktop";
export type DesktopAgentTrigger = AgentSessionTurnPayload["trigger"];

/** 工作台 `propose_questions` 交给成员确认的候选问题；成员可改字、删行、加行后再确认。 */
export type ScopeProposalQuestion = {
	key: string;
	id: string | null;
	libraryQuestionId: string | null;
	question: string;
	intent: string;
	topic: string | null;
	persona: string | null;
	tags: string[];
	source: "existing" | "pending" | "library" | "research";
	evidenceIds: string[];
	selected: boolean;
};

export type ScopeProposalCompetitor = {
	key: string;
	id: string | null;
	name: string;
	domain: string;
	aliases: string[];
	selected: boolean;
};

export type ScopeProposal = {
	intro: string;
	questions: ScopeProposalQuestion[];
	competitors: ScopeProposalCompetitor[];
	industry: string | null;
};

export type AgentSessionWaiting =
	| {
			kind: "user";
			question: string;
			options: string[];
			multiple: boolean;
			toolCallId: string;
			/** 存在时表示等待成员确认候选问题表格，而不是普通问答；确认后由服务端直接写入监测范围。 */
			proposal?: ScopeProposal;
	  }
	| { kind: "batch"; id: string; label: string; toolCallId: string; stepKey?: string }
	| { kind: "agent_run"; id: string; label: string; toolCallId: string; stepKey?: string }
	| { kind: "report"; id: string; label: string; toolCallId: string; stepKey?: string };

export type AgentSessionPlanStep = {
	key: string;
	label: string;
	status: "pending" | "running" | "done" | "failed" | "skipped";
	ref?: string | null;
	detail?: string | null;
};

export type JobPayload =
	| CaptureJobPayload
	| AgentJobPayload
	| AgentSessionTurnPayload
	| { reportId: string }
	| { analysisId: string }
	| { runId: string; captureId: string };

export const jobs = pgTable(
	"jobs",
	{
		id: id("id"),
		type: text("type").notNull(),
		payload: jsonb("payload").$type<JobPayload>().notNull(),
		status: jobStatus("status").notNull().default("pending"),
		attempts: integer("attempts").notNull().default(0),
		maxAttempts: integer("max_attempts").notNull().default(3),
		availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
		leaseOwner: text("lease_owner"),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		lastError: text("last_error"),
		createdAt,
		updatedAt,
	},
	(table) => [
		index("jobs_claim_idx").on(table.status, table.availableAt, table.leaseExpiresAt),
		uniqueIndex("semantic_job_key")
			.on(sql`(${table.payload}->>'runId')`, sql`(${table.payload}->>'captureId')`)
			.where(sql`${table.type}='semantic_parse'`),
		uniqueIndex("answer_analysis_job_key")
			.on(sql`(${table.payload}->>'analysisId')`)
			.where(sql`${table.type}='answer_analysis'`),
	],
);

export const queryCaptures = pgTable(
	"query_captures",
	{
		id: id("id"),
		sampleKey: text("sample_key"),
		jobId: text("job_id")
			.notNull()
			.references(() => jobs.id),
		batchId: text("batch_id")
			.notNull()
			.references(() => experimentBatches.id, { onDelete: "cascade" }),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		promptId: text("prompt_id")
			.notNull()
			.references(() => prompts.id),
		platform: text("platform").$type<CapturePlatform>().notNull(),
		attempt: integer("attempt").notNull(),
		status: captureStatus("status").notNull(),
		answerText: text("answer_text"),
		brandMatches: jsonb("brand_matches").$type<unknown[]>().notNull().default([]),
		sources: jsonb("sources").$type<unknown[]>().notNull().default([]),
		queryFanOut: jsonb("query_fan_out").$type<string[]>().notNull().default([]),
		pageUrl: text("page_url"),
		screenshotKey: text("screenshot_key"),
		traceKey: text("trace_key"),
		contentHash: text("content_hash"),
		adapterVersion: text("adapter_version").notNull(),
		collectorNodeId: text("collector_node_id"),
		schemaVersion: text("schema_version").notNull().default("geo.query-capture.v1"),
		captureMode: text("capture_mode").$type<CaptureMode>().notNull().default("consumer_surface"),
		model: text("model"),
		protocol: text("protocol"),
		searchToolVersion: text("search_tool_version"),
		sourceVisibility: text("source_visibility").$type<CapabilityVisibility>().notNull().default("available"),
		fanoutVisibility: text("fanout_visibility").$type<CapabilityVisibility>().notNull().default("available"),
		rawArtifactKey: text("raw_artifact_key"),
		providerRequestId: text("provider_request_id"),
		usage: jsonb("usage").$type<Record<string, number> | null>(),
		costMicros: bigint("cost_micros", { mode: "number" }),
		latencyMs: integer("latency_ms"),
		executorId: text("executor_id"),
		failureCode: text("failure_code"),
		failureMessage: text("failure_message"),
		capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
		createdAt,
	},
	(table) => [
		uniqueIndex("captures_job_unique").on(table.jobId),
		uniqueIndex("capture_sample_key_idx").on(table.sampleKey).where(sql`${table.sampleKey} IS NOT NULL`),
		index("captures_batch_platform_idx").on(table.batchId, table.platform),
	],
);

export const diagnosisFindings = pgTable(
	"diagnosis_findings",
	{
		id: id("id"),
		metricSnapshotId: text("metric_snapshot_id").references((): AnyPgColumn => metricSnapshots.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		batchId: text("batch_id")
			.notNull()
			.references(() => experimentBatches.id, { onDelete: "cascade" }),
		category: text("category").notNull(),
		title: text("title").notNull(),
		detail: text("detail").notNull(),
		confidence: real("confidence").notNull(),
		evidenceIds: jsonb("evidence_ids").$type<string[]>().notNull(),
		targetPromptIds: jsonb("target_prompt_ids").$type<string[]>().notNull().default([]),
		recommendation: text("recommendation").notNull(),
		createdAt,
	},
	(table) => [index("findings_batch_idx").on(table.batchId)],
);

export const remediationTasks = pgTable(
	"remediation_tasks",
	{
		id: id("id"),
		metricSnapshotId: text("metric_snapshot_id").references((): AnyPgColumn => metricSnapshots.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		findingId: text("finding_id").references(() => diagnosisFindings.id, { onDelete: "set null" }),
		title: text("title").notNull(),
		detail: text("detail").notNull(),
		priority: text("priority").notNull(),
		status: text("status").notNull().default("todo"),
		owner: text("owner"),
		dueDate: timestamp("due_date", { withTimezone: true }),
		targetPromptIds: jsonb("target_prompt_ids").$type<string[]>().notNull().default([]),
		evidenceIds: jsonb("evidence_ids").$type<string[]>().notNull().default([]),
		expectedMetric: text("expected_metric").notNull(),
		acceptanceCriteria: text("acceptance_criteria").notNull(),
		contentBrief: text("content_brief"),
		draftContent: text("draft_content"),
		publishedUrl: text("published_url"),
		verifiedSnapshotId: text("verified_snapshot_id").references(() => websiteSnapshots.id),
		/** 技术类任务以重跑官网审计验收，记录通过时的审计 ID。 */
		verifiedAuditId: text("verified_audit_id").references(() => websiteAudits.id),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		createdAt,
		updatedAt,
	},
	(table) => [index("tasks_project_idx").on(table.projectId)],
);

export const monitoringSchedules = pgTable(
	"monitoring_schedules",
	{
		id: id("id"),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		enabled: boolean("enabled").notNull().default(false),
		frequencyDays: integer("frequency_days").notNull().default(7),
		platforms: jsonb("platforms").$type<CapturePlatform[]>().notNull().default([]),
		repeats: integer("repeats").notNull().default(3),
		samplingMode: text("sampling_mode").$type<"quick" | "formal">().notNull().default("formal"),
		executionWindows: jsonb("execution_windows").$type<string[]>().notNull().default([]),
		nextRunAt: timestamp("next_run_at", { withTimezone: true }),
		lastRunAt: timestamp("last_run_at", { withTimezone: true }),
		lastBatchId: text("last_batch_id").references(() => experimentBatches.id, { onDelete: "set null" }),
		/** 最近一次到期创建批次失败的原因；成功后清空。界面据此提示“已启用但未能运行”。 */
		lastError: text("last_error"),
		lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
		failureCount: integer("failure_count").notNull().default(0),
		createdAt,
		updatedAt,
	},
	(table) => [
		uniqueIndex("monitoring_schedules_project_unique").on(table.projectId),
		index("monitoring_schedules_due_idx").on(table.enabled, table.nextRunAt),
	],
);

export const attributionImports = pgTable(
	"attribution_imports",
	{
		id: id("id"),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		sourceType: text("source_type").notNull(),
		fileName: text("file_name").notNull(),
		rowCount: integer("row_count").notNull(),
		contentHash: text("content_hash").notNull(),
		importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		uniqueIndex("attribution_imports_project_hash_unique").on(table.projectId, table.contentHash),
		index("attribution_imports_project_idx").on(table.projectId, table.importedAt),
	],
);

export const attributionEvents = pgTable(
	"attribution_events",
	{
		id: id("id"),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		importId: text("import_id")
			.notNull()
			.references(() => attributionImports.id, { onDelete: "cascade" }),
		sourceType: text("source_type").notNull(),
		metric: text("metric").notNull(),
		value: real("value").notNull(),
		observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
		landingUrl: text("landing_url"),
		externalId: text("external_id"),
		channel: text("channel"),
		metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
		createdAt,
	},
	(table) => [index("attribution_events_project_date_idx").on(table.projectId, table.observedAt)],
);

export const settings = pgTable("settings", {
	key: text("key").primaryKey(),
	value: jsonb("value").$type<unknown>().notNull(),
	updatedAt,
});

export type ProviderSearchStrategy = {
	forced: boolean;
	returnSources: boolean;
	options?: Record<string, unknown>;
};

export const providerConfigs = pgTable(
	"provider_configs",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.default("default")
			.references(() => organizations.id, { onDelete: "cascade" }),
		providerId: text("provider_id").$type<SearchProviderId>().notNull(),
		enabled: boolean("enabled").notNull().default(false),
		model: text("model").notNull(),
		endpoint: text("endpoint").notNull(),
		protocol: text("protocol").notNull(),
		searchStrategy: jsonb("search_strategy").$type<ProviderSearchStrategy>().notNull().default({
			forced: true,
			returnSources: true,
		}),
		adapterVersion: text("adapter_version").notNull(),
		lastTestStatus: text("last_test_status"),
		lastTestMessage: text("last_test_message"),
		lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
		createdAt,
		updatedAt,
	},
	(table) => [uniqueIndex("provider_configs_organization_provider_unique").on(table.organizationId, table.providerId)],
);

export const encryptedCredentials = pgTable(
	"encrypted_credentials",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.default("default")
			.references(() => organizations.id, { onDelete: "cascade" }),
		credentialKey: text("credential_key").notNull(),
		ciphertext: text("ciphertext").notNull(),
		iv: text("iv").notNull(),
		authTag: text("auth_tag").notNull(),
		keyVersion: text("key_version").notNull(),
		createdAt,
		updatedAt,
	},
	(table) => [
		uniqueIndex("encrypted_credentials_organization_key_unique").on(table.organizationId, table.credentialKey),
	],
);

export type OrganizationRole = "admin" | "analyst" | "viewer";

export const users = pgTable(
	"users",
	{
		id: id("id"),
		credentialVersion: integer("credential_version").notNull().default(0),
		authzVersion: integer("authz_version").notNull().default(0),
		organizationId: text("organization_id")
			.notNull()
			.default("default")
			.references(() => organizations.id, { onDelete: "cascade" }),
		email: text("email").notNull(),
		displayName: text("display_name").notNull(),
		role: text("role").$type<OrganizationRole>().notNull(),
		isSuperAdmin: boolean("is_super_admin").notNull().default(false),
		allProjects: boolean("all_projects").notNull().default(false),
		passwordHash: text("password_hash").notNull(),
		disabledAt: timestamp("disabled_at", { withTimezone: true }),
		createdAt,
		updatedAt,
	},
	(table) => [
		uniqueIndex("users_organization_email_unique").on(table.organizationId, table.email),
		uniqueIndex("users_single_super_admin_unique").on(table.isSuperAdmin).where(sql`${table.isSuperAdmin} = true`),
	],
);

export type PermissionKind = "page" | "action";

export const permissions = pgTable("permissions", {
	key: text("key").primaryKey(),
	enabled: boolean("enabled").notNull().default(true),
	builtIn: boolean("built_in").notNull().default(false),
	parentKey: text("parent_key").references((): AnyPgColumn => permissions.key),
	kind: text("kind").$type<PermissionKind>().notNull(),
	groupLabel: text("group_label").notNull(),
	label: text("label").notNull(),
	navigationKey: text("navigation_key"),
	iconKey: text("icon_key"),
	systemOnly: boolean("system_only").notNull().default(false),
	desktopOnly: boolean("desktop_only").notNull().default(false),
	position: integer("position").notNull().default(0),
});

export const permissionRoutes = pgTable(
	"permission_routes",
	{
		id: id("id"),
		permissionKey: text("permission_key")
			.notNull()
			.references(() => permissions.key, { onDelete: "cascade" }),
		httpMethod: text("http_method").notNull(),
		pathPattern: text("path_pattern").notNull(),
		position: integer("position").notNull().default(0),
	},
	(table) => [
		uniqueIndex("permission_routes_policy_unique").on(table.permissionKey, table.httpMethod, table.pathPattern),
		index("permission_routes_method_idx").on(table.httpMethod, table.position),
	],
);

export const organizationPermissions = pgTable(
	"organization_permissions",
	{
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		permissionKey: text("permission_key")
			.notNull()
			.references(() => permissions.key, { onDelete: "cascade" }),
		grantedBy: text("granted_by").references(() => users.id, { onDelete: "set null" }),
		createdAt,
	},
	(table) => [uniqueIndex("organization_permissions_unique").on(table.organizationId, table.permissionKey)],
);

export const roles = pgTable(
	"roles",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		description: text("description"),
		isSystem: boolean("is_system").notNull().default(false),
		systemKey: text("system_key").$type<"admin" | "analyst" | "viewer" | null>(),
		createdAt,
		updatedAt,
	},
	(table) => [
		uniqueIndex("roles_organization_name_unique").on(table.organizationId, table.name),
		uniqueIndex("roles_organization_system_key_unique")
			.on(table.organizationId, table.systemKey)
			.where(sql`${table.systemKey} IS NOT NULL`),
		check(
			"roles_system_key_check",
			sql`${table.systemKey} IS NULL OR ${table.systemKey} IN ('admin','analyst','viewer')`,
		),
	],
);

export const rolePermissions = pgTable(
	"role_permissions",
	{
		roleId: text("role_id")
			.notNull()
			.references(() => roles.id, { onDelete: "cascade" }),
		permissionKey: text("permission_key")
			.notNull()
			.references(() => permissions.key, { onDelete: "cascade" }),
	},
	(table) => [uniqueIndex("role_permissions_unique").on(table.roleId, table.permissionKey)],
);

export const userRoles = pgTable(
	"user_roles",
	{
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		roleId: text("role_id")
			.notNull()
			.references(() => roles.id, { onDelete: "cascade" }),
	},
	(table) => [
		uniqueIndex("user_roles_unique").on(table.userId, table.roleId),
		index("user_roles_role_idx").on(table.roleId),
	],
);

export const userProjectAccess = pgTable(
	"user_project_access",
	{
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
	},
	(table) => [
		uniqueIndex("user_project_access_unique").on(table.userId, table.projectId),
		index("user_project_access_project_idx").on(table.projectId),
	],
);

export const sessions = pgTable(
	"sessions",
	{
		id: id("id"),
		credentialVersion: integer("credential_version").notNull().default(0),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		tokenHash: text("token_hash").notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		createdAt,
	},
	(table) => [
		uniqueIndex("sessions_token_unique").on(table.tokenHash),
		index("sessions_lookup_idx").on(table.expiresAt),
	],
);

export const auditLogs = pgTable(
	"audit_logs",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.default("default")
			.references(() => organizations.id, { onDelete: "cascade" }),
		actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
		action: text("action").notNull(),
		targetType: text("target_type").notNull(),
		targetId: text("target_id"),
		metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
		createdAt,
	},
	(table) => [index("audit_logs_organization_idx").on(table.organizationId, table.createdAt)],
);

export type ServiceLogLevel = "debug" | "info" | "warn" | "error";

export const serviceLogs = pgTable(
	"service_logs",
	{
		id: id("id"),
		organizationId: text("organization_id"),
		service: text("service").notNull(),
		level: text("level").$type<ServiceLogLevel>().notNull(),
		event: text("event").notNull(),
		message: text("message").notNull(),
		traceId: text("trace_id"),
		projectId: text("project_id"),
		metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
		occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
		createdAt,
	},
	(table) => [
		index("service_logs_organization_time_idx").on(table.organizationId, table.occurredAt),
		index("service_logs_service_level_time_idx").on(table.service, table.level, table.occurredAt),
		index("service_logs_trace_idx").on(table.traceId),
	],
);

export const agentRuns = pgTable(
	"agent_runs",
	{
		id: id("id"),
		executionActor: jsonb("execution_actor").$type<ExecutionActor>().notNull().default({ kind: "unassigned" }),
		metricSnapshotId: text("metric_snapshot_id").references((): AnyPgColumn => metricSnapshots.id),
		baselineMetricSnapshotId: text("baseline_metric_snapshot_id").references((): AnyPgColumn => metricSnapshots.id),
		organizationId: text("organization_id")
			.notNull()
			.default("default")
			.references(() => organizations.id, { onDelete: "cascade" }),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		batchId: text("batch_id").references(() => experimentBatches.id, { onDelete: "set null" }),
		purpose: text("purpose").$type<AgentPurpose>().notNull(),
		status: text("status").notNull(),
		model: text("model").notNull(),
		promptVersion: text("prompt_version").notNull(),
		evidenceIds: jsonb("evidence_ids").$type<string[]>().notNull().default([]),
		toolTrace: jsonb("tool_trace").$type<unknown[]>().notNull().default([]),
		usage: jsonb("usage").$type<Record<string, number> | null>(),
		costMicros: bigint("cost_micros", { mode: "number" }),
		draft: jsonb("draft").$type<Record<string, unknown> | null>(),
		errorMessage: text("error_message"),
		approvedBy: text("approved_by").references(() => users.id, { onDelete: "set null" }),
		approvedAt: timestamp("approved_at", { withTimezone: true }),
		sessionId: text("session_id"),
		approvedVia: text("approved_via"),
		thinkingLevel: text("thinking_level").$type<AgentThinkingLevel>(),
		targetRef: jsonb("target_ref").$type<Record<string, unknown> | null>(),
		createdAt,
		completedAt: timestamp("completed_at", { withTimezone: true }),
	},
	(table) => [index("agent_runs_project_idx").on(table.projectId, table.createdAt)],
);

export const agentSessions = pgTable(
	"agent_sessions",
	{
		id: id("id"),
		executionActor: jsonb("execution_actor").$type<ExecutionActor>().notNull().default({ kind: "unassigned" }),
		cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
		organizationId: text("organization_id")
			.notNull()
			.default("default")
			.references(() => organizations.id, { onDelete: "cascade" }),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		title: text("title").notNull(),
		status: text("status").$type<AgentSessionStatus>().notNull().default("idle"),
		autoApprove: boolean("auto_approve").notNull().default(true),
		model: text("model"),
		thinkingLevel: text("thinking_level").$type<AgentThinkingLevel>(),
		webSearchEnabled: boolean("web_search_enabled").notNull().default(true),
		executionTarget: text("execution_target").$type<AgentExecutionTarget>().notNull().default("server"),
		desktopPendingTrigger: text("desktop_pending_trigger").$type<DesktopAgentTrigger>(),
		desktopPendingMessage: text("desktop_pending_message"),
		desktopTurnStartIndex: integer("desktop_turn_start_index"),
		desktopRunId: text("desktop_run_id"),
		desktopClientId: text("desktop_client_id"),
		desktopLeaseExpiresAt: timestamp("desktop_lease_expires_at", { withTimezone: true }),
		eventSeq: integer("event_seq").notNull().default(0),
		transcript: jsonb("transcript").$type<unknown[]>().notNull().default([]),
		plan: jsonb("plan").$type<AgentSessionPlanStep[]>().notNull().default([]),
		waiting: jsonb("waiting").$type<AgentSessionWaiting | null>(),
		currentBatchId: text("current_batch_id").references(() => experimentBatches.id, { onDelete: "set null" }),
		usage: jsonb("usage").$type<Record<string, number> | null>(),
		errorMessage: text("error_message"),
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		createdAt,
		updatedAt,
		lastTurnAt: timestamp("last_turn_at", { withTimezone: true }),
	},
	(table) => [
		index("agent_sessions_project_idx").on(table.projectId, table.createdAt),
		index("agent_sessions_status_idx").on(table.status),
	],
);

export const agentSessionEvents = pgTable(
	"agent_session_events",
	{
		id: id("id"),
		sessionId: text("session_id")
			.notNull()
			.references(() => agentSessions.id, { onDelete: "cascade" }),
		seq: integer("seq").notNull(),
		type: text("type").notNull(),
		payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
		clientEventId: text("client_event_id"),
		createdAt,
	},
	(table) => [
		uniqueIndex("agent_session_events_seq_unique").on(table.sessionId, table.seq),
		uniqueIndex("agent_session_events_client_unique").on(table.sessionId, table.clientEventId),
	],
);

export const desktopAgentToolCalls = pgTable(
	"desktop_agent_tool_calls",
	{
		id: id("id"),
		sessionId: text("session_id")
			.notNull()
			.references(() => agentSessions.id, { onDelete: "cascade" }),
		toolCallId: text("tool_call_id").notNull(),
		toolName: text("tool_name").notNull(),
		args: jsonb("args").$type<Record<string, unknown>>().notNull(),
		argsHash: text("args_hash").notNull(),
		status: text("status").$type<"running" | "complete" | "failed">().notNull().default("running"),
		result: jsonb("result").$type<Record<string, unknown> | null>(),
		errorMessage: text("error_message"),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		createdAt,
		updatedAt,
		completedAt: timestamp("completed_at", { withTimezone: true }),
	},
	(table) => [
		uniqueIndex("desktop_agent_tool_calls_session_call_unique").on(table.sessionId, table.toolCallId),
		index("desktop_agent_tool_calls_session_idx").on(table.sessionId, table.createdAt),
	],
);

export type WebSearchStatus = "complete" | "search_not_triggered" | "no_answer" | "failed";
export type WebSearchSource = { url: string; title: string | null };

/** 平台设置“测试联网搜索”按模型记住的结果，保存在 settings `organization:<id>:web_search_tests`。 */
export type WebSearchModelTest = {
	status: "ok" | "failed";
	searchStatus: WebSearchStatus;
	toolChoice: "forced" | "auto";
	message: string | null;
	sourceCount: number;
	latencyMs: number;
	testedAt: string;
};

/** Agent `web_search` 工具的每次调用都是一条只追加的证据；草稿只能引用这里的 ID。 */
export const webSearchEvidence = pgTable(
	"web_search_evidence",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.default("default")
			.references(() => organizations.id, { onDelete: "cascade" }),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		sessionId: text("session_id").references(() => agentSessions.id, { onDelete: "set null" }),
		agentRunId: text("agent_run_id").references(() => agentRuns.id, { onDelete: "set null" }),
		backend: text("backend").notNull(),
		model: text("model").notNull(),
		query: text("query").notNull(),
		status: text("status").$type<WebSearchStatus>().notNull(),
		answerText: text("answer_text"),
		sources: jsonb("sources").$type<WebSearchSource[]>().notNull().default([]),
		searchQueries: jsonb("search_queries").$type<string[]>().notNull().default([]),
		rawResponse: jsonb("raw_response").$type<unknown>(),
		usage: jsonb("usage").$type<Record<string, number> | null>(),
		latencyMs: integer("latency_ms"),
		failureMessage: text("failure_message"),
		createdAt,
	},
	(table) => [
		index("web_search_evidence_project_idx").on(table.projectId, table.createdAt),
		index("web_search_evidence_session_idx").on(table.sessionId),
	],
);

export type OptimizationArticleStatus = "draft" | "reviewing" | "published";

export const optimizationArticles = pgTable(
	"optimization_articles",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.default("default")
			.references(() => organizations.id, { onDelete: "cascade" }),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		batchId: text("batch_id").references(() => experimentBatches.id, { onDelete: "set null" }),
		sourceRunId: text("source_run_id").references(() => agentRuns.id, { onDelete: "set null" }),
		narrativeRunId: text("narrative_run_id").references(() => agentRuns.id, { onDelete: "set null" }),
		recommendationIndex: integer("recommendation_index").notNull().default(0),
		recommendationTitle: text("recommendation_title").notNull(),
		recommendationAction: text("recommendation_action"),
		recommendationPriority: text("recommendation_priority"),
		title: text("title").notNull(),
		summary: text("summary"),
		status: text("status").$type<OptimizationArticleStatus>().notNull().default("draft"),
		contentMarkdown: text("content_markdown").notNull().default(""),
		publicationPlan: jsonb("publication_plan").$type<Record<string, unknown>>(),
		outline: jsonb("outline").$type<string[]>().notNull().default([]),
		factGaps: jsonb("fact_gaps").$type<string[]>().notNull().default([]),
		evidenceIds: jsonb("evidence_ids").$type<string[]>().notNull().default([]),
		targetPromptIds: jsonb("target_prompt_ids").$type<string[]>().notNull().default([]),
		publishedUrl: text("published_url"),
		deletedAt: timestamp("deleted_at", { withTimezone: true }),
		version: integer("version").notNull().default(1),
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		createdAt,
		updatedAt,
	},
	(table) => [
		index("optimization_articles_project_idx").on(table.projectId, table.createdAt),
		uniqueIndex("optimization_articles_narrative_idx")
			.on(table.narrativeRunId, table.recommendationIndex)
			.where(sql`${table.narrativeRunId} IS NOT NULL AND ${table.deletedAt} IS NULL`),
	],
);

export type ReportType = "quick_audit" | "remediation" | "retest";

export const reportSnapshots = pgTable(
	"report_snapshots",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.default("default")
			.references(() => organizations.id, { onDelete: "cascade" }),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		batchId: text("batch_id").references(() => experimentBatches.id, { onDelete: "set null" }),
		compareToBatchId: text("compare_to_batch_id").references(() => experimentBatches.id, { onDelete: "set null" }),
		reportType: text("report_type").$type<ReportType>().notNull(),
		schemaVersion: text("schema_version").notNull(),
		title: text("title").notNull(),
		payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
		payloadHash: text("payload_hash").notNull(),
		pdfArtifactKey: text("pdf_artifact_key"),
		wordArtifactKey: text("word_artifact_key"),
		createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
		createdAt,
	},
	(table) => [index("report_snapshots_project_idx").on(table.projectId, table.createdAt)],
);

export const reportShares = pgTable("report_shares", {
	id: id("id"),
	reportId: text("report_id")
		.notNull()
		.references(() => reportSnapshots.id, { onDelete: "cascade" }),
	tokenHash: text("token_hash").notNull().unique(),
	expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
	revokedAt: timestamp("revoked_at", { withTimezone: true }),
	createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
	createdAt,
});

export const driftAlerts = pgTable(
	"drift_alerts",
	{
		id: id("id"),
		metricSnapshotId: text("metric_snapshot_id").references((): AnyPgColumn => metricSnapshots.id),
		baselineMetricSnapshotId: text("baseline_metric_snapshot_id").references((): AnyPgColumn => metricSnapshots.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		batchId: text("batch_id")
			.notNull()
			.references(() => experimentBatches.id, { onDelete: "cascade" }),
		providerId: text("provider_id").$type<SearchProviderId>().notNull(),
		metric: text("metric").notNull(),
		previousValue: real("previous_value"),
		currentValue: real("current_value"),
		severity: text("severity").notNull(),
		evidenceIds: jsonb("evidence_ids").$type<string[]>().notNull().default([]),
		acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
		createdAt,
	},
	(table) => [index("drift_alerts_project_idx").on(table.projectId, table.createdAt)],
);

export const projectCosts = pgTable(
	"project_costs",
	{
		id: id("id"),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		batchId: text("batch_id").references(() => experimentBatches.id, { onDelete: "set null" }),
		providerId: text("provider_id").notNull(),
		operation: text("operation").notNull(),
		usage: jsonb("usage").$type<Record<string, number> | null>(),
		costMicros: bigint("cost_micros", { mode: "number" }),
		occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [index("project_costs_project_idx").on(table.projectId, table.occurredAt)],
);

export const answerAnalysisRuns = pgTable(
	"answer_analysis_runs",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		batchId: text("batch_id")
			.notNull()
			.references(() => experimentBatches.id),
		captureId: text("capture_id")
			.notNull()
			.references(() => queryCaptures.id),
		contract: jsonb("contract").$type<AnswerAnalysisContract>().notNull(),
		contractHash: text("contract_hash").notNull(),
		inputHash: text("input_hash").notNull(),
		executionActor: jsonb("execution_actor").$type<ExecutionActor>().notNull(),
		status: text("status").notNull().default("queued"),
		selectedAttemptId: text("selected_attempt_id").references((): AnyPgColumn => answerAnalysisAttempts.id),
		errorMessage: text("error_message"),
		createdAt,
		updatedAt,
		completedAt: timestamp("completed_at", { withTimezone: true }),
	},
	(table) => [
		index("answer_analysis_capture_idx").on(table.captureId, table.createdAt.desc(), table.id.desc()),
		uniqueIndex("answer_analysis_active_idx").on(table.captureId).where(sql`${table.status} IN ('queued','running')`),
		check(
			"answer_analysis_runs_status_check",
			sql`${table.status} IN ('queued','running','ready','needs_review','failed')`,
		),
	],
);

export const answerAnalysisAttempts = pgTable(
	"answer_analysis_attempts",
	{
		id: id("id"),
		runId: text("run_id")
			.notNull()
			.references(() => answerAnalysisRuns.id),
		attempt: integer("attempt").notNull(),
		status: text("status").notNull(),
		result: jsonb("result").$type<AnswerAnalysisResult>(),
		validation: jsonb("validation").$type<string[]>().notNull(),
		rawResponse: jsonb("raw_response").notNull(),
		usage: jsonb("usage"),
		costMicros: bigint("cost_micros", { mode: "number" }),
		createdAt,
	},
	(table) => [
		uniqueIndex("answer_analysis_attempts_run_id_attempt_key").on(table.runId, table.attempt),
		check("answer_analysis_attempts_attempt_check", sql`${table.attempt}>0`),
		check("answer_analysis_attempts_status_check", sql`${table.status} IN ('valid','needs_review','failed')`),
	],
);

export const semanticParseRuns = pgTable(
	"semantic_parse_runs",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		batchId: text("batch_id")
			.notNull()
			.references(() => experimentBatches.id),
		contract: jsonb("contract").$type<FrozenMeasurementContract>().notNull(),
		contractHash: text("contract_hash").notNull(),
		status: text("status").notNull().default("queued"),
		currentMetricId: text("current_metric_id").references((): AnyPgColumn => metricSnapshots.id),
		errorMessage: text("error_message"),
		createdBy: text("created_by").references(() => users.id),
		createdAt,
		updatedAt,
		completedAt: timestamp("completed_at", { withTimezone: true }),
	},
	(t) => [
		index("semantic_runs_batch_idx").on(t.batchId, t.createdAt),
		check("semantic_parse_runs_status_check", sql`${t.status} IN ('queued','running','ready','partial','failed')`),
	],
);

export const semanticObservations = pgTable(
	"semantic_observations",
	{
		id: id("id"),
		runId: text("run_id")
			.notNull()
			.references(() => semanticParseRuns.id),
		captureId: text("capture_id")
			.notNull()
			.references(() => queryCaptures.id),
		contractHash: text("contract_hash").notNull(),
		passKind: text("pass_kind").notNull(),
		status: text("status").notNull(),
		observation: jsonb("observation"),
		validation: jsonb("validation").notNull(),
		rawArtifactKey: text("raw_artifact_key"),
		usage: jsonb("usage"),
		costMicros: bigint("cost_micros", { mode: "number" }),
		reviewedBy: text("reviewed_by").references(() => users.id),
		createdAt,
	},
	(t) => [
		index("semantic_observations_capture_idx").on(t.runId, t.captureId),
		check("semantic_observations_status_check", sql`${t.status} IN ('valid','needs_review','failed')`),
		check("semantic_observations_pass_kind_check", sql`${t.passKind} IN ('primary','review','human')`),
	],
);

export const semanticSelections = pgTable(
	"semantic_selections",
	{
		runId: text("run_id")
			.notNull()
			.references(() => semanticParseRuns.id),
		captureId: text("capture_id")
			.notNull()
			.references(() => queryCaptures.id),
		observationId: text("observation_id")
			.notNull()
			.references(() => semanticObservations.id),
	},
	(t) => [primaryKey({ columns: [t.runId, t.captureId] })],
);

export const metricSnapshots = pgTable(
	"metric_snapshots",
	{
		id: id("id"),
		runId: text("run_id")
			.notNull()
			.references(() => semanticParseRuns.id),
		batchId: text("batch_id")
			.notNull()
			.references(() => experimentBatches.id),
		algorithmVersion: text("algorithm_version").notNull(),
		contractHash: text("contract_hash").notNull(),
		inputHash: text("input_hash").notNull(),
		payload: jsonb("payload").notNull(),
		payloadHash: text("payload_hash").notNull(),
		status: text("status").notNull(),
		createdAt,
	},
	(t) => [
		uniqueIndex("metric_snapshots_run_input_idx").on(t.runId, t.inputHash),
		check("metric_snapshots_status_check", sql`${t.status} IN ('ready','limited','unavailable')`),
	],
);

export const measurementDriftObservations = pgTable(
	"measurement_drift_observations",
	{
		id: id("id"),
		baselineMetricId: text("baseline_metric_id")
			.notNull()
			.references(() => metricSnapshots.id),
		metricId: text("metric_id")
			.notNull()
			.references(() => metricSnapshots.id),
		providerId: text("provider_id").notNull(),
		metric: text("metric").notNull(),
		result: jsonb("result").notNull(),
		createdAt,
	},
	(t) => [uniqueIndex("measurement_drift_pair_idx").on(t.baselineMetricId, t.metricId, t.providerId, t.metric)],
);

export const authorizationPolicies = pgTable(
	"authorization_policies",
	{
		id: id("id"),
		policyKey: text("policy_key").notNull().unique(),
		kind: text("kind").$type<"http" | "artifact" | "execution">().notNull(),
		label: text("label").notNull(),
		httpMethod: text("http_method"),
		pathPattern: text("path_pattern"),
		anyOf: jsonb("any_of").$type<string[]>().notNull().default([]),
		allOf: jsonb("all_of").$type<string[]>().notNull().default([]),
		resourceType: text("resource_type").notNull().default("organization"),
		resourceParam: text("resource_param"),
		scope: text("scope").$type<"organization" | "project" | "system">().notNull(),
		ownerOnly: boolean("owner_only").notNull().default(false),
		systemOnly: boolean("system_only").notNull().default(false),
		allowSuspended: boolean("allow_suspended").notNull().default(false),
		enabled: boolean("enabled").notNull().default(true),
		builtIn: boolean("built_in").notNull().default(false),
		version: integer("version").notNull().default(1),
		createdAt,
		updatedAt,
	},
	(table) => [
		uniqueIndex("authorization_policies_http_unique").on(table.httpMethod, table.pathPattern),
		index("authorization_policies_kind_idx").on(table.kind, table.httpMethod),
	],
);

export const articleVersions = pgTable(
	"article_versions",
	{
		id: id("id"),
		articleId: text("article_id")
			.notNull()
			.references(() => optimizationArticles.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		version: integer("version").notNull(),
		snapshot: jsonb("snapshot").notNull(),
		createdAt,
	},
	(t) => [uniqueIndex("article_versions_article_version_idx").on(t.articleId, t.version)],
);
export const articleQualityRuns = pgTable(
	"article_quality_runs",
	{
		id: id("id"),
		articleId: text("article_id")
			.notNull()
			.references(() => optimizationArticles.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		articleVersion: integer("article_version").notNull(),
		contentHash: text("content_hash").notNull(),
		inputHash: text("input_hash").notNull(),
		snapshot: jsonb("snapshot").notNull(),
		sources: jsonb("sources").notNull(),
		contract: jsonb("contract").notNull(),
		executionActor: jsonb("execution_actor").$type<ExecutionActor>().notNull(),
		status: text("status").notNull().default("pending"),
		selectedAttemptId: text("selected_attempt_id"),
		errorMessage: text("error_message"),
		createdAt,
		updatedAt,
		completedAt: timestamp("completed_at", { withTimezone: true }),
	},
	(t) => [
		foreignKey({
			columns: [t.articleId, t.articleVersion],
			foreignColumns: [articleVersions.articleId, articleVersions.version],
		}),
		index("article_quality_runs_article_idx").on(t.articleId, t.createdAt, t.id),
		check("article_quality_runs_status_check", sql`${t.status} IN ('pending','running','failed','needs_review')`),
	],
);
export const articleQualityAttempts = pgTable(
	"article_quality_attempts",
	{
		id: id("id"),
		runId: text("run_id")
			.notNull()
			.references(() => articleQualityRuns.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		attempt: integer("attempt").notNull(),
		result: jsonb("result"),
		validation: jsonb("validation").notNull().default([]),
		rawResponse: jsonb("raw_response").notNull(),
		eligible: boolean("eligible").notNull().default(false),
		usage: jsonb("usage"),
		createdAt,
	},
	(t) => [uniqueIndex("article_quality_attempts_run_attempt_idx").on(t.runId, t.attempt)],
);
export const articleQualityReviews = pgTable(
	"article_quality_reviews",
	{
		id: id("id"),
		runId: text("run_id")
			.notNull()
			.references(() => articleQualityRuns.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		decision: text("decision").notNull(),
		note: text("note").notNull(),
		actor: jsonb("actor").$type<ExecutionActor>().notNull(),
		createdAt,
	},
	(t) => [check("article_quality_reviews_decision_check", sql`${t.decision} IN ('approve','reject')`)],
);
export const articleEditorialReviews = pgTable(
	"article_editorial_reviews",
	{
		id: id("id"),
		articleId: text("article_id")
			.notNull()
			.references(() => optimizationArticles.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		articleVersion: integer("article_version").notNull(),
		contentHash: text("content_hash").notNull(),
		decision: text("decision").notNull(),
		note: text("note").notNull(),
		actor: jsonb("actor").$type<ExecutionActor>().notNull(),
		createdAt,
	},
	(t) => [
		foreignKey({
			columns: [t.articleId, t.articleVersion],
			foreignColumns: [articleVersions.articleId, articleVersions.version],
		}),
		check("article_editorial_reviews_decision_check", sql`${t.decision} IN ('approve','reject')`),
	],
);
export const customerKnowledgeAssets = pgTable(
	"customer_knowledge_assets",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		title: text("title").notNull(),
		kind: text("kind").notNull(),
		status: text("status").notNull().default("draft"),
		currentRevision: integer("current_revision").notNull().default(1),
		createdBy: text("created_by").references(() => users.id),
		createdAt,
		updatedAt,
	},
	(t) => [
		index("customer_knowledge_assets_project_idx").on(t.projectId, t.status, t.updatedAt),
		check("customer_knowledge_assets_kind_check", sql`${t.kind} IN ('product','case','fact','material')`),
		check("customer_knowledge_assets_status_check", sql`${t.status} IN ('draft','approved','archived')`),
	],
);
export const customerKnowledgeRevisions = pgTable(
	"customer_knowledge_revisions",
	{
		id: id("id"),
		assetId: text("asset_id")
			.notNull()
			.references(() => customerKnowledgeAssets.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		revision: integer("revision").notNull(),
		title: text("title").notNull(),
		kind: text("kind").notNull(),
		content: text("content").notNull(),
		sourceUrl: text("source_url"),
		sourceNote: text("source_note").notNull(),
		validUntil: timestamp("valid_until", { withTimezone: true }),
		contentHash: text("content_hash").notNull(),
		createdBy: text("created_by").references(() => users.id),
		createdAt,
	},
	(t) => [uniqueIndex("customer_knowledge_revisions_asset_revision_idx").on(t.assetId, t.revision)],
);
export const customerKnowledgeReviews = pgTable(
	"customer_knowledge_reviews",
	{
		id: id("id"),
		revisionId: text("revision_id")
			.notNull()
			.references(() => customerKnowledgeRevisions.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		decision: text("decision").notNull(),
		note: text("note").notNull(),
		actor: jsonb("actor").$type<ExecutionActor>().notNull(),
		createdAt,
	},
	(t) => [check("customer_knowledge_reviews_decision_check", sql`${t.decision} IN ('approve','reject','archive')`)],
);
export const publicationChannels = pgTable("publication_channels", {
	id: id("id"),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id")
		.notNull()
		.references(() => projects.id),
	name: text("name").notNull(),
	platform: text("platform").notNull(),
	accountName: text("account_name").notNull(),
	profileUrl: text("profile_url"),
	targetUrl: text("target_url"),
	instructions: text("instructions").notNull().default(""),
	enabled: boolean("enabled").notNull().default(true),
	revision: integer("revision").notNull().default(1),
	createdAt,
	updatedAt,
});
export const publicationOrders = pgTable(
	"publication_orders",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id")
			.notNull()
			.references(() => projects.id),
		articleId: text("article_id")
			.notNull()
			.references(() => optimizationArticles.id),
		articleVersion: integer("article_version").notNull(),
		articleSnapshot: jsonb("article_snapshot").notNull(),
		channelId: text("channel_id")
			.notNull()
			.references(() => publicationChannels.id),
		channelSnapshot: jsonb("channel_snapshot").notNull(),
		assignedTo: text("assigned_to").references(() => users.id),
		scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
		status: text("status").notNull().default("draft"),
		notes: text("notes").notNull().default(""),
		revision: integer("revision").notNull().default(1),
		createdBy: text("created_by").references(() => users.id),
		createdAt,
		updatedAt,
		completedAt: timestamp("completed_at", { withTimezone: true }),
	},
	(t) => [
		foreignKey({
			columns: [t.articleId, t.articleVersion],
			foreignColumns: [articleVersions.articleId, articleVersions.version],
		}),
		index("publication_orders_project_idx").on(t.projectId, t.status, t.scheduledAt, t.createdAt),
		uniqueIndex("publication_orders_active_idx")
			.on(t.articleId, t.articleVersion, t.channelId)
			.where(sql`${t.status} NOT IN ('failed','cancelled')`),
		check(
			"publication_orders_status_check",
			sql`${t.status} IN ('draft','ready','in_progress','submitted','verified','failed','cancelled','outcome_unknown')`,
		),
	],
);
export const publicationReceipts = pgTable("publication_receipts", {
	id: id("id"),
	orderId: text("order_id")
		.notNull()
		.references(() => publicationOrders.id),
	projectId: text("project_id")
		.notNull()
		.references(() => projects.id),
	resultUrl: text("result_url").notNull(),
	note: text("note").notNull(),
	actor: jsonb("actor").$type<ExecutionActor>().notNull(),
	submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
});
export const publicationEvents = pgTable("publication_events", {
	id: id("id"),
	orderId: text("order_id")
		.notNull()
		.references(() => publicationOrders.id),
	projectId: text("project_id")
		.notNull()
		.references(() => projects.id),
	fromStatus: text("from_status"),
	toStatus: text("to_status").notNull(),
	note: text("note").notNull(),
	actor: jsonb("actor").$type<ExecutionActor>().notNull(),
	receiptId: text("receipt_id").references(() => publicationReceipts.id),
	createdAt,
});

// Multi-agent platform core (migration 0032). Organization is the only isolation boundary.
export const agentAdapters = ["acp", "cli-exec", "builtin"] as const;
export type AgentAdapter = (typeof agentAdapters)[number];
export type AgentTrustTier = "T1" | "T2";
export type AgentStatus = "pending" | "approved" | "disabled";
export type AgentTaskStatus = "pending" | "leased" | "complete" | "failed" | "cancelled";
export type AgentRunStatus = "running" | "complete" | "failed" | "expired";
/** Self-reported by the agent and never verified by the platform. */
export type DeclaredModel = { provider?: string; name?: string };
export type AgentRoutingMatch = { source: string; types: string[]; projectId?: string };
export type AgentRoutingTarget = { capability: string; agentId?: string; skill?: string };
export type AgentTaskBudget = {
	maxWallClockSeconds: number;
	maxToolCalls: number;
	maxOutputBytes: number;
	maxCostMicros: number | null;
};
export type MissionStatus = "planning" | "awaiting_confirmation" | "running" | "completed" | "cancelled";
export type AgentGateCategory =
	| "external_publish"
	| "budget_exceeded"
	| "data_export_or_delete"
	| "permission_or_secret"
	| "routing_or_gate_rule"
	| "public_knowledge";
export type AgentGateStatus = "pending" | "approved" | "rejected";
export type AgentTaskArtifactKind =
	| "article_draft"
	| "verification_summary"
	| "reply_draft"
	| "kb_proposal"
	| "capture_summary"
	| "task_note";
export type MissionPlanStep = {
	stepKey: string;
	title: string;
	capability: string;
	skill?: string | null;
	input?: Record<string, unknown>;
	allowedDomains?: string[];
};

export const agents = pgTable(
	"agents",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		name: text("name").notNull(),
		adapter: text("adapter").$type<AgentAdapter>().notNull(),
		command: jsonb("command").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		capabilities: jsonb("capabilities").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		declaredModel: jsonb("declared_model").$type<DeclaredModel | null>(),
		trustTier: text("trust_tier").$type<AgentTrustTier>().notNull(),
		status: text("status").$type<AgentStatus>().notNull().default("pending"),
		revision: integer("revision").notNull().default(1),
		createdBy: text("created_by").references(() => users.id),
		approvedBy: text("approved_by").references(() => users.id),
		approvedAt: timestamp("approved_at", { withTimezone: true }),
		createdAt,
		updatedAt,
	},
	(t) => [uniqueIndex("agents_org_name_idx").on(t.organizationId, t.name)],
);
export const agentVersions = pgTable(
	"agent_versions",
	{
		id: id("id"),
		agentId: text("agent_id")
			.notNull()
			.references(() => agents.id),
		revision: integer("revision").notNull(),
		snapshot: jsonb("snapshot").notNull(),
		actor: jsonb("actor").$type<ExecutionActor>().notNull(),
		createdAt,
	},
	(t) => [uniqueIndex("agent_versions_agent_revision_idx").on(t.agentId, t.revision)],
);
export const orgAgentSettings = pgTable("org_agent_settings", {
	organizationId: text("organization_id")
		.primaryKey()
		.references(() => organizations.id),
	masterAgentId: text("master_agent_id").references(() => agents.id),
	updatedBy: text("updated_by").references(() => users.id),
	updatedAt,
});
export const runners = pgTable(
	"runners",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		name: text("name").notNull(),
		tokenHash: text("token_hash").notNull().unique(),
		agentIds: jsonb("agent_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		maxConcurrency: integer("max_concurrency").notNull().default(1),
		status: text("status").$type<"active" | "revoked">().notNull().default("active"),
		lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
		createdBy: text("created_by").references(() => users.id),
		createdAt,
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
	},
	(t) => [uniqueIndex("runners_org_name_idx").on(t.organizationId, t.name)],
);
export const eventInbox = pgTable(
	"event_inbox",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		source: text("source").notNull(),
		type: text("type").notNull(),
		subject: jsonb("subject").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
		summary: text("summary").notNull().default(""),
		link: text("link"),
		dedupeKey: text("dedupe_key").notNull(),
		status: text("status").$type<"new" | "routed" | "ignored" | "failed">().notNull().default("new"),
		routeNote: text("route_note"),
		receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
		routedAt: timestamp("routed_at", { withTimezone: true }),
	},
	(t) => [uniqueIndex("event_inbox_dedupe_idx").on(t.organizationId, t.source, t.dedupeKey)],
);
export const routingRules = pgTable(
	"routing_rules",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		ruleKey: text("rule_key").notNull(),
		version: integer("version").notNull(),
		enabled: boolean("enabled").notNull().default(true),
		match: jsonb("match").$type<AgentRoutingMatch>().notNull(),
		target: jsonb("target").$type<AgentRoutingTarget>().notNull(),
		groupKey: text("group_key"),
		parallel: integer("parallel").notNull().default(1),
		tell: text("tell").$type<"needed" | "always" | "never">().notNull().default("needed"),
		createdBy: text("created_by").references(() => users.id),
		createdAt,
	},
	(t) => [uniqueIndex("routing_rules_key_version_idx").on(t.organizationId, t.ruleKey, t.version)],
);
export const agentTasks = pgTable(
	"agent_tasks",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		missionId: text("mission_id").references((): AnyPgColumn => missions.id),
		parentTaskId: text("parent_task_id").references((): AnyPgColumn => agentTasks.id),
		ruleKey: text("rule_key"),
		ruleVersion: integer("rule_version"),
		eventIds: jsonb("event_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		capability: text("capability").notNull(),
		skill: text("skill"),
		agentId: text("agent_id").references(() => agents.id),
		input: jsonb("input").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
		budget: jsonb("budget")
			.$type<AgentTaskBudget>()
			.notNull()
			.default(
				sql`'{"maxWallClockSeconds":300,"maxToolCalls":16,"maxOutputBytes":262144,"maxCostMicros":null}'::jsonb`,
			),
		allowedDomains: jsonb("allowed_domains").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		groupKey: text("group_key"),
		groupParallel: integer("group_parallel").notNull().default(1),
		status: text("status").$type<AgentTaskStatus>().notNull().default("pending"),
		attempts: integer("attempts").notNull().default(0),
		maxAttempts: integer("max_attempts").notNull().default(2),
		availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
		leaseOwner: text("lease_owner").references(() => runners.id),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		result: jsonb("result"),
		lastError: text("last_error"),
		createdAt,
		updatedAt,
		completedAt: timestamp("completed_at", { withTimezone: true }),
	},
	(t) => [index("agent_tasks_claim_idx").on(t.organizationId, t.status, t.availableAt, t.leaseExpiresAt)],
);
export const agentTaskRuns = pgTable(
	"agent_task_runs",
	{
		id: id("id"),
		taskId: text("task_id")
			.notNull()
			.references(() => agentTasks.id),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		runnerId: text("runner_id")
			.notNull()
			.references(() => runners.id),
		agentId: text("agent_id").references(() => agents.id),
		attempt: integer("attempt").notNull(),
		status: text("status").$type<AgentRunStatus>().notNull().default("running"),
		toolCallsCount: integer("tool_calls_count").notNull().default(0),
		isolationInfo: jsonb("isolation_info").$type<Record<string, unknown> | null>(),
		output: jsonb("output"),
		error: text("error"),
		reportedUsage: jsonb("reported_usage").$type<Record<string, unknown> | null>(),
		startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
	},
	(t) => [uniqueIndex("agent_task_runs_task_attempt_idx").on(t.taskId, t.attempt)],
);
export const missions = pgTable(
	"missions",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		title: text("title").notNull(),
		commandText: text("command_text").notNull(),
		status: text("status").$type<MissionStatus>().notNull().default("planning"),
		currentVersion: integer("current_version").notNull().default(0),
		confirmedVersion: integer("confirmed_version"),
		createdBy: text("created_by").references(() => users.id),
		confirmedBy: text("confirmed_by").references(() => users.id),
		confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
		createdAt,
		updatedAt,
	},
	(t) => [index("missions_org_status_idx").on(t.organizationId, t.status, t.createdAt)],
);
export const missionVersions = pgTable(
	"mission_versions",
	{
		id: id("id"),
		missionId: text("mission_id")
			.notNull()
			.references(() => missions.id),
		version: integer("version").notNull(),
		plan: jsonb("plan").$type<MissionPlanStep[]>().notNull().default(sql`'[]'::jsonb`),
		budget: jsonb("budget").$type<Partial<AgentTaskBudget>>().notNull().default(sql`'{}'::jsonb`),
		proposedBy: jsonb("proposed_by").$type<Record<string, unknown>>().notNull(),
		createdAt,
	},
	(t) => [uniqueIndex("mission_versions_mission_ver_idx").on(t.missionId, t.version)],
);
export const agentGates = pgTable(
	"agent_gates",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		missionId: text("mission_id").references(() => missions.id),
		taskId: text("task_id").references(() => agentTasks.id),
		runId: text("run_id").references(() => agentTaskRuns.id),
		requestedByAgentId: text("requested_by_agent_id").references(() => agents.id),
		category: text("category").$type<AgentGateCategory>().notNull(),
		title: text("title").notNull(),
		summary: text("summary").notNull().default(""),
		payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
		status: text("status").$type<AgentGateStatus>().notNull().default("pending"),
		decidedBy: text("decided_by").references(() => users.id),
		decisionNote: text("decision_note"),
		decidedAt: timestamp("decided_at", { withTimezone: true }),
		createdAt,
	},
	(t) => [index("agent_gates_org_status_idx").on(t.organizationId, t.status, t.createdAt)],
);
export const decisionRecords = pgTable(
	"decision_records",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		gateId: text("gate_id").references(() => agentGates.id),
		category: text("category").notNull(),
		decision: text("decision").$type<"approved" | "rejected">().notNull(),
		note: text("note").notNull().default(""),
		context: jsonb("context").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
		decidedBy: text("decided_by").references(() => users.id),
		decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [index("decision_records_org_idx").on(t.organizationId, t.decidedAt)],
);
export const agentTaskToolCalls = pgTable(
	"agent_task_tool_calls",
	{
		runId: text("run_id")
			.notNull()
			.references(() => agentTaskRuns.id),
		toolCallId: text("tool_call_id").notNull(),
		taskId: text("task_id")
			.notNull()
			.references(() => agentTasks.id),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		toolName: text("tool_name").notNull(),
		argsHash: text("args_hash").notNull(),
		status: text("status").$type<"complete" | "denied">().notNull(),
		response: jsonb("response").$type<Record<string, unknown>>().notNull(),
		createdAt,
	},
	(t) => [
		uniqueIndex("agent_task_tool_calls_pk_idx").on(t.runId, t.toolCallId),
		index("agent_task_tool_calls_task_idx").on(t.taskId, t.createdAt),
	],
);
export const agentTaskArtifacts = pgTable(
	"agent_task_artifacts",
	{
		id: id("id"),
		taskId: text("task_id")
			.notNull()
			.references(() => agentTasks.id),
		runId: text("run_id")
			.notNull()
			.references(() => agentTaskRuns.id),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		agentId: text("agent_id").references(() => agents.id),
		kind: text("kind").$type<AgentTaskArtifactKind>().notNull(),
		title: text("title").notNull(),
		content: jsonb("content").$type<Record<string, unknown>>().notNull(),
		citationRefs: jsonb("citation_refs").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		createdAt,
	},
	(t) => [index("agent_task_artifacts_task_idx").on(t.taskId, t.createdAt)],
);

export type KbLayer = "raw" | "wiki";
export type KbNoteType =
	| "customer_fact"
	| "product"
	| "case"
	| "faq"
	| "decision"
	| "answered_question"
	| "entity"
	| "topic"
	| "index"
	| "raw_source";
export type KbNoteStatus = "draft" | "approved" | "withdrawn" | "archived";
export type KbRiskTier = "low" | "medium" | "high";
export type KbReviewAction =
	| "auto_merge_low"
	| "auto_merge_medium"
	| "approve_internal"
	| "approve_public"
	| "reject"
	| "withdraw"
	| "archive"
	| "rollback";
export type KbSourceRef = {
	kind: "evidence" | "url" | "raw_note" | "legacy_asset";
	refId?: string;
	url?: string;
	note: string;
};

export const kbSchemaVersions = pgTable("kb_schema_versions", {
	id: id("id"),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id").references(() => projects.id),
	version: integer("version").notNull(),
	directories: jsonb("directories").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
	namingRules: text("naming_rules").notNull().default(""),
	templates: jsonb("templates").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
	linkRules: text("link_rules").notNull().default(""),
	qualityRules: text("quality_rules").notNull().default(""),
	createdBy: text("created_by").references(() => users.id),
	createdAt,
});

export const kbNotes = pgTable(
	"kb_notes",
	{
		id: id("id"),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		legacyAssetId: text("legacy_asset_id").references(() => customerKnowledgeAssets.id),
		slug: text("slug").notNull(),
		layer: text("layer").$type<KbLayer>().notNull(),
		noteType: text("note_type").$type<KbNoteType>().notNull(),
		title: text("title").notNull(),
		status: text("status").$type<KbNoteStatus>().notNull().default("draft"),
		usableForPublic: boolean("usable_for_public").notNull().default(false),
		currentRevision: integer("current_revision").notNull().default(1),
		activeRevision: integer("active_revision"),
		activeRevisionId: text("active_revision_id"),
		pendingRevisionId: text("pending_revision_id"),
		validUntil: timestamp("valid_until", { withTimezone: true }),
		createdBy: jsonb("created_by").$type<Record<string, unknown>>().notNull(),
		createdAt,
		updatedAt,
	},
	(t) => [index("kb_notes_org_project_status_idx").on(t.organizationId, t.projectId, t.status, t.updatedAt)],
);

export const kbNoteRevisions = pgTable(
	"kb_note_revisions",
	{
		id: id("id"),
		noteId: text("note_id")
			.notNull()
			.references(() => kbNotes.id),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		revision: integer("revision").notNull(),
		parentRevision: integer("parent_revision"),
		title: text("title").notNull(),
		noteType: text("note_type").$type<KbNoteType>().notNull(),
		contentMarkdown: text("content_markdown").notNull(),
		frontmatter: jsonb("frontmatter").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
		tags: jsonb("tags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		sources: jsonb("sources").$type<KbSourceRef[]>().notNull().default(sql`'[]'::jsonb`),
		links: jsonb("links").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		validUntil: timestamp("valid_until", { withTimezone: true }),
		riskTier: text("risk_tier").$type<KbRiskTier>().notNull(),
		requestedUsableForPublic: boolean("requested_usable_for_public").notNull().default(false),
		contentHash: text("content_hash").notNull(),
		author: jsonb("author").$type<Record<string, unknown>>().notNull(),
		createdAt,
	},
	(t) => [uniqueIndex("kb_note_revisions_note_rev_uq").on(t.noteId, t.revision)],
);

export const kbNoteReviews = pgTable(
	"kb_note_reviews",
	{
		id: id("id"),
		noteId: text("note_id")
			.notNull()
			.references(() => kbNotes.id),
		revisionId: text("revision_id")
			.notNull()
			.references(() => kbNoteRevisions.id),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		action: text("action").$type<KbReviewAction>().notNull(),
		usableForPublic: boolean("usable_for_public").notNull().default(false),
		note: text("note").notNull().default(""),
		actor: jsonb("actor").$type<Record<string, unknown>>().notNull(),
		createdAt,
	},
	(t) => [index("kb_note_reviews_note_idx").on(t.noteId, t.createdAt)],
);

export const kbLinks = pgTable(
	"kb_links",
	{
		sourceNoteId: text("source_note_id")
			.notNull()
			.references(() => kbNotes.id),
		targetSlug: text("target_slug").notNull(),
		targetNoteId: text("target_note_id").references(() => kbNotes.id),
		linkText: text("link_text").notNull().default(""),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organizations.id),
		projectId: text("project_id").references(() => projects.id),
		createdAt,
	},
	(t) => [uniqueIndex("kb_links_pk_idx").on(t.sourceNoteId, t.targetSlug)],
);

export type BrowserCaptureFailureCode =
	| "captcha_required"
	| "login_required"
	| "ui_changed"
	| "blocked"
	| "render_timeout"
	| "rate_limited";

export const browserCaptureProfiles = pgTable("browser_capture_profiles", {
	id: id("id"),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id").references(() => projects.id),
	name: text("name").notNull(),
	browserType: text("browser_type").$type<"chrome_cdp" | "webbridge" | "playwright_local">().notNull(),
	cdpUrl: text("cdp_url").notNull().default("http://127.0.0.1:9222"),
	accountCategory: text("account_category").$type<"anonymous" | "logged_in_user">().notNull().default("anonymous"),
	rateLimitPerMinute: integer("rate_limit_per_minute").notNull().default(6),
	dailyCap: integer("daily_cap").notNull().default(200),
	enabled: boolean("enabled").notNull().default(true),
	runtimeStatus: text("runtime_status")
		.$type<"unknown" | "ready" | "degraded" | "offline">()
		.notNull()
		.default("unknown"),
	diagnostics: jsonb("diagnostics").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
	lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
	updatedBy: jsonb("updated_by").$type<Record<string, unknown>>().notNull(),
	createdAt,
	updatedAt,
});

export const browserCaptures = pgTable("browser_captures", {
	id: id("id"),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id").references(() => projects.id),
	profileId: text("profile_id").references(() => browserCaptureProfiles.id),
	taskId: text("task_id").references(() => agentTasks.id),
	runId: text("run_id").references(() => agentTaskRuns.id),
	agentId: text("agent_id").references(() => agents.id),
	contractVersion: text("contract_version").notNull().default("geo.browser-capture.v1"),
	consumerAppEquivalent: boolean("consumer_app_equivalent").notNull().default(false),
	platform: text("platform").notNull(),
	queryText: text("query_text").notNull(),
	region: text("region").notNull().default("CN"),
	language: text("language").notNull().default("zh-CN"),
	accountCategory: text("account_category").$type<"anonymous" | "logged_in_user">().notNull().default("anonymous"),
	browserInfo: jsonb("browser_info").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
	status: text("status").$type<"complete" | "failed">().notNull(),
	failureCode: text("failure_code").$type<BrowserCaptureFailureCode | null>(),
	answerText: text("answer_text").notNull().default(""),
	visibleSources: jsonb("visible_sources").$type<Array<Record<string, unknown>>>().notNull().default(sql`'[]'::jsonb`),
	domSummaryHash: text("dom_summary_hash").notNull(),
	screenshotSha256: text("screenshot_sha256"),
	screenshotLocalRef: text("screenshot_local_ref"),
	dryRun: boolean("dry_run").notNull().default(false),
	capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
});

export const commentSources = pgTable("comment_sources", {
	id: id("id"),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id").references(() => projects.id),
	sourceKind: text("source_kind")
		.$type<"github_issues" | "wechat_official" | "x_replies" | "site_comments">()
		.notNull(),
	name: text("name").notNull(),
	targetRef: text("target_ref").notNull(),
	enabled: boolean("enabled").notNull().default(true),
	syncCursor: text("sync_cursor"),
	lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
	updatedBy: jsonb("updated_by").$type<Record<string, unknown>>().notNull(),
	createdAt,
	updatedAt,
});

export const commentThreads = pgTable("comment_threads", {
	id: id("id"),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id").references(() => projects.id),
	sourceId: text("source_id").references(() => commentSources.id),
	sourceKind: text("source_kind")
		.$type<"github_issues" | "wechat_official" | "x_replies" | "site_comments">()
		.notNull(),
	externalThreadId: text("external_thread_id").notNull(),
	articleId: text("article_id").references(() => optimizationArticles.id),
	title: text("title").notNull().default(""),
	threadUrl: text("thread_url"),
	classification: text("classification")
		.$type<"unclassified" | "question" | "feedback" | "spam" | "sensitive">()
		.notNull()
		.default("unclassified"),
	status: text("status")
		.$type<"open" | "awaiting_approval" | "approved_to_send" | "replied" | "ignored" | "escalated">()
		.notNull()
		.default("open"),
	messageCount: integer("message_count").notNull().default(0),
	lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
	createdAt,
	updatedAt,
});

export const commentMessages = pgTable("comment_messages", {
	id: id("id"),
	threadId: text("thread_id")
		.notNull()
		.references(() => commentThreads.id),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id").references(() => projects.id),
	externalMessageId: text("external_message_id").notNull(),
	authorHandle: text("author_handle").notNull().default("anonymous"),
	bodyText: text("body_text").notNull(),
	messageUrl: text("message_url"),
	postedAt: timestamp("posted_at", { withTimezone: true }).notNull().defaultNow(),
	ingestedAt: timestamp("ingested_at", { withTimezone: true }).notNull().defaultNow(),
});

export const replyDrafts = pgTable("reply_drafts", {
	id: id("id"),
	threadId: text("thread_id")
		.notNull()
		.references(() => commentThreads.id),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id").references(() => projects.id),
	taskId: text("task_id").references(() => agentTasks.id),
	runId: text("run_id").references(() => agentTaskRuns.id),
	agentId: text("agent_id").references(() => agents.id),
	version: integer("version").notNull(),
	replyMarkdown: text("reply_markdown").notNull(),
	citationRefs: jsonb("citation_refs").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
	escalatedNoBasis: boolean("escalated_no_basis").notNull().default(false),
	gateId: text("gate_id").references(() => agentGates.id),
	status: text("status")
		.$type<"pending_approval" | "approved" | "rejected" | "sent" | "superseded">()
		.notNull()
		.default("pending_approval"),
	approvedBy: text("approved_by").references(() => users.id),
	approvalNote: text("approval_note"),
	approvedAt: timestamp("approved_at", { withTimezone: true }),
	createdAt,
});

export const replyReceipts = pgTable("reply_receipts", {
	id: id("id"),
	draftId: text("draft_id")
		.notNull()
		.references(() => replyDrafts.id),
	threadId: text("thread_id")
		.notNull()
		.references(() => commentThreads.id),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id").references(() => projects.id),
	deliveryMode: text("delivery_mode").$type<"manual_human" | "agent_assisted_after_approval">().notNull(),
	externalReplyUrl: text("external_reply_url"),
	externalReplyId: text("external_reply_id"),
	vaultNoteId: text("vault_note_id").references(() => kbNotes.id),
	actor: jsonb("actor").$type<Record<string, unknown>>().notNull(),
	note: text("note").notNull().default(""),
	sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
});

export const verificationPolicies = pgTable("verification_policies", {
	id: id("id"),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id").references(() => projects.id),
	autoTriggerOnVerifiedReceipt: boolean("auto_trigger_on_verified_receipt").notNull().default(true),
	observationWindowHours: integer("observation_window_hours").notNull().default(24),
	publishAutomationLevel: text("publish_automation_level").$type<"L0" | "L1" | "L2">().notNull().default("L0"),
	updatedBy: jsonb("updated_by").$type<Record<string, unknown>>().notNull(),
	updatedAt,
});

export const publicationVerifications = pgTable("publication_verifications", {
	id: id("id"),
	organizationId: text("organization_id")
		.notNull()
		.references(() => organizations.id),
	projectId: text("project_id")
		.notNull()
		.references(() => projects.id),
	publicationOrderId: text("publication_order_id")
		.notNull()
		.references(() => publicationOrders.id),
	publicationReceiptId: text("publication_receipt_id").references(() => publicationReceipts.id),
	articleId: text("article_id")
		.notNull()
		.references(() => optimizationArticles.id),
	articleVersion: integer("article_version").notNull(),
	baselineBatchId: text("baseline_batch_id")
		.notNull()
		.references(() => experimentBatches.id),
	retestBatchId: text("retest_batch_id").references(() => experimentBatches.id),
	urlDomainVerified: boolean("url_domain_verified").notNull().default(false),
	contentMatchVerified: boolean("content_match_verified").notNull().default(false),
	status: text("status")
		.$type<"pending_window" | "retesting" | "limited" | "completed" | "failed">()
		.notNull()
		.default("pending_window"),
	windowEndsAt: timestamp("window_ends_at", { withTimezone: true }).notNull(),
	comparisonSummary: jsonb("comparison_summary").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
	nonCausalDisclosure: text("non_causal_disclosure").notNull(),
	triggeredBy: jsonb("triggered_by").$type<Record<string, unknown>>().notNull(),
	createdAt,
	updatedAt,
});

export const browserPlatformPolicies = pgTable("browser_platform_policies", {
	platform: text("platform").$type<BrowserPlatformId>().primaryKey(),
	maxConcurrency: integer("max_concurrency").notNull().default(1),
	minIntervalSeconds: integer("min_interval_seconds").notNull().default(10),
	dailyCap: integer("daily_cap").notNull().default(200),
	lastDispatchedAt: timestamp("last_dispatched_at", { withTimezone: true }),
	updatedAt,
});
