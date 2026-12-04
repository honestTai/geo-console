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
	IconLockAccess,
	IconMessageCircle,
	IconReportAnalytics,
	IconRoute,
	IconSearch,
	IconSettings,
	IconShieldCheck,
	IconSparkles,
	IconTargetArrow,
	IconUsers,
} from "@tabler/icons-react";
import type { AgentSectionKey, View } from "../types";

export const views: Array<{ id: View; label: string; icon: typeof IconActivity }> = [
	{ id: "overview", label: "项目总览", icon: IconBuilding },
	{ id: "workbench", label: "AI 工作台", icon: IconSparkles },
	{ id: "monitor", label: "AI 监测", icon: IconActivity },
	{ id: "evidence", label: "证据中心", icon: IconDatabase },
	{ id: "audit", label: "官网审计", icon: IconShieldCheck },
	{ id: "diagnosis", label: "差距诊断", icon: IconSearch },
	{ id: "remediation", label: "整改中心", icon: IconClipboardCheck },
	{ id: "articles", label: "优化文章", icon: IconArticle },
	{ id: "customerKnowledge", label: "客户知识资产", icon: IconBook2 },
	{ id: "publications", label: "发布工作台", icon: IconRoute },
	{ id: "attribution", label: "业务归因", icon: IconRoute },
	{ id: "report", label: "复测报告", icon: IconReportAnalytics },
	{ id: "agentPlatform", label: "Agent 总控台", icon: IconSparkles },
	{ id: "customers", label: "客户管理", icon: IconBuilding },
	{ id: "knowledge", label: "问题知识库", icon: IconBook2 },
	{ id: "settings", label: "平台设置", icon: IconSettings },
	{ id: "members", label: "成员管理", icon: IconUsers },
	{ id: "rbac", label: "权限配置", icon: IconLockAccess },
	{ id: "auditLogs", label: "审计日志", icon: IconHistory },
	{ id: "serviceLogs", label: "运行日志", icon: IconActivity },
];

/** 方案 B：项目空间 4 组清晰分组（不随后台配置混入系统管理项）。 */
export const projectViewGroup: Partial<Record<View, string>> = {
	overview: "概览与助手",
	workbench: "概览与助手",
	monitor: "监测与诊断",
	evidence: "监测与诊断",
	audit: "监测与诊断",
	diagnosis: "监测与诊断",
	remediation: "内容与知识",
	articles: "内容与知识",
	customerKnowledge: "内容与知识",
	publications: "发布与交付",
	attribution: "发布与交付",
	report: "发布与交付",
};

/** 方案 B：系统管理空间 2 组清晰分组（单工作区 + 客户隔离，无多租户）。 */
export const systemViewGroup: Partial<Record<View, string>> = {
	customers: "资源与配置",
	knowledge: "资源与配置",
	settings: "资源与配置",
	members: "成员与安全",
	rbac: "成员与安全",
	auditLogs: "成员与安全",
	serviceLogs: "成员与安全",
};

/** 方案 B：Agent 协作空间左侧 3 组 9 项子导航（替代原 9 个平铺顶部 Tab）。 */
export const agentSectionItems: Array<{
	id: AgentSectionKey;
	label: string;
	group: string;
	icon: typeof IconActivity;
}> = [
	{ id: "gates", label: "总览与门禁待办", group: "审批与总控", icon: IconShieldCheck },
	{ id: "missions", label: "总控 Mission", group: "审批与总控", icon: IconTargetArrow },
	{ id: "vault", label: "知识库 Vault", group: "知识与业务闭环", icon: IconBook2 },
	{ id: "browser", label: "浏览器采样", group: "知识与业务闭环", icon: IconBrowser },
	{ id: "comments", label: "读者评论闭环", group: "知识与业务闭环", icon: IconMessageCircle },
	{ id: "verifications", label: "自动复测验证", group: "知识与业务闭环", icon: IconChecklist },
	{ id: "agents", label: "Agent 与本地 Runner", group: "执行与运维", icon: IconCpu },
	{ id: "rules", label: "事件路由规则", group: "执行与运维", icon: IconGitBranch },
	{ id: "tasks", label: "任务与运行记录", group: "执行与运维", icon: IconListDetails },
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
	lock: IconLockAccess,
	report: IconReportAnalytics,
	route: IconRoute,
	search: IconSearch,
	settings: IconSettings,
	shield: IconShieldCheck,
	users: IconUsers,
};

export const projectPagePermissions = [
	"page.customer_knowledge",
	"page.publications",
	"page.workbench",
	"page.overview",
	"page.monitor",
	"page.evidence",
	"page.audit",
	"page.diagnosis",
	"page.remediation",
	"page.attribution",
	"page.report",
	"page.articles",
];
