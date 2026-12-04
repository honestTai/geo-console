import { McpConnect, Settings } from "../lazy-views";
import type { Project, UserIdentity, View, WorkspaceSpace } from "../types";
import { systemDashboardNav } from "../ui/workspace-views";
import { ApprovalsHub, type ApprovalsHubTab, LogsHub, type LogsHubTab } from "./DashboardHubs";
import { AccountControl } from "./Login";
import { AppShell, type SpaceSwitcherItem } from "./Shell";
import "./Management.css";

/**
 * 系统与接入空间：审批中心 / MCP 接入 / 密钥与模型 / 运行与审计日志。
 * 已移除 RBAC 权限管理与多成员管理，仅保留单管理员工作区与客户级数据隔离。
 */
export function ManagementWorkspace({
	view,
	user,
	spaces,
	activeSpace,
	onSelectSpace,
	onBack,
	onSelectView,
	onLogout,
	approvalsTab,
	onApprovalsTabChange,
	logsTab,
	onLogsTabChange,
	project,
}: {
	view: View;
	user: UserIdentity;
	spaces: SpaceSwitcherItem[];
	activeSpace: WorkspaceSpace;
	onSelectSpace(space: WorkspaceSpace): void;
	onBack(): void;
	onSelectView(view: View): void;
	onLogout(): Promise<void>;
	approvalsTab: ApprovalsHubTab;
	onApprovalsTabChange(tab: ApprovalsHubTab): void;
	logsTab: LogsHubTab;
	onLogsTabChange(tab: LogsHubTab): void;
	project?: Project | null;
}) {
	const activeView: View = systemDashboardNav.some((item) => item.id === view) ? view : "approvals";
	return (
		<AppShell
			project={null}
			view={activeView}
			navigation={systemDashboardNav}
			spaces={spaces}
			activeSpace={activeSpace}
			onSelectSpace={onSelectSpace}
			error={null}
			title="系统与接入"
			subtitle="门禁审批、本地 MCP 接入、平台密钥与运维日志"
			switchLabel="返回客户大厅"
			account={<AccountControl user={user} onLogout={onLogout} />}
			onSwitchProject={onBack}
			onSelectView={onSelectView}
		>
			{activeView === "approvals" && (
				<ApprovalsHub tab={approvalsTab} onTabChange={onApprovalsTabChange} project={project} />
			)}
			{activeView === "mcp" && (
				<McpConnect onOpenApprovals={() => onSelectView("approvals")} onOpenSettings={() => onSelectView("settings")} />
			)}
			{activeView === "settings" && <Settings />}
			{activeView === "logs" && <LogsHub tab={logsTab} onTabChange={onLogsTabChange} />}
		</AppShell>
	);
}
