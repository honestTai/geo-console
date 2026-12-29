#!/usr/bin/env node
import { createInterface } from "node:readline";
import type { DatabaseSync } from "node:sqlite";
import { ZodError } from "zod";
import { openPluginDb, resolvePluginDbPath } from "./db";
import {
	claimBrowserCapture,
	confirmProjectScope,
	createCaptureBatch,
	createProject,
	GeoPluginError,
	getBatchDetail,
	getProjectDetail,
	getProjectTrends,
	getReportSnapshot,
	listBrowserPlatformsStatus,
	listDrafts,
	listProjects,
	releaseBrowserCapture,
	submitAgentDraft,
	submitBatchCapture,
	submitSemanticJudgments,
	submitWebsiteAudit,
	upsertKnowledgeNote,
} from "./domain";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "zz-geo", version: "1.0.0" };

const WORKFLOW_GUIDE_MD = `# ZZ Geo 零 Key GEO 标准作业指南（hsocial ADE 插件版）

## 标准 6 步闭环（无需任何第三方 API Key）
1. **核查状态**：先调用 \`geo_list_projects\` 与 \`geo_browser_platforms_status\` 查看已有客户与 9 大 AI 网页平台并发/冷却状态。
2. **建档与冻结范围**：若客户不存在，调用 \`geo_create_project\`，再结合官网实测调用 \`geo_submit_website_audit\`，最后调用 \`geo_confirm_project_scope\` 冻结品牌别名、竞品与分意图监测问题（点名 / 不点名选型 / 横向对比）。
3. **跨客户安全租约采样**：调用 \`geo_create_capture_batch\` 创建 \`quick_audit\` / \`baseline\` / \`retest\` 批次，循环调用 \`geo_claim_browser_capture\` 领取任务，使用 hsocial 内置 \`browser\` 或 \`hsocial-chrome\` 在**全新独立对话上下文**向对应 AI 网页平台提问，拿回完整回答与可见引用链接后立即调用 \`geo_submit_batch_capture\` 落不可变证据。
4. **严格 V2 语义判定**：调用 \`geo_get_batch\` 读取 \`complete\` 回答，逐条生成符合 \`geo.semantic-observation.v1\` 的原子判定（\`evidenceSpans\` 必须逐字取自原文且 UTF-16 偏移完全一致），调用 \`geo_submit_semantic_judgments\` 即时计算确定性 V2 指标快照。
5. **提交草稿供人工审批（严禁自批）**：调用 \`geo_submit_draft\` 提交诊断/整改/优化文章/报告叙述草稿（全部自动进入 \`awaiting_approval\`），提醒用户在 hsocial 侧栏「GEO → 审批与报告」点击人工批准。
6. **交付与同配置复测**：人工批准并冻结报告后，可调用 \`geo_get_report\` 读取冻结快照并输出至 \`exports/\`；发布整改文章后用 \`geo_upsert_knowledge_and_receipt\` 登记发布回执，再调用 \`geo_create_capture_batch(kind="retest", compareToBatchId=...)\` 发起严格同配置复测。

## 不可违反红线
- 客户严格按 \`projectId\` 隔离，绝不跨客户复用浏览器会话上下文。
- 原始证据（\`query_captures\` / \`website_audits\`）只追加不可篡改，严禁编造回答或引用链接。
- 遇登录墙或验证码**严禁绕过**，立即停止并诚实上报 \`status="login_required"\` 或 \`"challenge_required"\`。
- MCP **物理上不包含任何审批工具**，高风险草稿一律由用户在 GEO 插件看板人工确认。
`;

type ToolSpec = {
	name: string;
	description: string;
	annotations: {
		readOnlyHint: boolean;
		destructiveHint: boolean;
		idempotentHint: boolean;
		openWorldHint: boolean;
	};
	inputSchema: Record<string, unknown>;
	run: (db: DatabaseSync, args: Record<string, unknown>) => unknown;
};

const PLATFORM_ENUM = [
	"chatgpt_web",
	"yuanbao_web",
	"deepseek_web",
	"kimi_web",
	"doubao_web",
	"qwen_web",
	"perplexity_web",
	"claude_web",
	"gemini_web",
];

export const MCP_TOOLS: ToolSpec[] = [
	// ---- Read-only tools (8) ----
	{
		name: "geo_workflow_guide",
		description: "返回 ZZ Geo 零 Key ADE 标准操作流程、9 平台租约规则、V2 语义校验要求与人工审批红线。",
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: { type: "object", properties: {} },
		run: () => ({ guide: WORKFLOW_GUIDE_MD }),
	},
	{
		name: "geo_list_projects",
		description: "列出所有 GEO 客户档案、最新批次 V2 指标摘要与待人工审批草稿数。",
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: {
			type: "object",
			properties: { includeArchived: { type: "boolean", description: "是否包含已封档客户，默认 false" } },
		},
		run: (db, args) => ({ projects: listProjects(db, args.includeArchived === true) }),
	},
	{
		name: "geo_get_project",
		description: "获取指定客户的完整档案、当前冻结监测范围（含品牌白名单 ID、竞品与问题库）、批次列表与官网体检记录。",
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["projectId"],
			properties: { projectId: { type: "string" } },
		},
		run: (db, args) => getProjectDetail(db, String(args.projectId ?? "")),
	},
	{
		name: "geo_browser_platforms_status",
		description: "查询 9 大 AI 网页平台当前的跨客户并发上限、最小冷却间隔、今日配额、活跃租约数与待采队列数。",
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: { type: "object", properties: {} },
		run: (db) => ({ platforms: listBrowserPlatformsStatus(db) }),
	},
	{
		name: "geo_get_batch",
		description: "分页读取指定批次的冻结配置、采样进度、原始回答与引用证据以及确定性 V2 指标快照。",
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["batchId"],
			properties: {
				batchId: { type: "string" },
				platform: { type: "string", enum: ["all", ...PLATFORM_ENUM] },
				status: { type: "string" },
				limit: { type: "integer", minimum: 1, maximum: 100 },
				offset: { type: "integer", minimum: 0 },
			},
		},
		run: (db, args) =>
			getBatchDetail(db, String(args.batchId ?? ""), {
				platform: typeof args.platform === "string" ? args.platform : undefined,
				status: typeof args.status === "string" ? args.status : undefined,
				limit: typeof args.limit === "number" ? args.limit : 40,
				offset: typeof args.offset === "number" ? args.offset : 0,
			}),
	},
	{
		name: "geo_get_project_trends",
		description: "查询客户历次批次的 V2 指标演变趋势及同配置基线 vs 复测配对漂移数据。",
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["projectId"],
			properties: { projectId: { type: "string" } },
		},
		run: (db, args) => getProjectTrends(db, String(args.projectId ?? "")),
	},
	{
		name: "geo_list_pending_approvals",
		description: "列出等待用户在 GEO 看板人工审批的草稿摘要（MCP 无审批权限，仅用于提醒用户核准）。",
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: {
			type: "object",
			properties: { projectId: { type: "string" } },
		},
		run: (db, args) => {
			const drafts = listDrafts(db, {
				projectId: typeof args.projectId === "string" ? args.projectId : undefined,
				status: "awaiting_approval",
				limit: 50,
			});
			return { count: drafts.length, drafts };
		},
	},
	{
		name: "geo_get_report",
		description:
			"读取已由人工在看板冻结的不可变报告快照（含确定性指标、SHA-256 与 Markdown 正文，可用于输出至 exports/）。",
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["reportId"],
			properties: {
				reportId: { type: "string" },
				includeBodies: { type: "boolean", description: "是否返回完整 HTML/Markdown/CSV 正文，默认 true" },
			},
		},
		run: (db, args) => getReportSnapshot(db, String(args.reportId ?? ""), args.includeBodies !== false),
	},

	// ---- Write tools (10) — explicitly readOnlyHint: false so McpHub blocks them in readonly sessions ----
	{
		name: "geo_create_project",
		description: "新建一个独立隔离的 GEO 客户档案（初始为 draft 状态，随后需调用 geo_confirm_project_scope 激活）。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["name"],
			properties: {
				name: { type: "string" },
				brandName: { type: "string" },
				aliases: { type: "array", items: { type: "string" } },
				websiteUrl: { type: "string" },
				domains: { type: "array", items: { type: "string" } },
				industry: { type: "string" },
				description: { type: "string" },
			},
		},
		run: (db, args) => ({ project: createProject(db, args) }),
	},
	{
		name: "geo_confirm_project_scope",
		description:
			"冻结客户的品牌别名、监测竞品名单与按意图分组的监测问题库（named / unbranded / comparison），并将客户激活为 active。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["projectId", "prompts"],
			properties: {
				projectId: { type: "string" },
				aliases: { type: "array", items: { type: "string" } },
				websiteUrl: { type: "string" },
				domains: { type: "array", items: { type: "string" } },
				competitors: {
					type: "array",
					items: {
						type: "object",
						required: ["name"],
						properties: {
							id: { type: "string" },
							name: { type: "string" },
							aliases: { type: "array", items: { type: "string" } },
							domain: { type: ["string", "null"] },
						},
					},
				},
				prompts: {
					type: "array",
					items: {
						type: "object",
						required: ["text"],
						properties: {
							id: { type: "string" },
							text: { type: "string" },
							intent: { type: "string", enum: ["named", "unbranded", "comparison"] },
							topic: { type: "string" },
						},
					},
				},
				notes: { type: "string" },
			},
		},
		run: (db, args) => confirmProjectScope(db, args),
	},
	{
		name: "geo_create_capture_batch",
		description:
			"创建 agent_browser 冻结采样批次（quick_audit / baseline / retest）。retest 强制逐字段复用 compareToBatchId 基线配置。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["projectId", "kind"],
			properties: {
				projectId: { type: "string" },
				kind: { type: "string", enum: ["quick_audit", "baseline", "retest"] },
				platforms: { type: "array", items: { type: "string", enum: PLATFORM_ENUM } },
				repeats: { type: "integer", minimum: 1, maximum: 5 },
				accountCategory: { type: "string", enum: ["anonymous", "logged_in_user"] },
				compareToBatchId: { type: "string" },
			},
		},
		run: (db, args) => ({ batch: createCaptureBatch(db, args) }),
	},
	{
		name: "geo_claim_browser_capture",
		description:
			"按跨客户全局平台并发锁、冷却间隔与日配额领取一条待采样本，返回带代次的 lease 与强制空白上下文隔离策略。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["workerId"],
			properties: {
				workerId: { type: "string" },
				projectId: { type: "string" },
				batchId: { type: "string" },
				platforms: { type: "array", items: { type: "string", enum: PLATFORM_ENUM } },
				leaseTtlSec: { type: "integer", minimum: 30, maximum: 900 },
			},
		},
		run: (db, args) => claimBrowserCapture(db, args),
	},
	{
		name: "geo_release_browser_capture",
		description: "在无法继续采样时主动归还当前租约，使样本回到待采队列。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["jobId", "leaseId", "leaseGeneration", "workerId"],
			properties: {
				jobId: { type: "string" },
				leaseId: { type: "string" },
				leaseGeneration: { type: "integer", minimum: 1 },
				workerId: { type: "string" },
			},
		},
		run: (db, args) => releaseBrowserCapture(db, args),
	},
	{
		name: "geo_submit_batch_capture",
		description:
			"写回浏览器实测获取的不可变回答原文与最终引用来源，或诚实上报 login_required / challenge_required / rate_limited 受阻状态。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["batchId", "jobId", "leaseId", "leaseGeneration", "workerId", "status"],
			properties: {
				batchId: { type: "string" },
				jobId: { type: "string" },
				leaseId: { type: "string" },
				leaseGeneration: { type: "integer", minimum: 1 },
				workerId: { type: "string" },
				status: {
					type: "string",
					enum: ["complete", "no_answer", "login_required", "challenge_required", "rate_limited", "timeout", "failed"],
				},
				answerText: { type: ["string", "null"] },
				pageUrl: { type: "string" },
				sources: {
					type: "array",
					items: {
						type: "object",
						required: ["url"],
						properties: {
							url: { type: "string" },
							title: { type: ["string", "null"] },
							position: { type: "integer", minimum: 1 },
							isCitation: { type: "boolean" },
						},
					},
				},
				queryFanOut: { type: "array", items: { type: "string" } },
				sourceVisibility: { type: "string", enum: ["available", "partial", "unavailable"] },
				failureCode: { type: ["string", "null"] },
				failureMessage: { type: ["string", "null"] },
				latencyMs: { type: "integer", minimum: 0 },
				model: { type: "string" },
			},
		},
		run: (db, args) => submitBatchCapture(db, args),
	},
	{
		name: "geo_submit_semantic_judgments",
		description:
			"提交逐条严格符合 geo.semantic-observation.v1 的零 Key 原子语义判定（强校验原文 UTF-16 片段与品牌白名单），并即时计算确定性 V2 MetricSnapshot。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["batchId", "observations"],
			properties: {
				batchId: { type: "string" },
				modelId: { type: "string" },
				finalize: { type: "boolean" },
				observations: {
					type: "array",
					items: {
						type: "object",
						required: ["captureId", "observation"],
						properties: {
							captureId: { type: "string" },
							observation: { type: "object" },
						},
					},
				},
			},
		},
		run: (db, args) => submitSemanticJudgments(db, args),
	},
	{
		name: "geo_submit_website_audit",
		description:
			"写回浏览器实测完成的只追加官网 GEO 体检评分、技术告警（如 llms.txt 编码、SSR、语义标题）与检查项证据。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["projectId", "pageUrl", "score"],
			properties: {
				projectId: { type: "string" },
				pageUrl: { type: "string" },
				score: { type: "integer", minimum: 0, maximum: 100 },
				summary: { type: "string" },
				findings: { type: "array", items: { type: "object" } },
				checks: { type: "array", items: { type: "object" } },
			},
		},
		run: (db, args) => submitWebsiteAudit(db, args),
	},
	{
		name: "geo_submit_draft",
		description:
			"提交诊断、整改规划、优化文章或报告叙述草稿。所有草稿均强制以 awaiting_approval 进入 GEO 看板审批中心，MCP 严禁自批。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["projectId", "purpose", "title", "contentMd"],
			properties: {
				projectId: { type: "string" },
				batchId: { type: "string" },
				purpose: { type: "string", enum: ["diagnosis", "remediation", "article", "report_narrative"] },
				title: { type: "string" },
				summary: { type: "string" },
				contentMd: { type: "string" },
				structured: { type: "object" },
				evidenceIds: { type: "array", items: { type: "string" } },
			},
		},
		run: (db, args) => ({ draft: submitAgentDraft(db, args) }),
	},
	{
		name: "geo_upsert_knowledge_and_receipt",
		description: "录入经过核验的客户事实（fact）或人工发布后的线上文章回执（publication_receipt）。",
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		inputSchema: {
			type: "object",
			required: ["projectId", "title", "content"],
			properties: {
				projectId: { type: "string" },
				id: { type: "string" },
				kind: { type: "string", enum: ["fact", "publication_receipt"] },
				title: { type: "string" },
				content: { type: "string" },
				sourceUrl: { type: "string" },
			},
		},
		run: (db, args) => upsertKnowledgeNote(db, args),
	},
];

const TOOL_MAP = new Map(MCP_TOOLS.map((t) => [t.name, t]));

export type JsonRpcRequest = {
	jsonrpc?: string;
	id?: string | number | null;
	method: string;
	params?: Record<string, unknown>;
};

function formatToolCallError(error: unknown): string {
	if (error instanceof GeoPluginError) return `[${error.code}] ${error.message}`;
	if (error instanceof ZodError) {
		return `[INVALID_ARGUMENT] ${error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
	}
	return error instanceof Error ? error.message : String(error);
}

function handleToolCall(
	db: DatabaseSync,
	id: string | number | null,
	params?: Record<string, unknown>,
): Record<string, unknown> {
	const name = String(params?.name ?? "");
	const tool = TOOL_MAP.get(name);
	if (!tool) {
		return {
			jsonrpc: "2.0",
			id,
			result: { isError: true, content: [{ type: "text", text: `未知工具：${name}` }] },
		};
	}
	const rawArgs = params?.arguments;
	const args =
		rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
	try {
		const data = tool.run(db, args);
		return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] } };
	} catch (error) {
		return {
			jsonrpc: "2.0",
			id,
			result: { isError: true, content: [{ type: "text", text: formatToolCallError(error) }] },
		};
	}
}

export function handleMcpRequest(db: DatabaseSync, req: JsonRpcRequest): Record<string, unknown> | null {
	const id = req.id ?? null;
	if (req.method.startsWith("notifications/")) return null;
	switch (req.method) {
		case "ping":
			return { jsonrpc: "2.0", id, result: {} };
		case "initialize": {
			const requested = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "";
			const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : "2025-03-26";
			return {
				jsonrpc: "2.0",
				id,
				result: {
					protocolVersion,
					capabilities: { tools: {}, resources: {} },
					serverInfo: SERVER_INFO,
					instructions: WORKFLOW_GUIDE_MD,
				},
			};
		}
		case "tools/list":
			return {
				jsonrpc: "2.0",
				id,
				result: {
					tools: MCP_TOOLS.map(({ name, description, annotations, inputSchema }) => ({
						name,
						description,
						annotations,
						inputSchema,
					})),
				},
			};
		case "resources/list":
			return {
				jsonrpc: "2.0",
				id,
				result: {
					resources: [
						{
							uri: "geo://guide/workflow",
							name: "ZZ Geo 零 Key 标准工作流指南",
							mimeType: "text/markdown",
							description: "包含 6 步零 Key GEO 闭环、租约规则、V2 语义判定要求与人工审批红线。",
						},
					],
				},
			};
		case "resources/read": {
			const uri = String(req.params?.uri ?? "");
			if (uri !== "geo://guide/workflow") {
				return { jsonrpc: "2.0", id, error: { code: -32602, message: `未知资源：${uri}` } };
			}
			return {
				jsonrpc: "2.0",
				id,
				result: { contents: [{ uri, mimeType: "text/markdown", text: WORKFLOW_GUIDE_MD }] },
			};
		}
		case "tools/call":
			return handleToolCall(db, id, req.params);
		default:
			return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${req.method}` } };
	}
}

export function startMcpServer(dbPath: string = resolvePluginDbPath(import.meta.url)): void {
	const db = openPluginDb(dbPath);
	const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
	rl.on("line", (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;
		let parsed: JsonRpcRequest;
		try {
			parsed = JSON.parse(trimmed) as JsonRpcRequest;
		} catch {
			process.stdout.write(
				`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
			);
			return;
		}
		const reply = handleMcpRequest(db, parsed);
		if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
	});
	const close = () => {
		try {
			db.close();
		} catch {
			// Ignore close error on shutdown.
		}
	};
	rl.once("close", close);
	process.once("SIGTERM", () => {
		close();
		process.exit(0);
	});
	process.once("SIGINT", () => {
		close();
		process.exit(0);
	});
}

const isEntrypoint =
	process.argv[1] !== undefined && (process.argv[1].endsWith("server.mjs") || process.argv[1].endsWith("mcp.ts"));
if (isEntrypoint) {
	startMcpServer();
}
