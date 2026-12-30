import {
	IconCheck,
	IconCopy,
	IconExternalLink,
	IconPlugConnected,
	IconRefresh,
	IconSettings,
	IconShieldCheck,
	IconTerminal2,
} from "@tabler/icons-react";
import { Alert, Button as AntdButton, App, Card, Segmented, Space, Statistic, Table, Tag, Typography } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { type McpWorkspaceInfo, providerShortLabel } from "../types";
import { SectionTitle } from "../ui/primitives";
import { Page } from "./Page";
import "./McpConnect.css";

type ClientFormat = "universal" | "claude_code" | "remote";

type HealthSnapshot = {
	status: string;
	database: string;
	analysisConfigured: boolean;
	captureAdapterVersion?: string;
};

type ToolGroupRow = {
	key: string;
	domain: string;
	count: number;
	tools: string;
	purpose: string;
};

const MCP_TOOL_GROUPS: ToolGroupRow[] = [
	{
		key: "system",
		domain: "系统与平台配置",
		count: 5,
		tools: "geo_system_health, geo_get_settings, geo_configure_provider, geo_test_provider, geo_configure_hrouter",
		purpose: "检查服务健康、查询或配置五大搜索平台与 HRouter 分析模型并实测连通性",
	},
	{
		key: "projects",
		domain: "客户管理与范围激活",
		count: 7,
		tools:
			"geo_list_projects, geo_get_project, geo_create_project, geo_update_project_profile, geo_analyze_project_website, geo_confirm_project_scope, geo_manage_project_lifecycle",
		purpose: "创建客户、抓取官网分析画像/竞品/问题、确认范围并激活（严格按 projectId 隔离）",
	},
	{
		key: "capture",
		domain: "零 Key 浏览器采集与平台租约",
		count: 11,
		tools:
			"geo_create_capture_batch, geo_browser_platforms, geo_claim_browser_capture, geo_release_browser_capture, geo_submit_batch_capture, geo_submit_semantic_judgments, geo_get_batch, geo_get_project_trends, geo_list_drift_alerts, geo_save_monitoring_schedule, geo_reparse_measurement",
		purpose:
			"零 Key 发起 agent_browser 批次、跨客户按平台并发限流领单、回写不可变网页证据与原子语义判定（也兼容云端 API 批次）",
	},
	{
		key: "audit",
		domain: "证据、审计、诊断与零 Key 草稿",
		count: 8,
		tools:
			"geo_get_evidence_reference, geo_run_website_audit, geo_submit_website_audit, geo_diagnose_batch, geo_submit_agent_draft, geo_create_remediation_tasks, geo_update_remediation_task, geo_verify_remediation_task",
		purpose: "回溯证据与官网审计（支持浏览器观测回写）、提交诊断/报告/文章草稿至审批中心并推进整改验收",
	},
	{
		key: "knowledge",
		domain: "知识库与 Vault",
		count: 5,
		tools:
			"geo_list_knowledge_questions, geo_add_knowledge_question, geo_list_customer_knowledge, geo_upsert_customer_knowledge, geo_search_and_upsert_vault",
		purpose: "维护行业问题库、客户知识资产与三层结构化 Vault（公开修订自动进审批门禁）",
	},
	{
		key: "content",
		domain: "文章、发布、报告与归因",
		count: 5,
		tools:
			"geo_manage_articles, geo_manage_publications, geo_advance_report_workflow, geo_list_and_get_reports, geo_manage_attribution",
		purpose: "生成与质检优化文章、登记人工发布回执、推进复测报告冻结与 PDF 及归因导入",
	},
	{
		key: "p4p6",
		domain: "P4–P6 本地扩展与门禁",
		count: 5,
		tools:
			"geo_browser_capture, geo_comment_workflow, geo_verification_workflow, geo_list_pending_approvals, geo_workflow_guide",
		purpose: "独立口径浏览器采样、读者评论闭环、发布后自动复测与待人工审批事项汇总（不自批）",
	},
];

const AGENT_SKILL_PROMPT = `你已接入本地 ZZ Geo MCP Server（zz-geo-mcp，纯 MCP 零 Key 优先模式）。
请遵守以下工作流与边界：
1. 先调用 geo_system_health 与 geo_browser_platforms(action="list") 确认本地服务和 9 大 AI 网页平台并发配额（无需配置任何第三方 API Key）；
2. 所有客户操作严格携带 projectId（先建档并 geo_confirm_project_scope 激活，再创建 captureMode="agent_browser" 正式批次）；
3. 派子智能体循环调用 geo_claim_browser_capture → 独立新对话/无痕上下文访问 AI 网页端提问 → geo_submit_batch_capture 回写不可变证据（遇登录/验证码立即诚实上报 login_required / challenge_required，绝不绕过）；
4. 采集完毕后调用 geo_submit_semantic_judgments 计算确定性 V2 指标，再用 geo_submit_agent_draft 提交诊断、报告叙述与质检草稿至 Dashboard「审批中心」；
5. 调用 geo_list_pending_approvals 提示用户人工审批，审批通过后即可本地渲染 PDF/Word。完整规则随时调用 geo_workflow_guide。`;

function resolveLocalApiOrigin(info: McpWorkspaceInfo | null): string {
	if (info?.apiOrigin) return info.apiOrigin;
	const desktopOrigin = (globalThis as { __GEO_DESKTOP_SERVER_ORIGIN__?: string }).__GEO_DESKTOP_SERVER_ORIGIN__;
	if (desktopOrigin) return desktopOrigin.replace(/\/+$/, "");
	return "http://127.0.0.1:3010";
}

function buildClientConfig(format: ClientFormat, apiOrigin: string): string {
	if (format === "claude_code") {
		return [
			`# 在你的工作目录把本地 ZZ Geo 注册为 Claude Code / Codex MCP Server`,
			`claude mcp add zz-geo \\`,
			`  -e GEO_API_URL=${apiOrigin} \\`,
			`  -- corepack pnpm --dir <你的geo-console仓库绝对路径> --silent mcp`,
			``,
			`# 或直接在仓库根目录一键打印含当前真实路径的 JSON 配置：`,
			`corepack pnpm geo mcp-config`,
		].join("\n");
	}
	if (format === "remote") {
		return JSON.stringify(
			{
				mcpServers: {
					"zz-geo": {
						command: "corepack",
						args: ["pnpm", "--dir", "<你的geo-console仓库绝对路径>", "--silent", "mcp"],
						env: {
							GEO_API_URL: "https://your-geo-server.example.com",
							GEO_API_TOKEN: "<服务端设置的 GEO_API_TOKEN，或改用 GEO_ADMIN_EMAIL + GEO_ADMIN_PASSWORD>",
						},
					},
				},
			},
			null,
			2,
		);
	}
	return JSON.stringify(
		{
			mcpServers: {
				"zz-geo": {
					command: "corepack",
					args: ["pnpm", "--dir", "<你的geo-console仓库绝对路径>", "--silent", "mcp"],
					env: {
						GEO_API_URL: apiOrigin,
					},
				},
			},
		},
		null,
		2,
	);
}

function McpStatusCards({
	health,
	info,
	loading,
	apiOrigin,
}: {
	health: HealthSnapshot | null;
	info: McpWorkspaceInfo | null;
	loading: boolean;
	apiOrigin: string;
}) {
	const apiStatusText = health?.status === "ok" ? "在线就绪" : loading ? "检测中" : "离线";
	const dbText = health?.database === "postgresql" ? "PostgreSQL" : "PGlite";
	const cloudCount = info?.configuredProviders.length ?? 0;
	const browserCount = info?.browserPlatforms?.length ?? 9;
	const modeDetail = cloudCount
		? `支持 ${browserCount} 个网页端 + ${cloudCount} 个可选云端 API（${info?.configuredProviders.map(providerShortLabel).join(" / ")}）`
		: `零第三方 Key 可跑全链路 · 支持 ${browserCount} 个 AI 网页端（云端 API 可选）`;
	const approvals = info?.pendingApprovals;
	return (
		<div className="kpi-grid">
			<div className="kpi-card">
				<Statistic title="本地 API 状态" value={apiStatusText} />
				<span className="kpi-delta">
					{apiOrigin} · {dbText}
				</span>
			</div>
			<div className="kpi-card">
				<Statistic title="运行模式" value="零 Key 就绪" />
				<span className="kpi-delta">{modeDetail}</span>
			</div>
			<div className="kpi-card">
				<Statistic title="MCP 暴露工具" value={46} suffix="个" />
				<span className="kpi-delta">协议 {info?.protocolVersion ?? "2025-03-26"} · stdio JSON-RPC 2.0</span>
			</div>
			<div className="kpi-card">
				<Statistic title="待人工审批" value={approvals?.total ?? 0} suffix="项" />
				<span className="kpi-delta">
					门禁 {approvals?.gates ?? 0} · 草稿 {approvals?.agentRuns ?? 0} · 评论 {approvals?.commentReplies ?? 0}
				</span>
			</div>
		</div>
	);
}

export function McpConnect({
	onOpenApprovals,
	onOpenSettings,
}: {
	onOpenApprovals?: () => void;
	onOpenSettings?: () => void;
}) {
	const { message } = App.useApp();
	const [info, setInfo] = useState<McpWorkspaceInfo | null>(null);
	const [health, setHealth] = useState<HealthSnapshot | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [format, setFormat] = useState<ClientFormat>("universal");
	const [copiedKey, setCopiedKey] = useState<string | null>(null);

	const loadStatus = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [nextHealth, nextInfo] = await Promise.all([
				api<HealthSnapshot>("/api/health"),
				api<McpWorkspaceInfo>("/api/mcp/info"),
			]);
			setHealth(nextHealth);
			setInfo(nextInfo);
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : "MCP 接入状态读取失败");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadStatus();
	}, [loadStatus]);

	const apiOrigin = useMemo(() => resolveLocalApiOrigin(info), [info]);
	const configSnippet = useMemo(() => buildClientConfig(format, apiOrigin), [format, apiOrigin]);

	async function copyText(key: string, text: string, label: string) {
		try {
			await navigator.clipboard.writeText(text);
			setCopiedKey(key);
			message.success(`已复制${label}`);
			window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 2000);
		} catch {
			message.warning("剪贴板不可用，请手动选中复制");
		}
	}

	return (
		<Page
			className="mcp-connect-page"
			eyebrow="Agent-First 接入"
			title="本地 MCP 接入中心"
			description="所有客户创建、监测配置、采集执行、知识沉淀与文章产出均由本地 Agent 通过 stdio MCP 完成；本界面专注可视化看板与人工审批。"
			extra={
				<Space wrap>
					<AntdButton icon={<IconRefresh size={15} />} loading={loading} onClick={() => void loadStatus()}>
						刷新状态
					</AntdButton>
					{onOpenSettings && (
						<AntdButton icon={<IconSettings size={15} />} onClick={onOpenSettings}>
							云端密钥（可选）
						</AntdButton>
					)}
					{onOpenApprovals && (
						<AntdButton type="primary" icon={<IconShieldCheck size={15} />} onClick={onOpenApprovals}>
							审批中心{info && info.pendingApprovals.total > 0 ? ` (${info.pendingApprovals.total})` : ""}
						</AntdButton>
					)}
				</Space>
			}
		>
			{error && <Alert type="error" showIcon title={error} />}

			<McpStatusCards health={health} info={info} loading={loading} apiOrigin={apiOrigin} />

			<Alert
				type="info"
				showIcon
				title={
					info?.authMode === "local_bypass"
						? "当前为本机单管理员免登模式：本地 MCP 挂载后零配置直连，无需填写 Token。"
						: "当前服务已启用管理员口令：请在 MCP 环境变量中提供 GEO_API_TOKEN，或提供 GEO_ADMIN_EMAIL 与 GEO_ADMIN_PASSWORD。"
				}
				description="高风险业务门禁、对外评论与报告叙述审批权仍保留在 Dashboard「审批中心」，MCP 刻意不暴露自批工具。"
			/>

			<Card size="small" className="mcp-hsocial-card">
				<div className="mcp-hsocial-row">
					<div className="mcp-hsocial-copy">
						<div className="mcp-hsocial-title">
							<strong>hsocial 桌面工作台（免手改 JSON）</strong>
							<Tag color="blue">推荐</Tag>
						</div>
						<Typography.Text type="secondary">
							同作者开源的跨端 Agent 协作工作台已内置 ZZ Geo 应用，一键自动挂载本地
							MCP、驱动隔离浏览器实测，并支持每周定时复测与手机端协作。
						</Typography.Text>
					</div>
					<Space wrap className="mcp-hsocial-actions">
						<AntdButton
							type="primary"
							size="small"
							href="https://hsocial.app/download?s=geo_app"
							target="_blank"
							rel="noopener noreferrer"
							icon={<IconExternalLink size={14} />}
						>
							下载 hsocial
						</AntdButton>
						<AntdButton
							size="small"
							href="https://github.com/honestTai/hsocial"
							target="_blank"
							rel="noopener noreferrer"
						>
							GitHub 源码
						</AntdButton>
					</Space>
				</div>
			</Card>

			<SectionTitle
				title={
					<>
						<IconPlugConnected size={16} /> 客户端配置（一键接入）
					</>
				}
				description="支持 hsocial、Cursor、Antigravity、Claude Code、Codex 及任意兼容 MCP 2025-03-26 的本地客户端。"
				extra={
					<Segmented
						size="small"
						value={format}
						onChange={(value) => setFormat(value as ClientFormat)}
						options={[
							{ value: "universal", label: "通用 MCP JSON（本机）" },
							{ value: "claude_code", label: "Claude Code / CLI" },
							{ value: "remote", label: "连接远端服务器" },
						]}
					/>
				}
			/>

			<Card size="small" className="mcp-code-card">
				<div className="mcp-code-head">
					<Typography.Text type="secondary">
						<IconTerminal2 size={14} className="mcp-inline-icon" />
						在仓库根目录运行 <code>corepack pnpm geo mcp-config</code> 可直接输出含本机绝对路径的配置
					</Typography.Text>
					<AntdButton
						size="small"
						icon={copiedKey === "config" ? <IconCheck size={14} /> : <IconCopy size={14} />}
						onClick={() => void copyText("config", configSnippet, "MCP 客户端配置")}
					>
						{copiedKey === "config" ? "已复制" : "复制配置"}
					</AntdButton>
				</div>
				<pre className="mcp-code-block">{configSnippet}</pre>
			</Card>

			<SectionTitle
				title="内置 Agent Skill 指引"
				description="可贴入本地 Agent 的系统提示词或项目规则，也可直接让 Agent 调用 geo_workflow_guide 或读取资源 geo://guide/workflow。"
				extra={
					<AntdButton
						size="small"
						icon={copiedKey === "skill" ? <IconCheck size={14} /> : <IconCopy size={14} />}
						onClick={() => void copyText("skill", AGENT_SKILL_PROMPT, "Agent Skill 指引")}
					>
						{copiedKey === "skill" ? "已复制" : "复制 Skill 指引"}
					</AntdButton>
				}
			/>
			<Card size="small" className="mcp-code-card">
				<pre className="mcp-code-block">{AGENT_SKILL_PROMPT}</pre>
			</Card>

			<SectionTitle
				title="全链路 MCP 工具清单一览（39 个工具）"
				description="覆盖客户建档、监测采集、官网审计、诊断整改、知识库、文章报告与 P4–P6 本地扩展。"
			/>
			<Table<ToolGroupRow>
				rowKey="key"
				size="small"
				pagination={false}
				dataSource={MCP_TOOL_GROUPS}
				columns={[
					{
						title: "领域模块",
						dataIndex: "domain",
						width: 170,
						render: (value: string, row) => (
							<Space size={6}>
								<strong>{value}</strong>
								<Tag>{row.count}</Tag>
							</Space>
						),
					},
					{
						title: "核心能力",
						dataIndex: "purpose",
						width: 280,
					},
					{
						title: "MCP 工具名",
						dataIndex: "tools",
						render: (value: string) => <code className="mcp-tool-list">{value}</code>,
					},
				]}
			/>
		</Page>
	);
}
