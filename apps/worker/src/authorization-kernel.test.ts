import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { type Database, migrateDatabase, openMemoryDatabase } from "@geo/core";
import { describe, expect, it, vi } from "vitest";
import { approveAgentRun } from "./agent";
import { runOneAgentJob } from "./agent-jobs";
import { authenticateRequest } from "./auth";
import { authorizeAction, authorizeArtifact, authorizeRequest, loadPrincipal } from "./authorization";
import { authorizeDraftExecution, authorizeWorkbenchTool, parseActor } from "./authorization/execution";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");

async function fixture() {
	const db = openMemoryDatabase();
	await migrateDatabase(db);
	await db.query(
		"INSERT INTO users(id,email,display_name,role,password_hash,is_super_admin) VALUES('admin','admin@test.invalid','工作区管理员','admin','test-only',true)",
	);
	await db.query(
		"INSERT INTO projects(id,name,website_url,domain,region,language,status) VALUES('A','甲','https://a.example','a.example','CN','zh-CN','active'),('B','乙','https://b.example','b.example','CN','zh-CN','active')",
	);
	return { db, adminId: "admin" };
}

describe("single-admin authorization & client isolation kernel", () => {
	it("loads admin principal in one SQL statement without role-table joins and rejects legacy non-admin rows", async () => {
		const { db, adminId } = await fixture();
		try {
			await db.query(
				"INSERT INTO users(id,email,display_name,role,password_hash,is_super_admin) VALUES('legacy-member','m@test.invalid','旧成员','viewer','test-only',false)",
			);
			const query = vi.fn(db.query.bind(db));
			const wrapped = { ...db, query } as Database;
			const principal = await loadPrincipal(wrapped, { userId: adminId, organizationId: "other" });
			expect(query).toHaveBeenCalledTimes(1);
			expect(principal?.active).toBe(true);
			expect(principal?.organizationId).toBe("default");
			expect(principal?.systemAdmin).toBe(true);

			const legacy = await loadPrincipal(db, { userId: "legacy-member" });
			expect(legacy?.active).toBe(false);
			await expect(authorizeRequest(db, legacy!, "GET", "/api/projects/A")).rejects.toMatchObject({ status: 403 });
		} finally {
			await db.close();
		}
	});

	it("rejects unregistered routes, missing/deleted projects, and archived project writes", async () => {
		const { db, adminId } = await fixture();
		try {
			const principal = (await loadPrincipal(db, { userId: adminId }))!;
			await authorizeRequest(db, principal, "GET", "/api/projects/A");
			await expect(authorizeRequest(db, principal, "GET", "/api/projects/missing")).rejects.toMatchObject({
				status: 404,
			});
			await expect(authorizeRequest(db, principal, "GET", "/api/unregistered/path")).rejects.toMatchObject({
				status: 403,
			});

			await db.query("UPDATE projects SET status='archived', archived_at=now() WHERE id='A'");
			await authorizeRequest(db, principal, "GET", "/api/projects/A");
			await expect(authorizeRequest(db, principal, "POST", "/api/projects/A/analyze")).rejects.toMatchObject({
				status: 409,
			});

			await db.query("UPDATE projects SET deleted_at=now() WHERE id='B'");
			await expect(authorizeRequest(db, principal, "GET", "/api/projects/B")).rejects.toMatchObject({ status: 404 });
		} finally {
			await db.close();
		}
	});

	it("artifact authorization enforces project existence and blocks deleted customer artifacts", async () => {
		const { db, adminId } = await fixture();
		try {
			await db.query(
				"INSERT INTO website_snapshots(id,project_id,url,domain,content_text,structured_data,content_hash,artifact_key,fetched_at) VALUES('e','A','https://a.example','a.example','evidence','[]',$1,'evidence/a.json',now())",
				["a".repeat(64)],
			);
			const principal = (await loadPrincipal(db, { userId: adminId }))!;
			await authorizeArtifact(db, principal, "evidence/a.json");
			await db.query("UPDATE projects SET deleted_at=now() WHERE id='A'");
			await expect(authorizeArtifact(db, principal, "evidence/a.json")).rejects.toMatchObject({ status: 404 });
		} finally {
			await db.close();
		}
	});

	it("credential-version mismatch invalidates a token even without session deletion", async () => {
		const { db, adminId } = await fixture();
		try {
			await db.query(
				"INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES('s',$1,$2,now()+interval '1 hour')",
				[adminId, hash("token")],
			);
			expect((await loadPrincipal(db, { tokenHash: hash("token") }))?.userId).toBe(adminId);
			await db.query("UPDATE users SET password_hash='changed-test-hash' WHERE id=$1", [adminId]);
			expect(await loadPrincipal(db, { tokenHash: hash("token") })).toBeNull();
			expect(await authenticateRequest(db, { headers: { cookie: "geo_session=token" } } as IncomingMessage)).toBeNull();
		} finally {
			await db.close();
		}
	});

	it("cancelled sessions and disabled admin stop derived drafts and workbench tools", async () => {
		const { db, adminId } = await fixture();
		try {
			await db.query(
				"INSERT INTO agent_sessions(id,project_id,title,created_by,execution_actor) VALUES('session','A','工具授权',$1,$2::jsonb)",
				[adminId, JSON.stringify({ kind: "user", userId: adminId })],
			);
			await authorizeWorkbenchTool(db, "session", "read_project_context");
			await expect(authorizeWorkbenchTool(db, "session", "unregistered_tool")).rejects.toThrow("未登记");
			await db.query(
				"INSERT INTO agent_runs(id,project_id,purpose,status,model,prompt_version,session_id,execution_actor) VALUES('run','A','prompt_research','awaiting_approval','test','test','session',$1::jsonb)",
				[JSON.stringify({ kind: "user", userId: adminId })],
			);
			await authorizeDraftExecution(db, "run");
			await db.query("UPDATE agent_sessions SET cancelled_at=now() WHERE id='session'");
			await expect(authorizeDraftExecution(db, "run")).rejects.toThrow("取消");

			await db.query(
				"INSERT INTO agent_runs(id,project_id,purpose,status,model,prompt_version,execution_actor) VALUES('run2','A','diagnosis','awaiting_approval','test','test',$1::jsonb)",
				[JSON.stringify({ kind: "user", userId: adminId })],
			);
			await db.query("UPDATE users SET disabled_at=now() WHERE id=$1", [adminId]);
			await expect(authorizeDraftExecution(db, "run2")).rejects.toThrow("停用");
			await expect(approveAgentRun(db, "run2", adminId, "workbench")).rejects.toThrow("停用");
			await db.query(
				"INSERT INTO jobs(id,type,payload,status) VALUES('j','agent_draft','{\"runId\":\"run2\"}','pending')",
			);
			const runner = vi.fn();
			await runOneAgentJob(db, "authorization-test-worker", runner);
			expect(runner).not.toHaveBeenCalled();
			expect((await db.query("SELECT status FROM jobs WHERE id='j'")).rows[0].status).toBe("failed");
		} finally {
			await db.close();
		}
	});

	it("service identities are explicit and narrowly scoped; unassigned and fake local actors fail", async () => {
		const { db } = await fixture();
		try {
			const resource = { organizationId: "default", projectId: "A" };
			await authorizeAction(
				db,
				{ kind: "service", serviceId: "report-scheduler" },
				"agent.draft.report_narrative",
				resource,
			);
			for (const service of [
				{ kind: "unassigned" },
				{ kind: "local" },
				{ kind: "service", serviceId: "report-scheduler" },
			] as const)
				await expect(authorizeAction(db, service, "agent.approve", resource)).rejects.toMatchObject({ status: 403 });
			expect(parseActor("bad json")).toEqual({ kind: "unassigned" });
		} finally {
			await db.close();
		}
	});
});
