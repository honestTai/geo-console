import { IconArrowBackUp, IconCheck, IconPlus, IconRefresh, IconSchema, IconX } from "@tabler/icons-react";
import {
	Alert,
	App,
	Descriptions,
	Drawer,
	Form,
	Input,
	Modal,
	Popconfirm,
	Select,
	Switch,
	Table,
	Tag,
	Timeline,
} from "antd";
import { useCallback, useEffect, useState } from "react";
import { Button, usePermission } from "../access";
import { api, post } from "../api";
import { usePaginated } from "../hooks/usePagination";
import type { Paginated, Project } from "../types";
import { Empty, FilterBar, IdChip, Pagination, SectionTitle, shortDate } from "../ui/primitives";

export type PlatformVaultNoteRow = {
	id: string;
	project_id: string | null;
	project_name: string | null;
	slug: string;
	layer: "raw" | "wiki";
	note_type:
		| "customer_fact"
		| "product"
		| "case"
		| "faq"
		| "decision"
		| "answered_question"
		| "entity"
		| "topic"
		| "index"
		| "raw_source";
	title: string;
	status: "draft" | "approved" | "withdrawn" | "archived";
	usable_for_public: boolean;
	current_revision: number;
	active_revision: number | null;
	pending_revision_id: string | null;
	valid_until: string | null;
	expired?: boolean;
	backlink_count?: number;
	updated_at: string;
};

type VaultRevisionRow = {
	id: string;
	revision: number;
	parent_revision: number | null;
	title: string;
	note_type: PlatformVaultNoteRow["note_type"];
	content_markdown: string;
	tags: string[];
	sources: Array<{ kind: string; url?: string; refId?: string; note: string }>;
	links: string[];
	valid_until: string | null;
	risk_tier: "low" | "medium" | "high";
	requested_usable_for_public: boolean;
	created_at: string;
};

type VaultReviewRow = {
	id: string;
	revision_id: string;
	action: string;
	usable_for_public: boolean;
	note: string;
	created_at: string;
};

type OutboundLinkRow = {
	target_slug: string;
	target_note_id: string | null;
	target_title: string | null;
};

type BacklinkRow = {
	source_note_id: string;
	source_slug: string;
	source_title: string;
};

type VaultSchemaVersionRow = {
	id: string;
	version: number;
	directories: string[];
	naming_rules: string;
	link_rules: string;
	quality_rules: string;
	created_at: string;
};

export const vaultLayerLabels: Record<PlatformVaultNoteRow["layer"], string> = {
	wiki: "维护层 Wiki",
	raw: "原始层 Raw（只追加）",
};

export const vaultNoteTypeLabels: Record<PlatformVaultNoteRow["note_type"], string> = {
	customer_fact: "客户事实",
	product: "产品规格",
	case: "客户案例",
	faq: "常见问题",
	decision: "人工决策归档",
	answered_question: "已答读者提问",
	entity: "实体百科",
	topic: "主题调研",
	index: "目录索引",
	raw_source: "原始摘录",
};

export const vaultStatusMeta: Record<PlatformVaultNoteRow["status"], { label: string; color: string }> = {
	draft: { label: "待人工核准", color: "warning" },
	approved: { label: "已生效", color: "success" },
	withdrawn: { label: "已撤回", color: "error" },
	archived: { label: "已归档", color: "default" },
};

const riskTierLabels: Record<VaultRevisionRow["risk_tier"], { label: string; color: string }> = {
	low: { label: "低风险（自动合并）", color: "default" },
	medium: { label: "中风险（内部合并）", color: "processing" },
	high: { label: "高风险（须人工批准）", color: "warning" },
};

const reviewActionLabels: Record<string, string> = {
	auto_merge_low: "低风险自动合并",
	auto_merge_medium: "中风险规则校验合并",
	approve_internal: "人工核准（仅内部参考）",
	approve_public: "人工核准（可支撑对外内容）",
	reject: "人工拒绝修订",
	withdraw: "人工撤回（旧引用失效）",
	archive: "人工归档",
	rollback: "一键回滚版本",
};

function VaultNoteDrawer({
	noteId,
	canManage,
	canApprove,
	onClose,
	onChanged,
}: {
	noteId: string | null;
	canManage: boolean;
	canApprove: boolean;
	onClose(): void;
	onChanged(): Promise<void>;
}) {
	const { message } = App.useApp();
	const [loading, setLoading] = useState(false);
	const [busy, setBusy] = useState(false);
	const [reviewNoteText, setReviewNoteText] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [detail, setDetail] = useState<{
		note: PlatformVaultNoteRow;
		revisions: VaultRevisionRow[];
		reviews: VaultReviewRow[];
		outboundLinks: OutboundLinkRow[];
		backlinks: BacklinkRow[];
	} | null>(null);

	const loadDetail = useCallback(async (id: string) => {
		setLoading(true);
		setError(null);
		try {
			const res = await api<{
				note: PlatformVaultNoteRow;
				revisions: VaultRevisionRow[];
				reviews: VaultReviewRow[];
				outboundLinks: OutboundLinkRow[];
				backlinks: BacklinkRow[];
			}>(`/api/agent-platform/vault/notes/${encodeURIComponent(id)}`);
			setDetail(res);
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : "笔记详情加载失败");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!noteId) {
			setDetail(null);
			setReviewNoteText("");
			return;
		}
		void loadDetail(noteId);
	}, [noteId, loadDetail]);

	const handleReview = async (
		revision: number,
		decision: "approve_public" | "approve_internal" | "reject" | "withdraw" | "archive",
	) => {
		if (!detail) return;
		setBusy(true);
		try {
			await post(`/api/agent-platform/vault/notes/${encodeURIComponent(detail.note.id)}/review`, {
				revision,
				decision,
				note: reviewNoteText.trim(),
			});
			message.success("已完成知识库审批/状态更新");
			setReviewNoteText("");
			await Promise.all([loadDetail(detail.note.id), onChanged()]);
		} catch (reason) {
			message.error(reason instanceof Error ? reason.message : "操作失败");
		} finally {
			setBusy(false);
		}
	};

	const handleRollback = async (targetRevision: number) => {
		if (!detail) return;
		setBusy(true);
		try {
			await post(`/api/agent-platform/vault/notes/${encodeURIComponent(detail.note.id)}/rollback`, {
				targetRevision,
			});
			message.success(`已一键回滚至 v${targetRevision} 并生成新修订记录`);
			await Promise.all([loadDetail(detail.note.id), onChanged()]);
		} catch (reason) {
			message.error(reason instanceof Error ? reason.message : "回滚失败");
		} finally {
			setBusy(false);
		}
	};

	const latestRev = detail?.revisions[0] ?? null;
	const displayedRev = detail?.revisions.find((r) => r.revision === detail.note.active_revision) ?? latestRev;
	const statusMeta = detail ? vaultStatusMeta[detail.note.status] : null;
	const isRaw = detail?.note.layer === "raw";

	return (
		<Drawer open={Boolean(noteId)} onClose={onClose} title="知识库 Vault 笔记详情与双链图谱" size="large">
			<div className="ap-drawer-content">
				{error && <Alert type="error" showIcon title={error} />}
				{!loading && detail && (
					<>
						<Descriptions bordered size="small" column={2}>
							<Descriptions.Item label="笔记路径">{detail.note.slug}</Descriptions.Item>
							<Descriptions.Item label="当前状态">
								{statusMeta && <Tag color={statusMeta.color}>{statusMeta.label}</Tag>}
								<Tag color={detail.note.usable_for_public ? "processing" : "default"}>
									{detail.note.usable_for_public ? "可支撑对外内容" : "仅限内部参考"}
								</Tag>
								{detail.note.expired ? <Tag color="error">已过有效期</Tag> : null}
							</Descriptions.Item>
							<Descriptions.Item label="层级 / 类型">
								{vaultLayerLabels[detail.note.layer]} · {vaultNoteTypeLabels[detail.note.note_type]}
							</Descriptions.Item>
							<Descriptions.Item label="客户范围">{detail.note.project_name ?? "机构通用"}</Descriptions.Item>
							<Descriptions.Item label="生效版本 / 最新提交">
								{detail.note.active_revision ? `生效 v${detail.note.active_revision}` : "尚未合并生效"} · 最新 v
								{detail.note.current_revision}
							</Descriptions.Item>
							<Descriptions.Item label="有效期">
								{detail.note.valid_until ? shortDate(detail.note.valid_until) : "长期有效"}
							</Descriptions.Item>
						</Descriptions>

						{canApprove && !isRaw && latestRev && (
							<div className="ap-run-card">
								<strong>人工门禁审批与生命周期控制（针对 v{latestRev.revision}）</strong>
								<Input
									aria-label="知识库审批说明"
									value={reviewNoteText}
									onChange={(e) => setReviewNoteText(e.target.value)}
									placeholder="选填：记录核验依据或撤回原因（写入不可变裁决记录）"
								/>
								<div className="ap-tag-group">
									<Button
										size="small"
										icon={<IconCheck size={14} />}
										busy={busy}
										onClick={() => void handleReview(latestRev.revision, "approve_public")}
									>
										批准为对外公开事实
									</Button>
									<Button
										variant="secondary"
										size="small"
										busy={busy}
										onClick={() => void handleReview(latestRev.revision, "approve_internal")}
									>
										仅核准内部参考
									</Button>
									{detail.note.pending_revision_id && (
										<Button
											variant="danger"
											size="small"
											icon={<IconX size={14} />}
											busy={busy}
											onClick={() => void handleReview(latestRev.revision, "reject")}
										>
											拒绝待审修订
										</Button>
									)}
									{detail.note.status === "approved" && (
										<Popconfirm
											title="撤回后引用该版本的历史文稿与回复草稿将立即标记“引用已过期”，确认撤回？"
											onConfirm={() => void handleReview(latestRev.revision, "withdraw")}
										>
											<Button variant="danger" size="small" busy={busy}>
												撤回笔记
											</Button>
										</Popconfirm>
									)}
								</div>
							</div>
						)}

						{displayedRev && (
							<>
								<SectionTitle title={`正文内容（v${displayedRev.revision}）`} />
								<div className="ap-run-card">{displayedRev.content_markdown}</div>

								<SectionTitle title="可核验来源出处" count={displayedRev.sources.length} />
								{displayedRev.sources.length === 0 ? (
									<Empty compact title="无附加来源（目录索引页）" detail="非索引笔记必须提供出处才可生效。" />
								) : (
									displayedRev.sources.map((src) => (
										<div key={`${src.kind}:${src.refId ?? ""}:${src.url ?? ""}:${src.note}`} className="ap-run-card">
											<strong>{src.note || "来源记录"}</strong>
											{src.url ? <div>{src.url}</div> : null}
											{src.refId ? <IdChip value={src.refId} label={src.kind} /> : null}
										</div>
									))
								)}
							</>
						)}

						<SectionTitle
							title="双向链接图谱"
							count={detail.outboundLinks.length + detail.backlinks.length}
							description="正向 [[slug]] 引用与同客户/机构内指向当前笔记的反向链接。"
						/>
						<div className="ap-form-grid">
							<div className="ap-run-card">
								<strong>正向引用 ({detail.outboundLinks.length})</strong>
								{detail.outboundLinks.length === 0 ? (
									<span>暂无正向链接</span>
								) : (
									detail.outboundLinks.map((l) => (
										<div key={l.target_slug}>
											<Tag>{`[[${l.target_slug}]]`}</Tag> {l.target_title ?? "待创建目标笔记"}
										</div>
									))
								)}
							</div>
							<div className="ap-run-card">
								<strong>反向链接 ({detail.backlinks.length})</strong>
								{detail.backlinks.length === 0 ? (
									<span>暂无其他笔记引用</span>
								) : (
									detail.backlinks.map((b) => (
										<div key={b.source_note_id}>
											<Tag color="processing">{`[[${b.source_slug}]]`}</Tag> {b.source_title}
										</div>
									))
								)}
							</div>
						</div>

						<SectionTitle title="只追加不可变修订历史" count={detail.revisions.length} />
						<Timeline
							items={detail.revisions.map((rev) => {
								const tier = riskTierLabels[rev.risk_tier];
								return {
									key: rev.id,
									content: (
										<div className="ap-run-card">
											<div className="ap-run-head">
												<span>
													<strong>修订 v{rev.revision}</strong> · <Tag color={tier.color}>{tier.label}</Tag>
												</span>
												<span>{shortDate(rev.created_at)}</span>
											</div>
											<div>{rev.title}</div>
											{canManage && !isRaw && detail.note.current_revision > 1 && (
												<div>
													<Popconfirm
														title={`确认以 v${rev.revision} 内容生成新修订回滚？`}
														onConfirm={() => void handleRollback(rev.revision)}
													>
														<Button variant="secondary" size="small" icon={<IconArrowBackUp size={14} />}>
															一键回滚至此版本
														</Button>
													</Popconfirm>
												</div>
											)}
										</div>
									),
								};
							})}
						/>

						{detail.reviews.length > 0 && (
							<>
								<SectionTitle title="合并与审批审计轨迹" count={detail.reviews.length} />
								<Timeline
									items={detail.reviews.map((rv) => ({
										key: rv.id,
										content: (
											<div>
												<strong>{reviewActionLabels[rv.action] ?? rv.action}</strong> · {shortDate(rv.created_at)}
												{rv.note ? <div>{rv.note}</div> : null}
											</div>
										),
									}))}
								/>
							</>
						)}
					</>
				)}
			</div>
		</Drawer>
	);
}

export function VaultTab({ project, onChanged }: { project?: Project | null; onChanged(): Promise<void> }) {
	const { message } = App.useApp();
	const canManage = usePermission("agent_platform.vault.manage");
	const canApprove = usePermission("agent_platform.vault.approve");
	const canSchema = usePermission("agent_platform.vault.schema");

	const [search, setSearch] = useState("");
	const [layer, setLayer] = useState("");
	const [status, setStatus] = useState("");
	const [onlyCurrentProject, setOnlyCurrentProject] = useState(Boolean(project));
	const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);

	const [createOpen, setCreateOpen] = useState(false);
	const [schemaOpen, setSchemaOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [schemaVersions, setSchemaVersions] = useState<VaultSchemaVersionRow[]>([]);
	const [noteForm] = Form.useForm();
	const [schemaForm] = Form.useForm();

	const effectiveProjectId = project && onlyCurrentProject ? project.id : "";
	const noteList = usePaginated<PlatformVaultNoteRow>(
		(page, pageSize) => {
			const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
			if (search.trim()) params.set("search", search.trim());
			if (layer) params.set("layer", layer);
			if (status) params.set("status", status);
			if (effectiveProjectId) params.set("projectId", effectiveProjectId);
			return api<Paginated<PlatformVaultNoteRow>>(`/api/agent-platform/vault/notes?${params}`);
		},
		[search, layer, status, effectiveProjectId],
	);

	const openSchemaModal = async () => {
		setSchemaOpen(true);
		try {
			const params = effectiveProjectId ? `?projectId=${encodeURIComponent(effectiveProjectId)}` : "";
			const data = await api<{ current: VaultSchemaVersionRow | null; versions: VaultSchemaVersionRow[] }>(
				`/api/agent-platform/vault/schema${params}`,
			);
			setSchemaVersions(data.versions);
			schemaForm.setFieldsValue({
				directoriesText: (data.current?.directories ?? ["raw", "facts", "faq", "index"]).join(", "),
				namingRules: data.current?.naming_rules ?? "全部使用小写连字符相对路径",
				linkRules: data.current?.link_rules ?? "首次提及概念使用 [[slug]] 建立双链",
				qualityRules: data.current?.quality_rules ?? "任何对外引用事实须附出处并经人工批准",
			});
		} catch (reason) {
			message.error(reason instanceof Error ? reason.message : "约定层加载失败");
		}
	};

	const submitCreateNote = async () => {
		try {
			const values = await noteForm.validateFields();
			setSaving(true);
			const sources = values.sourceNote?.trim()
				? [
						{
							kind: "url",
							...(values.sourceUrl?.trim() ? { url: values.sourceUrl.trim() } : {}),
							note: values.sourceNote.trim(),
						},
					]
				: [];
			await post("/api/agent-platform/vault/notes", {
				projectId: project && values.bindCurrentProject ? project.id : null,
				slug: values.slug.trim(),
				layer: values.layer,
				noteType: values.noteType,
				title: values.title.trim(),
				contentMarkdown: values.contentMarkdown.trim(),
				sources,
				usableForPublic: Boolean(values.usableForPublic),
			});
			setCreateOpen(false);
			message.success("知识库 Vault 笔记已保存");
			await Promise.all([noteList.reload(), onChanged()]);
		} catch (reason) {
			if (reason instanceof Error) message.error(reason.message);
		} finally {
			setSaving(false);
		}
	};

	const submitSchemaVersion = async () => {
		try {
			const values = await schemaForm.validateFields();
			setSaving(true);
			const directories = String(values.directoriesText ?? "")
				.split(/[,\s]+/)
				.map((s) => s.trim())
				.filter(Boolean);
			await post("/api/agent-platform/vault/schema", {
				projectId: effectiveProjectId || null,
				directories,
				namingRules: values.namingRules?.trim() ?? "",
				linkRules: values.linkRules?.trim() ?? "",
				qualityRules: values.qualityRules?.trim() ?? "",
			});
			setSchemaOpen(false);
			message.success("约定层 Schema 新版本已保存（仅人工可修改）");
		} catch (reason) {
			if (reason instanceof Error) message.error(reason.message);
		} finally {
			setSaving(false);
		}
	};

	return (
		<>
			<FilterBar
				extra={
					<div className="ap-tag-group">
						<Button variant="secondary" icon={<IconRefresh size={15} />} onClick={() => void noteList.reload()}>
							刷新
						</Button>
						<Button variant="secondary" icon={<IconSchema size={15} />} onClick={() => void openSchemaModal()}>
							约定层 Schema
						</Button>
						<Button
							permission="agent_platform.vault.manage"
							icon={<IconPlus size={15} />}
							onClick={() => {
								noteForm.resetFields();
								noteForm.setFieldsValue({
									layer: "wiki",
									noteType: "customer_fact",
									usableForPublic: false,
									bindCurrentProject: Boolean(project),
								});
								setCreateOpen(true);
							}}
						>
							新建 Vault 笔记
						</Button>
					</div>
				}
			>
				<Input.Search
					aria-label="全文检索 Vault 笔记"
					className="ap-search-input"
					placeholder="全文检索标题、正文、标准号或标签"
					allowClear
					onSearch={setSearch}
				/>
				<Select
					aria-label="Vault 层级筛选"
					className="ap-status-select"
					value={layer}
					onChange={setLayer}
					options={[
						{ value: "", label: "全部三层笔记" },
						{ value: "wiki", label: "维护层 Wiki" },
						{ value: "raw", label: "原始层 Raw" },
					]}
				/>
				<Select
					aria-label="Vault 状态筛选"
					className="ap-status-select"
					value={status}
					onChange={setStatus}
					options={[
						{ value: "", label: "全部生效状态" },
						...Object.entries(vaultStatusMeta).map(([value, item]) => ({ value, label: item.label })),
					]}
				/>
				{project && (
					<Select
						aria-label="Vault 客户范围筛选"
						className="ap-status-select"
						value={onlyCurrentProject ? "current" : "all"}
						onChange={(v) => setOnlyCurrentProject(v === "current")}
						options={[
							{ value: "current", label: `仅当前客户（${project.name}）` },
							{ value: "all", label: "全部授权范围" },
						]}
					/>
				)}
			</FilterBar>

			{noteList.error != null && (
				<Alert
					type="error"
					showIcon
					title={noteList.error instanceof Error ? noteList.error.message : "知识库 Vault 读取失败"}
					action={
						<Button variant="secondary" size="small" onClick={() => void noteList.reload()}>
							重试列表
						</Button>
					}
				/>
			)}

			{!noteList.loading && noteList.error == null && noteList.total === 0 ? (
				<Empty
					title="知识库 Vault 暂无笔记"
					detail="服务端数据库为事实源，本地 Runner 可同步只读 Obsidian Markdown 镜像；低/中风险整理自动合并，对外引用事实须经人工批准。"
				/>
			) : (
				<>
					<Table<PlatformVaultNoteRow>
						rowKey="id"
						dataSource={noteList.items}
						loading={noteList.loading}
						pagination={false}
						columns={[
							{
								title: "笔记标题 / 路径",
								dataIndex: "title",
								render: (title: string, row) => (
									<div>
										<strong>{title}</strong>
										<div>
											<code>{row.slug}</code>
										</div>
									</div>
								),
							},
							{
								title: "层级 / 类型",
								key: "type",
								width: 170,
								render: (_: unknown, row) => (
									<span>
										<Tag>{row.layer === "raw" ? "原始层" : "维护层"}</Tag>
										{vaultNoteTypeLabels[row.note_type] ?? row.note_type}
									</span>
								),
							},
							{
								title: "客户范围",
								dataIndex: "project_name",
								width: 140,
								render: (v: string | null) => v ?? "机构通用",
							},
							{
								title: "状态与对外边界",
								key: "status",
								width: 210,
								render: (_: unknown, row) => {
									const meta = vaultStatusMeta[row.status];
									return (
										<div className="ap-tag-group">
											<Tag color={meta.color}>{meta.label}</Tag>
											<Tag color={row.usable_for_public ? "processing" : "default"}>
												{row.usable_for_public ? "可对外引用" : "仅内部"}
											</Tag>
											{row.expired ? <Tag color="error">已过期</Tag> : null}
										</div>
									);
								},
							},
							{
								title: "版本 / 反链",
								key: "ver",
								width: 130,
								render: (_: unknown, row) =>
									`v${row.active_revision ?? row.current_revision} · 反链 ${row.backlink_count ?? 0}`,
							},
							{
								title: "操作",
								key: "detail",
								width: 120,
								render: (_: unknown, row) => (
									<Button variant="link" size="small" onClick={() => setSelectedNoteId(row.id)}>
										图谱与修订
									</Button>
								),
							},
						]}
					/>
					<Pagination
						page={noteList.page}
						pageSize={noteList.pageSize}
						total={noteList.total}
						totalPages={noteList.totalPages}
						loading={noteList.loading}
						onPage={noteList.setPage}
						onPageSize={noteList.setPageSize}
					/>
				</>
			)}

			<VaultNoteDrawer
				noteId={selectedNoteId}
				canManage={canManage}
				canApprove={canApprove}
				onClose={() => setSelectedNoteId(null)}
				onChanged={async () => {
					await Promise.all([noteList.reload(), onChanged()]);
				}}
			/>

			<Modal
				open={createOpen}
				title="新建知识库 Vault 笔记"
				okText="保存笔记修订"
				confirmLoading={saving}
				onCancel={() => setCreateOpen(false)}
				onOk={() => void submitCreateNote()}
			>
				<Form form={noteForm} name="agent-platform-vault-note-form" layout="vertical">
					<div className="ap-form-grid">
						<Form.Item name="slug" label="相对路径标识 (slug)" rules={[{ required: true, message: "请输入路径标识" }]}>
							<Input placeholder="如 facts/product-spec 或 index/overview" />
						</Form.Item>
						<Form.Item name="layer" label="所属层级" rules={[{ required: true }]}>
							<Select
								options={[
									{ value: "wiki", label: "维护层 Wiki（可迭代修订）" },
									{ value: "raw", label: "原始层 Raw（只追加不可改）" },
								]}
							/>
						</Form.Item>
					</div>
					<div className="ap-form-grid">
						<Form.Item name="noteType" label="笔记类型" rules={[{ required: true }]}>
							<Select options={Object.entries(vaultNoteTypeLabels).map(([value, label]) => ({ value, label }))} />
						</Form.Item>
						<Form.Item name="title" label="标题" rules={[{ required: true, message: "请输入笔记标题" }]}>
							<Input maxLength={240} />
						</Form.Item>
					</div>
					<Form.Item
						name="contentMarkdown"
						label="Markdown 正文（支持 [[slug]] 双向链接）"
						rules={[{ required: true, message: "请输入正文内容" }]}
					>
						<Input.TextArea rows={5} placeholder="使用 [[facts/other-note]] 建立结构化链接" />
					</Form.Item>
					<div className="ap-form-grid">
						<Form.Item name="sourceNote" label="出处说明（非索引页必填）">
							<Input placeholder="如 产品白皮书 2026 版第 3 章" />
						</Form.Item>
						<Form.Item name="sourceUrl" label="出处链接（选填 HTTP/HTTPS）">
							<Input placeholder="https://example.com/spec" />
						</Form.Item>
					</div>
					{canApprove && (
						<Form.Item name="usableForPublic" label="核准用于支撑对外文章与评论回复" valuePropName="checked">
							<Switch />
						</Form.Item>
					)}
					{project && (
						<Form.Item name="bindCurrentProject" label={`归属当前客户（${project.name}）`} valuePropName="checked">
							<Switch />
						</Form.Item>
					)}
				</Form>
			</Modal>

			<Modal
				open={schemaOpen}
				title="知识库约定层 Schema（仅人工可修改）"
				okText="保存新约定版本"
				okButtonProps={{ style: canSchema ? undefined : { display: "none" } }}
				confirmLoading={saving}
				onCancel={() => setSchemaOpen(false)}
				onOk={() => void submitSchemaVersion()}
			>
				<Form form={schemaForm} name="agent-platform-vault-schema-form" layout="vertical" disabled={!canSchema}>
					<Form.Item name="directoriesText" label="标准目录结构（逗号分隔）">
						<Input />
					</Form.Item>
					<Form.Item name="namingRules" label="文件与路径命名规范">
						<Input.TextArea rows={2} />
					</Form.Item>
					<Form.Item name="linkRules" label="双向链接规范">
						<Input.TextArea rows={2} />
					</Form.Item>
					<Form.Item name="qualityRules" label="来源核验与合并质量规范">
						<Input.TextArea rows={2} />
					</Form.Item>
				</Form>
				{schemaVersions.length > 0 && <div>历史版本：{schemaVersions.map((v) => `v${v.version}`).join("、")}</div>}
			</Modal>
		</>
	);
}
