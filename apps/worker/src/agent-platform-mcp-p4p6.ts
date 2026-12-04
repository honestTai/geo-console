import {
	type BrowserCaptureFailureCode,
	configureBrowserCaptureProfile,
	configureCommentSource,
	configureVerificationPolicy,
	type Database,
	getBrowserCaptureStatus,
	getCommentSourcesStatus,
	getVerificationStatus,
	ingestCommentMessage,
	recordBrowserCapture,
	recordCommentReplyReceipt,
	refreshBrowserCaptureRuntime,
	submitCommentReplyDraft,
} from "@geo/core";
import { z } from "zod";
import { executePublicationVerificationTrigger } from "./agent-platform-extensions";
import type { McpToolDescriptor } from "./agent-platform-mcp";
import { AccessDeniedError } from "./authorization";

export type P4P6ToolContext = {
	runId: string;
	taskId: string;
	organizationId: string;
	projectId: string | null;
	capability: string;
	agentId: string | null;
};

export const P4_P6_MCP_TOOLS: readonly (McpToolDescriptor & { capabilityPrefix?: string })[] = [
	// P4: Browser Capture (modeled after douyin-video-mcp: status / configure / refresh_runtime / submit with dry_run)
	{
		name: "browser_capture_status",
		description: "查询本机浏览器采样配置、运行健康度及今日剩余采样配额（独立口径 geo.browser-capture.v1）",
		policyKey: "agent_platform.tool.browser_capture_status",
		roleScope: "both",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "configure_browser_capture",
		description:
			"【仅 capture.browser 执行 Agent】配置本机浏览器连接参数（如 Chrome CDP 回环地址或 WebBridge，禁传 Cookie/密码）",
		policyKey: "agent_platform.tool.configure_browser_capture",
		roleScope: "worker_only",
		capabilityPrefix: "capture.browser",
		inputSchema: {
			type: "object",
			required: ["name"],
			properties: {
				name: { type: "string" },
				browserType: { type: "string", enum: ["chrome_cdp", "webbridge", "playwright_local"] },
				cdpUrl: { type: "string" },
				accountCategory: { type: "string", enum: ["anonymous", "logged_in_user"] },
				rateLimitPerMinute: { type: "integer" },
				dailyCap: { type: "integer" },
				enabled: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "refresh_browser_runtime",
		description: "【仅 capture.browser 执行 Agent】上报本机浏览器运行态自检结果（ready / degraded / offline）",
		policyKey: "agent_platform.tool.refresh_browser_runtime",
		roleScope: "worker_only",
		capabilityPrefix: "capture.browser",
		inputSchema: {
			type: "object",
			required: ["profileId", "runtimeStatus"],
			properties: {
				profileId: { type: "string" },
				runtimeStatus: { type: "string", enum: ["ready", "degraded", "offline"] },
				diagnostics: { type: "object" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "submit_browser_capture",
		description:
			"【仅 capture.browser 执行 Agent】提交独立口径浏览器采样证据（遇验证码须如实报 captcha_required，支持 dryRun 预检）",
		policyKey: "agent_platform.tool.submit_browser_capture",
		roleScope: "worker_only",
		capabilityPrefix: "capture.browser",
		inputSchema: {
			type: "object",
			required: ["platform", "queryText", "status", "domSummaryHash"],
			properties: {
				profileId: { type: "string" },
				platform: { type: "string" },
				queryText: { type: "string" },
				region: { type: "string" },
				language: { type: "string" },
				accountCategory: { type: "string", enum: ["anonymous", "logged_in_user"] },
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
			},
			additionalProperties: false,
		},
	},
	// P5: Comment Reply Closed Loop
	{
		name: "comment_sources_status",
		description: "查询评论接入源（GitHub Issues / 公众号 / X / 站内留言）配置与待处理讨论串计数",
		policyKey: "agent_platform.tool.comment_sources_status",
		roleScope: "both",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "configure_comment_source",
		description: "【仅 reply.comment 执行 Agent】配置评论来源订阅参数与游标（禁传账号密码或 Cookie）",
		policyKey: "agent_platform.tool.configure_comment_source",
		roleScope: "worker_only",
		capabilityPrefix: "reply.comment",
		inputSchema: {
			type: "object",
			required: ["sourceKind", "name", "targetRef"],
			properties: {
				sourceKind: { type: "string", enum: ["github_issues", "wechat_official", "x_replies", "site_comments"] },
				name: { type: "string" },
				targetRef: { type: "string" },
				enabled: { type: "boolean" },
				syncCursor: { type: "string" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "ingest_comment_message",
		description: "【仅 reply.comment 执行 Agent】只读同步外部读者评论，自动去重合并讨论串并处理敏感升级",
		policyKey: "agent_platform.tool.ingest_comment_message",
		roleScope: "worker_only",
		capabilityPrefix: "reply.comment",
		inputSchema: {
			type: "object",
			required: ["sourceKind", "externalThreadId", "externalMessageId", "bodyText"],
			properties: {
				sourceId: { type: "string" },
				sourceKind: { type: "string", enum: ["github_issues", "wechat_official", "x_replies", "site_comments"] },
				externalThreadId: { type: "string" },
				externalMessageId: { type: "string" },
				articleId: { type: "string" },
				title: { type: "string" },
				threadUrl: { type: "string" },
				authorHandle: { type: "string" },
				bodyText: { type: "string" },
				messageUrl: { type: "string" },
				classification: { type: "string", enum: ["unclassified", "question", "feedback", "spam", "sensitive"] },
			},
			additionalProperties: false,
		},
	},
	{
		name: "submit_reply_draft",
		description: "【仅 reply.comment 执行 Agent】提交附带已批公开知识/证据引用的评论回复草稿，进入人工门禁待审",
		policyKey: "agent_platform.tool.submit_reply_draft",
		roleScope: "worker_only",
		capabilityPrefix: "reply.comment",
		inputSchema: {
			type: "object",
			required: ["threadId", "replyMarkdown"],
			properties: {
				threadId: { type: "string" },
				replyMarkdown: { type: "string" },
				citationRefs: { type: "array", items: { type: "string" } },
				escalatedNoBasis: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},
	{
		name: "record_reply_receipt",
		description:
			"【仅 reply.comment 执行 Agent】对已获人工批准的回复草稿登记发送回执并自动沉淀 answered_question 到知识库 Vault",
		policyKey: "agent_platform.tool.record_reply_receipt",
		roleScope: "worker_only",
		capabilityPrefix: "reply.comment",
		inputSchema: {
			type: "object",
			required: ["draftId"],
			properties: {
				draftId: { type: "string" },
				externalReplyUrl: { type: "string" },
				externalReplyId: { type: "string" },
				note: { type: "string" },
				dryRun: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},
	// P6: Auto-Verification Closed Loop
	{
		name: "verification_status",
		description: "查询待复测的已复核发布回执、自动验证策略及配对同配置观测变化（非因果声明）",
		policyKey: "agent_platform.tool.verification_status",
		roleScope: "both",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "configure_verification_policy",
		description: "【仅 verify.* 执行 Agent】配置发布后复测观测窗口小时数与发布自动化分级（L0/L1/L2）",
		policyKey: "agent_platform.tool.configure_verification_policy",
		roleScope: "worker_only",
		capabilityPrefix: "verify.",
		inputSchema: {
			type: "object",
			properties: {
				autoTriggerOnVerifiedReceipt: { type: "boolean" },
				observationWindowHours: { type: "integer" },
				publishAutomationLevel: { type: "string", enum: ["L0", "L1", "L2"] },
			},
			additionalProperties: false,
		},
	},
	{
		name: "trigger_publication_verification",
		description:
			"【仅 verify.* 执行 Agent】核对已复核发布回执域名并按基线完整 config 触发同配置复测（支持 dryRun 预检）",
		policyKey: "agent_platform.tool.trigger_publication_verification",
		roleScope: "worker_only",
		capabilityPrefix: "verify.",
		inputSchema: {
			type: "object",
			required: ["publicationOrderId"],
			properties: {
				publicationOrderId: { type: "string" },
				contentMatchVerified: { type: "boolean" },
				dryRun: { type: "boolean" },
			},
			additionalProperties: false,
		},
	},
];

export function matchesP4P6ToolCapability(
	tool: { roleScope: string; capabilityPrefix?: string },
	capability: string,
	isMasterRun: boolean,
): boolean {
	if (tool.roleScope === "both") return true;
	if (isMasterRun || capability === "orchestrate") return false;
	if (!tool.capabilityPrefix) return true;
	return tool.capabilityPrefix.endsWith(".")
		? capability.startsWith(tool.capabilityPrefix)
		: capability === tool.capabilityPrefix;
}

const configBrowserSchema = z.strictObject({
	name: z.string().trim().min(1).max(120),
	browserType: z.enum(["chrome_cdp", "webbridge", "playwright_local"]).optional(),
	cdpUrl: z.string().trim().max(300).optional(),
	accountCategory: z.enum(["anonymous", "logged_in_user"]).optional(),
	rateLimitPerMinute: z.int().min(1).max(60).optional(),
	dailyCap: z.int().min(1).max(5000).optional(),
	enabled: z.boolean().optional(),
});

const refreshBrowserSchema = z.strictObject({
	profileId: z.string().trim().min(1).max(120),
	runtimeStatus: z.enum(["ready", "degraded", "offline"]),
	diagnostics: z.record(z.string(), z.unknown()).optional(),
});

const submitBrowserCaptureSchema = z.strictObject({
	profileId: z.string().trim().min(1).max(120).optional(),
	platform: z.string().trim().min(1).max(80),
	queryText: z.string().trim().min(1).max(2000),
	region: z.string().trim().max(40).optional(),
	language: z.string().trim().max(40).optional(),
	accountCategory: z.enum(["anonymous", "logged_in_user"]).optional(),
	browserInfo: z.record(z.string(), z.unknown()).optional(),
	status: z.enum(["complete", "failed"]),
	failureCode: z
		.enum(["captcha_required", "login_required", "ui_changed", "blocked", "render_timeout", "rate_limited"])
		.optional(),
	answerText: z.string().max(120_000).optional(),
	visibleSources: z
		.array(
			z.strictObject({
				title: z.string().max(300).optional(),
				url: z.string().min(1).max(1000),
				cited: z.boolean().optional(),
			}),
		)
		.max(50)
		.optional(),
	domSummaryHash: z.string().trim().min(6).max(160),
	screenshotSha256: z.string().trim().max(160).optional(),
	screenshotLocalRef: z.string().trim().max(300).optional(),
	dryRun: z.boolean().optional(),
});

const configCommentSchema = z.strictObject({
	sourceKind: z.enum(["github_issues", "wechat_official", "x_replies", "site_comments"]),
	name: z.string().trim().min(1).max(120),
	targetRef: z.string().trim().min(1).max(300),
	enabled: z.boolean().optional(),
	syncCursor: z.string().trim().max(300).optional(),
});

const ingestCommentSchema = z.strictObject({
	sourceId: z.string().trim().min(1).max(120).optional(),
	sourceKind: z.enum(["github_issues", "wechat_official", "x_replies", "site_comments"]),
	externalThreadId: z.string().trim().min(1).max(200),
	externalMessageId: z.string().trim().min(1).max(200),
	articleId: z.string().trim().min(1).max(120).optional(),
	title: z.string().trim().max(240).optional(),
	threadUrl: z.string().trim().max(1000).optional(),
	authorHandle: z.string().trim().max(120).optional(),
	bodyText: z.string().trim().min(1).max(20_000),
	messageUrl: z.string().trim().max(1000).optional(),
	classification: z.enum(["unclassified", "question", "feedback", "spam", "sensitive"]).optional(),
});

const submitReplySchema = z.strictObject({
	threadId: z.string().trim().min(1).max(120),
	replyMarkdown: z.string().trim().min(1).max(20_000),
	citationRefs: z.array(z.string().trim().min(1).max(160)).max(32).optional(),
	escalatedNoBasis: z.boolean().optional(),
});

const recordReceiptSchema = z.strictObject({
	draftId: z.string().trim().min(1).max(120),
	externalReplyUrl: z.string().trim().max(1000).optional(),
	externalReplyId: z.string().trim().max(200).optional(),
	note: z.string().trim().max(2000).optional(),
	dryRun: z.boolean().optional(),
});

const configVerifySchema = z.strictObject({
	autoTriggerOnVerifiedReceipt: z.boolean().optional(),
	observationWindowHours: z.int().min(0).max(720).optional(),
	publishAutomationLevel: z.enum(["L0", "L1", "L2"]).optional(),
});

const triggerVerifySchema = z.strictObject({
	publicationOrderId: z.string().trim().min(1).max(120),
	contentMatchVerified: z.boolean().optional(),
	dryRun: z.boolean().optional(),
});

function assertCapabilityMatch(actual: string, expectedPrefix: string): void {
	const ok = expectedPrefix.endsWith(".") ? actual.startsWith(expectedPrefix) : actual === expectedPrefix;
	if (!ok) {
		throw new AccessDeniedError(`当前任务能力 ${actual} 不允许调用 ${expectedPrefix} 专属工具`);
	}
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Flat switch across P4-P6 registered MCP tool handlers with strict per-capability checks.
export async function executeP4P6McpTool(
	tx: Database,
	ctx: P4P6ToolContext,
	toolName: string,
	rawArgs: Record<string, unknown>,
): Promise<Record<string, unknown>> {
	const actor = { kind: "agent" as const, id: ctx.agentId ?? "unknown", runId: ctx.runId };

	switch (toolName) {
		case "browser_capture_status":
			return getBrowserCaptureStatus(tx, ctx.organizationId, ctx.projectId);
		case "configure_browser_capture": {
			assertCapabilityMatch(ctx.capability, "capture.browser");
			const args = configBrowserSchema.parse(rawArgs);
			const profile = await configureBrowserCaptureProfile(tx, {
				organizationId: ctx.organizationId,
				projectId: ctx.projectId,
				...args,
				actor,
			});
			return { profile };
		}
		case "refresh_browser_runtime": {
			assertCapabilityMatch(ctx.capability, "capture.browser");
			const args = refreshBrowserSchema.parse(rawArgs);
			const profile = await refreshBrowserCaptureRuntime(tx, {
				organizationId: ctx.organizationId,
				profileId: args.profileId,
				runtimeStatus: args.runtimeStatus,
				diagnostics: args.diagnostics,
			});
			return { profile };
		}
		case "submit_browser_capture": {
			assertCapabilityMatch(ctx.capability, "capture.browser");
			const args = submitBrowserCaptureSchema.parse(rawArgs);
			return recordBrowserCapture(tx, {
				organizationId: ctx.organizationId,
				projectId: ctx.projectId,
				profileId: args.profileId ?? null,
				taskId: ctx.taskId,
				runId: ctx.runId,
				agentId: ctx.agentId,
				platform: args.platform,
				queryText: args.queryText,
				region: args.region,
				language: args.language,
				accountCategory: args.accountCategory,
				browserInfo: args.browserInfo,
				status: args.status,
				failureCode: (args.failureCode as BrowserCaptureFailureCode | undefined) ?? null,
				answerText: args.answerText,
				visibleSources: args.visibleSources,
				domSummaryHash: args.domSummaryHash,
				screenshotSha256: args.screenshotSha256 ?? null,
				screenshotLocalRef: args.screenshotLocalRef ?? null,
				dryRun: args.dryRun,
			});
		}
		case "comment_sources_status":
			return getCommentSourcesStatus(tx, ctx.organizationId, ctx.projectId);
		case "configure_comment_source": {
			assertCapabilityMatch(ctx.capability, "reply.comment");
			const args = configCommentSchema.parse(rawArgs);
			const source = await configureCommentSource(tx, {
				organizationId: ctx.organizationId,
				projectId: ctx.projectId,
				...args,
				actor,
			});
			return { source };
		}
		case "ingest_comment_message": {
			assertCapabilityMatch(ctx.capability, "reply.comment");
			const args = ingestCommentSchema.parse(rawArgs);
			return ingestCommentMessage(tx, {
				organizationId: ctx.organizationId,
				projectId: ctx.projectId,
				...args,
			});
		}
		case "submit_reply_draft": {
			assertCapabilityMatch(ctx.capability, "reply.comment");
			const args = submitReplySchema.parse(rawArgs);
			return submitCommentReplyDraft(tx, {
				organizationId: ctx.organizationId,
				threadId: args.threadId,
				taskId: ctx.taskId,
				runId: ctx.runId,
				agentId: ctx.agentId,
				replyMarkdown: args.replyMarkdown,
				citationRefs: args.citationRefs,
				escalatedNoBasis: args.escalatedNoBasis,
			});
		}
		case "record_reply_receipt": {
			assertCapabilityMatch(ctx.capability, "reply.comment");
			const args = recordReceiptSchema.parse(rawArgs);
			return recordCommentReplyReceipt(tx, {
				organizationId: ctx.organizationId,
				draftId: args.draftId,
				deliveryMode: "agent_assisted_after_approval",
				externalReplyUrl: args.externalReplyUrl ?? null,
				externalReplyId: args.externalReplyId ?? null,
				note: args.note,
				dryRun: args.dryRun,
				actor,
			});
		}
		case "verification_status":
			return getVerificationStatus(tx, ctx.organizationId, ctx.projectId);
		case "configure_verification_policy": {
			assertCapabilityMatch(ctx.capability, "verify.");
			const args = configVerifySchema.parse(rawArgs);
			const policy = await configureVerificationPolicy(tx, {
				organizationId: ctx.organizationId,
				projectId: ctx.projectId,
				...args,
				actor,
			});
			return { policy };
		}
		case "trigger_publication_verification": {
			assertCapabilityMatch(ctx.capability, "verify.");
			const args = triggerVerifySchema.parse(rawArgs);
			return executePublicationVerificationTrigger(tx, {
				organizationId: ctx.organizationId,
				publicationOrderId: args.publicationOrderId,
				contentMatchVerified: args.contentMatchVerified ?? true,
				dryRun: Boolean(args.dryRun),
				actor,
			});
		}
		default:
			throw new Error(`unsupported_p4p6_tool:${toolName}`);
	}
}
