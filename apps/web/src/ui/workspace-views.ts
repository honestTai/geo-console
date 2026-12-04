import {
	IconActivity,
	IconArticle,
	IconBook2,
	IconBrowser,
	IconBuilding,
	IconChecklist,
	IconClipboardCheck,
	IconCpu,
	IconDatabase,
	IconGitBranch,
	IconHistory,
	IconListDetails,
	IconMessageCircle,
	IconPlugConnected,
	IconReportAnalytics,
	IconRoute,
	IconSearch,
	IconSettings,
	IconShieldCheck,
	IconSparkles,
	IconTargetArrow,
} from "@tabler/icons-react";
import type { AgentSectionKey, View } from "../types";

export type DashboardNavItem = {
	id: View;
	label: string;
	group: string;
	icon: typeof IconActivity;
};

/** 客户看板：极简 6 项只读观测视图（2 组）。全部创建与配置均通过本地 Agent MCP 完成。 */
export const projectDashboardNav: DashboardNavItem[] = [
	{ id: "overview", label: "总览看板", group: "可见性观测", icon: IconBuilding },
	{ id: "monitor", label: "监测与趋势", group: "可见性观测", icon: IconActivity },
	{ id: "evidence", label: "证据中心", group: "可见性观测", icon: IconDatabase },
	{ id: "auditDiagnosis", label: "官网与诊断", group: "审计与交付", icon: IconShieldCheck },
	{ id: "contentHub", label: "知识与内容", group: "审计与交付", icon: IconArticle },
	{ id: "reportHub", label: "报告与归因", group: "审计与交付", icon: IconReportAnalytics },
];

/** 系统与接入：极简 4 项（审批门禁 / MCP 接入 / 密钥与模型 / 日志），已移除 RBAC 与成员管理。 */
export const systemDashboardNav: DashboardNavItem[] = [
	{ id: "approvals", label: "审批中心", group: "审批与接入", icon: IconShieldCheck },
	{ id: "mcp", label: "MCP 接入", group: "审批与接入", icon: IconPlugConnected },
	{ id: "settings", label: "密钥与模型", group: "密钥与运维", icon: IconSettings },
	{ id: "logs", label: "运行与审计日志", group: "密钥与运维", icon: IconHistory },
];

export const views: Array<{ id: View; label: string; icon: typeof IconActivity }> = [
	...projectDashboardNav.map(({ id, label, icon }) => ({ id, label, icon })),
	...systemDashboardNav.map(({ id, label, icon }) => ({ id, label, icon })),
	{ id: "agentPlatform", label: "审批中心", icon: IconSparkles },
	{ id: "audit", label: "官网审计", icon: IconShieldCheck },
	{ id: "diagnosis", label: "差距诊断", icon: IconSearch },
	{ id: "remediation", label: "整改中心", icon: IconClipboardCheck },
	{ id: "articles", label: "优化文章", icon: IconArticle },
	{ id: "customerKnowledge", label: "客户知识资产", icon: IconBook2 },
	{ id: "publications", label: "发布记录", icon: IconRoute },
	{ id: "report", label: "复测报告", icon: IconReportAnalytics },
	{ id: "attribution", label: "业务归因", icon: IconRoute },
	{ id: "auditLogs", label: "审计日志", icon: IconHistory },
	{ id: "serviceLogs", label: "运行日志", icon: IconActivity },
];

export const agentSectionItems: Array<{
	id: AgentSectionKey;
	label: string;
	group: string;
	icon: typeof IconActivity;
}> = [
	{ id: "gates", label: "门禁与裁决", group: "人工审批", icon: IconShieldCheck },
	{ id: "comments", label: "读者评论审批", group: "人工审批", icon: IconMessageCircle },
	{ id: "vault", label: "知识库 Vault", group: "知识与观测", icon: IconBook2 },
	{ id: "browser", label: "浏览器采样观测", group: "知识与观测", icon: IconBrowser },
	{ id: "verifications", label: "自动复测观测", group: "知识与观测", icon: IconChecklist },
	{ id: "missions", label: "Mission 与计划", group: "运行观测", icon: IconTargetArrow },
	{ id: "tasks", label: "任务记录", group: "运行观测", icon: IconListDetails },
	{ id: "agents", label: "Agent 节点", group: "运行观测", icon: IconCpu },
	{ id: "rules", label: "路由规则", group: "运行观测", icon: IconGitBranch },
];

export const navigationIcons: Record<string, typeof IconActivity> = {
	activity: IconActivity,
	article: IconArticle,
	sparkles: IconSparkles,
	book: IconBook2,
	building: IconBuilding,
	checklist: IconClipboardCheck,
	database: IconDatabase,
	history: IconHistory,
	plug: IconPlugConnected,
	report: IconReportAnalytics,
	route: IconRoute,
	search: IconSearch,
	settings: IconSettings,
	shield: IconShieldCheck,
};
