import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
	AccessContext,
	Button,
	DASHBOARD_ALLOWED_ACTIONS,
	DashboardModeContext,
	isAllowedInDashboard,
} from "../access";
import { McpConnect } from "../components/McpConnect";
import type { UserIdentity } from "../types";
import { projectDashboardNav, systemDashboardNav } from "./workspace-views";

const adminUser: UserIdentity = {
	id: "admin",
	email: "admin@geo.local",
	displayName: "工作区管理员",
	role: "admin",
	homeOrganizationId: "default",
	organizationId: "default",
	organizationName: "默认工作区",
	isSuperAdmin: true,
	localBypass: true,
	organizationSuspended: false,
	roles: [{ id: "local-admin", name: "本机管理员" }],
	permissions: ["page.overview", "project.create", "monitor.run", "agent.approve", "settings.manage"],
	allProjects: true,
	projectIds: [],
};

describe("纯 Dashboard 与 MCP 接入前端边界", () => {
	it("客户看板固定 6 项、系统与接入固定 4 项，不含 RBAC 与成员管理入口", () => {
		expect(projectDashboardNav.map((i) => i.id)).toEqual([
			"overview",
			"monitor",
			"evidence",
			"auditDiagnosis",
			"contentHub",
			"reportHub",
		]);
		expect(systemDashboardNav.map((i) => i.id)).toEqual(["approvals", "mcp", "settings", "logs"]);
	});

	it("DashboardModeContext 隐藏所有创建与配置动作，仅保留人工审批与平台密钥操作", () => {
		expect(isAllowedInDashboard("project.create", true)).toBe(false);
		expect(isAllowedInDashboard("monitor.run", true)).toBe(false);
		expect(isAllowedInDashboard("articles.manage", true)).toBe(false);
		expect(isAllowedInDashboard("agent.approve", true)).toBe(true);
		expect(isAllowedInDashboard("agent_platform.gates.decide", true)).toBe(true);
		expect(isAllowedInDashboard("settings.manage", true)).toBe(true);
		expect(DASHBOARD_ALLOWED_ACTIONS.has("project.create")).toBe(false);

		const html = renderToStaticMarkup(
			<AccessContext.Provider value={adminUser}>
				<DashboardModeContext.Provider value={true}>
					<Button permission="project.create">新建客户</Button>
					<Button permission="monitor.run">发起采集</Button>
					<Button permission="agent.approve">批准草稿</Button>
					<Button permission="settings.manage">保存密钥</Button>
				</DashboardModeContext.Provider>
			</AccessContext.Provider>,
		);
		expect(html).not.toContain("新建客户");
		expect(html).not.toContain("发起采集");
		expect(html).toContain("批准草稿");
		expect(html).toContain("保存密钥");
	});

	it("MCP 接入中心展示 39 个工具清单、一键接入配置、hsocial 工作台入口与 Skill 指引", () => {
		const html = renderToStaticMarkup(<McpConnect />);
		expect(html).toContain("本地 MCP 接入中心");
		expect(html).toContain("hsocial 桌面工作台");
		expect(html).toContain("https://hsocial.app/download?s=geo_app");
		expect(html).toContain("https://github.com/honestTai/hsocial");
		expect(html).toContain("zz-geo");
		expect(html).toContain("geo_create_project");
		expect(html).toContain("geo_browser_capture");
		expect(html).toContain("geo_list_pending_approvals");
		expect(html).toContain("corepack pnpm geo mcp-config");
	});
});
