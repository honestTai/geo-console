import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccessContext } from "../access";
import { AgentPlatform, type PlatformAgentRow, type PlatformOverview } from "../components/AgentPlatform";
import { managementViews, type UserIdentity } from "../types";
import { views } from "./workspace-views";

const mockState = vi.hoisted(() => ({
	error: null as Error | null,
	pendingItems: [] as PlatformAgentRow[],
}));

vi.mock("../hooks/usePagination", () => ({
	usePaginated: () => ({
		items: mockState.error ? [] : mockState.pendingItems,
		page: 1,
		pageSize: 20,
		total: mockState.error ? 0 : mockState.pendingItems.length,
		totalPages: 1,
		loading: false,
		error: mockState.error,
		setPage: vi.fn(),
		setPageSize: vi.fn(),
		reload: vi.fn(),
	}),
}));

const sampleOverview: PlatformOverview = {
	masterAgentId: null,
	masterAgentName: null,
	masterUpdatedAt: null,
	counts: {
		pendingAgents: 0,
		approvedAgents: 1,
		disabledAgents: 0,
		activeRunners: 1,
		activeRules: 1,
		pendingTasks: 0,
		leasedTasks: 0,
		completedTasks: 2,
		failedTasks: 0,
	},
};

function renderConsole(permissions: string[], overview: PlatformOverview | null = sampleOverview) {
	return renderToStaticMarkup(
		<AccessContext.Provider value={{ permissions, isSuperAdmin: false } as UserIdentity}>
			<AgentPlatform initialOverview={overview} />
		</AccessContext.Provider>,
	);
}

beforeEach(() => {
	mockState.error = null;
	mockState.pendingItems = [];
});

describe("Agent 总控台最小界面 (P1d)", () => {
	it("注册为机构管理页面，空状态如实展示且不包含任何示例数据或写操作按钮", () => {
		expect(managementViews).toContain("agentPlatform");
		expect(views.find((view) => view.id === "agentPlatform")?.label).toBe("Agent 总控台");

		const html = renderConsole(["page.agent_platform"]);
		expect(html).toContain("Agent 总控台");
		expect(html).toContain("当前没有等待人工审批的门禁事项");
		expect(html).toContain("主控：未指定");
		expect(html).not.toContain("批准接入");
	});

	it("有待审 Agent 时按权限门控展示人工批准按钮，且未上报模型如实标注", () => {
		mockState.pendingItems = [
			{
				id: "11111111-2222-3333-4444-555555555555",
				name: "测试待批 CLI Agent",
				adapter: "builtin",
				command: [],
				capabilities: ["kb.maintain"],
				declared_model: null,
				trust_tier: "T1",
				status: "pending",
				revision: 1,
				approved_by_name: null,
				approved_at: null,
				created_at: "2026-11-05T06:00:00.000Z",
			},
		];

		const readOnlyHtml = renderConsole(["page.agent_platform"]);
		expect(readOnlyHtml).toContain("测试待批 CLI Agent");
		expect(readOnlyHtml).toContain("未上报（Agent 自定）");
		expect(readOnlyHtml).not.toContain("批准接入");

		const approverHtml = renderConsole(["page.agent_platform", "agent_platform.agents.approve"]);
		expect(approverHtml).toContain("批准接入");
	});

	it("门禁列表读取失败时展示可恢复错误提示而非假装为空", () => {
		mockState.error = new Error("门禁服务暂时不可用");
		const html = renderConsole(["page.agent_platform"]);
		expect(html).toContain("门禁服务暂时不可用");
		expect(html).toContain("重试列表");
	});
});
