import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccessContext } from "../access";
import {
	AgentPlatform,
	type PlatformAgentRow,
	type PlatformDecisionRow,
	type PlatformGateRow,
	type PlatformMissionRow,
	type PlatformOverview,
	type PlatformVaultNoteRow,
} from "../components/AgentPlatform";
import { formatIsolationSummary, formatTaskBudgetSummary } from "../components/AgentPlatformMissions";
import { managementViews, type UserIdentity } from "../types";
import { views } from "./workspace-views";

const mockState = vi.hoisted(() => ({
	error: null as Error | null,
	pendingItems: [] as PlatformAgentRow[],
	pendingGates: [] as PlatformGateRow[],
	decisions: [] as PlatformDecisionRow[],
	missions: [] as PlatformMissionRow[],
	vaultNotes: [] as PlatformVaultNoteRow[],
}));

vi.mock("../hooks/usePagination", () => ({
	usePaginated: (fetcher: (...args: unknown[]) => unknown) => {
		const src = String(fetcher);
		let items: unknown[] = [];
		if (!mockState.error) {
			if (src.includes("/api/agent-platform/agents")) items = mockState.pendingItems;
			else if (src.includes("/api/agent-platform/gates")) items = mockState.pendingGates;
			else if (src.includes("/api/agent-platform/decisions")) items = mockState.decisions;
			else if (src.includes("/api/agent-platform/missions")) items = mockState.missions;
			else if (src.includes("/api/agent-platform/vault/notes")) items = mockState.vaultNotes;
		}
		return {
			items,
			page: 1,
			pageSize: 20,
			total: items.length,
			totalPages: 1,
			loading: false,
			error: mockState.error,
			setPage: vi.fn(),
			setPageSize: vi.fn(),
			reload: vi.fn(),
		};
	},
}));

const sampleOverview: PlatformOverview = {
	masterAgentId: null,
	masterAgentName: null,
	masterUpdatedAt: null,
	counts: {
		pendingAgents: 0,
		pendingGates: 0,
		approvedAgents: 1,
		disabledAgents: 0,
		activeRunners: 1,
		activeRules: 1,
		activeMissions: 0,
		vaultNotes: 2,
		pendingVaultRevisions: 0,
		pendingTasks: 0,
		leasedTasks: 0,
		completedTasks: 2,
		failedTasks: 0,
	},
};

function renderConsole(
	permissions: string[],
	overview: PlatformOverview | null = sampleOverview,
	initialTab: "gates" | "missions" | "vault" | "tasks" | "agents" | "rules" = "gates",
) {
	return renderToStaticMarkup(
		<AccessContext.Provider value={{ permissions, isSuperAdmin: false } as UserIdentity}>
			<AgentPlatform initialOverview={overview} initialTab={initialTab} />
		</AccessContext.Provider>,
	);
}

beforeEach(() => {
	mockState.error = null;
	mockState.pendingItems = [];
	mockState.pendingGates = [];
	mockState.decisions = [];
	mockState.missions = [];
	mockState.vaultNotes = [];
});

describe("Agent 总控台界面 (P1d, P2d & P3d)", () => {
	it("注册为机构管理页面，空状态如实展示且不包含任何示例数据或写操作按钮", () => {
		expect(managementViews).toContain("agentPlatform");
		expect(views.find((view) => view.id === "agentPlatform")?.label).toBe("Agent 总控台");

		const html = renderConsole(["page.agent_platform"]);
		expect(html).toContain("Agent 总控台");
		expect(html).toContain("当前没有等待人工审批的 Agent 准入事项");
		expect(html).toContain("暂无待裁决的业务门禁事项");
		expect(html).toContain("主控：未指定");
		expect(html).not.toContain("批准接入");
		expect(html).not.toContain("批准放行");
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

	it("业务门禁与不可变裁决记录以中文展示，且批准放行严格受 agent_platform.gates.decide 门控", () => {
		mockState.pendingGates = [
			{
				id: "22222222-3333-4444-5555-666666666666",
				project_id: null,
				project_name: "华东工业客户",
				mission_id: null,
				task_id: null,
				run_id: null,
				requested_by_agent_id: "a1",
				requested_by_agent_name: "文稿起草 Agent",
				category: "external_publish",
				title: "请求发布产品选型指南初稿",
				summary: "已完成引用核验，等待人工审核后对外发布",
				payload: {},
				status: "pending",
				decided_by_name: null,
				decision_note: null,
				created_at: "2026-12-03T10:00:00.000Z",
				decided_at: null,
			},
		];
		mockState.decisions = [
			{
				id: "33333333-4444-5555-6666-777777777777",
				project_name: "华东工业客户",
				gate_id: "g0",
				category: "mission_plan",
				decision: "approved",
				note: "同意按两步计划执行",
				decided_by_name: "张经理",
				decided_at: "2026-12-03T09:30:00.000Z",
			},
		];

		const viewerHtml = renderConsole(["page.agent_platform", "agent_platform.agents.approve"]);
		expect(viewerHtml).toContain("请求发布产品选型指南初稿");
		expect(viewerHtml).toContain("对外内容发布审批");
		expect(viewerHtml).not.toContain("external_publish");
		expect(viewerHtml).not.toContain("批准放行");
		expect(viewerHtml).toContain("Mission 计划确认");
		expect(viewerHtml).toContain("人工已批准");
		expect(viewerHtml).toContain("同意按两步计划执行");

		const gateDeciderHtml = renderConsole(["page.agent_platform", "agent_platform.gates.decide"]);
		expect(gateDeciderHtml).toContain("批准放行");
	});

	it("总控 Mission 标签页展示待人工确认计划状态，且下发指令按钮受 agent_platform.missions.manage 门控", () => {
		mockState.missions = [
			{
				id: "44444444-5555-6666-7777-888888888888",
				project_id: "p1",
				project_name: "华南制造客户",
				title: "整理产品参数变更并生成审校报告",
				command_text: "对比最新技术白皮书，提交知识修订草案与审校意见",
				status: "awaiting_confirmation",
				current_version: 1,
				confirmed_version: null,
				created_at: "2026-12-03T11:00:00.000Z",
				confirmed_at: null,
			},
		];

		const readOnlyHtml = renderConsole(["page.agent_platform"], sampleOverview, "missions");
		expect(readOnlyHtml).toContain("整理产品参数变更并生成审校报告");
		expect(readOnlyHtml).toContain("待人工确认计划");
		expect(readOnlyHtml).toContain("查看并确认计划");
		expect(readOnlyHtml).not.toContain("awaiting_confirmation");
		expect(readOnlyHtml).not.toContain("下发总控指令");

		const managerHtml = renderConsole(
			["page.agent_platform", "agent_platform.missions.manage"],
			sampleOverview,
			"missions",
		);
		expect(managerHtml).toContain("下发总控指令");
	});

	it("T2 隔离上下文与单任务熔断预算摘要格式化为清晰中文说明", () => {
		expect(
			formatIsolationSummary({
				trustTier: "T2",
				isolatedWorkDir: true,
				strippedHostEnv: true,
				macSandboxExec: true,
				allowedDomains: [],
			}),
		).toBe("T2 隔离环境 · 0700 独立工作目录 · 已剥离宿主密钥环境 · macOS Seatbelt 沙箱 · 仅本地回环 MCP 通信");

		expect(
			formatTaskBudgetSummary({
				maxWallClockSeconds: 180,
				maxToolCalls: 12,
				maxOutputBytes: 131072,
				maxCostMicros: null,
			}),
		).toBe("限时 180s · 最多 12 次工具调用 · 输出上限 128 KB · 成本不限（仅统计自报）");
	});

	it("知识库 Vault 标签页中文展示三层归属、对外边界与反向链接数，且新建按钮受 agent_platform.vault.manage 门控", () => {
		mockState.vaultNotes = [
			{
				id: "55555555-6666-7777-8888-999999999999",
				project_id: "p1",
				project_name: "精密阀门客户",
				slug: "facts/ht500-spec",
				layer: "wiki",
				note_type: "product",
				title: "HT-500 高温球阀额定耐温参数",
				status: "approved",
				usable_for_public: true,
				current_revision: 2,
				active_revision: 2,
				pending_revision_id: null,
				valid_until: null,
				expired: false,
				backlink_count: 3,
				updated_at: "2026-12-04T00:00:00.000Z",
			},
		];

		const viewerHtml = renderConsole(["page.agent_platform"], sampleOverview, "vault");
		expect(viewerHtml).toContain("HT-500 高温球阀额定耐温参数");
		expect(viewerHtml).toContain("facts/ht500-spec");
		expect(viewerHtml).toContain("维护层");
		expect(viewerHtml).toContain("产品规格");
		expect(viewerHtml).toContain("已生效");
		expect(viewerHtml).toContain("可对外引用");
		expect(viewerHtml).toContain("反链 3");
		expect(viewerHtml).not.toContain("新建 Vault 笔记");

		const managerHtml = renderConsole(["page.agent_platform", "agent_platform.vault.manage"], sampleOverview, "vault");
		expect(managerHtml).toContain("新建 Vault 笔记");
	});
});
