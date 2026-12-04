import { IconActivity, IconPlugConnected } from "@tabler/icons-react";
import { Alert, Card, Descriptions, Skeleton, Space, Statistic, Tag } from "antd";
import { type ReactNode, useEffect, useState } from "react";
import { Button, useBatch } from "../access";
import { api } from "../api";
import { useDelayedLoading } from "../hooks/useDelayedLoading";
import { type BatchSummary, batchKindLabel, type Project, shortDate, type Task, type TrendResponse } from "../types";
import { BrandLoading } from "../ui/BrandLoading";
import { MetricLabel } from "../ui/MetricLabel";
import { useWorkspaceNavigation } from "../ui/navigation";
import { Empty, percentage, SectionTitle } from "../ui/primitives";
import { LineTrendChart, MentionBarChart, overallMetric, overallPercent, perPlatformMention } from "./charts";
import { Measurement } from "./Measurement";
import { OperationsOverview } from "./OperationsOverview";
import { Page } from "./Page";

export function OverviewKpis({ trends, tasks }: { trends: TrendResponse; tasks: Task[] }) {
	const latest = trends.comparable.at(-1);
	const baseline = trends.comparable.length > 1 ? trends.comparable[0] : null;
	if (!latest) return null;
	const openTasks = tasks.filter((task) => task.status === "todo" || task.status === "in_progress").length;
	const draftPending = tasks.some(
		(task) => task.draft_content && task.status !== "published" && task.status !== "verified" && task.status !== "done",
	);
	const deltaPoints = (key: string): number | null => {
		if (!baseline) return null;
		const before = overallMetric(baseline, key);
		const after = overallMetric(latest, key);
		return before == null || after == null ? null : (after - before) * 100;
	};
	const evidenceCount = latest.metrics.validSamples + latest.metrics.failedSamples;
	const evidenceDelta = baseline
		? evidenceCount - (baseline.metrics.validSamples + baseline.metrics.failedSamples)
		: null;
	const deltaChip = (value: number | null, unit: string) =>
		value == null ? null : value === 0 ? (
			<span className="kpi-delta">与基线持平</span>
		) : (
			<span className={`kpi-delta ${value >= 0 ? "up" : "down"}`}>
				较基线 {value >= 0 ? "+" : ""}
				{value.toFixed(1)}
				{unit}
			</span>
		);
	const batchLabel = (item: TrendResponse["comparable"][number]) =>
		`${batchKindLabel(item.kind as BatchSummary["kind"])} · ${shortDate(item.createdAt)}`;
	return (
		<>
			<div className="kpi-grid">
				<div className="kpi-card">
					<Statistic
						title={<MetricLabel metric="brandMentionRate" />}
						value={percentage(overallMetric(latest, "brandMentionRate"))}
					/>
					{deltaChip(deltaPoints("brandMentionRate"), " 百分点")}
				</div>
				<div className="kpi-card">
					<Statistic
						title={<MetricLabel metric="firstRecommendationRate" />}
						value={percentage(overallMetric(latest, "firstRecommendationRate"))}
					/>
					{deltaChip(deltaPoints("firstRecommendationRate"), " 百分点")}
				</div>
				<div className="kpi-card">
					<Statistic
						title={<MetricLabel metric="citationRate" />}
						value={percentage(overallMetric(latest, "citationRate"))}
					/>
					{deltaChip(deltaPoints("citationRate"), " 百分点")}
				</div>
				<div className="kpi-card">
					<Statistic title="已采集回答" value={evidenceCount} suffix=" 条" />
					{deltaChip(evidenceDelta, " 条")}
				</div>
				<div className="kpi-card">
					<Statistic title="整改任务" value={openTasks} suffix=" 待推进" />
					<span className="kpi-delta">
						{draftPending ? "存在待审内容草稿" : openTasks > 0 ? "由本地 Agent 或人工跟进" : "全部已验收"}
					</span>
				</div>
			</div>
			<p className="kpi-caption muted">
				{baseline
					? `数值来自「${batchLabel(latest)}」，变化相对「${batchLabel(baseline)}」计算。`
					: `数值来自「${batchLabel(latest)}」；完成一次同条件复测后显示较基线的变化。`}
			</p>
		</>
	);
}

export function OverviewTrendPanel({
	latest,
	trends,
	loading,
}: {
	latest: BatchSummary | undefined;
	trends: TrendResponse | null;
	loading: boolean;
}) {
	const navigation = useWorkspaceNavigation();
	let content: ReactNode;
	if (!latest) {
		content = (
			<Empty
				title="还没有监测批次"
				detail="通过本地 Agent 调用 MCP 工具 geo_confirm_project_scope 与 geo_create_capture_batch 后，这里会自动展示核心指标、趋势曲线与平台覆盖。"
				action={
					<Space wrap>
						<Button icon={<IconPlugConnected size={16} />} onClick={() => navigation.openSystemView("mcp")}>
							查看 MCP 接入指引
						</Button>
						<Button
							variant="secondary"
							icon={<IconActivity size={16} />}
							onClick={() => navigation.openView("monitor")}
						>
							查看监测页
						</Button>
					</Space>
				}
			/>
		);
	} else if (loading) {
		content = <BrandLoading label="正在读取趋势" />;
	} else if (!trends || trends.comparable.length === 0) {
		content = (
			<Empty
				compact
				title="暂无可比较的批次数据"
				detail="同配置的正式批次达到正式统计要求后进入趋势；快审和有限结果不连接为趋势。"
			/>
		);
	} else {
		const latestComparable = trends.comparable.at(-1);
		content = (
			<>
				<SectionTitle title="指标趋势" description="同配置批次按时间排列；复测与基线条件一致时才可比较。" />
				{trends.comparable.length < 2 ? (
					<Alert type="info" showIcon title="当前只有一个同配置批次；通过 MCP 完成一次同条件复测后显示趋势曲线。" />
				) : (
					<LineTrendChart
						labels={trends.comparable.map((item) => ({ id: item.id, label: shortDate(item.createdAt) }))}
						series={[
							{
								label: "品牌提及率",
								color: "var(--brand)",
								values: trends.comparable.map((item) => overallPercent(item, "brandMentionRate")),
							},
							{
								label: "首位推荐率",
								color: "var(--ink-3)",
								values: trends.comparable.map((item) => overallPercent(item, "firstRecommendationRate")),
							},
							{
								label: "官网引用率",
								color: "var(--ink-4)",
								values: trends.comparable.map((item) => overallPercent(item, "citationRate")),
							},
						]}
					/>
				)}
				{latestComparable ? (
					<>
						<SectionTitle
							title="平台覆盖"
							description={`「${batchKindLabel(latestComparable.kind as BatchSummary["kind"])} · ${shortDate(latestComparable.createdAt)}」各平台的品牌提及率。`}
						/>
						<MentionBarChart
							items={perPlatformMention(latestComparable.metrics)}
							note="失败平台不进入品牌率分母；未开放来源的平台引用率记为不可用。"
						/>
					</>
				) : null}
			</>
		);
	}
	return <div className="overview-trends">{content}</div>;
}

export function Overview({ project }: { project: Project; refresh(): Promise<void> }) {
	const navigation = useWorkspaceNavigation();
	const latest = project.batches[0];
	const latestId = latest?.id;
	const { batch: latestBatch, setSelected } = useBatch(project, latestId ?? null);
	useEffect(() => {
		setSelected(latestId ?? null);
	}, [latestId, setSelected]);
	const [trends, setTrends] = useState<TrendResponse | null>(null);
	const [trendsLoading, setTrendsLoading] = useState(false);
	const delayedLoading = useDelayedLoading(trendsLoading);
	const showTrendsLoading = trendsLoading && (!trends || delayedLoading);
	useEffect(() => {
		if (!latestId) {
			setTrends(null);
			return;
		}
		let current = true;
		setTrendsLoading(true);
		api<TrendResponse>(`/api/projects/${project.id}/trends/${latestId}`)
			.then((result) => {
				if (current) setTrends(result);
			})
			.catch(() => {
				if (current) setTrends(null);
			})
			.finally(() => {
				if (current) setTrendsLoading(false);
			});
		return () => {
			current = false;
		};
	}, [project.id, latestId]);

	return (
		<Page
			breadcrumb={project.name}
			eyebrow="只读客户看板"
			title="可见度总览"
			description="最新批次核心指标、同配置趋势、平台覆盖与当前客户监测范围摘要（资料与范围变更由本地 Agent 通过 MCP 执行）。"
			extra={
				<Button
					variant="secondary"
					icon={<IconPlugConnected size={15} />}
					onClick={() => navigation.openSystemView("mcp")}
				>
					MCP 接入
				</Button>
			}
		>
			<OperationsOverview key={project.id} projectId={project.id} />
			{showTrendsLoading ? (
				<div className="kpi-grid" aria-hidden="true">
					{["skeleton-a", "skeleton-b", "skeleton-c", "skeleton-d", "skeleton-e"].map((key) => (
						<div className="kpi-card" key={key}>
							<Skeleton active title={false} paragraph={{ rows: 2, width: ["45%", "70%"] }} />
						</div>
					))}
				</div>
			) : latestBatch ? (
				<Measurement key={latestBatch.id} batch={latestBatch} />
			) : null}
			<OverviewTrendPanel latest={latest} trends={trends} loading={showTrendsLoading} />

			<SectionTitle
				title="当前监测范围摘要"
				description="客户资料、品牌别名、竞品与监测问题均通过本地 MCP 维护，此处仅做只读展示。"
			/>
			<Card size="small">
				<Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }}>
					<Descriptions.Item label="客户状态">
						<Tag color={project.status === "active" ? "blue" : project.status === "archived" ? "default" : "gold"}>
							{project.status === "archived"
								? "已封档（只读）"
								: project.status === "active"
									? "活跃监测中"
									: "待通过 MCP 激活"}
						</Tag>
					</Descriptions.Item>
					<Descriptions.Item label="官网域名">{project.domain || "暂未填写"}</Descriptions.Item>
					<Descriptions.Item label="行业 / 地区">
						{project.industry || "未分类"} · {project.region} ({project.language})
					</Descriptions.Item>
					<Descriptions.Item label="品牌别名">
						{project.aliases.length ? project.aliases.join(" / ") : "未配置"}
					</Descriptions.Item>
					<Descriptions.Item label="跟踪竞品">{project.competitors.length} 家</Descriptions.Item>
					<Descriptions.Item label="监测问题">{project.prompts.length} 条</Descriptions.Item>
				</Descriptions>
			</Card>
		</Page>
	);
}
