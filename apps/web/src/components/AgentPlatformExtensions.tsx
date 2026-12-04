import { IconCheck, IconPlayerPlay, IconRefresh, IconSend, IconX } from "@tabler/icons-react";
import { Alert, App, Descriptions, Drawer, Form, Input, Modal, Popconfirm, Select, Table, Tag, Timeline } from "antd";
import { useCallback, useEffect, useState } from "react";
import { Button, usePermission } from "../access";
import { api, post } from "../api";
import { usePaginated } from "../hooks/usePagination";
import type { Paginated, Project } from "../types";
import { Empty, FilterBar, IdChip, Pagination, SectionTitle, shortDate } from "../ui/primitives";

// ============================================================================
// Shared Types & Chinese Label Maps (Zero Raw English Enums in UI)
// ============================================================================
export type BrowserProfileRow = {
	id: string;
	project_id: string | null;
	name: string;
	browser_type: "chrome_cdp" | "webbridge" | "playwright_local";
	cdp_url: string;
	account_category: "anonymous" | "logged_in_user";
	rate_limit_per_minute: number;
	daily_cap: number;
	enabled: boolean;
	runtime_status: "unknown" | "ready" | "degraded" | "offline";
	last_checked_at: string | null;
	updated_at: string;
};

export type BrowserCaptureStatusView = {
	contractVersion: string;
	consumerAppEquivalent: false;
	comparableToApiBatches: false;
	profiles: BrowserProfileRow[];
	todayUsage: Array<{ platform: string; status: string; failure_code: string | null; count: number }>;
};

export type PlatformBrowserCaptureRow = {
	id: string;
	project_id: string | null;
	project_name?: string | null;
	agent_name?: string | null;
	contract_version: string;
	platform: string;
	query_text: string;
	account_category: "anonymous" | "logged_in_user";
	status: "complete" | "failed";
	failure_code:
		| "captcha_required"
		| "login_required"
		| "ui_changed"
		| "blocked"
		| "render_timeout"
		| "rate_limited"
		| null;
	answer_text: string;
	visible_sources: Array<{ title?: string; url: string; cited?: boolean }>;
	dom_summary_hash: string;
	dry_run: boolean;
	captured_at: string;
};

export type CommentSourceRow = {
	id: string;
	project_id: string | null;
	source_kind: "github_issues" | "wechat_official" | "x_replies" | "site_comments";
	name: string;
	target_ref: string;
	enabled: boolean;
	sync_cursor: string;
	last_synced_at: string | null;
};

export type PlatformCommentThreadRow = {
	id: string;
	project_id: string | null;
	project_name?: string | null;
	source_kind: CommentSourceRow["source_kind"];
	external_thread_id: string;
	title: string;
	thread_url: string | null;
	classification: "unclassified" | "question" | "feedback" | "spam" | "sensitive";
	status: "open" | "awaiting_approval" | "approved_to_send" | "replied" | "ignored" | "escalated";
	message_count: number;
	latest_draft_id?: string | null;
	latest_draft_version?: number | null;
	latest_draft_status?: string | null;
	last_message_at: string;
};

type CommentMessageRow = {
	id: string;
	author_handle: string;
	body_text: string;
	message_url: string | null;
	posted_at: string;
};

type ReplyDraftRow = {
	id: string;
	version: number;
	reply_markdown: string;
	citation_refs: string[];
	escalated_no_basis: boolean;
	status: "pending_approval" | "approved" | "rejected" | "sent";
	approval_note: string | null;
	created_at: string;
	approved_at: string | null;
};

type ReplyReceiptRow = {
	id: string;
	delivery_mode: "manual_human" | "agent_assisted_after_approval";
	external_reply_url: string | null;
	external_reply_id: string | null;
	vault_note_id: string | null;
	note: string;
	sent_at: string;
};

export type VerificationPolicyView = {
	id: string;
	auto_trigger_on_verified_receipt: boolean;
	observation_window_hours: number;
	publish_automation_level: "L0" | "L1" | "L2";
	updated_at: string;
};

export type PendingVerifiedOrderRow = {
	order_id: string;
	project_id: string;
	project_name: string;
	article_id: string;
	article_version: number;
	article_title: string | null;
	baseline_batch_id: string;
	completed_at: string | null;
};

export type PublicationVerificationRow = {
	id: string;
	project_id: string;
	project_name?: string;
	publication_order_id: string;
	article_id: string;
	article_version: number;
	baseline_batch_id: string;
	retest_batch_id: string | null;
	url_domain_verified: boolean;
	content_match_verified: boolean;
	status: "pending_window" | "retesting" | "limited" | "completed" | "failed";
	window_ends_at: string;
	comparison_summary: {
		comparable?: boolean;
		note?: string;
		pairedObservations?: Array<{
			providerId: string;
			metric: string;
			pairedQuestions: number;
			delta: number | null;
			ci95: [number, number] | null;
			comparable: boolean;
		}>;
	};
	non_causal_disclosure: string;
	updated_at: string;
};

export type VerificationStatusView = {
	policy: VerificationPolicyView | null;
	pendingVerifiedOrders: PendingVerifiedOrderRow[];
	verifications: PublicationVerificationRow[];
	nonCausalDisclosure: string;
};

export const browserTypeLabels: Record<BrowserProfileRow["browser_type"], string> = {
	chrome_cdp: "Chrome CDP 本机回环",
	webbridge: "WebBridge 浏览器桥接",
	playwright_local: "本机受控 Playwright",
};

export const browserRuntimeMeta: Record<BrowserProfileRow["runtime_status"], { label: string; color: string }> = {
	ready: { label: "运行就绪", color: "success" },
	degraded: { label: "运行降级", color: "warning" },
	offline: { label: "未连接 / 离线", color: "error" },
	unknown: { label: "尚未自检", color: "default" },
};

export const browserAccountLabels: Record<BrowserProfileRow["account_category"], string> = {
	anonymous: "匿名无痕会话",
	logged_in_user: "本机已登录会话（零凭据上传）",
};

export const browserFailureLabels: Record<NonNullable<PlatformBrowserCaptureRow["failure_code"]>, string> = {
	captcha_required: "遇到验证码停止（禁绕过）",
	login_required: "需本机登录态",
	ui_changed: "目标页面结构变化",
	blocked: "目标站点风控拦截",
	render_timeout: "页面渲染超时",
	rate_limited: "触发采样速率限制",
};

export const commentSourceLabels: Record<CommentSourceRow["source_kind"], string> = {
	github_issues: "GitHub Issues / Discussions",
	wechat_official: "微信公众号留言",
	x_replies: "X 评论与回复",
	site_comments: "官网 / 技术博客评论",
};

export const commentClassMeta: Record<PlatformCommentThreadRow["classification"], { label: string; color: string }> = {
	unclassified: { label: "待分类", color: "default" },
	question: { label: "技术提问", color: "processing" },
	feedback: { label: "产品反馈", color: "blue" },
	spam: { label: "垃圾信息（忽略）", color: "default" },
	sensitive: { label: "敏感 / 投诉（仅限人工）", color: "error" },
};

export const commentThreadStatusMeta: Record<PlatformCommentThreadRow["status"], { label: string; color: string }> = {
	open: { label: "待拟回复草稿", color: "default" },
	awaiting_approval: { label: "待人工门禁审批", color: "warning" },
	approved_to_send: { label: "已批准待外发", color: "processing" },
	replied: { label: "已回复并沉淀知识", color: "success" },
	ignored: { label: "已忽略", color: "default" },
	escalated: { label: "已升级人工处理", color: "error" },
};

const replyDraftStatusMeta: Record<ReplyDraftRow["status"], { label: string; color: string }> = {
	pending_approval: { label: "待人工审批", color: "warning" },
	approved: { label: "人工已批准", color: "processing" },
	rejected: { label: "已退回重拟", color: "error" },
	sent: { label: "已登记回执", color: "success" },
};

export const publishLevelLabels: Record<VerificationPolicyView["publish_automation_level"], string> = {
	L0: "L0 人工发布并提交回执（默认）",
	L1: "L1 创建外部平台草稿待人工确认",
	L2: "L2 客户自有官网受控发布（须门禁）",
};

export const verificationStatusMeta: Record<PublicationVerificationRow["status"], { label: string; color: string }> = {
	pending_window: { label: "等待观测窗口", color: "default" },
	retesting: { label: "同配置复测采集中", color: "processing" },
	limited: { label: "样本有限（未达配对门槛）", color: "warning" },
	completed: { label: "已完成配对对比", color: "success" },
	failed: { label: "校验或复测失败", color: "error" },
};

const metricNameLabels: Record<string, string> = {
	brandMentionRate: "品牌提及率",
	citationRate: "来源引用率",
	monitoredBrandShare: "监测品牌声量占比",
	firstPositionRate: "首位推荐率",
};

function formatDeltaPercent(value: number | null | undefined): string {
	if (typeof value !== "number" || Number.isNaN(value)) return "未知";
	const pct = (value * 100).toFixed(1);
	return value > 0 ? `+${pct}%` : `${pct}%`;
}

// ============================================================================
// P4: Browser Capture Visual Tab
// ============================================================================
function BrowserCaptureDetailDrawer({ item, onClose }: { item: PlatformBrowserCaptureRow | null; onClose(): void }) {
	return (
		<Drawer open={Boolean(item)} onClose={onClose} title="浏览器采样证据详情（独立口径）" size="large">
			{item && (
				<div className="ap-drawer-content">
					<Alert
						type="info"
						showIcon
						title={`独立合同 ${item.contract_version}：仅用于网页可见表现核查，不计入正式 API 批次指标与趋势。`}
					/>
					<Descriptions bordered size="small" column={2}>
						<Descriptions.Item label="证据标识">
							<IdChip value={item.id} />
						</Descriptions.Item>
						<Descriptions.Item label="目标平台">{item.platform}</Descriptions.Item>
						<Descriptions.Item label="会话类别">
							{browserAccountLabels[item.account_category] ?? item.account_category}
						</Descriptions.Item>
						<Descriptions.Item label="采样状态">
							{item.status === "complete" ? (
								<Tag color="success">已完成</Tag>
							) : (
								<Tag color="warning">{item.failure_code ? browserFailureLabels[item.failure_code] : "采样受阻"}</Tag>
							)}
							{item.dry_run ? <Tag>预检演练</Tag> : null}
						</Descriptions.Item>
						<Descriptions.Item label="DOM 结构摘要" span={2}>
							<IdChip value={item.dom_summary_hash} label="DOM" />
						</Descriptions.Item>
					</Descriptions>
					<SectionTitle title="采样提问" />
					<div>{item.query_text}</div>
					<SectionTitle title="网页可见回答摘录" />
					<div>{item.answer_text || "未采集到正文（受阻停机或空白响应）"}</div>
					<SectionTitle title="可见引用来源" count={item.visible_sources?.length ?? 0} />
					{!item.visible_sources || item.visible_sources.length === 0 ? (
						<Empty compact title="无可见外部来源链接" detail="页面未展示参考链接或采样提前终止。" />
					) : (
						<div className="ap-tag-group">
							{item.visible_sources.map((src) => (
								<Tag key={src.url} color={src.cited ? "blue" : "default"}>
									{src.title ? `${src.title} · ` : ""}
									{src.url}
								</Tag>
							))}
						</div>
					)}
				</div>
			)}
		</Drawer>
	);
}

export function BrowserCaptureTab({
	project,
	initialStatus = null,
}: {
	project?: Project | null;
	initialStatus?: BrowserCaptureStatusView | null;
}) {
	const [statusView, setStatusView] = useState<BrowserCaptureStatusView | null>(initialStatus);
	const [statusFilter, setStatusFilter] = useState<string>("");
	const [selected, setSelected] = useState<PlatformBrowserCaptureRow | null>(null);

	const loadProfiles = useCallback(async () => {
		try {
			const qs = project?.id ? `?projectId=${encodeURIComponent(project.id)}` : "";
			const data = await api<BrowserCaptureStatusView>(`/api/agent-platform/browser-captures/profiles${qs}`);
			setStatusView(data);
		} catch {
			// Keep existing view if offline/initial render
		}
	}, [project?.id]);

	useEffect(() => {
		void loadProfiles();
	}, [loadProfiles]);

	const captures = usePaginated<PlatformBrowserCaptureRow>(
		(page, pageSize) => {
			const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
			if (project?.id) params.set("projectId", project.id);
			if (statusFilter) params.set("status", statusFilter);
			return api<Paginated<PlatformBrowserCaptureRow>>(`/api/agent-platform/browser-captures?${params}`);
		},
		[project?.id, statusFilter],
	);

	const profiles = statusView?.profiles ?? [];
	return (
		<>
			<Alert
				type="info"
				showIcon
				title="独立网页采样口径（geo.browser-capture.v1）：与云端正式 API 批次完全隔离，绝不混入正式可见度指标；本机回环浏览器配置与运行态探针可由 capture.browser Agent 通过受控 MCP 工具自助完成，遇验证码立即如实停机记录。"
			/>

			<SectionTitle
				title="本机浏览器通道运行态"
				count={profiles.length}
				description="由 Agent 调用 configure_browser_capture 与 refresh_browser_runtime 维护，平台不保存任何 Cookie 或账号密码。"
				extra={
					<Button variant="secondary" size="small" icon={<IconRefresh size={14} />} onClick={() => void loadProfiles()}>
						刷新通道状态
					</Button>
				}
			/>
			{profiles.length === 0 ? (
				<Empty
					compact
					title="尚无已登记的本机浏览器采样通道"
					detail="启动绑定 capture.browser 能力的本地 Agent 后，可通过 configure_browser_capture 自动登记本机 Chrome CDP 回环或 WebBridge 通道。"
				/>
			) : (
				<Table<BrowserProfileRow>
					rowKey="id"
					size="small"
					pagination={false}
					dataSource={profiles}
					columns={[
						{ title: "通道名称", dataIndex: "name" },
						{
							title: "连接方式",
							dataIndex: "browser_type",
							render: (v: BrowserProfileRow["browser_type"]) => browserTypeLabels[v] ?? v,
						},
						{ title: "本机回环端点", dataIndex: "cdp_url" },
						{
							title: "会话类别",
							dataIndex: "account_category",
							render: (v: BrowserProfileRow["account_category"]) => browserAccountLabels[v] ?? v,
						},
						{
							title: "配额限制",
							key: "limits",
							render: (_, row) => `${row.rate_limit_per_minute} 次/分 · 日上限 ${row.daily_cap} 次`,
						},
						{
							title: "运行健康度",
							dataIndex: "runtime_status",
							render: (v: BrowserProfileRow["runtime_status"], row) => {
								const meta = browserRuntimeMeta[v] ?? browserRuntimeMeta.unknown;
								return (
									<div className="ap-tag-group">
										<Tag color={meta.color}>{meta.label}</Tag>
										{!row.enabled ? <Tag>已停用</Tag> : null}
									</div>
								);
							},
						},
					]}
				/>
			)}

			<SectionTitle
				title="浏览器采样只读证据记录"
				count={captures.total}
				description="记录只追加不可覆盖；点击行内查看可核对网页正文摘录与可见引用来源。"
			/>
			<FilterBar>
				<Select
					value={statusFilter}
					onChange={setStatusFilter}
					options={[
						{ value: "", label: "全部采样状态" },
						{ value: "complete", label: "已完成采样" },
						{ value: "failed", label: "受阻 / 验证码停机" },
					]}
				/>
				<Button variant="secondary" icon={<IconRefresh size={14} />} onClick={() => void captures.reload()}>
					刷新记录
				</Button>
			</FilterBar>

			{captures.error != null ? (
				<Alert
					type="error"
					showIcon
					title={captures.error instanceof Error ? captures.error.message : "浏览器采样记录读取失败"}
				/>
			) : !captures.loading && captures.total === 0 ? (
				<Empty compact title="暂无浏览器采样证据" detail="Agent 提交的网页采样证据将按独立口径只读归档于此。" />
			) : (
				<>
					<Table<PlatformBrowserCaptureRow>
						rowKey="id"
						dataSource={captures.items}
						loading={captures.loading}
						pagination={false}
						columns={[
							{
								title: "平台与提问",
								dataIndex: "query_text",
								render: (q: string, row) => (
									<div>
										<Tag>{row.platform}</Tag> <strong>{q}</strong>
										{row.dry_run ? <Tag>预检演练</Tag> : null}
									</div>
								),
							},
							{
								title: "所属客户",
								dataIndex: "project_name",
								width: 150,
								render: (v: string | null | undefined) => v || "机构通用",
							},
							{
								title: "状态与阻断原因",
								dataIndex: "status",
								width: 210,
								render: (st: PlatformBrowserCaptureRow["status"], row) =>
									st === "complete" ? (
										<Tag color="success">已完成（来源 {row.visible_sources?.length ?? 0}）</Tag>
									) : (
										<Tag color="warning">{row.failure_code ? browserFailureLabels[row.failure_code] : "采样受阻"}</Tag>
									),
							},
							{ title: "采样时间", dataIndex: "captured_at", width: 130, render: shortDate },
							{
								title: "操作",
								key: "view",
								width: 100,
								render: (_, row) => (
									<Button variant="link" size="small" onClick={() => setSelected(row)}>
										查看详情
									</Button>
								),
							},
						]}
					/>
					<Pagination
						page={captures.page}
						pageSize={captures.pageSize}
						total={captures.total}
						totalPages={captures.totalPages}
						loading={captures.loading}
						onPage={captures.setPage}
						onPageSize={captures.setPageSize}
					/>
				</>
			)}

			<BrowserCaptureDetailDrawer item={selected} onClose={() => setSelected(null)} />
		</>
	);
}

// ============================================================================
// P5: Comment Reply Closed-Loop Tab
// ============================================================================
function CommentThreadDrawer({
	threadId,
	canManageComments,
	onClose,
	onUpdated,
}: {
	threadId: string | null;
	canManageComments: boolean;
	onClose(): void;
	onUpdated(): Promise<void>;
}) {
	const { message } = App.useApp();
	const [loading, setLoading] = useState(false);
	const [busyDraftId, setBusyDraftId] = useState<string | null>(null);
	const [receiptDraftId, setReceiptDraftId] = useState<string | null>(null);
	const [receiptForm] = Form.useForm<{ externalReplyUrl?: string; externalReplyId?: string; note?: string }>();
	const [detail, setDetail] = useState<{
		thread: PlatformCommentThreadRow;
		messages: CommentMessageRow[];
		drafts: ReplyDraftRow[];
		receipts: ReplyReceiptRow[];
	} | null>(null);

	const loadDetail = useCallback(
		async (id: string) => {
			setLoading(true);
			try {
				const res = await api<{
					thread: PlatformCommentThreadRow;
					messages: CommentMessageRow[];
					drafts: ReplyDraftRow[];
					receipts: ReplyReceiptRow[];
				}>(`/api/agent-platform/comments/threads/${encodeURIComponent(id)}`);
				setDetail(res);
			} catch (error) {
				message.error(error instanceof Error ? error.message : "评论讨论串详情加载失败");
			} finally {
				setLoading(false);
			}
		},
		[message],
	);

	useEffect(() => {
		if (!threadId) {
			setDetail(null);
			return;
		}
		void loadDetail(threadId);
	}, [threadId, loadDetail]);

	const handleDecision = async (draftId: string, decision: "approved" | "rejected") => {
		setBusyDraftId(draftId);
		try {
			await post(`/api/agent-platform/comments/drafts/${encodeURIComponent(draftId)}/approve`, {
				decision,
				note: decision === "approved" ? "人工核对知识引用无误，准予外发" : "退回重拟",
			});
			message.success(decision === "approved" ? "已批准回复草稿，可执行外发并登记回执" : "已退回该回复草稿");
			if (threadId) await loadDetail(threadId);
			await onUpdated();
		} catch (error) {
			message.error(error instanceof Error ? error.message : "审批操作失败");
		} finally {
			setBusyDraftId(null);
		}
	};

	const submitReceipt = async () => {
		if (!receiptDraftId) return;
		const values = await receiptForm.validateFields();
		setBusyDraftId(receiptDraftId);
		try {
			await post(`/api/agent-platform/comments/drafts/${encodeURIComponent(receiptDraftId)}/receipt`, {
				externalReplyUrl: values.externalReplyUrl?.trim() || null,
				externalReplyId: values.externalReplyId?.trim() || null,
				note: values.note?.trim() || "",
			});
			message.success("已登记发送回执，并自动将已答问题沉淀至知识库 Vault");
			setReceiptDraftId(null);
			receiptForm.resetFields();
			if (threadId) await loadDetail(threadId);
			await onUpdated();
		} catch (error) {
			message.error(error instanceof Error ? error.message : "回执登记失败");
		} finally {
			setBusyDraftId(null);
		}
	};

	return (
		<>
			<Drawer open={Boolean(threadId)} onClose={onClose} title="读者评论讨论串与回复门禁" size="large">
				{!loading && detail && (
					<div className="ap-drawer-content">
						<Descriptions bordered size="small" column={2}>
							<Descriptions.Item label="来源渠道">
								{commentSourceLabels[detail.thread.source_kind] ?? detail.thread.source_kind}
							</Descriptions.Item>
							<Descriptions.Item label="当前状态">
								<Tag color={commentThreadStatusMeta[detail.thread.status].color}>
									{commentThreadStatusMeta[detail.thread.status].label}
								</Tag>
							</Descriptions.Item>
							<Descriptions.Item label="评论分类">
								<Tag color={commentClassMeta[detail.thread.classification].color}>
									{commentClassMeta[detail.thread.classification].label}
								</Tag>
							</Descriptions.Item>
							<Descriptions.Item label="外部会话标识">{detail.thread.external_thread_id}</Descriptions.Item>
						</Descriptions>

						<SectionTitle title="读者原始评论记录（不可变）" count={detail.messages.length} />
						<Timeline
							items={detail.messages.map((msg) => ({
								key: msg.id,
								content: (
									<div>
										<strong>{msg.author_handle}</strong> · {shortDate(msg.posted_at)}
										<div>{msg.body_text}</div>
									</div>
								),
							}))}
						/>

						<SectionTitle
							title="Agent 回复草稿与人工审批"
							count={detail.drafts.length}
							description="草稿必须绑定当前客户已核准对外公开的知识或采集证据，禁止承诺排名或宣称因果。"
						/>
						{detail.drafts.length === 0 ? (
							<Empty compact title="尚无回复草稿" detail="等待 reply.comment Agent 起草或敏感问题由人工直接处理。" />
						) : (
							detail.drafts.map((draft) => {
								const meta = replyDraftStatusMeta[draft.status];
								return (
									<div key={draft.id} className="ap-run-card">
										<div className="ap-run-head">
											<span>
												<strong>第 v{draft.version} 版回复草稿</strong> · <Tag color={meta.color}>{meta.label}</Tag>
												{draft.escalated_no_basis ? <Tag color="warning">缺少可靠依据转人工</Tag> : null}
											</span>
											<span>{shortDate(draft.created_at)}</span>
										</div>
										<div>{draft.reply_markdown}</div>
										{draft.citation_refs.length > 0 && (
											<div className="ap-tag-group">
												<span>依据引用：</span>
												{draft.citation_refs.map((ref) => (
													<IdChip key={ref} value={ref} />
												))}
											</div>
										)}
										{canManageComments && draft.status === "pending_approval" && !draft.escalated_no_basis && (
											<div className="ap-tag-group">
												<Popconfirm
													title="确认核准该回复草稿对外发送？"
													onConfirm={() => void handleDecision(draft.id, "approved")}
												>
													<Button size="small" icon={<IconCheck size={14} />} busy={busyDraftId === draft.id}>
														批准回复
													</Button>
												</Popconfirm>
												<Popconfirm
													title="确认退回该草稿？"
													onConfirm={() => void handleDecision(draft.id, "rejected")}
												>
													<Button
														variant="danger"
														size="small"
														icon={<IconX size={14} />}
														busy={busyDraftId === draft.id}
													>
														退回重拟
													</Button>
												</Popconfirm>
											</div>
										)}
										{canManageComments && draft.status === "approved" && (
											<div>
												<Button
													size="small"
													icon={<IconSend size={14} />}
													busy={busyDraftId === draft.id}
													onClick={() => setReceiptDraftId(draft.id)}
												>
													登记发送回执并沉淀问答
												</Button>
											</div>
										)}
									</div>
								);
							})
						)}

						{detail.receipts.length > 0 && (
							<>
								<SectionTitle title="对外发送回执与知识沉淀" count={detail.receipts.length} />
								{detail.receipts.map((rc) => (
									<div key={rc.id} className="ap-run-card">
										<div>
											回执时间：{shortDate(rc.sent_at)} · 交付方式：
											{rc.delivery_mode === "manual_human" ? "人工直接回复" : "人工批准后 Agent 辅助回填"}
										</div>
										{rc.external_reply_url && <div>外部链接：{rc.external_reply_url}</div>}
										{rc.vault_note_id && (
											<div>
												沉淀 Vault 问答笔记：
												<IdChip value={rc.vault_note_id} label="Vault" />
											</div>
										)}
									</div>
								))}
							</>
						)}
					</div>
				)}
			</Drawer>

			<Modal
				open={Boolean(receiptDraftId)}
				title="登记评论回复回执并沉淀至知识库 Vault"
				onCancel={() => setReceiptDraftId(null)}
				onOk={() => void submitReceipt()}
				okText="确认登记回执"
				cancelText="取消"
			>
				<Form form={receiptForm} name="comment-reply-receipt-form" layout="vertical">
					<Form.Item name="externalReplyUrl" label="实际回复链接（选填）">
						<Input placeholder="https://github.com/org/repo/issues/1#issuecomment-..." />
					</Form.Item>
					<Form.Item name="externalReplyId" label="平台回复标识（选填）">
						<Input placeholder="例如 issuecomment-1024" />
					</Form.Item>
					<Form.Item name="note" label="回执备注">
						<Input.TextArea rows={2} placeholder="核对说明" />
					</Form.Item>
				</Form>
			</Modal>
		</>
	);
}

export function CommentsWorkflowTab({
	project,
	initialSources = null,
	onChanged,
}: {
	project?: Project | null;
	initialSources?: CommentSourceRow[] | null;
	onChanged(): Promise<void>;
}) {
	const canManageComments = usePermission("agent_platform.comments.manage");
	const [sources, setSources] = useState<CommentSourceRow[]>(initialSources ?? []);
	const [statusFilter, setStatusFilter] = useState<string>("");
	const [activeThreadId, setActiveThreadId] = useState<string | null>(null);

	const loadSources = useCallback(async () => {
		try {
			const qs = project?.id ? `?projectId=${encodeURIComponent(project.id)}` : "";
			const res = await api<{ sources: CommentSourceRow[] }>(`/api/agent-platform/comments/sources${qs}`);
			setSources(res.sources);
		} catch {
			// Ignore transient error during initial mount
		}
	}, [project?.id]);

	useEffect(() => {
		void loadSources();
	}, [loadSources]);

	const threads = usePaginated<PlatformCommentThreadRow>(
		(page, pageSize) => {
			const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
			if (project?.id) params.set("projectId", project.id);
			if (statusFilter) params.set("status", statusFilter);
			return api<Paginated<PlatformCommentThreadRow>>(`/api/agent-platform/comments/threads?${params}`);
		},
		[project?.id, statusFilter],
	);

	return (
		<>
			<Alert
				type="info"
				showIcon
				title="读者评论闭环：评论渠道由 reply.comment Agent 经 MCP 自助订阅并只读拉取；敏感评论自动转人工，技术提问草稿须附已核准公开知识引用并经人工门禁放行，发送回执自动沉淀为 Vault 问答资产。"
			/>

			<SectionTitle
				title="已配置评论接入源"
				count={sources.length}
				description="仅保存仓库或栏目公开标识与同步游标，禁止上传第三方平台账号密码或 Cookie。"
			/>
			{sources.length === 0 ? (
				<Empty
					compact
					title="尚无评论接入源"
					detail="由 reply.comment Agent 调用 configure_comment_source 配置 GitHub Issues、公众号或站内评论源。"
				/>
			) : (
				<div className="ap-tag-group">
					{sources.map((src) => (
						<Tag key={src.id} color={src.enabled ? "blue" : "default"}>
							{commentSourceLabels[src.source_kind] ?? src.source_kind}：{src.name}（{src.target_ref}）
						</Tag>
					))}
				</div>
			)}

			<SectionTitle title="读者评论讨论串" count={threads.total} />
			<FilterBar>
				<Select
					value={statusFilter}
					onChange={setStatusFilter}
					options={[
						{ value: "", label: "全部处理状态" },
						{ value: "open", label: "待拟回复草稿" },
						{ value: "awaiting_approval", label: "待人工门禁审批" },
						{ value: "approved_to_send", label: "已批准待外发" },
						{ value: "replied", label: "已回复并沉淀" },
						{ value: "escalated", label: "敏感转人工" },
					]}
				/>
				<Button variant="secondary" icon={<IconRefresh size={14} />} onClick={() => void threads.reload()}>
					刷新评论列表
				</Button>
			</FilterBar>

			{threads.error != null ? (
				<Alert
					type="error"
					showIcon
					title={threads.error instanceof Error ? threads.error.message : "评论讨论串读取失败"}
				/>
			) : !threads.loading && threads.total === 0 ? (
				<Empty compact title="当前没有待处理或历史读者评论" detail="新同步的提问会自动进入队列并触发草稿拟定。" />
			) : (
				<>
					<Table<PlatformCommentThreadRow>
						rowKey="id"
						dataSource={threads.items}
						loading={threads.loading}
						pagination={false}
						columns={[
							{
								title: "讨论主题",
								dataIndex: "title",
								render: (title: string, row) => (
									<div>
										<strong>{title}</strong>
										<div>
											<span>{commentSourceLabels[row.source_kind] ?? row.source_kind}</span> ·{" "}
											<span>{row.external_thread_id}</span>
										</div>
									</div>
								),
							},
							{
								title: "分类",
								dataIndex: "classification",
								width: 170,
								render: (c: PlatformCommentThreadRow["classification"]) => (
									<Tag color={commentClassMeta[c].color}>{commentClassMeta[c].label}</Tag>
								),
							},
							{
								title: "闭环状态",
								dataIndex: "status",
								width: 170,
								render: (st: PlatformCommentThreadRow["status"]) => (
									<Tag color={commentThreadStatusMeta[st].color}>{commentThreadStatusMeta[st].label}</Tag>
								),
							},
							{ title: "消息数", dataIndex: "message_count", width: 90 },
							{ title: "最近更新", dataIndex: "last_message_at", width: 130, render: shortDate },
							{
								title: "操作",
								key: "action",
								width: 130,
								render: (_, row) => (
									<Button variant="secondary" size="small" onClick={() => setActiveThreadId(row.id)}>
										查看与审批
									</Button>
								),
							},
						]}
					/>
					<Pagination
						page={threads.page}
						pageSize={threads.pageSize}
						total={threads.total}
						totalPages={threads.totalPages}
						loading={threads.loading}
						onPage={threads.setPage}
						onPageSize={threads.setPageSize}
					/>
				</>
			)}

			<CommentThreadDrawer
				threadId={activeThreadId}
				canManageComments={canManageComments}
				onClose={() => setActiveThreadId(null)}
				onUpdated={async () => {
					await Promise.all([threads.reload(), onChanged()]);
				}}
			/>
		</>
	);
}

// ============================================================================
// P6: Auto-Verification Closed-Loop Tab
// ============================================================================
export function AutoVerificationTab({
	project,
	initialData = null,
	onChanged,
}: {
	project?: Project | null;
	initialData?: VerificationStatusView | null;
	onChanged(): Promise<void>;
}) {
	const { message } = App.useApp();
	const canManageVerify = usePermission("agent_platform.verify.manage");
	const [data, setData] = useState<VerificationStatusView | null>(initialData);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);

	const loadData = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const qs = project?.id ? `?projectId=${encodeURIComponent(project.id)}` : "";
			const res = await api<VerificationStatusView>(`/api/agent-platform/verifications${qs}`);
			setData(res);
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : "自动复测状态读取失败");
		} finally {
			setLoading(false);
		}
	}, [project?.id]);

	useEffect(() => {
		if (!initialData) void loadData();
	}, [initialData, loadData]);

	const handleTrigger = async (orderId: string) => {
		setBusyId(orderId);
		try {
			await post("/api/agent-platform/verifications/trigger", {
				publicationOrderId: orderId,
				contentMatchVerified: true,
			});
			message.success("已按原基线完整冻结 config 创建同配置复测批次");
			await Promise.all([loadData(), onChanged()]);
		} catch (reason) {
			message.error(reason instanceof Error ? reason.message : "触发复测失败");
		} finally {
			setBusyId(null);
		}
	};

	const handleRefreshOne = async (verificationId: string) => {
		setBusyId(verificationId);
		try {
			await post(`/api/agent-platform/verifications/${encodeURIComponent(verificationId)}/refresh`);
			message.success("已同步最新复测配对观测状态");
			await loadData();
		} catch (reason) {
			message.error(reason instanceof Error ? reason.message : "刷新配对状态失败");
		} finally {
			setBusyId(null);
		}
	};

	const policy = data?.policy ?? null;
	const pendingOrders = data?.pendingVerifiedOrders ?? [];
	const verifications = data?.verifications ?? [];

	return (
		<>
			<Alert
				type="warning"
				showIcon
				title={
					data?.nonCausalDisclosure ?? "仅反映相同冻结采样配置下的配对观测变化，不构成文章发布导致模型推荐的因果证明。"
				}
			/>

			{error && <Alert type="error" showIcon title={error} />}

			<SectionTitle
				title="发布与自动复测策略"
				description="策略可由 verify.recapture Agent 通过 configure_verification_policy 配置；复测严格逐字段复用原基线冻结 config。"
				extra={
					<Button variant="secondary" size="small" icon={<IconRefresh size={14} />} onClick={() => void loadData()}>
						刷新验证看板
					</Button>
				}
			/>
			<Descriptions bordered size="small" column={3}>
				<Descriptions.Item label="发布自动化分级">
					{policy ? publishLevelLabels[policy.publish_automation_level] : publishLevelLabels.L0}
				</Descriptions.Item>
				<Descriptions.Item label="发布后观测窗口">
					{policy ? `${policy.observation_window_hours} 小时` : "默认 24 小时"}
				</Descriptions.Item>
				<Descriptions.Item label="回执复核后自动触发">
					{policy?.auto_trigger_on_verified_receipt !== false ? (
						<Tag color="success">已开启（publication.verified 事件驱动）</Tag>
					) : (
						<Tag>仅手动触发</Tag>
					)}
				</Descriptions.Item>
			</Descriptions>

			<SectionTitle
				title="待触发复测的已复核发布工单"
				count={pendingOrders.length}
				description="仅当发布回执经人工复核（verified）且实际 URL 位于客户官网域名下时，允许触发同配置复测。"
			/>
			{pendingOrders.length === 0 ? (
				<Empty compact title="暂无待触发复测的已复核工单" detail="发布工单回执人工复核通过后将自动展示于此。" />
			) : (
				<Table<PendingVerifiedOrderRow>
					rowKey="order_id"
					size="small"
					pagination={false}
					dataSource={pendingOrders}
					columns={[
						{
							title: "已发布文章",
							dataIndex: "article_title",
							render: (t: string | null, row) => (
								<div>
									<strong>{t || "优化文章"}</strong> (v{row.article_version})
								</div>
							),
						},
						{ title: "所属客户", dataIndex: "project_name", width: 160 },
						{
							title: "关联基线批次",
							dataIndex: "baseline_batch_id",
							width: 170,
							render: (id: string) => <IdChip value={id} label="基线" />,
						},
						{ title: "回执复核时间", dataIndex: "completed_at", width: 130, render: shortDate },
						...(canManageVerify
							? [
									{
										title: "操作",
										key: "trigger",
										width: 170,
										render: (_: unknown, row: PendingVerifiedOrderRow) => (
											<Popconfirm
												title="确认复用基线完整 config 发起同配置复测？"
												onConfirm={() => void handleTrigger(row.order_id)}
											>
												<Button size="small" icon={<IconPlayerPlay size={14} />} busy={busyId === row.order_id}>
													立即发起同配置复测
												</Button>
											</Popconfirm>
										),
									},
								]
							: []),
					]}
				/>
			)}

			<SectionTitle
				title="发布后同配置配对复测记录"
				count={verifications.length}
				description="仅当共同有效问题数达标时展示配对差值与 95% 置信区间；样本不足如实标为样本有限。"
			/>
			{!loading && verifications.length === 0 ? (
				<Empty compact title="尚无发布后自动复测记录" detail="由 Agent 或人工对已复核官网回执触发复测后生成。" />
			) : (
				<Table<PublicationVerificationRow>
					rowKey="id"
					loading={loading}
					pagination={false}
					dataSource={verifications}
					columns={[
						{
							title: "核验对象与批次",
							key: "batches",
							render: (_, row) => (
								<div>
									<strong>{row.project_name ?? "客户项目"}</strong> · 文章 v{row.article_version}
									<div className="ap-tag-group">
										<IdChip value={row.baseline_batch_id} label="基线" />
										{row.retest_batch_id ? <IdChip value={row.retest_batch_id} label="复测" /> : null}
									</div>
								</div>
							),
						},
						{
							title: "回执域名校验",
							dataIndex: "url_domain_verified",
							width: 150,
							render: (ok: boolean) =>
								ok ? <Tag color="success">官网域名已核验</Tag> : <Tag color="error">非客户域名</Tag>,
						},
						{
							title: "验证状态",
							dataIndex: "status",
							width: 180,
							render: (st: PublicationVerificationRow["status"]) => (
								<Tag color={verificationStatusMeta[st].color}>{verificationStatusMeta[st].label}</Tag>
							),
						},
						{
							title: "同配置配对观测结果（非因果）",
							key: "summary",
							render: (_, row) => {
								const pairs = row.comparison_summary?.pairedObservations ?? [];
								if (pairs.length === 0) {
									return <span>{row.comparison_summary?.note ?? "等待复测采集与语义解析完成"}</span>;
								}
								return (
									<div className="ap-tag-group">
										{pairs.map((obs) => (
											<Tag key={`${obs.providerId}:${obs.metric}`} color={obs.comparable ? "blue" : "default"}>
												{obs.providerId} · {metricNameLabels[obs.metric] ?? obs.metric}：{formatDeltaPercent(obs.delta)}
												{obs.ci95
													? ` [95%CI ${formatDeltaPercent(obs.ci95[0])} ~ ${formatDeltaPercent(obs.ci95[1])}]`
													: ""}
												（配对 {obs.pairedQuestions} 题）
											</Tag>
										))}
									</div>
								);
							},
						},
						...(canManageVerify
							? [
									{
										title: "操作",
										key: "refresh",
										width: 110,
										render: (_: unknown, row: PublicationVerificationRow) => (
											<Button
												variant="secondary"
												size="small"
												busy={busyId === row.id}
												onClick={() => void handleRefreshOne(row.id)}
											>
												刷新对比
											</Button>
										),
									},
								]
							: []),
					]}
				/>
			)}
		</>
	);
}
