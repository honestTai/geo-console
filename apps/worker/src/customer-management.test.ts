import { migrateDatabase, openMemoryDatabase } from "@geo/core";
import { describe, expect, it } from "vitest";
import { findHttpPolicy } from "./authorization/policies";
import { createProject, listProjects } from "./service";

describe("single-workspace customer directory & isolation", () => {
	it("retains project policies while removing multi-tenant, RBAC and member routes", async () => {
		const db = openMemoryDatabase();
		try {
			await migrateDatabase(db);
			await migrateDatabase(db);
			expect(await findHttpPolicy(db, "GET", "/api/projects")).not.toBeNull();
			expect(await findHttpPolicy(db, "POST", "/api/projects")).not.toBeNull();
			expect(await findHttpPolicy(db, "GET", "/api/mcp/info")).not.toBeNull();
			for (const [method, path] of [
				["GET", "/api/organizations"],
				["GET", "/api/rbac/roles"],
				["GET", "/api/rbac/catalog"],
				["GET", "/api/users"],
			]) {
				expect(await findHttpPolicy(db, method, path)).toBeNull();
			}
		} finally {
			await db.close();
		}
	}, 20000);

	it("lists only the current workspace and isolates projects by scope and search", async () => {
		const db = openMemoryDatabase();
		try {
			await migrateDatabase(db);
			await db.query("INSERT INTO organizations(id,name) VALUES('other','测试其他机构')");
			const input = {
				name: "测试客户甲",
				region: "测试地区",
				language: "zh-CN",
				industry: "测试行业",
				businessFocus: "测试业务资料",
			};
			const first = await createProject(db, input);
			const second = await createProject(db, { ...input, name: "测试客户乙", websiteUrl: "https://example.com" });
			const foreign = await createProject(db, { ...input, name: "其他机构客户" }, "other");
			const page = { page: 1, pageSize: 20, offset: 0, search: null };
			const limited = await listProjects(db, "default", page, {
				allProjects: false,
				projectIds: [first.id, foreign.id],
			});
			expect(limited.total).toBe(1);
			expect(limited.items).toEqual([
				expect.objectContaining({
					id: first.id,
					website_url: null,
					business_focus: input.businessFocus,
					batch_count: 0,
				}),
			]);
			const search = await listProjects(
				db,
				"default",
				{ ...page, search: "example.com" },
				{ allProjects: true, projectIds: [] },
			);
			expect(search.items.map((row) => row.id)).toEqual([second.id]);
			expect((await listProjects(db, "default", page, { allProjects: false, projectIds: [] })).total).toBe(0);
			expect(
				await listProjects(db, "default", { ...page, pageSize: 1 }, { allProjects: true, projectIds: [] }),
			).toMatchObject({ total: 2, totalPages: 2 });
		} finally {
			await db.close();
		}
	}, 20000);
});
