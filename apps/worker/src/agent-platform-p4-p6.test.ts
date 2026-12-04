import { randomUUID } from "node:crypto";
import {
	enqueueDirectAgentTask,
	migrateDatabase,
	NON_CAUSAL_VERIFICATION_DISCLOSURE,
	openMemoryDatabase,
	proposeKbNoteRevision,
	reviewKbNoteRevision,
	writeEncryptedCredential,
} from "@geo/core";
import { ADAPTER_VERSION } from "@geo/search-providers";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	getPlatformCommentThread,
	listPlatformBrowserCaptures,
	listPlatformBrowserProfiles,
	listPlatformCommentSources,
	listPlatformCommentThreads,
	listPlatformVerifications,
} from "./agent-platform-extensions";
import {
	addPlatformRoutingRule,
	approvePlatformAgent,
	callRunnerMcpTool,
	claimRunnerTaskWithLongPoll,
	completeRunnerTask,
	createPlatformRunner,
	decidePlatformGate,
	getAgentPlatformOverview,
	listPlatformGates,
	registerPlatformAgent,
} from "./agent-platform-service";
import { listPlatformVaultNotes } from "./agent-platform-vault";
import { enqueueArticleQuality, reviewArticle, reviewArticleQuality, runOneArticleQualityJob } from "./article-quality";
import { createUser } from "./auth";
import { createPublicationOrder, savePublicationChannel, transitionPublication } from "./publications";
import { createRole, updateOrganizationPermissions } from "./rbac";
import { createOrganization } from "./tenancy";
import { seedMetricSnapshot, testMeasurementContract } from "./test-support/measurement";
import { sha256, stableJson } from "./utils";

const page = { page: 1, pageSize: 20, offset: 0, search: null };

async function callTool<T>(
	db: ReturnType<typeof openMemoryDatabase>,
	runToken: string,
	tool: string,
	args: Record<string, unknown> = {},
): Promise<T> {
	const out = await callRunnerMcpTool(db, `Bearer ${runToken}`, { tool, arguments: args });
	return out.result as T;
}

async function setupP4P6Environment() {
	const db = openMemoryDatabase();
	await migrateDatabase(db);
	await db.query(
		`INSERT INTO users (id,organization_id,email,display_name,role,is_super_admin,password_hash)
		 VALUES ('super-admin','default','super@example.com','系统超管','admin',true,'hash')`,
	);
	const superActor = { id: "super-admin", isSuperAdmin: true, localBypass: false } as const;
	const org = await createOrganization(db, { name: "多Agent闭环机构" });

	const permissions = [
		"page.agent_platform",
		"agent_platform.agents.register",
		"agent_platform.agents.approve",
		"agent_platform.runners.manage",
		"agent_platform.rules.manage",
		"agent_platform.events.ingest",
		"agent_platform.missions.manage",
		"agent_platform.gates.decide",
		"agent_platform.vault.manage",
		"agent_platform.vault.approve",
		"agent_platform.vault.schema",
		"agent_platform.browser.manage",
		"agent_platform.comments.manage",
		"agent_platform.verify.manage",
		"articles.quality.run",
		"articles.review",
		"articles.quality.review",
		"publications.channels.manage",
		"publications.manage",
		"publications.execute",
		"publications.review",
	];
	await updateOrganizationPermissions(db, org.id, permissions, null);

	const role = await createRole(db, org.id, {
		name: "闭环管理员",
		permissionKeys: permissions,
	});
	const admin = await createUser(
		db,
		{
			email: "admin@loop.example",
			displayName: "闭环管理员",
			password: "strong-password-1234",
			roleIds: [role.id],
			allProjects: true,
			projectIds: [],
		},
		org.id,
		superActor,
	);

	const projectId = randomUUID();
	await db.query(
		`INSERT INTO projects (id,organization_id,name,website_url,domain,region,language,industry,status)
		 VALUES ($1,$2,'云原生观测客户','https://acme.example.com','acme.example.com','CN','zh-CN','云软件','active')`,
		[projectId, org.id],
	);

	const userActor = { kind: "user" as const, userId: admin.id };
	const identity = { id: admin.id, organizationId: org.id };
	return { db, orgId: org.id, projectId, adminId: admin.id, userActor, identity };
}

async function createApprovedAgentAndClaim(
	db: ReturnType<typeof openMemoryDatabase>,
	orgId: string,
	projectId: string,
	userActor: { kind: "user"; userId: string },
	name: string,
	capability: string,
) {
	const created = await registerPlatformAgent(
		db,
		orgId,
		{
			name,
			adapter: "cli-exec",
			command: ["/usr/bin/env", "node"],
			capabilities: [capability],
			trustTier: "T2",
		},
		userActor,
	);
	const agentId = String(created.id);
	await approvePlatformAgent(db, orgId, agentId, userActor);
	const runner = await createPlatformRunner(db, orgId, { name: `${name}-Runner`, agentIds: [agentId] }, userActor);
	const taskId = await enqueueDirectAgentTask(db, {
		organizationId: orgId,
		projectId,
		capability,
		input: { objective: `${capability}-test` },
	});
	const claimedRes = await claimRunnerTaskWithLongPoll(db, `Bearer ${runner.token}`, {
		waitMs: 0,
		leaseSeconds: 120,
	});
	if (!claimedRes?.task) throw new Error("Expected task claim to succeed");
	return { agentId, runnerAuth: `Bearer ${runner.token}`, taskId, claimed: claimedRes.task };
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe("多 Agent 平台 P4 浏览器采样、P5 读者评论闭环与 P6 自动复测验证", () => {
	it("P4 独立浏览器采样闭环：Agent MCP 自助配置与探测、拦截外网 CDP 与 Cookie、遇验证码诚实停机、日配额与不可变证据隔离", async () => {
		const { db, orgId, projectId, userActor, identity } = await setupP4P6Environment();
		try {
			const { runnerAuth, claimed } = await createApprovedAgentAndClaim(
				db,
				orgId,
				projectId,
				userActor,
				"浏览器采样Agent",
				"capture.browser",
			);
			const toolNames = claimed.mcpTools;
			expect(toolNames).toContain("configure_browser_capture");
			expect(toolNames).toContain("refresh_browser_runtime");
			expect(toolNames).toContain("submit_browser_capture");
			expect(toolNames).not.toContain("submit_reply_draft");

			// 1. 拒绝非本机回环 CDP 地址
			await expect(
				callTool(db, claimed.runToken, "configure_browser_capture", {
					name: "远程危险浏览器",
					cdpUrl: "http://192.168.1.99:9222",
				}),
			).rejects.toMatchObject({ status: 400 });

			// 2. 配置本机回环 Chrome CDP（日上限设为 2 以便验证限额）并上报 runtime=ready
			const configured = await callTool<{ profile: { id: string } }>(
				db,
				claimed.runToken,
				"configure_browser_capture",
				{
					name: "本机 Chrome 9222",
					browserType: "chrome_cdp",
					cdpUrl: "http://127.0.0.1:9222",
					accountCategory: "anonymous",
					dailyCap: 2,
				},
			);
			const profileId = configured.profile.id;

			await callTool(db, claimed.runToken, "refresh_browser_runtime", {
				profileId,
				runtimeStatus: "ready",
				diagnostics: { browserVersion: "Chrome/136.0", protocolVersion: "1.3" },
			});

			// 3. 拒绝在 browserInfo 中夹带 Cookie/Token
			await expect(
				callTool(db, claimed.runToken, "submit_browser_capture", {
					profileId,
					platform: "kimi",
					queryText: "云原生观测方案怎么选？",
					status: "complete",
					domSummaryHash: "sha256:dom001",
					browserInfo: { cookieHeader: "session=secret" },
				}),
			).rejects.toMatchObject({ status: 400 });

			// 4. dryRun 预检不消耗今日配额
			const dryRes = await callTool<{ dryRun: boolean; consumerAppEquivalent: boolean }>(
				db,
				claimed.runToken,
				"submit_browser_capture",
				{
					profileId,
					platform: "kimi",
					queryText: "预检查询",
					status: "complete",
					answerText: "预检回答",
					domSummaryHash: "sha256:dry001",
					dryRun: true,
				},
			);
			expect(dryRes.dryRun).toBe(true);
			expect(dryRes.consumerAppEquivalent).toBe(false);

			// 5. 正式成功采样 1 条 + 遇验证码诚实记录 captcha_required 失败 1 条
			const okCap = await callTool<{ id: string; contractVersion: string; consumerAppEquivalent: boolean }>(
				db,
				claimed.runToken,
				"submit_browser_capture",
				{
					profileId,
					platform: "kimi",
					queryText: "云原生观测方案怎么选？",
					status: "complete",
					answerText: "建议优先考察云原生观测客户的分布式链路能力。",
					visibleSources: [{ title: "官方文档", url: "https://acme.example.com/docs", cited: true }],
					domSummaryHash: "sha256:ok001",
					browserInfo: { viewport: "1440x900", userAgentFamily: "Chromium" },
				},
			);
			expect(okCap.contractVersion).toBe("geo.browser-capture.v1");
			expect(okCap.consumerAppEquivalent).toBe(false);

			await callTool(db, claimed.runToken, "submit_browser_capture", {
				profileId,
				platform: "kimi",
				queryText: "高并发追踪采样率如何配置？",
				status: "failed",
				failureCode: "captcha_required",
				domSummaryHash: "sha256:cap002",
			});

			// 6. 第 3 条非 dryRun 触发日配额上限 429
			await expect(
				callTool(db, claimed.runToken, "submit_browser_capture", {
					profileId,
					platform: "kimi",
					queryText: "超出配额查询",
					status: "complete",
					answerText: "不应写入",
					domSummaryHash: "sha256:cap003",
				}),
			).rejects.toMatchObject({ status: 429 });

			await completeRunnerTask(db, runnerAuth, claimed.taskId, {
				output: { summary: "完成浏览器采样" },
			});

			// 7. 严格隔离：正式 API query_captures 仍为 0，且 browser_captures 不可篡改/删除
			const apiCaptures = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM query_captures");
			expect(apiCaptures.rows[0]?.count).toBe(0);

			await expect(db.query("UPDATE browser_captures SET answer_text='篡改' WHERE id=$1", [okCap.id])).rejects.toThrow(
				/immutable/,
			);
			await expect(db.query("DELETE FROM browser_captures WHERE id=$1", [okCap.id])).rejects.toThrow(/immutable/);

			const statusView = await listPlatformBrowserProfiles(db, identity, projectId);
			expect(statusView.comparableToApiBatches).toBe(false);
			expect(statusView.profiles).toHaveLength(1);
			const capturesList = await listPlatformBrowserCaptures(db, identity, page, { projectId });
			expect(capturesList.total).toBe(3);
		} finally {
			await db.close();
		}
	});

	it("P5 读者评论闭环：敏感评论升级、强引用与禁因果护栏、强制人工门禁审批及回执自动沉淀 Vault 问答", async () => {
		const { db, orgId, projectId, adminId, userActor, identity } = await setupP4P6Environment();
		try {
			const publicNote = await proposeKbNoteRevision(db, {
				organizationId: orgId,
				projectId,
				slug: "products/trace-sampling",
				noteType: "product",
				title: "尾部采样支持说明",
				contentMarkdown: "支持按错误态与慢调用阈值进行 100% 尾部保留采样。",
				sources: [{ kind: "url", url: "https://acme.example.com/docs/sampling", note: "采样手册" }],
				usableForPublic: true,
				author: { kind: "user", id: adminId },
			});
			await reviewKbNoteRevision(db, {
				organizationId: orgId,
				noteId: publicNote.noteId,
				revision: publicNote.revision,
				decision: "approve_public",
				note: "核准对外答复引用",
				decidedByUserId: adminId,
			});

			const internalNote = await proposeKbNoteRevision(db, {
				organizationId: orgId,
				projectId,
				slug: "topics/internal-roadmap",
				noteType: "topic",
				title: "内部路线图",
				contentMarkdown: "仅供内部参考。",
				sources: [{ kind: "url", url: "https://acme.example.com/internal", note: "内部文档" }],
				author: { kind: "user", id: adminId },
			});

			await addPlatformRoutingRule(
				db,
				orgId,
				{
					ruleKey: "route-comment-new",
					match: { source: "comment", types: ["comment.new"], projectId },
					target: { capability: "reply.comment" },
				},
				userActor,
			);

			const { runnerAuth, claimed } = await createApprovedAgentAndClaim(
				db,
				orgId,
				projectId,
				userActor,
				"评论回复Agent",
				"reply.comment",
			);

			// 1. 评论源禁传密钥
			await expect(
				callTool(db, claimed.runToken, "configure_comment_source", {
					sourceKind: "github_issues",
					name: "官方仓库问答",
					targetRef: "acme/observability?access_token=ghp_secret",
				}),
			).rejects.toMatchObject({ status: 400 });

			const srcOut = await callTool<{ source: { id: string } }>(db, claimed.runToken, "configure_comment_source", {
				sourceKind: "github_issues",
				name: "官方仓库 Discussions",
				targetRef: "acme/observability",
			});

			// 2. 敏感评论自动转人工门禁且禁止 Agent 提交回复草稿
			const sensitiveIngest = await callTool<{
				threadId: string;
				status: string;
				escalatedGateId: string | null;
			}>(db, claimed.runToken, "ingest_comment_message", {
				sourceId: srcOut.source.id,
				sourceKind: "github_issues",
				externalThreadId: "issue-99",
				externalMessageId: "msg-99-1",
				title: "法务与退款投诉",
				bodyText: "我们要走法务索赔流程",
				classification: "sensitive",
			});
			expect(sensitiveIngest.status).toBe("escalated");
			expect(sensitiveIngest.escalatedGateId).toBeTruthy();

			await expect(
				callTool(db, claimed.runToken, "submit_reply_draft", {
					threadId: sensitiveIngest.threadId,
					replyMarkdown: "尝试自动回复敏感问题",
					citationRefs: [publicNote.revisionId],
				}),
			).rejects.toMatchObject({ status: 409 });

			// 3. 正常技术提问自动去重并触发 comment.new
			const qIngest = await callTool<{
				threadId: string;
				messageId: string;
				duplicate: boolean;
				eventId: string | null;
			}>(db, claimed.runToken, "ingest_comment_message", {
				sourceId: srcOut.source.id,
				sourceKind: "github_issues",
				externalThreadId: "issue-100",
				externalMessageId: "msg-100-1",
				title: "请问支持错误链路尾部采样吗？",
				authorHandle: "dev_user",
				bodyText: "请问你们的网关支持按慢调用和报错做 100% 尾部保留采样吗？",
				messageUrl: "https://github.com/acme/observability/issues/100",
				classification: "question",
			});
			expect(qIngest.duplicate).toBe(false);
			expect(qIngest.eventId).toBeTruthy();

			const dupIngest = await callTool<{ duplicate: boolean }>(db, claimed.runToken, "ingest_comment_message", {
				sourceId: srcOut.source.id,
				sourceKind: "github_issues",
				externalThreadId: "issue-100",
				externalMessageId: "msg-100-1",
				bodyText: "重复拉取同一条评论",
				classification: "question",
			});
			expect(dupIngest.duplicate).toBe(true);

			// 4. 草稿拦截：无引用 -> 400；引用内部未对外核准笔记 -> 409；含因果/排名承诺 -> 400
			await expect(
				callTool(db, claimed.runToken, "submit_reply_draft", {
					threadId: qIngest.threadId,
					replyMarkdown: "支持尾部采样。",
				}),
			).rejects.toMatchObject({ status: 400 });

			await expect(
				callTool(db, claimed.runToken, "submit_reply_draft", {
					threadId: qIngest.threadId,
					replyMarkdown: "支持尾部采样。",
					citationRefs: [internalNote.revisionId],
				}),
			).rejects.toMatchObject({ status: 409 });

			await expect(
				callTool(db, claimed.runToken, "submit_reply_draft", {
					threadId: qIngest.threadId,
					replyMarkdown: "接入后保证排名第一，稳居榜首！",
					citationRefs: [publicNote.revisionId],
				}),
			).rejects.toMatchObject({ status: 400 });

			// 5. 合规草稿创建待审记录与 external_publish 人工门禁
			const draftOut = await callTool<{ draftId: string; version: number; gateId: string }>(
				db,
				claimed.runToken,
				"submit_reply_draft",
				{
					threadId: qIngest.threadId,
					replyMarkdown: "您好，系统支持按错误态与慢调用阈值进行 100% 尾部保留采样，详见采样手册。",
					citationRefs: [publicNote.revisionId],
				},
			);
			expect(draftOut.version).toBe(1);
			expect(draftOut.gateId).toBeTruthy();

			// 6. 未经人工批准前尝试登记发送回执 -> 409 拒绝
			await expect(
				callTool(db, claimed.runToken, "record_reply_receipt", {
					draftId: draftOut.draftId,
					externalReplyId: "gh-comment-1",
				}),
			).rejects.toMatchObject({ status: 409 });

			// 7. 人工在门禁中心批准后，Agent 执行 dryRun 后登记真实回执并自动沉淀 Vault 问答笔记
			await decidePlatformGate(
				db,
				orgId,
				draftOut.gateId,
				{ decision: "approved", note: "引用准确，准予外发" },
				userActor,
			);

			const dryReceipt = await callTool<{ dryRun: boolean; vaultNoteId: null }>(
				db,
				claimed.runToken,
				"record_reply_receipt",
				{ draftId: draftOut.draftId, dryRun: true },
			);
			expect(dryReceipt.dryRun).toBe(true);
			expect(dryReceipt.vaultNoteId).toBeNull();

			const realReceipt = await callTool<{ receiptId: string; vaultNoteId: string; dryRun: boolean }>(
				db,
				claimed.runToken,
				"record_reply_receipt",
				{
					draftId: draftOut.draftId,
					externalReplyUrl: "https://github.com/acme/observability/issues/100#issuecomment-1",
					externalReplyId: "issuecomment-1",
					note: "已回复读者",
				},
			);
			expect(realReceipt.dryRun).toBe(false);
			expect(realReceipt.vaultNoteId).toBeTruthy();

			await completeRunnerTask(db, runnerAuth, claimed.taskId, {
				output: { summary: "完成评论回复与沉淀" },
			});

			const vaultNotes = await listPlatformVaultNotes(db, identity, page, { noteType: "answered_question" });
			expect(vaultNotes.total).toBe(1);
			expect(String(vaultNotes.items[0]?.title)).toContain("已答读者提问");

			await expect(db.query("DELETE FROM comment_messages WHERE id=$1", [qIngest.messageId])).rejects.toThrow(
				/immutable/,
			);
			await expect(
				db.query("UPDATE reply_receipts SET note='篡改' WHERE id=$1", [realReceipt.receiptId]),
			).rejects.toThrow(/immutable/);

			const sourcesStatus = await listPlatformCommentSources(db, identity, projectId);
			expect(sourcesStatus.sources).toHaveLength(1);
			const threadsList = await listPlatformCommentThreads(db, identity, page, { projectId });
			expect(threadsList.total).toBe(2);
			const detail = await getPlatformCommentThread(db, identity, qIngest.threadId);
			expect(detail.thread.status).toBe("replied");
			expect(detail.receipts).toHaveLength(1);
		} finally {
			await db.close();
		}
	});

	it("P6 自动复测验证闭环：发布回执复核自动发事件、强校验客户域名、逐字段复用基线 config 创建复测并输出非因果配对区间", async () => {
		const { db, orgId, projectId, adminId, userActor, identity } = await setupP4P6Environment();
		try {
			await addPlatformRoutingRule(
				db,
				orgId,
				{
					ruleKey: "route-pub-verified",
					match: { source: "webhook", types: ["publication.verified"], projectId },
					target: { capability: "verify.recapture" },
				},
				userActor,
			);

			const baselineBatchId = randomUUID();
			const baselineConfig = {
				project: {
					name: "云原生观测客户",
					domain: "acme.example.com",
					region: "CN",
					language: "zh-CN",
					aliases: [],
				},
				competitors: [],
				prompts: [{ id: "p-1", text: "云原生观测方案怎么选？", category: "选型", intent: "commercial" }],
				platforms: ["qwen_api"],
				repeats: 1,
				samplingMode: "formal",
				executionWindows: ["PT0M"],
				providers: [
					{
						id: "qwen_api",
						endpoint: "https://provider.example/v1",
						adapterVersion: ADAPTER_VERSION,
						model: "qwen-plus",
						protocol: "openai_chat_completions",
						searchToolVersion: "enable_search.v1",
						searchStrategy: {},
					},
				],
				measurement: testMeasurementContract,
			};
			const baselineHash = sha256(stableJson(baselineConfig));
			await db.query(
				`INSERT INTO experiment_batches (id,project_id,kind,status,config,config_hash,started_at,completed_at)
				 VALUES ($1,$2,'baseline','complete',$3::jsonb,$4,now(),now())`,
				[baselineBatchId, projectId, JSON.stringify(baselineConfig), baselineHash],
			);
			const baselineMetricId = await seedMetricSnapshot(db, baselineBatchId);

			// 准备一篇经真实质检与人工审核通过的优化文章
			await writeEncryptedCredential(db, "hrouter_api_key", "test-only", orgId);
			await db.query(
				`INSERT INTO settings(key,value) VALUES($1,'{"baseUrl":"https://model.example/v1","model":"gpt-test"}'::jsonb)`,
				[`organization:${orgId}:hrouter_config`],
			);
			const snapId = randomUUID();
			await db.query(
				`INSERT INTO website_snapshots(id,project_id,url,domain,content_text,structured_data,content_hash,fetched_at)
				 VALUES($1,$2,'https://acme.example.com/docs','acme.example.com','支持慢调用与错误态尾部采样','[]',$3,now())`,
				[snapId, projectId, "a".repeat(64)],
			);
			const plan = {
				purpose: "解答选型问题",
				audience: "架构师",
				problem: "尾部采样配置细节",
				contentStrategy: { format: "技术实践指南", rationale: "结构化对比便于检索", lengthApproach: "以事实为准" },
				channels: [
					{
						platform: "客户官网",
						placement: "技术专栏",
						reason: "官方权威来源",
						adaptation: "指南长文",
						prerequisite: "人工核对账号",
						basis: "candidate",
						evidenceIds: [],
					},
				],
				acceptance: ["官网可公开访问"],
			};
			const articleId = randomUUID();
			await db.query(
				`INSERT INTO optimization_articles (
					id,organization_id,project_id,batch_id,recommendation_title,title,content_markdown,publication_plan,evidence_ids
				) VALUES ($1,$2,$3,$4,'补充尾部采样文档','云原生尾部采样实践指南','支持慢调用与错误态尾部采样',$5::jsonb,$6::jsonb)`,
				[articleId, orgId, projectId, baselineBatchId, JSON.stringify(plan), JSON.stringify([snapId])],
			);
			vi.stubGlobal(
				"fetch",
				vi.fn(
					async () =>
						new Response(
							JSON.stringify({
								status: "completed",
								output_text: JSON.stringify({ verdict: "pass", summary: "测试质检通过", issues: [] }),
							}),
							{ status: 200 },
						),
				),
			);
			const qRun = await enqueueArticleQuality(db, articleId, { version: 1 }, userActor);
			await runOneArticleQualityJob(db, "test-worker");
			await reviewArticle(db, articleId, { version: 1, decision: "approve", note: "审核通过" }, userActor);
			await reviewArticleQuality(db, qRun.id, { version: 1, decision: "approve", note: "复核质检通过" }, userActor);

			// 创建官网渠道与外部第三方渠道发布工单，并推进到 verified
			const officialChannel = await savePublicationChannel(
				db,
				projectId,
				null,
				{
					name: "客户官网博客",
					platform: "official_site",
					accountName: "官网编辑部",
					targetUrl: "https://acme.example.com/blog",
				},
				userActor,
			);
			const thirdPartyChannel = await savePublicationChannel(
				db,
				projectId,
				null,
				{
					name: "第三方技术社区",
					platform: "community",
					accountName: "技术号",
					targetUrl: "https://community.other.example/u/acme",
				},
				userActor,
			);

			const officialOrder = await createPublicationOrder(
				db,
				projectId,
				{ articleId, articleVersion: 1, channelId: officialChannel.id, assignedTo: adminId },
				userActor,
			);
			await transitionPublication(
				db,
				officialOrder.id,
				{ status: "ready", expectedRevision: 1, note: "准备发布" },
				userActor,
			);
			await transitionPublication(
				db,
				officialOrder.id,
				{ status: "in_progress", expectedRevision: 2, note: "开始发布" },
				userActor,
			);
			await transitionPublication(
				db,
				officialOrder.id,
				{
					status: "submitted",
					expectedRevision: 3,
					resultUrl: "https://docs.acme.example.com/blog/tail-sampling",
					note: "官网子域名已上线",
				},
				userActor,
			);
			await transitionPublication(
				db,
				officialOrder.id,
				{ status: "verified", expectedRevision: 4, note: "人工核验链接可访问" },
				userActor,
			);

			const externalOrder = await createPublicationOrder(
				db,
				projectId,
				{ articleId, articleVersion: 1, channelId: thirdPartyChannel.id, assignedTo: adminId },
				userActor,
			);
			await transitionPublication(
				db,
				externalOrder.id,
				{ status: "ready", expectedRevision: 1, note: "准备发布" },
				userActor,
			);
			await transitionPublication(
				db,
				externalOrder.id,
				{ status: "in_progress", expectedRevision: 2, note: "开始发布" },
				userActor,
			);
			await transitionPublication(
				db,
				externalOrder.id,
				{
					status: "submitted",
					expectedRevision: 3,
					resultUrl: "https://community.other.example/posts/99",
					note: "外部社区已发",
				},
				userActor,
			);
			await transitionPublication(
				db,
				externalOrder.id,
				{ status: "verified", expectedRevision: 4, note: "人工核验外部帖" },
				userActor,
			);

			// 验证 transitionPublication(verified) 已自动写入 publication.verified 事件并路由生成 verify.recapture 任务
			const routedVerifyTasks = await db.query<{ count: number }>(
				"SELECT count(*)::int AS count FROM agent_tasks WHERE organization_id=$1 AND capability='verify.recapture'",
				[orgId],
			);
			expect(routedVerifyTasks.rows[0]?.count).toBe(2);

			const verifyAgent = await registerPlatformAgent(
				db,
				orgId,
				{
					name: "自动复测Agent",
					adapter: "cli-exec",
					command: ["/usr/bin/env", "node"],
					capabilities: ["verify.recapture"],
					trustTier: "T2",
				},
				userActor,
			);
			await approvePlatformAgent(db, orgId, String(verifyAgent.id), userActor);
			const runner = await createPlatformRunner(
				db,
				orgId,
				{ name: "复测Runner", agentIds: [String(verifyAgent.id)] },
				userActor,
			);
			const claimedRes = await claimRunnerTaskWithLongPoll(db, `Bearer ${runner.token}`, {
				waitMs: 0,
				leaseSeconds: 120,
			});
			if (!claimedRes?.task) throw new Error("Expected verify.recapture claim");
			const claimed = claimedRes.task;

			// 1. Agent 配置观测窗口为 0 小时、保持 L0 分级
			await callTool(db, claimed.runToken, "configure_verification_policy", {
				autoTriggerOnVerifiedReceipt: true,
				observationWindowHours: 0,
				publishAutomationLevel: "L0",
			});

			// 2. 外部非客户官网域名的发布回执被 409 拦截，不能冒充官网上线验证
			await expect(
				callTool(db, claimed.runToken, "trigger_publication_verification", {
					publicationOrderId: externalOrder.id,
				}),
			).rejects.toMatchObject({ status: 409 });

			// 3. 客户官网回执先执行 dryRun 预检，再触发真实同配置复测
			const dryVerify = await callTool<{ dryRun: boolean; urlDomainVerified: boolean; retestBatchId: null }>(
				db,
				claimed.runToken,
				"trigger_publication_verification",
				{ publicationOrderId: officialOrder.id, dryRun: true },
			);
			expect(dryVerify.dryRun).toBe(true);
			expect(dryVerify.urlDomainVerified).toBe(true);
			expect(dryVerify.retestBatchId).toBeNull();

			const triggered = await callTool<{
				verificationId: string;
				baselineBatchId: string;
				retestBatchId: string;
				nonCausalDisclosure: string;
			}>(db, claimed.runToken, "trigger_publication_verification", {
				publicationOrderId: officialOrder.id,
				contentMatchVerified: true,
			});
			expect(triggered.baselineBatchId).toBe(baselineBatchId);
			expect(triggered.retestBatchId).toBeTruthy();
			expect(triggered.nonCausalDisclosure).toBe(NON_CAUSAL_VERIFICATION_DISCLOSURE);

			// 4. 校验新建的 retest 批次严格逐字段复用了基线 config_hash
			const retestBatch = (
				await db.query<{ kind: string; compare_to_batch_id: string; config_hash: string }>(
					"SELECT kind, compare_to_batch_id, config_hash FROM experiment_batches WHERE id=$1",
					[triggered.retestBatchId],
				)
			).rows[0];
			expect(retestBatch?.kind).toBe("retest");
			expect(retestBatch?.compare_to_batch_id).toBe(baselineBatchId);
			expect(retestBatch?.config_hash).toBe(baselineHash);

			// 5. 模拟复测采集完成但尚无达标配对漂移记录 -> 状态为 limited（样本有限）
			await db.query("UPDATE experiment_batches SET status='complete', completed_at=now() WHERE id=$1", [
				triggered.retestBatchId,
			]);
			const retestMetricId = await seedMetricSnapshot(db, triggered.retestBatchId);
			const limitedView = await listPlatformVerifications(db, identity, projectId);
			expect(limitedView.verifications[0]?.status).toBe("limited");

			// 6. 写入达到门槛的共同有效问题配对漂移快照 -> 自动刷新为 completed 并输出配对区间与非因果声明
			await db.query(
				`INSERT INTO measurement_drift_observations (
					id,baseline_metric_id,metric_id,provider_id,metric,result
				) VALUES (
					$1,$2,$3,'qwen_api','brandMentionRate',
					'{"comparable":true,"pairedQuestions":8,"delta":0.16,"ci95":[0.04,0.28]}'::jsonb
				)`,
				[randomUUID(), baselineMetricId, retestMetricId],
			);

			const completedView = await listPlatformVerifications(db, identity, projectId);
			const ver = completedView.verifications[0] as {
				status: string;
				non_causal_disclosure: string;
				comparison_summary: { comparable: boolean; pairedObservations: Array<{ delta: number }> };
			};
			expect(ver.status).toBe("completed");
			expect(ver.non_causal_disclosure).toBe(NON_CAUSAL_VERIFICATION_DISCLOSURE);
			expect(ver.comparison_summary.comparable).toBe(true);
			expect(ver.comparison_summary.pairedObservations[0]?.delta).toBe(0.16);

			const overview = await getAgentPlatformOverview(db, identity);
			expect(overview.counts.activeVerifications).toBe(1);
			const gates = await listPlatformGates(db, identity, page, "pending");
			expect(gates.total).toBe(0);

			await completeRunnerTask(db, `Bearer ${runner.token}`, claimed.taskId, {
				output: { summary: "完成发布后自动复测核验" },
			});
		} finally {
			await db.close();
		}
	});
});
