import {
	IconArrowRight,
	IconChevronRight,
	IconCpu,
	IconHelpCircle,
	IconPlus,
	IconSearch,
	IconSettings,
} from "@tabler/icons-react";
import { Card, Input, Space, Tag, Typography } from "antd";
import type { ReactNode } from "react";
import { Button, usePermission } from "../access";
import type { Paginated, ProjectSummary, View, WorkspaceSpace } from "../types";
import { Empty, FilterBar, Notice, Pagination, shortDate } from "../ui/primitives";
import { CreateProject } from "./CreateProject";
import { SpaceSwitcher, type SpaceSwitcherItem } from "./Shell";
import "./ProjectHome.css";

export function ProjectHome({
	account,
	projects,
	spaces,
	activeSpace,
	onSelectSpace,
	onOpenSettings,
	onOpenAgentSpace,
	pagination,
	search,
	onSearch,
	onPage,
	onPageSize,
	onOpen,
	onCreate,
	creating,
	onClose,
	onCreated,
	error,
}: {
	account: ReactNode;
	projects: ProjectSummary[];
	spaces: SpaceSwitcherItem[];
	activeSpace: WorkspaceSpace;
	onSelectSpace(space: WorkspaceSpace): void;
	onOpenSettings?: () => void;
	onOpenAgentSpace?: () => void;
	pagination: Paginated<ProjectSummary>;
	search: string;
	onSearch(value: string): void;
	onPage(page: number): void;
	onPageSize(pageSize: number): void;
	onOpen(id: string): void;
	onCreate(): void;
	creating: boolean;
	onClose(): void;
	onCreated(id: string): void;
	error: string | null;
}) {
	const canCreate = usePermission("project.create");
	const showOnboarding = !search && projects.length === 0;
	return (
		<main className="project-home">
			<header>
				<div className="project-home-brand-row">
					<div className="brand">
						<span className="brand-mark">Z</span>
						<div>
							<strong>ZZ Geo</strong>
							<small>GEO 与多 Agent 平台</small>
						</div>
					</div>
					<SpaceSwitcher spaces={spaces} activeSpace={activeSpace} onSelectSpace={onSelectSpace} />
				</div>
				<div className="home-actions">
					<Space size="middle" wrap>
						<Button variant="secondary" icon={<IconHelpCircle size={17} />} href="/help/" target="_blank">
							帮助
						</Button>
						<Button permission="project.create" icon={<IconPlus size={17} />} onClick={onCreate}>
							新建客户
						</Button>
						{account}
					</Space>
				</div>
			</header>
			<section className="home-title">
				<div>
					<h1>客户工作台</h1>
					<p className="muted">选择客户进入独立的 GEO 监测、诊断、内容与复测空间；客户之间按访问范围严格隔离。</p>
				</div>
			</section>
			{showOnboarding && (
				<section className="onboarding-strip" aria-label="首次使用指引">
					<div className="onboarding-step">
						<span className="onboarding-step-index">1</span>
						<div className="onboarding-step-body">
							<strong>配置平台 API 与模型</strong>
							<p>在平台设置中填写 HRouter 及五大国产 AI 平台密钥并测试连通性。</p>
						</div>
						{onOpenSettings && (
							<Button variant="secondary" size="small" icon={<IconSettings size={14} />} onClick={onOpenSettings}>
								平台设置
							</Button>
						)}
					</div>
					<div className="onboarding-step">
						<span className="onboarding-step-index">2</span>
						<div className="onboarding-step-body">
							<strong>新建首个客户并建档</strong>
							<p>录入客户名称、行业与官网，联网确认竞品与监测问题后即可跑基线。</p>
						</div>
						{canCreate && (
							<Button size="small" icon={<IconPlus size={14} />} onClick={onCreate}>
								新建客户
							</Button>
						)}
					</div>
					<div className="onboarding-step">
						<span className="onboarding-step-index">3</span>
						<div className="onboarding-step-body">
							<strong>可选：接入多 Agent 与本地 Runner</strong>
							<p>在 Agent 协作空间注册外部 CLI Agent、管理 Vault 知识库与浏览器/评论闭环。</p>
						</div>
						{onOpenAgentSpace && (
							<Button variant="secondary" size="small" icon={<IconCpu size={14} />} onClick={onOpenAgentSpace}>
								Agent 协作
								<IconArrowRight size={13} />
							</Button>
						)}
					</div>
				</section>
			)}
			<FilterBar
				extra={<span className="project-home-count">{pagination.total ? `共 ${pagination.total} 个客户` : ""}</span>}
			>
				<Input
					className="project-home-search"
					allowClear
					prefix={<IconSearch size={16} />}
					value={search}
					onChange={(event) => onSearch(event.target.value)}
					placeholder="按客户名或域名筛选"
				/>
			</FilterBar>
			{error && <Notice type="error" message={error} />}
			{projects.length === 0 ? (
				<Empty
					title={search ? "没有找到匹配的客户" : "还没有客户项目"}
					detail={search ? "请换个名称或域名搜索。" : "新建客户后即可设置监测问题，官网可稍后补充。"}
					action={
						<Button permission="project.create" icon={<IconPlus size={17} />} onClick={onCreate}>
							新建第一个客户
						</Button>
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
									{project.status === "archived" ? "已封档" : project.status === "active" ? "已建档" : "待建档"}
								</Tag>
								<IconChevronRight className="card-arrow" size={20} />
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
					{canCreate && (
						<Card
							className="project-home-card project-home-card-new"
							role="button"
							tabIndex={0}
							aria-label="新建客户"
							onClick={onCreate}
							onKeyDown={(event) => {
								if (event.key === "Enter" || event.key === " ") {
									event.preventDefault();
									onCreate();
								}
							}}
						>
							<IconPlus size={30} strokeWidth={1.6} />
							<Typography.Text strong>新建客户</Typography.Text>
							<Typography.Text type="secondary">添加客户资料</Typography.Text>
						</Card>
					)}
				</div>
			)}
			<Pagination {...pagination} onPage={onPage} onPageSize={onPageSize} />
			<CreateProject open={creating} onClose={onClose} onCreated={onCreated} />
		</main>
	);
}
export type ProjectHomeLegacyProps = { onManage?(view: View): void };
