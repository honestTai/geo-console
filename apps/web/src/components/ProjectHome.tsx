import {
	IconArrowRight,
	IconChevronRight,
	IconPlugConnected,
	IconSearch,
	IconSettings,
	IconShieldCheck,
} from "@tabler/icons-react";
import { Card, Input, Tag, Typography } from "antd";
import type { ReactNode } from "react";
import { Button } from "../access";
import type { Paginated, ProjectSummary, WorkspaceSpace } from "../types";
import { Empty, Notice, Pagination, shortDate } from "../ui/primitives";
import { SpaceSwitcher, type SpaceSwitcherItem } from "./Shell";
import "./ProjectHome.css";

export function ProjectHome({
	account,
	projects,
	spaces,
	activeSpace,
	onSelectSpace,
	onOpenSettings,
	onOpenMcp,
	onOpenApprovals,
	pendingApprovalCount = 0,
	pagination,
	search,
	onSearch,
	onPage,
	onPageSize,
	onOpen,
	error,
}: {
	account: ReactNode;
	projects: ProjectSummary[];
	spaces: SpaceSwitcherItem[];
	activeSpace: WorkspaceSpace;
	onSelectSpace(space: WorkspaceSpace): void;
	onOpenSettings?: () => void;
	onOpenMcp?: () => void;
	onOpenApprovals?: () => void;
	pendingApprovalCount?: number;
	pagination: Paginated<ProjectSummary>;
	search: string;
	onSearch(value: string): void;
	onPage(page: number): void;
	onPageSize(pageSize: number): void;
	onOpen(id: string): void;
	error: string | null;
}) {
	const showOnboarding = !search && projects.length === 0;
	return (
		<div className="project-home-shell">
			<header className="project-home-topbar">
				<div className="project-home-brand-row">
					<div className="brand">
						<span className="brand-mark">Z</span>
						<div>
							<strong>ZZ Geo</strong>
							<small>GEO 看板 · MCP</small>
						</div>
					</div>
					<SpaceSwitcher spaces={spaces} activeSpace={activeSpace} onSelectSpace={onSelectSpace} />
				</div>
				<div className="home-actions">
					{onOpenApprovals && pendingApprovalCount > 0 && (
						<Button size="small" icon={<IconShieldCheck size={15} />} onClick={onOpenApprovals}>
							待审批 ({pendingApprovalCount})
						</Button>
					)}
					{onOpenMcp && (
						<Button variant="secondary" size="small" icon={<IconPlugConnected size={15} />} onClick={onOpenMcp}>
							MCP 接入
						</Button>
					)}
					{account}
				</div>
			</header>
			<main className="project-home-body">
				<section className="home-title-row">
					<div>
						<h1>客户看板</h1>
						<p className="muted">
							点击客户查看可见度趋势、引用证据与复测报告；客户建档、监测配置与任务执行均由本地 Agent 通过 MCP 完成。
						</p>
					</div>
					<Input
						className="project-home-search"
						allowClear
						prefix={<IconSearch size={15} />}
						value={search}
						onChange={(event) => onSearch(event.target.value)}
						placeholder="按客户名或域名筛选"
					/>
				</section>
				{showOnboarding && (
					<section className="onboarding-strip" aria-label="首次使用指引">
						<div className="onboarding-step">
							<div className="onboarding-step-head">
								<span className="onboarding-step-index">1</span>
								<strong>配置平台密钥</strong>
							</div>
							<p>在「密钥与模型」填写五大 AI 平台与 HRouter 密钥并测试连通性。</p>
							{onOpenSettings && (
								<Button variant="secondary" size="small" icon={<IconSettings size={14} />} onClick={onOpenSettings}>
									密钥与模型
								</Button>
							)}
						</div>
						<div className="onboarding-step">
							<div className="onboarding-step-head">
								<span className="onboarding-step-index">2</span>
								<strong>挂载本地 Agent MCP</strong>
							</div>
							<p>复制 MCP JSON 到 Claude Code / Cursor / Antigravity，让 Agent 创建客户并跑基线。</p>
							{onOpenMcp && (
								<Button size="small" icon={<IconPlugConnected size={14} />} onClick={onOpenMcp}>
									获取 MCP 配置
								</Button>
							)}
						</div>
						<div className="onboarding-step">
							<div className="onboarding-step-head">
								<span className="onboarding-step-index">3</span>
								<strong>在此看数与审批</strong>
							</div>
							<p>在看板查看指标、证据与 PDF 报告，在「审批中心」裁决高风险门禁与对外草稿。</p>
							{onOpenApprovals && (
								<Button variant="secondary" size="small" icon={<IconShieldCheck size={14} />} onClick={onOpenApprovals}>
									审批中心
									<IconArrowRight size={13} />
								</Button>
							)}
						</div>
					</section>
				)}
				{pagination.total > 0 && <p className="project-home-count">共 {pagination.total} 个客户</p>}
				{error && <Notice type="error" message={error} />}
				{projects.length === 0 ? (
					<Empty
						compact
						title={search ? "没有找到匹配的客户" : "还没有客户项目"}
						detail={
							search
								? "请换个名称或域名搜索。"
								: "挂载本地 zz-geo-mcp 后，直接让你的本地 Agent 调用 geo_create_project 创建客户，客户卡片会自动出现在这里。"
						}
						action={
							onOpenMcp ? (
								<Button icon={<IconPlugConnected size={16} />} onClick={onOpenMcp}>
									查看 MCP 接入配置
								</Button>
							) : undefined
						}
					/>
				) : (
					<div className="project-grid">
						{projects.map((project) => (
							<Card
								key={project.id}
								className="project-home-card"
								hoverable
								role="button"
								tabIndex={0}
								aria-label={`打开客户 ${project.name}`}
								onClick={() => onOpen(project.id)}
								onKeyDown={(event) => {
									if (event.key === "Enter" || event.key === " ") {
										event.preventDefault();
										onOpen(project.id);
									}
								}}
							>
								<div className="project-home-card-head">
									<Tag>
										{project.status === "archived" ? "已封档" : project.status === "active" ? "活跃监测" : "待激活"}
									</Tag>
									<IconChevronRight className="card-arrow" size={18} />
								</div>
								<Typography.Title level={5} className="project-home-card-name" ellipsis={{ tooltip: project.name }}>
									{project.name}
								</Typography.Title>
								<Typography.Text type="secondary">{project.domain || "暂未填写官网"}</Typography.Text>
								<div className="project-home-card-stats">
									<div>
										<span>地区</span>
										<b>{project.region}</b>
									</div>
									<div>
										<span>批次</span>
										<b>{project.batch_count ?? 0}</b>
									</div>
									<div>
										<span>最近监测</span>
										<b>{shortDate(project.last_batch_at)}</b>
									</div>
								</div>
							</Card>
						))}
					</div>
				)}
				<Pagination {...pagination} onPage={onPage} onPageSize={onPageSize} />
			</main>
		</div>
	);
}
