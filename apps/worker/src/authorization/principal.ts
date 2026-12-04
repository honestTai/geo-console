import type { ExecutionActor, Principal } from "@geo/authorization";
import type { Database } from "@geo/core";

export type PrincipalRecord = Principal & {
	email: string;
	displayName: string;
	legacyRole: string;
	organizationName: string;
	homeOrganizationName: string;
};

type SnapshotRow = {
	id: string;
	email: string;
	display_name: string;
	role: string;
	organization_id: string;
	home_name: string;
	active_id: string;
	active_name: string;
	disabled_at: string | null;
	suspended_at: string | null;
	is_super_admin: boolean;
	authz_version: number;
	organization_version: number;
	credential_version: number;
	permissions: string[];
};

/**
 * 单管理员模式快照查询：去除多角色 / role_permissions / user_roles 连接。
 * 仅允许活跃的单工作区管理员（is_super_admin=true 或 role='admin'）获得有效主体；
 * 业务数据的客户级隔离继续由资源解析器与项目生命周期锁按 project_id 严格执行。
 */
const principalSnapshotSql = `SELECT u.id,u.email,u.display_name,u.role,u.organization_id,h.name AS home_name,
	 h.id AS active_id,h.name AS active_name,u.disabled_at,NULL::timestamptz AS suspended_at,u.is_super_admin,u.authz_version,h.authz_version AS organization_version,u.credential_version,
	 COALESCE((SELECT jsonb_agg(p.key ORDER BY p.key) FROM permissions p WHERE p.enabled=true AND (u.is_super_admin OR u.role='admin')),'[]') AS permissions
	 FROM users u JOIN organizations h ON h.id=u.organization_id
	 WHERE ($1::text[] IS NULL OR u.id=ANY($1::text[])) AND ($2::text IS NULL OR EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=u.id
	  AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.credential_version=u.credential_version))`;

function principalFromRow(row: SnapshotRow): PrincipalRecord {
	const isAdmin = row.is_super_admin || row.role === "admin";
	const active = row.disabled_at === null && isAdmin;
	return {
		actor: { kind: "user", userId: row.id },
		userId: row.id,
		organizationId: row.active_id,
		homeOrganizationId: row.organization_id,
		active,
		organizationSuspended: row.suspended_at !== null,
		systemAdmin: active,
		permissions: active ? row.permissions : [],
		configuredPermissions: active ? row.permissions : [],
		roles: active ? [{ id: "workspace-admin", name: "工作区管理员" }] : [],
		projects: { all: active, ids: [] },
		revision: `${row.authz_version}:${row.organization_version}`,
		credentialVersion: row.credential_version,
		email: row.email,
		displayName: row.display_name,
		legacyRole: row.role,
		organizationName: row.active_name,
		homeOrganizationName: row.home_name,
	};
}

/** One SQL statement = one MVCC snapshot. */
export async function loadPrincipal(
	database: Database,
	input: { userId?: string; tokenHash?: string; organizationId?: string },
): Promise<PrincipalRecord | null> {
	if (!input.userId && !input.tokenHash) throw new Error("loadPrincipal requires a user or session identifier");
	const row = (
		await database.query<SnapshotRow>(principalSnapshotSql, [
			input.userId ? [input.userId] : null,
			input.tokenHash ?? null,
		])
	).rows[0];
	return row ? principalFromRow(row) : null;
}

const servicePermissions: Record<"report-scheduler", string[]> = {
	"report-scheduler": ["page.report", "page.evidence", "report.generate"],
};

export async function loadActorPrincipal(
	database: Database,
	actor: ExecutionActor,
	organizationId: string,
): Promise<Principal | null> {
	if (actor.kind === "user") return loadPrincipal(database, { userId: actor.userId, organizationId });
	if (actor.kind === "unassigned") return null;
	const org = (
		await database.query<{ id: string; suspended_at: string | null; authz_version: number }>(
			"SELECT id,suspended_at,authz_version FROM organizations WHERE id=$1",
			[organizationId],
		)
	).rows[0];
	if (!org) return null;
	if (actor.kind === "local") {
		if (process.env.NODE_ENV === "production" || (await database.query("SELECT id FROM users LIMIT 1")).rows.length)
			return null;
		const keys = (
			await database.query<{ key: string }>("SELECT key FROM permissions WHERE enabled=true ORDER BY key")
		).rows.map((r) => r.key);
		return {
			actor,
			userId: null,
			organizationId,
			homeOrganizationId: organizationId,
			active: true,
			organizationSuspended: Boolean(org.suspended_at),
			systemAdmin: true,
			permissions: keys,
			configuredPermissions: keys,
			roles: [{ id: "local-admin", name: "本机管理员" }],
			projects: { all: true, ids: [] },
			revision: `local:${org.authz_version}`,
			credentialVersion: 0,
		};
	}
	const allowed = servicePermissions[actor.serviceId];
	if (!allowed) return null;
	const keys = (
		await database.query<{ key: string }>(
			"SELECT p.key FROM permissions p WHERE p.enabled=true AND p.system_only=false AND p.key=ANY($1::text[])",
			[allowed],
		)
	).rows.map((r) => r.key);
	return {
		actor,
		userId: null,
		organizationId,
		homeOrganizationId: organizationId,
		active: true,
		organizationSuspended: Boolean(org.suspended_at),
		systemAdmin: false,
		permissions: keys,
		configuredPermissions: keys,
		roles: [],
		projects: { all: true, ids: [] },
		revision: `service:${org.authz_version}`,
		credentialVersion: 0,
	};
}

export function actorFromIdentity(identity: { id: string | null; localBypass?: boolean }): ExecutionActor {
	if (identity.id) return { kind: "user", userId: identity.id };
	if (identity.localBypass) return { kind: "local" };
	return { kind: "unassigned" };
}
