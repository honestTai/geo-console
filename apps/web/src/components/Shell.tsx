import { IconArrowLeft, IconChevronDown, IconGlobe, IconHelpCircle, IconMenu2 } from "@tabler/icons-react";
import {
	Alert,
	Button as AntdButton,
	ConfigProvider,
	Drawer,
	Dropdown,
	Layout,
	Menu,
	type MenuProps,
	Tag,
	Tooltip,
} from "antd";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { Project, WorkspaceSpace } from "../types";
import "./Shell.css";

export type ShellNavigationItem<Key extends string = string> = {
	id: Key;
	label: string;
	icon: typeof IconGlobe;
	group?: string;
	badge?: number;
};

export type SpaceSwitcherItem = {
	id: WorkspaceSpace;
	label: string;
	icon: typeof IconGlobe;
};

const groupOrder = [
	"概览与助手",
	"监测与诊断",
	"内容与知识",
	"发布与交付",
	"审批与总控",
	"知识与业务闭环",
	"执行与运维",
	"资源与配置",
	"成员与安全",
	"交互预览",
	"客户工作台",
	"Agent 协作",
	"内容与整改",
	"交付与复测",
	"系统管理",
];

type ViewportBand = "drawer" | "rail" | "compact" | "wide";

function readViewportBand(): ViewportBand {
	if (typeof window === "undefined") return "wide";
	const w = window.innerWidth;
	if (w < 768) return "drawer";
	if (w < 960) return "rail";
	if (w < 1200) return "compact";
	return "wide";
}

function useViewportBand(): ViewportBand {
	const [band, setBand] = useState<ViewportBand>(readViewportBand);
	useEffect(() => {
		const onResize = () => setBand(readViewportBand());
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);
	return band;
}

function renderItemLabel(item: ShellNavigationItem<string>): ReactNode {
	if (!item.badge || item.badge <= 0) return item.label;
	return (
		<span className="sider-item-label">
			<span>{item.label}</span>
			<span className="sider-item-badge">{item.badge}</span>
		</span>
	);
}

function buildMenuItems<Key extends string>(
	navigation: ShellNavigationItem<Key>[],
	collapsed: boolean,
): MenuProps["items"] {
	const groups = new Map<string, ShellNavigationItem<Key>[]>();
	for (const item of navigation) {
		const group = item.group ?? "工作台";
		groups.set(group, [...(groups.get(group) ?? []), item]);
	}
	const ordered = [...groups.entries()].sort(
		([left], [right]) =>
			(groupOrder.indexOf(left) === -1 ? 99 : groupOrder.indexOf(left)) -
			(groupOrder.indexOf(right) === -1 ? 99 : groupOrder.indexOf(right)),
	);
	if (ordered.length <= 1 || collapsed)
		return navigation.map((item) => ({
			key: item.id,
			icon: <item.icon size={17} />,
			label: collapsed ? item.label : renderItemLabel(item),
		}));
	return ordered.map(([group, items]) => ({
		type: "group" as const,
		key: `group:${group}`,
		label: group,
		children: items.map((item) => ({
			key: item.id,
			icon: <item.icon size={17} />,
			label: renderItemLabel(item),
		})),
	}));
}

export function SpaceSwitcher({
	spaces,
	activeSpace,
	onSelectSpace,
}: {
	spaces: SpaceSwitcherItem[];
	activeSpace: WorkspaceSpace;
	onSelectSpace(space: WorkspaceSpace): void;
}) {
	if (spaces.length <= 1) return null;
	return (
		<nav className="space-switcher" aria-label="工作空间切换">
			{spaces.map((item) => {
				const Icon = item.icon;
				const active = item.id === activeSpace;
				return (
					<button
						key={item.id}
						type="button"
						className={active ? "space-switcher-btn active" : "space-switcher-btn"}
						aria-current={active ? "page" : undefined}
						onClick={() => onSelectSpace(item.id)}
					>
						<Icon size={15} />
						<span>{item.label}</span>
					</button>
				);
			})}
		</nav>
	);
}

function TopbarContext<Key extends string>({
	project,
	title,
	subtitle,
	contextExtra,
	spaces,
	navigation,
	view,
	onSwitchProject,
	onSelectView,
}: {
	project: Project | null;
	title?: string;
	subtitle?: string;
	contextExtra?: ReactNode;
	spaces?: SpaceSwitcherItem[];
	navigation: ShellNavigationItem<Key>[];
	view: Key;
	onSwitchProject?(): void;
	onSelectView(view: Key): void;
}) {
	const hasSpaces = Boolean(spaces && spaces.length > 1);
	if (!project && !contextExtra && hasSpaces) return null;
	return (
		<div className="topbar-project">
			{onSwitchProject && project ? (
				<button
					className="topbar-customer"
					type="button"
					onClick={onSwitchProject}
					title="切换客户"
					aria-label={`切换客户：${project.name}`}
				>
					<strong>{title ?? project.name}</strong>
				</button>
			) : (
				!hasSpaces && title && <strong className="topbar-static-title">{title}</strong>
			)}
			{project?.domain && (
				<Tag className="topbar-domain" icon={<IconGlobe size={13} />}>
					{project.domain}
				</Tag>
			)}
			{!project && !hasSpaces && subtitle && <span className="topbar-subtitle">{subtitle}</span>}
			{contextExtra}
			{!hasSpaces && navigation.length > 0 && (
				<Dropdown
					menu={{
						items: navigation.map((item) => ({ key: item.id, label: item.label })),
						onClick: ({ key }) => onSelectView(key as Key),
					}}
				>
					<button className="topbar-view" type="button">
						{navigation.find((item) => item.id === view)?.label ?? "工作台"}
						<IconChevronDown size={14} />
					</button>
				</Dropdown>
			)}
		</div>
	);
}

export function AppShell<Key extends string>({
	project,
	view,
	navigation,
	error,
	account,
	title,
	subtitle,
	switchLabel,
	spaces,
	activeSpace,
	onSelectSpace,
	contextExtra,
	wideWorkspace,
	onSwitchProject,
	onSelectView,
	children,
}: {
	project: Project | null;
	view: Key;
	navigation: ShellNavigationItem<Key>[];
	error: string | null;
	account: ReactNode;
	/** 无三空间切换时顶栏显示的标题与说明 */
	title?: string;
	subtitle?: string;
	/** 侧栏顶部切换/返回按钮文案；不传且无项目时不显示 */
	switchLabel?: string;
	/** 顶栏三空间切换器（客户工作台 / Agent 协作 / 系统管理） */
	spaces?: SpaceSwitcherItem[];
	activeSpace?: WorkspaceSpace;
	onSelectSpace?(space: WorkspaceSpace): void;
	/** 顶栏左侧额外上下文胶囊（例如 Agent 空间关联客户筛选） */
	contextExtra?: ReactNode;
	/** 宽屏工作区（如 AI 工作台） */
	wideWorkspace?: boolean;
	onSwitchProject?(): void;
	onSelectView(view: Key): void;
	children: ReactNode;
}) {
	const band = useViewportBand();
	const narrow = band === "drawer";
	const [manualCollapsed, setManualCollapsed] = useState<boolean | null>(null);
	const [drawerOpen, setDrawerOpen] = useState(false);
	const collapsed = manualCollapsed ?? band === "rail";
	const compactSider = collapsed && !narrow;
	const siderWidth = band === "compact" ? 204 : 220;
	const menuItems = useMemo(() => buildMenuItems(navigation, compactSider), [navigation, compactSider]);
	const menu = (
		<ConfigProvider
			theme={{
				components: {
					Menu: {
						itemBg: "#ffffff",
						subMenuItemBg: "#ffffff",
						itemColor: "#475467",
						itemHoverBg: "#f2f4f7",
						itemSelectedBg: "#dbeafe",
						itemSelectedColor: "#1d4ed8",
						groupTitleColor: "#98a2b3",
						itemMarginInline: 0,
						itemHeight: 34,
						iconMarginInlineEnd: 9,
					},
				},
			}}
		>
			<Menu
				className="app-sider-menu"
				theme="light"
				mode="inline"
				inlineIndent={10}
				selectedKeys={[view]}
				items={menuItems}
				onClick={({ key }) => {
					onSelectView(key as Key);
					setDrawerOpen(false);
				}}
			/>
		</ConfigProvider>
	);
	const showSwitch = Boolean(onSwitchProject && (switchLabel || project));
	const siderBody = (
		<div className="app-sider-inner">
			<div className="brand app-sider-brand">
				<span className="brand-mark">Z</span>
				{!compactSider && (
					<div>
						<strong>ZZ Geo</strong>
						<small>GEO 与多 Agent</small>
					</div>
				)}
			</div>
			{showSwitch && onSwitchProject && (
				<Tooltip title={compactSider ? (switchLabel ?? project?.name ?? "客户项目") : undefined} placement="right">
					<button type="button" className="project-switch app-sider-switch" onClick={onSwitchProject}>
						<IconArrowLeft size={15} />
						{!compactSider && <span>{switchLabel ?? project?.name ?? "返回客户列表"}</span>}
					</button>
				</Tooltip>
			)}
			{menu}
		</div>
	);
	return (
		<Layout className="app-shell">
			{narrow ? (
				<Drawer
					className="app-sider-drawer"
					placement="left"
					open={drawerOpen}
					onClose={() => setDrawerOpen(false)}
					size={240}
					styles={{ body: { padding: 0, background: "#ffffff" }, header: { display: "none" } }}
				>
					{siderBody}
				</Drawer>
			) : (
				<Layout.Sider
					className="app-sider"
					theme="light"
					width={siderWidth}
					collapsedWidth={60}
					collapsible
					collapsed={collapsed}
					onCollapse={(next) => setManualCollapsed(next)}
				>
					{siderBody}
				</Layout.Sider>
			)}
			<Layout className="app-main">
				<header className="topbar">
					<div className="topbar-left">
						{narrow && (
							<button type="button" className="topbar-menu" onClick={() => setDrawerOpen(true)} aria-label="打开菜单">
								<IconMenu2 size={19} />
							</button>
						)}
						{spaces && activeSpace && onSelectSpace && (
							<SpaceSwitcher spaces={spaces} activeSpace={activeSpace} onSelectSpace={onSelectSpace} />
						)}
						<TopbarContext
							project={project}
							title={title}
							subtitle={subtitle}
							contextExtra={contextExtra}
							spaces={spaces}
							navigation={navigation}
							view={view}
							onSwitchProject={onSwitchProject}
							onSelectView={onSelectView}
						/>
					</div>
					<div className="topbar-right">
						<Tooltip title="操作手册与帮助">
							<AntdButton
								className="topbar-help"
								type="text"
								size="small"
								icon={<IconHelpCircle size={18} />}
								href="/help/"
								target="_blank"
								aria-label="打开帮助中心"
							/>
						</Tooltip>
						{account}
					</div>
				</header>
				<main className={wideWorkspace || view === "workbench" ? "workspace workspace-wide" : "workspace"}>
					{error && <Alert className="app-shell-alert" type="error" title={error} showIcon />}
					{children}
				</main>
			</Layout>
		</Layout>
	);
}
