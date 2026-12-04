import { Segmented } from "antd";
import { Suspense } from "react";
import {
	AgentPlatform,
	Articles,
	Attribution,
	AuditLogs,
	CustomerKnowledge,
	Diagnosis,
	Publications,
	Remediation,
	Report,
	ServiceLogs,
} from "../lazy-views";
import type { AgentSectionKey, Project } from "../types";
import { BrandLoading } from "../ui/BrandLoading";
import { WebsiteAudit } from "./WebsiteAudit";
import "./DashboardHubs.css";

export type AuditDiagnosisTab = "audit" | "diagnosis" | "remediation";
export type ContentHubTab = "articles" | "customerKnowledge" | "publications";
export type ReportHubTab = "report" | "attribution";
export type LogsHubTab = "serviceLogs" | "auditLogs";
export type ApprovalsHubTab = "gates" | "comments" | "vault" | "browser" | "verifications" | "missions";

const fallback = <BrandLoading compact label="正在载入看板视图" />;

export function AuditDiagnosisHub({
	project,
	tab,
	onTabChange,
	refresh,
}: {
	project: Project;
	tab: AuditDiagnosisTab;
	onTabChange(next: AuditDiagnosisTab): void;
	refresh(): Promise<void>;
}) {
	return (
		<div className="dashboard-hub">
			<div className="dashboard-hub-bar">
				<Segmented
					value={tab}
					onChange={(value) => onTabChange(value as AuditDiagnosisTab)}
					options={[
						{ value: "audit", label: "官网审计" },
						{ value: "diagnosis", label: "差距诊断与草稿审批" },
						{ value: "remediation", label: "整改任务追踪" },
					]}
				/>
			</div>
			<Suspense fallback={fallback}>
				{tab === "audit" && <WebsiteAudit project={project} refresh={refresh} />}
				{tab === "diagnosis" && <Diagnosis project={project} refresh={refresh} />}
				{tab === "remediation" && <Remediation project={project} refresh={refresh} />}
			</Suspense>
		</div>
	);
}

export function ContentHub({
	project,
	tab,
	onTabChange,
}: {
	project: Project;
	tab: ContentHubTab;
	onTabChange(next: ContentHubTab): void;
}) {
	return (
		<div className="dashboard-hub">
			<div className="dashboard-hub-bar">
				<Segmented
					value={tab}
					onChange={(value) => onTabChange(value as ContentHubTab)}
					options={[
						{ value: "articles", label: "优化文章与审校" },
						{ value: "customerKnowledge", label: "客户知识资产" },
						{ value: "publications", label: "人工发布回执" },
					]}
				/>
			</div>
			<Suspense fallback={fallback}>
				{tab === "articles" && <Articles project={project} />}
				{tab === "customerKnowledge" && <CustomerKnowledge project={project} />}
				{tab === "publications" && <Publications project={project} />}
			</Suspense>
		</div>
	);
}

export function ReportHub({
	project,
	tab,
	onTabChange,
}: {
	project: Project;
	tab: ReportHubTab;
	onTabChange(next: ReportHubTab): void;
}) {
	return (
		<div className="dashboard-hub">
			<div className="dashboard-hub-bar">
				<Segmented
					value={tab}
					onChange={(value) => onTabChange(value as ReportHubTab)}
					options={[
						{ value: "report", label: "复测报告与 PDF" },
						{ value: "attribution", label: "业务归因对照" },
					]}
				/>
			</div>
			<Suspense fallback={fallback}>
				{tab === "report" && <Report project={project} />}
				{tab === "attribution" && <Attribution project={project} />}
			</Suspense>
		</div>
	);
}

export function ApprovalsHub({
	tab,
	onTabChange,
	project,
}: {
	tab: ApprovalsHubTab;
	onTabChange(next: ApprovalsHubTab): void;
	project?: Project | null;
}) {
	return (
		<div className="dashboard-hub">
			<div className="dashboard-hub-bar">
				<Segmented
					value={tab}
					onChange={(value) => onTabChange(value as ApprovalsHubTab)}
					options={[
						{ value: "gates", label: "门禁与人工审批" },
						{ value: "comments", label: "评论回复审批" },
						{ value: "vault", label: "知识库 Vault 核准" },
						{ value: "browser", label: "浏览器采样观测" },
						{ value: "verifications", label: "自动复测观测" },
						{ value: "missions", label: "Mission 观测" },
					]}
				/>
			</div>
			<Suspense fallback={fallback}>
				<AgentPlatform controlledSection={tab as AgentSectionKey} project={project ?? null} />
			</Suspense>
		</div>
	);
}

export function LogsHub({ tab, onTabChange }: { tab: LogsHubTab; onTabChange(next: LogsHubTab): void }) {
	return (
		<div className="dashboard-hub">
			<div className="dashboard-hub-bar">
				<Segmented
					value={tab}
					onChange={(value) => onTabChange(value as LogsHubTab)}
					options={[
						{ value: "serviceLogs", label: "运行日志" },
						{ value: "auditLogs", label: "操作审计日志" },
					]}
				/>
			</div>
			<Suspense fallback={fallback}>
				{tab === "serviceLogs" && <ServiceLogs />}
				{tab === "auditLogs" && <AuditLogs />}
			</Suspense>
		</div>
	);
}
