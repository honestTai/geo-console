import {
	IconBook2,
	IconCheck,
	IconCopy,
	IconHistory,
	IconPlayerPlay,
	IconPlus,
	IconRefresh,
	IconRoute,
	IconTerminal2,
	IconX,
} from "@tabler/icons-react";
import {
	Alert,
	App,
	Descriptions,
	Drawer,
	Form,
	Input,
	InputNumber,
	Modal,
	Popconfirm,
	Select,
	Switch,
	Table,
	Tabs,
	Tag,
	Timeline,
} from "antd";
import { useCallback, useEffect, useState } from "react";
import { Button, usePermission } from "../access";
import { api, post } from "../api";
import { usePaginated } from "../hooks/usePagination";
import type { AgentSectionKey, Paginated, Project } from "../types";
import { useWorkspaceNavigation } from "../ui/navigation";
import { Empty, FilterBar, IdChip, KpiCard, KpiGrid, Pagination, SectionTitle, shortDate } from "../ui/primitives";
import {
	AutoVerificationTab,
	BrowserCaptureTab,
	CommentsWorkflowTab,
	type PlatformBrowserCaptureRow,
	type PlatformCommentThreadRow,
	type VerificationStatusView,
} from "./AgentPlatformExtensions";
import {
	artifactKindLabels,
	BusinessGatesSection,
	formatIsolationSummary,
	formatTaskBudgetSummary,
	type MissionBudgetView,
	MissionsTab,
	type PlatformDecisionRow,
	type PlatformGateRow,
	type PlatformMissionRow,
	type TaskArtifactRow,
	type TaskToolCallRow,
} from "./AgentPlatformMissions";
import { type PlatformVaultNoteRow, VaultTab } from "./AgentPlatformVault";
import { Page } from "./Page";
import "./AgentPlatform.css";

export type {
	PlatformBrowserCaptureRow,
	PlatformCommentThreadRow,
	PlatformDecisionRow,
	PlatformGateRow,
	PlatformMissionRow,
	PlatformVaultNoteRow,
	VerificationStatusView,
};

export type PlatformOverview = {
	masterAgentId: string | null;
	masterAgentName: string | null;
	masterUpdatedAt: string | null;
	counts: {
		pendingAgents: number;
		pendingGates?: number;
		approvedAgents: number;
		disabledAgents: number;
		activeRunners: number;
		activeRules: number;
		activeMissions?: number;
		vaultNotes?: number;
		pendingVaultRevisions?: number;
		browserCaptures?: number;
		openComments?: number;
		activeVerifications?: number;
		pendingTasks: number;
		leasedTasks: number;
		completedTasks: number;
		failedTasks: number;
	};
};

export type PlatformAgentRow = {
	id: string;
	name: string;
	adapter: "acp" | "cli-exec" | "builtin";
	command: string[];
	capabilities: string[];
	declared_model: { provider?: string; model?: string } | null;
	trust_tier: "T1" | "T2";
	status: "pending" | "approved" | "disabled";
	revision: number;
	approved_by_name: string | null;
	approved_at: string | null;
	created_at: string;
	is_master?: boolean;
};

type AgentVersionRow = {
	id: string;
	revision: number;
	snapshot: Record<string, unknown>;
	actor: { type?: string; id?: string };
	created_at: string;
};

export type PlatformRunnerRow = {
	id: string;
	name: string;
	agent_ids: string[];
	max_concurrency: number;
	status: "active" | "revoked";
	last_seen_at: string | null;
	created_at: string;
};

export type PlatformRuleRow = {
	id: string;
	rule_key: string;
	version: number;
	enabled: boolean;
	match: { source: string; types: string[]; projectId?: string };
	target: { capability: string; agentId?: string; skill?: string };
	group_key: string | null;
	parallel: number;
	tell: "needed" | "always" | "never";
	created_at: string;
};

export type PlatformTaskRow = {
	id: string;
	project_id: string | null;
	project_name: string | null;
	rule_key: string | null;
	rule_version: number | null;
	capability: string;
	skill: string | null;
	agent_id: string | null;
	agent_name: string | null;
	lease_runner_name: string | null;
	status: "pending" | "leased" | "complete" | "failed" | "cancelled";
	attempts: number;
	max_attempts: number;
	budget?: MissionBudgetView;
	input: Record<string, unknown>;
	result: Record<string, unknown> | null;
	last_error: string | null;
	created_at: string;
	completed_at: string | null;
};

type TaskRunRow = {
	id: string;
	attempt: number;
	runner_id: string;
	runner_name: string | null;
	agent_id: string | null;
	agent_name: string | null;
	status: "running" | "complete" | "failed" | "expired";
	tool_calls_count?: number;
	output: Record<string, unknown> | null;
	error: string | null;
	reported_usage: Record<string, unknown> | null;
	isolation_info?: Record<string, unknown> | null;
	started_at: string;
	finished_at: string | null;
};

type TaskEventRow = {
	id: string;
	source: string;
	type: string;
	summary: string;
	link: string | null;
	received_at: string;
};

const adapterLabels: Record<PlatformAgentRow["adapter"], string> = {
	builtin: "内置最小 CLI",
	acp: "ACP 协议进程",
	"cli-exec": "标准 CLI 进程",
};

const trustLabels: Record<PlatformAgentRow["trust_tier"], string> = {
	T1: "T1 受控环境",
	T2: "T2 隔离环境",
};

const agentStatusMeta: Record<PlatformAgentRow["status"], { label: string; color: string }> = {
	pending: { label: "待人工批准", color: "warning" },
	approved: { label: "已批准", color: "success" },
	disabled: { label: "已停用", color: "default" },
};

const taskStatusMeta: Record<PlatformTaskRow["status"], { label: string; color: string }> = {
	pending: { label: "待领取", color: "default" },
	leased: { label: "执行中", color: "processing" },
	complete: { label: "已完成", color: "success" },
	failed: { label: "已失败", color: "error" },
	cancelled: { label: "已取消", color: "default" },
};

const runStatusMeta: Record<TaskRunRow["status"], { label: string; color: string }> = {
	running: { label: "运行中", color: "processing" },
	complete: { label: "已完成", color: "success" },
	failed: { label: "执行失败", color: "error" },
	expired: { label: "租约过期", color: "warning" },
};

const sourceLabels: Record<string, string> = {
	command: "总控指令",
	comment: "读者评论",
	schedule: "定时触发",
	webhook: "外部回调",
	alert: "指标告警",
};

const tellLabels: Record<PlatformRuleRow["tell"], string> = {
	needed: "仅需决策时通知",
	always: "每次完成后通知",
	never: "静默归档",
};

function resolveRunnerApiUrl(): string {
	const desktopOrigin = (globalThis as { __GEO_DESKTOP_SERVER_ORIGIN__?: string }).__GEO_DESKTOP_SERVER_ORIGIN__;
	if (desktopOrigin) return desktopOrigin;
	const origin = globalThis.location?.origin;
	if (!origin || origin === "http://127.0.0.1:3000" || origin === "http://localhost:3000")
		return "http://127.0.0.1:3010";
	return origin;
}

function formatDeclaredModel(model: PlatformAgentRow["declared_model"]): string {
	if (!model || (!model.provider && !model.model)) return "未上报（Agent 自定）";
	return [model.provider, model.model].filter(Boolean).join(" / ");
}

function StructuredValueView({ value }: { value: unknown }) {
	if (value === null || value === undefined) return <span>无</span>;
	if (typeof value !== "object") return <span>{String(value)}</span>;
	const entries = Object.entries(value as Record<string, unknown>);
	if (entries.length === 0) return <span>空对象</span>;
	return (
		<dl className="ap-kv-list">
			{entries.map(([key, item]) => (
				<div key={key} className="ap-kv-item">
					<dt>{key}</dt>
					<dd>
						{typeof item === "object" && item !== null
							? Array.isArray(item)
								? item.join("、")
								: "结构化记录"
							: String(item ?? "-")}
					</dd>
				</div>
			))}
		</dl>
	);
}

function GateTodoTab({
	canApprove,
	canDecideGate,
	onDecisionDone,
}: {
	canApprove: boolean;
	canDecideGate: boolean;
	onDecisionDone(): Promise<void>;
}) {
	const { message } = App.useApp();
	const [busyId, setBusyId] = useState<string | null>(null);
	const pendingList = usePaginated<PlatformAgentRow>(
		(page, pageSize) =>
			api<Paginated<PlatformAgentRow>>(
				`/api/agent-platform/agents?${new URLSearchParams({ page: String(page), pageSize: String(pageSize), status: "pending" })}`,
			),
		[],
	);

	const handleGate = async (agentId: string, action: "approve" | "disable") => {
		setBusyId(agentId);
		try {
			await post(`/api/agent-platform/agents/${encodeURIComponent(agentId)}/${action}`);
			message.success(action === "approve" ? "已人工批准该 Agent 接入" : "已拒绝并停用该 Agent");
			await Promise.all([pendingList.reload(), onDecisionDone()]);
		} catch (error) {
			message.error(error instanceof Error ? error.message : "门禁操作失败");
		} finally {
			setBusyId(null);
		}
	};

	return (
		<>
			<SectionTitle
				title="Agent 接入准入门禁"
				count={pendingList.total}
				description="新注册的 CLI Agent 必须先由人工批准，才能绑定本地 Runner 或参与能力匹配；主控 Agent 不具备代批特权。"
			/>
			{pendingList.error != null ? (
				<Alert
					type="error"
					showIcon
					title={pendingList.error instanceof Error ? pendingList.error.message : "门禁待办读取失败"}
					action={
						<Button variant="secondary" size="small" onClick={() => void pendingList.reload()}>
							重试列表
						</Button>
					}
				/>
			) : !pendingList.loading && pendingList.total === 0 ? (
				<Empty
					compact
					title="当前没有等待人工审批的 Agent 准入事项"
					detail="新注册的 Agent 需要人工批准后才能绑定本地 Runner 或参与任务匹配；主控 Agent 不能代批。"
				/>
			) : (
				<>
					<Table<PlatformAgentRow>
						rowKey="id"
						dataSource={pendingList.items}
						loading={pendingList.loading}
						pagination={false}
						columns={[
							{
								title: "待审 Agent",
								dataIndex: "name",
								render: (name: string, row) => (
									<div>
										<strong>{name}</strong>
										<div>
											<IdChip value={row.id} />
										</div>
									</div>
								),
							},
							{
								title: "接入方式",
								dataIndex: "adapter",
								width: 150,
								render: (v: PlatformAgentRow["adapter"]) => adapterLabels[v] ?? v,
							},
							{
								title: "声明能力",
								dataIndex: "capabilities",
								render: (caps: string[]) => (
									<div className="ap-tag-group">
										{caps.map((cap) => (
											<Tag key={cap}>{cap}</Tag>
										))}
									</div>
								),
							},
							{ title: "Agent 自报模型", dataIndex: "declared_model", width: 180, render: formatDeclaredModel },
							{
								title: "信任层级",
								dataIndex: "trust_tier",
								width: 130,
								render: (v: PlatformAgentRow["trust_tier"]) => trustLabels[v] ?? v,
							},
							{ title: "提交时间", dataIndex: "created_at", width: 130, render: shortDate },
							...(canApprove
								? [
										{
											title: "人工门禁决策",
											key: "actions",
											width: 190,
											render: (_: unknown, row: PlatformAgentRow) => (
												<div className="ap-tag-group">
													<Popconfirm
														title="确认批准该 Agent 接入工作区？"
														onConfirm={() => void handleGate(row.id, "approve")}
													>
														<Button size="small" icon={<IconCheck size={14} />} busy={busyId === row.id}>
															批准接入
														</Button>
													</Popconfirm>
													<Popconfirm
														title="确认停用并拒绝该 Agent？"
														onConfirm={() => void handleGate(row.id, "disable")}
													>
														<Button variant="danger" size="small" icon={<IconX size={14} />} busy={busyId === row.id}>
															停用
														</Button>
													</Popconfirm>
												</div>
											),
										},
									]
								: []),
						]}
					/>
					<Pagination
						page={pendingList.page}
						pageSize={pendingList.pageSize}
						total={pendingList.total}
						totalPages={pendingList.totalPages}
						loading={pendingList.loading}
						onPage={pendingList.setPage}
						onPageSize={pendingList.setPageSize}
					/>
				</>
			)}

			<BusinessGatesSection canDecideGate={canDecideGate} onDecisionDone={onDecisionDone} />
		</>
	);
}

function TaskDetailDrawer({ taskId, onClose }: { taskId: string | null; onClose(): void }) {
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [detail, setDetail] = useState<{
		task: PlatformTaskRow;
		runs: TaskRunRow[];
		events: TaskEventRow[];
		artifacts?: TaskArtifactRow[];
		toolCalls?: TaskToolCallRow[];
	} | null>(null);

	useEffect(() => {
		if (!taskId) {
			setDetail(null);
			return;
		}
		let cancelled = false;
		setLoading(true);
		setError(null);
		void api<{
			task: PlatformTaskRow;
			runs: TaskRunRow[];
			events: TaskEventRow[];
			artifacts?: TaskArtifactRow[];
			toolCalls?: TaskToolCallRow[];
		}>(`/api/agent-platform/tasks/${encodeURIComponent(taskId)}`)
			.then((value) => {
				if (!cancelled) setDetail(value);
			})
			.catch((reason) => {
				if (!cancelled) setError(reason instanceof Error ? reason.message : "任务详情读取失败");
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [taskId]);

	const meta = detail ? taskStatusMeta[detail.task.status] : null;
	const artifacts = detail?.artifacts ?? [];
	const toolCalls = detail?.toolCalls ?? [];
	return (
		<Drawer open={Boolean(taskId)} onClose={onClose} title="任务与运行记录详情" size="large">
			<div className="ap-drawer-content">
				{error && <Alert type="error" showIcon title={error} />}
				{!loading && detail && (
					<>
						<Descriptions bordered size="small" column={2}>
							<Descriptions.Item label="任务标识">
								<IdChip value={detail.task.id} />
							</Descriptions.Item>
							<Descriptions.Item label="当前状态">
								{meta && <Tag color={meta.color}>{meta.label}</Tag>}
							</Descriptions.Item>
							<Descriptions.Item label="所属客户">{detail.task.project_name ?? "机构通用任务"}</Descriptions.Item>
							<Descriptions.Item label="所需能力">
								<Tag>{detail.task.capability}</Tag>
								{detail.task.skill ? ` · ${detail.task.skill}` : ""}
							</Descriptions.Item>
							<Descriptions.Item label="匹配规则">
								{detail.task.rule_key
									? `${detail.task.rule_key} (v${detail.task.rule_version ?? 1})`
									: "Mission / 直接派发"}
							</Descriptions.Item>
							<Descriptions.Item label="尝试次数">
								{detail.task.attempts} / {detail.task.max_attempts}
							</Descriptions.Item>
							<Descriptions.Item label="预算熔断" span={2}>
								{formatTaskBudgetSummary(detail.task.budget)}
							</Descriptions.Item>
						</Descriptions>

						{detail.task.last_error && (
							<Alert type="warning" showIcon title={`最近失败原因：${detail.task.last_error}`} />
						)}

						<SectionTitle title="输入快照" description="由触发事件或 Mission 步骤生成的不可信待处理输入快照。" />
						<StructuredValueView value={detail.task.input} />

						{artifacts.length > 0 && (
							<>
								<SectionTitle
									title="受控网关登记产出物"
									count={artifacts.length}
									description="执行 Agent 通过 submit_task_artifact 提交的结构化草案，正式发布仍须经人工门禁放行。"
								/>
								{artifacts.map((art) => (
									<div key={art.id} className="ap-run-card">
										<div className="ap-run-head">
											<span>
												<strong>{art.title}</strong> · <Tag>{artifactKindLabels[art.kind] ?? art.kind}</Tag>
												{art.citations_stale ? <Tag color="error">引用知识已过期或撤回</Tag> : null}
											</span>
											<span>{shortDate(art.created_at)}</span>
										</div>
										<StructuredValueView value={art.content} />
									</div>
								))}
							</>
						)}

						{detail.task.result && (
							<>
								<SectionTitle title="任务产出" />
								<StructuredValueView value={detail.task.result} />
							</>
						)}

						{toolCalls.length > 0 && (
							<>
								<SectionTitle
									title="MCP 工具网关幂等调用记录"
									count={toolCalls.length}
									description="按 (run_id, tool_call_id) 去重记录每次受控工具调用。"
								/>
								<div className="ap-tag-group">
									{toolCalls.map((call) => (
										<Tag
											key={`${call.run_id}:${call.tool_call_id}`}
											color={call.status === "complete" ? "success" : "error"}
										>
											{call.tool_name} ({call.status === "complete" ? "成功" : "拦截/失败"})
										</Tag>
									))}
								</div>
							</>
						)}

						<SectionTitle title="合并来源事件" count={detail.events.length} />
						{detail.events.length === 0 ? (
							<Empty compact title="无关联事件记录" detail="该任务由 Mission 计划或直接能力调用创建。" />
						) : (
							<Timeline
								items={detail.events.map((ev) => ({
									key: ev.id,
									content: (
										<div>
											<strong>{sourceLabels[ev.source] ?? ev.source}</strong> · <Tag>{ev.type}</Tag> ·{" "}
											{shortDate(ev.received_at)}
											<div>{ev.summary || "无摘要"}</div>
										</div>
									),
								}))}
							/>
						)}

						<SectionTitle
							title="Run 执行历史"
							count={detail.runs.length}
							description="用量仅记录 Agent 自报值；未上报保持未知，不估算。"
						/>
						{detail.runs.length === 0 ? (
							<Empty compact title="尚无 Run 执行记录" detail="任务正在等待在线的本地 Runner 按能力领取。" />
						) : (
							detail.runs.map((run) => {
								const runMeta = runStatusMeta[run.status];
								return (
									<div key={run.id} className="ap-run-card">
										<div className="ap-run-head">
											<span>
												<strong>第 {run.attempt} 次尝试</strong> · Runner：{run.runner_name ?? "未知"} · Agent：
												{run.agent_name ?? "未记录"}
											</span>
											<Tag color={runMeta.color}>{runMeta.label}</Tag>
										</div>
										<div>
											<IdChip value={run.id} label="Run" /> · 开始 {shortDate(run.started_at)} · 结束{" "}
											{shortDate(run.finished_at)}
											{typeof run.tool_calls_count === "number" ? ` · 工具调用 ${run.tool_calls_count} 次` : ""}
										</div>
										<div>隔离边界：{formatIsolationSummary(run.isolation_info)}</div>
										<div>
											自报用量：
											{run.reported_usage ? <StructuredValueView value={run.reported_usage} /> : "未上报（不估算）"}
										</div>
										{run.error && <Alert type="error" showIcon title={run.error} />}
										{run.output && <StructuredValueView value={run.output} />}
									</div>
								);
							})
						)}
					</>
				)}
			</div>
		</Drawer>
	);
}

function TasksTab({ project, onChanged }: { project?: Project | null; onChanged(): Promise<void> }) {
	const { message } = App.useApp();
	const [search, setSearch] = useState("");
	const [status, setStatus] = useState("");
	const [onlyCurrentProject, setOnlyCurrentProject] = useState(Boolean(project));
	const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
	const [creatingEvent, setCreatingEvent] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [eventForm] = Form.useForm();

	const effectiveProjectId = project && onlyCurrentProject ? project.id : "";
	const taskList = usePaginated<PlatformTaskRow>(
		(page, pageSize) => {
			const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
			if (search.trim()) params.set("search", search.trim());
			if (status) params.set("status", status);
			if (effectiveProjectId) params.set("projectId", effectiveProjectId);
			return api<Paginated<PlatformTaskRow>>(`/api/agent-platform/tasks?${params}`);
		},
		[search, status, effectiveProjectId],
	);

	const hasActiveTasks = taskList.items.some((item) => item.status === "pending" || item.status === "leased");
	useEffect(() => {
		if (!hasActiveTasks) return;
		const timer = window.setInterval(() => {
			if (document.visibilityState !== "hidden") void taskList.reload().catch(() => undefined);
		}, 3_000);
		return () => window.clearInterval(timer);
	}, [hasActiveTasks, taskList.reload]);

	const submitEvent = async () => {
		try {
			const values = await eventForm.validateFields();
			setSubmitting(true);
			const targetPath =
				project && values.bindCurrentProject
					? `/api/projects/${encodeURIComponent(project.id)}/agent-events`
					: "/api/agent-platform/events";
			const res = await post<{
				duplicate: boolean;
				route: { status: string; taskIds: string[]; mergedTaskIds: string[] };
			}>(targetPath, {
				source: values.source,
				type: values.type.trim(),
				summary: values.summary?.trim() ?? "",
				dedupeKey: values.dedupeKey.trim(),
				subject: values.subjectId?.trim()
					? { kind: values.subjectKind?.trim() || "item", id: values.subjectId.trim() }
					: {},
			});
			setCreatingEvent(false);
			if (res.duplicate) message.info("去重键已存在，未重复生成任务");
			else if (res.route.status === "routed") message.success("事件已按路由规则生成任务");
			else message.info("事件已记录，但当前没有匹配的启用规则");
			await Promise.all([taskList.reload(), onChanged()]);
		} catch (error) {
			if (error instanceof Error) message.error(error.message);
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<>
			<FilterBar
				extra={
					<div className="ap-tag-group">
						<Button variant="secondary" icon={<IconRefresh size={15} />} onClick={() => void taskList.reload()}>
							刷新
						</Button>
						<Button
							permission="agent_platform.events.ingest"
							icon={<IconPlayerPlay size={15} />}
							onClick={() => {
								eventForm.resetFields();
								eventForm.setFieldsValue({
									source: "command",
									type: "kb.sync",
									dedupeKey: `cmd-${Date.now()}`,
									bindCurrentProject: Boolean(project),
								});
								setCreatingEvent(true);
							}}
						>
							投递事件
						</Button>
					</div>
				}
			>
				<Input.Search
					aria-label="搜索任务能力或规则"
					className="ap-search-input"
					placeholder="搜索能力标识或规则键"
					allowClear
					onSearch={setSearch}
				/>
				<Select
					aria-label="任务状态筛选"
					className="ap-status-select"
					value={status}
					onChange={setStatus}
					options={[
						{ value: "", label: "全部任务状态" },
						...Object.entries(taskStatusMeta).map(([value, item]) => ({ value, label: item.label })),
					]}
				/>
				{project && (
					<Select
						aria-label="客户范围筛选"
						className="ap-status-select"
						value={onlyCurrentProject ? "current" : "all"}
						onChange={(value) => setOnlyCurrentProject(value === "current")}
						options={[
							{ value: "current", label: `仅当前客户（${project.name}）` },
							{ value: "all", label: "全部授权范围" },
						]}
					/>
				)}
			</FilterBar>

			{taskList.error != null && (
				<Alert
					type="error"
					showIcon
					title={taskList.error instanceof Error ? taskList.error.message : "任务列表读取失败"}
					action={
						<Button variant="secondary" size="small" onClick={() => void taskList.reload()}>
							重试列表
						</Button>
					}
				/>
			)}

			{!taskList.loading && taskList.error == null && taskList.total === 0 ? (
				<Empty
					title="暂无多 Agent 任务记录"
					detail="配置启用路由规则并投递事件后，生成的任务与本地 Runner 执行记录会在此如实展示。"
				/>
			) : (
				<>
					<Table<PlatformTaskRow>
						rowKey="id"
						dataSource={taskList.items}
						loading={taskList.loading}
						pagination={false}
						columns={[
							{ title: "任务", dataIndex: "id", width: 130, render: (id: string) => <IdChip value={id} /> },
							{
								title: "客户范围",
								dataIndex: "project_name",
								width: 150,
								render: (v: string | null) => v ?? "机构通用",
							},
							{
								title: "目标能力 / Skill",
								dataIndex: "capability",
								render: (cap: string, row) => (
									<span>
										<Tag>{cap}</Tag>
										{row.skill ? <span>{row.skill}</span> : null}
									</span>
								),
							},
							{
								title: "状态",
								dataIndex: "status",
								width: 110,
								render: (s: PlatformTaskRow["status"]) => {
									const meta = taskStatusMeta[s];
									return <Tag color={meta.color}>{meta.label}</Tag>;
								},
							},
							{
								title: "执行节点 / Agent",
								key: "runner",
								width: 180,
								render: (_: unknown, row) => row.lease_runner_name ?? row.agent_name ?? "按能力匹配",
							},
							{
								title: "尝试",
								key: "attempts",
								width: 80,
								render: (_: unknown, row) => `${row.attempts}/${row.max_attempts}`,
							},
							{ title: "创建时间", dataIndex: "created_at", width: 130, render: shortDate },
							{
								title: "操作",
								key: "detail",
								width: 100,
								render: (_: unknown, row) => (
									<Button variant="link" size="small" onClick={() => setSelectedTaskId(row.id)}>
										查看运行
									</Button>
								),
							},
						]}
					/>
					<Pagination
						page={taskList.page}
						pageSize={taskList.pageSize}
						total={taskList.total}
						totalPages={taskList.totalPages}
						loading={taskList.loading}
						onPage={taskList.setPage}
						onPageSize={taskList.setPageSize}
					/>
				</>
			)}

			<TaskDetailDrawer taskId={selectedTaskId} onClose={() => setSelectedTaskId(null)} />

			<Modal
				open={creatingEvent}
				title="投递平台事件"
				okText="投递并按规则路由"
				confirmLoading={submitting}
				onCancel={() => setCreatingEvent(false)}
				onOk={() => void submitEvent()}
			>
				<Form form={eventForm} name="agent-platform-event-form" layout="vertical">
					<div className="ap-form-grid">
						<Form.Item name="source" label="事件来源" rules={[{ required: true }]}>
							<Select options={Object.entries(sourceLabels).map(([value, label]) => ({ value, label }))} />
						</Form.Item>
						<Form.Item name="type" label="事件类型" rules={[{ required: true, message: "请填写事件类型" }]}>
							<Input placeholder="如 kb.sync 或 comment.new" />
						</Form.Item>
					</div>
					<Form.Item name="summary" label="事件摘要">
						<Input.TextArea rows={2} maxLength={500} placeholder="简要说明待处理事项" />
					</Form.Item>
					<div className="ap-form-grid">
						<Form.Item name="subjectKind" label="关联对象类别">
							<Input placeholder="可选，如 article_version" />
						</Form.Item>
						<Form.Item name="subjectId" label="关联对象标识">
							<Input placeholder="可选，用于同对象窗口合并" />
						</Form.Item>
					</div>
					<Form.Item name="dedupeKey" label="来源内去重键" rules={[{ required: true, message: "请填写去重键" }]}>
						<Input />
					</Form.Item>
					{project && (
						<Form.Item name="bindCurrentProject" label={`限定在当前客户（${project.name}）`} valuePropName="checked">
							<Switch />
						</Form.Item>
					)}
				</Form>
			</Modal>
		</>
	);
}

function AgentsAndRunnersTab({
	overview,
	onChanged,
}: {
	overview: PlatformOverview | null;
	onChanged(): Promise<void>;
}) {
	const { message } = App.useApp();
	const navigation = useWorkspaceNavigation();
	const canApprove = usePermission("agent_platform.agents.approve");
	const canManageRunners = usePermission("agent_platform.runners.manage");

	const [agentSearch, setAgentSearch] = useState("");
	const [agentStatus, setAgentStatus] = useState("");
	const [masterSelection, setMasterSelection] = useState<string>(overview?.masterAgentId ?? "");
	const [savingMaster, setSavingMaster] = useState(false);

	const [registerOpen, setRegisterOpen] = useState(false);
	const [registerBusy, setRegisterBusy] = useState(false);
	const [runnerOpen, setRunnerOpen] = useState(false);
	const [runnerBusy, setRunnerBusy] = useState(false);
	const [issuedRunnerToken, setIssuedRunnerToken] = useState<{ name: string; token: string } | null>(null);
	const [versionDrawer, setVersionDrawer] = useState<{ agent: PlatformAgentRow; versions: AgentVersionRow[] } | null>(
		null,
	);

	const [agentForm] = Form.useForm();
	const [runnerForm] = Form.useForm();
	const watchedAdapter = Form.useWatch("adapter", agentForm);

	useEffect(() => {
		setMasterSelection(overview?.masterAgentId ?? "");
	}, [overview?.masterAgentId]);

	const agentList = usePaginated<PlatformAgentRow>(
		(page, pageSize) => {
			const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
			if (agentSearch.trim()) params.set("search", agentSearch.trim());
			if (agentStatus) params.set("status", agentStatus);
			return api<Paginated<PlatformAgentRow>>(`/api/agent-platform/agents?${params}`);
		},
		[agentSearch, agentStatus],
	);

	const runnerList = usePaginated<PlatformRunnerRow>(
		(page, pageSize) =>
			api<Paginated<PlatformRunnerRow>>(
				`/api/agent-platform/runners?${new URLSearchParams({ page: String(page), pageSize: String(pageSize) })}`,
			),
		[],
	);

	const approvedAgents = agentList.items.filter((item) => item.status === "approved");
	const orchestrators = approvedAgents.filter((item) => item.capabilities.includes("orchestrate"));

	const saveMaster = async () => {
		setSavingMaster(true);
		try {
			await api("/api/agent-platform/master-agent", {
				method: "PUT",
				body: JSON.stringify({ agentId: masterSelection || null }),
			});
			message.success("机构主控 Agent 设置已更新");
			await Promise.all([agentList.reload(), onChanged()]);
		} catch (error) {
			message.error(error instanceof Error ? error.message : "主控设置保存失败");
		} finally {
			setSavingMaster(false);
		}
	};

	const submitRegisterAgent = async () => {
		try {
			const values = await agentForm.validateFields();
			setRegisterBusy(true);
			const command =
				values.adapter === "builtin"
					? []
					: String(values.commandLine ?? "")
							.split(/\s+/)
							.map((part) => part.trim())
							.filter(Boolean);
			const capabilities = String(values.capabilitiesText ?? "")
				.split(/[,\s]+/)
				.map((part) => part.trim())
				.filter(Boolean);
			await post("/api/agent-platform/agents", {
				name: values.name.trim(),
				adapter: values.adapter,
				command,
				capabilities,
				trustTier: values.trustTier,
				declaredModel:
					values.modelProvider?.trim() || values.modelName?.trim()
						? {
								...(values.modelProvider?.trim() ? { provider: values.modelProvider.trim() } : {}),
								...(values.modelName?.trim() ? { model: values.modelName.trim() } : {}),
							}
						: null,
			});
			setRegisterOpen(false);
			message.success("Agent 已提交注册，进入人工门禁待办");
			await Promise.all([agentList.reload(), onChanged()]);
		} catch (error) {
			if (error instanceof Error) message.error(error.message);
		} finally {
			setRegisterBusy(false);
		}
	};

	const changeAgentStatus = async (agentId: string, action: "approve" | "disable") => {
		try {
			await post(`/api/agent-platform/agents/${encodeURIComponent(agentId)}/${action}`);
			message.success(action === "approve" ? "Agent 已批准" : "Agent 已停用");
			await Promise.all([agentList.reload(), onChanged()]);
		} catch (error) {
			message.error(error instanceof Error ? error.message : "操作失败");
		}
	};

	const openVersions = async (agentId: string) => {
		try {
			const data = await api<{ agent: PlatformAgentRow; versions: AgentVersionRow[] }>(
				`/api/agent-platform/agents/${encodeURIComponent(agentId)}`,
			);
			setVersionDrawer(data);
		} catch (error) {
			message.error(error instanceof Error ? error.message : "版本记录加载失败");
		}
	};

	const submitCreateRunner = async () => {
		try {
			const values = await runnerForm.validateFields();
			setRunnerBusy(true);
			const created = await post<{ id: string; token: string }>("/api/agent-platform/runners", {
				name: values.name.trim(),
				agentIds: values.agentIds,
				maxConcurrency: values.maxConcurrency,
			});
			setRunnerOpen(false);
			setIssuedRunnerToken({ name: values.name.trim(), token: created.token });
			message.success("本地 Runner 令牌已生成，请立即复制保存");
			await Promise.all([runnerList.reload(), onChanged()]);
		} catch (error) {
			if (error instanceof Error) message.error(error.message);
		} finally {
			setRunnerBusy(false);
		}
	};

	const revokeRunnerToken = async (runnerId: string) => {
		try {
			await post(`/api/agent-platform/runners/${encodeURIComponent(runnerId)}/revoke`);
			message.success("Runner 令牌已撤销");
			await Promise.all([runnerList.reload(), onChanged()]);
		} catch (error) {
			message.error(error instanceof Error ? error.message : "撤销失败");
		}
	};

	return (
		<>
			<div className="ap-master-bar">
				<div>
					<strong>主控 Agent 配置</strong>
					<div>
						当前主控：{overview?.masterAgentName ?? "未指定"}（主控仅可规划、委派与读取，不具备门禁批准特权；模型由
						Agent 自行配置）
					</div>
				</div>
				{canApprove && (
					<div className="ap-master-controls">
						<Select
							aria-label="选择主控 Agent"
							className="ap-master-select"
							value={masterSelection}
							onChange={setMasterSelection}
							options={[
								{ value: "", label: "暂不指定主控 Agent" },
								...orchestrators.map((agent) => ({ value: agent.id, label: `${agent.name}（已声明 orchestrate）` })),
							]}
						/>
						<Button variant="secondary" busy={savingMaster} onClick={() => void saveMaster()}>
							保存主控设置
						</Button>
					</div>
				)}
			</div>

			<div className="ap-section-block">
				<FilterBar
					extra={
						<Button
							permission="agent_platform.agents.register"
							icon={<IconPlus size={15} />}
							onClick={() => {
								agentForm.resetFields();
								agentForm.setFieldsValue({
									adapter: "builtin",
									trustTier: "T1",
									capabilitiesText: "kb.maintain",
								});
								setRegisterOpen(true);
							}}
						>
							注册 Agent
						</Button>
					}
				>
					<Input.Search
						aria-label="搜索 Agent 名称"
						className="ap-search-input"
						placeholder="搜索 Agent 名称"
						allowClear
						onSearch={setAgentSearch}
					/>
					<Select
						aria-label="Agent 状态筛选"
						className="ap-status-select"
						value={agentStatus}
						onChange={setAgentStatus}
						options={[
							{ value: "", label: "全部状态" },
							...Object.entries(agentStatusMeta).map(([value, item]) => ({ value, label: item.label })),
						]}
					/>
				</FilterBar>

				{!agentList.loading && agentList.total === 0 ? (
					<Empty
						title="尚未注册任何 Agent"
						detail="注册内置最小 CLI 或外部 CLI Agent，经人工批准后即可由本地 Runner 接单执行。"
					/>
				) : (
					<>
						<Table<PlatformAgentRow>
							rowKey="id"
							dataSource={agentList.items}
							loading={agentList.loading}
							pagination={false}
							columns={[
								{
									title: "Agent 名称",
									dataIndex: "name",
									render: (name: string, row) => (
										<span>
											<strong>{name}</strong> {row.is_master && <Tag color="processing">主控</Tag>}
											<div>
												<IdChip value={row.id} />
											</div>
										</span>
									),
								},
								{
									title: "适配器",
									dataIndex: "adapter",
									width: 140,
									render: (v: PlatformAgentRow["adapter"]) => adapterLabels[v] ?? v,
								},
								{
									title: "能力声明",
									dataIndex: "capabilities",
									render: (caps: string[]) => (
										<div className="ap-tag-group">
											{caps.map((cap) => (
												<Tag key={cap}>{cap}</Tag>
											))}
										</div>
									),
								},
								{ title: "自报模型", dataIndex: "declared_model", width: 170, render: formatDeclaredModel },
								{
									title: "状态",
									dataIndex: "status",
									width: 120,
									render: (s: PlatformAgentRow["status"]) => {
										const meta = agentStatusMeta[s];
										return <Tag color={meta.color}>{meta.label}</Tag>;
									},
								},
								{
									title: "操作",
									key: "actions",
									width: 220,
									render: (_: unknown, row) => (
										<div className="ap-tag-group">
											<Button
												variant="link"
												size="small"
												icon={<IconHistory size={14} />}
												onClick={() => void openVersions(row.id)}
											>
												版本 (v{row.revision})
											</Button>
											{canApprove && row.status === "pending" && (
												<Popconfirm
													title="确认人工批准该 Agent？"
													onConfirm={() => void changeAgentStatus(row.id, "approve")}
												>
													<Button size="small">批准</Button>
												</Popconfirm>
											)}
											{canApprove && row.status !== "disabled" && (
												<Popconfirm
													title="停用后不再接单，若为主控将一并解除，确认停用？"
													onConfirm={() => void changeAgentStatus(row.id, "disable")}
												>
													<Button variant="danger" size="small">
														停用
													</Button>
												</Popconfirm>
											)}
										</div>
									),
								},
							]}
						/>
						<Pagination
							page={agentList.page}
							pageSize={agentList.pageSize}
							total={agentList.total}
							totalPages={agentList.totalPages}
							loading={agentList.loading}
							onPage={agentList.setPage}
							onPageSize={agentList.setPageSize}
						/>
					</>
				)}
			</div>

			<div className="ap-section-block">
				<SectionTitle
					title="本地 Runner 设备令牌"
					count={runnerList.total}
					description="Runner 通过长轮询主动接单，无需暴露公网端口；数据库只保存令牌 SHA-256 哈希。"
					extra={
						<Button
							permission="agent_platform.runners.manage"
							variant="secondary"
							icon={<IconPlus size={15} />}
							disabled={approvedAgents.length === 0}
							onClick={() => {
								runnerForm.resetFields();
								runnerForm.setFieldsValue({
									maxConcurrency: 1,
									agentIds: approvedAgents.slice(0, 1).map((item) => item.id),
								});
								setRunnerOpen(true);
							}}
						>
							创建 Runner
						</Button>
					}
				/>

				{issuedRunnerToken && (
					<Alert
						className="ap-token-box"
						type="success"
						showIcon
						closable
						onClose={() => setIssuedRunnerToken(null)}
						title={`Runner「${issuedRunnerToken.name}」令牌已生成（明文仅展示这一次，服务端不存明文）`}
						description={(() => {
							const cmd = `GEO_API_URL=${resolveRunnerApiUrl()} GEO_RUNNER_TOKEN=${issuedRunnerToken.token} corepack pnpm --filter @geo/runner start`;
							return (
								<div className="ap-runner-cmd-wrap">
									<code className="ap-token-code">{cmd}</code>
									<div className="ap-runner-cmd-actions">
										<Button
											variant="secondary"
											size="small"
											icon={<IconCopy size={14} />}
											onClick={() => {
												void navigator.clipboard
													?.writeText(cmd)
													.then(() => message.success("本机 Runner 启动命令已复制"));
											}}
										>
											复制启动命令
										</Button>
										<Button
											variant="ghost"
											size="small"
											icon={<IconCopy size={14} />}
											onClick={() => {
												void navigator.clipboard
													?.writeText(issuedRunnerToken.token)
													.then(() => message.success("令牌已复制"));
											}}
										>
											仅复制令牌
										</Button>
									</div>
								</div>
							);
						})()}
					/>
				)}

				<div className="ap-runner-guide">
					<div className="ap-runner-guide-head">
						<IconTerminal2 size={16} />
						<strong>本机 Runner 快速接入命令</strong>
						<span className="muted">无需开放公网端口，本机通过长轮询主动接单并挂载受控 MCP 工具网关</span>
					</div>
					<code className="ap-token-code">
						{`GEO_API_URL=${resolveRunnerApiUrl()} GEO_RUNNER_TOKEN=<你的令牌> corepack pnpm --filter @geo/runner start`}
					</code>
				</div>

				{!runnerList.loading && runnerList.total === 0 ? (
					<Empty
						compact
						title="尚未创建本地 Runner"
						detail="先批准至少一个 Agent，再创建本地 Runner 令牌并在本机终端运行上方命令。"
					/>
				) : (
					<>
						<Table<PlatformRunnerRow>
							rowKey="id"
							dataSource={runnerList.items}
							loading={runnerList.loading}
							pagination={false}
							columns={[
								{
									title: "Runner 名称",
									dataIndex: "name",
									render: (name: string, row) => (
										<span>
											<strong>{name}</strong> · <IdChip value={row.id} />
										</span>
									),
								},
								{
									title: "绑定 Agent 数",
									dataIndex: "agent_ids",
									width: 120,
									render: (ids: string[]) => `${ids.length} 个`,
								},
								{ title: "并发上限", dataIndex: "max_concurrency", width: 100 },
								{
									title: "状态",
									dataIndex: "status",
									width: 110,
									render: (s: PlatformRunnerRow["status"]) =>
										s === "active" ? <Tag color="success">启用中</Tag> : <Tag>已撤销</Tag>,
								},
								{
									title: "最近心跳/领取",
									dataIndex: "last_seen_at",
									width: 150,
									render: (v: string | null) => (v ? shortDate(v) : "尚未连接"),
								},
								...(canManageRunners
									? [
											{
												title: "操作",
												key: "revoke",
												width: 110,
												render: (_: unknown, row: PlatformRunnerRow) =>
													row.status === "active" ? (
														<Popconfirm
															title="撤销后该 Runner 将立即无法认证和续租，确认撤销？"
															onConfirm={() => void revokeRunnerToken(row.id)}
														>
															<Button variant="danger" size="small">
																撤销令牌
															</Button>
														</Popconfirm>
													) : null,
											},
										]
									: []),
							]}
						/>
						<Pagination
							page={runnerList.page}
							pageSize={runnerList.pageSize}
							total={runnerList.total}
							totalPages={runnerList.totalPages}
							loading={runnerList.loading}
							onPage={runnerList.setPage}
							onPageSize={runnerList.setPageSize}
						/>
					</>
				)}
			</div>

			<Drawer
				open={Boolean(versionDrawer)}
				onClose={() => setVersionDrawer(null)}
				title={versionDrawer ? `${versionDrawer.agent.name} · 不可变版本记录` : "版本记录"}
				size="large"
			>
				{versionDrawer && (
					<Timeline
						items={versionDrawer.versions.map((ver) => ({
							key: ver.id,
							content: (
								<div>
									<strong>版本 v{ver.revision}</strong> · {shortDate(ver.created_at)}
									<StructuredValueView value={ver.snapshot} />
								</div>
							),
						}))}
					/>
				)}
			</Drawer>

			<Modal
				open={registerOpen}
				title="注册 CLI Agent"
				okText="提交注册（待人工批准）"
				confirmLoading={registerBusy}
				onCancel={() => setRegisterOpen(false)}
				onOk={() => void submitRegisterAgent()}
			>
				<Form form={agentForm} name="agent-platform-register-form" layout="vertical">
					<Form.Item name="name" label="Agent 名称" rules={[{ required: true, message: "请输入 Agent 名称" }]}>
						<Input placeholder="如 内置知识整理 Agent 或 本地 Codex 执行器" />
					</Form.Item>
					<div className="ap-form-grid">
						<Form.Item name="adapter" label="CLI 接入方式" rules={[{ required: true }]}>
							<Select options={Object.entries(adapterLabels).map(([value, label]) => ({ value, label }))} />
						</Form.Item>
						<Form.Item name="trustTier" label="信任层级" rules={[{ required: true }]}>
							<Select options={Object.entries(trustLabels).map(([value, label]) => ({ value, label }))} />
						</Form.Item>
					</div>
					{watchedAdapter && watchedAdapter !== "builtin" && (
						<Form.Item
							name="commandLine"
							label="启动命令与参数（不含任何密钥）"
							rules={[{ required: true, message: "非内置 Agent 需填写可执行命令" }]}
						>
							<Input placeholder="如 codex exec --mcp-proxy" />
						</Form.Item>
					)}
					<Form.Item
						name="capabilitiesText"
						label="声明能力列表（逗号或空格分隔）"
						rules={[{ required: true, message: "至少填写一项能力标识" }]}
					>
						<Input placeholder="如 kb.maintain, write.article, orchestrate" />
					</Form.Item>
					<div className="ap-form-grid">
						<Form.Item name="modelProvider" label="自报模型提供方（选填，平台不验证）">
							<Input placeholder="未填保持未知" />
						</Form.Item>
						<Form.Item name="modelName" label="自报模型名称（选填，平台不验证）">
							<Input placeholder="由 Agent 自行配置" />
						</Form.Item>
					</div>
				</Form>
			</Modal>

			<Modal
				open={runnerOpen}
				title="创建本地 Runner 令牌"
				okText="生成令牌"
				confirmLoading={runnerBusy}
				onCancel={() => setRunnerOpen(false)}
				onOk={() => void submitCreateRunner()}
			>
				<Form form={runnerForm} name="agent-platform-runner-form" layout="vertical">
					<Form.Item name="name" label="Runner 节点名称" rules={[{ required: true, message: "请输入节点名称" }]}>
						<Input placeholder="如 办公室工作站-01" />
					</Form.Item>
					<Form.Item
						name="agentIds"
						label="允许在本机运行的已批准 Agent"
						rules={[{ required: true, message: "至少勾选一个已批准 Agent" }]}
					>
						<Select
							mode="multiple"
							options={approvedAgents.map((agent) => ({
								value: agent.id,
								label: `${agent.name} (${agent.capabilities.join(", ")})`,
							}))}
						/>
					</Form.Item>
					<Form.Item name="maxConcurrency" label="最大并发任务数 (1–16)" rules={[{ required: true }]}>
						<InputNumber min={1} max={16} />
					</Form.Item>
				</Form>
			</Modal>
		</>
	);
}

function RoutingRulesTab({ project, onChanged }: { project?: Project | null; onChanged(): Promise<void> }) {
	const { message } = App.useApp();
	const [search, setSearch] = useState("");
	const [ruleModalOpen, setRuleModalOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [ruleForm] = Form.useForm();

	const ruleList = usePaginated<PlatformRuleRow>(
		(page, pageSize) => {
			const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
			if (search.trim()) params.set("search", search.trim());
			return api<Paginated<PlatformRuleRow>>(`/api/agent-platform/rules?${params}`);
		},
		[search],
	);

	const saveRule = async () => {
		try {
			const values = await ruleForm.validateFields();
			setSaving(true);
			const types = String(values.typesText ?? "")
				.split(/[,\s]+/)
				.map((item) => item.trim())
				.filter(Boolean);
			await post("/api/agent-platform/rules", {
				ruleKey: values.ruleKey.trim(),
				enabled: values.enabled,
				match: {
					source: values.source,
					types,
					...(project && values.bindCurrentProject ? { projectId: project.id } : {}),
				},
				target: {
					capability: values.capability.trim(),
					...(values.skill?.trim() ? { skill: values.skill.trim() } : {}),
				},
				groupKey: values.groupKey?.trim() || null,
				parallel: values.parallel,
				tell: values.tell,
			});
			setRuleModalOpen(false);
			message.success("已写入新版本路由规则并记录业务审计");
			await Promise.all([ruleList.reload(), onChanged()]);
		} catch (error) {
			if (error instanceof Error) message.error(error.message);
		} finally {
			setSaving(false);
		}
	};

	return (
		<>
			<FilterBar
				extra={
					<Button
						permission="agent_platform.rules.manage"
						icon={<IconPlus size={15} />}
						onClick={() => {
							ruleForm.resetFields();
							ruleForm.setFieldsValue({
								enabled: true,
								source: "command",
								typesText: "kb.sync",
								capability: "kb.maintain",
								groupKey: "subject",
								parallel: 1,
								tell: "needed",
								bindCurrentProject: false,
							});
							setRuleModalOpen(true);
						}}
					>
						新增规则版本
					</Button>
				}
			>
				<Input.Search
					aria-label="搜索路由规则键"
					className="ap-search-input"
					placeholder="搜索规则标识"
					allowClear
					onSearch={setSearch}
				/>
			</FilterBar>

			{!ruleList.loading && ruleList.total === 0 ? (
				<Empty
					title="尚未配置事件路由规则"
					detail="路由规则以只追加版本存储，按事件来源与类型匹配所需能力（不包含模型名称）。"
				/>
			) : (
				<>
					<Table<PlatformRuleRow>
						rowKey="id"
						dataSource={ruleList.items}
						loading={ruleList.loading}
						pagination={false}
						columns={[
							{
								title: "规则标识 / 版本",
								dataIndex: "rule_key",
								render: (key: string, row) => (
									<span>
										<strong>{key}</strong> <Tag>v{row.version}</Tag>
									</span>
								),
							},
							{
								title: "生效状态",
								dataIndex: "enabled",
								width: 100,
								render: (enabled: boolean) => (enabled ? <Tag color="success">启用中</Tag> : <Tag>已停用</Tag>),
							},
							{
								title: "触发条件 (when)",
								key: "match",
								render: (_: unknown, row) => (
									<span>
										{sourceLabels[row.match.source] ?? row.match.source} · {row.match.types.join(", ")}
									</span>
								),
							},
							{
								title: "目标能力 (to)",
								key: "target",
								render: (_: unknown, row) => (
									<span>
										<Tag>{row.target.capability}</Tag>
										{row.target.skill ? ` · ${row.target.skill}` : ""}
									</span>
								),
							},
							{ title: "并行上限", dataIndex: "parallel", width: 90 },
							{
								title: "通知策略",
								dataIndex: "tell",
								width: 150,
								render: (t: PlatformRuleRow["tell"]) => tellLabels[t] ?? t,
							},
							{ title: "更新时间", dataIndex: "created_at", width: 130, render: shortDate },
						]}
					/>
					<Pagination
						page={ruleList.page}
						pageSize={ruleList.pageSize}
						total={ruleList.total}
						totalPages={ruleList.totalPages}
						loading={ruleList.loading}
						onPage={ruleList.setPage}
						onPageSize={ruleList.setPageSize}
					/>
				</>
			)}

			<Modal
				open={ruleModalOpen}
				title="新增路由规则版本"
				okText="保存新版本"
				confirmLoading={saving}
				onCancel={() => setRuleModalOpen(false)}
				onOk={() => void saveRule()}
			>
				<Form form={ruleForm} name="agent-platform-rule-form" layout="vertical">
					<div className="ap-form-grid">
						<Form.Item
							name="ruleKey"
							label="规则标识（同名自动递增版本号）"
							rules={[{ required: true, message: "请输入规则标识" }]}
						>
							<Input placeholder="如 kb-sync-rule" />
						</Form.Item>
						<Form.Item name="enabled" label="启用此最新版本" valuePropName="checked">
							<Switch />
						</Form.Item>
					</div>
					<div className="ap-form-grid">
						<Form.Item name="source" label="匹配事件来源" rules={[{ required: true }]}>
							<Select options={Object.entries(sourceLabels).map(([value, label]) => ({ value, label }))} />
						</Form.Item>
						<Form.Item
							name="typesText"
							label="匹配事件类型（逗号分隔）"
							rules={[{ required: true, message: "请输入事件类型" }]}
						>
							<Input placeholder="如 kb.sync, comment.new" />
						</Form.Item>
					</div>
					<div className="ap-form-grid">
						<Form.Item
							name="capability"
							label="目标能力（禁止填写模型名）"
							rules={[{ required: true, message: "请输入目标能力" }]}
						>
							<Input placeholder="如 kb.maintain" />
						</Form.Item>
						<Form.Item name="skill" label="指定 SOP Skill（选填）">
							<Input placeholder="如 kb-digest" />
						</Form.Item>
					</div>
					<div className="ap-form-grid">
						<Form.Item name="groupKey" label="同对象合并分组前缀（选填）">
							<Input placeholder="如 subject" />
						</Form.Item>
						<Form.Item name="parallel" label="分组最大并行数 (1–16)" rules={[{ required: true }]}>
							<InputNumber min={1} max={16} />
						</Form.Item>
					</div>
					<Form.Item name="tell" label="人工通知时机" rules={[{ required: true }]}>
						<Select options={Object.entries(tellLabels).map(([value, label]) => ({ value, label }))} />
					</Form.Item>
					{project && (
						<Form.Item
							name="bindCurrentProject"
							label={`仅匹配当前客户（${project.name}）的事件`}
							valuePropName="checked"
						>
							<Switch />
						</Form.Item>
					)}
				</Form>
			</Modal>
		</>
	);
}

export type AgentPlatformTabKey = AgentSectionKey;

const agentSectionMeta: Record<AgentPlatformTabKey, { title: string; description: string }> = {
	gates: {
		title: "总览与门禁待办",
		description: "统一审批 CLI Agent 接入申请、高风险业务放行门禁，并审计不可变人工裁决记录。",
	},
	missions: {
		title: "总控 Mission",
		description: "下发自然语言大目标，由只读主控 Agent 拆解只追加计划，经人工确认后派发执行。",
	},
	vault: {
		title: "知识库 Vault",
		description: "Obsidian 三层知识库（raw 原始层 / wiki 维护层 / schema 约定层），支持双链检索与风险审批。",
	},
	browser: {
		title: "浏览器采样",
		description: "独立网页采样口径（geo.browser-capture.v1），与正式 API 指标完全隔离，遇验证码立即停机。",
	},
	comments: {
		title: "读者评论闭环",
		description: "由评论 Agent 接入评论源并起草附带知识引用的回复草稿，经人工批准与回执登记后沉淀问答。",
	},
	verifications: {
		title: "自动复测验证",
		description: "发布回执人工复核通过后校验客户官网域名，并严格复用基线配置自动排期复测与区间对比。",
	},
	agents: {
		title: "Agent 与本地 Runner",
		description: "注册与管理外部 CLI Agent、指定只读主控，以及签发/撤销本机长轮询 Runner 设备令牌。",
	},
	rules: {
		title: "事件路由规则",
		description: "按事件来源与类型将任务自动路由到指定能力（Capability）和 SOP Skill，支持版本化与并发限流。",
	},
	tasks: {
		title: "任务与运行记录",
		description: "查看队列任务、租约运行记录、隔离摘要、工具调用审计与标准化产出物。",
	},
};

function AgentPlatformSummarySection({
	overview,
	showOverviewGrid,
}: {
	overview: PlatformOverview | null;
	showOverviewGrid: boolean;
}) {
	const counts = overview?.counts;
	const pendingGatesCount = counts?.pendingGates ?? 0;
	const totalPendingGateTodos = counts ? counts.pendingAgents + pendingGatesCount : 0;
	const activeMissionsCount = counts?.activeMissions ?? 0;
	const masterLabel = overview?.masterAgentName ?? "未指定";
	if (!showOverviewGrid) {
		if (!counts) return null;
		return (
			<section className="ap-compact-status" aria-label="Agent 协作运行摘要">
				<span>
					已批准 Agent <strong>{counts.approvedAgents}</strong>
				</span>
				<span>
					主控 <strong>{masterLabel}</strong>
				</span>
				<span>
					本地 Runner <strong>{counts.activeRunners}</strong>
				</span>
				<span>
					待批门禁 <strong>{totalPendingGateTodos}</strong>
				</span>
				<span>
					执行中/待领任务 <strong>{counts.pendingTasks + counts.leasedTasks}</strong>
				</span>
			</section>
		);
	}
	const cards = [
		{
			label: "待批门禁",
			value: counts ? totalPendingGateTodos : "-",
			hint: counts
				? `Agent 准入 ${counts.pendingAgents} · 业务门禁 ${pendingGatesCount}`
				: "Agent 准入与业务发布须由人批准",
		},
		{
			label: "已批准 Agent",
			value: counts ? counts.approvedAgents : "-",
			hint: `主控：${masterLabel} · 活跃 Mission ${activeMissionsCount}`,
		},
		{
			label: "启用本地 Runner",
			value: counts ? counts.activeRunners : "-",
			hint: `启用路由规则：${counts ? counts.activeRules : "-"} 条`,
		},
		{
			label: "任务队列",
			value: counts ? counts.pendingTasks + counts.leasedTasks : "-",
			hint: counts ? `已完成 ${counts.completedTasks} · 失败 ${counts.failedTasks}` : "按授权客户范围统计",
		},
	];
	return (
		<KpiGrid columns={4}>
			{cards.map((card) => (
				<KpiCard key={card.label} label={<span>{card.label}</span>} value={card.value} hint={card.hint} />
			))}
		</KpiGrid>
	);
}

function AgentPlatformSectionLinks({
	activeTab,
	project,
	canViewKnowledge,
	canViewPublications,
	onRefresh,
}: {
	activeTab: AgentPlatformTabKey;
	project?: Project | null;
	canViewKnowledge: boolean;
	canViewPublications: boolean;
	onRefresh(): void;
}) {
	const navigation = useWorkspaceNavigation();
	return (
		<div className="ap-page-links">
			{activeTab === "vault" && canViewKnowledge && (
				<Button
					variant="secondary"
					size="small"
					icon={<IconBook2 size={14} />}
					onClick={() => navigation.openSystemView("mcp")}
				>
					MCP 接入指引
				</Button>
			)}
			{activeTab === "vault" && project && (
				<Button
					variant="secondary"
					size="small"
					icon={<IconBook2 size={14} />}
					onClick={() => navigation.openView("customerKnowledge")}
				>
					客户知识资产
				</Button>
			)}
			{activeTab === "verifications" && project && canViewPublications && (
				<Button
					variant="secondary"
					size="small"
					icon={<IconRoute size={14} />}
					onClick={() => navigation.openView("publications")}
				>
					前往发布工作台
				</Button>
			)}
			<Button variant="secondary" size="small" icon={<IconRefresh size={14} />} onClick={onRefresh}>
				刷新状态
			</Button>
		</div>
	);
}

function buildAgentPlatformTabs(
	counts: PlatformOverview["counts"] | undefined,
	sectionBody: Record<AgentPlatformTabKey, React.ReactNode>,
) {
	const totalPendingGateTodos = counts ? counts.pendingAgents + (counts.pendingGates ?? 0) : 0;
	const activeMissionsCount = counts?.activeMissions ?? 0;
	const suffix = (n?: number) => (n && n > 0 ? ` (${n})` : "");
	return [
		{ key: "gates", label: `门禁待办${suffix(totalPendingGateTodos)}`, children: sectionBody.gates },
		{ key: "missions", label: `总控 Mission${suffix(activeMissionsCount)}`, children: sectionBody.missions },
		{ key: "vault", label: `知识库 Vault${suffix(counts?.vaultNotes)}`, children: sectionBody.vault },
		{ key: "browser", label: `浏览器采样${suffix(counts?.browserCaptures)}`, children: sectionBody.browser },
		{ key: "comments", label: `读者评论闭环${suffix(counts?.openComments)}`, children: sectionBody.comments },
		{
			key: "verifications",
			label: `自动复测验证${suffix(counts?.activeVerifications)}`,
			children: sectionBody.verifications,
		},
		{ key: "tasks", label: "任务与运行记录", children: sectionBody.tasks },
		{ key: "agents", label: "Agent 与本地 Runner", children: sectionBody.agents },
		{ key: "rules", label: "事件路由规则", children: sectionBody.rules },
	];
}

export function AgentPlatform({
	project,
	initialOverview = null,
	initialTab = "gates",
	controlledSection,
	onSectionChange,
	initialVerificationData = null,
}: {
	project?: Project | null;
	initialOverview?: PlatformOverview | null;
	initialTab?: AgentPlatformTabKey;
	/** 方案 B：由左侧三空间主侧栏直接驱动的子视图；传入时隐藏顶部 9-Tab 栏避免拥挤。 */
	controlledSection?: AgentPlatformTabKey;
	onSectionChange?(next: AgentPlatformTabKey): void;
	initialVerificationData?: VerificationStatusView | null;
}) {
	const navigation = useWorkspaceNavigation();
	const canApprove = usePermission("agent_platform.agents.approve");
	const canDecideGate = usePermission("agent_platform.gates.decide");
	const canViewKnowledge = usePermission("page.knowledge");
	const canViewPublications = usePermission("page.publications");
	const [overview, setOverview] = useState<PlatformOverview | null>(initialOverview);
	const [loadingOverview, setLoadingOverview] = useState(false);
	const [overviewError, setOverviewError] = useState<string | null>(null);
	const [internalTab, setInternalTab] = useState<AgentPlatformTabKey>(initialTab);
	const isSidebarDriven = controlledSection !== undefined;
	const activeTab: AgentPlatformTabKey = controlledSection ?? internalTab;

	const selectTab = (next: AgentPlatformTabKey) => {
		setInternalTab(next);
		onSectionChange?.(next);
	};

	const loadOverview = useCallback(async () => {
		setLoadingOverview(true);
		setOverviewError(null);
		try {
			const data = await api<PlatformOverview>("/api/agent-platform/overview");
			setOverview(data);
		} catch (error) {
			setOverviewError(error instanceof Error ? error.message : "平台概览读取失败");
		} finally {
			setLoadingOverview(false);
		}
	}, []);

	useEffect(() => {
		void loadOverview();
	}, [loadOverview]);

	const counts = overview?.counts;
	const meta = agentSectionMeta[activeTab];
	const sectionBody: Record<AgentPlatformTabKey, React.ReactNode> = {
		gates: <GateTodoTab canApprove={canApprove} canDecideGate={canDecideGate} onDecisionDone={loadOverview} />,
		missions: <MissionsTab project={project} onChanged={loadOverview} />,
		vault: <VaultTab project={project} onChanged={loadOverview} />,
		browser: <BrowserCaptureTab project={project} />,
		comments: <CommentsWorkflowTab project={project} onChanged={loadOverview} />,
		verifications: (
			<AutoVerificationTab project={project} initialData={initialVerificationData} onChanged={loadOverview} />
		),
		tasks: <TasksTab project={project} onChanged={loadOverview} />,
		agents: <AgentsAndRunnersTab overview={overview} onChanged={loadOverview} />,
		rules: <RoutingRulesTab project={project} onChanged={loadOverview} />,
	};
	const showOverviewGrid = !isSidebarDriven || activeTab === "gates";
	const showColdStartHint =
		isSidebarDriven && activeTab === "gates" && counts && counts.approvedAgents === 0 && counts.activeRunners === 0;

	return (
		<Page
			title={isSidebarDriven ? meta.title : "Agent 总控台"}
			eyebrow="Agent 总控台"
			breadcrumb={project?.name}
			className="agent-platform-page"
			description={
				isSidebarDriven
					? meta.description
					: "统一管理 CLI Agent 注册与人工门禁、总控 Mission 计划确认、本地 Runner 令牌、受控工具网关及隔离执行记录。"
			}
			extra={
				isSidebarDriven ? (
					<AgentPlatformSectionLinks
						activeTab={activeTab}
						project={project}
						canViewKnowledge={canViewKnowledge}
						canViewPublications={canViewPublications}
						onRefresh={() => void loadOverview()}
					/>
				) : undefined
			}
			loading={loadingOverview && !overview}
		>
			{overviewError && (
				<Alert
					type="error"
					showIcon
					title={overviewError}
					action={
						<Button variant="secondary" size="small" onClick={() => void loadOverview()}>
							重试概览
						</Button>
					}
				/>
			)}
			<AgentPlatformSummarySection overview={overview} showOverviewGrid={showOverviewGrid} />
			{showColdStartHint && (
				<div className="ap-quickstart-banner">
					<div>
						<strong>还没有本地 Agent 待审批事项？先挂载本地 MCP</strong>
						<p>
							① 前往「MCP 接入」复制客户端配置至 Claude Code / Cursor / Antigravity → ② 让 Agent 创建客户并执行任务 → ③
							所有高风险门禁、对外评论与公开知识修订都会自动汇总到本页等待你人工批准。
						</p>
					</div>
					<Button size="small" onClick={() => navigation.openSystemView("mcp")}>
						前往 MCP 接入
					</Button>
				</div>
			)}
			{isSidebarDriven ? (
				<div className="ap-section-viewport">{sectionBody[activeTab]}</div>
			) : (
				<Tabs
					activeKey={activeTab}
					onChange={(key) => selectTab(key as AgentPlatformTabKey)}
					items={buildAgentPlatformTabs(counts, sectionBody)}
				/>
			)}
		</Page>
	);
}
