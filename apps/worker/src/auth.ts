import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { promisify } from "node:util";
import type { Principal } from "@geo/authorization";
import { type Database, type OrganizationRole, readSecret } from "@geo/core";
import { z } from "zod";
import { loadActorPrincipal, loadPrincipal, type PrincipalRecord } from "./authorization/principal";
import { loginLimiter } from "./login-limiter";
import { type Paginated, type PaginationInput, paginated } from "./pagination";
import { HttpInputError } from "./utils";

export type Identity = {
	principal: Principal;
	authorizationRevision: string;
	id: string | null;
	email: string;
	displayName: string;
	role: OrganizationRole;
	homeOrganizationId: string;
	organizationId: string;
	organizationName: string;
	organizationSuspended: boolean;
	isSuperAdmin: boolean;
	localBypass: boolean;
	roles: Array<{ id: string; name: string }>;
	permissions: string[];
	allProjects: boolean;
	projectIds: string[];
};

export class AuthenticationError extends Error {}

const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

const scryptAsync = promisify(scrypt);
async function passwordHash(password: string): Promise<string> {
	const salt = randomBytes(16);
	const hash = (await scryptAsync(password, salt, 64)) as Buffer;
	return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

async function verifyPassword(password: string, encoded: string): Promise<boolean> {
	const [algorithm, saltValue, hashValue] = encoded.split("$");
	if (algorithm !== "scrypt" || !saltValue || !hashValue) return false;
	const expected = Buffer.from(hashValue, "base64");
	const actual = (await scryptAsync(password, Buffer.from(saltValue, "base64"), expected.length)) as Buffer;
	return timingSafeEqual(actual, expected);
}

function safeTokenMatch(candidate: string, expected: string): boolean {
	const a = createHash("sha256").update(candidate).digest();
	const b = createHash("sha256").update(expected).digest();
	return timingSafeEqual(a, b);
}

function cookieValue(request: IncomingMessage, name: string): string | null {
	const cookies = request.headers.cookie?.split(";") ?? [];
	for (const cookie of cookies) {
		const [key, ...value] = cookie.trim().split("=");
		if (key === name) return decodeURIComponent(value.join("="));
	}
	return null;
}

function sessionToken(request: IncomingMessage): string | null {
	const authorization = request.headers.authorization;
	if (authorization?.startsWith("Bearer ")) return authorization.slice("Bearer ".length).trim() || null;
	return cookieValue(request, "geo_session");
}

export async function ensureBootstrapAdmin(database: Database): Promise<void> {
	const superAdmin = (await database.query("SELECT id FROM users WHERE is_super_admin=true LIMIT 1")).rows[0];
	if (superAdmin) return;
	const count =
		(await database.query<{ count: number }>("SELECT count(*)::int AS count FROM users")).rows[0]?.count ?? 0;
	const password = await readSecret("admin_password");
	if (!password) {
		if (process.env.NODE_ENV === "production" && count === 0)
			throw new Error("生产环境必须通过 GEO_ADMIN_PASSWORD 或 GEO_ADMIN_PASSWORD_FILE 初始化管理员");
		return;
	}
	if (password.length < 12) throw new Error("GEO_ADMIN_PASSWORD 至少需要 12 位");
	const email = process.env.GEO_ADMIN_EMAIL?.trim().toLowerCase() || "admin@geo.local";
	const existing = (
		await database.query<{ id: string }>(
			"SELECT id FROM users WHERE organization_id='default' AND lower(email)=lower($1) LIMIT 1",
			[email],
		)
	).rows[0];
	if (existing)
		await database.query(
			"UPDATE users SET role='admin',is_super_admin=true,password_hash=$2,disabled_at=NULL,updated_at=now() WHERE id=$1",
			[existing.id, await passwordHash(password)],
		);
	else
		await database.query(
			`INSERT INTO users (id,organization_id,email,display_name,role,is_super_admin,password_hash)
			 VALUES ($1,'default',$2,'工作区管理员','admin',true,$3)`,
			[randomUUID(), email, await passwordHash(password)],
		);
}

function identityFromPrincipal(p: PrincipalRecord): Identity {
	return {
		id: p.userId,
		email: p.email,
		displayName: p.displayName,
		role: p.legacyRole as OrganizationRole,
		homeOrganizationId: p.homeOrganizationId,
		organizationId: p.organizationId,
		organizationName: p.organizationName,
		organizationSuspended: p.organizationSuspended,
		isSuperAdmin: p.systemAdmin,
		localBypass: false,
		roles: p.roles,
		permissions: p.permissions,
		allProjects: p.projects.all,
		projectIds: p.projects.ids,
		principal: p,
		authorizationRevision: p.revision,
	};
}

async function authenticateConfiguredApiToken(database: Database, token: string): Promise<Identity | null> {
	const configuredToken = process.env.GEO_API_TOKEN?.trim() ?? "";
	if (configuredToken.length < 16 || !safeTokenMatch(token, configuredToken)) return null;
	const adminRow = (
		await database.query<{ id: string }>(
			`SELECT id FROM users WHERE organization_id='default' AND disabled_at IS NULL AND (is_super_admin=true OR role='admin')
			 ORDER BY is_super_admin DESC, created_at ASC LIMIT 1`,
		)
	).rows[0];
	if (adminRow) {
		const principal = await loadPrincipal(database, { userId: adminRow.id, organizationId: "default" });
		if (principal?.active) return identityFromPrincipal(principal);
		return null;
	}
	const org = (
		await database.query<{ name: string; authz_version: number }>(
			"SELECT name,authz_version FROM organizations WHERE id='default'",
		)
	).rows[0];
	const keys = (
		await database.query<{ key: string }>("SELECT key FROM permissions WHERE enabled=true ORDER BY key")
	).rows.map((r) => r.key);
	const principal: Principal = {
		actor: { kind: "local" },
		userId: null,
		organizationId: "default",
		homeOrganizationId: "default",
		active: true,
		organizationSuspended: false,
		systemAdmin: true,
		permissions: keys,
		configuredPermissions: keys,
		roles: [{ id: "workspace-admin", name: "MCP 令牌管理员" }],
		projects: { all: true, ids: [] },
		revision: `token:${org?.authz_version ?? 1}`,
		credentialVersion: 0,
	};
	return {
		id: null,
		email: "mcp@geo.local",
		displayName: "MCP 接入令牌",
		role: "admin",
		homeOrganizationId: "default",
		organizationId: "default",
		organizationName: org?.name ?? "默认工作区",
		organizationSuspended: false,
		isSuperAdmin: true,
		localBypass: true,
		roles: principal.roles,
		permissions: principal.permissions,
		allProjects: true,
		projectIds: [],
		principal,
		authorizationRevision: principal.revision,
	};
}

export async function authenticateRequest(database: Database, request: IncomingMessage): Promise<Identity | null> {
	const token = sessionToken(request);
	if (token) {
		const principal = await loadPrincipal(database, { tokenHash: hashToken(token) });
		if (principal?.active) return identityFromPrincipal(principal);
		const apiTokenIdentity = await authenticateConfiguredApiToken(database, token);
		if (apiTokenIdentity) return apiTokenIdentity;
		return null;
	}
	if (process.env.NODE_ENV !== "production") {
		const orgId = "default";
		const principal = await loadActorPrincipal(database, { kind: "local" }, orgId);
		if (principal) {
			const org = (await database.query<{ name: string }>("SELECT name FROM organizations WHERE id=$1", [orgId]))
				.rows[0];
			return {
				id: null,
				email: "local@geo",
				displayName: "本机管理员",
				role: "admin",
				homeOrganizationId: orgId,
				organizationId: orgId,
				organizationName: org?.name ?? "默认工作区",
				organizationSuspended: false,
				isSuperAdmin: true,
				localBypass: true,
				roles: principal.roles,
				permissions: principal.permissions,
				allProjects: true,
				projectIds: [],
				principal,
				authorizationRevision: principal.revision,
			};
		}
	}
	return null;
}

export async function login(
	database: Database,
	response: ServerResponse,
	input: unknown,
	address = "local",
): Promise<{ user: Identity; sessionToken: string }> {
	const data = z
		.object({
			email: z.string().trim().email(),
			password: z.string().min(1).max(1024),
		})
		.parse(input);
	loginLimiter.check(data.email, address);
	const candidate = (
		await database.query<{ id: string; organization_id: string; password_hash: string; is_super_admin: boolean }>(
			`SELECT id,organization_id,password_hash,is_super_admin FROM users
  WHERE lower(email)=lower($1) AND disabled_at IS NULL AND (is_super_admin=true OR role='admin')
  ORDER BY is_super_admin DESC,created_at LIMIT 1`,
			[data.email],
		)
	).rows[0];
	if (!candidate || !(await verifyPassword(data.password, candidate.password_hash)))
		throw new AuthenticationError("邮箱或密码错误");
	const token = randomBytes(32).toString("base64url");
	const user = await database.transaction(async (tx) => {
		const current = (
			await tx.query<{ id: string; password_hash: string; credential_version: number; is_super_admin: boolean }>(
				"SELECT id,password_hash,credential_version,is_super_admin FROM users WHERE id=$1 AND disabled_at IS NULL AND (is_super_admin=true OR role='admin') FOR UPDATE",
				[candidate.id],
			)
		).rows[0];
		if (!current || current.password_hash !== candidate.password_hash)
			throw new AuthenticationError("密码或账号状态已变化，请重新登录");
		await tx.query("INSERT INTO sessions(id,user_id,token_hash,expires_at,credential_version) VALUES($1,$2,$3,$4,$5)", [
			randomUUID(),
			current.id,
			hashToken(token),
			new Date(Date.now() + 7 * 86400000).toISOString(),
			current.credential_version,
		]);
		const principal = await loadPrincipal(tx, { userId: current.id, tokenHash: hashToken(token) });
		if (!principal?.active) throw new AuthenticationError("会话创建失败");
		return identityFromPrincipal(principal);
	});
	response.setHeader("set-cookie", [
		`geo_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${7 * 86400}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
		`geo_organization=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
	]);
	return { user, sessionToken: token };
}

export async function logout(database: Database, request: IncomingMessage, response: ServerResponse): Promise<void> {
	const token = sessionToken(request);
	if (token)
		await database.query("UPDATE sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE token_hash=$1", [
			hashToken(token),
		]);
	response.setHeader("set-cookie", [
		`geo_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
		`geo_organization=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
	]);
}

export async function listAuditLogs(
	database: Database,
	organizationId: string,
	input: PaginationInput,
): Promise<Paginated<Record<string, unknown>>> {
	const search = input.search ? `%${input.search}%` : null;
	const total = Number(
		(
			await database.query<{ count: number }>(
				`SELECT count(*)::int AS count FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id
				 WHERE a.organization_id=$1 AND ($2::text IS NULL OR a.action ILIKE $2 OR u.email ILIKE $2)`,
				[organizationId, search],
			)
		).rows[0]?.count ?? 0,
	);
	const rows = (
		await database.query<Record<string, unknown>>(
			`SELECT a.id,a.action,a.target_type,a.target_id,a.metadata,a.created_at,u.email AS actor_email
			 FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id
			 WHERE a.organization_id=$1 AND ($2::text IS NULL OR a.action ILIKE $2 OR u.email ILIKE $2)
			 ORDER BY a.created_at DESC LIMIT $3 OFFSET $4`,
			[organizationId, search, input.pageSize, input.offset],
		)
	).rows;
	return paginated(rows, total, input);
}

export async function changeOwnPassword(
	database: Database,
	request: IncomingMessage,
	identity: Identity,
	input: unknown,
): Promise<void> {
	if (!identity.id) throw new HttpInputError("本机免登录模式未启用密码账号", 400);
	const userId = identity.id;
	loginLimiter.check(`password-change:${userId}`, `authenticated:${userId}`);
	const data = z
		.object({ currentPassword: z.string().min(1).max(1024), newPassword: z.string().min(12).max(1024) })
		.parse(input);
	const nextHash = await passwordHash(data.newPassword),
		token = sessionToken(request);
	await database.transaction(async (tx) => {
		const row = (
			await tx.query<{ password_hash: string }>(
				"SELECT password_hash FROM users WHERE id=$1 AND disabled_at IS NULL FOR UPDATE",
				[identity.id],
			)
		).rows[0];
		if (!token || !(await loadPrincipal(tx, { userId, tokenHash: hashToken(token) })))
			throw new AuthenticationError("当前会话已失效，请重新登录");
		if (!row || !(await verifyPassword(data.currentPassword, row.password_hash)))
			throw new HttpInputError("当前密码不正确", 400);
		await tx.query("UPDATE users SET password_hash=$2,updated_at=now() WHERE id=$1", [identity.id, nextHash]);
		await tx.query("UPDATE sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=$1 AND token_hash<>$2", [
			identity.id,
			token ? hashToken(token) : "",
		]);
		await tx.query(
			"UPDATE sessions SET credential_version=(SELECT credential_version FROM users WHERE id=$1) WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL",
			[userId, token ? hashToken(token) : ""],
		);
		await tx.query(
			`INSERT INTO audit_logs(id,organization_id,actor_user_id,action,target_type,target_id,metadata)
			 VALUES($1,$2,$3,'admin.password_changed','user',$4,'{}'::jsonb)`,
			[randomUUID(), identity.homeOrganizationId, userId, userId],
		);
	});
}

export async function auditRequest(
	database: Database,
	identity: Identity,
	method: string,
	path: string,
): Promise<void> {
	if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
	await database.query(
		`INSERT INTO audit_logs (id,organization_id,actor_user_id,action,target_type,target_id,metadata)
		 VALUES ($1,$2,$3,$4,'http_route',NULL,$5::jsonb)`,
		[randomUUID(), identity.organizationId, identity.id, `${method.toLowerCase()}.request`, JSON.stringify({ path })],
	);
}
