import { IconBuilding, IconCpu, IconSettings } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessContext, hasPermission, ProjectReadOnlyContext } from "./access";
import { ApiError, api, post } from "./api";
import { AccountControl, Login } from "./components/Login";
import { ManagementWorkspace } from "./components/Management";
import { ProjectHome } from "./components/ProjectHome";
import { AppShell, type ShellNavigationItem, type SpaceSwitcherItem } from "./components/Shell";
import { ViewBoundary } from "./components/ViewBoundary";
import { WebsiteAudit } from "./components/WebsiteAudit";
import { WebsiteEvidenceViewer } from "./components/WebsiteEvidenceViewer";
import {
	AgentPlatform,
	Articles,
	Attribution,
	CustomerKnowledge,
	CustomerManagement,
	Diagnosis,
	Evidence,
	Monitoring,
	Onboarding,
	Overview,
	Publications,
	Remediation,
	Report,
	Workbench,
} from "./lazy-views";
import {
	type AgentSectionKey,
	DEFAULT_PAGE_SIZE,
	managementViews,
	type NavigationItem,
	type Paginated,
	type Project,
	type ProjectSummary,
	systemManagementViews,
	type UserIdentity,
	type View,
	type WorkspaceSpace,
} from "./types";
import { BrandLoading } from "./ui/BrandLoading";
import { type EvidenceFocus, NavigationContext, type WorkspaceNavigation } from "./ui/navigation";
import {
	agentSectionItems,
	navigationIcons,
	projectPagePermissions,
	projectViewGroup,
	views,
} from "./ui/workspace-views";

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Top-level application state keeps authentication and three-space navigation transitions atomic.
export function App() {
	const [user, setUser] = useState<UserIdentity | null>(null);
	const [authReady, setAuthReady] = useState(false);
	const [navigation, setNavigation] = useState<NavigationItem[]>([]);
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
	const [systemView, setSystemView] = useState<View>("customers");
	const [agentSection, setAgentSection] = useState<AgentSectionKey>("gates");
	const [agentScopeToProject, setAgentScopeToProject] = useState(true);
	const [viewFilter, setViewFilter] = useState<string | null>(null);
	const [creating, setCreating] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [evidenceFocus, setEvidenceFocus] = useState<EvidenceFocus>(null);
	const [websiteEvidenceId, setWebsiteEvidenceId] = useState<string | null>(null);
	const [batchFocus, setBatchFocus] = useState<string | null>(null);
	const [workbenchDraft, setWorkbenchDraft] = useState<string | null>(null);

	const availableViews = useMemo(
		() =>
			navigation
				.map((item) => {
					const registered = views.find((viewItem) => viewItem.id === item.navigation_key);
					const entry: ShellNavigationItem<View> | null = registered
						? {
								...registered,
								label: item.label,
								icon: navigationIcons[item.icon_key] ?? registered.icon,
								group: item.group_label,
							}
						: null;
					return entry;
				})
				.filter((item): item is ShellNavigationItem<View> => item !== null),
		[navigation],
	);

	const projectViews = useMemo(
		() =>
			availableViews
				.filter((item) => !managementViews.includes(item.id))
				.map((item) => ({
					...item,
					group: projectViewGroup[item.id] ?? item.group ?? "客户工作台",
				})),
		[availableViews],
	);

	const systemViews = useMemo(
		() => availableViews.filter((item) => systemManagementViews.includes(item.id)),
		[availableViews],
	);

	const canAccessAgentSpace = useMemo(
		() => availableViews.some((item) => item.id === "agentPlatform"),
		[availableViews],
	);

	const spaces = useMemo<SpaceSwitcherItem[]>(() => {
		const items: SpaceSwitcherItem[] = [];
		if (projectViews.length > 0 || availableViews.some((item) => item.id === "customers"))
			items.push({ id: "projects", label: "客户工作台", icon: IconBuilding });
		if (canAccessAgentSpace) items.push({ id: "agent", label: "Agent 协作", icon: IconCpu });
		if (systemViews.length > 0) items.push({ id: "system", label: "系统管理", icon: IconSettings });
		return items;
	}, [availableViews, canAccessAgentSpace, projectViews.length, systemViews.length]);

	const handleSelectSpace = useCallback(
		(nextSpace: WorkspaceSpace) => {
			setViewFilter(null);
			setSpace(nextSpace);
			if (nextSpace === "system" && systemViews.length && !systemViews.some((item) => item.id === systemView)) {
				setSystemView(systemViews[0].id);
			}
			if (nextSpace === "agent" && project) {
				setAgentScopeToProject(true);
			}
		},
		[project, systemView, systemViews],
	);

	const workspaceNavigation = useMemo<WorkspaceNavigation>(
		() => ({
			openView: (next, filter) => {
				setViewFilter(filter ?? null);
				if (next === "agentPlatform") {
					setSpace("agent");
					return;
				}
				if (systemManagementViews.includes(next)) {
					setSystemView(next);
					setSpace("system");
					return;
				}
				setView(next);
				setSpace("projects");
			},
			viewFilter,
			openProjectList: () => {
				setProjectId(null);
				setProject(null);
				setSpace("projects");
			},
			openAgentSection: (section = "gates") => {
				if (!canAccessAgentSpace) return;
				setAgentSection(section);
				setAgentScopeToProject(Boolean(projectId));
				setSpace("agent");
			},
			openSystemView: (next) => {
				if (!systemViews.some((item) => item.id === next)) return;
				setSystemView(next);
				setSpace("system");
			},
			panelViews: projectViews.map((item) => ({ id: item.id, label: item.label })),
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
							if (!projectViews.some((item) => item.id === "evidence")) {
								setError("当前账号没有证据中心的查看权限，请联系管理员授权；没有打开其他记录作为替代。");
								return;
							}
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
			openWorkbench: (message) => {
				setWorkbenchDraft(message ?? null);
				setView("workbench");
				setSpace("projects");
			},
		}),
		[canAccessAgentSpace, projectId, projectViews, systemViews, viewFilter],
	);

	const loadProjects = useCallback(async () => {
		if (!user) return;
		const canReadProjects =
			user.isSuperAdmin ||
			user.permissions.includes("page.customers") ||
			projectPagePermissions.some((permission) => user.permissions.includes(permission));
		if (!canReadProjects) {
			setProjects([]);
			setLoading(false);
			return;
		}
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
			setError(reason instanceof Error ? reason.message : "项目加载失败");
		} finally {
			setLoading(false);
		}
	}, [projectPagination.page, projectPagination.pageSize, projectSearch, user]);

	const loadNavigation = useCallback(async () => {
		if (!user) return;
		try {
			const result = await api<{ items: NavigationItem[] }>("/api/rbac/navigation");
			setNavigation(result.items);
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : "导航权限加载失败");
		}
	}, [user]);

	const loadProject = useCallback(async () => {
		if (!projectId) return;
		try {
			const nextProject = await api<Project>(`/api/projects/${projectId}`);
			if (evidenceProject.current === projectId) setProject(nextProject);
		} catch (reason) {
			if (evidenceProject.current !== projectId) return;
			setError(reason instanceof Error ? reason.message : "项目加载失败");
			if (reason instanceof ApiError && reason.status === 404) {
				setProjectId(null);
				setProject(null);
			}
		}
	}, [projectId]);

	useEffect(() => {
		if (!projectId) return;
		const refresh = () => {
			if (document.visibilityState !== "hidden") void loadProject();
		};
		const timer = window.setInterval(refresh, 15_000);
		window.addEventListener("focus", refresh);
		return () => {
			clearInterval(timer);
			window.removeEventListener("focus", refresh);
		};
	}, [projectId, loadProject]);

	useEffect(() => {
		api<{ user: UserIdentity }>("/api/auth/me")
			.then((result) => setUser(result.user))
			.catch((reason) => {
				if (!(reason instanceof ApiError) || reason.status !== 401)
					setError(reason instanceof Error ? reason.message : "身份检查失败");
			})
			.finally(() => setAuthReady(true));
	}, []);

	useEffect(() => {
		void loadNavigation();
	}, [loadNavigation]);

	const signedInId = user?.id;
	useEffect(() => {
		if (!signedInId) return;
		const controller = new AbortController();
		let pending = false;
		const refreshIdentity = async () => {
			if (pending || document.visibilityState === "hidden") return;
			pending = true;
			try {
				const result = await api<{ user: UserIdentity }>("/api/auth/me", { signal: controller.signal });
				if (controller.signal.aborted) return;
				setUser((current) => (JSON.stringify(current) === JSON.stringify(result.user) ? current : result.user));
			} catch (reason) {
				if (!controller.signal.aborted && reason instanceof ApiError && reason.status === 401) {
					setUser(null);
					setNavigation([]);
					setProjectId(null);
					setProject(null);
				}
			} finally {
				pending = false;
			}
		};
		const timer = window.setInterval(() => void refreshIdentity(), 15_000);
		const onFocus = () => void refreshIdentity();
		window.addEventListener("focus", onFocus);
		document.addEventListener("visibilitychange", onFocus);
		return () => {
			controller.abort();
			clearInterval(timer);
			window.removeEventListener("focus", onFocus);
			document.removeEventListener("visibilitychange", onFocus);
		};
	}, [signedInId]);

	useEffect(() => {
		if (!user || !projectId) return;
		if (
			(!user.isSuperAdmin && !projectPagePermissions.some((permission) => user.permissions.includes(permission))) ||
			(!user.allProjects && !user.projectIds.includes(projectId))
		) {
			setProjectId(null);
			setProject(null);
		}
	}, [user, projectId]);

	useEffect(() => {
		void loadProjects();
	}, [loadProjects]);

	useEffect(() => {
		void loadProject();
	}, [loadProject]);

	useEffect(() => {
		if (projectViews.length && !projectViews.some((item) => item.id === view)) {
			setView(projectViews[0].id);
		}
	}, [projectViews, view]);

	useEffect(() => {
		if (systemViews.length && !systemViews.some((item) => item.id === systemView)) {
			setSystemView(systemViews[0].id);
		}
	}, [systemView, systemViews]);

	useEffect(() => {
		if (spaces.length && !spaces.some((item) => item.id === space)) {
			setSpace(spaces[0].id);
		}
	}, [space, spaces]);

	// 切换业务视图时重新拉取项目：Agent、周期监测或其他成员在别的页面创建的批次/任务不能停留在打开项目时的快照里
	const projectLoaded = project !== null && project.id === projectId;
	// biome-ignore lint/correctness/useExhaustiveDependencies: view 与 space 是触发时机；首次加载由 loadProject 的 effect 负责
	useEffect(() => {
		if (projectLoaded && space === "projects") void loadProject();
	}, [view, space]);

	// 切换视图时清掉报告页 Anchor 留下的 location.hash，避免残留到其他页面
	// biome-ignore lint/correctness/useExhaustiveDependencies: view 与 space 是触发时机，effect 只操作 window.location
	useEffect(() => {
		if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
	}, [view, space, systemView, agentSection]);

	async function logoutUser() {
		await post("/api/auth/logout");
		setUser(null);
		setNavigation([]);
		setProjects([]);
		setProjectId(null);
		setProject(null);
		setSpace("projects");
		setLoading(false);
	}

	if (!authReady || (user && loading))
		return (
			<main className="zz-loading-screen">
				<BrandLoading label="正在打开 ZZ Geo" />
			</main>
		);
	if (!user)
		return (
			<Login
				error={error}
				onLogin={(identity) => {
					setError(null);
					setLoading(true);
					setUser(identity);
				}}
			/>
		);
	if (!user.isSuperAdmin && !user.permissions.some((permission) => permission.startsWith("page.")))
		return (
			<main className="center">
				<h1>当前账号尚未获得页面权限</h1>
				<p>请联系系统管理员分配角色与客户访问范围；权限更新后页面会自动刷新。</p>
				<AccountControl user={user} onLogout={logoutUser} />
			</main>
		);

	const customerContent = (
		<CustomerManagement
			organizationName={user.organizationName}
			canOpenWorkspace={projectViews.length > 0}
			onOpenProject={(id) => {
				const next = projectViews[0];
				if (next) {
					setView(next.id);
					setProjectId(id);
					setSpace("projects");
				}
			}}
			onCreated={async () => {
				const result = await api<{ user: UserIdentity }>("/api/auth/me");
				setUser(result.user);
				await loadProjects();
			}}
			onChanged={async () => {
				await loadProjects();
				await loadProject();
			}}
		/>
	);

	let content: React.ReactNode;
	if (space === "agent" && canAccessAgentSpace) {
		const scopedProject = agentScopeToProject ? project : null;
		content = (
			<AppShell<AgentSectionKey>
				project={null}
				view={agentSection}
				navigation={agentSectionItems}
				spaces={spaces}
				activeSpace="agent"
				onSelectSpace={handleSelectSpace}
				error={error}
				title="Agent 协作"
				subtitle={scopedProject ? undefined : "多 CLI Agent、本地 Runner、Vault 与自动闭环"}
				switchLabel={project ? `返回 ${project.name}` : "返回客户列表"}
				contextExtra={
					scopedProject ? (
						<span className="topbar-context-pill">
							当前客户：{scopedProject.name}
							<button type="button" onClick={() => setAgentScopeToProject(false)}>
								查看全部客户
							</button>
						</span>
					) : project ? (
						<span className="topbar-context-pill">
							全部客户视角
							<button type="button" onClick={() => setAgentScopeToProject(true)}>
								仅看 {project.name}
							</button>
						</span>
					) : undefined
				}
				account={<AccountControl user={user} onLogout={logoutUser} />}
				onSwitchProject={() => setSpace("projects")}
				onSelectView={setAgentSection}
			>
				<ViewBoundary resetKey={`agent:${agentSection}:${scopedProject?.id ?? "all"}`}>
					<AgentPlatform project={scopedProject} controlledSection={agentSection} onSectionChange={setAgentSection} />
				</ViewBoundary>
			</AppShell>
		);
	} else if (space === "system" && systemViews.length > 0) {
		content = (
			<ViewBoundary resetKey={`system:${systemView}`}>
				<ManagementWorkspace
					view={systemView}
					user={user}
					navigation={availableViews}
					spaces={spaces}
					activeSpace="system"
					onSelectSpace={handleSelectSpace}
					onBack={() => setSpace("projects")}
					onSelectView={setSystemView}
					onLogout={logoutUser}
					customerContent={customerContent}
				/>
			</ViewBoundary>
		);
	} else if (!projectId) {
		const settingsPermitted = systemViews.some((item) => item.id === "settings");
		content = (
			<ProjectHome
				account={<AccountControl user={user} onLogout={logoutUser} />}
				projects={projects}
				spaces={spaces}
				activeSpace="projects"
				onSelectSpace={handleSelectSpace}
				onOpenSettings={
					settingsPermitted
						? () => {
								setSystemView("settings");
								setSpace("system");
							}
						: undefined
				}
				onOpenAgentSpace={
					canAccessAgentSpace
						? () => {
								setAgentSection("gates");
								setSpace("agent");
							}
						: undefined
				}
				pagination={projectPagination}
				search={projectSearch}
				onSearch={(value) => {
					setProjectSearch(value);
					setProjectPagination((current) => ({ ...current, page: 1 }));
				}}
				onPage={(page) => setProjectPagination((current) => ({ ...current, page }))}
				onPageSize={(pageSize) => setProjectPagination((current) => ({ ...current, page: 1, pageSize }))}
				onOpen={(id) => {
					setView(projectViews[0]?.id ?? "overview");
					setProjectId(id);
					setSpace("projects");
				}}
				onCreate={() => setCreating(true)}
				creating={creating}
				onClose={() => setCreating(false)}
				onCreated={(id) => {
					setCreating(false);
					void api<{ user: UserIdentity }>("/api/auth/me")
						.then((result) => {
							setUser(result.user);
							setProjectId(id);
							setSpace("projects");
							void loadProjects();
						})
						.catch((reason) => setError(reason instanceof Error ? reason.message : "新客户已创建，请刷新访问权限"));
				}}
				error={error}
			/>
		);
	} else {
		content = (
			<AppShell
				project={project}
				view={view}
				navigation={projectViews}
				spaces={spaces}
				activeSpace="projects"
				onSelectSpace={handleSelectSpace}
				error={error}
				account={<AccountControl user={user} onLogout={logoutUser} />}
				switchLabel={project ? `切换客户 · ${project.name}` : "返回客户列表"}
				wideWorkspace={view === "workbench"}
				onSwitchProject={() => {
					setProjectId(null);
					setProject(null);
				}}
				onSelectView={(next) => {
					setViewFilter(null);
					setView(next);
				}}
			>
				<ViewBoundary resetKey={`${projectId}:${view}`}>
					<ProjectReadOnlyContext.Provider value={project?.status === "archived"}>
						{!project ? (
							<BrandLoading label="正在读取客户资料" />
						) : !["active", "archived"].includes(project.status) &&
							view !== "workbench" &&
							view !== "customerKnowledge" ? (
							<Onboarding
								project={project}
								refresh={async () => {
									await loadProject();
									await loadProjects();
								}}
							/>
						) : (
							<>
								{view === "workbench" && (
									<Workbench
										project={project}
										initialMessage={workbenchDraft}
										onConsumeInitial={() => setWorkbenchDraft(null)}
										refresh={loadProject}
									/>
								)}
								{view === "overview" && <Overview project={project} refresh={loadProject} />}
								{view === "monitor" && (
									<Monitoring
										project={project}
										refresh={loadProject}
										focusBatchId={batchFocus}
										onConsumeFocus={() => setBatchFocus(null)}
									/>
								)}
								{view === "evidence" && (
									<Evidence project={project} focus={evidenceFocus} onConsumeFocus={() => setEvidenceFocus(null)} />
								)}
								{view === "audit" && <WebsiteAudit project={project} refresh={loadProject} />}
								{websiteEvidenceId && (
									<WebsiteEvidenceViewer
										key={`${project.id}:${websiteEvidenceId}`}
										projectId={project.id}
										evidenceId={websiteEvidenceId}
										onClose={() => setWebsiteEvidenceId(null)}
									/>
								)}
								{view === "diagnosis" && <Diagnosis project={project} refresh={loadProject} />}
								{view === "remediation" && <Remediation project={project} refresh={loadProject} />}
								{view === "attribution" && <Attribution project={project} />}
								{view === "report" && <Report project={project} />}
								{view === "articles" && <Articles project={project} />}
								{view === "customerKnowledge" && <CustomerKnowledge key={project.id} project={project} />}
								{view === "publications" && <Publications key={project.id} project={project} />}
							</>
						)}
					</ProjectReadOnlyContext.Provider>
				</ViewBoundary>
			</AppShell>
		);
	}

	return (
		<AccessContext.Provider value={user}>
			<NavigationContext.Provider value={workspaceNavigation}>{content}</NavigationContext.Provider>
		</AccessContext.Provider>
	);
}
