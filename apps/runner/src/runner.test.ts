import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
	addRoutingRuleVersion,
	approveAgent,
	authenticateRunner,
	claimAgentTask,
	completeAgentTask,
	createRunner,
	type Database,
	failAgentTask,
	ingestEvent,
	migrateDatabase,
	openMemoryDatabase,
	registerAgent,
	renewAgentTaskLease,
	routeEvent,
} from "@geo/core";
import { describe, expect, it } from "vitest";
import { startLocalMcpProxy } from "./mcp-proxy";
import { claimNextTaskFromServer, runRunnerOnce, startRunnerLoop } from "./runner";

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
			if (body.tool !== "read_task_context") return sendJson(res, 403, { error: "unregistered_tool" });
			const row = (
				await db.query<{
					id: string;
					capability: string;
					skill: string | null;
					project_id: string | null;
					input: Record<string, unknown>;
				}>(
					"SELECT id,capability,skill,project_id,input FROM agent_tasks WHERE id=$1 AND status='leased' AND lease_owner=$2 AND lease_expires_at>now()",
					[claims.taskId, claims.runnerId],
				)
			).rows[0];
			if (!row) return sendJson(res, 401, { error: "lease_expired" });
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

		const runner = token ? await authenticateRunner(db, token) : null;
		if (!runner) return sendJson(res, 401, { error: "invalid_runner_token" });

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
							mcpTools: ["read_task_context"],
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
				const completed = await completeAgentTask(db, taskId, runner.id, {
					output: body.output,
					reportedUsage: (body.reportedUsage as Record<string, unknown> | null | undefined) ?? null,
				});
				return sendJson(res, 200, { completed });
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
});
