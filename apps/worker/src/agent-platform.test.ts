import { enqueueDirectAgentTask, migrateDatabase, openMemoryDatabase } from "@geo/core";
import { describe, expect, it } from "vitest";
import {
	addPlatformRoutingRule,
	approvePlatformAgent,
	callRunnerMcpTool,
	claimRunnerTaskWithLongPoll,
	completeRunnerTask,
	confirmPlatformMission,
	createPlatformMission,
	createPlatformRunner,
	decidePlatformGate,
	disablePlatformAgent,
	getAgentPlatformOverview,
	getPlatformAgent,
	getPlatformMission,
	getPlatformTask,
	heartbeatRunnerTask,
	ingestPlatformEvent,
	listPlatformAgents,
	listPlatformDecisions,
	listPlatformEvents,
	listPlatformGates,
	listPlatformRoutingRules,
	listPlatformTasks,
	registerPlatformAgent,
	revokePlatformRunner,
	updatePlatformMasterAgent,
} from "./agent-platform-service";
import {
	addPlatformVaultSchema,
	exportRunnerVaultMirror,
	getPlatformVaultNote,
	listPlatformVaultNotes,
	reviewPlatformVaultNote,
} from "./agent-platform-vault";
import { createUser } from "./auth";
import { AccessDeniedError, authorizeRequest, findPolicy, loadPrincipal } from "./authorization";
import { changeProjectLifecycle } from "./project-lifecycle";
import { sweepTerminalLeases } from "./queue-recovery";
import { createRole, getDynamicNavigation, updateOrganizationPermissions } from "./rbac";
import { createProject } from "./service";
import { createOrganization } from "./tenancy";

const page = { page: 1, pageSize: 20, offset: 0, search: null };

async function setupTenants() {
	const db = openMemoryDatabase();
	await migrateDatabase(db);
	await db.query(
		`INSERT INTO users (id,organization_id,email,display_name,role,is_super_admin,password_hash)
		 VALUES ('super-admin','default','super@example.com','系统超管','admin',true,'hash')`,
	);
	const superActor = { id: "super-admin", isSuperAdmin: true, localBypass: false } as const;
	const orgA = await createOrganization(db, { name: "机构甲" });
	const orgB = await createOrganization(db, { name: "机构乙" });
	await updateOrganizationPermissions(
		db,
		orgA.id,
		[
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
			"page.customers",
			"project.archive",
		],
		null,
	);
	await updateOrganizationPermissions(
		db,
		orgB.id,
		[
			"page.agent_platform",
			"agent_platform.agents.register",
			"agent_platform.agents.approve",
			"agent_platform.runners.manage",
			"agent_platform.rules.manage",
			"agent_platform.events.ingest",
		],
		null,
	);

	const projectA1 = await createProject(
		db,
		{ name: "客户甲一", region: "CN", language: "zh-CN", industry: "软件" },
		orgA.id,
	);
	const projectA2 = await createProject(
		db,
		{ name: "客户甲二", region: "CN", language: "zh-CN", industry: "软件" },
		orgA.id,
	);
	const projectB1 = await createProject(
		db,
		{ name: "客户乙一", region: "CN", language: "zh-CN", industry: "软件" },
		orgB.id,
	);

	const viewerRole = await createRole(db, orgA.id, {
		name: "总控只读",
		permissionKeys: ["page.agent_platform"],
	});
	const operatorRole = await createRole(db, orgA.id, {
		name: "平台管理员",
		permissionKeys: [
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
			"page.customers",
			"project.archive",
		],
	});
	const scopedRole = await createRole(db, orgA.id, {
		name: "客户甲一专员",
		permissionKeys: ["page.agent_platform", "agent_platform.rules.manage", "agent_platform.events.ingest"],
	});
	const foreignRole = await createRole(db, orgB.id, {
		name: "乙机构管理员",
		permissionKeys: [
			"page.agent_platform",
			"agent_platform.agents.register",
			"agent_platform.agents.approve",
			"agent_platform.runners.manage",
			"agent_platform.rules.manage",
			"agent_platform.events.ingest",
		],
	});

	const viewer = await createUser(
		db,
		{
			email: "viewer@a.example",
			displayName: "只读成员",
			password: "strong-password-1234",
			roleIds: [viewerRole.id],
			allProjects: true,
			projectIds: [],
		},
		orgA.id,
		superActor,
	);
	const adminA = await createUser(
		db,
		{
			email: "admin@a.example",
			displayName: "甲管理员",
			password: "strong-password-1234",
			roleIds: [operatorRole.id],
			allProjects: true,
			projectIds: [],
		},
		orgA.id,
		superActor,
	);
	const scopedUser = await createUser(
		db,
		{
			email: "scoped@a.example",
			displayName: "受限客户专员",
			password: "strong-password-1234",
			roleIds: [scopedRole.id],
			allProjects: false,
			projectIds: [projectA1.id],
		},
		orgA.id,
		superActor,
	);
	const adminB = await createUser(
		db,
		{
			email: "admin@b.example",
			displayName: "乙管理员",
			password: "strong-password-1234",
			roleIds: [foreignRole.id],
			allProjects: true,
			projectIds: [],
		},
		orgB.id,
		superActor,
	);

	return { db, orgA, orgB, projectA1, projectA2, projectB1, viewer, adminA, scopedUser, adminB };
}

describe("多 Agent 平台授权、API 与受控 MCP 网关 (P1b)", () => {
	it("未登记路由与未授权动作默认拒绝 403，且新权限不自动授予既有机构", async () => {
		const { db, orgA, viewer } = await setupTenants();
		try {
			const defaultNav = await getDynamicNavigation(db, ["page.overview"], false, false);
			expect(
				(defaultNav.items as Array<Record<string, unknown>>).some((item) => item.navigation_key === "agentPlatform"),
			).toBe(false);
			const grantedNav = await getDynamicNavigation(db, ["page.agent_platform"], false, false);
			expect(grantedNav.items).toEqual([
				expect.objectContaining({ navigation_key: "agentPlatform", label: "Agent 总控台", group_label: "机构管理" }),
			]);

			const viewerPrincipal = (await loadPrincipal(db, { userId: viewer.id, organizationId: orgA.id }))!;
			await authorizeRequest(db, viewerPrincipal, "GET", "/api/agent-platform/overview");
			await authorizeRequest(db, viewerPrincipal, "GET", "/api/agent-platform/agents");
			await authorizeRequest(db, viewerPrincipal, "GET", "/api/agent-platform/tasks");

			for (const [method, path] of [
				["POST", "/api/agent-platform/agents"],
				["PUT", "/api/agent-platform/master-agent"],
				["POST", "/api/agent-platform/runners"],
				["POST", "/api/agent-platform/rules"],
				["POST", "/api/agent-platform/events"],
				["GET", "/api/agent-platform/unregistered"],
			] as const) {
				await expect(authorizeRequest(db, viewerPrincipal, method, path)).rejects.toMatchObject({ status: 403 });
			}

			await expect(
				registerPlatformAgent(
					db,
					orgA.id,
					{ name: "越权注册", adapter: "builtin", capabilities: ["kb.maintain"], trustTier: "T1" },
					{ kind: "user", userId: viewer.id },
				),
			).rejects.toBeInstanceOf(AccessDeniedError);
		} finally {
			await db.close();
		}
	}, 20000);

	it("新增 Agent 默认待人工批准，主控设置、Runner 创建、规则变更均写业务审计日志", async () => {
		const { db, orgA, adminA } = await setupTenants();
		try {
			const actor = { kind: "user", userId: adminA.id } as const;
			const workerAgent = await registerPlatformAgent(
				db,
				orgA.id,
				{
					name: "内置维护 Agent",
					adapter: "builtin",
					capabilities: ["kb.maintain"],
					declaredModel: { provider: "self", model: "deterministic-v1" },
					trustTier: "T1",
				},
				actor,
			);
			expect(workerAgent.status).toBe("pending");

			// Pending agent cannot bind a runner or become master agent.
			await expect(
				createPlatformRunner(db, orgA.id, { name: "本地节点一", agentIds: [String(workerAgent.id)] }, actor),
			).rejects.toMatchObject({ status: 409 });
			await expect(
				updatePlatformMasterAgent(db, orgA.id, { agentId: String(workerAgent.id) }, actor),
			).rejects.toMatchObject({ status: 409 });

			const approved = await approvePlatformAgent(db, orgA.id, String(workerAgent.id), actor);
			expect(approved.status).toBe("approved");
			expect(approved.revision).toBe(2);

			// Approved worker without `orchestrate` still cannot become master agent.
			await expect(
				updatePlatformMasterAgent(db, orgA.id, { agentId: String(workerAgent.id) }, actor),
			).rejects.toMatchObject({ status: 400 });

			const masterCandidate = await registerPlatformAgent(
				db,
				orgA.id,
				{
					name: "主控调度 Agent",
					adapter: "cli-exec",
					command: ["node", "orchestrator.mjs"],
					capabilities: ["orchestrate"],
					trustTier: "T2",
				},
				actor,
			);
			await approvePlatformAgent(db, orgA.id, String(masterCandidate.id), actor);
			await updatePlatformMasterAgent(db, orgA.id, { agentId: String(masterCandidate.id) }, actor);

			const overview = await getAgentPlatformOverview(db, { id: adminA.id, organizationId: orgA.id });
			expect(overview.masterAgentId).toBe(masterCandidate.id);
			expect(overview.counts.approvedAgents).toBe(2);

			const runner = await createPlatformRunner(
				db,
				orgA.id,
				{ name: "本地节点一", agentIds: [String(workerAgent.id)], maxConcurrency: 2 },
				actor,
			);
			expect(runner.token.length).toBeGreaterThan(20);

			const rule = await addPlatformRoutingRule(
				db,
				orgA.id,
				{
					ruleKey: "kb-sync",
					enabled: true,
					match: { source: "command", types: ["kb.refresh"] },
					target: { capability: "kb.maintain", skill: "kb-basic" },
					groupKey: "subject",
					parallel: 1,
					tell: "needed",
				},
				actor,
			);
			expect(rule).toEqual({ ruleKey: "kb-sync", version: 1, enabled: true });

			await disablePlatformAgent(db, orgA.id, String(masterCandidate.id), actor);
			const afterDisable = await getAgentPlatformOverview(db, { id: adminA.id, organizationId: orgA.id });
			expect(afterDisable.masterAgentId).toBeNull();

			await revokePlatformRunner(db, orgA.id, runner.id, actor);

			const audits = (
				await db.query<{ action: string; metadata: Record<string, unknown> }>(
					"SELECT action, metadata FROM audit_logs WHERE organization_id=$1 AND action LIKE 'agent_platform.%' ORDER BY created_at ASC",
					[orgA.id],
				)
			).rows;
			expect(audits.map((row) => row.action)).toEqual([
				"agent_platform.agent_registered",
				"agent_platform.agent_approved",
				"agent_platform.agent_registered",
				"agent_platform.agent_approved",
				"agent_platform.master_agent_updated",
				"agent_platform.runner_created",
				"agent_platform.rule_version_added",
				"agent_platform.agent_disabled",
				"agent_platform.runner_revoked",
			]);
			const runnerAudit = audits.find((row) => row.action === "agent_platform.runner_created")!;
			expect(JSON.stringify(runnerAudit.metadata)).not.toContain(runner.token);
		} finally {
			await db.close();
		}
	}, 20000);

	it("严格执行跨机构不可见（404）与机构内客户范围隔离", async () => {
		const { db, orgA, orgB, projectA1, projectA2, projectB1, adminA, scopedUser, adminB } = await setupTenants();
		try {
			const actorA = { kind: "user", userId: adminA.id } as const;
			const actorB = { kind: "user", userId: adminB.id } as const;
			const actorScoped = { kind: "user", userId: scopedUser.id } as const;

			const agentA = await registerPlatformAgent(
				db,
				orgA.id,
				{ name: "甲 Agent", adapter: "builtin", capabilities: ["kb.maintain"], trustTier: "T1" },
				actorA,
			);
			await approvePlatformAgent(db, orgA.id, String(agentA.id), actorA);
			await addPlatformRoutingRule(
				db,
				orgA.id,
				{
					ruleKey: "route-all",
					match: { source: "webhook", types: ["comment.new"] },
					target: { capability: "kb.maintain" },
				},
				actorA,
			);

			const evOrg = await ingestPlatformEvent(
				db,
				orgA.id,
				{ source: "webhook", type: "comment.new", summary: "机构级事件", dedupeKey: "ev-org" },
				actorA,
			);
			const evP1 = await ingestPlatformEvent(
				db,
				orgA.id,
				{
					projectId: projectA1.id,
					source: "webhook",
					type: "comment.new",
					summary: "客户甲一事件",
					dedupeKey: "ev-p1",
				},
				actorScoped,
			);
			const evP2 = await ingestPlatformEvent(
				db,
				orgA.id,
				{
					projectId: projectA2.id,
					source: "webhook",
					type: "comment.new",
					summary: "客户甲二事件",
					dedupeKey: "ev-p2",
				},
				actorA,
			);

			// Scoped user cannot ingest event or add rule for projectA2 or foreign projectB1.
			await expect(
				ingestPlatformEvent(
					db,
					orgA.id,
					{ projectId: projectA2.id, source: "webhook", type: "comment.new", dedupeKey: "ev-forbidden" },
					actorScoped,
				),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				addPlatformRoutingRule(
					db,
					orgA.id,
					{
						ruleKey: "forbidden-rule",
						match: { source: "webhook", types: ["comment.new"], projectId: projectA2.id },
						target: { capability: "kb.maintain" },
					},
					actorScoped,
				),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				ingestPlatformEvent(
					db,
					orgA.id,
					{ projectId: projectB1.id, source: "webhook", type: "comment.new", dedupeKey: "ev-cross-org" },
					actorA,
				),
			).rejects.toMatchObject({ status: 404 });

			// Scoped user only sees org-wide + projectA1 tasks/events, never projectA2!
			const scopedTasks = await listPlatformTasks(db, { id: scopedUser.id, organizationId: orgA.id }, page);
			expect(scopedTasks.total).toBe(2);
			expect(scopedTasks.items.map((item) => item.id).sort()).toEqual(
				[evOrg.route.taskIds[0], evP1.route.taskIds[0]].sort(),
			);
			const scopedEvents = await listPlatformEvents(db, { id: scopedUser.id, organizationId: orgA.id }, page);
			expect(scopedEvents.total).toBe(2);

			await expect(
				getPlatformTask(db, { id: scopedUser.id, organizationId: orgA.id }, evP2.route.taskIds[0]),
			).rejects.toMatchObject({ status: 404 });
			const principalScoped = (await loadPrincipal(db, { userId: scopedUser.id, organizationId: orgA.id }))!;
			await expect(
				authorizeRequest(db, principalScoped, "GET", `/api/agent-platform/tasks/${evP2.route.taskIds[0]}`),
			).rejects.toMatchObject({ status: 404 });

			// Cross-organization user B cannot see any orgA agents, tasks, or events (404 / empty).
			expect((await listPlatformAgents(db, orgB.id, page)).total).toBe(0);
			expect((await listPlatformTasks(db, { id: adminB.id, organizationId: orgB.id }, page)).total).toBe(0);
			expect((await listPlatformRoutingRules(db, { id: adminB.id, organizationId: orgB.id }, page)).total).toBe(0);
			await expect(getPlatformAgent(db, orgB.id, String(agentA.id))).rejects.toMatchObject({ status: 404 });

			const principalB = (await loadPrincipal(db, { userId: adminB.id, organizationId: orgB.id }))!;
			await expect(
				authorizeRequest(db, principalB, "GET", `/api/agent-platform/agents/${agentA.id}`),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				authorizeRequest(db, principalB, "POST", `/api/agent-platform/agents/${agentA.id}/approve`),
			).rejects.toMatchObject({ status: 404 });
			await expect(
				authorizeRequest(db, principalB, "GET", `/api/agent-platform/tasks/${evP1.route.taskIds[0]}`),
			).rejects.toMatchObject({ status: 404 });

			// Pending project task blocks customer archive with 409!
			await expect(
				changeProjectLifecycle(db, projectA1.id, "archive", { confirmName: "客户甲一", confirmed: true }, actorA),
			).rejects.toMatchObject({ status: 409 });

			// Avoid unused variable warning on actorB while also verifying orgB isolation.
			const agentB = await registerPlatformAgent(
				db,
				orgB.id,
				{ name: "乙 Agent", adapter: "builtin", capabilities: ["kb.maintain"], trustTier: "T1" },
				actorB,
			);
			expect((await listPlatformAgents(db, orgA.id, page)).items.some((item) => item.id === agentB.id)).toBe(false);
		} finally {
			await db.close();
		}
	}, 20000);

	it("Runner 长轮询接单、续租、回写与本次 Run 短期令牌 MCP 工具白名单闭环", async () => {
		const { db, orgA, projectA1, adminA } = await setupTenants();
		try {
			const actor = { kind: "user", userId: adminA.id } as const;
			const agent = await registerPlatformAgent(
				db,
				orgA.id,
				{ name: "执行器 Agent", adapter: "builtin", capabilities: ["kb.maintain"], trustTier: "T1" },
				actor,
			);
			await approvePlatformAgent(db, orgA.id, String(agent.id), actor);
			const runner = await createPlatformRunner(db, orgA.id, { name: "Runner-1", agentIds: [String(agent.id)] }, actor);
			await addPlatformRoutingRule(
				db,
				orgA.id,
				{
					ruleKey: "cmd-kb",
					match: { source: "command", types: ["kb.note"] },
					target: { capability: "kb.maintain", skill: "note-digest" },
				},
				actor,
			);

			// Start long-poll claim before any event arrives, then ingest event asynchronously!
			const claimPromise = claimRunnerTaskWithLongPoll(db, `Bearer ${runner.token}`, {
				waitMs: 5000,
				leaseSeconds: 60,
			});
			await new Promise((resolve) => setTimeout(resolve, 40));
			await ingestPlatformEvent(
				db,
				orgA.id,
				{
					projectId: projectA1.id,
					source: "command",
					type: "kb.note",
					subject: { kind: "topic", id: "geo-basics" },
					summary: "整理 GEO 基础笔记",
					dedupeKey: "cmd-1",
				},
				actor,
			);

			const claimed = await claimPromise;
			expect(claimed.task).not.toBeNull();
			const runToken = claimed.task!.runToken;
			expect(runToken.startsWith("grun.")).toBe(true);

			// Runner device token cannot call MCP gateway directly; MCP requires per-Run token.
			await expect(
				callRunnerMcpTool(db, `Bearer ${runner.token}`, { tool: "read_task_context", arguments: {} }),
			).rejects.toMatchObject({ status: 401 });

			// Unregistered MCP tool is denied with 403 and audited.
			await expect(
				callRunnerMcpTool(db, `Bearer ${runToken}`, { tool: "write_anything", arguments: {} }),
			).rejects.toMatchObject({ status: 403 });

			// Registered read-only placeholder tool succeeds.
			const toolOut = await callRunnerMcpTool(db, `Bearer ${runToken}`, {
				tool: "read_task_context",
				arguments: {},
			});
			expect(toolOut.result).toMatchObject({
				taskId: claimed.task!.taskId,
				runId: claimed.task!.runId,
				capability: "kb.maintain",
				skill: "note-digest",
				project: { id: projectA1.id, name: "客户甲一" },
			});

			// Disabling the tool policy in authorization_policies immediately blocks tool calls.
			const policy = await findPolicy(db, "agent_platform.tool.read_task_context");
			expect(policy).not.toBeNull();
			await db.query("UPDATE authorization_policies SET enabled=false WHERE id=$1", [policy!.id]);
			await expect(
				callRunnerMcpTool(db, `Bearer ${runToken}`, { tool: "read_task_context", arguments: {} }),
			).rejects.toMatchObject({ status: 403 });
			await db.query("UPDATE authorization_policies SET enabled=true WHERE id=$1", [policy!.id]);

			// Heartbeat renews lease and refreshes Run token.
			const hb = await heartbeatRunnerTask(db, `Bearer ${runner.token}`, claimed.task!.taskId, { leaseSeconds: 90 });
			expect(hb.renewed).toBe(true);
			expect(hb.runToken?.startsWith("grun.")).toBe(true);

			// Complete task; Run token becomes immediately invalid once Run finishes!
			const done = await completeRunnerTask(db, `Bearer ${runner.token}`, claimed.task!.taskId, {
				output: { summary: "已完成整理" },
				reportedUsage: null,
			});
			expect(done.completed).toBe(true);
			await expect(
				callRunnerMcpTool(db, `Bearer ${hb.runToken}`, { tool: "read_task_context", arguments: {} }),
			).rejects.toMatchObject({ status: 401 });

			const detail = await getPlatformTask(db, { id: adminA.id, organizationId: orgA.id }, claimed.task!.taskId);
			expect(detail.task.status).toBe("complete");
			expect(detail.runs[0]?.reported_usage).toBeNull();

			// Exhausted lease sweep via queue-recovery converges stuck agent_tasks.
			const ev2 = await ingestPlatformEvent(
				db,
				orgA.id,
				{ source: "command", type: "kb.note", summary: "测试过期清扫", dedupeKey: "cmd-2" },
				actor,
			);
			const task2Id = ev2.route.taskIds[0];
			await db.query(
				"UPDATE agent_tasks SET status='leased', lease_owner=$2, attempts=max_attempts, lease_expires_at=now()-interval '1 minute' WHERE id=$1",
				[task2Id, runner.id],
			);
			expect(await sweepTerminalLeases(db)).toBe(1);
			const swept = await getPlatformTask(db, { id: adminA.id, organizationId: orgA.id }, task2Id);
			expect(swept.task.status).toBe("failed");
		} finally {
			await db.close();
		}
	}, 20000);

	it("P2 主控与执行 Agent 工具集严格隔离：主控不能调用写工具或自批门禁，执行 Agent 不能委派或越权，超限即熔断", async () => {
		const { db, orgA, projectA1, adminA } = await setupTenants();
		try {
			const actor = { kind: "user", userId: adminA.id } as const;

			const master = await registerPlatformAgent(
				db,
				orgA.id,
				{
					name: "ACP 主控 Agent",
					adapter: "acp",
					command: ["node", "acp-master.mjs"],
					capabilities: ["orchestrate"],
					trustTier: "T2",
				},
				actor,
			);
			const writer = await registerPlatformAgent(
				db,
				orgA.id,
				{
					name: "ACP 写作 Agent",
					adapter: "acp",
					command: ["node", "acp-writer.mjs"],
					capabilities: ["write.article"],
					trustTier: "T2",
				},
				actor,
			);
			await approvePlatformAgent(db, orgA.id, String(master.id), actor);
			await approvePlatformAgent(db, orgA.id, String(writer.id), actor);
			await updatePlatformMasterAgent(db, orgA.id, { agentId: String(master.id) }, actor);

			const runner = await createPlatformRunner(
				db,
				orgA.id,
				{ name: "本地多能力节点", agentIds: [String(master.id), String(writer.id)], maxConcurrency: 4 },
				actor,
			);

			// 1. Human creates a Mission -> automatically enqueues an `orchestrate` planning task for Master Agent!
			const missionOut = await createPlatformMission(
				db,
				orgA.id,
				{
					projectId: projectA1.id,
					title: "输出技术常见问题解析",
					commandText: "围绕客户产品技术规格撰写草稿并在发外前申请门禁",
				},
				actor,
			);
			expect(missionOut.planningTaskId).not.toBeNull();

			// 2. Runner claims Master planning task -> receives ONLY Master tool schemas (no `submit_task_artifact`!).
			const masterClaim = await claimRunnerTaskWithLongPoll(db, `Bearer ${runner.token}`, {
				waitMs: 0,
				leaseSeconds: 60,
			});
			expect(masterClaim.task?.isMasterRun).toBe(true);
			expect(masterClaim.task?.mcpTools).toEqual([
				"read_task_context",
				"read_knowledge",
				"request_gate",
				"plan_mission",
				"delegate_task",
				"read_task_result",
			]);
			const masterToken = masterClaim.task!.runToken;

			// Master Agent CANNOT call execution write tools (`submit_task_artifact`) or invent `approve_gate`!
			await expect(
				callRunnerMcpTool(db, `Bearer ${masterToken}`, {
					toolCallId: "m-forbidden-write",
					tool: "submit_task_artifact",
					arguments: { kind: "article_draft", title: "越权写稿", content: { body: "x" } },
				}),
			).rejects.toMatchObject({ status: 403 });
			await expect(
				callRunnerMcpTool(db, `Bearer ${masterToken}`, {
					toolCallId: "m-forbidden-approve",
					tool: "approve_gate",
					arguments: { gateId: "any" },
				}),
			).rejects.toMatchObject({ status: 403 });

			// Master Agent submits Mission plan with tight budget (maxToolCalls: 3) -> awaits human confirmation!
			const planned = await callRunnerMcpTool(db, `Bearer ${masterToken}`, {
				toolCallId: "m-plan-1",
				tool: "plan_mission",
				arguments: {
					missionId: missionOut.missionId,
					steps: [
						{
							stepKey: "draft-1",
							title: "撰写 FAQ 草稿",
							capability: "write.article",
							skill: "faq-article",
							allowedDomains: ["api.anthropic.com"],
						},
					],
					budget: { maxWallClockSeconds: 60, maxToolCalls: 3, maxOutputBytes: 2048, maxCostMicros: 5000 },
				},
			});
			expect(planned.result).toMatchObject({ status: "awaiting_confirmation", version: 1 });

			// Idempotent replay of `m-plan-1` does NOT create version 2!
			const plannedReplay = await callRunnerMcpTool(db, `Bearer ${masterToken}`, {
				toolCallId: "m-plan-1",
				tool: "plan_mission",
				arguments: {
					missionId: missionOut.missionId,
					steps: [
						{
							stepKey: "draft-1",
							title: "撰写 FAQ 草稿",
							capability: "write.article",
							skill: "faq-article",
							allowedDomains: ["api.anthropic.com"],
						},
					],
					budget: { maxWallClockSeconds: 60, maxToolCalls: 3, maxOutputBytes: 2048, maxCostMicros: 5000 },
				},
			});
			expect(plannedReplay.replayed).toBe(true);
			expect(
				(await getPlatformMission(db, { id: adminA.id, organizationId: orgA.id }, missionOut.missionId)).versions,
			).toHaveLength(1);

			await completeRunnerTask(db, `Bearer ${runner.token}`, masterClaim.task!.taskId, {
				output: { plannedVersion: 1 },
				reportedUsage: null,
			});

			// 3. Human confirms Mission v1 -> spawns execution task for `write.article`!
			const confirmed = await confirmPlatformMission(
				db,
				orgA.id,
				missionOut.missionId,
				{ version: 1, note: "批准按预算执行" },
				actor,
			);
			expect(confirmed.taskIds).toHaveLength(1);

			// 4. Runner claims Execution task -> receives ONLY Execution tool schemas (no `plan_mission`/`delegate_task`!).
			const workerClaim = await claimRunnerTaskWithLongPoll(db, `Bearer ${runner.token}`, {
				waitMs: 0,
				leaseSeconds: 60,
			});
			expect(workerClaim.task?.isMasterRun).toBe(false);
			expect(workerClaim.task?.allowedDomains).toEqual(["api.anthropic.com"]);
			expect(workerClaim.task?.mcpTools).toEqual([
				"read_task_context",
				"read_knowledge",
				"request_gate",
				"submit_task_artifact",
			]);
			const workerToken = workerClaim.task!.runToken;

			// Execution Agent CANNOT call Master tools (`delegate_task`) or wrong-capability artifact kinds (`kb_proposal`)!
			await expect(
				callRunnerMcpTool(db, `Bearer ${workerToken}`, {
					toolCallId: "w-1",
					tool: "delegate_task",
					arguments: { capability: "kb.maintain" },
				}),
			).rejects.toMatchObject({ status: 403 });

			// Call 2 (valid): submit `article_draft` + Call 3 (valid): `request_gate` for external publish!
			const artifactRes = await callRunnerMcpTool(db, `Bearer ${workerToken}`, {
				toolCallId: "w-2",
				tool: "submit_task_artifact",
				arguments: {
					kind: "article_draft",
					title: "技术常见问题解析初稿",
					content: { markdown: "# FAQ\n基于已批准资料整理。" },
				},
			});
			expect(artifactRes.result).toMatchObject({ kind: "article_draft", publiclySent: false });

			const gateRes = await callRunnerMcpTool(db, `Bearer ${workerToken}`, {
				toolCallId: "w-3",
				tool: "request_gate",
				arguments: {
					category: "external_publish",
					title: "申请人工核准发布初稿",
					summary: "初稿已提交，请人工审阅",
				},
			});
			const gateId = String(gateRes.result.gateId);

			// Call 4 exceeds `maxToolCalls: 3` -> tripped with HTTP 429!
			await expect(
				callRunnerMcpTool(db, `Bearer ${workerToken}`, {
					toolCallId: "w-4",
					tool: "read_knowledge",
					arguments: {},
				}),
			).rejects.toMatchObject({ status: 429 });

			// Human approves gate -> recorded in `decision_records`!
			await decidePlatformGate(db, orgA.id, gateId, { decision: "approved", note: "人工已核对，转入发布工单" }, actor);
			expect((await listPlatformGates(db, { id: adminA.id, organizationId: orgA.id }, page, "pending")).total).toBe(0);
			const decisions = await listPlatformDecisions(db, { id: adminA.id, organizationId: orgA.id }, page);
			expect(decisions.total).toBeGreaterThanOrEqual(2);

			// Over-budget self-reported cost at completion fails & converges the task with 429!
			await expect(
				completeRunnerTask(db, `Bearer ${runner.token}`, workerClaim.task!.taskId, {
					output: { draftReady: true },
					reportedUsage: { costMicros: 99_999 },
				}),
			).rejects.toMatchObject({ status: 429 });
		} finally {
			await db.close();
		}
	}, 20000);

	it("P3 知识库 Vault 网关闭环：Agent 三档提案、写作引用校验、人工门禁联动批准及撤回使旧产出失效", async () => {
		const { db, orgA, projectA1, adminA } = await setupTenants();
		try {
			const actor = { kind: "user", userId: adminA.id } as const;
			await addPlatformVaultSchema(
				db,
				orgA.id,
				{
					projectId: projectA1.id,
					directories: ["raw", "facts", "faq"],
					namingRules: "小写连字符",
					qualityRules: "公开引用须人工核准",
				},
				actor,
			);

			const kbAgent = await registerPlatformAgent(
				db,
				orgA.id,
				{
					name: "Vault 维护 Agent",
					adapter: "acp",
					command: ["node", "acp-kb.mjs"],
					capabilities: ["kb.maintain"],
					trustTier: "T2",
				},
				actor,
			);
			const writerAgent = await registerPlatformAgent(
				db,
				orgA.id,
				{
					name: "文稿撰写 Agent",
					adapter: "acp",
					command: ["node", "acp-writer.mjs"],
					capabilities: ["write.article"],
					trustTier: "T2",
				},
				actor,
			);
			await approvePlatformAgent(db, orgA.id, String(kbAgent.id), actor);
			await approvePlatformAgent(db, orgA.id, String(writerAgent.id), actor);

			const runner = await createPlatformRunner(
				db,
				orgA.id,
				{ name: "Vault 节点", agentIds: [String(kbAgent.id), String(writerAgent.id)], maxConcurrency: 4 },
				actor,
			);

			// 1. kb.maintain 任务领取后具备 `propose_kb_revision` 工具
			const kbTaskId = await enqueueDirectAgentTask(db, {
				organizationId: orgA.id,
				projectId: projectA1.id,
				capability: "kb.maintain",
				skill: "vault-curate",
				input: { goal: "整理产品事实" },
			});
			const kbClaim = await claimRunnerTaskWithLongPoll(db, `Bearer ${runner.token}`, { waitMs: 0, leaseSeconds: 60 });
			expect(kbClaim.task?.taskId).toBe(kbTaskId);
			expect(kbClaim.task?.mcpTools).toContain("propose_kb_revision");
			const kbToken = kbClaim.task!.runToken;

			// 中风险：内部笔记自动合并
			const internalProp = await callRunnerMcpTool(db, `Bearer ${kbToken}`, {
				toolCallId: "kb-1",
				tool: "propose_kb_revision",
				arguments: {
					slug: "faq/internal-benchmark",
					noteType: "faq",
					title: "内部测试对比纪要",
					contentMarkdown: "仅供内部排期参考。",
					sources: [{ kind: "url", url: "https://customer.example/bench", note: "内网测试单" }],
					usableForPublic: false,
				},
			});
			expect(internalProp.result).toMatchObject({ riskTier: "medium", merged: true, usableForPublic: false });

			// 高风险：对外产品事实进入待审并生成 public_knowledge 门禁
			const publicProp = await callRunnerMcpTool(db, `Bearer ${kbToken}`, {
				toolCallId: "kb-2",
				tool: "propose_kb_revision",
				arguments: {
					slug: "facts/sla-9999",
					noteType: "product",
					title: "企业版服务可用性承诺",
					contentMarkdown: "企业版合同承诺可用性 99.99%，关联 [[faq/internal-benchmark]]。",
					sources: [{ kind: "url", url: "https://customer.example/sla", note: "官网服务协议" }],
					usableForPublic: true,
				},
			});
			expect(publicProp.result).toMatchObject({ riskTier: "high", merged: false, usableForPublic: false });
			const highNoteId = String(publicProp.result.noteId);
			const highRevisionId = String(publicProp.result.revisionId);
			const highGateId = String(publicProp.result.gateId);

			await completeRunnerTask(db, `Bearer ${runner.token}`, kbTaskId, { output: { ok: true } });

			// 2. write.article 任务：禁止调用 propose_kb_revision，且禁止引用尚未人工批准对外使用的修订
			const writeTaskId = await enqueueDirectAgentTask(db, {
				organizationId: orgA.id,
				projectId: projectA1.id,
				capability: "write.article",
				skill: "sla-article",
				input: { topic: "SLA 说明" },
			});
			const writeClaim = await claimRunnerTaskWithLongPoll(db, `Bearer ${runner.token}`, {
				waitMs: 0,
				leaseSeconds: 60,
			});
			expect(writeClaim.task?.taskId).toBe(writeTaskId);
			expect(writeClaim.task?.mcpTools).not.toContain("propose_kb_revision");
			const writeToken = writeClaim.task!.runToken;

			await expect(
				callRunnerMcpTool(db, `Bearer ${writeToken}`, {
					toolCallId: "wr-illegal-kb",
					tool: "propose_kb_revision",
					arguments: {
						slug: "facts/hack",
						noteType: "index",
						title: "越权改库",
						contentMarkdown: "不应成功",
					},
				}),
			).rejects.toMatchObject({ status: 403 });

			await expect(
				callRunnerMcpTool(db, `Bearer ${writeToken}`, {
					toolCallId: "wr-unapproved-cite",
					tool: "submit_task_artifact",
					arguments: {
						kind: "article_draft",
						title: "未获批引用文稿",
						content: { markdown: "引用未审资料" },
						citationRefs: [highRevisionId],
					},
				}),
			).rejects.toMatchObject({ status: 409 });

			// 3. 人工在门禁待办批准该 public_knowledge 门禁 -> 同步激活 Vault 笔记 usable_for_public=true
			await decidePlatformGate(db, orgA.id, highGateId, { decision: "approved", note: "法务已核对 SLA 条款" }, actor);
			const noteAfterGate = await getPlatformVaultNote(db, { id: adminA.id, organizationId: orgA.id }, highNoteId);
			expect(noteAfterGate.note.usable_for_public).toBe(true);

			// Runner 导出只读镜像可读取到已批准笔记
			const exported = await exportRunnerVaultMirror(db, `Bearer ${runner.token}`, projectA1.id);
			expect(exported.snapshot.files.some((f) => f.relativePath === "facts/sla-9999.md")).toBe(true);

			// 写作 Agent 读取 Vault 全文检索结果并正式提交带引用文稿
			const readRes = await callRunnerMcpTool(db, `Bearer ${writeToken}`, {
				toolCallId: "wr-read-kb",
				tool: "read_knowledge",
				arguments: { query: "99.99", usableForPublicOnly: true },
			});
			expect((readRes.result.vaultNotes as unknown[]).length).toBe(1);

			await callRunnerMcpTool(db, `Bearer ${writeToken}`, {
				toolCallId: "wr-submit-ok",
				tool: "submit_task_artifact",
				arguments: {
					kind: "article_draft",
					title: "企业版 SLA 官方解读初稿",
					content: { markdown: "# SLA 99.99%" },
					citationRefs: [highRevisionId],
				},
			});
			await completeRunnerTask(db, `Bearer ${runner.token}`, writeTaskId, { output: { done: true } });

			const taskBeforeWithdraw = await getPlatformTask(db, { id: adminA.id, organizationId: orgA.id }, writeTaskId);
			expect(taskBeforeWithdraw.artifacts[0]?.citations_stale).toBe(false);

			// 4. 人工撤回该 Vault 笔记 -> 之前引用它的文稿产出立即标记 citations_stale=true！
			await reviewPlatformVaultNote(
				db,
				orgA.id,
				highNoteId,
				{ revision: 1, decision: "withdraw", note: "SLA 条款升级修订中，暂停对外引用" },
				actor,
			);
			const taskAfterWithdraw = await getPlatformTask(db, { id: adminA.id, organizationId: orgA.id }, writeTaskId);
			expect(taskAfterWithdraw.artifacts[0]?.citations_stale).toBe(true);
			expect(taskAfterWithdraw.artifacts[0]?.stale_citation_ids).toEqual([highRevisionId]);

			const listRes = await listPlatformVaultNotes(db, { id: adminA.id, organizationId: orgA.id }, page, {
				projectId: projectA1.id,
			});
			expect(listRes.total).toBe(2);
		} finally {
			await db.close();
		}
	}, 25000);
});
