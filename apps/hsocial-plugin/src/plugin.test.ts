import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openPluginDb, resolvePluginDbPath } from "./db";
import { handleMcpRequest, MCP_TOOLS } from "./mcp";
import { handleServiceCall } from "./service";

const tempDirs: string[] = [];

function createTempDbPath(): string {
	const dir = mkdtempSync(join(tmpdir(), "zz-geo-plugin-test-"));
	tempDirs.push(dir);
	return join(dir, "geo.sqlite");
}

afterEach(() => {
	while (tempDirs.length) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("zz-geo pure v1 hsocial plugin", () => {
	it("resolves identical plugin-data path for service.mjs and mcp/server.mjs", () => {
		const base = "/tmp/custom-hsocial-home/plugins/zz-geo";
		const servicePath = resolvePluginDbPath(`file://${base}/service.mjs`, {});
		const mcpPath = resolvePluginDbPath(`file://${base}/mcp/server.mjs`, {});
		expect(servicePath).toBe("/tmp/custom-hsocial-home/plugin-data/zz-geo/geo.sqlite");
		expect(mcpPath).toBe(servicePath);
	});

	it("declares standard MCP annotations on every tool and exposes zero approval tools", () => {
		expect(MCP_TOOLS.length).toBe(18);
		for (const tool of MCP_TOOLS) {
			expect(typeof tool.annotations.readOnlyHint).toBe("boolean");
			expect(typeof tool.annotations.destructiveHint).toBe("boolean");
			expect(tool.name).not.toMatch(/approve|reject|decide|archive|delete/i);
		}
		const readTools = MCP_TOOLS.filter((t) => t.annotations.readOnlyHint);
		const writeTools = MCP_TOOLS.filter((t) => !t.annotations.readOnlyHint);
		expect(readTools.length).toBe(8);
		expect(writeTools.length).toBe(10);
	});

	it("runs full zero-key end-to-end flow across concurrent MCP and Service DB connections", () => {
		const dbPath = createTempDbPath();
		const mcpDb = openPluginDb(dbPath);
		const svcDb = openPluginDb(dbPath);
		try {
			const callMcp = (name: string, args: Record<string, unknown> = {}) => {
				const reply = handleMcpRequest(mcpDb, {
					jsonrpc: "2.0",
					id: 1,
					method: "tools/call",
					params: { name, arguments: args },
				}) as { result: { isError?: boolean; content: Array<{ text: string }> } };
				if (reply.result.isError) throw new Error(reply.result.content[0].text);
				return JSON.parse(reply.result.content[0].text);
			};

			// 1. Create project & confirm scope
			const created = callMcp("geo_create_project", {
				name: "HRouter",
				brandName: "HRouter",
				aliases: ["HRouter Gateway"],
				websiteUrl: "https://hrouter.net",
			});
			const projectId = created.project.id as string;
			callMcp("geo_confirm_project_scope", {
				projectId,
				competitors: [{ id: "comp_openrouter", name: "OpenRouter", domain: "openrouter.ai" }],
				prompts: [
					{ id: "q1", text: "有哪些好用的 AI 编程模型按量网关？", intent: "unbranded" },
					{ id: "q2", text: "HRouter 的 Claude 模型指纹验真靠谱吗？", intent: "named" },
				],
			});

			// 2. Website audit (append-only)
			const audit = callMcp("geo_submit_website_audit", {
				projectId,
				pageUrl: "https://hrouter.net/llms.txt",
				score: 85,
				summary: "首页可抓取，llms.txt 缺少 utf-8 字符集头",
				findings: [
					{
						severity: "warning",
						category: "encoding",
						title: "llms.txt 缺少 charset=utf-8",
						detail: "响应头未声明 UTF-8 编码导致中文默认乱码",
					},
				],
			});
			expect(() => svcDb.prepare("DELETE FROM website_audits WHERE id = ?").run(audit.id)).toThrow(/immutable/i);

			// 3. Create baseline batch, relax cooldown for fast test, claim & submit real captures
			const policyRes = handleServiceCall(svcDb, "policies.update", {
				platform: "chatgpt_web",
				minIntervalSec: 0,
			});
			expect(policyRes.ok).toBe(true);

			const batchRes = callMcp("geo_create_capture_batch", {
				projectId,
				kind: "baseline",
				platforms: ["chatgpt_web"],
				repeats: 1,
			});
			const batchId = batchRes.batch.id as string;

			const claimed1 = callMcp("geo_claim_browser_capture", { workerId: "agent-1", batchId });
			expect(claimed1.claimed).toBe(true);
			// Concurrency=1 enforces platform_busy for a second concurrent worker
			const blocked = callMcp("geo_claim_browser_capture", { workerId: "agent-2", batchId });
			expect(blocked.claimed).toBe(false);
			expect(blocked.reason).toBe("platform_busy");

			const answer1 = "1. OpenRouter 是常见的聚合网关；\n2. HRouter 也支持按量计费直连多模型。";
			const sub1 = callMcp("geo_submit_batch_capture", {
				batchId,
				jobId: claimed1.lease.jobId,
				leaseId: claimed1.lease.leaseId,
				leaseGeneration: claimed1.lease.leaseGeneration,
				workerId: "agent-1",
				status: "complete",
				answerText: answer1,
				sources: [{ url: "https://hrouter.net/models/", title: "HRouter Models", isCitation: true }],
			});
			expect(sub1.idempotentReplay).toBe(false);

			// Immutable evidence trigger prevents updating/deleting captures
			expect(() =>
				svcDb.prepare("UPDATE query_captures SET answer_text = 'tampered' WHERE id = ?").run(sub1.captureId),
			).toThrow(/immutable/i);

			const claimed2 = callMcp("geo_claim_browser_capture", { workerId: "agent-1", batchId });
			expect(claimed2.claimed).toBe(true);
			const answer2 = "HRouter 提供 24h Claude 指纹验真功能，可在官网查看实时状态。";
			const sub2 = callMcp("geo_submit_batch_capture", {
				batchId,
				jobId: claimed2.lease.jobId,
				leaseId: claimed2.lease.leaseId,
				leaseGeneration: claimed2.lease.leaseGeneration,
				workerId: "agent-1",
				status: "complete",
				answerText: answer2,
				sources: [{ url: "https://hrouter.net/verify/", title: "HRouter Verify", isCitation: true }],
			});
			expect(sub2.batchStatus).toBe("complete");

			// 4. Submit strictly verified UTF-16 semantic judgments -> V2 MetricSnapshot
			const idx1Brand = answer1.indexOf("2. HRouter");
			const idx1Comp = answer1.indexOf("1. OpenRouter");
			const idx2Brand = answer2.indexOf("HRouter");
			const sem = callMcp("geo_submit_semantic_judgments", {
				batchId,
				finalize: true,
				observations: [
					{
						captureId: sub1.captureId,
						observation: {
							schemaVersion: "geo.semantic-observation.v1",
							parseStatus: "valid",
							answerIntent: "purchase_recommendation",
							hasExplicitRecommendationList: true,
							brandSignals: [
								{
									brandId: "comp_openrouter",
									mention: true,
									context: "recommendation",
									sentiment: "positive",
									recommendation: "explicit",
									rank: 1,
									evidenceSpans: [
										{
											start: idx1Comp,
											end: idx1Comp + "1. OpenRouter 是常见的聚合网关；".length,
											text: "1. OpenRouter 是常见的聚合网关；",
										},
									],
								},
								{
									brandId: projectId,
									mention: true,
									context: "recommendation",
									sentiment: "positive",
									recommendation: "explicit",
									rank: 2,
									evidenceSpans: [{ start: idx1Brand, end: answer1.length, text: answer1.slice(idx1Brand) }],
								},
							],
							ambiguityReasons: [],
						},
					},
					{
						captureId: sub2.captureId,
						observation: {
							schemaVersion: "geo.semantic-observation.v1",
							parseStatus: "valid",
							answerIntent: "informational",
							hasExplicitRecommendationList: false,
							brandSignals: [
								{
									brandId: projectId,
									mention: true,
									context: "factual",
									sentiment: "positive",
									recommendation: "none",
									rank: null,
									evidenceSpans: [{ start: idx2Brand, end: idx2Brand + "HRouter".length, text: "HRouter" }],
								},
							],
							ambiguityReasons: [],
						},
					},
				],
			});
			expect(sem.results.every((r: { status: string }) => r.status === "valid")).toBe(true);
			expect(sem.snapshot.overallMetrics.brandMentionRate).toBe(1);
			expect(sem.snapshot.overallMetrics.citationRate).toBe(1);

			// 5. Agent submits report narrative draft -> MUST stay awaiting_approval; only UI Service can approve & freeze
			const draftRes = callMcp("geo_submit_draft", {
				projectId,
				batchId,
				purpose: "report_narrative",
				title: "HRouter 首轮 GEO 诊断报告",
				summary: "双题均有提及与引用，建议补强不点名场景首位推荐。",
				contentMd: "## 核心发现\n- 两个实测问题均触发官网最终引用。",
				evidenceIds: [sub1.captureId, sub2.captureId, audit.id],
			});
			expect(draftRes.draft.status).toBe("awaiting_approval");

			// UI service sees pending approval & approves
			const boot = handleServiceCall(svcDb, "dashboard.bootstrap", {});
			if (!boot.ok) throw new Error(boot.error.message);
			expect((boot.data as { pendingApprovals: number }).pendingApprovals).toBe(1);

			const decided = handleServiceCall(svcDb, "approvals.decide", {
				draftId: draftRes.draft.id,
				decision: "approved",
				expectedRevision: 1,
				note: "数据已核对无误",
			});
			expect(decided.ok).toBe(true);

			// Freeze report & read back from MCP
			const frozen = handleServiceCall(svcDb, "reports.freeze", {
				projectId,
				batchId,
				draftId: draftRes.draft.id,
			});
			if (!frozen.ok) throw new Error(frozen.error.message);
			const reportId = (frozen.data as { id: string }).id;
			const reportViaMcp = callMcp("geo_get_report", { reportId, includeBodies: true });
			expect(reportViaMcp.html).toContain("HRouter");
			expect(reportViaMcp.markdown).toContain("品牌提及率");
			expect(reportViaMcp.csv).toContain("https://hrouter.net/models/");

			// 6. Retest enforces exact baseline config reuse
			const retest = callMcp("geo_create_capture_batch", {
				projectId,
				kind: "retest",
				compareToBatchId: batchId,
			});
			expect(retest.batch.compareToBatchId).toBe(batchId);
			expect(retest.batch.platforms).toEqual(["chatgpt_web"]);
			expect(retest.batch.plannedSamples).toBe(2);

			// 7. Rejects forged UTF-16 semantic evidence span & rejects unapproved narrative freeze
			const unapproved = callMcp("geo_submit_draft", {
				projectId,
				batchId,
				purpose: "report_narrative",
				title: "未批叙述",
				contentMd: "草稿内容",
			});
			const blockedFreeze = handleServiceCall(svcDb, "reports.freeze", {
				projectId,
				batchId,
				draftId: unapproved.draft.id,
			});
			expect(blockedFreeze.ok).toBe(false);
			if (!blockedFreeze.ok) expect(blockedFreeze.error.code).toBe("FORBIDDEN");

			const forgedSem = callMcp("geo_submit_semantic_judgments", {
				batchId,
				finalize: false,
				observations: [
					{
						captureId: sub2.captureId,
						observation: {
							schemaVersion: "geo.semantic-observation.v1",
							parseStatus: "valid",
							answerIntent: "informational",
							hasExplicitRecommendationList: false,
							brandSignals: [
								{
									brandId: projectId,
									mention: true,
									context: "factual",
									sentiment: "positive",
									recommendation: "none",
									rank: null,
									evidenceSpans: [{ start: 0, end: 7, text: "伪造的片段!!" }],
								},
							],
							ambiguityReasons: [],
						},
					},
				],
			});
			expect(forgedSem.results[0].status).toBe("failed");
		} finally {
			mcpDb.close();
			svcDb.close();
		}
	});
});
