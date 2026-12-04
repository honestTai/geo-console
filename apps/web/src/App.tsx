import { IconBuilding, IconPlugConnected, IconShieldCheck } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessContext, Button, DashboardModeContext, ProjectReadOnlyContext } from "./access";
import { ApiError, api, post } from "./api";
import {
	type ApprovalsHubTab,
	AuditDiagnosisHub,
	type AuditDiagnosisTab,
	ContentHub,
	type ContentHubTab,
	type LogsHubTab,
	ReportHub,
	type ReportHubTab,
} from "./components/DashboardHubs";
import { AccountControl, Login } from "./components/Login";
import { ManagementWorkspace } from "./components/Management";
import { ProjectHome } from "./components/ProjectHome";
import { AppShell, type SpaceSwitcherItem } from "./components/Shell";
import { ViewBoundary } from "./components/ViewBoundary";
import { WebsiteEvidenceViewer } from "./components/WebsiteEvidenceViewer";
import { Evidence, Monitoring, Overview } from "./lazy-views";
import {
	type AgentSectionKey,
	DEFAULT_PAGE_SIZE,
	type McpWorkspaceInfo,
	type Paginated,
	type Project,
	type ProjectSummary,
	type UserIdentity,
	type View,
	type WorkspaceSpace,
} from "./types";
import { BrandLoading } from "./ui/BrandLoading";
import { type EvidenceFocus, NavigationContext, type WorkspaceNavigation } from "./ui/navigation";
import { projectDashboardNav } from "./ui/workspace-views";

const APPROVAL_SECTIONS = new Set<ApprovalsHubTab>([
	"gates",
	"comments",
	"vault",
	"browser",
	"verifications",
	"missions",
]);

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Top-level Dashboard state keeps authentication, customer scope, and two-space hub transitions atomic.
export function App() {
	const [user, setUser] = useState<UserIdentity | null>(null);
	const [authReady, setAuthReady] = useState(false);
	const [projects, setProjects] = useState<ProjectSummary[]>([]);
	const [projectPagination, setProjectPagination] = useState<Paginated<ProjectSummary>>({
		items: [],
		page: 1,
		pageSize: DEFAULT_PAGE_SIZE,
		total: 0,
		totalPages: 1,
	});
	const [projectSearch, setProjectSearch] = useState("");
	const [projectId, setProjectId] = useState<string | null>(null);
	const evidenceProject = useRef(projectId),
		evidenceRequest = useRef(0);
	evidenceProject.current = projectId;
	const [project, setProject] = useState<Project | null>(null);
	const [space, setSpace] = useState<WorkspaceSpace>("projects");
	const [view, setView] = useState<View>("overview");
	const [systemView, setSystemView] = useState<View>("approvals");
	const [auditDiagnosisTab, setAuditDiagnosisTab] = useState<AuditDiagnosisTab>("audit");
	const [contentHubTab, setContentHubTab] = useState<ContentHubTab>("articles");
	const [reportHubTab, setReportHubTab] = useState<ReportHubTab>("report");
	const [approvalsTab, setApprovalsTab] = useState<ApprovalsHubTab>("gates");
	const [logsTab, setLogsTab] = useState<LogsHubTab>("serviceLogs");
	const [pendingApprovals, setPendingApprovals] = useState(0);
	const [viewFilter, setViewFilter] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [evidenceFocus, setEvidenceFocus] = useState<EvidenceFocus>(null);
	const [websiteEvidenceId, setWebsiteEvidenceId] = useState<string | null>(null);
	const [batchFocus, setBatchFocus] = useState<string | null>(null);

	const spaces = useMemo<SpaceSwitcherItem[]>(
		() => [
			{ id: "projects", label: "客户看板", icon: IconBuilding },
			{ id: "system", label: "系统与接入", icon: IconPlugConnected },
		],
		[],
	);

	const handleSelectSpace = useCallback((nextSpace: WorkspaceSpace) => {
		setViewFilter(null);
		setSpace(nextSpace);
	}, []);

	const openSystemView = useCallback((next: View) => {
		if (next === "auditLogs") {
			setLogsTab("auditLogs");
			setSystemView("logs");
		} else if (next === "serviceLogs") {
			setLogsTab("serviceLogs");
			setSystemView("logs");
		} else if (next === "agentPlatform" || next === "approvals") {
			setSystemView("approvals");
		} else if (next === "mcp" || next === "settings" || next === "logs") {
			setSystemView(next);
		} else {
			setSystemView("approvals");
		}
		setSpace("system");
	}, []);

	const workspaceNavigation = useMemo<WorkspaceNavigation>(
		() => ({
			openView: (next, filter) => {
				setViewFilter(filter ?? null);
				if (
					next === "agentPlatform" ||
					next === "approvals" ||
					next === "mcp" ||
					next === "settings" ||
					next === "logs" ||
					next === "auditLogs" ||
					next === "serviceLogs"
				) {
					openSystemView(next);
					return;
				}
				if (next === "audit" || next === "diagnosis" || next === "remediation") {
					setAuditDiagnosisTab(next);
					setView("auditDiagnosis");
					setSpace("projects");
					return;
				}
				if (next === "articles" || next === "customerKnowledge" || next === "publications") {
					setContentHubTab(next);
					setView("contentHub");
					setSpace("projects");
					return;
				}
				if (next === "report" || next === "attribution") {
					setReportHubTab(next);
					setView("reportHub");
					setSpace("projects");
					return;
				}
				setView(next);
				setSpace("projects");
			},
			viewFilter,
			openProjectList: () => {
				setProjectId(null);
				setProject(null);
				setWebsiteEvidenceId(null);
				setSpace("projects");
			},
			openAgentSection: (section: AgentSectionKey = "gates") => {
				setApprovalsTab(APPROVAL_SECTIONS.has(section as ApprovalsHubTab) ? (section as ApprovalsHubTab) : "gates");
				setSystemView("approvals");
				setSpace("system");
			},
			openSystemView,
			panelViews: projectDashboardNav.map((item) => ({ id: item.id, label: item.label })),
			openEvidence: (evidenceId) => {
				if (!projectId) return;
				const request = ++evidenceRequest.current;
				const isCurrent = () => evidenceProject.current === projectId && request === evidenceRequest.current;
				void api<{ kind: NonNullable<EvidenceFocus>["kind"]; batchId: string | null }>(
					`/api/projects/${encodeURIComponent(projectId)}/evidence-reference/${encodeURIComponent(evidenceId)}`,
				)
					.then((reference) => {
						if (!isCurrent()) return;
						if (reference.kind === "audit" || reference.kind === "snapshot") setWebsiteEvidenceId(evidenceId);
						else {
							setEvidenceFocus({ evidenceId, ...reference });
							setView("evidence");
							setSpace("projects");
						}
					})
					.catch((reason) => {
						if (isCurrent()) setError(reason instanceof Error ? reason.message : "证据定位失败");
					});
			},
			openBatch: (batchId) => {
				setBatchFocus(batchId);
				setView("monitor");
				setSpace("projects");
			},
			openWorkbench: () => {
				setSystemView("mcp");
				setSpace("system");
			},
		}),
		[openSystemView, projectId, viewFilter],
	);

	const loadProjects = useCallback(async () => {
		if (!user) return;
		try {
			const params = new URLSearchParams({
				page: String(projectPagination.page),
				pageSize: String(projectPagination.pageSize),
			});
			if (projectSearch.trim()) params.set("search", projectSearch.trim());
			const result = await api<Paginated<ProjectSummary>>(`/api/projects?${params}`);
			setProjects(result.items);
			setProjectPagination(result);
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : "客户列表加载失败");
		} finally {
			setLoading(false);
		}
	}, [projectPagination.page, projectPagination.pageSize, projectSearch, user]);

	const loadPendingApprovals = useCallback(async () => {
		if (!user) return;
		try {
			const info = await api<McpWorkspaceInfo>("/api/mcp/info");
			setPendingApprovals(info.pendingApprovals.total);
		} catch {
			// 静默忽略徽标刷新失败，不干扰主看板
		}
	}, [user]);

	const loadProject = useCallback(async (id: string) => {
		setError(null);
		try {
			const detail = await api<Project>(`/api/projects/${id}`);
			setProject(detail);
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : "客户看板加载失败");
		}
	}, []);

	const refreshAuth = useCallback(async (options?: { initial?: boolean }) => {
		try {
			const result = await api<{ user: UserIdentity }>("/api/auth/me");
			setUser(result.user);
			setError(null);
			return true;
		} catch (reason) {
			if (reason instanceof ApiError && reason.status === 401) {
				setUser(null);
				setProjects([]);
				setProjectId(null);
				setProject(null);
				return false;
			}
			if (!options?.initial) setError(reason instanceof Error ? reason.message : "登录状态同步失败");
			return false;
		} finally {
			if (options?.initial) setAuthReady(true);
		}
	}, []);

	useEffect(() => {
		void refreshAuth({ initial: true });
	}, [refreshAuth]);

	useEffect(() => {
		if (!user) return;
		const refresh = () => {
			if (document.visibilityState !== "hidden") {
				void refreshAuth();
				void loadPendingApprovals();
			}
		};
		const timer = window.setInterval(refresh, 20_000);
		window.addEventListener("focus", refresh);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", refresh);
		};
	}, [loadPendingApprovals, refreshAuth, user]);

	useEffect(() => {
		if (user) {
			void loadProjects();
			void loadPendingApprovals();
		} else if (authReady) {
			setLoading(false);
		}
	}, [authReady, loadPendingApprovals, loadProjects, user]);

	useEffect(() => {
		if (user && projectId) void loadProject(projectId);
	}, [loadProject, projectId, user]);

	const refreshCurrentProject = useCallback(async () => {
		if (projectId) await loadProject(projectId);
		await Promise.all([loadProjects(), loadPendingApprovals()]);
	}, [loadPendingApprovals, loadProject, loadProjects, projectId]);

	async function logout() {
		await post("/api/auth/logout");
		setUser(null);
		setProjects([]);
		setProjectId(null);
		setProject(null);
		setSpace("projects");
	}

	if (!authReady)
		return (
			<main className="page-loading">
				<BrandLoading label="正在连接 ZZ Geo 看板" />
			</main>
		);
	if (!user)
		return (
			<Login
				error={error}
				onLogin={(nextUser) => {
					setUser(nextUser);
					setLoading(true);
				}}
			/>
		);

	if (space === "system") {
		return (
			<AccessContext.Provider value={user}>
				<DashboardModeContext.Provider value={true}>
					<NavigationContext.Provider value={workspaceNavigation}>
						<ManagementWorkspace
							view={systemView}
							user={user}
							spaces={spaces}
							activeSpace="system"
							onSelectSpace={handleSelectSpace}
							onBack={() => setSpace("projects")}
							onSelectView={openSystemView}
							onLogout={logout}
							approvalsTab={approvalsTab}
							onApprovalsTabChange={setApprovalsTab}
							logsTab={logsTab}
							onLogsTabChange={setLogsTab}
							project={project}
						/>
					</NavigationContext.Provider>
				</DashboardModeContext.Provider>
			</AccessContext.Provider>
		);
	}

	if (!projectId) {
		return (
			<AccessContext.Provider value={user}>
				<DashboardModeContext.Provider value={true}>
					<NavigationContext.Provider value={workspaceNavigation}>
						{loading ? (
							<main className="page-loading">
								<BrandLoading label="正在加载客户看板" />
							</main>
						) : (
							<ProjectHome
								account={<AccountControl user={user} onLogout={logout} />}
								projects={projects}
								spaces={spaces}
								activeSpace="projects"
								onSelectSpace={handleSelectSpace}
								onOpenSettings={() => openSystemView("settings")}
								onOpenMcp={() => openSystemView("mcp")}
								onOpenApprovals={() => openSystemView("approvals")}
								pendingApprovalCount={pendingApprovals}
								pagination={projectPagination}
								search={projectSearch}
								onSearch={(value) => {
									setProjectSearch(value);
									setProjectPagination((current) => ({ ...current, page: 1 }));
								}}
								onPage={(page) => setProjectPagination((current) => ({ ...current, page }))}
								onPageSize={(pageSize) => setProjectPagination((current) => ({ ...current, page: 1, pageSize }))}
								onOpen={(id) => {
									setProjectId(id);
									setWebsiteEvidenceId(null);
									setView("overview");
									setSpace("projects");
								}}
								error={error}
							/>
						)}
					</NavigationContext.Provider>
				</DashboardModeContext.Provider>
			</AccessContext.Provider>
		);
	}

	if (!project)
		return (
			<main className="page-loading">
				<BrandLoading label="正在打开客户看板" />
			</main>
		);

	const accountSlot = (
		<div className="topbar-account-cluster">
			{pendingApprovals > 0 && (
				<Button size="small" icon={<IconShieldCheck size={14} />} onClick={() => openSystemView("approvals")}>
					待审批 ({pendingApprovals})
				</Button>
			)}
			<AccountControl user={user} onLogout={logout} />
		</div>
	);

	return (
		<AccessContext.Provider value={user}>
			<DashboardModeContext.Provider value={true}>
				<ProjectReadOnlyContext.Provider value={project.status === "archived"}>
					<NavigationContext.Provider value={workspaceNavigation}>
						<AppShell
							project={project}
							view={view}
							navigation={projectDashboardNav}
							spaces={spaces}
							activeSpace="projects"
							onSelectSpace={handleSelectSpace}
							error={error}
							account={accountSlot}
							onSwitchProject={() => {
								setProjectId(null);
								setProject(null);
								setWebsiteEvidenceId(null);
							}}
							onSelectView={(nextView) => {
								setViewFilter(null);
								setView(nextView);
								void loadProject(project.id);
							}}
						>
							<ViewBoundary resetKey={`${project.id}:${view}`}>
								{view === "overview" && <Overview project={project} refresh={refreshCurrentProject} />}
								{view === "monitor" && (
									<Monitoring
										project={project}
										refresh={refreshCurrentProject}
										focusBatchId={batchFocus}
										onConsumeFocus={() => setBatchFocus(null)}
									/>
								)}
								{view === "evidence" && (
									<Evidence project={project} focus={evidenceFocus} onConsumeFocus={() => setEvidenceFocus(null)} />
								)}
								{view === "auditDiagnosis" && (
									<AuditDiagnosisHub
										project={project}
										tab={auditDiagnosisTab}
										onTabChange={setAuditDiagnosisTab}
										refresh={refreshCurrentProject}
									/>
								)}
								{view === "contentHub" && (
									<ContentHub project={project} tab={contentHubTab} onTabChange={setContentHubTab} />
								)}
								{view === "reportHub" && (
									<ReportHub project={project} tab={reportHubTab} onTabChange={setReportHubTab} />
								)}
							</ViewBoundary>
						</AppShell>
						{websiteEvidenceId && (
							<WebsiteEvidenceViewer
								projectId={project.id}
								evidenceId={websiteEvidenceId}
								onClose={() => setWebsiteEvidenceId(null)}
							/>
						)}
					</NavigationContext.Provider>
				</ProjectReadOnlyContext.Provider>
			</DashboardModeContext.Provider>
		</AccessContext.Provider>
	);
}
