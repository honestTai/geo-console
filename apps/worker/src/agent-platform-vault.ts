import { randomUUID } from "node:crypto";
import type { ExecutionActor, Principal } from "@geo/authorization";
import {
	addKbSchemaVersion,
	type Database,
	exportKbVaultMirrorSnapshot,
	getKbNoteWithGraph,
	getLatestKbSchema,
	type KbLayer,
	type KbNoteStatus,
	type KbNoteType,
	proposeKbNoteRevision,
	reviewKbNoteRevision,
	rollbackKbNote,
	searchKbNotes,
} from "@geo/core";
import { z } from "zod";
import { requireAuthenticatedRunner } from "./agent-platform-service";
import { AccessDeniedError, principalForIdentity, withAuthorizedAction } from "./authorization";
import { type Paginated, type PaginationInput, paginated } from "./pagination";
import { assertProjectAccess } from "./project-state";
import { HttpInputError } from "./utils";

const kbNoteTypeSchema = z.enum([
	"customer_fact",
	"product",
	"case",
	"faq",
	"decision",
	"answered_question",
	"entity",
	"topic",
	"index",
	"raw_source",
]);

const kbSourceSchema = z.strictObject({
	kind: z.enum(["evidence", "url", "raw_note", "legacy_asset"]),
	refId: z.string().trim().min(1).max(160).optional(),
	url: z.string().trim().min(1).max(1000).optional(),
	note: z.string().trim().max(500).default(""),
});

const proposeVaultNoteSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).nullable().optional(),
	slug: z.string().trim().min(1).max(200).optional(),
	layer: z.enum(["raw", "wiki"]).optional(),
	noteType: kbNoteTypeSchema,
	title: z.string().trim().min(1).max(240),
	contentMarkdown: z.string().trim().min(1).max(120_000),
	frontmatter: z.record(z.string(), z.unknown()).optional(),
	tags: z.array(z.string().trim().min(1).max(60)).max(32).optional(),
	sources: z.array(kbSourceSchema).max(32).default([]),
	links: z.array(z.string().trim().min(1).max(200)).max(64).default([]),
	validUntil: z
		.union([z.literal(""), z.iso.datetime({ offset: true })])
		.nullable()
		.optional()
		.transform((v) => v || null),
	parentRevision: z.int().positive().nullable().optional(),
	usableForPublic: z.boolean().default(false),
});

const reviewVaultNoteSchema = z.strictObject({
	revision: z.int().positive(),
	decision: z.enum(["approve_public", "approve_internal", "reject", "withdraw", "archive"]),
	note: z.string().trim().max(2000).default(""),
});

const rollbackVaultNoteSchema = z.strictObject({
	targetRevision: z.int().positive(),
	note: z.string().trim().max(2000).optional(),
});

const schemaVersionInputSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).nullable().optional(),
	directories: z.array(z.string().trim().min(1).max(80)).max(32).default(["raw", "facts", "faq", "index"]),
	namingRules: z.string().trim().max(2000).default(""),
	templates: z.record(z.string(), z.string().max(4000)).default({}),
	linkRules: z.string().trim().max(2000).default(""),
	qualityRules: z.string().trim().max(2000).default(""),
});

async function writeVaultAudit(
	tx: Pick<Database, "query">,
	organizationId: string,
	actorUserId: string | null,
	action: string,
	targetId: string,
	metadata: Record<string, unknown>,
): Promise<void> {
	await tx.query(
		`INSERT INTO audit_logs (id,organization_id,actor_user_id,action,target_type,target_id,metadata)
		 VALUES ($1,$2,$3,$4,'kb_note',$5,$6::jsonb)`,
		[randomUUID(), organizationId, actorUserId, action, targetId, JSON.stringify(metadata)],
	);
}

function assertPrincipalProjectScope(principal: Principal, projectId: string): void {
	if (!principal.systemAdmin && !principal.projects.all && !principal.projects.ids.includes(projectId)) {
		throw new AccessDeniedError("资源不存在", {
			allowed: false,
			reason: "wrong_project",
			policyId: null,
			revision: principal.revision,
		});
	}
}

async function assertProjectInOrg(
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
	assertPrincipalProjectScope(principal, projectId);
	await assertProjectAccess(db, projectId, writable);
}

function translateVaultError(error: unknown): never {
	if (error instanceof HttpInputError || error instanceof AccessDeniedError) throw error;
	const code = error instanceof Error ? error.message : String(error);
	if (code === "kb_invalid_slug")
		throw new HttpInputError("笔记路径标识格式不合法（请使用不含下划线前缀的相对路径）", 400);
	if (code === "kb_sources_required") throw new HttpInputError("非索引类笔记必须至少提供一条有效来源出处", 400);
	if (code === "kb_invalid_source_url") throw new HttpInputError("来源网址必须是无凭据的 HTTP/HTTPS 链接", 400);
	if (code === "kb_revision_expired") throw new HttpInputError("资料有效期已过，请更新有效期后再提交或批准", 409);
	if (code === "kb_raw_note_immutable") throw new HttpInputError("原始层（raw）笔记只允许追加，禁止修改或撤回", 409);
	if (code === "kb_raw_not_public") throw new HttpInputError("原始层笔记不可直接标记为对外公开事实", 400);
	if (code === "kb_note_archived") throw new HttpInputError("已归档笔记禁止继续修改", 409);
	if (code === "kb_parent_revision_conflict") {
		throw new HttpInputError("父修订号与服务端当前最新版本不一致，请刷新后基于最新版本提交", 409);
	}
	if (code === "kb_note_not_found" || code === "kb_revision_not_found") {
		throw new HttpInputError("知识库笔记或目标修订不存在", 404);
	}
	if (/duplicate key|unique constraint/i.test(code)) {
		throw new HttpInputError("同一范围内已存在相同路径（slug）的笔记", 409);
	}
	throw error;
}

export async function listPlatformVaultNotes(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	pagination: PaginationInput,
	filters?: {
		projectId?: string | null;
		layer?: string | null;
		noteType?: string | null;
		status?: string | null;
		usableForPublicOnly?: boolean;
	},
): Promise<Paginated<Record<string, unknown>>> {
	const principal = await principalForIdentity(database, identity);
	if (filters?.projectId) await assertProjectInOrg(database, principal, filters.projectId, false);
	const allowedProjectIds = principal.systemAdmin || principal.projects.all ? null : principal.projects.ids;
	const layer = filters?.layer ? (z.enum(["raw", "wiki"]).parse(filters.layer) as KbLayer) : null;
	const noteType = filters?.noteType ? (kbNoteTypeSchema.parse(filters.noteType) as KbNoteType) : null;
	const status = filters?.status
		? (z.enum(["draft", "approved", "withdrawn", "archived"]).parse(filters.status) as KbNoteStatus)
		: null;

	const res = await searchKbNotes(database, {
		organizationId: principal.organizationId,
		allowedProjectIds,
		projectId: filters?.projectId ?? null,
		query: pagination.search ?? null,
		layer,
		noteType,
		status,
		usableForPublicOnly: Boolean(filters?.usableForPublicOnly),
		limit: pagination.pageSize,
		offset: pagination.offset,
	});
	return paginated(res.rows, res.total, pagination);
}

export async function getPlatformVaultNote(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	noteId: string,
) {
	const principal = await principalForIdentity(database, identity);
	const detail = await getKbNoteWithGraph(database, principal.organizationId, noteId);
	if (!detail) throw new HttpInputError("知识库笔记不存在", 404);
	if (detail.note.project_id) assertPrincipalProjectScope(principal, detail.note.project_id);
	return detail;
}

export async function savePlatformVaultNote(
	database: Database,
	organizationId: string,
	noteId: string | null,
	input: unknown,
	actor: ExecutionActor,
	options?: { viaMcpClient?: boolean },
) {
	const data = proposeVaultNoteSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.vault.manage",
			{ organizationId },
			async (tx, principal) => {
				let targetProjectId = data.projectId ?? null;
				if (noteId) {
					const existing = (
						await tx.query<{ project_id: string | null }>(
							"SELECT project_id FROM kb_notes WHERE id=$1 AND organization_id=$2",
							[noteId, organizationId],
						)
					).rows[0];
					if (!existing) throw new HttpInputError("知识库笔记不存在", 404);
					targetProjectId = existing.project_id;
				}
				if (targetProjectId) await assertProjectInOrg(tx, principal, targetProjectId, true);

				const viaMcpClient = Boolean(options?.viaMcpClient);
				const canDirectApprovePublic =
					!viaMcpClient && (principal.systemAdmin || principal.permissions.includes("agent_platform.vault.approve"));

				const out = await proposeKbNoteRevision(tx, {
					organizationId,
					projectId: targetProjectId,
					noteId,
					slug: data.slug,
					layer: data.layer,
					noteType: data.noteType,
					title: data.title,
					contentMarkdown: data.contentMarkdown,
					frontmatter: data.frontmatter,
					tags: data.tags,
					sources: data.sources,
					links: data.links,
					validUntil: data.validUntil ?? null,
					parentRevision: data.parentRevision ?? null,
					usableForPublic: data.usableForPublic,
					allowHumanDirectPublicApproval: canDirectApprovePublic,
					createGateOnPending: viaMcpClient,
					author: { kind: "user", id: principal.userId ?? (viaMcpClient ? "mcp-client" : "local") },
				});

				await writeVaultAudit(
					tx,
					organizationId,
					principal.userId,
					"agent_platform.vault_revision_proposed",
					out.noteId,
					{
						slug: out.slug,
						revision: out.revision,
						riskTier: out.riskTier,
						merged: out.merged,
						usableForPublic: out.usableForPublic,
					},
				);
				return out;
			},
		);
	} catch (error) {
		translateVaultError(error);
	}
}

export async function reviewPlatformVaultNote(
	database: Database,
	organizationId: string,
	noteId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = reviewVaultNoteSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.vault.approve",
			{ organizationId },
			async (tx, principal) => {
				if (!principal.userId && principal.actor.kind !== "local") {
					throw new AccessDeniedError("知识库审批与撤回必须由人工账号执行");
				}
				const existing = (
					await tx.query<{ project_id: string | null }>(
						"SELECT project_id FROM kb_notes WHERE id=$1 AND organization_id=$2",
						[noteId, organizationId],
					)
				).rows[0];
				if (!existing) throw new HttpInputError("知识库笔记不存在", 404);
				if (existing.project_id) await assertProjectInOrg(tx, principal, existing.project_id, true);

				const out = await reviewKbNoteRevision(tx, {
					organizationId,
					noteId,
					revision: data.revision,
					decision: data.decision,
					note: data.note,
					decidedByUserId: principal.userId,
				});
				await writeVaultAudit(tx, organizationId, principal.userId, `agent_platform.vault_${data.decision}`, noteId, {
					revision: data.revision,
					usableForPublic: out.usableForPublic,
					status: out.status,
				});
				return out;
			},
		);
	} catch (error) {
		translateVaultError(error);
	}
}

export async function rollbackPlatformVaultNote(
	database: Database,
	organizationId: string,
	noteId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = rollbackVaultNoteSchema.parse(input);
	try {
		return await withAuthorizedAction(
			database,
			actor,
			"agent_platform.vault.manage",
			{ organizationId },
			async (tx, principal) => {
				const existing = (
					await tx.query<{ project_id: string | null }>(
						"SELECT project_id FROM kb_notes WHERE id=$1 AND organization_id=$2",
						[noteId, organizationId],
					)
				).rows[0];
				if (!existing) throw new HttpInputError("知识库笔记不存在", 404);
				if (existing.project_id) await assertProjectInOrg(tx, principal, existing.project_id, true);

				const out = await rollbackKbNote(tx, {
					organizationId,
					noteId,
					targetRevision: data.targetRevision,
					actorUserId: principal.userId,
					note: data.note,
				});
				await writeVaultAudit(tx, organizationId, principal.userId, "agent_platform.vault_rolled_back", noteId, {
					targetRevision: data.targetRevision,
					newRevision: out.newRevision,
				});
				return out;
			},
		);
	} catch (error) {
		translateVaultError(error);
	}
}

export async function getPlatformVaultSchema(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	projectIdFilter?: string | null,
) {
	const principal = await principalForIdentity(database, identity);
	if (projectIdFilter) await assertProjectInOrg(database, principal, projectIdFilter, false);
	const current = await getLatestKbSchema(database, principal.organizationId, projectIdFilter ?? null);
	const versions = (
		await database.query<Record<string, unknown>>(
			`SELECT id,project_id,version,directories,naming_rules,templates,link_rules,quality_rules,created_by,created_at
			 FROM kb_schema_versions
			 WHERE organization_id=$1 AND COALESCE(project_id,'')=COALESCE($2,'')
			 ORDER BY version DESC LIMIT 20`,
			[principal.organizationId, projectIdFilter ?? null],
		)
	).rows;
	return { current, versions };
}

export async function addPlatformVaultSchema(
	database: Database,
	organizationId: string,
	input: unknown,
	actor: ExecutionActor,
) {
	const data = schemaVersionInputSchema.parse(input);
	return withAuthorizedAction(
		database,
		actor,
		"agent_platform.vault.schema",
		{ organizationId },
		async (tx, principal) => {
			if (!principal.userId && principal.actor.kind !== "local") {
				throw new AccessDeniedError("约定层 Schema 仅允许人工修改");
			}
			const projectId = data.projectId ?? null;
			if (projectId) await assertProjectInOrg(tx, principal, projectId, true);
			const out = await addKbSchemaVersion(tx, {
				organizationId,
				projectId,
				directories: data.directories,
				namingRules: data.namingRules,
				templates: data.templates,
				linkRules: data.linkRules,
				qualityRules: data.qualityRules,
				createdBy: principal.userId,
			});
			await writeVaultAudit(tx, organizationId, principal.userId, "agent_platform.vault_schema_updated", out.id, {
				projectId,
				version: out.version,
			});
			return out;
		},
	);
}

export async function exportPlatformVaultMirror(
	database: Database,
	identity: { id: string | null; localBypass?: boolean; organizationId: string; principal?: Principal },
	projectIdFilter?: string | null,
) {
	const principal = await principalForIdentity(database, identity);
	if (projectIdFilter) await assertProjectInOrg(database, principal, projectIdFilter, false);
	if (!projectIdFilter && !principal.systemAdmin && !principal.projects.all) {
		// User without all-project scope can still export org-wide (project_id IS NULL) vault notes.
	}
	return exportKbVaultMirrorSnapshot(database, {
		organizationId: principal.organizationId,
		projectId: projectIdFilter ?? null,
	});
}

export async function exportRunnerVaultMirror(
	database: Database,
	authorizationHeader: string | string[] | undefined,
	projectIdFilter?: string | null,
) {
	const runner = await requireAuthenticatedRunner(database, authorizationHeader);
	if (projectIdFilter) {
		const proj = (
			await database.query<{ id: string }>(
				"SELECT id FROM projects WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL",
				[projectIdFilter, runner.organizationId],
			)
		).rows[0];
		if (!proj) throw new HttpInputError("目标客户项目不存在或不属于当前机构", 404);
	}
	const snapshot = await exportKbVaultMirrorSnapshot(database, {
		organizationId: runner.organizationId,
		projectId: projectIdFilter ?? null,
	});
	return { organizationId: runner.organizationId, snapshot };
}
