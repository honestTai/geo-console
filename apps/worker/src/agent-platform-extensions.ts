import { randomUUID } from "node:crypto";
import type { ExecutionActor, Principal } from "@geo/authorization";
import {
	BROWSER_CAPTURE_CONTRACT,
	type BrowserCaptureFailureCode,
	computeRetestPairedSummary,
	configureBrowserCaptureProfile,
	configureCommentSource,
	configureVerificationPolicy,
	type Database,
	decideCommentReplyDraft,
	getBrowserCaptureStatus,
	getCommentSourcesStatus,
	getVerificationStatus,
	ingestCommentMessage,
	NON_CAUSAL_VERIFICATION_DISCLOSURE,
	recordBrowserCapture,
	recordCommentReplyReceipt,
	refreshBrowserCaptureRuntime,
	submitCommentReplyDraft,
	verifyPublishedUrlMatchesDomain,
} from "@geo/core";
import { z } from "zod";
import { AccessDeniedError, principalForIdentity, withAuthorizedAction } from "./authorization";
import { type Paginated, type PaginationInput, paginated } from "./pagination";
import { assertProjectAccess } from "./project-state";
import { createBatch } from "./service";
import { HttpInputError } from "./utils";

const browserProfileInputSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).nullable().optional(),
	name: z.string().trim().min(1).max(120),
	browserType: z.enum(["chrome_cdp", "webbridge", "playwright_local"]).default("chrome_cdp"),
	cdpUrl: z.string().trim().max(300).default("http://127.0.0.1:9222"),
	accountCategory: z.enum(["anonymous", "logged_in_user"]).default("anonymous"),
	rateLimitPerMinute: z.int().min(1).max(60).default(6),
	dailyCap: z.int().min(1).max(5000).default(200),
	enabled: z.boolean().default(true),
});

const browserRuntimeInputSchema = z.strictObject({
	runtimeStatus: z.enum(["ready", "degraded", "offline"]),
	diagnostics: z.record(z.string(), z.unknown()).default({}),
});

const browserCaptureSubmitSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).nullable().optional(),
	profileId: z.string().trim().min(1).max(120).nullable().optional(),
	platform: z.string().trim().min(1).max(80),
	queryText: z.string().trim().min(1).max(1000),
	region: z.string().trim().max(60).optional(),
	language: z.string().trim().max(40).optional(),
	accountCategory: z.enum(["anonymous", "logged_in_user"]).optional(),
	browserInfo: z.record(z.string(), z.unknown()).optional(),
	status: z.enum(["complete", "failed"]),
	failureCode: z
		.enum(["captcha_required", "login_required", "ui_changed", "blocked", "render_timeout", "rate_limited"])
		.nullable()
		.optional(),
	answerText: z.string().max(120_000).optional(),
	visibleSources: z
		.array(
			z.strictObject({
				title: z.string().max(300).optional(),
				url: z.string().max(1000),
				cited: z.boolean().optional(),
			}),
		)
		.max(200)
		.optional(),
	domSummaryHash: z.string().trim().min(1).max(200),
	screenshotSha256: z.string().trim().max(200).nullable().optional(),
	screenshotLocalRef: z.string().trim().max(500).nullable().optional(),
	dryRun: z.boolean().default(false),
});

const commentIngestInputSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).nullable().optional(),
	sourceId: z.string().trim().min(1).max(120).nullable().optional(),
	sourceKind: z.enum(["github_issues", "wechat_official", "x_replies", "site_comments"]),
	externalThreadId: z.string().trim().min(1).max(240),
	externalMessageId: z.string().trim().min(1).max(240),
	articleId: z.string().trim().min(1).max(120).nullable().optional(),
	title: z.string().trim().max(300).optional(),
	threadUrl: z.string().trim().max(1000).nullable().optional(),
	authorHandle: z.string().trim().max(120).optional(),
	bodyText: z.string().trim().min(1).max(20_000),
	messageUrl: z.string().trim().max(1000).nullable().optional(),
	classification: z.enum(["unclassified", "question", "feedback", "spam", "sensitive"]).optional(),
});

const commentDraftSubmitSchema = z.strictObject({
	replyMarkdown: z.string().trim().min(1).max(20_000),
	citationRefs: z.array(z.string().trim().min(1)).max(50).default([]),
	escalatedNoBasis: z.boolean().default(false),
});

const commentSourceInputSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).nullable().optional(),
	sourceKind: z.enum(["github_issues", "wechat_official", "x_replies", "site_comments"]),
	name: z.string().trim().min(1).max(120),
	targetRef: z.string().trim().min(1).max(300),
	enabled: z.boolean().default(true),
});

const approveReplyDraftSchema = z.strictObject({
	decision: z.enum(["approved", "rejected"]),
	note: z.string().trim().max(2000).default(""),
});

const replyReceiptInputSchema = z.strictObject({
	externalReplyUrl: z.string().trim().max(1000).nullable().optional(),
	externalReplyId: z.string().trim().max(200).nullable().optional(),
	note: z.string().trim().max(2000).default(""),
	dryRun: z.boolean().default(false),
});

const verificationPolicyInputSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).nullable().optional(),
	autoTriggerOnVerifiedReceipt: z.boolean().default(true),
	observationWindowHours: z.int().min(0).max(720).default(24),
	publishAutomationLevel: z.enum(["L0", "L1", "L2"]).default("L0"),
});

const triggerVerificationInputSchema = z.strictObject({
	publicationOrderId: z.string().trim().min(1).max(120),
	contentMatchVerified: z.boolean().default(true),
	dryRun: z.boolean().default(false),
});

function assertScope(principal: Principal, projectId: string): void {
	if (!principal.systemAdmin && !principal.projects.all && !principal.projects.ids.includes(projectId)) {
		throw new AccessDeniedError("资源不存在", {
			allowed: false,
			reason: "wrong_project",
			policyId: null,
			revision: principal.revision,
		});
	}
}

async function ensureOrgProject(
	db: Database,
	principal: Principal,
	projectId: string,
	writable: boolean,
): Promise<void> {
	const row = (
		await db.query<{ id: string }>(
			"SELECT id FROM projects WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL",
			[projectId, principal.organizationId],
		)
	).rows[0];
	if (!row) {
		throw new AccessDeniedError("资源不存在", {
			allowed: false,
			reason: "missing_resource",
			policyId: null,
			revision: principal.revision,
		});
	}
	assertScope(principal, projectId);
	await assertProjectAccess(db, projectId, writable);
}

const EXTENSION_ERROR_MAP: Readonly<Record<string, { message: string; status: number }>> = {
	browser_credentials_forbidden: { message: "禁止向平台上传任何 Cookie、密码或会话令牌", status: 400 },
	browser_invalid_cdp_url: { message: "浏览器调试地址格式不合法", status: 400 },
	browser_cdp_must_be_loopback: {
		message: "CDP 远程调试地址仅允许指向本机回环地址（127.0.0.1 / localhost）",
		status: 400,
	},
	browser_profile_not_found: { message: "浏览器采样配置不存在", status: 404 },
	browser_profile_disabled: { message: "该浏览器采样配置当前处于停用状态", status: 409 },
	browser_capture_daily_cap_exceeded: { message: "已达到该平台今日浏览器采样次数上限", status: 429 },
	comment_source_credentials_forbidden: { message: "评论源标识禁止包含密码、Cookie 或密钥", status: 400 },
	comment_reply_citations_required: { message: "评论回复必须附已批准的知识库修订或采集证据引用", status: 400 },
	comment_reply_citations_invalid: {
		message: "评论引用必须为当前客户已人工核准对外使用（usableForPublic=true）且未过期的知识或完整证据",
		status: 409,
	},
	comment_reply_causal_claim_forbidden: {
		message: "回复内容不得承诺排名或宣称因果，请仅说明同条件观测变化与样本边界",
		status: 400,
	},
	comment_thread_sensitive_manual_only: { message: "敏感评论仅限人工直接处理，禁止自动草稿", status: 409 },
	reply_draft_not_found: { message: "回复草稿不存在", status: 404 },
	reply_draft_already_decided: { message: "该回复草稿已由人工处理", status: 409 },
	reply_draft_no_basis_cannot_send: { message: "无可靠依据的升级草稿不能直接批准外发", status: 409 },
	comment_reply_not_approved: { message: "回复草稿未经人工批准，禁止登记外发回执", status: 409 },
	comment_reply_citations_stale: { message: "该回复草稿引用的知识已被撤回或过期，请重新起草并审批", status: 409 },
};

export function translateExtensionDomainError(error: unknown): never {
	if (error instanceof HttpInputError || error instanceof AccessDeniedError) throw error;
	const code = error instanceof Error ? error.message : String(error);
	const mapped = EXTENSION_ERROR_MAP[code];
	if (mapped) throw new HttpInputError(mapped.message, mapped.status);
	throw error;
}

async function writeExtensionAudit(
	tx: Pick<Database, "query">,
	organizationId: string,
	actorUserId: string | null,
	action: string,
	targetType: string,
	targetId: string,
	metadata: Record<string, unknown>,
): Promise<void> {
	await tx.query(
		`INSERT INTO audit_logs (id,organization_id,actor_user_id,action,target_type,target_id,metadata)
		 VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
		[randomUUID(), organizationId, actorUserId, action, targetType, targetId, JSON.stringify(metadata)],
	);
}

// ============================================================================
// P4: Browser Capture Endpoints
// ============================================================================
export async function listPlatformBrowserProfiles(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	projectIdFilter?: string | null,
) {
	const principal = await principalForIdentity(database, identity);
	if (projectIdFilter) await ensureOrgProject(database, principal, projectIdFilter, false);
	return getBrowserCaptureStatus(database, principal.organizationId, projectIdFilter ?? null);
}

export async function savePlatformBrowserProfile(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = browserProfileInputSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.browser.manage",
			{ organizationId },
			async (tx, principal) => {
				const projectId = data.projectId ?? null;
				if (projectId) await ensureOrgProject(tx, principal, projectId, true);
				const profile = await configureBrowserCaptureProfile(tx, {
					organizationId,
					projectId,
					name: data.name,
					browserType: data.browserType,
					cdpUrl: data.cdpUrl,
					accountCategory: data.accountCategory,
					rateLimitPerMinute: data.rateLimitPerMinute,
					dailyCap: data.dailyCap,
					enabled: data.enabled,
					actor: { kind: "user", id: principal.userId ?? "local" },
				});
				await writeExtensionAudit(
					tx,
					organizationId,
					principal.userId,
					"agent_platform.browser_profile_saved",
					"browser_capture_profile",
					String(profile.id),
					{ name: data.name, browserType: data.browserType, projectId },
				);
				return profile;
			},
		);
	} catch (error) {
		translateExtensionDomainError(error);
	}
}

export async function refreshPlatformBrowserRuntime(
	database: Database,
	organizationId: string,
	profileId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = browserRuntimeInputSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.browser.manage",
			{ organizationId },
			async (tx, principal) => {
				const profile = await refreshBrowserCaptureRuntime(tx, {
					organizationId,
					profileId,
					runtimeStatus: data.runtimeStatus,
					diagnostics: data.diagnostics,
				});
				await writeExtensionAudit(
					tx,
					organizationId,
					principal.userId,
					"agent_platform.browser_runtime_refreshed",
					"browser_capture_profile",
					profileId,
					{ runtimeStatus: data.runtimeStatus },
				);
				return profile;
			},
		);
	} catch (error) {
		translateExtensionDomainError(error);
	}
}

export async function submitPlatformBrowserCapture(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = browserCaptureSubmitSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.browser.manage",
			{ organizationId },
			async (tx, principal) => {
				const projectId = data.projectId ?? null;
				if (projectId) await ensureOrgProject(tx, principal, projectId, true);
				const out = await recordBrowserCapture(tx, {
					organizationId,
					projectId,
					profileId: data.profileId ?? null,
					platform: data.platform,
					queryText: data.queryText,
					region: data.region,
					language: data.language,
					accountCategory: data.accountCategory,
					browserInfo: data.browserInfo,
					status: data.status,
					failureCode: (data.failureCode ?? null) as BrowserCaptureFailureCode | null,
					answerText: data.answerText,
					visibleSources: data.visibleSources,
					domSummaryHash: data.domSummaryHash,
					screenshotSha256: data.screenshotSha256 ?? null,
					screenshotLocalRef: data.screenshotLocalRef ?? null,
					dryRun: data.dryRun,
				});
				if (!data.dryRun) {
					await writeExtensionAudit(
						tx,
						organizationId,
						principal.userId,
						"agent_platform.browser_capture_recorded",
						"browser_capture",
						out.id,
						{ projectId, platform: data.platform, status: data.status },
					);
				}
				return out;
			},
		);
	} catch (error) {
		translateExtensionDomainError(error);
	}
}

export async function listPlatformBrowserCaptures(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	pagination: PaginationInput,
	filters?: { projectId?: string | null; status?: string | null; platform?: string | null },
): Promise<Paginated<Record<string, unknown>> & { contractVersion: string; comparableToApiBatches: false }> {
	const principal = await principalForIdentity(database, identity);
	if (filters?.projectId) await ensureOrgProject(database, principal, filters.projectId, false);
	const allowedProjects = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const status = filters?.status ? z.enum(["complete", "failed"]).parse(filters.status) : null;
	const platform = filters?.platform?.trim() || null;
	const search = pagination.search ? `%${pagination.search}%` : null;

	const params = [principal.organizationId, allowedProjects, filters?.projectId ?? null, status, platform, search];
	const whereSql = `
		c.organization_id=$1
		AND (c.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=c.project_id AND p.deleted_at IS NULL))
		AND ($2::text[] IS NULL OR c.project_id IS NULL OR c.project_id=ANY($2::text[]))
		AND ($3::text IS NULL OR c.project_id=$3)
		AND ($4::text IS NULL OR c.status=$4)
		AND ($5::text IS NULL OR c.platform=$5)
		AND ($6::text IS NULL OR c.query_text ILIKE $6 OR c.answer_text ILIKE $6)
	`;

	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(
			`SELECT count(*)::int AS count FROM browser_captures c WHERE ${whereSql}`,
			params,
		),
		database.query<Record<string, unknown>>(
			`SELECT c.*, p.name AS project_name, a.name AS agent_name
			 FROM browser_captures c
			 LEFT JOIN projects p ON p.id=c.project_id
			 LEFT JOIN agents a ON a.id=c.agent_id
			 WHERE ${whereSql}
			 ORDER BY c.captured_at DESC
			 LIMIT $7 OFFSET $8`,
			[...params, pagination.pageSize, pagination.offset],
		),
	]);

	return {
		...paginated(rowsRes.rows, countRes.rows[0]?.count ?? 0, pagination),
		contractVersion: BROWSER_CAPTURE_CONTRACT,
		comparableToApiBatches: false,
	};
}

// ============================================================================
// P5: Comment Reply Endpoints
// ============================================================================
export async function listPlatformCommentSources(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	projectIdFilter?: string | null,
) {
	const principal = await principalForIdentity(database, identity);
	if (projectIdFilter) await ensureOrgProject(database, principal, projectIdFilter, false);
	return getCommentSourcesStatus(database, principal.organizationId, projectIdFilter ?? null);
}

export async function savePlatformCommentSource(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = commentSourceInputSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.comments.manage",
			{ organizationId },
			async (tx, principal) => {
				const projectId = data.projectId ?? null;
				if (projectId) await ensureOrgProject(tx, principal, projectId, true);
				const source = await configureCommentSource(tx, {
					organizationId,
					projectId,
					sourceKind: data.sourceKind,
					name: data.name,
					targetRef: data.targetRef,
					enabled: data.enabled,
					actor: { kind: "user", id: principal.userId ?? "local" },
				});
				await writeExtensionAudit(
					tx,
					organizationId,
					principal.userId,
					"agent_platform.comment_source_saved",
					"comment_source",
					String(source.id),
					{ sourceKind: data.sourceKind, targetRef: data.targetRef },
				);
				return source;
			},
		);
	} catch (error) {
		translateExtensionDomainError(error);
	}
}

export async function listPlatformCommentThreads(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	pagination: PaginationInput,
	filters?: { projectId?: string | null; status?: string | null },
): Promise<Paginated<Record<string, unknown>>> {
	const principal = await principalForIdentity(database, identity);
	if (filters?.projectId) await ensureOrgProject(database, principal, filters.projectId, false);
	const allowedProjects = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const status = filters?.status
		? z.enum(["open", "awaiting_approval", "approved_to_send", "replied", "ignored", "escalated"]).parse(filters.status)
		: null;
	const search = pagination.search ? `%${pagination.search}%` : null;
	const params = [principal.organizationId, allowedProjects, filters?.projectId ?? null, status, search];
	const whereSql = `
		t.organization_id=$1
		AND (t.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=t.project_id AND p.deleted_at IS NULL))
		AND ($2::text[] IS NULL OR t.project_id IS NULL OR t.project_id=ANY($2::text[]))
		AND ($3::text IS NULL OR t.project_id=$3)
		AND ($4::text IS NULL OR t.status=$4)
		AND ($5::text IS NULL OR t.title ILIKE $5 OR t.external_thread_id ILIKE $5)
	`;

	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(`SELECT count(*)::int AS count FROM comment_threads t WHERE ${whereSql}`, params),
		database.query<Record<string, unknown>>(
			`SELECT t.*, p.name AS project_name,
			        d.id AS latest_draft_id, d.version AS latest_draft_version, d.status AS latest_draft_status
			 FROM comment_threads t
			 LEFT JOIN projects p ON p.id=t.project_id
			 LEFT JOIN LATERAL (
				SELECT id, version, status FROM reply_drafts rd WHERE rd.thread_id=t.id ORDER BY rd.version DESC LIMIT 1
			 ) d ON true
			 WHERE ${whereSql}
			 ORDER BY t.last_message_at DESC
			 LIMIT $6 OFFSET $7`,
			[...params, pagination.pageSize, pagination.offset],
		),
	]);
	return paginated(rowsRes.rows, countRes.rows[0]?.count ?? 0, pagination);
}

export async function getPlatformCommentThread(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	threadId: string,
) {
	const principal = await principalForIdentity(database, identity);
	const thread = (
		await database.query<Record<string, unknown> & { id: string; project_id: string | null }>(
			`SELECT t.*, p.name AS project_name FROM comment_threads t
			 LEFT JOIN projects p ON p.id=t.project_id
			 WHERE t.id=$1 AND t.organization_id=$2 AND (t.project_id IS NULL OR p.deleted_at IS NULL)`,
			[threadId, principal.organizationId],
		)
	).rows[0];
	if (!thread) throw new HttpInputError("评论讨论串不存在", 404);
	if (thread.project_id) assertScope(principal, thread.project_id);

	const [messagesRes, draftsRes, receiptsRes] = await Promise.all([
		database.query<Record<string, unknown>>(
			"SELECT * FROM comment_messages WHERE thread_id=$1 ORDER BY posted_at ASC",
			[threadId],
		),
		database.query<Record<string, unknown>>("SELECT * FROM reply_drafts WHERE thread_id=$1 ORDER BY version DESC", [
			threadId,
		]),
		database.query<Record<string, unknown>>("SELECT * FROM reply_receipts WHERE thread_id=$1 ORDER BY sent_at DESC", [
			threadId,
		]),
	]);
	return { thread, messages: messagesRes.rows, drafts: draftsRes.rows, receipts: receiptsRes.rows };
}

export async function ingestPlatformCommentMessage(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = commentIngestInputSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.comments.manage",
			{ organizationId },
			async (tx, principal) => {
				const projectId = data.projectId ?? null;
				if (projectId) await ensureOrgProject(tx, principal, projectId, true);
				const out = await ingestCommentMessage(tx, {
					organizationId,
					projectId,
					sourceId: data.sourceId ?? null,
					sourceKind: data.sourceKind,
					externalThreadId: data.externalThreadId,
					externalMessageId: data.externalMessageId,
					articleId: data.articleId ?? null,
					title: data.title,
					threadUrl: data.threadUrl ?? null,
					authorHandle: data.authorHandle,
					bodyText: data.bodyText,
					messageUrl: data.messageUrl ?? null,
					classification: data.classification,
				});
				if (!out.duplicate) {
					await writeExtensionAudit(
						tx,
						organizationId,
						principal.userId,
						"agent_platform.comment_ingested",
						"comment_thread",
						out.threadId,
						{ projectId, sourceKind: data.sourceKind, messageId: out.messageId },
					);
				}
				return out;
			},
		);
	} catch (error) {
		translateExtensionDomainError(error);
	}
}

export async function submitPlatformCommentReplyDraft(
	database: Database,
	organizationId: string,
	threadId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = commentDraftSubmitSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.comments.manage",
			{ organizationId },
			async (tx, principal) => {
				const thread = (
					await tx.query<{ project_id: string | null }>(
						"SELECT project_id FROM comment_threads WHERE id=$1 AND organization_id=$2",
						[threadId, organizationId],
					)
				).rows[0];
				if (!thread) throw new HttpInputError("评论讨论串不存在", 404);
				if (thread.project_id) await ensureOrgProject(tx, principal, thread.project_id, true);
				const out = await submitCommentReplyDraft(tx, {
					organizationId,
					threadId,
					replyMarkdown: data.replyMarkdown,
					citationRefs: data.citationRefs,
					escalatedNoBasis: data.escalatedNoBasis,
				});
				await writeExtensionAudit(
					tx,
					organizationId,
					principal.userId,
					"agent_platform.reply_draft_submitted",
					"reply_draft",
					out.draftId,
					{ threadId, gateId: out.gateId, escalatedNoBasis: out.escalatedNoBasis },
				);
				return out;
			},
		);
	} catch (error) {
		translateExtensionDomainError(error);
	}
}

export async function approvePlatformReplyDraft(
	database: Database,
	organizationId: string,
	draftId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = approveReplyDraftSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.comments.manage",
			{ organizationId },
			async (tx, principal) => {
				if (!principal.userId && principal.actor.kind !== "local") {
					throw new AccessDeniedError("评论回复必须由人工账号批准或拒绝");
				}
				const draft = (
					await tx.query<{ project_id: string | null }>(
						"SELECT project_id FROM reply_drafts WHERE id=$1 AND organization_id=$2",
						[draftId, organizationId],
					)
				).rows[0];
				if (!draft) throw new HttpInputError("回复草稿不存在", 404);
				if (draft.project_id) await ensureOrgProject(tx, principal, draft.project_id, true);
				const out = await decideCommentReplyDraft(tx, {
					organizationId,
					draftId,
					decision: data.decision,
					note: data.note,
					decidedByUserId: principal.userId,
				});
				await writeExtensionAudit(
					tx,
					organizationId,
					principal.userId,
					`agent_platform.reply_draft_${data.decision}`,
					"reply_draft",
					draftId,
					{ note: data.note },
				);
				return out;
			},
		);
	} catch (error) {
		translateExtensionDomainError(error);
	}
}

export async function recordPlatformReplyReceipt(
	database: Database,
	organizationId: string,
	draftId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = replyReceiptInputSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.comments.manage",
			{ organizationId },
			async (tx, principal) => {
				const draft = (
					await tx.query<{ project_id: string | null }>(
						"SELECT project_id FROM reply_drafts WHERE id=$1 AND organization_id=$2",
						[draftId, organizationId],
					)
				).rows[0];
				if (!draft) throw new HttpInputError("回复草稿不存在", 404);
				if (draft.project_id) await ensureOrgProject(tx, principal, draft.project_id, true);
				const out = await recordCommentReplyReceipt(tx, {
					organizationId,
					draftId,
					deliveryMode: "manual_human",
					externalReplyUrl: data.externalReplyUrl ?? null,
					externalReplyId: data.externalReplyId ?? null,
					note: data.note,
					dryRun: data.dryRun,
					actor: { kind: "user", id: principal.userId ?? "local" },
				});
				if (!data.dryRun) {
					await writeExtensionAudit(
						tx,
						organizationId,
						principal.userId,
						"agent_platform.reply_receipt_recorded",
						"reply_draft",
						draftId,
						{ receiptId: out.receiptId, vaultNoteId: out.vaultNoteId },
					);
				}
				return out;
			},
		);
	} catch (error) {
		translateExtensionDomainError(error);
	}
}

// ============================================================================
// P6: Auto-Verification Shared Logic & Endpoints
// ============================================================================
export async function executePublicationVerificationTrigger(
	database: Database,
	params: {
		organizationId: string;
		publicationOrderId: string;
		contentMatchVerified: boolean;
		dryRun: boolean;
		actor: { kind: "user" | "agent"; id: string; runId?: string };
	},
) {
	const orderRow = (
		await database.query<{
			id: string;
			project_id: string;
			article_id: string;
			article_version: number;
			status: string;
			domain: string | null;
			baseline_batch_id: string;
		}>(
			`SELECT o.id, o.project_id, o.article_id, o.article_version, o.status, p.domain,
			        CASE WHEN src.kind='retest' THEN src.compare_to_batch_id ELSE src.id END AS baseline_batch_id
			 FROM publication_orders o
			 JOIN projects p ON p.id=o.project_id AND p.deleted_at IS NULL
			 JOIN optimization_articles a ON a.id=o.article_id
			 JOIN experiment_batches src ON src.id=a.batch_id
			 WHERE o.id=$1 AND o.organization_id=$2`,
			[params.publicationOrderId, params.organizationId],
		)
	).rows[0];
	if (!orderRow) throw new HttpInputError("发布工单不存在或不属于当前机构", 404);
	if (orderRow.status !== "verified") {
		throw new HttpInputError("仅已人工复核（verified）的发布回执可触发自动复测验证", 409);
	}
	if (!orderRow.baseline_batch_id) {
		throw new HttpInputError("该文章未关联有效基线批次，无法执行同配置复测", 409);
	}

	const receipt = (
		await database.query<{ id: string; result_url: string }>(
			"SELECT id, result_url FROM publication_receipts WHERE order_id=$1 ORDER BY submitted_at DESC LIMIT 1",
			[orderRow.id],
		)
	).rows[0];
	if (!receipt) throw new HttpInputError("发布工单缺少回执记录", 409);

	const urlDomainVerified = orderRow.domain
		? verifyPublishedUrlMatchesDomain(receipt.result_url, orderRow.domain)
		: true;
	if (orderRow.domain && !urlDomainVerified) {
		throw new HttpInputError("回执 URL 不在客户官网域名下，不能作为官网发布验证依据", 409);
	}

	const existingVer = (
		await database.query<{
			id: string;
			retest_batch_id: string | null;
			window_ends_at: string;
		}>("SELECT id, retest_batch_id, window_ends_at FROM publication_verifications WHERE publication_order_id=$1", [
			orderRow.id,
		])
	).rows[0];
	if (existingVer) {
		const computed = await computeRetestPairedSummary(
			database,
			orderRow.baseline_batch_id,
			existingVer.retest_batch_id,
			existingVer.window_ends_at,
		);
		return {
			verificationId: existingVer.id,
			baselineBatchId: orderRow.baseline_batch_id,
			retestBatchId: existingVer.retest_batch_id,
			urlDomainVerified,
			status: computed.status,
			comparisonSummary: computed.summary,
			nonCausalDisclosure: NON_CAUSAL_VERIFICATION_DISCLOSURE,
			alreadyExisted: true,
			dryRun: params.dryRun,
		};
	}

	if (params.dryRun) {
		return {
			verificationId: null,
			baselineBatchId: orderRow.baseline_batch_id,
			retestBatchId: null,
			urlDomainVerified,
			status: "pending_window",
			comparisonSummary: { dryRun: true, readyToRetest: true },
			nonCausalDisclosure: NON_CAUSAL_VERIFICATION_DISCLOSURE,
			alreadyExisted: false,
			dryRun: true,
		};
	}

	const policyRow = (
		await database.query<{ observation_window_hours: number }>(
			`SELECT observation_window_hours FROM verification_policies
			 WHERE organization_id=$1 AND (project_id=$2 OR project_id IS NULL)
			 ORDER BY (project_id IS NOT NULL) DESC LIMIT 1`,
			[params.organizationId, orderRow.project_id],
		)
	).rows[0];
	const windowHours = policyRow?.observation_window_hours ?? 24;
	const windowEndsAt = new Date(Date.now() + windowHours * 3_600_000).toISOString();

	// Reuse the exact baseline frozen `config` via `createBatch(..., { kind: "retest", compareToBatchId })`.
	const retest = await createBatch(database, orderRow.project_id, {
		kind: "retest",
		compareToBatchId: orderRow.baseline_batch_id,
	});

	const verificationId = randomUUID();
	const initialStatus = windowHours > 0 ? "pending_window" : "retesting";
	const initialSummary = {
		retestBatchId: retest.id,
		enqueuedJobs: retest.jobCount,
		comparable: false,
		nonCausalDisclosure: NON_CAUSAL_VERIFICATION_DISCLOSURE,
	};

	await database.query(
		`INSERT INTO publication_verifications (
			id,organization_id,project_id,publication_order_id,publication_receipt_id,
			article_id,article_version,baseline_batch_id,retest_batch_id,
			url_domain_verified,content_match_verified,status,window_ends_at,
			comparison_summary,non_causal_disclosure,triggered_by
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16::jsonb)`,
		[
			verificationId,
			params.organizationId,
			orderRow.project_id,
			orderRow.id,
			receipt.id,
			orderRow.article_id,
			orderRow.article_version,
			orderRow.baseline_batch_id,
			retest.id,
			urlDomainVerified,
			params.contentMatchVerified,
			initialStatus,
			windowEndsAt,
			JSON.stringify(initialSummary),
			NON_CAUSAL_VERIFICATION_DISCLOSURE,
			JSON.stringify(params.actor),
		],
	);

	return {
		verificationId,
		baselineBatchId: orderRow.baseline_batch_id,
		retestBatchId: retest.id,
		enqueuedJobs: retest.jobCount,
		urlDomainVerified,
		status: initialStatus,
		comparisonSummary: initialSummary,
		nonCausalDisclosure: NON_CAUSAL_VERIFICATION_DISCLOSURE,
		alreadyExisted: false,
		dryRun: false,
	};
}

export async function listPlatformVerifications(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	projectIdFilter?: string | null,
) {
	const principal = await principalForIdentity(database, identity);
	if (projectIdFilter) await ensureOrgProject(database, principal, projectIdFilter, false);
	return getVerificationStatus(database, principal.organizationId, projectIdFilter ?? null);
}

export async function savePlatformVerificationPolicy(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = verificationPolicyInputSchema.parse(input);
	return withAuthorizedAction(
		database,
		actor,
		"agent_platform.verify.manage",
		{ organizationId },
		async (tx, principal) => {
			const projectId = data.projectId ?? null;
			if (projectId) await ensureOrgProject(tx, principal, projectId, true);
			const out = await configureVerificationPolicy(tx, {
				organizationId,
				projectId,
				autoTriggerOnVerifiedReceipt: data.autoTriggerOnVerifiedReceipt,
				observationWindowHours: data.observationWindowHours,
				publishAutomationLevel: data.publishAutomationLevel,
				actor: { kind: "user", id: principal.userId ?? "local" },
			});
			await writeExtensionAudit(
				tx,
				organizationId,
				principal.userId,
				"agent_platform.verification_policy_saved",
				"verification_policy",
				String(out.id),
				{ projectId, observationWindowHours: data.observationWindowHours, level: data.publishAutomationLevel },
			);
			return out;
		},
	);
}

export async function triggerPlatformVerification(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = triggerVerificationInputSchema.parse(input);
	const principal = await principalForIdentity(database, {
		id: actor.kind === "user" ? actor.userId : null,
		localBypass: actor.kind === "local",
		organizationId,
	});
	if (!principal.systemAdmin && !principal.permissions.includes("agent_platform.verify.manage")) {
		throw new AccessDeniedError("缺少触发自动复测验证权限");
	}
	const out = await executePublicationVerificationTrigger(database, {
		organizationId,
		publicationOrderId: data.publicationOrderId,
		contentMatchVerified: data.contentMatchVerified,
		dryRun: data.dryRun,
		actor: { kind: "user", id: principal.userId ?? "local" },
	});
	if (!data.dryRun && out.verificationId && !out.alreadyExisted) {
		await writeExtensionAudit(
			database,
			organizationId,
			principal.userId,
			"agent_platform.verification_triggered",
			"publication_verification",
			out.verificationId,
			{ publicationOrderId: data.publicationOrderId, retestBatchId: out.retestBatchId },
		);
	}
	return out;
}
