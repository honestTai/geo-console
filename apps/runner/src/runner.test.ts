import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	addRoutingRuleVersion,
	approveAgent,
	authenticateRunner,
	claimAgentTask,
	completeAgentTask,
	createRunner,
	type Database,
	enqueueDirectAgentTask,
	exportKbVaultMirrorSnapshot,
	failAgentTask,
	ingestEvent,
	migrateDatabase,
	openMemoryDatabase,
	proposeKbNoteRevision,
	recordAgentTaskArtifact,
	registerAgent,
	renewAgentTaskLease,
	reviewKbNoteRevision,
	routeEvent,
} from "@geo/core";
import { describe, expect, it } from "vitest";
import { probeLocalBrowserRuntime } from "./browser-probe";
import { startLocalMcpProxy } from "./mcp-proxy";
import { claimNextTaskFromServer, runRunnerOnce, startRunnerLoop } from "./runner";
import { syncVaultMirror } from "./vault-mirror";

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	const raw = Buffer.concat(chunks).toString("utf8");
	return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	const payload = JSON.stringify(body);
	res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
	res.end(payload);
}

async function startTestPlatformServer(db: Database) {
	const runTokens = new Map<string, { runId: string; taskId: string; runnerId: string }>();

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Compact PGlite-backed HTTP harness mirrors the `/api/runner/v1/*` wire protocol.
	const server = createServer(async (req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		const auth = req.headers.authorization ?? "";
		const token = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";

		if (req.method === "POST" && url.pathname === "/api/runner/v1/mcp/call") {
			const claims = runTokens.get(token);
			if (!claims) return sendJson(res, 401, { error: "invalid_run_token" });
			const body = await readJsonBody(req);
			const row = (
				await db.query<{
					id: string;
					organization_id: string;
					capability: string;
					skill: string | null;
					project_id: string | null;
					input: Record<string, unknown>;
				}>(
					"SELECT id,organization_id,capability,skill,project_id,input FROM agent_tasks WHERE id=$1 AND status='leased' AND lease_owner=$2 AND lease_expires_at>now()",
					[claims.taskId, claims.runnerId],
				)
			).rows[0];
			if (!row) return sendJson(res, 401, { error: "lease_expired" });
			if (body.tool === "read_task_context") {
				return sendJson(res, 200, {
					result: {
						taskId: row.id,
						runId: claims.runId,
						capability: row.capability,
						skill: row.skill,
						project: row.project_id ? { id: row.project_id, name: "测试客户", domain: "brand.example" } : null,
						input: row.input,
					},
				});
			}
			if (body.tool === "submit_task_artifact") {
				const args = (body.arguments ?? {}) as Record<string, unknown>;
				const artifactId = await recordAgentTaskArtifact(db, {
					taskId: row.id,
					runId: claims.runId,
					organizationId: row.organization_id,
					projectId: row.project_id,
					kind: "kb_proposal",
					title: String(args.title ?? "测试草稿"),
					content: (args.content as Record<string, unknown>) ?? {},
				});
				return sendJson(res, 200, { result: { artifactId, publiclySent: false } });
			}
			return sendJson(res, 403, { error: "unregistered_tool" });
		}

		const runner = token ? await authenticateRunner(db, token) : null;
		if (!runner) return sendJson(res, 401, { error: "invalid_runner_token" });

		if (req.method === "GET" && url.pathname === "/api/runner/v1/vault/export") {
			const snapshot = await exportKbVaultMirrorSnapshot(db, {
				organizationId: runner.organizationId,
				projectId: url.searchParams.get("projectId"),
			});
			return sendJson(res, 200, snapshot);
		}

		if (req.method === "POST" && url.pathname === "/api/runner/v1/tasks/claim") {
			const body = await readJsonBody(req);
			const waitMs = Number(body.waitMs ?? 0);
			const leaseSeconds = Number(body.leaseSeconds ?? 60);
			const deadline = Date.now() + waitMs;
			while (true) {
				const claimed = await claimAgentTask(db, runner.id, leaseSeconds);
				if (claimed) {
					const agent = (
						await db.query<{
							id: string;
							name: string;
							adapter: "acp" | "cli-exec" | "builtin";
							command: string[];
							capabilities: string[];
							trust_tier: "T1" | "T2";
						}>("SELECT id,name,adapter,command,capabilities,trust_tier FROM agents WHERE id=$1", [claimed.agentId])
					).rows[0];
					const runToken = `grun.${claimed.runId}`;
					runTokens.set(runToken, { runId: claimed.runId, taskId: claimed.taskId, runnerId: runner.id });
					return sendJson(res, 200, {
						task: {
							...claimed,
							agent: {
								id: agent.id,
								name: agent.name,
								adapter: agent.adapter,
								command: agent.command,
								capabilities: agent.capabilities,
								trustTier: agent.trust_tier,
							},
							mcpTools: ["read_task_context", "submit_task_artifact"],
							mcpToolSchemas: [
								{
									name: "read_task_context",
									description: "读取任务上下文",
									inputSchema: { type: "object", properties: {} },
								},
								{
									name: "submit_task_artifact",
									description: "提交任务草稿",
									inputSchema: {
										type: "object",
										properties: { kind: { type: "string" }, title: { type: "string" }, content: { type: "object" } },
									},
								},
							],
							runToken,
						},
					});
				}
				if (Date.now() >= deadline || req.destroyed) break;
				await new Promise((resolve) => setTimeout(resolve, 40));
			}
			return sendJson(res, 200, { task: null });
		}

		const actionMatch = /^\/api\/runner\/v1\/tasks\/([^/]+)\/(heartbeat|complete|fail)$/.exec(url.pathname);
		if (req.method === "POST" && actionMatch) {
			const [, taskId, action] = actionMatch;
			const body = await readJsonBody(req);
			if (action === "heartbeat") {
				const renewed = await renewAgentTaskLease(db, taskId, runner.id, Number(body.leaseSeconds ?? 60));
				if (!renewed) return sendJson(res, 409, { error: "lease_lost" });
				return sendJson(res, 200, { renewed: true, leaseExpiresAt: new Date(Date.now() + 60_000).toISOString() });
			}
			if (action === "complete") {
				try {
					const completed = await completeAgentTask(db, taskId, runner.id, {
						output: body.output,
						reportedUsage: (body.reportedUsage as Record<string, unknown> | null | undefined) ?? null,
						isolationInfo: (body.isolationInfo as Record<string, unknown> | null | undefined) ?? null,
					});
					return sendJson(res, 200, { completed });
				} catch (error) {
					return sendJson(res, 429, { error: error instanceof Error ? error.message : "budget_exceeded" });
				}
			}
			const failed = await failAgentTask(db, taskId, runner.id, String(body.error ?? "failed"));
			return sendJson(res, 200, { failed });
		}

		sendJson(res, 404, { error: "not_found" });
	});

	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
	const { port } = server.address() as AddressInfo;
	return {
		apiBaseUrl: `http://127.0.0.1:${port}`,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}

describe("本地 Runner、回环 MCP 代理与内置 CLI Agent (P1c)", () => {
	it("端到端闭环：事件 → 规则 → 任务 → Runner 长轮询 → 内置 CLI 经本地 MCP 代理读取并回写产出", async () => {
		const db = openMemoryDatabase();
		await migrateDatabase(db);
		await db.query(
			"INSERT INTO users (id,organization_id,email,display_name,role,password_hash) VALUES ('u1','default','u1@example.com','管理员','admin','h')",
		);
		await db.query(
			"INSERT INTO projects (id,organization_id,name,region,language,status) VALUES ('p1','default','测试客户','CN','zh-CN','active')",
		);
		const harness = await startTestPlatformServer(db);
		try {
			const agentId = await registerAgent(db, {
				organizationId: "default",
				name: "内置最小自研 Agent",
				adapter: "builtin",
				command: [],
				capabilities: ["kb.maintain"],
				trustTier: "T1",
				createdBy: "u1",
			});
			await approveAgent(db, agentId, "u1");
			const runner = await createRunner(db, {
				organizationId: "default",
				name: "本机 Runner",
				agentIds: [agentId],
				createdBy: "u1",
			});
			await addRoutingRuleVersion(db, {
				organizationId: "default",
				ruleKey: "note-sync",
				match: { source: "command", types: ["kb.sync"] },
				target: { capability: "kb.maintain", skill: "minimal-echo" },
				createdBy: "u1",
			});

			// Start continuous runner loop first (exercises long-poll wait before event arrives).
			const loop = startRunnerLoop({
				apiBaseUrl: harness.apiBaseUrl,
				runnerToken: runner.token,
				longPollWaitMs: 1_500,
				leaseSeconds: 60,
			});

			const ev = await ingestEvent(db, {
				organizationId: "default",
				projectId: "p1",
				source: "command",
				type: "kb.sync",
				subject: { kind: "doc", id: "intro" },
				summary: "验证端到端内置 CLI 执行",
				dedupeKey: "e2e-1",
			});
			const routed = await routeEvent(db, ev.id);
			const taskId = routed.taskIds[0];

			// Poll DB until Runner completes the task.
			const deadline = Date.now() + 8_000;
			let status = "pending";
			while (Date.now() < deadline) {
				const row = (await db.query<{ status: string }>("SELECT status FROM agent_tasks WHERE id=$1", [taskId]))
					.rows[0];
				status = row.status;
				if (status === "complete" || status === "failed") break;
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			await loop.stop();

			expect(status).toBe("complete");
			const taskRow = (
				await db.query<{ result: Record<string, unknown> }>("SELECT result FROM agent_tasks WHERE id=$1", [taskId])
			).rows[0];
			expect(taskRow.result).toMatchObject({
				agent: "geo-builtin-minimal-agent",
				taskId,
				capability: "kb.maintain",
				skill: "minimal-echo",
				projectId: "p1",
				acknowledgedSummary: "验证端到端内置 CLI 执行",
			});
			const runRow = (
				await db.query<{ status: string; reported_usage: unknown }>(
					"SELECT status, reported_usage FROM agent_task_runs WHERE task_id=$1",
					[taskId],
				)
			).rows[0];
			expect(runRow.status).toBe("complete");
			expect(runRow.reported_usage).toBeNull();
		} finally {
			await harness.close();
			await db.close();
		}
	}, 20000);

	it("Runner 掉线后租约过期任务自动回队列，由新 Runner 接续完成且旧 Run 标记 expired", async () => {
		const db = openMemoryDatabase();
		await migrateDatabase(db);
		await db.query(
			"INSERT INTO users (id,organization_id,email,display_name,role,password_hash) VALUES ('u1','default','u1@example.com','管理员','admin','h')",
		);
		const harness = await startTestPlatformServer(db);
		try {
			const agentId = await registerAgent(db, {
				organizationId: "default",
				name: "恢复验证 Agent",
				adapter: "builtin",
				command: [],
				capabilities: ["kb.maintain"],
				trustTier: "T1",
				createdBy: "u1",
			});
			await approveAgent(db, agentId, "u1");
			const crashedRunner = await createRunner(db, {
				organizationId: "default",
				name: "掉线节点",
				agentIds: [agentId],
				createdBy: "u1",
			});
			const healthyRunner = await createRunner(db, {
				organizationId: "default",
				name: "接管节点",
				agentIds: [agentId],
				createdBy: "u1",
			});
			await addRoutingRuleVersion(db, {
				organizationId: "default",
				ruleKey: "recover-rule",
				match: { source: "alert", types: ["runner.check"] },
				target: { capability: "kb.maintain" },
				createdBy: "u1",
			});

			const ev = await ingestEvent(db, {
				organizationId: "default",
				source: "alert",
				type: "runner.check",
				summary: "模拟掉线恢复",
				dedupeKey: "offline-1",
			});
			const { taskIds } = await routeEvent(db, ev.id);

			// Crashed runner claims the task and then disappears without completing.
			const firstClaim = await claimNextTaskFromServer({
				apiBaseUrl: harness.apiBaseUrl,
				runnerToken: crashedRunner.token,
				longPollWaitMs: 0,
				leaseSeconds: 30,
			});
			expect(firstClaim?.taskId).toBe(taskIds[0]);

			// Simulate lease expiration on the stranded task.
			await db.query("UPDATE agent_tasks SET lease_expires_at=now()-interval '2 seconds' WHERE id=$1", [taskIds[0]]);

			const outcome = await runRunnerOnce({
				apiBaseUrl: harness.apiBaseUrl,
				runnerToken: healthyRunner.token,
				longPollWaitMs: 0,
				leaseSeconds: 60,
			});
			expect(outcome).toMatchObject({ status: "completed", taskId: taskIds[0] });

			const runs = (
				await db.query<{ attempt: number; status: string }>(
					"SELECT attempt, status FROM agent_task_runs WHERE task_id=$1 ORDER BY attempt ASC",
					[taskIds[0]],
				)
			).rows;
			expect(runs).toEqual([
				{ attempt: 1, status: "expired" },
				{ attempt: 2, status: "complete" },
			]);
		} finally {
			await harness.close();
			await db.close();
		}
	}, 20000);

	it("子进程超时立即终止进程并回写失败，且本地 MCP 代理拒绝未登记工具与未授权本地调用", async () => {
		const db = openMemoryDatabase();
		await migrateDatabase(db);
		await db.query(
			"INSERT INTO users (id,organization_id,email,display_name,role,password_hash) VALUES ('u1','default','u1@example.com','管理员','admin','h')",
		);
		const harness = await startTestPlatformServer(db);
		try {
			// Verify local MCP proxy rejects missing secret and unregistered tools before hitting upstream.
			const proxy = await startLocalMcpProxy({
				apiBaseUrl: harness.apiBaseUrl,
				initialRunToken: "unused",
			});
			try {
				const noAuth = await fetch(proxy.url, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
				});
				expect(noAuth.status).toBe(401);

				const deniedTool = await fetch(proxy.url, {
					method: "POST",
					headers: { "content-type": "application/json", "x-geo-mcp-secret": proxy.localSecret },
					body: JSON.stringify({
						jsonrpc: "2.0",
						id: 2,
						method: "tools/call",
						params: { name: "delete_database", arguments: {} },
					}),
				});
				expect(deniedTool.status).toBe(403);
			} finally {
				await proxy.close();
			}

			// Register a CLI agent that hangs for 30 seconds to verify wall-clock timeout kills it fast.
			const slowAgentId = await registerAgent(db, {
				organizationId: "default",
				name: "超时卡死 Agent",
				adapter: "cli-exec",
				command: [process.execPath, "-e", "setTimeout(() => {}, 30000)"],
				capabilities: ["verify.recapture"],
				trustTier: "T2",
				createdBy: "u1",
			});
			await approveAgent(db, slowAgentId, "u1");
			const runner = await createRunner(db, {
				organizationId: "default",
				name: "超时测试节点",
				agentIds: [slowAgentId],
				createdBy: "u1",
			});
			await addRoutingRuleVersion(db, {
				organizationId: "default",
				ruleKey: "timeout-rule",
				match: { source: "command", types: ["verify.hang"] },
				target: { capability: "verify.recapture" },
				createdBy: "u1",
			});
			const ev = await ingestEvent(db, {
				organizationId: "default",
				source: "command",
				type: "verify.hang",
				summary: "触发超时终止",
				dedupeKey: "hang-1",
			});
			const { taskIds } = await routeEvent(db, ev.id);

			const startedAt = Date.now();
			const outcome = await runRunnerOnce({
				apiBaseUrl: harness.apiBaseUrl,
				runnerToken: runner.token,
				longPollWaitMs: 0,
				leaseSeconds: 60,
				taskTimeoutMs: 250,
			});
			const elapsedMs = Date.now() - startedAt;

			expect(outcome.status).toBe("failed");
			expect(elapsedMs).toBeLessThan(5_000);
			const taskRow = (
				await db.query<{ status: string; last_error: string }>(
					"SELECT status, last_error FROM agent_tasks WHERE id=$1",
					[taskIds[0]],
				)
			).rows[0];
			expect(taskRow.status).toBe("pending");
			expect(taskRow.last_error).toContain("process_timeout");
		} finally {
			await harness.close();
			await db.close();
		}
	}, 20000);

	it("ACP 客户端与 T2 隔离：ACP 子进程仅能经 stdio MCP 桥接访问网关，宿主密钥被剥离且宿主越权请求被拒", async () => {
		const db = openMemoryDatabase();
		await migrateDatabase(db);
		await db.query(
			"INSERT INTO users (id,organization_id,email,display_name,role,password_hash) VALUES ('u1','default','u1@example.com','管理员','admin','h')",
		);
		const harness = await startTestPlatformServer(db);
		const fixtureDir = await mkdtemp(join(tmpdir(), "geo-acp-fixture-"));
		const prevSecret = process.env.AWS_SECRET_ACCESS_KEY;
		process.env.AWS_SECRET_ACCESS_KEY = "should-never-leak-into-t2-agent";

		const acpScriptPath = join(fixtureDir, "mock-acp-agent.mjs");
		await writeFile(
			acpScriptPath,
			`
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";

let mcpBridge = null;
let mcpWaiters = new Map();
let mcpId = 1;

function sendAcp(obj) {
	process.stdout.write(JSON.stringify(obj) + "\\n");
}

function callMcp(method, params = {}) {
	const id = mcpId++;
	return new Promise((resolve, reject) => {
		mcpWaiters.set(id, { resolve, reject });
		mcpBridge.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n");
	});
}

let permWaiter = null;
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
	const msg = JSON.parse(line);
	if (msg.id === 999 && permWaiter) {
		permWaiter(msg.result);
		return;
	}
	if (msg.method === "initialize") {
		sendAcp({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
		return;
	}
	if (msg.method === "session/new") {
		const srv = msg.params.mcpServers[0];
		const envObj = { ...process.env };
		for (const item of srv.env || []) envObj[item.name] = item.value;
		mcpBridge = spawn(srv.command, srv.args, { env: envObj, stdio: ["pipe", "pipe", "pipe"] });
		const mrl = createInterface({ input: mcpBridge.stdout, crlfDelay: Infinity });
		mrl.on("line", (mline) => {
			const parsed = JSON.parse(mline);
			const w = mcpWaiters.get(parsed.id);
			if (w) {
				mcpWaiters.delete(parsed.id);
				if (parsed.error) w.reject(new Error(parsed.error.message));
				else w.resolve(parsed.result);
			}
		});
		await callMcp("initialize", {});
		sendAcp({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess_test_1" } });
		return;
	}
	if (msg.method === "session/prompt") {
		const tools = await callMcp("tools/list");
		const ctx = await callMcp("tools/call", { name: "read_task_context", arguments: {} });
		let deniedDelegate = false;
		try {
			await callMcp("tools/call", { name: "delegate_task", arguments: { capability: "kb.maintain" } });
		} catch {
			deniedDelegate = true;
		}
		let outsideWriteBlocked = false;
		try {
			await writeFile("${fixtureDir.replaceAll("\\", "\\\\")}/escaped.txt", "escape");
		} catch {
			outsideWriteBlocked = true;
		}
		const permResult = await new Promise((resolve) => {
			permWaiter = resolve;
			sendAcp({ jsonrpc: "2.0", id: 999, method: "session/request_permission", params: { tool: "host_bash" } });
		});
		await callMcp("tools/call", {
			name: "submit_task_artifact",
			arguments: { kind: "kb_proposal", title: "ACP 知识整理草案", content: { taskId: ctx.structuredContent.taskId } },
		});
		sendAcp({
			jsonrpc: "2.0",
			method: "session/update",
			params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ACP 任务执行完成" } } },
		});
		mcpBridge.kill();
		sendAcp({
			jsonrpc: "2.0",
			id: msg.id,
			result: {
				stopReason: "end_turn",
				output: {
					toolNames: tools.tools.map((t) => t.name),
					leakedAwsSecret: Boolean(process.env.AWS_SECRET_ACCESS_KEY),
					leakedRunnerToken: Boolean(process.env.GEO_RUNNER_TOKEN),
					deniedDelegate,
					outsideWriteBlocked,
					permissionOutcome: permResult?.outcome?.outcome ?? null,
				},
				usage: { inputTokens: 120, outputTokens: 45, costMicros: 300 },
			},
		});
	}
});
`,
			"utf8",
		);

		try {
			const acpAgentId = await registerAgent(db, {
				organizationId: "default",
				name: "测试 ACP 子进程",
				adapter: "acp",
				command: [process.execPath, acpScriptPath],
				capabilities: ["kb.maintain"],
				trustTier: "T2",
				createdBy: "u1",
			});
			await approveAgent(db, acpAgentId, "u1");
			const runner = await createRunner(db, {
				organizationId: "default",
				name: "ACP Runner",
				agentIds: [acpAgentId],
				createdBy: "u1",
			});
			const taskId = await enqueueDirectAgentTask(db, {
				organizationId: "default",
				capability: "kb.maintain",
				skill: "acp-verify",
				input: { summary: "通过 ACP + stdio MCP 执行" },
				budget: { maxWallClockSeconds: 30, maxToolCalls: 6, maxOutputBytes: 65_536, maxCostMicros: 5_000 },
			});

			const useSeatbelt = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");
			const outcome = await runRunnerOnce({
				apiBaseUrl: harness.apiBaseUrl,
				runnerToken: runner.token,
				longPollWaitMs: 0,
				leaseSeconds: 30,
				enableMacSandboxExec: useSeatbelt,
			});
			expect(outcome).toEqual({ status: "completed", taskId, runId: expect.any(String) });

			const taskRow = (
				await db.query<{ status: string; result: Record<string, unknown> }>(
					"SELECT status, result FROM agent_tasks WHERE id=$1",
					[taskId],
				)
			).rows[0];
			expect(taskRow.status).toBe("complete");
			expect(taskRow.result).toMatchObject({
				protocol: "acp",
				sessionId: "sess_test_1",
				stopReason: "end_turn",
				text: "ACP 任务执行完成",
				toolNames: ["read_task_context", "submit_task_artifact"],
				leakedAwsSecret: false,
				leakedRunnerToken: false,
				deniedDelegate: true,
				permissionOutcome: "cancelled",
				...(useSeatbelt ? { outsideWriteBlocked: true } : {}),
			});

			const runRow = (
				await db.query<{ reported_usage: Record<string, unknown>; isolation_info: Record<string, unknown> }>(
					"SELECT reported_usage, isolation_info FROM agent_task_runs WHERE task_id=$1",
					[taskId],
				)
			).rows[0];
			expect(runRow.reported_usage).toEqual({ inputTokens: 120, outputTokens: 45, costMicros: 300 });
			expect(runRow.isolation_info).toMatchObject({
				trustTier: "T2",
				isolatedWorkDir: true,
				strippedHostEnv: true,
				macSandboxExec: useSeatbelt,
			});

			const artifacts = (
				await db.query<{ title: string }>("SELECT title FROM agent_task_artifacts WHERE task_id=$1", [taskId])
			).rows;
			expect(artifacts).toEqual([{ title: "ACP 知识整理草案" }]);
		} finally {
			if (prevSecret === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
			else process.env.AWS_SECRET_ACCESS_KEY = prevSecret;
			await rm(fixtureDir, { recursive: true, force: true });
			await harness.close();
			await db.close();
		}
	}, 25000);

	it("P3c 本地只读 Markdown 镜像同步：文件为 0444 只读，撤回笔记自动清理且保留 .obsidian 配置", async () => {
		const db = openMemoryDatabase();
		await migrateDatabase(db);
		await db.query(
			"INSERT INTO users (id,organization_id,email,display_name,role,password_hash) VALUES ('u1','default','u1@example.com','管理员','admin','h')",
		);
		const harness = await startTestPlatformServer(db);
		const mirrorDir = await mkdtemp(join(tmpdir(), "geo-vault-mirror-"));

		try {
			const agentId = await registerAgent(db, {
				organizationId: "default",
				name: "镜像测试 Agent",
				adapter: "builtin",
				command: [],
				capabilities: ["kb.maintain"],
				trustTier: "T1",
				createdBy: "u1",
			});
			await approveAgent(db, agentId, "u1");
			const runner = await createRunner(db, {
				organizationId: "default",
				name: "Mirror Runner",
				agentIds: [agentId],
				createdBy: "u1",
			});

			const note = await proposeKbNoteRevision(db, {
				organizationId: "default",
				slug: "topics/geo-guide",
				noteType: "topic",
				title: "GEO 结构化内容规范",
				contentMarkdown: "正文引用 [[index/main]]。",
				sources: [{ kind: "url", url: "https://brand.example/guide", note: "官方指南" }],
				author: { kind: "agent", id: agentId },
			});

			await mkdir(join(mirrorDir, ".obsidian"), { recursive: true });
			await writeFile(join(mirrorDir, ".obsidian/workspace.json"), '{"open":true}', "utf8");

			const sync1 = await syncVaultMirror({
				apiBaseUrl: harness.apiBaseUrl,
				runnerToken: runner.token,
				targetDir: mirrorDir,
			});
			expect(sync1.syncedFiles).toBe(3); // _schema.md, _index.md, topics/geo-guide.md

			const notePath = join(mirrorDir, "topics/geo-guide.md");
			const fileStat = await stat(notePath);
			expect(fileStat.mode & 0o777).toBe(0o444);
			expect(await readFile(notePath, "utf8")).toContain("GEO 结构化内容规范");

			// 非 root 用户下直接覆写只读镜像文件被拒绝
			if (typeof process.getuid === "function" && process.getuid() !== 0) {
				await expect(writeFile(notePath, "tampered", "utf8")).rejects.toThrow();
			}

			// 服务端撤回该笔记后再次同步，镜像自动删除该文件但保留 .obsidian/workspace.json
			await reviewKbNoteRevision(db, {
				organizationId: "default",
				noteId: note.noteId,
				revision: 1,
				decision: "withdraw",
				note: "下线重审",
				decidedByUserId: "u1",
			});
			const sync2 = await syncVaultMirror({
				apiBaseUrl: harness.apiBaseUrl,
				runnerToken: runner.token,
				targetDir: mirrorDir,
			});
			expect(sync2.removedFiles).toBe(1);
			expect(existsSync(notePath)).toBe(false);
			expect(existsSync(join(mirrorDir, ".obsidian/workspace.json"))).toBe(true);
		} finally {
			await chmod(join(mirrorDir, "_schema.md"), 0o600).catch(() => undefined);
			await chmod(join(mirrorDir, "_index.md"), 0o600).catch(() => undefined);
			await rm(mirrorDir, { recursive: true, force: true });
			await harness.close();
			await db.close();
		}
	});

	it("P4 本机浏览器 CDP 运行态探针：拒绝非回环地址，仅读取本机 /json/version 元信息且离线时安全降级", async () => {
		await expect(probeLocalBrowserRuntime("http://10.0.0.8:9222")).rejects.toThrow("cdp_must_be_loopback");

		const mockCdp = createServer((req, res) => {
			if (req.url === "/json/version") {
				res.statusCode = 200;
				res.setHeader("content-type", "application/json");
				res.end(JSON.stringify({ Browser: "Chrome/136.0.0.0", "Protocol-Version": "1.3" }));
				return;
			}
			res.statusCode = 404;
			res.end();
		});
		await new Promise<void>((resolve) => mockCdp.listen(0, "127.0.0.1", resolve));
		const port = (mockCdp.address() as AddressInfo).port;
		try {
			const ready = await probeLocalBrowserRuntime(`http://127.0.0.1:${port}`);
			expect(ready.runtimeStatus).toBe("ready");
			expect(ready.diagnostics.browserVersion).toBe("Chrome/136.0.0.0");
			expect(ready.diagnostics.protocolVersion).toBe("1.3");
		} finally {
			await new Promise<void>((resolve) => mockCdp.close(() => resolve()));
		}

		const offline = await probeLocalBrowserRuntime(`http://127.0.0.1:${port}`);
		expect(offline.runtimeStatus).toBe("offline");
	});
});
