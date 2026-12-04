import { IconCheck, IconPlayerPlay, IconPlus, IconRefresh, IconX } from "@tabler/icons-react";
import { Alert, App, Descriptions, Drawer, Form, Input, Modal, Select, Switch, Table, Tag, Timeline } from "antd";
import { useCallback, useEffect, useState } from "react";
import { Button, usePermission } from "../access";
import { api, post } from "../api";
import { usePaginated } from "../hooks/usePagination";
import type { Paginated, Project } from "../types";
import { Empty, FilterBar, IdChip, Pagination, SectionTitle, shortDate } from "../ui/primitives";

export type PlatformGateRow = {
	id: string;
	project_id: string | null;
	project_name: string | null;
	mission_id: string | null;
	task_id: string | null;
	run_id: string | null;
	requested_by_agent_id: string | null;
	requested_by_agent_name: string | null;
	category:
		| "external_publish"
		| "budget_exceeded"
		| "data_export_or_delete"
		| "permission_or_secret"
		| "routing_or_gate_rule"
		| "public_knowledge";
	title: string;
	summary: string;
	payload: Record<string, unknown>;
	status: "pending" | "approved" | "rejected";
	decided_by_name: string | null;
	decision_note: string | null;
	created_at: string;
	decided_at: string | null;
};

export type PlatformDecisionRow = {
	id: string;
	project_name: string | null;
	gate_id: string | null;
	category: string;
	decision: string;
	note: string;
	decided_by_name: string | null;
	decided_at: string;
};

export type PlatformMissionRow = {
	id: string;
	project_id: string | null;
	project_name: string | null;
	title: string;
	command_text: string;
	status: "planning" | "awaiting_confirmation" | "running" | "completed" | "cancelled" | "failed";
	current_version: number;
	confirmed_version: number | null;
	created_at: string;
	confirmed_at: string | null;
};

export type MissionPlanStepView = {
	stepKey: string;
	title: string;
	capability: string;
	skill?: string | null;
	allowedDomains?: string[];
};

export type MissionBudgetView = {
	maxWallClockSeconds?: number;
	maxToolCalls?: number;
	maxOutputBytes?: number;
	maxCostMicros?: number | null;
};

type MissionVersionRow = {
	id: string;
	version: number;
	plan: MissionPlanStepView[];
	budget: MissionBudgetView;
	proposed_by: { kind?: string; id?: string };
	created_at: string;
};

type MissionChildTaskRow = {
	id: string;
	capability: string;
	skill: string | null;
	status: "pending" | "leased" | "complete" | "failed" | "cancelled";
	attempts: number;
	max_attempts: number;
	created_at: string;
	completed_at: string | null;
};

export type TaskArtifactRow = {
	id: string;
	run_id: string;
	kind: string;
	title: string;
	content: Record<string, unknown>;
	citation_refs: string[];
	citations_stale?: boolean;
	stale_citation_ids?: string[];
	created_at: string;
};

export type TaskToolCallRow = {
	run_id: string;
	tool_call_id: string;
	tool_name: string;
	status: "complete" | "denied";
	created_at: string;
};

export const gateCategoryLabels: Record<string, string> = {
	external_publish: "对外内容发布审批",
	budget_exceeded: "超出运行预算审批",
	data_export_or_delete: "客户数据导出/删除",
	permission_or_secret: "权限与密钥变更",
	routing_or_gate_rule: "路由与门禁规则变更",
	public_knowledge: "公开知识修订放行",
	mission_plan: "Mission 计划确认",
	agent_approval: "Agent 准入审批",
};

export const decisionOutcomeMeta: Record<string, { label: string; color: string }> = {
	approved: { label: "人工已批准", color: "success" },
	rejected: { label: "人工已拒绝", color: "error" },
};

export const missionStatusMeta: Record<PlatformMissionRow["status"], { label: string; color: string }> = {
	planning: { label: "主控规划中", color: "processing" },
	awaiting_confirmation: { label: "待人工确认计划", color: "warning" },
	running: { label: "按计划执行中", color: "processing" },
	completed: { label: "已完成", color: "success" },
	cancelled: { label: "已取消", color: "default" },
	failed: { label: "执行失败", color: "error" },
};

export const artifactKindLabels: Record<string, string> = {
	kb_proposal: "知识库修订草案",
	article_draft: "文稿初稿",
	reply_draft: "评论回复草稿",
	capture_summary: "采样摘要",
	verification_summary: "复核验证摘要",
	task_note: "任务执行记录",
};

const childTaskStatusLabels: Record<MissionChildTaskRow["status"], { label: string; color: string }> = {
	pending: { label: "待领取", color: "default" },
	leased: { label: "执行中", color: "processing" },
	complete: { label: "已完成", color: "success" },
	failed: { label: "已失败", color: "error" },
	cancelled: { label: "已取消", color: "default" },
};

export function formatTaskBudgetSummary(budget: MissionBudgetView | null | undefined): string {
	if (!budget) return "默认熔断预算";
	const parts = [
		budget.maxWallClockSeconds ? `限时 ${budget.maxWallClockSeconds}s` : null,
		budget.maxToolCalls ? `最多 ${budget.maxToolCalls} 次工具调用` : null,
		budget.maxOutputBytes ? `输出上限 ${Math.round(budget.maxOutputBytes / 1024)} KB` : null,
		typeof budget.maxCostMicros === "number" ? `自报成本上限 ${budget.maxCostMicros} 微单位` : "成本不限（仅统计自报）",
	].filter(Boolean);
	return parts.join(" · ");
}

export function formatIsolationSummary(info: Record<string, unknown> | null | undefined): string {
	if (!info) return "未上报隔离上下文";
	const tier = info.trustTier === "T2" ? "T2 隔离环境" : "T1 受控环境";
	const parts = [tier];
	if (info.isolatedWorkDir) parts.push("0700 独立工作目录");
	if (info.strippedHostEnv) parts.push("已剥离宿主密钥环境");
	if (info.macSandboxExec) parts.push("macOS Seatbelt 沙箱");
	if (typeof info.runAsOsUser === "string" && info.runAsOsUser) parts.push(`独立系统用户 ${info.runAsOsUser}`);
	const domains = Array.isArray(info.allowedDomains) ? (info.allowedDomains as string[]) : [];
	parts.push(domains.length > 0 ? `外联白名单：${domains.join("、")}` : "仅本地回环 MCP 通信");
	return parts.join(" · ");
}

export function BusinessGatesSection({
	canDecideGate,
	onDecisionDone,
}: {
	canDecideGate: boolean;
	onDecisionDone(): Promise<void>;
}) {
	const { message } = App.useApp();
	const [activeGate, setActiveGate] = useState<{
		gate: PlatformGateRow;
		decision: "approved" | "rejected";
	} | null>(null);
	const [submitting, setSubmitting] = useState(false);
	const [decisionForm] = Form.useForm();

	const gateList = usePaginated<PlatformGateRow>(
		(page, pageSize) =>
			api<Paginated<PlatformGateRow>>(
				`/api/agent-platform/gates?${new URLSearchParams({
					page: String(page),
					pageSize: String(pageSize),
					status: "pending",
				})}`,
			),
		[],
	);

	const decisionList = usePaginated<PlatformDecisionRow>(
		(page, pageSize) =>
			api<Paginated<PlatformDecisionRow>>(
				`/api/agent-platform/decisions?${new URLSearchParams({
					page: String(page),
					pageSize: String(pageSize),
				})}`,
			),
		[],
	);

	const submitGateDecision = async () => {
		if (!activeGate) return;
		try {
			const values = await decisionForm.validateFields();
			setSubmitting(true);
			await post(`/api/agent-platform/gates/${encodeURIComponent(activeGate.gate.id)}/decide`, {
				decision: activeGate.decision,
				note: values.note?.trim() ?? "",
			});
			message.success(activeGate.decision === "approved" ? "门禁已人工批准并归档裁决记录" : "门禁已人工拒绝");
			setActiveGate(null);
			await Promise.all([gateList.reload(), decisionList.reload(), onDecisionDone()]);
		} catch (error) {
			if (error instanceof Error) message.error(error.message);
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<>
			<div className="ap-section-block">
				<SectionTitle
					title="业务发布与升级门禁待办"
					count={gateList.total}
					description="文稿发布、读者评论外发、知识库合并与预算提升均须人工裁决；主控与执行 Agent 仅可发起申请。"
				/>
				{gateList.error != null ? (
					<Alert
						type="error"
						showIcon
						title={gateList.error instanceof Error ? gateList.error.message : "业务门禁读取失败"}
						action={
							<Button variant="secondary" size="small" onClick={() => void gateList.reload()}>
								重试业务门禁
							</Button>
						}
					/>
				) : !gateList.loading && gateList.total === 0 ? (
					<Empty
						compact
						title="暂无待裁决的业务门禁事项"
						detail="当 Agent 通过受控工具网关调用 request_gate 申请人工放行时，将在此排队等待人工审批。"
					/>
				) : (
					<>
						<Table<PlatformGateRow>
							rowKey="id"
							dataSource={gateList.items}
							loading={gateList.loading}
							pagination={false}
							columns={[
								{
									title: "门禁事项",
									dataIndex: "title",
									render: (title: string, row) => (
										<div>
											<strong>{title}</strong>
											{row.summary ? <div>{row.summary}</div> : null}
											<div>
												<IdChip value={row.id} />
											</div>
										</div>
									),
								},
								{
									title: "门禁类别",
									dataIndex: "category",
									width: 150,
									render: (cat: string) => <Tag color="warning">{gateCategoryLabels[cat] ?? cat}</Tag>,
								},
								{
									title: "客户范围",
									dataIndex: "project_name",
									width: 140,
									render: (v: string | null) => v ?? "机构通用",
								},
								{
									title: "发起 Agent",
									dataIndex: "requested_by_agent_name",
									width: 150,
									render: (v: string | null) => v ?? "系统记录",
								},
								{ title: "发起时间", dataIndex: "created_at", width: 130, render: shortDate },
								...(canDecideGate
									? [
											{
												title: "人工裁决",
												key: "decide",
												width: 180,
												render: (_: unknown, row: PlatformGateRow) => (
													<div className="ap-tag-group">
														<Button
															size="small"
															icon={<IconCheck size={14} />}
															onClick={() => {
																decisionForm.resetFields();
																setActiveGate({ gate: row, decision: "approved" });
															}}
														>
															批准放行
														</Button>
														<Button
															variant="danger"
															size="small"
															icon={<IconX size={14} />}
															onClick={() => {
																decisionForm.resetFields();
																setActiveGate({ gate: row, decision: "rejected" });
															}}
														>
															拒绝
														</Button>
													</div>
												),
											},
										]
									: []),
							]}
						/>
						<Pagination
							page={gateList.page}
							pageSize={gateList.pageSize}
							total={gateList.total}
							totalPages={gateList.totalPages}
							loading={gateList.loading}
							onPage={gateList.setPage}
							onPageSize={gateList.setPageSize}
						/>
					</>
				)}
			</div>

			<div className="ap-section-block">
				<SectionTitle
					title="人工裁决记录"
					count={decisionList.total}
					description="所有门禁裁决与 Mission 计划确认均写入只追加不可变表 decision_records。"
				/>
				{!decisionList.loading && decisionList.total === 0 ? (
					<Empty compact title="尚无人工裁决归档记录" detail="人工批准或拒绝门禁事项、确认总控计划后会自动留痕。" />
				) : (
					<>
						<Table<PlatformDecisionRow>
							rowKey="id"
							dataSource={decisionList.items}
							loading={decisionList.loading}
							pagination={false}
							columns={[
								{
									title: "裁决类别",
									dataIndex: "category",
									width: 150,
									render: (cat: string) => gateCategoryLabels[cat] ?? cat,
								},
								{
									title: "裁决结果",
									dataIndex: "decision",
									width: 130,
									render: (d: string) => {
										const meta = decisionOutcomeMeta[d] ?? { label: d, color: "default" };
										return <Tag color={meta.color}>{meta.label}</Tag>;
									},
								},
								{
									title: "客户范围",
									dataIndex: "project_name",
									width: 140,
									render: (v: string | null) => v ?? "机构通用",
								},
								{ title: "裁决说明", dataIndex: "note", render: (v: string) => v || "无备注" },
								{
									title: "裁决人",
									dataIndex: "decided_by_name",
									width: 130,
									render: (v: string | null) => v ?? "本地管理员",
								},
								{ title: "裁决时间", dataIndex: "decided_at", width: 130, render: shortDate },
							]}
						/>
						<Pagination
							page={decisionList.page}
							pageSize={decisionList.pageSize}
							total={decisionList.total}
							totalPages={decisionList.totalPages}
							loading={decisionList.loading}
							onPage={decisionList.setPage}
							onPageSize={decisionList.setPageSize}
						/>
					</>
				)}
			</div>

			<Modal
				open={Boolean(activeGate)}
				title={activeGate?.decision === "approved" ? "人工批准门禁事项" : "人工拒绝门禁事项"}
				okText={activeGate?.decision === "approved" ? "确认批准并留痕" : "确认拒绝并留痕"}
				confirmLoading={submitting}
				onCancel={() => setActiveGate(null)}
				onOk={() => void submitGateDecision()}
			>
				<Form form={decisionForm} name="agent-platform-gate-decision-form" layout="vertical">
					<Form.Item name="note" label="人工裁决说明（写入不可变裁决记录）">
						<Input.TextArea rows={3} maxLength={2000} placeholder="选填：记录放行条件或拒绝原因" />
					</Form.Item>
				</Form>
			</Modal>
		</>
	);
}

function MissionDetailDrawer({
	missionId,
	canManageMissions,
	onClose,
	onConfirmed,
}: {
	missionId: string | null;
	canManageMissions: boolean;
	onClose(): void;
	onConfirmed(): Promise<void>;
}) {
	const { message } = App.useApp();
	const [loading, setLoading] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const [note, setNote] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [detail, setDetail] = useState<{
		mission: PlatformMissionRow;
		versions: MissionVersionRow[];
		tasks: MissionChildTaskRow[];
	} | null>(null);

	const loadDetail = useCallback(async (id: string) => {
		setLoading(true);
		setError(null);
		try {
			const data = await api<{
				mission: PlatformMissionRow;
				versions: MissionVersionRow[];
				tasks: MissionChildTaskRow[];
			}>(`/api/agent-platform/missions/${encodeURIComponent(id)}`);
			setDetail(data);
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : "Mission 详情读取失败");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!missionId) {
			setDetail(null);
			setNote("");
			return;
		}
		void loadDetail(missionId);
	}, [missionId, loadDetail]);

	const handleConfirmPlan = async () => {
		if (!detail) return;
		setConfirming(true);
		try {
			const res = await post<{ confirmedVersion: number; taskIds: string[] }>(
				`/api/agent-platform/missions/${encodeURIComponent(detail.mission.id)}/confirm`,
				{
					version: detail.mission.current_version,
					...(note.trim() ? { note: note.trim() } : {}),
				},
			);
			message.success(`已人工确认计划 v${res.confirmedVersion}，下发 ${res.taskIds.length} 个执行任务`);
			await Promise.all([loadDetail(detail.mission.id), onConfirmed()]);
		} catch (reason) {
			message.error(reason instanceof Error ? reason.message : "计划确认失败");
		} finally {
			setConfirming(false);
		}
	};

	const statusMeta = detail ? missionStatusMeta[detail.mission.status] : null;
	return (
		<Drawer open={Boolean(missionId)} onClose={onClose} title="总控 Mission 规划与执行详情" size="large">
			<div className="ap-drawer-content">
				{error && <Alert type="error" showIcon title={error} />}
				{!loading && detail && (
					<>
						<Descriptions bordered size="small" column={2}>
							<Descriptions.Item label="Mission 标识">
								<IdChip value={detail.mission.id} />
							</Descriptions.Item>
							<Descriptions.Item label="当前状态">
								{statusMeta && <Tag color={statusMeta.color}>{statusMeta.label}</Tag>}
							</Descriptions.Item>
							<Descriptions.Item label="所属客户">{detail.mission.project_name ?? "机构通用"}</Descriptions.Item>
							<Descriptions.Item label="计划版本">
								当前 v{detail.mission.current_version}
								{detail.mission.confirmed_version ? `（已确认 v${detail.mission.confirmed_version}）` : "（未确认）"}
							</Descriptions.Item>
						</Descriptions>

						<SectionTitle title="人工下发原始指令" />
						<div className="ap-run-card">{detail.mission.command_text}</div>

						{detail.mission.status === "awaiting_confirmation" && canManageMissions && (
							<div className="ap-run-card">
								<strong>待人工确认计划（v{detail.mission.current_version}）</strong>
								<div>主控 Agent 已提交拆解步骤与单任务预算；确认后才会真正向执行队列派发子任务。</div>
								<Input
									aria-label="确认备注"
									value={note}
									onChange={(e) => setNote(e.target.value)}
									placeholder="选填：确认说明（写入不可变裁决记录）"
								/>
								<div className="ap-tag-group">
									<Button
										icon={<IconPlayerPlay size={15} />}
										busy={confirming}
										onClick={() => void handleConfirmPlan()}
									>
										确认并下发执行
									</Button>
								</div>
							</div>
						)}

						<SectionTitle title="只追加计划版本" count={detail.versions.length} />
						{detail.versions.length === 0 ? (
							<Empty
								compact
								title="主控尚未提交拆解计划"
								detail="规划任务正在等待具备 orchestrate 能力的机构主控 Agent 经本地 Runner 领取并调用 plan_mission。"
							/>
						) : (
							<Timeline
								items={detail.versions.map((ver) => ({
									key: ver.id,
									content: (
										<div className="ap-run-card">
											<div className="ap-run-head">
												<strong>计划版本 v{ver.version}</strong>
												<span>{shortDate(ver.created_at)}</span>
											</div>
											<div>预算熔断：{formatTaskBudgetSummary(ver.budget)}</div>
											<div>
												{ver.plan.map((step, idx) => (
													<div key={step.stepKey}>
														{idx + 1}. <strong>{step.title}</strong> · <Tag>{step.capability}</Tag>
														{step.skill ? ` · ${step.skill}` : ""}
													</div>
												))}
											</div>
										</div>
									),
								}))}
							/>
						)}

						<SectionTitle title="关联子任务" count={detail.tasks.length} />
						{detail.tasks.length === 0 ? (
							<Empty compact title="尚无已派发子任务" detail="计划经人工确认后将在此列出生成的执行任务。" />
						) : (
							<Table<MissionChildTaskRow>
								rowKey="id"
								size="small"
								dataSource={detail.tasks}
								pagination={false}
								columns={[
									{ title: "任务", dataIndex: "id", width: 120, render: (id: string) => <IdChip value={id} /> },
									{
										title: "能力",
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
										width: 100,
										render: (s: MissionChildTaskRow["status"]) => {
											const m = childTaskStatusLabels[s];
											return <Tag color={m.color}>{m.label}</Tag>;
										},
									},
									{
										title: "尝试",
										key: "attempts",
										width: 80,
										render: (_: unknown, row) => `${row.attempts}/${row.max_attempts}`,
									},
								]}
							/>
						)}
					</>
				)}
			</div>
		</Drawer>
	);
}

export function MissionsTab({ project, onChanged }: { project?: Project | null; onChanged(): Promise<void> }) {
	const { message } = App.useApp();
	const canManageMissions = usePermission("agent_platform.missions.manage");
	const [search, setSearch] = useState("");
	const [onlyCurrentProject, setOnlyCurrentProject] = useState(Boolean(project));
	const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
	const [createOpen, setCreateOpen] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [missionForm] = Form.useForm();

	const effectiveProjectId = project && onlyCurrentProject ? project.id : "";
	const missionList = usePaginated<PlatformMissionRow>(
		(page, pageSize) => {
			const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
			if (search.trim()) params.set("search", search.trim());
			if (effectiveProjectId) params.set("projectId", effectiveProjectId);
			return api<Paginated<PlatformMissionRow>>(`/api/agent-platform/missions?${params}`);
		},
		[search, effectiveProjectId],
	);

	const createMission = async () => {
		try {
			const values = await missionForm.validateFields();
			setSubmitting(true);
			const res = await post<{ missionId: string; planningTaskId: string | null }>("/api/agent-platform/missions", {
				title: values.title.trim(),
				commandText: values.commandText.trim(),
				projectId: project && values.bindCurrentProject ? project.id : null,
			});
			setCreateOpen(false);
			message.success(
				res.planningTaskId
					? "总控 Mission 已创建并向主控 Agent 派发规划任务"
					: "Mission 已记录（当前尚未配置机构主控 Agent）",
			);
			await Promise.all([missionList.reload(), onChanged()]);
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
						<Button variant="secondary" icon={<IconRefresh size={15} />} onClick={() => void missionList.reload()}>
							刷新
						</Button>
						<Button
							permission="agent_platform.missions.manage"
							icon={<IconPlus size={15} />}
							onClick={() => {
								missionForm.resetFields();
								missionForm.setFieldsValue({ bindCurrentProject: Boolean(project) });
								setCreateOpen(true);
							}}
						>
							下发总控指令
						</Button>
					</div>
				}
			>
				<Input.Search
					aria-label="搜索 Mission 标题或指令"
					className="ap-search-input"
					placeholder="搜索 Mission 标题或指令内容"
					allowClear
					onSearch={setSearch}
				/>
				{project && (
					<Select
						aria-label="Mission 客户范围筛选"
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

			{missionList.error != null && (
				<Alert
					type="error"
					showIcon
					title={missionList.error instanceof Error ? missionList.error.message : "Mission 列表读取失败"}
					action={
						<Button variant="secondary" size="small" onClick={() => void missionList.reload()}>
							重试列表
						</Button>
					}
				/>
			)}

			{!missionList.loading && missionList.error == null && missionList.total === 0 ? (
				<Empty
					title="暂无总控 Mission"
					detail="下发自然语言总控指令后，主控 Agent 将通过受控工具网关提交只追加拆解计划，经人工确认后再派发执行任务。"
				/>
			) : (
				<>
					<Table<PlatformMissionRow>
						rowKey="id"
						dataSource={missionList.items}
						loading={missionList.loading}
						pagination={false}
						columns={[
							{
								title: "Mission 标题",
								dataIndex: "title",
								render: (title: string, row) => (
									<div>
										<strong>{title}</strong>
										<div>
											<IdChip value={row.id} />
										</div>
									</div>
								),
							},
							{
								title: "客户范围",
								dataIndex: "project_name",
								width: 150,
								render: (v: string | null) => v ?? "机构通用",
							},
							{
								title: "状态",
								dataIndex: "status",
								width: 140,
								render: (s: PlatformMissionRow["status"]) => {
									const meta = missionStatusMeta[s];
									return <Tag color={meta.color}>{meta.label}</Tag>;
								},
							},
							{
								title: "计划版本",
								key: "ver",
								width: 120,
								render: (_: unknown, row) => (row.current_version > 0 ? `v${row.current_version}` : "等待主控规划"),
							},
							{ title: "创建时间", dataIndex: "created_at", width: 130, render: shortDate },
							{
								title: "操作",
								key: "detail",
								width: 130,
								render: (_: unknown, row) => (
									<Button variant="link" size="small" onClick={() => setSelectedMissionId(row.id)}>
										{row.status === "awaiting_confirmation" ? "查看并确认计划" : "查看计划"}
									</Button>
								),
							},
						]}
					/>
					<Pagination
						page={missionList.page}
						pageSize={missionList.pageSize}
						total={missionList.total}
						totalPages={missionList.totalPages}
						loading={missionList.loading}
						onPage={missionList.setPage}
						onPageSize={missionList.setPageSize}
					/>
				</>
			)}

			<MissionDetailDrawer
				missionId={selectedMissionId}
				canManageMissions={canManageMissions}
				onClose={() => setSelectedMissionId(null)}
				onConfirmed={async () => {
					await Promise.all([missionList.reload(), onChanged()]);
				}}
			/>

			<Modal
				open={createOpen}
				title="下发总控 Mission 指令"
				okText="创建并交由主控规划"
				confirmLoading={submitting}
				onCancel={() => setCreateOpen(false)}
				onOk={() => void createMission()}
			>
				<Form form={missionForm} name="agent-platform-mission-form" layout="vertical">
					<Form.Item name="title" label="Mission 标题" rules={[{ required: true, message: "请输入 Mission 标题" }]}>
						<Input maxLength={200} placeholder="如 整理本周产品知识变更并准备校核文稿草案" />
					</Form.Item>
					<Form.Item
						name="commandText"
						label="总控目标与约束说明"
						rules={[{ required: true, message: "请输入指令说明" }]}
					>
						<Input.TextArea
							rows={4}
							maxLength={4000}
							placeholder="描述期望达成的目标与边界；主控 Agent 只负责生成计划草案，必须经人工确认后才会执行。"
						/>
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
