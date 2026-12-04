import { migrateDatabase, openMemoryDatabase } from "@geo/core";
import { describe, expect, it } from "vitest";
import { canAccessProject, canReadArtifact, requestResourceOrganization, requestResourceScope } from "./tenancy";

describe("单工作区客户项目资源隔离", () => {
	it("解析资源归属并按客户访问范围隔离证据对象", async () => {
		const database = openMemoryDatabase();
		try {
			await migrateDatabase(database);
			await database.query(
				`INSERT INTO projects (id,organization_id,name,website_url,domain,region,language,status)
				 VALUES ('project-alpha','default','客户甲','https://alpha.example','alpha.example','中国','zh-CN','active'),
				        ('project-beta','default','客户乙','https://beta.example','beta.example','中国','zh-CN','active')`,
			);
			await database.query(
				`INSERT INTO report_snapshots
				 (id,organization_id,project_id,report_type,schema_version,title,payload,payload_hash,pdf_artifact_key,word_artifact_key)
				 VALUES ('alpha-report','default','project-alpha','quick_audit','test','报告','{}'::jsonb,'hash','reports/alpha.pdf','reports/alpha.docx')`,
			);
			expect(await requestResourceOrganization(database, "/api/reports/alpha-report/pdf")).toBe("default");
			expect(await canReadArtifact(database, "default", "reports/alpha.pdf", true, [])).toBe(true);
			expect(await canReadArtifact(database, "default", "reports/alpha.docx", false, ["project-alpha"])).toBe(true);
			expect(await canReadArtifact(database, "default", "reports/alpha.pdf", false, ["project-beta"])).toBe(false);
			expect(await canReadArtifact(database, "default", "reports/alpha.pdf", false, [])).toBe(false);
		} finally {
			await database.close();
		}
	});

	it("每一类带 id 的资源接口都能解析到客户项目，供请求边界做客户隔离", async () => {
		const database = openMemoryDatabase();
		try {
			await migrateDatabase(database);
			await database.query(
				`INSERT INTO projects (id,organization_id,name,website_url,domain,region,language,status)
				 VALUES ('project-alpha','default','客户甲','https://alpha.example','alpha.example','中国','zh-CN','active')`,
			);
			await database.query(
				`INSERT INTO experiment_batches (id,project_id,kind,config,config_hash)
				 VALUES ('alpha-batch','project-alpha','baseline','{}'::jsonb,'hash')`,
			);
			await database.query(
				`INSERT INTO agent_runs (id,organization_id,project_id,batch_id,purpose,status,model,prompt_version)
				 VALUES ('alpha-run','default','project-alpha','alpha-batch','diagnosis','queued','gpt-5.5','v1')`,
			);
			await database.query(
				`INSERT INTO drift_alerts (id,project_id,batch_id,provider_id,metric,severity)
				 VALUES ('alpha-alert','project-alpha','alpha-batch','kimi_api','brandMentionRate','warning')`,
			);
			await database.query(
				`INSERT INTO report_snapshots (id,organization_id,project_id,report_type,schema_version,title,payload,payload_hash)
				 VALUES ('alpha-report','default','project-alpha','quick_audit','test','报告','{}'::jsonb,'hash')`,
			);
			await database.query(
				`INSERT INTO report_shares (id,report_id,token_hash,expires_at)
				 VALUES ('alpha-share','alpha-report','token-hash',now()+interval '1 day')`,
			);
			await database.query(
				`INSERT INTO agent_sessions (id,organization_id,project_id,title) VALUES ('alpha-session','default','project-alpha','会话')`,
			);
			await database.query(
				`INSERT INTO optimization_articles (id,organization_id,project_id,recommendation_title,title)
				 VALUES ('alpha-article','default','project-alpha','建议','文章')`,
			);
			await database.query(
				`INSERT INTO remediation_tasks (id,project_id,title,detail,priority,expected_metric,acceptance_criteria)
				 VALUES ('alpha-task','project-alpha','任务','详情','high','提及率','验收')`,
			);
			const paths = [
				"/api/projects/project-alpha",
				"/api/projects/project-alpha/attribution",
				"/api/batches/alpha-batch/report",
				"/api/agent-runs/alpha-run/approve",
				"/api/drift-alerts/alpha-alert/acknowledge",
				"/api/reports/alpha-report/export.csv",
				"/api/report-shares/alpha-share",
				"/api/workbench/sessions/alpha-session/events",
				"/api/articles/alpha-article/regenerate",
				"/api/tasks/alpha-task/verify",
			];
			for (const path of paths)
				expect(await requestResourceScope(database, path), path).toEqual({
					organizationId: "default",
					projectId: "project-alpha",
				});
			expect(await requestResourceScope(database, "/api/projects/missing")).toBeNull();
			expect(canAccessProject("project-alpha", true, [])).toBe(true);
			expect(canAccessProject("project-alpha", false, ["project-alpha"])).toBe(true);
			expect(canAccessProject("project-alpha", false, ["other-project"])).toBe(false);
		} finally {
			await database.close();
		}
	});
});
