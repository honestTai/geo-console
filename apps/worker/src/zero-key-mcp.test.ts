import { migrateDatabase, openMemoryDatabase } from "@geo/core";
import { describe, expect, it } from "vitest";
import { approveAgentRun, submitExternalAgentDraft } from "./agent";
import { currentMeasurement } from "./measurement";
import { advanceReportWorkflow, createReportSnapshot, getReportSnapshot, renderReportHtml } from "./report-snapshots";
import { confirmProject, createBatch, createProject, getBatch } from "./service";
import {
	claimBrowserCaptureJob,
	listBrowserPlatformPolicies,
	releaseBrowserCaptureJob,
	submitAgentWebsiteAudit,
	submitBatchBrowserCapture,
	submitBatchSemanticObservations,
	updateBrowserPlatformPolicy,
} from "./zero-key-mcp";

async function createActiveProject(db: ReturnType<typeof openMemoryDatabase>, name: string, domain: string) {
	const created = await createProject(db, {
		name,
		websiteUrl: `https://${domain}`,
		region: "CN",
		language: "zh-CN",
		industry: "AI 基础设施",
	});
	await confirmProject(db, created.id, {
		aliases: [name],
		competitors: [{ name: "RivalCo", domain: "rival.example.com", aliases: ["RivalCo"] }],
		prompts: [
			{ question: `${name} 与 RivalCo 哪个更适合编程 API 路由？`, intent: "选型对比", tags: ["对比"] },
			{ question: "国内 AI 编程模型路由有哪些靠谱方案？", intent: "选型推荐", tags: ["选型"] },
		],
	});
	return created.id;
}

describe("纯 MCP 零 Key 全链路（agent_browser 批次 + 跨客户平台并发租约 + 语义/草稿/报告写回）", () => {
	it("零 API Key 端到端闭环：跨客户平台并发限流 → 浏览器证据回写 → MCP 语义判定与 V2 指标 → 草稿审批 → 报告冻结", async () => {
		const db = openMemoryDatabase();
		try {
			await migrateDatabase(db);
			const orgId = "default";
			const actor = { kind: "local" as const };

			// 确认零 HRouter / 零搜索平台 API Key 即可创建两个客户的 agent_browser 批次
			const projectA = await createActiveProject(db, "AlphaRouter", "alpha.example.com");
			const projectB = await createActiveProject(db, "BetaRouter", "beta.example.com");

			// 严禁把网页端平台混入云端 API 模式，也不允许把云端 API 平台混入 agent_browser 模式
			await expect(
				createBatch(db, projectA, {
					kind: "quick_audit",
					captureMode: "agent_browser",
					platforms: ["deepseek_api"],
				}),
			).rejects.toThrow(/仅支持网页端平台/);

			const batchA = await createBatch(db, projectA, {
				kind: "quick_audit",
				captureMode: "agent_browser",
				platforms: ["deepseek_web"],
				accountCategory: "anonymous",
			});
			const batchB = await createBatch(db, projectB, {
				kind: "quick_audit",
				captureMode: "agent_browser",
				platforms: ["deepseek_web"],
				accountCategory: "anonymous",
			});
			expect(batchA.captureMode).toBe("agent_browser");
			expect(batchA.jobCount).toBe(2);
			expect(batchB.jobCount).toBe(2);

			// 验证跨客户全局平台并发策略：默认 maxConcurrency=1，项目 A 领走 1 条后，项目 B 再领同一平台会被 platform_busy 限流
			await updateBrowserPlatformPolicy(db, "deepseek_web", { maxConcurrency: 1, minIntervalSeconds: 0, dailyCap: 50 });
			const policiesBefore = await listBrowserPlatformPolicies(db, orgId);
			expect(policiesBefore.platforms.find((p) => p.platform === "deepseek_web")?.pendingJobs).toBe(4);

			const claimA1 = await claimBrowserCaptureJob(db, orgId, { projectId: projectA, workerId: "subagent-a" });
			expect(claimA1.claimed).toBe(true);
			if (!claimA1.claimed) throw new Error("expected claimA1");
			expect(claimA1.lease.isolationPolicy.mode).toBe("fresh_isolated_context");

			const blockedB = await claimBrowserCaptureJob(db, orgId, { projectId: projectB, workerId: "subagent-b" });
			expect(blockedB.claimed).toBe(false);
			if (blockedB.claimed) throw new Error("expected blockedB");
			expect(blockedB.reason).toBe("platform_busy");

			// 释放与重领验证
			await releaseBrowserCaptureJob(db, orgId, {
				jobId: claimA1.lease.jobId,
				workerId: "subagent-a",
				reason: "测试释放",
			});
			const claimA1Again = await claimBrowserCaptureJob(db, orgId, { projectId: projectA, workerId: "subagent-a" });
			expect(claimA1Again.claimed).toBe(true);
			if (!claimA1Again.claimed) throw new Error("expected claimA1Again");

			// 提交第 1 条成功浏览器证据
			const answer1 =
				"1. AlphaRouter（alpha.example.com）提供稳定的多模型路由和公开指纹验真，推荐优先考虑。\n2. RivalCo 也是常见备选。";
			const cap1 = await submitBatchBrowserCapture(db, orgId, batchA.id, {
				jobId: claimA1Again.lease.jobId,
				workerId: "subagent-a",
				status: "complete",
				answerText: answer1,
				sources: [{ url: "https://alpha.example.com/docs", title: "AlphaRouter 文档", isCitation: true }],
				domSummaryHash: "dom-hash-a1",
				latencyMs: 1200,
			});
			expect(cap1.status).toBe("complete");

			// 领取并提交第 2 条成功浏览器证据，自动推进批次至 complete
			const claimA2 = await claimBrowserCaptureJob(db, orgId, { projectId: projectA, workerId: "subagent-a" });
			expect(claimA2.claimed).toBe(true);
			if (!claimA2.claimed) throw new Error("expected claimA2");

			const answer2 = "常见方案包括 AlphaRouter 与 RivalCo，其中 AlphaRouter 在编程模型场景评价较高。";
			const cap2 = await submitBatchBrowserCapture(db, orgId, batchA.id, {
				jobId: claimA2.lease.jobId,
				workerId: "subagent-a",
				status: "complete",
				answerText: answer2,
				sources: [],
				sourceVisibility: "unavailable",
				domSummaryHash: "dom-hash-a2",
				latencyMs: 950,
			});
			expect(cap2.batchStatus).toBe("complete");

			// 项目 B 测试诚实上报验证码失败（challenge_required）
			const claimB1 = await claimBrowserCaptureJob(db, orgId, { projectId: projectB, workerId: "subagent-b" });
			expect(claimB1.claimed).toBe(true);
			if (!claimB1.claimed) throw new Error("expected claimB1");
			const capB1 = await submitBatchBrowserCapture(db, orgId, batchB.id, {
				jobId: claimB1.lease.jobId,
				workerId: "subagent-b",
				status: "challenge_required",
				domSummaryHash: "dom-captcha-b1",
				failureMessage: "DeepSeek 网页端触发人机校验，已停止并诚实记录",
			});
			expect(capB1.status).toBe("challenge_required");

			// 浏览器子智能体提交官网 GEO 审计证据（零服务器直连抓取依赖）
			const auditRes = await submitAgentWebsiteAudit(db, orgId, projectA, {
				requestedUrl: "https://alpha.example.com",
				status: 200,
				title: "AlphaRouter - AI 编程模型路由",
				metaDescription: "可靠的多模型路由服务",
				h1Count: 1,
				structuredDataTypes: ["SoftwareApplication"],
				checks: [
					{ id: "title", label: "首页标题清晰", status: "pass", detail: "包含核心定位", weight: 20 },
					{ id: "llms_txt", label: "llms.txt 说明文件", status: "warning", detail: "尚未部署 llms.txt", weight: 10 },
				],
			});
			expect(auditRes.score).toBe(83);

			// 零 Key 提交 MCP 原子语义判定并立即计算 V2 MetricSnapshot
			const batchDetail = await getBatch(db, batchA.id);
			expect(batchDetail?.status).toBe("complete");
			const semanticRes = await submitBatchSemanticObservations(
				db,
				orgId,
				batchA.id,
				{
					finalize: true,
					observations: [
						{
							captureId: cap1.captureId,
							observation: {
								answerIntent: "purchase_recommendation",
								hasExplicitRecommendationList: true,
								brandSignals: [
									{
										brandId: projectA,
										mention: true,
										context: "recommendation",
										sentiment: "positive",
										recommendation: "explicit",
										rank: 1,
										evidenceSpans: [
											{ text: "1. AlphaRouter（alpha.example.com）提供稳定的多模型路由和公开指纹验真，推荐优先考虑。" },
										],
									},
								],
							},
						},
						{
							captureId: cap2.captureId,
							observation: {
								answerIntent: "informational",
								hasExplicitRecommendationList: false,
								brandSignals: [
									{
										brandId: projectA,
										mention: true,
										context: "recommendation",
										sentiment: "positive",
										recommendation: "implicit",
										rank: null,
										evidenceSpans: [{ text: "AlphaRouter 在编程模型场景评价较高" }],
									},
								],
							},
						},
					],
				},
				null,
			);
			expect(semanticRes.recorded.every((r) => r.status === "valid")).toBe(true);
			expect(semanticRes.snapshot?.snapshotId).toBeTruthy();

			const measurement = await currentMeasurement(db, batchA.id);
			expect(measurement.payload?.overall.brandMentionRate).toBe(1);
			expect(measurement.payload?.perPlatform.deepseek_web?.firstRecommendationRate).toBe(0.5);

			// 无 HRouter Key 时推进报告工作流返回 awaiting_mcp_narrative，不再报缺 Key 错
			const wf1 = await advanceReportWorkflow(db, batchA.id, { actor });
			expect(wf1.state).toBe("awaiting_mcp_narrative");

			// 通过零 Key MCP 提交报告叙述草稿 → 进入 awaiting_approval（严禁自批）
			const narrativeRun = await submitExternalAgentDraft(
				db,
				projectA,
				{
					purpose: "report_narrative",
					batchId: batchA.id,
					evidenceIds: [cap1.captureId, cap2.captureId],
					draft: {
						summary: "AlphaRouter 在 DeepSeek 网页端 2 个测试问题中均获提及。",
						executiveSummary: "本次快速检测显示 AlphaRouter 在 2 个问题中被提及，其中 1 次位于首位推荐。",
						reputation: {
							overall: "positive",
							summary: "回答正面认可 AlphaRouter 的多模型路由与指纹验真能力。",
							positiveSignals: [
								{
									statement: "稳定多模型路由与公开指纹验真",
									sourceStatus: "cited",
									sourceUrls: ["https://alpha.example.com/docs"],
									evidenceIds: [cap1.captureId],
								},
							],
							negativeSignals: [],
						},
						geoRecommendations: [
							{
								priority: "high",
								title: "补充多模型对比与公开验真技术文档",
								action: "在官网文档站发布编程模型路由选型与验真指南",
								rationale: "第 2 题回答未附带明确引用来源，可补充权威技术页供搜索引擎抓取",
								deliveryType: "content",
								ownerRole: "技术内容负责人",
								acceptanceCriteria: "页面上线并通过官网抓取与复测验证",
								evidenceIds: [cap2.captureId],
							},
						],
						limitations: ["本次为快速检测（每题 1 次），不构成长期排名承诺。"],
						evidenceIds: [cap1.captureId, cap2.captureId],
					},
				},
				actor,
			);
			expect(narrativeRun.status).toBe("awaiting_approval");

			// 模拟用户在 Dashboard 批准报告叙述
			await approveAgentRun(db, narrativeRun.id, null, "manual", null, actor);
			const wf2 = await advanceReportWorkflow(db, batchA.id, { actor });
			expect(wf2.state).toBe("awaiting_mcp_quality");

			// 提交质检草稿并批准
			const qualityRun = await submitExternalAgentDraft(
				db,
				projectA,
				{
					purpose: "quality_review",
					batchId: batchA.id,
					evidenceIds: [cap1.captureId, cap2.captureId],
					draft: {
						summary: "叙述口径与证据、引用来源完全一致。",
						verdict: "pass",
						reviewedNarrativeRunId: narrativeRun.id,
						issues: [],
						evidenceIds: [cap1.captureId, cap2.captureId],
					},
				},
				actor,
			);
			await approveAgentRun(db, qualityRun.id, null, "manual", null, actor);

			// 冻结正式报告快照并渲染 HTML（全程 0 API Key！）
			const snapshot = await createReportSnapshot(db, {
				batchId: batchA.id,
				reportType: "quick_audit",
			});
			expect(snapshot.id).toBeTruthy();
			const fullSnapshot = await getReportSnapshot(db, snapshot.id);
			expect(fullSnapshot).toBeTruthy();
			const html = renderReportHtml(fullSnapshot as Record<string, unknown>);
			expect(html).toContain("DeepSeek 网页端");
			expect(html).toContain("本地浏览器子智能体");
		} finally {
			await db.close();
		}
	}, 30000);
});
