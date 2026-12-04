import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { EventEmitter } from "node:events";
import type { ExecutionActor, Principal } from "@geo/authorization";
import {
	addRoutingRuleVersion,
	approveAgent,
	authenticateRunner,
	type ClaimedAgentTask,
	claimAgentTask,
	completeAgentTask,
	confirmMissionVersion,
	createMission,
	createRunner,
	type Database,
	decideAgentGate,
	disableAgent,
	evaluateKbCitationsFreshness,
	failAgentTask,
	ingestEvent,
	registerAgent,
	renewAgentTaskLease,
	reviewKbNoteRevision,
	revokeRunner,
	routeEvent,
	setMasterAgent,
} from "@geo/core";
import { z } from "zod";
import { dispatchControlledMcpTool, toolsForClaimedRun } from "./agent-platform-mcp";
import { AccessDeniedError, principalForIdentity, withAuthorizedAction } from "./authorization";
import { type Paginated, type PaginationInput, paginated } from "./pagination";
import { assertProjectAccess } from "./project-state";
import { HttpInputError } from "./utils";

const runTokenSecret = process.env.GEO_RUNNER_TOKEN_SECRET?.trim() || randomBytes(32).toString("hex");
const taskWakeBus = new EventEmitter();
taskWakeBus.setMaxListeners(200);

const capabilityKey = z
	.string()
	.trim()
	.min(1)
	.max(120)
	.regex(/^[a-z][a-z0-9_.*:-]*$/, "能力标识需使用小写字母、数字与点号");

const declaredModelSchema = z
	.strictObject({
		provider: z.string().trim().min(1).max(80).optional(),
		model: z.string().trim().min(1).max(160).optional(),
	})
	.nullable()
	.optional();

const registerAgentSchema = z.strictObject({
	name: z.string().trim().min(1).max(120),
	adapter: z.enum(["acp", "cli-exec", "builtin"]),
	command: z.array(z.string().min(1).max(512)).max(32).default([]),
	capabilities: z.array(capabilityKey).min(1).max(64),
	declaredModel: declaredModelSchema,
	trustTier: z.enum(["T1", "T2"]).default("T2"),
});

const masterAgentSchema = z.strictObject({
	agentId: z.string().trim().min(1).max(120).nullable(),
});

const createRunnerSchema = z.strictObject({
	name: z.string().trim().min(1).max(120),
	agentIds: z.array(z.string().trim().min(1).max(120)).min(1).max(64),
	maxConcurrency: z.int().min(1).max(16).default(1),
});

const routingRuleSchema = z.strictObject({
	ruleKey: z
		.string()
		.trim()
		.min(1)
		.max(120)
		.regex(/^[a-z0-9][a-z0-9_.:-]*$/i, "规则标识仅允许字母、数字、点号、冒号、下划线与连字符"),
	enabled: z.boolean().default(true),
	match: z.strictObject({
		source: z.string().trim().min(1).max(80),
		types: z.array(z.string().trim().min(1).max(120)).min(1).max(32),
		projectId: z.string().trim().min(1).max(120).nullable().optional(),
	}),
	target: z.strictObject({
		capability: capabilityKey,
		agentId: z.string().trim().min(1).max(120).nullable().optional(),
		skill: z.string().trim().min(1).max(120).nullable().optional(),
	}),
	groupKey: z.string().trim().min(1).max(120).nullable().optional(),
	parallel: z.int().min(1).max(16).default(1),
	tell: z.enum(["needed", "always", "never"]).default("needed"),
});

const ingestEventSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).nullable().optional(),
	source: z.enum(["comment", "schedule", "webhook", "alert", "command"]),
	type: z.string().trim().min(1).max(120),
	subject: z.record(z.string(), z.unknown()).default({}),
	summary: z.string().trim().max(500).default(""),
	link: z.string().trim().max(1000).nullable().optional(),
	dedupeKey: z.string().trim().min(1).max(240),
});

const runnerClaimSchema = z.strictObject({
	waitMs: z.int().min(0).max(50_000).default(0),
	leaseSeconds: z.int().min(15).max(600).default(300),
});

const runnerHeartbeatSchema = z.strictObject({
	leaseSeconds: z.int().min(15).max(600).default(300),
});

const runnerCompleteSchema = z.strictObject({
	output: z.unknown(),
	reportedUsage: z.record(z.string(), z.unknown()).nullable().optional(),
	isolationInfo: z.record(z.string(), z.unknown()).nullable().optional(),
});

const runnerFailSchema = z.strictObject({
	error: z.string().trim().min(1).max(2000),
});

const mcpToolCallSchema = z.strictObject({
	toolCallId: z.string().trim().min(1).max(160).optional(),
	tool: z.string().trim().min(1).max(160),
	arguments: z.record(z.string(), z.unknown()).default({}),
});

const createMissionSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).nullable().optional(),
	title: z.string().trim().min(1).max(200),
	commandText: z.string().trim().min(1).max(4000),
});

const confirmMissionSchema = z.strictObject({
	version: z.int().positive(),
	note: z.string().trim().max(1000).optional(),
});

const decideGateSchema = z.strictObject({
	decision: z.enum(["approved", "rejected"]),
	note: z.string().trim().max(2000).default(""),
});

type RunTokenClaims = {
	kind: "agent_run";
	runId: string;
	taskId: string;
	runnerId: string;
	organizationId: string;
	exp: number;
};

function signPayload(encoded: string): string {
	return createHmac("sha256", runTokenSecret).update(encoded).digest("base64url");
}

export function issueRunToken(claims: Omit<RunTokenClaims, "kind">): string {
	const payload: RunTokenClaims = { kind: "agent_run", ...claims };
	const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
	return `grun.${encoded}.${signPayload(encoded)}`;
}

export function verifyRunToken(token: string): RunTokenClaims | null {
	const parts = token.trim().split(".");
	if (parts.length !== 3 || parts[0] !== "grun") return null;
	const expected = signPayload(parts[1]);
	const actualBuf = Buffer.from(parts[2], "utf8");
	const expectedBuf = Buffer.from(expected, "utf8");
	if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) return null;
	try {
		const parsed = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Partial<RunTokenClaims>;
		if (
			parsed.kind !== "agent_run" ||
			typeof parsed.runId !== "string" ||
			typeof parsed.taskId !== "string" ||
			typeof parsed.runnerId !== "string" ||
			typeof parsed.organizationId !== "string" ||
			typeof parsed.exp !== "number" ||
			parsed.exp <= Date.now()
		)
			return null;
		return parsed as RunTokenClaims;
	} catch {
		return null;
	}
}

async function recordPlatformAudit(
	db: Pick<Database, "query">,
	organizationId: string,
	actorUserId: string | null,
	action: string,
	targetType: string,
	targetId: string,
	metadata: Record<string, unknown>,
): Promise<void> {
	await db.query(
		`INSERT INTO audit_logs (id,organization_id,actor_user_id,action,target_type,target_id,metadata)
		 VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
		[randomUUID(), organizationId, actorUserId, action, targetType, targetId, JSON.stringify(metadata)],
	);
}

function assertProjectInPrincipalScope(principal: Principal, projectId: string): void {
	if (!principal.systemAdmin && !principal.projects.all && !principal.projects.ids.includes(projectId)) {
		throw new AccessDeniedError("资源不存在", {
			allowed: false,
			reason: "wrong_project",
			policyId: null,
			revision: principal.revision,
		});
	}
}

async function assertProjectBelongsToOrganization(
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
	if (!row)
		throw new AccessDeniedError("资源不存在", {
			allowed: false,
			reason: "missing_resource",
			policyId: null,
			revision: principal.revision,
		});
	assertProjectInPrincipalScope(principal, projectId);
	await assertProjectAccess(db, projectId, writable);
}

function humanActorLabel(principal: Principal): string {
	if (principal.userId) return principal.userId;
	if (principal.actor.kind === "local") return "local";
	throw new AccessDeniedError("该操作必须由人工账号批准执行");
}

function translateDomainError(error: unknown): never {
	if (error instanceof HttpInputError) throw error;
	const code = error instanceof Error ? error.message : String(error);
	if (code === "agent_name_required") throw new HttpInputError("Agent 名称不能为空", 400);
	if (code === "agent_command_required") throw new HttpInputError("非内置 Agent 必须提供启动命令", 400);
	if (code === "master_agent_not_found") throw new HttpInputError("指定的 Agent 不存在", 404);
	if (code === "master_agent_not_approved") throw new HttpInputError("主控 Agent 必须先由人工批准", 409);
	if (code === "master_agent_missing_orchestrate")
		throw new HttpInputError("主控 Agent 必须声明 orchestrate 能力", 400);
	if (code === "runner_agents_not_approved") throw new HttpInputError("Runner 只能绑定本机构已批准的 Agent", 409);
	if (/duplicate key|unique constraint/i.test(code)) throw new HttpInputError("同机构内名称已存在", 409);
	throw error;
}

export async function getAgentPlatformOverview(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
) {
	const principal = await principalForIdentity(database, identity);
	const orgId = principal.organizationId;
	const projectFilter = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const [
		settings,
		agentCounts,
		runnerCounts,
		ruleCounts,
		taskCounts,
		gateCounts,
		missionCounts,
		vaultCounts,
		extCounts,
	] = await Promise.all([
		database.query<{ master_agent_id: string | null; master_agent_name: string | null; updated_at: string | null }>(
			`SELECT s.master_agent_id, a.name AS master_agent_name, s.updated_at
			 FROM org_agent_settings s LEFT JOIN agents a ON a.id=s.master_agent_id
			 WHERE s.organization_id=$1`,
			[orgId],
		),
		database.query<{ status: string; count: number }>(
			"SELECT status, count(*)::int AS count FROM agents WHERE organization_id=$1 GROUP BY status",
			[orgId],
		),
		database.query<{ status: string; count: number }>(
			"SELECT status, count(*)::int AS count FROM runners WHERE organization_id=$1 GROUP BY status",
			[orgId],
		),
		database.query<{ enabled: boolean; count: number }>(
			`SELECT enabled, count(*)::int AS count FROM (
				SELECT DISTINCT ON (rule_key) rule_key, enabled FROM routing_rules
				WHERE organization_id=$1 ORDER BY rule_key, version DESC
			 ) latest GROUP BY enabled`,
			[orgId],
		),
		database.query<{ status: string; count: number }>(
			`SELECT t.status, count(*)::int AS count FROM agent_tasks t
			 WHERE t.organization_id=$1
			 AND (t.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=t.project_id AND p.deleted_at IS NULL))
			 AND ($2::text[] IS NULL OR t.project_id IS NULL OR t.project_id=ANY($2::text[]))
			 GROUP BY t.status`,
			[orgId, projectFilter],
		),
		database.query<{ status: string; count: number }>(
			`SELECT g.status, count(*)::int AS count FROM agent_gates g
			 WHERE g.organization_id=$1
			 AND (g.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=g.project_id AND p.deleted_at IS NULL))
			 AND ($2::text[] IS NULL OR g.project_id IS NULL OR g.project_id=ANY($2::text[]))
			 GROUP BY g.status`,
			[orgId, projectFilter],
		),
		database.query<{ status: string; count: number }>(
			`SELECT m.status, count(*)::int AS count FROM missions m
			 WHERE m.organization_id=$1
			 AND (m.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=m.project_id AND p.deleted_at IS NULL))
			 AND ($2::text[] IS NULL OR m.project_id IS NULL OR m.project_id=ANY($2::text[]))
			 GROUP BY m.status`,
			[orgId, projectFilter],
		),
		database.query<{ approved_count: number; pending_rev_count: number }>(
			`SELECT count(*) FILTER (WHERE n.status='approved')::int AS approved_count,
				        count(*) FILTER (WHERE n.pending_revision_id IS NOT NULL)::int AS pending_rev_count
				 FROM kb_notes n
				 WHERE n.organization_id=$1
				 AND (n.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=n.project_id AND p.deleted_at IS NULL))
				 AND ($2::text[] IS NULL OR n.project_id IS NULL OR n.project_id=ANY($2::text[]))`,
			[orgId, projectFilter],
		),
		database.query<{
			browser_count: number;
			open_comments: number;
			verifications_count: number;
		}>(
			`SELECT
				  (SELECT count(*)::int FROM browser_captures bc WHERE bc.organization_id=$1 AND bc.dry_run=false AND ($2::text[] IS NULL OR bc.project_id IS NULL OR bc.project_id=ANY($2::text[]))) AS browser_count,
				  (SELECT count(*)::int FROM comment_threads ct WHERE ct.organization_id=$1 AND ct.status IN ('open','awaiting_approval','approved_to_send','escalated') AND ($2::text[] IS NULL OR ct.project_id IS NULL OR ct.project_id=ANY($2::text[]))) AS open_comments,
				  (SELECT count(*)::int FROM publication_verifications pv WHERE pv.organization_id=$1 AND ($2::text[] IS NULL OR pv.project_id=ANY($2::text[]))) AS verifications_count`,
			[orgId, projectFilter],
		),
	]);
	const byStatus = (rows: Array<{ status: string; count: number }>, status: string) =>
		rows.find((row) => row.status === status)?.count ?? 0;
	const master = settings.rows[0] ?? null;
	const vaultStat = vaultCounts.rows[0] ?? { approved_count: 0, pending_rev_count: 0 };
	const extStat = extCounts.rows[0] ?? { browser_count: 0, open_comments: 0, verifications_count: 0 };
	return {
		masterAgentId: master?.master_agent_id ?? null,
		masterAgentName: master?.master_agent_name ?? null,
		masterUpdatedAt: master?.updated_at ?? null,
		counts: {
			pendingAgents: byStatus(agentCounts.rows, "pending"),
			pendingGates: byStatus(gateCounts.rows, "pending"),
			approvedAgents: byStatus(agentCounts.rows, "approved"),
			disabledAgents: byStatus(agentCounts.rows, "disabled"),
			activeRunners: byStatus(runnerCounts.rows, "active"),
			activeRules: ruleCounts.rows.find((row) => row.enabled)?.count ?? 0,
			activeMissions:
				byStatus(missionCounts.rows, "planning") +
				byStatus(missionCounts.rows, "awaiting_confirmation") +
				byStatus(missionCounts.rows, "running"),
			vaultNotes: vaultStat.approved_count,
			pendingVaultRevisions: vaultStat.pending_rev_count,
			browserCaptures: extStat.browser_count,
			openComments: extStat.open_comments,
			activeVerifications: extStat.verifications_count,
			pendingTasks: byStatus(taskCounts.rows, "pending"),
			leasedTasks: byStatus(taskCounts.rows, "leased"),
			completedTasks: byStatus(taskCounts.rows, "complete"),
			failedTasks: byStatus(taskCounts.rows, "failed"),
		},
	};
}

export async function listPlatformAgents(
	database: Database,
	organizationId: string,
	pagination: PaginationInput,
	statusFilter?: string | null,
): Promise<Paginated<Record<string, unknown>>> {
	const status = statusFilter ? z.enum(["pending", "approved", "disabled"]).parse(statusFilter) : null;
	const search = pagination.search ? `%${pagination.search}%` : null;
	const [countRes, rowsRes, masterRes] = await Promise.all([
		database.query<{ count: number }>(
			`SELECT count(*)::int AS count FROM agents
			 WHERE organization_id=$1 AND ($2::text IS NULL OR status=$2) AND ($3::text IS NULL OR name ILIKE $3)`,
			[organizationId, status, search],
		),
		database.query<Record<string, unknown>>(
			`SELECT a.id,a.organization_id,a.name,a.adapter,a.command,a.capabilities,a.declared_model,a.trust_tier,
			 a.status,a.revision,a.created_by,a.approved_by,a.approved_at,a.created_at,a.updated_at,
			 u.display_name AS approved_by_name
			 FROM agents a LEFT JOIN users u ON u.id=a.approved_by
			 WHERE a.organization_id=$1 AND ($2::text IS NULL OR a.status=$2) AND ($3::text IS NULL OR a.name ILIKE $3)
			 ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, a.created_at DESC
			 LIMIT $4 OFFSET $5`,
			[organizationId, status, search, pagination.pageSize, pagination.offset],
		),
		database.query<{ master_agent_id: string | null }>(
			"SELECT master_agent_id FROM org_agent_settings WHERE organization_id=$1",
			[organizationId],
		),
	]);
	const masterId = masterRes.rows[0]?.master_agent_id ?? null;
	const items = rowsRes.rows.map((row) => ({ ...row, is_master: row.id === masterId }));
	return paginated(items, countRes.rows[0]?.count ?? 0, pagination);
}

export async function getPlatformAgent(database: Database, organizationId: string, agentId: string) {
	const agent = (
		await database.query<Record<string, unknown>>("SELECT * FROM agents WHERE id=$1 AND organization_id=$2", [
			agentId,
			organizationId,
		])
	).rows[0];
	if (!agent) throw new HttpInputError("Agent 不存在", 404);
	const versions = (
		await database.query<Record<string, unknown>>(
			"SELECT id,revision,snapshot,actor,created_at FROM agent_versions WHERE agent_id=$1 ORDER BY revision DESC",
			[agentId],
		)
	).rows;
	return { agent, versions };
}

export async function registerPlatformAgent(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = registerAgentSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.agents.register",
			{ organizationId },
			async (tx, principal) => {
				const id = await registerAgent(tx, {
					organizationId,
					name: data.name,
					adapter: data.adapter,
					command: data.command,
					capabilities: data.capabilities,
					declaredModel: data.declaredModel ?? null,
					trustTier: data.trustTier,
					createdBy: principal.userId,
				});
				await recordPlatformAudit(
					tx,
					organizationId,
					principal.userId,
					"agent_platform.agent_registered",
					"platform_agent",
					id,
					{
						name: data.name,
						adapter: data.adapter,
						capabilities: data.capabilities,
						trustTier: data.trustTier,
						status: "pending",
					},
				);
				const created = (await tx.query<Record<string, unknown>>("SELECT * FROM agents WHERE id=$1", [id])).rows[0];
				return created;
			},
		);
	} catch (error) {
		translateDomainError(error);
	}
}

export async function approvePlatformAgent(
	database: Database,
	organizationId: string,
	agentId: string,
	actor: ExecutionActor,
) {
	return withAuthorizedAction(
		database,
		actor,
		"agent_platform.agents.approve",
		{ organizationId },
		async (tx, principal) => {
			humanActorLabel(principal);
			const exists = (
				await tx.query<{ status: string }>("SELECT status FROM agents WHERE id=$1 AND organization_id=$2 FOR UPDATE", [
					agentId,
					organizationId,
				])
			).rows[0];
			if (!exists) throw new HttpInputError("Agent 不存在", 404);
			if (exists.status !== "pending") throw new HttpInputError("只有待批准状态的 Agent 可以执行批准", 409);
			// `approved_by` references `users(id)`; in local zero-user mode `principal.userId` is null.
			if (principal.userId) {
				await approveAgent(tx, agentId, principal.userId);
			} else {
				await tx.query(
					`UPDATE agents SET status='approved', approved_at=now(), revision=revision+1, updated_at=now()
					 WHERE id=$1 AND status='pending'`,
					[agentId],
				);
				await tx.query(
					`INSERT INTO agent_versions (id,agent_id,revision,snapshot,actor)
					 SELECT $1,id,revision,to_jsonb(agents)-'created_at'-'updated_at',$2::jsonb FROM agents WHERE id=$3`,
					[randomUUID(), JSON.stringify({ type: "user", id: "local" }), agentId],
				);
			}
			const updated = (await tx.query<Record<string, unknown>>("SELECT * FROM agents WHERE id=$1", [agentId])).rows[0];
			await recordPlatformAudit(
				tx,
				organizationId,
				principal.userId,
				"agent_platform.agent_approved",
				"platform_agent",
				agentId,
				{
					revision: updated.revision,
				},
			);
			return updated;
		},
	);
}

export async function disablePlatformAgent(
	database: Database,
	organizationId: string,
	agentId: string,
	actor: ExecutionActor,
) {
	return withAuthorizedAction(
		database,
		actor,
		"agent_platform.agents.approve",
		{ organizationId },
		async (tx, principal) => {
			const actorLabel = humanActorLabel(principal);
			const exists = (
				await tx.query<{ status: string }>("SELECT status FROM agents WHERE id=$1 AND organization_id=$2 FOR UPDATE", [
					agentId,
					organizationId,
				])
			).rows[0];
			if (!exists) throw new HttpInputError("Agent 不存在", 404);
			if (exists.status === "disabled") throw new HttpInputError("该 Agent 已停用", 409);
			if (principal.userId) {
				await disableAgent(tx, agentId, principal.userId);
			} else {
				await tx.query("UPDATE agents SET status='disabled', revision=revision+1, updated_at=now() WHERE id=$1", [
					agentId,
				]);
				await tx.query(
					"UPDATE org_agent_settings SET master_agent_id=NULL, updated_at=now() WHERE master_agent_id=$1",
					[agentId],
				);
				await tx.query(
					`INSERT INTO agent_versions (id,agent_id,revision,snapshot,actor)
					 SELECT $1,id,revision,to_jsonb(agents)-'created_at'-'updated_at',$2::jsonb FROM agents WHERE id=$3`,
					[randomUUID(), JSON.stringify({ type: "user", id: actorLabel }), agentId],
				);
			}
			const updated = (await tx.query<Record<string, unknown>>("SELECT * FROM agents WHERE id=$1", [agentId])).rows[0];
			await recordPlatformAudit(
				tx,
				organizationId,
				principal.userId,
				"agent_platform.agent_disabled",
				"platform_agent",
				agentId,
				{
					revision: updated.revision,
				},
			);
			return updated;
		},
	);
}

export async function updatePlatformMasterAgent(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = masterAgentSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.agents.approve",
			{ organizationId },
			async (tx, principal) => {
				humanActorLabel(principal);
				if (principal.userId) {
					await setMasterAgent(tx, organizationId, data.agentId, principal.userId);
				} else {
					if (data.agentId !== null) {
						const agent = (
							await tx.query<{ status: string; capabilities: string[] }>(
								"SELECT status,capabilities FROM agents WHERE id=$1 AND organization_id=$2",
								[data.agentId, organizationId],
							)
						).rows[0];
						if (!agent) throw new Error("master_agent_not_found");
						if (agent.status !== "approved") throw new Error("master_agent_not_approved");
						if (!agent.capabilities.includes("orchestrate")) throw new Error("master_agent_missing_orchestrate");
					}
					await tx.query(
						`INSERT INTO org_agent_settings (organization_id,master_agent_id,updated_by,updated_at) VALUES ($1,$2,NULL,now())
						 ON CONFLICT (organization_id) DO UPDATE SET master_agent_id=EXCLUDED.master_agent_id, updated_by=NULL, updated_at=now()`,
						[organizationId, data.agentId],
					);
				}
				await recordPlatformAudit(
					tx,
					organizationId,
					principal.userId,
					"agent_platform.master_agent_updated",
					"organization",
					organizationId,
					{ masterAgentId: data.agentId },
				);
				return { organizationId, masterAgentId: data.agentId };
			},
		);
	} catch (error) {
		translateDomainError(error);
	}
}

export async function listPlatformRunners(
	database: Database,
	organizationId: string,
	pagination: PaginationInput,
): Promise<Paginated<Record<string, unknown>>> {
	const search = pagination.search ? `%${pagination.search}%` : null;
	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(
			"SELECT count(*)::int AS count FROM runners WHERE organization_id=$1 AND ($2::text IS NULL OR name ILIKE $2)",
			[organizationId, search],
		),
		database.query<Record<string, unknown>>(
			`SELECT id,organization_id,name,agent_ids,max_concurrency,status,last_seen_at,created_by,created_at,revoked_at
			 FROM runners
			 WHERE organization_id=$1 AND ($2::text IS NULL OR name ILIKE $2)
			 ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, created_at DESC
			 LIMIT $3 OFFSET $4`,
			[organizationId, search, pagination.pageSize, pagination.offset],
		),
	]);
	return paginated(rowsRes.rows, countRes.rows[0]?.count ?? 0, pagination);
}

export async function createPlatformRunner(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = createRunnerSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.runners.manage",
			{ organizationId },
			async (tx, principal) => {
				const created = await createRunner(tx, {
					organizationId,
					name: data.name,
					agentIds: data.agentIds,
					maxConcurrency: data.maxConcurrency,
					createdBy: principal.userId,
				});
				await recordPlatformAudit(
					tx,
					organizationId,
					principal.userId,
					"agent_platform.runner_created",
					"agent_runner",
					created.id,
					{
						name: data.name,
						agentIds: data.agentIds,
						maxConcurrency: data.maxConcurrency,
					},
				);
				return created;
			},
		);
	} catch (error) {
		translateDomainError(error);
	}
}

export async function revokePlatformRunner(
	database: Database,
	organizationId: string,
	runnerId: string,
	actor: ExecutionActor,
) {
	return withAuthorizedAction(
		database,
		actor,
		"agent_platform.runners.manage",
		{ organizationId },
		async (tx, principal) => {
			const exists = (
				await tx.query<{ status: string }>("SELECT status FROM runners WHERE id=$1 AND organization_id=$2 FOR UPDATE", [
					runnerId,
					organizationId,
				])
			).rows[0];
			if (!exists) throw new HttpInputError("Runner 不存在", 404);
			if (exists.status !== "active") throw new HttpInputError("Runner 已处于撤销状态", 409);
			await revokeRunner(tx, runnerId);
			await recordPlatformAudit(
				tx,
				organizationId,
				principal.userId,
				"agent_platform.runner_revoked",
				"agent_runner",
				runnerId,
				{},
			);
			return { id: runnerId, revoked: true };
		},
	);
}

export async function listPlatformRoutingRules(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	pagination: PaginationInput,
): Promise<Paginated<Record<string, unknown>>> {
	const principal = await principalForIdentity(database, identity);
	const orgId = principal.organizationId;
	const projectFilter = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const search = pagination.search ? `%${pagination.search}%` : null;
	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(
			`SELECT count(*)::int AS count FROM (
				SELECT DISTINCT ON (rule_key) id, rule_key, match FROM routing_rules
				WHERE organization_id=$1 ORDER BY rule_key, version DESC
			 ) r
			 WHERE ($2::text IS NULL OR r.rule_key ILIKE $2)
			 AND ($3::text[] IS NULL OR (r.match->>'projectId') IS NULL OR (r.match->>'projectId')=ANY($3::text[]))`,
			[orgId, search, projectFilter],
		),
		database.query<Record<string, unknown>>(
			`SELECT * FROM (
				SELECT DISTINCT ON (rule_key) id,organization_id,rule_key,version,enabled,match,target,group_key,parallel,tell,created_by,created_at
				FROM routing_rules WHERE organization_id=$1 ORDER BY rule_key, version DESC
			 ) r
			 WHERE ($2::text IS NULL OR r.rule_key ILIKE $2)
			 AND ($3::text[] IS NULL OR (r.match->>'projectId') IS NULL OR (r.match->>'projectId')=ANY($3::text[]))
			 ORDER BY r.created_at DESC, r.rule_key ASC
			 LIMIT $4 OFFSET $5`,
			[orgId, search, projectFilter, pagination.pageSize, pagination.offset],
		),
	]);
	return paginated(rowsRes.rows, countRes.rows[0]?.count ?? 0, pagination);
}

export async function addPlatformRoutingRule(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = routingRuleSchema.parse(input);
	return withAuthorizedAction(
		database,
		actor,
		"agent_platform.rules.manage",
		{ organizationId },
		async (tx, principal) => {
			if (data.match.projectId) {
				await assertProjectBelongsToOrganization(tx, principal, data.match.projectId, true);
			}
			if (data.target.agentId) {
				const agent = (
					await tx.query<{ status: string }>("SELECT status FROM agents WHERE id=$1 AND organization_id=$2", [
						data.target.agentId,
						organizationId,
					])
				).rows[0];
				if (!agent) throw new HttpInputError("目标 Agent 不存在", 404);
				if (agent.status === "disabled") throw new HttpInputError("不能将规则指向已停用的 Agent", 409);
			}
			const version = await addRoutingRuleVersion(tx, {
				organizationId,
				ruleKey: data.ruleKey,
				enabled: data.enabled,
				match: {
					source: data.match.source,
					types: data.match.types,
					...(data.match.projectId ? { projectId: data.match.projectId } : {}),
				},
				target: {
					capability: data.target.capability,
					...(data.target.agentId ? { agentId: data.target.agentId } : {}),
					...(data.target.skill ? { skill: data.target.skill } : {}),
				},
				groupKey: data.groupKey ?? null,
				parallel: data.parallel,
				tell: data.tell,
				createdBy: principal.userId,
			});
			await recordPlatformAudit(
				tx,
				organizationId,
				principal.userId,
				"agent_platform.rule_version_added",
				"routing_rule",
				data.ruleKey,
				{
					version,
					enabled: data.enabled,
					match: data.match,
					target: data.target,
					groupKey: data.groupKey ?? null,
					parallel: data.parallel,
					tell: data.tell,
				},
			);
			return { ruleKey: data.ruleKey, version, enabled: data.enabled };
		},
	);
}

export async function listPlatformEvents(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	pagination: PaginationInput,
	filters?: { projectId?: string | null; status?: string | null },
): Promise<Paginated<Record<string, unknown>>> {
	const principal = await principalForIdentity(database, identity);
	if (filters?.projectId) await assertProjectBelongsToOrganization(database, principal, filters.projectId, false);
	const status = filters?.status ? z.enum(["new", "routed", "ignored", "failed"]).parse(filters.status) : null;
	const projectFilter = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const search = pagination.search ? `%${pagination.search}%` : null;
	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(
			`SELECT count(*)::int AS count FROM event_inbox e
			 WHERE e.organization_id=$1
			 AND (e.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=e.project_id AND p.deleted_at IS NULL))
			 AND ($2::text[] IS NULL OR e.project_id IS NULL OR e.project_id=ANY($2::text[]))
			 AND ($3::text IS NULL OR e.project_id=$3)
			 AND ($4::text IS NULL OR e.status=$4)
			 AND ($5::text IS NULL OR e.summary ILIKE $5 OR e.type ILIKE $5 OR e.source ILIKE $5)`,
			[principal.organizationId, projectFilter, filters?.projectId ?? null, status, search],
		),
		database.query<Record<string, unknown>>(
			`SELECT e.*, p.name AS project_name
			 FROM event_inbox e LEFT JOIN projects p ON p.id=e.project_id
			 WHERE e.organization_id=$1
			 AND (e.project_id IS NULL OR p.deleted_at IS NULL)
			 AND ($2::text[] IS NULL OR e.project_id IS NULL OR e.project_id=ANY($2::text[]))
			 AND ($3::text IS NULL OR e.project_id=$3)
			 AND ($4::text IS NULL OR e.status=$4)
			 AND ($5::text IS NULL OR e.summary ILIKE $5 OR e.type ILIKE $5 OR e.source ILIKE $5)
			 ORDER BY e.received_at DESC
			 LIMIT $6 OFFSET $7`,
			[
				principal.organizationId,
				projectFilter,
				filters?.projectId ?? null,
				status,
				search,
				pagination.pageSize,
				pagination.offset,
			],
		),
	]);
	return paginated(rowsRes.rows, countRes.rows[0]?.count ?? 0, pagination);
}

export async function ingestPlatformEvent(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
	forcedProjectId?: string | null,
) {
	const data = ingestEventSchema.parse(input);
	const projectId = forcedProjectId !== undefined ? forcedProjectId : (data.projectId ?? null);
	const outcome = await withAuthorizedAction(
		database,
		actor,
		"agent_platform.events.ingest",
		{ organizationId, ...(projectId ? { projectId } : {}) },
		async (tx, principal) => {
			if (projectId) await assertProjectBelongsToOrganization(tx, principal, projectId, true);
			const ingested = await ingestEvent(tx, {
				organizationId,
				projectId,
				source: data.source,
				type: data.type,
				subject: data.subject,
				summary: data.summary,
				link: data.link ?? null,
				dedupeKey: data.dedupeKey,
			});
			const route = ingested.duplicate
				? { status: "ignored" as const, taskIds: [] as string[], mergedTaskIds: [] as string[] }
				: await routeEvent(tx, ingested.id);
			await recordPlatformAudit(
				tx,
				organizationId,
				principal.userId,
				"agent_platform.event_ingested",
				"agent_event",
				ingested.id,
				{
					source: data.source,
					type: data.type,
					projectId,
					duplicate: ingested.duplicate,
					routeStatus: route.status,
					taskIds: route.taskIds,
					mergedTaskIds: route.mergedTaskIds,
				},
			);
			return { eventId: ingested.id, duplicate: ingested.duplicate, route };
		},
	);
	if (outcome.route.taskIds.length > 0) taskWakeBus.emit(`org:${organizationId}`);
	return outcome;
}

export async function listPlatformTasks(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	pagination: PaginationInput,
	filters?: { projectId?: string | null; status?: string | null },
): Promise<Paginated<Record<string, unknown>>> {
	const principal = await principalForIdentity(database, identity);
	if (filters?.projectId) await assertProjectBelongsToOrganization(database, principal, filters.projectId, false);
	const status = filters?.status
		? z.enum(["pending", "leased", "complete", "failed", "cancelled"]).parse(filters.status)
		: null;
	const projectFilter = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const search = pagination.search ? `%${pagination.search}%` : null;
	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(
			`SELECT count(*)::int AS count FROM agent_tasks t
			 WHERE t.organization_id=$1
			 AND (t.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=t.project_id AND p.deleted_at IS NULL))
			 AND ($2::text[] IS NULL OR t.project_id IS NULL OR t.project_id=ANY($2::text[]))
			 AND ($3::text IS NULL OR t.project_id=$3)
			 AND ($4::text IS NULL OR t.status=$4)
			 AND ($5::text IS NULL OR t.capability ILIKE $5 OR COALESCE(t.rule_key,'') ILIKE $5)`,
			[principal.organizationId, projectFilter, filters?.projectId ?? null, status, search],
		),
		database.query<Record<string, unknown>>(
			`SELECT t.*, p.name AS project_name, a.name AS agent_name, r.name AS lease_runner_name
			 FROM agent_tasks t
			 LEFT JOIN projects p ON p.id=t.project_id
			 LEFT JOIN agents a ON a.id=t.agent_id
			 LEFT JOIN runners r ON r.id=t.lease_owner
			 WHERE t.organization_id=$1
			 AND (t.project_id IS NULL OR p.deleted_at IS NULL)
			 AND ($2::text[] IS NULL OR t.project_id IS NULL OR t.project_id=ANY($2::text[]))
			 AND ($3::text IS NULL OR t.project_id=$3)
			 AND ($4::text IS NULL OR t.status=$4)
			 AND ($5::text IS NULL OR t.capability ILIKE $5 OR COALESCE(t.rule_key,'') ILIKE $5)
			 ORDER BY t.created_at DESC
			 LIMIT $6 OFFSET $7`,
			[
				principal.organizationId,
				projectFilter,
				filters?.projectId ?? null,
				status,
				search,
				pagination.pageSize,
				pagination.offset,
			],
		),
	]);
	return paginated(rowsRes.rows, countRes.rows[0]?.count ?? 0, pagination);
}

export async function getPlatformTask(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	taskId: string,
) {
	const principal = await principalForIdentity(database, identity);
	const task = (
		await database.query<Record<string, unknown> & { project_id: string | null; event_ids: string[] }>(
			`SELECT t.*, p.name AS project_name, a.name AS agent_name
			 FROM agent_tasks t
			 LEFT JOIN projects p ON p.id=t.project_id
			 LEFT JOIN agents a ON a.id=t.agent_id
			 WHERE t.id=$1 AND t.organization_id=$2 AND (t.project_id IS NULL OR p.deleted_at IS NULL)`,
			[taskId, principal.organizationId],
		)
	).rows[0];
	if (!task) throw new HttpInputError("任务不存在", 404);
	if (task.project_id) assertProjectInPrincipalScope(principal, task.project_id);
	const [runsRes, eventsRes, artifactsRes, toolCallsRes] = await Promise.all([
		database.query<Record<string, unknown>>(
			`SELECT r.*, rn.name AS runner_name, a.name AS agent_name, a.declared_model AS agent_declared_model
			 FROM agent_task_runs r
			 LEFT JOIN runners rn ON rn.id=r.runner_id
			 LEFT JOIN agents a ON a.id=r.agent_id
			 WHERE r.task_id=$1 ORDER BY r.attempt DESC`,
			[taskId],
		),
		task.event_ids.length
			? database.query<Record<string, unknown>>(
					"SELECT id,source,type,subject,summary,link,received_at,routed_at FROM event_inbox WHERE id=ANY($1::text[]) ORDER BY received_at ASC",
					[task.event_ids],
				)
			: Promise.resolve({ rows: [] as Record<string, unknown>[] }),
		database.query<Record<string, unknown> & { citation_refs: string[] }>(
			"SELECT id,run_id,kind,title,content,citation_refs,created_at FROM agent_task_artifacts WHERE task_id=$1 ORDER BY created_at ASC",
			[taskId],
		),
		database.query<Record<string, unknown>>(
			"SELECT run_id,tool_call_id,tool_name,status,created_at FROM agent_task_tool_calls WHERE task_id=$1 ORDER BY created_at ASC",
			[taskId],
		),
	]);
	const artifacts = await Promise.all(
		artifactsRes.rows.map(async (art) => {
			const freshness = await evaluateKbCitationsFreshness(database, principal.organizationId, art.citation_refs ?? []);
			return {
				...art,
				citations_stale: !freshness.allFresh,
				stale_citation_ids: freshness.staleRevisionIds,
			};
		}),
	);
	return {
		task,
		runs: runsRes.rows,
		events: eventsRes.rows,
		artifacts,
		toolCalls: toolCallsRes.rows,
	};
}

export async function listPlatformMissions(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	pagination: PaginationInput,
	projectIdFilter?: string | null,
): Promise<Paginated<Record<string, unknown>>> {
	const principal = await principalForIdentity(database, identity);
	if (projectIdFilter) await assertProjectBelongsToOrganization(database, principal, projectIdFilter, false);
	const projectFilter = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const search = pagination.search ? `%${pagination.search}%` : null;
	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(
			`SELECT count(*)::int AS count FROM missions m
			 WHERE m.organization_id=$1
			 AND (m.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=m.project_id AND p.deleted_at IS NULL))
			 AND ($2::text[] IS NULL OR m.project_id IS NULL OR m.project_id=ANY($2::text[]))
			 AND ($3::text IS NULL OR m.project_id=$3)
			 AND ($4::text IS NULL OR m.title ILIKE $4 OR m.command_text ILIKE $4)`,
			[principal.organizationId, projectFilter, projectIdFilter ?? null, search],
		),
		database.query<Record<string, unknown>>(
			`SELECT m.*, p.name AS project_name
			 FROM missions m LEFT JOIN projects p ON p.id=m.project_id
			 WHERE m.organization_id=$1
			 AND (m.project_id IS NULL OR p.deleted_at IS NULL)
			 AND ($2::text[] IS NULL OR m.project_id IS NULL OR m.project_id=ANY($2::text[]))
			 AND ($3::text IS NULL OR m.project_id=$3)
			 AND ($4::text IS NULL OR m.title ILIKE $4 OR m.command_text ILIKE $4)
			 ORDER BY m.created_at DESC LIMIT $5 OFFSET $6`,
			[
				principal.organizationId,
				projectFilter,
				projectIdFilter ?? null,
				search,
				pagination.pageSize,
				pagination.offset,
			],
		),
	]);
	return paginated(rowsRes.rows, countRes.rows[0]?.count ?? 0, pagination);
}

export async function getPlatformMission(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	missionId: string,
) {
	const principal = await principalForIdentity(database, identity);
	const mission = (
		await database.query<Record<string, unknown> & { project_id: string | null }>(
			`SELECT m.*, p.name AS project_name FROM missions m
			 LEFT JOIN projects p ON p.id=m.project_id
			 WHERE m.id=$1 AND m.organization_id=$2 AND (m.project_id IS NULL OR p.deleted_at IS NULL)`,
			[missionId, principal.organizationId],
		)
	).rows[0];
	if (!mission) throw new HttpInputError("Mission 不存在", 404);
	if (mission.project_id) assertProjectInPrincipalScope(principal, mission.project_id);
	const [versionsRes, tasksRes] = await Promise.all([
		database.query<Record<string, unknown>>(
			"SELECT id,version,plan,budget,proposed_by,created_at FROM mission_versions WHERE mission_id=$1 ORDER BY version DESC",
			[missionId],
		),
		database.query<Record<string, unknown>>(
			"SELECT id,capability,skill,status,attempts,max_attempts,created_at,completed_at FROM agent_tasks WHERE mission_id=$1 ORDER BY created_at ASC",
			[missionId],
		),
	]);
	return { mission, versions: versionsRes.rows, tasks: tasksRes.rows };
}

export async function createPlatformMission(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = createMissionSchema.parse(input);
	const projectId = data.projectId ?? null;
	const created = await withAuthorizedAction(
		database,
		actor,
		"agent_platform.missions.manage",
		{ organizationId, ...(projectId ? { projectId } : {}) },
		async (tx, principal) => {
			if (projectId) await assertProjectBelongsToOrganization(tx, principal, projectId, true);
			const result = await createMission(tx, {
				organizationId,
				projectId,
				title: data.title,
				commandText: data.commandText,
				createdBy: principal.userId,
			});
			await recordPlatformAudit(
				tx,
				organizationId,
				principal.userId,
				"agent_platform.mission_created",
				"agent_mission",
				result.missionId,
				{
					title: data.title,
					projectId,
					planningTaskId: result.planningTaskId,
				},
			);
			return result;
		},
	);
	if (created.planningTaskId) taskWakeBus.emit(`org:${organizationId}`);
	return created;
}

export async function confirmPlatformMission(
	database: Database,
	organizationId: string,
	missionId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = confirmMissionSchema.parse(input);
	const confirmed = await withAuthorizedAction(
		database,
		actor,
		"agent_platform.missions.manage",
		{ organizationId },
		async (tx, principal) => {
			humanActorLabel(principal);
			const mission = (
				await tx.query<{ project_id: string | null }>(
					"SELECT project_id FROM missions WHERE id=$1 AND organization_id=$2",
					[missionId, organizationId],
				)
			).rows[0];
			if (!mission) throw new HttpInputError("Mission 不存在", 404);
			if (mission.project_id) await assertProjectBelongsToOrganization(tx, principal, mission.project_id, true);
			try {
				const out = await confirmMissionVersion(tx, {
					missionId,
					organizationId,
					version: data.version,
					confirmedByUserId: principal.userId,
					note: data.note,
				});
				await recordPlatformAudit(
					tx,
					organizationId,
					principal.userId,
					"agent_platform.mission_confirmed",
					"agent_mission",
					missionId,
					{
						version: out.confirmedVersion,
						taskIds: out.taskIds,
					},
				);
				return out;
			} catch (error) {
				const code = error instanceof Error ? error.message : String(error);
				if (code === "mission_not_awaiting_confirmation")
					throw new HttpInputError("当前 Mission 不处于待人工确认状态", 409);
				if (code === "mission_version_stale") throw new HttpInputError("计划版本已过期，请刷新后重新确认", 409);
				throw error;
			}
		},
	);
	if (confirmed.taskIds.length > 0) taskWakeBus.emit(`org:${organizationId}`);
	return confirmed;
}

export async function listPlatformGates(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	pagination: PaginationInput,
	statusFilter?: string | null,
): Promise<Paginated<Record<string, unknown>>> {
	const principal = await principalForIdentity(database, identity);
	const status = statusFilter ? z.enum(["pending", "approved", "rejected"]).parse(statusFilter) : null;
	const projectFilter = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(
			`SELECT count(*)::int AS count FROM agent_gates g
			 WHERE g.organization_id=$1
			 AND (g.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=g.project_id AND p.deleted_at IS NULL))
			 AND ($2::text[] IS NULL OR g.project_id IS NULL OR g.project_id=ANY($2::text[]))
			 AND ($3::text IS NULL OR g.status=$3)`,
			[principal.organizationId, projectFilter, status],
		),
		database.query<Record<string, unknown>>(
			`SELECT g.*, p.name AS project_name, a.name AS requested_by_agent_name, u.display_name AS decided_by_name
			 FROM agent_gates g
			 LEFT JOIN projects p ON p.id=g.project_id
			 LEFT JOIN agents a ON a.id=g.requested_by_agent_id
			 LEFT JOIN users u ON u.id=g.decided_by
			 WHERE g.organization_id=$1
			 AND (g.project_id IS NULL OR p.deleted_at IS NULL)
			 AND ($2::text[] IS NULL OR g.project_id IS NULL OR g.project_id=ANY($2::text[]))
			 AND ($3::text IS NULL OR g.status=$3)
			 ORDER BY CASE g.status WHEN 'pending' THEN 0 ELSE 1 END, g.created_at DESC
			 LIMIT $4 OFFSET $5`,
			[principal.organizationId, projectFilter, status, pagination.pageSize, pagination.offset],
		),
	]);
	return paginated(rowsRes.rows, countRes.rows[0]?.count ?? 0, pagination);
}

async function syncGateDomainDecision(
	tx: Database,
	organizationId: string,
	gateRow: { category: string; payload: Record<string, unknown> },
	decision: "approved" | "rejected",
	note: string,
	userId: string | null,
) {
	if (
		gateRow.category === "public_knowledge" &&
		typeof gateRow.payload?.noteId === "string" &&
		typeof gateRow.payload?.revision === "number"
	) {
		await reviewKbNoteRevision(tx, {
			organizationId,
			noteId: gateRow.payload.noteId,
			revision: gateRow.payload.revision,
			decision: decision === "approved" ? "approve_public" : "reject",
			note,
			decidedByUserId: userId,
		});
	}
	if (
		gateRow.category === "external_publish" &&
		typeof gateRow.payload?.replyDraftId === "string" &&
		typeof gateRow.payload?.threadId === "string"
	) {
		await tx.query(
			`UPDATE reply_drafts SET status=$2, approved_by=$3, approval_note=$4, approved_at=now()
			 WHERE id=$1 AND status='pending_approval'`,
			[gateRow.payload.replyDraftId, decision, userId, note.trim()],
		);
		await tx.query("UPDATE comment_threads SET status=$2, updated_at=now() WHERE id=$1", [
			gateRow.payload.threadId,
			decision === "approved" ? "approved_to_send" : "open",
		]);
	}
}

export async function decidePlatformGate(
	database: Database,
	organizationId: string,
	gateId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = decideGateSchema.parse(input);
	return withAuthorizedAction(
		database,
		actor,
		"agent_platform.gates.decide",
		{ organizationId },
		async (tx, principal) => {
			humanActorLabel(principal);
			const gateRow = (
				await tx.query<{ project_id: string | null; category: string; payload: Record<string, unknown> }>(
					"SELECT project_id,category,payload FROM agent_gates WHERE id=$1 AND organization_id=$2",
					[gateId, organizationId],
				)
			).rows[0];
			if (!gateRow) throw new HttpInputError("门禁事项不存在", 404);
			if (gateRow.project_id) await assertProjectBelongsToOrganization(tx, principal, gateRow.project_id, true);
			try {
				const out = await decideAgentGate(tx, {
					gateId,
					organizationId,
					decision: data.decision,
					note: data.note,
					decidedByUserId: principal.userId,
				});
				await syncGateDomainDecision(tx, organizationId, gateRow, data.decision, data.note, principal.userId);
				await recordPlatformAudit(
					tx,
					organizationId,
					principal.userId,
					`agent_platform.gate_${data.decision}`,
					"agent_gate",
					gateId,
					{ decisionId: out.decisionId, note: data.note },
				);
				return out;
			} catch (error) {
				const code = error instanceof Error ? error.message : String(error);
				if (code === "gate_already_decided") throw new HttpInputError("该门禁已由人工处理", 409);
				throw error;
			}
		},
	);
}

export async function listPlatformDecisions(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	pagination: PaginationInput,
): Promise<Paginated<Record<string, unknown>>> {
	const principal = await principalForIdentity(database, identity);
	const projectFilter = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(
			`SELECT count(*)::int AS count FROM decision_records d
			 WHERE d.organization_id=$1
			 AND (d.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=d.project_id AND p.deleted_at IS NULL))
			 AND ($2::text[] IS NULL OR d.project_id IS NULL OR d.project_id=ANY($2::text[]))`,
			[principal.organizationId, projectFilter],
		),
		database.query<Record<string, unknown>>(
			`SELECT d.*, p.name AS project_name, u.display_name AS decided_by_name
			 FROM decision_records d
			 LEFT JOIN projects p ON p.id=d.project_id
			 LEFT JOIN users u ON u.id=d.decided_by
			 WHERE d.organization_id=$1
			 AND (d.project_id IS NULL OR p.deleted_at IS NULL)
			 AND ($2::text[] IS NULL OR d.project_id IS NULL OR d.project_id=ANY($2::text[]))
			 ORDER BY d.decided_at DESC LIMIT $3 OFFSET $4`,
			[principal.organizationId, projectFilter, pagination.pageSize, pagination.offset],
		),
	]);
	return paginated(rowsRes.rows, countRes.rows[0]?.count ?? 0, pagination);
}

function parseBearerToken(authorizationHeader: string | string[] | undefined): string | null {
	const value = Array.isArray(authorizationHeader) ? authorizationHeader[0] : authorizationHeader;
	if (!value) return null;
	const matched = /^Bearer\s+(\S+)$/i.exec(value.trim());
	return matched ? matched[1] : null;
}

export async function requireAuthenticatedRunner(
	database: Database,
	authorizationHeader: string | string[] | undefined,
) {
	const token = parseBearerToken(authorizationHeader);
	if (!token || token.startsWith("grun.")) throw new HttpInputError("Runner 令牌缺失或无效", 401);
	const runner = await authenticateRunner(database, token);
	if (!runner) throw new HttpInputError("Runner 令牌无效、已撤销或所属机构已封禁", 401);
	return runner;
}

async function hydrateClaimedTask(database: Database, runnerId: string, claimed: ClaimedAgentTask) {
	const [agentRes, masterRes] = await Promise.all([
		database.query<{
			id: string;
			name: string;
			adapter: "acp" | "cli-exec" | "builtin";
			command: string[];
			capabilities: string[];
			trust_tier: "T1" | "T2";
		}>("SELECT id,name,adapter,command,capabilities,trust_tier FROM agents WHERE id=$1", [claimed.agentId]),
		database.query<{ master_agent_id: string | null }>(
			"SELECT master_agent_id FROM org_agent_settings WHERE organization_id=$1",
			[claimed.organizationId],
		),
	]);
	const agent = agentRes.rows[0];
	if (!agent) throw new HttpInputError("匹配的 Agent 不存在", 409);
	const isMasterRun = claimed.capability === "orchestrate" && Boolean(masterRes.rows[0]?.master_agent_id === agent.id);
	const toolDescriptors = toolsForClaimedRun(claimed.capability, isMasterRun);
	const exp = new Date(claimed.leaseExpiresAt).getTime();
	const runToken = issueRunToken({
		runId: claimed.runId,
		taskId: claimed.taskId,
		runnerId,
		organizationId: claimed.organizationId,
		exp,
	});
	return {
		...claimed,
		agent: {
			id: agent.id,
			name: agent.name,
			adapter: agent.adapter,
			command: agent.command,
			capabilities: agent.capabilities,
			trustTier: agent.trust_tier,
		},
		isMasterRun,
		mcpTools: toolDescriptors.map((item) => item.name),
		mcpToolSchemas: toolDescriptors.map((item) => ({
			name: item.name,
			description: item.description,
			inputSchema: item.inputSchema,
		})),
		runToken,
	};
}

export async function claimRunnerTaskWithLongPoll(
	database: Database,
	authorizationHeader: string | string[] | undefined,
	input: unknown,
	signal?: AbortSignal,
) {
	const runner = await requireAuthenticatedRunner(database, authorizationHeader);
	const data = runnerClaimSchema.parse(input ?? {});
	const immediate = await claimAgentTask(database, runner.id, data.leaseSeconds);
	if (immediate || data.waitMs <= 0) {
		return {
			organizationId: runner.organizationId,
			task: immediate ? await hydrateClaimedTask(database, runner.id, immediate) : null,
		};
	}
	const deadline = Date.now() + data.waitMs;
	while (Date.now() < deadline && !signal?.aborted) {
		const remaining = Math.max(1, Math.min(500, deadline - Date.now()));
		await new Promise<void>((resolve) => {
			const channel = `org:${runner.organizationId}`;
			const onWake = () => {
				cleanup();
				resolve();
			};
			const onAbort = () => {
				cleanup();
				resolve();
			};
			const timer = setTimeout(() => {
				cleanup();
				resolve();
			}, remaining);
			const cleanup = () => {
				clearTimeout(timer);
				taskWakeBus.off(channel, onWake);
				signal?.removeEventListener("abort", onAbort);
			};
			taskWakeBus.once(channel, onWake);
			signal?.addEventListener("abort", onAbort, { once: true });
		});
		if (signal?.aborted) break;
		const active = await requireAuthenticatedRunner(database, authorizationHeader);
		const claimed = await claimAgentTask(database, active.id, data.leaseSeconds);
		if (claimed) {
			return {
				organizationId: active.organizationId,
				task: await hydrateClaimedTask(database, active.id, claimed),
			};
		}
	}
	return { organizationId: runner.organizationId, task: null };
}

export async function heartbeatRunnerTask(
	database: Database,
	authorizationHeader: string | string[] | undefined,
	taskId: string,
	input: unknown,
) {
	const runner = await requireAuthenticatedRunner(database, authorizationHeader);
	const data = runnerHeartbeatSchema.parse(input ?? {});
	const renewed = await renewAgentTaskLease(database, taskId, runner.id, data.leaseSeconds);
	if (!renewed) throw new HttpInputError("任务租约不存在或已过期", 409);
	const row = (
		await database.query<{ lease_expires_at: string; run_id: string }>(
			`SELECT t.lease_expires_at, r.id AS run_id
			 FROM agent_tasks t
			 JOIN agent_task_runs r ON r.task_id=t.id AND r.runner_id=$2 AND r.status='running'
			 WHERE t.id=$1`,
			[taskId, runner.id],
		)
	).rows[0];
	const exp = row ? new Date(row.lease_expires_at).getTime() : Date.now() + data.leaseSeconds * 1000;
	return {
		organizationId: runner.organizationId,
		renewed: true,
		leaseExpiresAt: row?.lease_expires_at ?? new Date(exp).toISOString(),
		runToken: row
			? issueRunToken({
					runId: row.run_id,
					taskId,
					runnerId: runner.id,
					organizationId: runner.organizationId,
					exp,
				})
			: null,
	};
}

export async function completeRunnerTask(
	database: Database,
	authorizationHeader: string | string[] | undefined,
	taskId: string,
	input: unknown,
) {
	const runner = await requireAuthenticatedRunner(database, authorizationHeader);
	const data = runnerCompleteSchema.parse(input);
	try {
		const completed = await completeAgentTask(database, taskId, runner.id, {
			output: data.output,
			reportedUsage: data.reportedUsage ?? null,
			isolationInfo: data.isolationInfo ?? null,
		});
		return { organizationId: runner.organizationId, completed };
	} catch (error) {
		const code = error instanceof Error ? error.message : String(error);
		if (code === "output_budget_exceeded" || code === "cost_budget_exceeded") {
			await failAgentTask(database, taskId, runner.id, code);
			throw new HttpInputError(
				code === "output_budget_exceeded"
					? "任务产出大小超出预算上限，已熔断"
					: "Agent 自报用量超出成本预算上限，已熔断",
				code === "output_budget_exceeded" ? 413 : 429,
			);
		}
		throw error;
	}
}

export async function failRunnerTask(
	database: Database,
	authorizationHeader: string | string[] | undefined,
	taskId: string,
	input: unknown,
) {
	const runner = await requireAuthenticatedRunner(database, authorizationHeader);
	const data = runnerFailSchema.parse(input);
	const failed = await failAgentTask(database, taskId, runner.id, data.error);
	return { organizationId: runner.organizationId, failed };
}

/**
 * Controlled server-side MCP gateway for local Runner proxies.
 * Requires the short-lived per-Run token (`grun.*`), enforces `(run_id, tool_call_id)` idempotency,
 * Run wall-clock & call-count circuit breakers, RBAC policy status, and Master vs Execution tool separation.
 */
export async function callRunnerMcpTool(
	database: Database,
	authorizationHeader: string | string[] | undefined,
	input: unknown,
) {
	const rawToken = parseBearerToken(authorizationHeader);
	if (!rawToken) throw new HttpInputError("缺少本次 Run 的短期访问令牌", 401);
	const claims = verifyRunToken(rawToken);
	if (!claims) throw new HttpInputError("Run 短期令牌无效或已过期", 401);
	const call = mcpToolCallSchema.parse(input);
	const dispatched = await dispatchControlledMcpTool(database, {
		runId: claims.runId,
		taskId: claims.taskId,
		runnerId: claims.runnerId,
		toolCallId: call.toolCallId ?? randomUUID(),
		toolName: call.tool,
		arguments: call.arguments,
	});
	return {
		organizationId: claims.organizationId,
		result: dispatched.result,
		replayed: dispatched.replayed,
	};
}
