const PLATFORM_LABELS = {
	chatgpt_web: "ChatGPT",
	yuanbao_web: "腾讯元宝",
	deepseek_web: "DeepSeek",
	kimi_web: "Kimi",
	doubao_web: "豆包",
	qwen_web: "通义千问",
	perplexity_web: "Perplexity",
	claude_web: "Claude",
	gemini_web: "Gemini",
};

const PURPOSE_LABELS = {
	diagnosis: "差距诊断",
	remediation: "整改规划",
	article: "优化文章",
	report_narrative: "报告叙述",
};

const BATCH_KIND_LABELS = {
	quick_audit: "快审",
	baseline: "正式基线",
	retest: "同配置复测",
};

const STATUS_LABELS = {
	complete: ["完整回答", "ok"],
	partial: ["部分完成", "warn"],
	running: ["采集中", "info"],
	queued: ["排队中", "info"],
	failed: ["失败", "err"],
	login_required: ["登录墙", "warn"],
	challenge_required: ["人机校验", "warn"],
	rate_limited: ["频控限流", "warn"],
	timeout: ["超时", "err"],
	no_answer: ["无回答", "warn"],
};

const state = {
	tab: "overview",
	lang: "zh-CN",
	readonlyFallback: false,
	readonlySnapshot: null,
	projects: [],
	policies: [],
	pendingApprovals: 0,
	selectedProjectId: null,
	projectDetail: null,
	selectedBatchId: null,
	batchDetail: null,
	platformScope: "all",
	evidenceIntent: "all",
	evidenceStatus: "all",
	drafts: [],
	reports: [],
	schedules: [],
	loading: false,
	error: null,
};

function esc(value) {
	return String(value ?? "")
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function safeHref(url) {
	try {
		const parsed = new URL(String(url));
		if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
	} catch {
		// Reject unsafe schemes.
	}
	return null;
}

function fmtPct(v) {
	if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
	return `${(Number(v) * 100).toFixed(1)}%`;
}

function fmtDate(iso) {
	if (!iso) return "—";
	return String(iso).replace("T", " ").slice(0, 16);
}

function platformName(id) {
	return PLATFORM_LABELS[id] || id;
}

function statusTag(status) {
	const [label, cls] = STATUS_LABELS[status] || [status || "—", ""];
	return `<span class="tag ${cls}">${esc(label)}</span>`;
}

function downloadBlob(fileName, content, mimeType) {
	const blob = new Blob([content], { type: mimeType });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = fileName.replace(/[/\\:*?"<>|]/g, "-");
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function applyTheme(payload) {
	if (!payload) return;
	const root = document.documentElement;
	if (payload.theme === "dark" || payload.theme === "light") {
		root.dataset.theme = payload.theme;
	}
	if (payload.lang) state.lang = payload.lang;
	if (payload.tokens && typeof payload.tokens === "object") {
		for (const [k, v] of Object.entries(payload.tokens)) {
			if (k.startsWith("--") && typeof v === "string" && v.trim()) {
				root.style.setProperty(k, v);
			}
		}
	}
}

async function callService(method, params = {}) {
	if (!window.hsocial?.service?.call) {
		throw new Error("未检测到 hsocial 插件宿主 SDK");
	}
	const reply = await window.hsocial.service.call(method, params);
	if (!reply || typeof reply !== "object") {
		throw new Error("插件服务返回格式异常");
	}
	if (reply.ok === false) {
		const err = new Error(reply.error?.message || "服务执行失败");
		err.code = reply.error?.code || "SERVICE_ERROR";
		throw err;
	}
	return reply.data;
}

async function toast(type, title, detail) {
	try {
		await window.hsocial?.ui?.toast({ type, title, ...(detail ? { detail } : {}) });
	} catch {
		// Ignore outside host.
	}
}

async function syncBadge(count) {
	const badgeEl = document.getElementById("approvals-tab-badge");
	if (badgeEl) {
		badgeEl.textContent = String(count);
		badgeEl.classList.toggle("hidden", !count);
	}
	try {
		await window.hsocial?.ui?.setBadge(count > 0 ? count : null);
	} catch {
		// Ignore outside host.
	}
}

async function launchAgent(prompt) {
	try {
		await window.hsocial.agents.launchSession({ prompt });
		await toast("info", "已预填 Agent 会话草稿", "请确认模型与权限后发送执行");
	} catch (err) {
		await toast("error", "无法唤起 Agent 会话", err?.message || String(err));
	}
}

function openConfirmModal({ title, desc, meta, showNote = true, confirmLabel = "确认", danger = false }) {
	return new Promise((resolve) => {
		const backdrop = document.getElementById("confirm-backdrop");
		const titleEl = document.getElementById("confirm-title");
		const descEl = document.getElementById("confirm-desc");
		const metaEl = document.getElementById("confirm-meta");
		const noteWrap = document.getElementById("confirm-note-wrap");
		const noteInput = document.getElementById("confirm-note");
		const okBtn = document.getElementById("confirm-ok");
		const cancelBtn = document.getElementById("confirm-cancel");

		titleEl.textContent = title;
		descEl.textContent = desc;
		metaEl.textContent = meta || "";
		metaEl.classList.toggle("hidden", !meta);
		noteWrap.classList.toggle("hidden", !showNote);
		noteInput.value = "";
		okBtn.textContent = confirmLabel;
		okBtn.className = `btn ${danger ? "btn-danger" : "btn-success"}`;
		backdrop.classList.remove("hidden");

		const cleanup = (result) => {
			backdrop.classList.add("hidden");
			okBtn.onclick = null;
			cancelBtn.onclick = null;
			resolve(result);
		};
		okBtn.onclick = () => cleanup({ confirmed: true, note: noteInput.value.trim() });
		cancelBtn.onclick = () => cleanup({ confirmed: false, note: "" });
	});
}

async function loadBootstrap() {
	state.loading = true;
	state.error = null;
	render();
	try {
		const data = await callService("dashboard.bootstrap", {});
		state.readonlyFallback = false;
		state.projects = data.projects || [];
		state.policies = data.policies || [];
		state.pendingApprovals = Number(data.pendingApprovals || 0);
		await syncBadge(state.pendingApprovals);

		if (data.readonlySnapshot && window.hsocial?.storage?.set) {
			window.hsocial.storage.set("readonly_snapshot", data.readonlySnapshot).catch(() => {});
		}

		if (!state.selectedProjectId || !state.projects.some((p) => p.id === state.selectedProjectId)) {
			state.selectedProjectId = state.projects[0]?.id || null;
		}
		await Promise.all([loadProjectContext(), loadSchedulesSafe()]);
	} catch (err) {
		if (err?.code === "FORBIDDEN") {
			try {
				const snap = await window.hsocial?.storage?.get("readonly_snapshot");
				if (snap) {
					state.readonlyFallback = true;
					state.readonlySnapshot = snap;
					await syncBadge(Number(snap.totalPendingApprovals || 0));
					state.loading = false;
					render();
					return;
				}
			} catch {
				// Fall through to error display.
			}
		}
		state.error = err?.message || String(err);
	} finally {
		state.loading = false;
		render();
	}
}

async function loadSchedulesSafe() {
	try {
		const list = await window.hsocial?.schedules?.list();
		state.schedules = Array.isArray(list) ? list : [];
	} catch {
		state.schedules = [];
	}
}

async function loadProjectContext() {
	if (!state.selectedProjectId) {
		state.projectDetail = null;
		state.selectedBatchId = null;
		state.batchDetail = null;
		state.drafts = [];
		state.reports = [];
		return;
	}
	const [detail, draftRes, reportRes] = await Promise.all([
		callService("projects.get", { projectId: state.selectedProjectId }),
		callService("drafts.list", { projectId: state.selectedProjectId, limit: 60 }),
		callService("reports.list", { projectId: state.selectedProjectId, limit: 20 }),
	]);
	state.projectDetail = detail;
	state.drafts = draftRes.drafts || [];
	state.reports = reportRes.reports || [];
	const batches = detail.batches || [];
	if (!state.selectedBatchId || !batches.some((b) => b.id === state.selectedBatchId)) {
		state.selectedBatchId = batches[0]?.id || null;
	}
	await loadBatchContext();
}

async function loadBatchContext() {
	if (!state.selectedBatchId) {
		state.batchDetail = null;
		state.platformScope = "all";
		return;
	}
	state.batchDetail = await callService("batches.get", {
		batchId: state.selectedBatchId,
		platform: state.platformScope,
		intent: state.evidenceIntent,
		status: state.evidenceStatus,
		limit: 80,
		offset: 0,
	});
	const activePlatforms = state.batchDetail?.batch?.platforms || [];
	if (state.platformScope !== "all" && !activePlatforms.includes(state.platformScope)) {
		state.platformScope = "all";
	}
}

function renderTopSelectors() {
	const projSel = document.getElementById("project-select");
	const batchSel = document.getElementById("batch-select");
	const scopeBar = document.getElementById("platform-scope-bar");
	const modePill = document.getElementById("mode-pill");

	if (modePill) {
		modePill.textContent = state.readonlyFallback ? "只读快照模式（移动端）" : "本地零 Key · SQLite";
		modePill.classList.toggle("warn", state.readonlyFallback);
	}

	projSel.innerHTML = state.projects.length
		? state.projects
				.map(
					(p) =>
						`<option value="${esc(p.id)}" ${p.id === state.selectedProjectId ? "selected" : ""}>${esc(p.brandName)}${p.pendingApprovals ? ` (${p.pendingApprovals}待审)` : ""}</option>`,
				)
				.join("")
		: '<option value="">暂无客户</option>';

	const batches = state.projectDetail?.batches || [];
	batchSel.innerHTML = batches.length
		? batches
				.map(
					(b) =>
						`<option value="${esc(b.id)}" ${b.id === state.selectedBatchId ? "selected" : ""}>${esc(BATCH_KIND_LABELS[b.kind] || b.kind)} · ${esc(b.createdAt.slice(0, 10))} (${b.completedSamples}/${b.plannedSamples})</option>`,
				)
				.join("")
		: '<option value="">暂无批次</option>';

	const platforms = state.batchDetail?.batch?.platforms || [];
	scopeBar.innerHTML = platforms.length
		? [
				`<button type="button" class="pill-btn ${state.platformScope === "all" ? "active" : ""}" data-platform="all">全部 (${platforms.length})</button>`,
			]
				.concat(
					platforms.map(
						(p) =>
							`<button type="button" class="pill-btn ${state.platformScope === p ? "active" : ""}" data-platform="${esc(p)}">${esc(platformName(p))}</button>`,
					),
				)
				.join("")
		: "";
}

function activeMetrics() {
	const snap = state.batchDetail?.batch?.latestSnapshot;
	if (!snap) return null;
	if (state.platformScope === "all") return snap.overallMetrics;
	return snap.platformMetrics?.[state.platformScope] || null;
}

function renderReadonlySnapshotView() {
	const snap = state.readonlySnapshot;
	const rows = (snap?.projects || [])
		.map((p) => {
			const b = p.latestBatch;
			return `<tr>
				<td><strong>${esc(p.brandName)}</strong><div class="card-sub">${esc(p.websiteUrl || "未设官网")}</div></td>
				<td class="num tabular">${fmtPct(b?.brandMentionRate)}</td>
				<td class="num tabular">${fmtPct(b?.recommendationRate)}</td>
				<td class="num tabular">${fmtPct(b?.citationRate)}</td>
				<td class="num tabular">${b ? `${b.completedSamples}/${b.plannedSamples}` : "—"}</td>
				<td class="num tabular">${p.pendingApprovals > 0 ? `<span class="tag fox">${p.pendingApprovals} 待审批</span>` : "0"}</td>
			</tr>`;
		})
		.join("");

	return `
		<div class="banner warn">
			<span>当前设备为 <strong>readonly 只读授权</strong>，正展示最近同步的脱敏 KPI 概览（更新于 ${esc(fmtDate(snap?.updatedAt))}）。如需查看完整原始证据或执行人工审批，请在宿主设备管理中授予 <code>confirm_writes</code> 或 <code>full</code> 权限。</span>
		</div>
		<section class="card">
			<div class="card-head"><h2 class="card-title">客户 GEO 可见度概览</h2></div>
			<div class="table-scroll">
				<table class="data-table">
					<thead><tr><th>客户品牌</th><th class="num">提及率</th><th class="num">推荐率</th><th class="num">官网引用率</th><th class="num">最新样本</th><th class="num">待审批</th></tr></thead>
					<tbody>${rows || '<tr><td colspan="6">暂无同步数据</td></tr>'}</tbody>
				</table>
			</div>
		</section>
	`;
}

function renderOverviewTab() {
	if (!state.projects.length) {
		return `
			<section class="empty-box">
				<h3>零 API Key 开启第一轮 GEO 实测</h3>
				<p>本插件与 hsocial 原生多 Agent 与浏览器能力无缝衔接。点击下方按钮预填会话草稿，由你的本地 Agent 自动完成客户建档、官网体检、9 大 AI 网页平台安全租约采样与确定性 V2 指标计算。</p>
				<div class="empty-actions">
					<button type="button" class="btn btn-fox" data-action="agent-new-project">让 Agent 帮我新建客户并做首轮零 Key GEO</button>
				</div>
			</section>
		`;
	}

	const project = state.projectDetail?.project;
	const batch = state.batchDetail?.batch;
	const snap = batch?.latestSnapshot;
	const metrics = activeMetrics();

	if (!batch) {
		return `
			<section class="empty-box">
				<h3>客户「${esc(project?.brandName || "")}」暂无实测批次</h3>
				<p>当前状态：${esc(project?.status || "draft")}。让 Agent 确认监测范围并发起第一轮零 Key 浏览器采样后，V2 指标、引用来源与诊断建议会实时呈现于此。</p>
				<div class="empty-actions">
					<button type="button" class="btn btn-fox" data-action="agent-sample">发起首轮零 Key 浏览器采样</button>
					<button type="button" class="btn btn-ghost" data-action="agent-audit">先做一次官网 GEO 体检</button>
				</div>
			</section>
		`;
	}

	const intentEntries = Object.values(snap?.intentBreakdown || {});
	const intentHtml = intentEntries.length
		? `<div class="bar-list">${intentEntries
				.map(
					(row) => `
					<div class="bar-row">
						<div class="bar-head">
							<span><strong>${esc(row.label)}</strong>（${row.answers} 答）</span>
							<span class="tabular">提及 ${fmtPct(row.mentionRate)} · 官网引用 ${fmtPct(row.citationRate)}</span>
						</div>
						<div class="bar-track"><div class="bar-fill target" style="width:${Math.round((row.mentionRate || 0) * 100)}%"></div></div>
					</div>`,
				)
				.join("")}</div>`
		: '<p class="card-sub">完成语义判定后将自动呈现点名 vs 不点名撕裂分层。</p>';

	const frozenComps = state.batchDetail?.frozenConfig?.competitors || [];
	const compBars = [
		{ name: `${project?.brandName || "目标品牌"}（目标）`, rate: metrics?.brandMentionRate ?? null, target: true },
		...frozenComps.map((c) => {
			let rate = null;
			if (state.platformScope !== "all") {
				rate = snap?.platformMetrics?.[state.platformScope]?.competitorMentionRates?.[c.id] ?? null;
			} else if (snap?.platformMetrics) {
				const vals = Object.values(snap.platformMetrics)
					.map((m) => m.competitorMentionRates?.[c.id])
					.filter((v) => typeof v === "number" && Number.isFinite(v));
				rate = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
			}
			return { name: c.name, rate, target: false };
		}),
	];
	const compHtml = `<div class="bar-list">${compBars
		.map(
			(item) => `
			<div class="bar-row">
				<div class="bar-head">
					<span>${item.target ? `<strong>${esc(item.name)}</strong>` : esc(item.name)}</span>
					<span class="tabular">${fmtPct(item.rate)}</span>
				</div>
				<div class="bar-track"><div class="bar-fill ${item.target ? "target" : ""}" style="width:${Math.round((item.rate || 0) * 100)}%"></div></div>
			</div>`,
		)
		.join("")}</div>`;

	const platRows = (batch.platforms || [])
		.map((p) => {
			const pm = snap?.platformMetrics?.[p];
			return `<tr>
				<td><strong>${esc(platformName(p))}</strong> <span class="card-sub mono">${esc(p)}</span></td>
				<td class="num tabular">${pm ? `${pm.answeredCaptures}/${pm.plannedCaptures}` : "—"}</td>
				<td class="num tabular">${fmtPct(pm?.brandMentionRate)}</td>
				<td class="num tabular">${fmtPct(pm?.recommendationRate)}</td>
				<td class="num tabular">${fmtPct(pm?.firstRecommendationRate)}</td>
				<td class="num tabular">${fmtPct(pm?.citationRate)}</td>
				<td class="num tabular">${fmtPct(pm?.monitoredBrandShare)}</td>
			</tr>`;
		})
		.join("");

	const pendingBanner =
		state.pendingApprovals > 0
			? `<div class="banner fox">
					<span>当前有 <strong>${state.pendingApprovals}</strong> 份 Agent 草稿等待人工审批（MCP 严禁自批）。</span>
					<button type="button" class="btn btn-fox btn-sm" data-goto-tab="approvals">前往审批中心</button>
				</div>`
			: "";

	return `
		${pendingBanner}
		<section class="kpi-grid">
			<div class="kpi-card">
				<div class="kpi-label">综合品牌提及率</div>
				<div class="kpi-value tabular">${fmtPct(metrics?.brandMentionRate)}</div>
				<div class="kpi-meta">${state.platformScope === "all" ? "多平台等权汇总" : platformName(state.platformScope)}</div>
			</div>
			<div class="kpi-card">
				<div class="kpi-label">综合推荐率</div>
				<div class="kpi-value tabular">${fmtPct(metrics?.recommendationRate)}</div>
				<div class="kpi-meta">明确推荐 ${fmtPct(metrics?.explicitRecommendationRate)}</div>
			</div>
			<div class="kpi-card">
				<div class="kpi-label">首位推荐率</div>
				<div class="kpi-value tabular">${fmtPct(metrics?.firstRecommendationRate)}</div>
				<div class="kpi-meta">中位排名 ${metrics?.medianRecommendationRank ?? "—"}</div>
			</div>
			<div class="kpi-card">
				<div class="kpi-label">官网最终引用率</div>
				<div class="kpi-value tabular">${fmtPct(metrics?.citationRate)}</div>
				<div class="kpi-meta">仅计 isCitation=true</div>
			</div>
			<div class="kpi-card">
				<div class="kpi-label">名单内声量份额</div>
				<div class="kpi-value tabular">${fmtPct(metrics?.monitoredBrandShare)}</div>
				<div class="kpi-meta">样本 ${batch.completedSamples}/${batch.plannedSamples}（失败 ${batch.failedSamples}）</div>
			</div>
		</section>

		<div class="grid-2">
			<section class="card">
				<div class="card-head">
					<div>
						<h2 class="card-title">点名 vs 不点名意图分层</h2>
						<p class="card-sub">识别「点名高提及、买方选型隐身」核心差距</p>
					</div>
				</div>
				${intentHtml}
			</section>
			<section class="card">
				<div class="card-head">
					<div>
						<h2 class="card-title">监测名单品牌提及对比</h2>
						<p class="card-sub">严格按当前批次冻结品牌白名单统计（非市场份额）</p>
					</div>
				</div>
				${compHtml}
			</section>
		</div>

		<section class="card">
			<div class="card-head">
				<div>
					<h2 class="card-title">分平台确定性 V2 指标明细</h2>
					<p class="card-sub">失败样本不拉低品牌率 · 批次 ${esc(batch.id)}（${esc(batch.accountCategory)}）</p>
				</div>
				${
					batch.kind === "baseline" && ["complete", "partial"].includes(batch.status)
						? `<button type="button" class="btn btn-sm btn-fox" data-action="agent-retest" data-batch-id="${esc(batch.id)}">同配置发起复测</button>`
						: ""
				}
			</div>
			<div class="table-scroll">
				<table class="data-table">
					<thead><tr><th>AI 网页平台</th><th class="num">有效样本</th><th class="num">提及率</th><th class="num">推荐率</th><th class="num">首位率</th><th class="num">官网引用率</th><th class="num">声量份额</th></tr></thead>
					<tbody>${platRows}</tbody>
				</table>
			</div>
		</section>
	`;
}

function renderBatchesTab() {
	const batches = state.projectDetail?.batches || [];
	const batchRows = batches
		.map((b) => {
			const snap = b.latestSnapshot;
			return `<tr>
				<td><span class="mono">${esc(b.id)}</span><div class="card-sub">${esc(fmtDate(b.createdAt))}</div></td>
				<td><span class="tag">${esc(BATCH_KIND_LABELS[b.kind] || b.kind)}</span></td>
				<td>${statusTag(b.status)}</td>
				<td>${b.platforms.map((p) => `<span class="tag">${esc(platformName(p))}</span>`).join(" ")}</td>
				<td class="num tabular">${b.completedSamples}/${b.plannedSamples}${b.failedSamples ? ` <span class="tag warn">受阻 ${b.failedSamples}</span>` : ""}</td>
				<td class="num tabular">${fmtPct(snap?.overallMetrics?.brandMentionRate)}</td>
				<td class="num tabular">${fmtPct(snap?.overallMetrics?.citationRate)}</td>
				<td>
					<button type="button" class="btn btn-sm btn-ghost" data-select-batch="${esc(b.id)}">查看</button>
					${
						b.kind === "baseline" && ["complete", "partial"].includes(b.status)
							? `<button type="button" class="btn btn-sm btn-fox" data-action="agent-retest" data-batch-id="${esc(b.id)}">复测</button>`
							: ""
					}
				</td>
			</tr>`;
		})
		.join("");

	const policyRows = state.policies
		.map(
			(p) => `<tr>
				<td><strong>${esc(p.displayName)}</strong> <span class="card-sub mono">${esc(p.platform)}</span></td>
				<td>${p.enabled ? '<span class="tag ok">启用</span>' : '<span class="tag">停用</span>'}</td>
				<td class="num tabular">${p.activeLeases}/${p.maxConcurrency}</td>
				<td class="num tabular">${p.queuedJobs}</td>
				<td class="num tabular">${p.minIntervalSec}s</td>
				<td class="num tabular">${p.claimedToday}/${p.dailyCap}</td>
				<td><button type="button" class="btn btn-sm btn-ghost" data-toggle-policy="${esc(p.platform)}" data-next-enabled="${p.enabled ? "0" : "1"}">${p.enabled ? "暂停" : "启用"}</button></td>
			</tr>`,
		)
		.join("");

	const schRows = state.schedules.length
		? state.schedules
				.map(
					(s) => `<tr>
						<td><strong>${esc(s.name)}</strong><div class="card-sub">${esc(s.description || s.id)}</div></td>
						<td>${s.enabled ? '<span class="tag ok">已开启</span>' : '<span class="tag">已暂停</span>'}</td>
						<td class="mono">${esc(s.trigger?.expr || (s.trigger?.everyMinutes ? `每 ${s.trigger.everyMinutes}m` : "—"))}</td>
						<td>
							<button type="button" class="btn btn-sm btn-ghost" data-sch-toggle="${esc(s.id)}" data-sch-next="${s.enabled ? "0" : "1"}">${s.enabled ? "暂停" : "开启"}</button>
							<button type="button" class="btn btn-sm btn-ghost" data-sch-run="${esc(s.id)}">立即运行</button>
							<button type="button" class="btn btn-sm btn-ghost" data-sch-open="${esc(s.id)}">在定时页查看</button>
						</td>
					</tr>`,
				)
				.join("")
		: '<tr><td colspan="4" class="card-sub">安装并启用插件后，定时模板会自动注册至 hsocial 原生「定时」引擎。</td></tr>';

	return `
		<section class="card">
			<div class="card-head">
				<div><h2 class="card-title">批次记录与配对复测</h2><p class="card-sub">retest 强制逐字段复用 baseline 冻结配置</p></div>
				<button type="button" class="btn btn-sm btn-fox" data-action="agent-sample">新建采样批次</button>
			</div>
			<div class="table-scroll">
				<table class="data-table">
					<thead><tr><th>批次 ID</th><th>类型</th><th>状态</th><th>平台</th><th class="num">样本进度</th><th class="num">提及率</th><th class="num">引用率</th><th>操作</th></tr></thead>
					<tbody>${batchRows || '<tr><td colspan="8" class="card-sub">暂无批次记录</td></tr>'}</tbody>
				</table>
			</div>
		</section>

		<section class="card">
			<div class="card-head">
				<div><h2 class="card-title">9 大 AI 网页平台跨客户安全租约策略</h2><p class="card-sub">多客户并行采样时自动执行全局并发上限、冷却间隔与日配额</p></div>
			</div>
			<div class="table-scroll">
				<table class="data-table">
					<thead><tr><th>平台</th><th>状态</th><th class="num">活跃租约</th><th class="num">排队样本</th><th class="num">冷却间隔</th><th class="num">今日配额</th><th>操作</th></tr></thead>
					<tbody>${policyRows}</tbody>
				</table>
			</div>
		</section>

		<section class="card">
			<div class="card-head">
				<div><h2 class="card-title">hsocial 原生「定时」联动</h2><p class="card-sub">复用底座 SchedulerService（支持本机与 7×24 Linux 节点）</p></div>
			</div>
			<div class="table-scroll">
				<table class="data-table">
					<thead><tr><th>定时任务</th><th>状态</th><th>触发规则</th><th>操作</th></tr></thead>
					<tbody>${schRows}</tbody>
				</table>
			</div>
		</section>
	`;
}

function highlightAnswerSpans(answerText, semantic) {
	if (!answerText) return "";
	const spans = [];
	for (const sig of semantic?.observation?.brandSignals || []) {
		for (const sp of sig.evidenceSpans || []) {
			if (Number.isInteger(sp.start) && Number.isInteger(sp.end) && sp.end > sp.start && sp.end <= answerText.length) {
				spans.push([sp.start, sp.end]);
			}
		}
	}
	if (!spans.length) return esc(answerText);
	spans.sort((a, b) => a[0] - b[0]);
	const merged = [];
	for (const [s, e] of spans) {
		if (!merged.length || s > merged[merged.length - 1][1]) merged.push([s, e]);
		else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
	}
	let cursor = 0;
	let html = "";
	for (const [s, e] of merged) {
		html += esc(answerText.slice(cursor, s));
		html += `<mark class="span-hit">${esc(answerText.slice(s, e))}</mark>`;
		cursor = e;
	}
	html += esc(answerText.slice(cursor));
	return html;
}

function renderEvidenceTab() {
	const captures = state.batchDetail?.captures || [];
	const items = captures.length
		? captures
				.map((c) => {
					const citations = (c.sources || []).filter((s) => s.isCitation);
					const citeHtml = citations.length
						? `<div class="cite-row">${citations
								.map((s) => {
									const href = safeHref(s.url);
									return href
										? `<a class="cite-chip" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(s.url)}">${esc(s.title || s.domain)}</a>`
										: "";
								})
								.join("")}</div>`
						: "";
					const bodyHtml = c.answerText
						? `<pre class="answer-body">${highlightAnswerSpans(c.answerText, c.semantic)}</pre>`
						: `<div class="card-sub">受阻/无回答：${esc(c.failureCode || c.status)} ${esc(c.failureMessage || "")}</div>`;
					return `<article class="evidence-item">
						<div class="evidence-head">
							<h3 class="evidence-prompt">${esc(c.promptText)}</h3>
							<div class="filter-row">
								<span class="tag">${esc(platformName(c.platform))}</span>
								<span class="tag info">${esc(c.promptIntent)}</span>
								${statusTag(c.status)}
								${c.semantic ? `<span class="tag ${c.semantic.status === "valid" ? "ok" : "warn"}">语义:${esc(c.semantic.status)}</span>` : ""}
							</div>
						</div>
						<div class="card-sub mono">${esc(c.id)} · ${esc(fmtDate(c.capturedAt))} · 引用 ${citations.length} 条</div>
						${citeHtml}
						${bodyHtml}
					</article>`;
				})
				.join("")
		: '<div class="empty-box"><h3>暂无符合筛选条件的原始证据</h3><p>切换平台/意图筛选条件，或先让 Agent 执行浏览器实测采样。</p></div>';

	return `
		<section class="card">
			<div class="card-head">
				<div><h2 class="card-title">不可变原始证据中心</h2><p class="card-sub">SQLite 触发器保护只追加不可篡改 · 语义命中原文已高亮</p></div>
				<div class="filter-row">
					<select id="ev-intent-filter" class="select-input">
						<option value="all" ${state.evidenceIntent === "all" ? "selected" : ""}>全部意图</option>
						<option value="unbranded" ${state.evidenceIntent === "unbranded" ? "selected" : ""}>不点名选型</option>
						<option value="named" ${state.evidenceIntent === "named" ? "selected" : ""}>点名品牌</option>
						<option value="comparison" ${state.evidenceIntent === "comparison" ? "selected" : ""}>横向对比</option>
					</select>
					<select id="ev-status-filter" class="select-input">
						<option value="all" ${state.evidenceStatus === "all" ? "selected" : ""}>全部状态</option>
						<option value="complete" ${state.evidenceStatus === "complete" ? "selected" : ""}>完整回答</option>
						<option value="login_required" ${state.evidenceStatus === "login_required" ? "selected" : ""}>登录墙</option>
						<option value="challenge_required" ${state.evidenceStatus === "challenge_required" ? "selected" : ""}>验证码</option>
						<option value="rate_limited" ${state.evidenceStatus === "rate_limited" ? "selected" : ""}>频控限流</option>
					</select>
				</div>
			</div>
			<div style="display:flex;flex-direction:column;gap:10px;">${items}</div>
		</section>
	`;
}

function renderAuditTab() {
	const audits = state.projectDetail?.audits || [];
	const latestAudit = audits[0];
	const knowledge = state.projectDetail?.knowledge || [];

	const auditHtml = latestAudit
		? `
			<div class="banner">
				<div><strong>最新官网体检：${esc(latestAudit.pageUrl)}</strong><div class="card-sub">${esc(fmtDate(latestAudit.capturedAt))} · ${esc(latestAudit.summary)}</div></div>
				<span class="tag ${latestAudit.score >= 80 ? "ok" : latestAudit.score >= 60 ? "warn" : "err"}" style="font-size:14px;padding:4px 10px;">${latestAudit.score} / 100</span>
			</div>
			<div style="display:flex;flex-direction:column;gap:8px;margin-top:10px;">
				${(latestAudit.findings || [])
					.map(
						(f) => `<div class="draft-card">
							<div class="evidence-head">
								<strong>${esc(f.title)}</strong>
								<span class="tag ${f.severity === "critical" ? "err" : f.severity === "warning" ? "warn" : "info"}">${esc(f.severity)} · ${esc(f.category)}</span>
							</div>
							<div class="card-sub">${esc(f.detail)}</div>
							${f.recommendation ? `<div style="font-size:12.5px;">建议：${esc(f.recommendation)}</div>` : ""}
						</div>`,
					)
					.join("")}
			</div>
		`
		: '<p class="card-sub">尚未记录官网实测体检。可点击右上角「官网体检」由 Agent 检查首页、/llms.txt 与核心对比页。</p>';

	const knowledgeHtml = knowledge.length
		? knowledge
				.map((k) => {
					const href = k.sourceUrl ? safeHref(k.sourceUrl) : null;
					return `<div class="draft-card">
						<div class="evidence-head">
							<strong>${esc(k.title)}</strong>
							<span class="tag ${k.kind === "publication_receipt" ? "ok" : "info"}">${k.kind === "publication_receipt" ? "发布回执" : "核验事实"}</span>
						</div>
						<div class="card-sub">${esc(k.content)}</div>
						${href ? `<a class="cite-chip" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(href)}</a>` : ""}
					</div>`;
				})
				.join("")
		: '<p class="card-sub">暂无客户核验事实或发布回执。</p>';

	return `
		<section class="card">
			<div class="card-head">
				<div><h2 class="card-title">官网 GEO 体检与技术告警</h2><p class="card-sub">只追加留档，定位 llms.txt / SSR / 语义树缺口</p></div>
				<button type="button" class="btn btn-sm btn-fox" data-action="agent-audit">运行官网体检</button>
			</div>
			${auditHtml}
		</section>
		<section class="card">
			<div class="card-head">
				<div><h2 class="card-title">客户核验事实与人工发布回执</h2><p class="card-sub">发布整改文章后登记真实 URL 回执并触发同配置复测</p></div>
			</div>
			<div style="display:flex;flex-direction:column;gap:8px;">${knowledgeHtml}</div>
		</section>
	`;
}

function renderApprovalsTab() {
	const pending = state.drafts.filter((d) => d.status === "awaiting_approval");
	const history = state.drafts.filter((d) => d.status !== "awaiting_approval");
	const approvedNarratives = state.drafts.filter((d) => d.status === "approved" && d.purpose === "report_narrative");

	const renderDraft = (d) => `
		<article class="draft-card">
			<div class="evidence-head">
				<div>
					<strong>${esc(d.title)}</strong>
					<div class="card-sub">${esc(PURPOSE_LABELS[d.purpose] || d.purpose)} · Rev.${d.revision} · 关联证据 ${d.evidenceIds.length} 条 · ${esc(fmtDate(d.createdAt))}</div>
				</div>
				<div class="filter-row">
					<span class="tag ${d.status === "approved" ? "ok" : d.status === "rejected" ? "err" : "fox"}">${d.status === "approved" ? "已批准" : d.status === "rejected" ? "已驳回" : "待人工审批"}</span>
					${
						d.status === "awaiting_approval"
							? `<button type="button" class="btn btn-sm btn-success" data-decide="approved" data-draft-id="${esc(d.id)}">批准</button>
							   <button type="button" class="btn btn-sm btn-danger" data-decide="rejected" data-draft-id="${esc(d.id)}">驳回</button>`
							: ""
					}
				</div>
			</div>
			${d.summary ? `<div style="font-size:12.5px;color:var(--text-secondary);">${esc(d.summary)}</div>` : ""}
			<pre class="draft-content">${esc(d.contentMd)}</pre>
		</article>
	`;

	const reportRows = state.reports
		.map(
			(r) => `<tr>
				<td><strong>${esc(r.title)}</strong><div class="card-sub mono">${esc(r.id)} · SHA256 ${esc(r.snapshotHash.slice(0, 12))}</div></td>
				<td class="mono">${esc(r.batchId)}</td>
				<td>${esc(fmtDate(r.createdAt))}</td>
				<td>
					<button type="button" class="btn btn-sm btn-ghost" data-export-report="${esc(r.id)}" data-fmt="html">HTML</button>
					<button type="button" class="btn btn-sm btn-ghost" data-export-report="${esc(r.id)}" data-fmt="md">Markdown</button>
					<button type="button" class="btn btn-sm btn-ghost" data-export-report="${esc(r.id)}" data-fmt="csv">CSV</button>
					<button type="button" class="btn btn-sm btn-ghost" data-export-report="${esc(r.id)}" data-fmt="json">JSON</button>
				</td>
			</tr>`,
		)
		.join("");

	return `
		<div class="banner fox">
			<span><strong>人工审批红线：</strong>MCP 工具物理上不包含任何审批入口，所有诊断、整改、文章与报告叙述草稿均须在此由您核对证据后人工批准。</span>
		</div>

		<section class="card">
			<div class="card-head">
				<div><h2 class="card-title">待人工审批（${pending.length}）</h2><p class="card-sub">点击批准或驳回将记录不可变审批审计日志</p></div>
			</div>
			<div style="display:flex;flex-direction:column;gap:10px;">
				${pending.length ? pending.map(renderDraft).join("") : '<p class="card-sub">当前客户暂无待审批草稿。</p>'}
			</div>
		</section>

		<section class="card">
			<div class="card-head">
				<div><h2 class="card-title">冻结报告快照与导出</h2><p class="card-sub">基于当前批次确定性 V2 快照冻结 SHA-256 不可变交付包</p></div>
				<div class="filter-row">
					${
						state.selectedBatchId && state.batchDetail?.batch?.latestSnapshot
							? `<button type="button" class="btn btn-sm btn-primary" data-action="freeze-report" data-draft-id="${esc(approvedNarratives[0]?.id || "")}">${approvedNarratives[0] ? "基于已批叙述冻结正式报告" : "冻结数据基线报告"}</button>`
							: ""
					}
				</div>
			</div>
			<div class="table-scroll">
				<table class="data-table">
					<thead><tr><th>报告标题与摘要</th><th>批次</th><th>冻结时间</th><th>一键导出</th></tr></thead>
					<tbody>${reportRows || '<tr><td colspan="4" class="card-sub">暂无已冻结报告，完成 V2 语义判定后可一键冻结导出。</td></tr>'}</tbody>
				</table>
			</div>
		</section>

		${
			history.length
				? `<section class="card">
						<div class="card-head"><h2 class="card-title">已审批历史（${history.length}）</h2></div>
						<div style="display:flex;flex-direction:column;gap:10px;">${history.map(renderDraft).join("")}</div>
					</section>`
				: ""
		}
	`;
}

function render() {
	renderTopSelectors();
	for (const btn of document.querySelectorAll(".tab-btn")) {
		const active = btn.dataset.tab === state.tab;
		btn.classList.toggle("active", active);
		btn.setAttribute("aria-selected", active ? "true" : "false");
	}
	const main = document.getElementById("main-content");
	if (state.loading && !state.projects.length && !state.readonlyFallback) {
		main.innerHTML = '<div class="empty-box"><p>正在加载 GEO 证据工作台…</p></div>';
		return;
	}
	if (state.readonlyFallback) {
		main.innerHTML = renderReadonlySnapshotView();
		return;
	}
	if (state.error) {
		main.innerHTML = `<div class="empty-box"><h3>无法连接本地 GEO 插件服务</h3><p>${esc(state.error)}</p><div class="empty-actions"><button type="button" class="btn btn-primary" data-action="reload">重试</button></div></div>`;
		return;
	}
	if (state.tab === "overview") main.innerHTML = renderOverviewTab();
	else if (state.tab === "batches") main.innerHTML = renderBatchesTab();
	else if (state.tab === "evidence") main.innerHTML = renderEvidenceTab();
	else if (state.tab === "audit") main.innerHTML = renderAuditTab();
	else main.innerHTML = renderApprovalsTab();
}

function bindEvents() {
	document.querySelector(".header-tabs").addEventListener("click", (ev) => {
		const btn = ev.target.closest(".tab-btn");
		if (!btn?.dataset.tab) return;
		state.tab = btn.dataset.tab;
		render();
	});

	document.getElementById("project-select").addEventListener("change", async (ev) => {
		state.selectedProjectId = ev.target.value || null;
		state.selectedBatchId = null;
		state.platformScope = "all";
		await loadProjectContext();
		render();
	});

	document.getElementById("batch-select").addEventListener("change", async (ev) => {
		state.selectedBatchId = ev.target.value || null;
		state.platformScope = "all";
		await loadBatchContext();
		render();
	});

	document.getElementById("platform-scope-bar").addEventListener("click", async (ev) => {
		const btn = ev.target.closest(".pill-btn");
		if (!btn?.dataset.platform) return;
		state.platformScope = btn.dataset.platform;
		await loadBatchContext();
		render();
	});

	document.getElementById("btn-refresh").addEventListener("click", () => void loadBootstrap());
	document.getElementById("btn-agent-new-project").addEventListener("click", () => {
		void launchAgent(
			"请使用 zz-geo 技能帮我新建一个 GEO 客户档案，先询问我品牌名、官网 URL 与主要竞品，确认后再完成官网体检与首轮零 Key 浏览器采样。",
		);
	});
	document.getElementById("btn-agent-sample").addEventListener("click", () => {
		const p = state.projectDetail?.project;
		void launchAgent(
			p
				? `请使用 zz-geo 技能为客户「${p.brandName}」（projectId: ${p.id}）创建一轮 agent_browser 零 Key 采样批次，使用浏览器子智能体按平台租约完成采样并提交严格原文校验的 V2 语义判定。`
				: "请使用 zz-geo 技能查看已有客户并为目标客户发起一轮零 Key 浏览器采样。",
		);
	});
	document.getElementById("btn-agent-audit").addEventListener("click", () => {
		const p = state.projectDetail?.project;
		void launchAgent(
			p
				? `请使用 zz-geo 技能访问客户「${p.brandName}」（projectId: ${p.id}，官网：${p.websiteUrl || "待确认"}）的首页、/llms.txt 与核心页面，检查可抓取性与语义结构并调用 geo_submit_website_audit 写回不可变体检记录。`
				: "请使用 zz-geo 技能对目标官网执行一次 GEO 可抓取性体检并写回结果。",
		);
	});

	const main = document.getElementById("main-content");
	main.addEventListener("change", async (ev) => {
		if (ev.target.id === "ev-intent-filter") {
			state.evidenceIntent = ev.target.value;
			await loadBatchContext();
			render();
		} else if (ev.target.id === "ev-status-filter") {
			state.evidenceStatus = ev.target.value;
			await loadBatchContext();
			render();
		}
	});

	async function handleScheduleAction(el) {
		if (el.dataset.schToggle) {
			try {
				await window.hsocial.schedules.toggle({ jobId: el.dataset.schToggle, enabled: el.dataset.schNext === "1" });
				await loadSchedulesSafe();
				render();
				await toast("success", "定时任务状态已同步至底座");
			} catch (err) {
				await toast("error", "定时任务切换失败", err?.message);
			}
			return true;
		}
		if (el.dataset.schRun) {
			try {
				await window.hsocial.schedules.runNow({ jobId: el.dataset.schRun });
				await toast("success", "已触发定时任务执行");
			} catch (err) {
				await toast("error", "触发失败", err?.message);
			}
			return true;
		}
		if (el.dataset.schOpen) {
			try {
				await window.hsocial.schedules.openInHost({ jobId: el.dataset.schOpen });
			} catch {
				// Ignore outside host.
			}
			return true;
		}
		return false;
	}

	async function handleApprovalDecision(draftId, decision) {
		const draft = state.drafts.find((d) => d.id === draftId);
		if (!draft) return;
		const approving = decision === "approved";
		const choice = await openConfirmModal({
			title: approving ? `确认批准「${draft.title}」` : `确认驳回「${draft.title}」`,
			desc: approving
				? "批准后将写入不可变审批审计记录，允许据此冻结正式交付报告。"
				: "驳回后该草稿将被归档为 rejected，需由 Agent 修改后提交新版本。",
			meta: `客户：${state.projectDetail?.project?.brandName || draft.projectId} · 类型：${PURPOSE_LABELS[draft.purpose] || draft.purpose} · 版本：Rev.${draft.revision} · 证据：${draft.evidenceIds.length} 条`,
			confirmLabel: approving ? "确认批准" : "确认驳回",
			danger: !approving,
		});
		if (!choice.confirmed) return;
		try {
			await callService("approvals.decide", {
				draftId: draft.id,
				decision,
				expectedRevision: draft.revision,
				note: choice.note,
			});
			await loadBootstrap();
			await toast("success", approving ? "已人工批准该草稿" : "已驳回该草稿");
		} catch (err) {
			await toast("error", "审批操作失败", err?.message);
		}
	}

	async function handleExportReport(reportId, fmt) {
		try {
			const rpt = await callService("reports.get", { reportId, includeBodies: true });
			if (fmt === "html") downloadBlob(`${rpt.title}.html`, rpt.html, "text/html;charset=utf-8");
			else if (fmt === "md") downloadBlob(`${rpt.title}.md`, rpt.markdown, "text/markdown;charset=utf-8");
			else if (fmt === "csv") downloadBlob(`${rpt.title}.csv`, rpt.csv, "text/csv;charset=utf-8");
			else downloadBlob(`${rpt.title}.json`, JSON.stringify(rpt.payload, null, 2), "application/json;charset=utf-8");
			await toast("success", `已导出 ${fmt.toUpperCase()} 冻结报告`);
		} catch (err) {
			await toast("error", "导出失败", err?.message);
		}
	}

	async function handleFreezeReport(draftId) {
		if (!state.selectedProjectId || !state.selectedBatchId) return;
		try {
			const res = await callService("reports.freeze", {
				projectId: state.selectedProjectId,
				batchId: state.selectedBatchId,
				...(draftId ? { draftId } : {}),
			});
			await loadProjectContext();
			render();
			await toast("success", "报告快照已冻结", `SHA-256: ${res.snapshotHash.slice(0, 12)}`);
		} catch (err) {
			await toast("error", "冻结报告失败", err?.message);
		}
	}

	async function handleDataAction(el) {
		const action = el.dataset.action;
		if (!action) return false;
		if (action === "reload") {
			await loadBootstrap();
			return true;
		}
		if (action === "agent-new-project") {
			document.getElementById("btn-agent-new-project").click();
			return true;
		}
		if (action === "agent-sample") {
			document.getElementById("btn-agent-sample").click();
			return true;
		}
		if (action === "agent-audit") {
			document.getElementById("btn-agent-audit").click();
			return true;
		}
		if (action === "agent-retest") {
			const p = state.projectDetail?.project;
			await launchAgent(
				`请使用 zz-geo 技能为客户「${p?.brandName || ""}」（projectId: ${p?.id || ""}）基于基线批次 ${el.dataset.batchId} 创建严格同配置的 retest 复测批次，并完成浏览器采样、V2 语义判定与前后对比诊断草稿。`,
			);
			return true;
		}
		if (action === "freeze-report") {
			await handleFreezeReport(el.dataset.draftId || "");
			return true;
		}
		return false;
	}

	async function handleTogglePolicy(platform, enabled) {
		try {
			await callService("policies.update", { platform, enabled });
			await loadBootstrap();
			await toast("success", "平台策略已更新");
		} catch (err) {
			await toast("error", "策略更新失败", err?.message);
		}
	}

	async function handleMainClick(ev) {
		const el = ev.target.closest(
			"[data-action],[data-goto-tab],[data-select-batch],[data-decide],[data-export-report],[data-toggle-policy],[data-sch-toggle],[data-sch-run],[data-sch-open]",
		);
		if (!el) return;
		if (el.dataset.gotoTab) {
			state.tab = el.dataset.gotoTab;
			render();
			return;
		}
		if (await handleDataAction(el)) return;
		if (await handleScheduleAction(el)) return;
		if (el.dataset.selectBatch) {
			state.selectedBatchId = el.dataset.selectBatch;
			state.tab = "overview";
			await loadBatchContext();
			render();
			return;
		}
		if (el.dataset.togglePolicy) {
			await handleTogglePolicy(el.dataset.togglePolicy, el.dataset.nextEnabled === "1");
			return;
		}
		if (el.dataset.decide && el.dataset.draftId) {
			await handleApprovalDecision(el.dataset.draftId, el.dataset.decide);
			return;
		}
		if (el.dataset.exportReport && el.dataset.fmt) {
			await handleExportReport(el.dataset.exportReport, el.dataset.fmt);
		}
	}

	main.addEventListener("click", (ev) => void handleMainClick(ev));
}

async function init() {
	bindEvents();
	if (window.hsocial?.theme?.on) {
		window.hsocial.theme.on((payload) => applyTheme(payload));
	}
	if (window.hsocial?.on) {
		window.hsocial.on("host:schedulesChanged", () => void loadSchedulesSafe().then(render));
	}
	try {
		const runtime = await window.hsocial?.plugin?.getRuntime();
		if (runtime) applyTheme(runtime);
	} catch {
		// Allow local preview without host.
	}
	await loadBootstrap();
}

void init();
