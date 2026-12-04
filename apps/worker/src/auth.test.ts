import type { IncomingMessage, ServerResponse } from "node:http";
import { migrateDatabase, openMemoryDatabase } from "@geo/core";
import { describe, expect, it } from "vitest";
import { authenticateRequest, ensureBootstrapAdmin, login } from "./auth";
import { authorizeRequest } from "./authorization";

describe("单管理员鉴权与 MCP 令牌", () => {
	it("初始化单管理员、支持 Cookie/Bearer/GEO_API_TOKEN 认证，并拒绝旧 RBAC 与成员路由", async () => {
		const database = openMemoryDatabase();
		const previousPassword = process.env.GEO_ADMIN_PASSWORD;
		const previousEmail = process.env.GEO_ADMIN_EMAIL;
		const previousApiToken = process.env.GEO_API_TOKEN;
		process.env.GEO_ADMIN_PASSWORD = "a-strong-admin-password";
		process.env.GEO_ADMIN_EMAIL = "admin@example.com";
		process.env.GEO_API_TOKEN = "geo-mcp-secret-token-0123456789";
		try {
			await migrateDatabase(database);
			await ensureBootstrapAdmin(database);
			let cookie = "";
			const response = {
				setHeader: (_name: string, value: string | string[]) => {
					const session = (Array.isArray(value) ? value : [value]).find((item) => item.startsWith("geo_session="));
					cookie = session?.split(";")[0] ?? "";
				},
			} as unknown as ServerResponse;

			const loginResult = await login(database, response, {
				email: "admin@example.com",
				password: "a-strong-admin-password",
			});
			const identity = await authenticateRequest(database, { headers: { cookie } } as IncomingMessage);
			const admin = loginResult.user;
			expect(identity?.email).toBe(admin.email);
			expect(identity?.isSuperAdmin).toBe(true);
			expect(identity?.organizationId).toBe("default");
			expect(identity?.permissions).not.toContain("rbac.manage");
			expect(identity?.permissions).not.toContain("page.rbac");
			expect(identity?.permissions).not.toContain("members.manage");
			expect(identity?.permissions).not.toContain("page.members");
			expect(identity?.permissions).not.toContain("organization.manage");

			// Bearer GEO_API_TOKEN authenticates local/remote MCP client cleanly.
			const tokenIdentity = await authenticateRequest(database, {
				headers: { authorization: "Bearer geo-mcp-secret-token-0123456789" },
			} as IncomingMessage);
			expect(tokenIdentity?.isSuperAdmin).toBe(true);
			expect(tokenIdentity?.email).toBe(admin.email);

			// Invalid bearer token is rejected.
			const badToken = await authenticateRequest(database, {
				headers: { authorization: "Bearer wrong-token-value-123456" },
			} as IncomingMessage);
			expect(badToken).toBeNull();

			// Removed RBAC & members routes are denied by default.
			for (const [method, path] of [
				["GET", "/api/rbac/roles"],
				["GET", "/api/rbac/catalog"],
				["GET", "/api/rbac/configuration/policies"],
				["GET", "/api/users"],
				["POST", "/api/users"],
			] as const) {
				await expect(authorizeRequest(database, identity!.principal, method, path)).rejects.toMatchObject({
					status: 403,
				});
			}

			// New MCP info & P4-P5 direct endpoints are registered and authorized.
			await authorizeRequest(database, identity!.principal, "GET", "/api/mcp/info");
			await authorizeRequest(database, identity!.principal, "POST", "/api/agent-platform/browser-captures");
			await authorizeRequest(database, identity!.principal, "POST", "/api/agent-platform/comments/ingest");
		} finally {
			if (previousPassword === undefined) delete process.env.GEO_ADMIN_PASSWORD;
			else process.env.GEO_ADMIN_PASSWORD = previousPassword;
			if (previousEmail === undefined) delete process.env.GEO_ADMIN_EMAIL;
			else process.env.GEO_ADMIN_EMAIL = previousEmail;
			if (previousApiToken === undefined) delete process.env.GEO_API_TOKEN;
			else process.env.GEO_API_TOKEN = previousApiToken;
			await database.close();
		}
	});
});
