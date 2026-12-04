import type { ReactNode } from "react";
import { hasPermission } from "../access";
import { AuditLogs, KnowledgeBase, Members, RbacManagement, ServiceLogs, Settings } from "../lazy-views";
import type { UserIdentity, View, WorkspaceSpace } from "../types";
import { systemManagementViews } from "../types";
import { systemViewGroup } from "../ui/workspace-views";
import { AccountControl } from "./Login";
import { AppShell, type ShellNavigationItem, type SpaceSwitcherItem } from "./Shell";
import "./Management.css";

/**
 * 系统管理空间：单工作区开源管理后台（客户管理、问题知识库、平台设置、成员管理、权限配置、审计日志、运行日志）。
 * 无多租户配置，数据隔离严格按客户项目维度执行。
 */
export function ManagementWorkspace({
	view,
	user,
	navigation,
	spaces,
	activeSpace,
	onSelectSpace,
	onBack,
	onSelectView,
	onLogout,
	customerContent,
}: {
	view: View;
	user: UserIdentity;
	navigation: ShellNavigationItem<View>[];
	spaces: SpaceSwitcherItem[];
	activeSpace: WorkspaceSpace;
	onSelectSpace(space: WorkspaceSpace): void;
	onBack(): void;
	onSelectView(view: View): void;
	onLogout(): Promise<void>;
	customerContent: ReactNode;
}) {
	const available = navigation
		.filter((item) => systemManagementViews.includes(item.id))
		.map((item) => ({
			...item,
			group: systemViewGroup[item.id] ?? "系统管理",
		}));
	return (
		<AppShell
			project={null}
			view={view}
			navigation={available}
			spaces={spaces}
			activeSpace={activeSpace}
			onSelectSpace={onSelectSpace}
			error={null}
			title="系统管理"
			subtitle="客户、成员、角色与平台配置（按客户项目隔离）"
			switchLabel="返回客户列表"
			account={<AccountControl user={user} onLogout={onLogout} />}
			onSwitchProject={onBack}
			onSelectView={onSelectView}
		>
			{view === "customers" && customerContent}
			{view === "knowledge" && (
				<KnowledgeBase initialIndustry={null} canWrite={hasPermission(user, "knowledge.manage")} />
			)}
			{view === "settings" && <Settings />}
			{view === "members" && <Members localBypass={user.localBypass} />}
			{view === "auditLogs" && <AuditLogs />}
			{view === "serviceLogs" && <ServiceLogs />}
			{view === "rbac" && <RbacManagement user={user} onOpenMembers={() => onSelectView("members")} />}
		</AppShell>
	);
}
