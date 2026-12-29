import type { OverallVisibilityMetrics, VisibilityMetrics } from "@geo/metrics";

export type ReportRenderInput = {
	title: string;
	generatedAt: string;
	snapshotHash: string;
	project: {
		id: string;
		name: string;
		brandName: string;
		websiteUrl: string | null;
		domains: string[];
	};
	batch: {
		id: string;
		kind: string;
		accountCategory: string;
		platforms: string[];
		plannedSamples: number;
		completedSamples: number;
		failedSamples: number;
		createdAt: string;
	};
	overall: OverallVisibilityMetrics;
	platforms: Record<string, VisibilityMetrics>;
	intentBreakdown: Record<
		string,
		{
			label: string;
			answers: number;
			mentions: number;
			mentionRate: number | null;
			citations: number;
			citationRate: number | null;
		}
	>;
	competitors: Array<{ id: string; name: string; mentionRate: number | null }>;
	narrativeMd: string | null;
	captures: Array<{
		id: string;
		platform: string;
		promptText: string;
		promptIntent: string;
		status: string;
		capturedAt: string;
		answerText: string | null;
		sources: Array<{ url: string; domain: string; title: string | null; isCitation: boolean }>;
	}>;
};

function escHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function fmtPct(value: number | null | undefined): string {
	if (value === null || value === undefined || !Number.isFinite(value)) return "—";
	return `${(value * 100).toFixed(1)}%`;
}

function safeCsvCell(raw: string | number | null | undefined): string {
	const text = raw === null || raw === undefined ? "" : String(raw);
	const guarded = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
	return `"${guarded.replaceAll('"', '""')}"`;
}

export function renderReportCsv(input: ReportRenderInput): string {
	const header = [
		"evidence_index",
		"capture_id",
		"platform",
		"intent",
		"prompt",
		"status",
		"captured_at",
		"citation_count",
		"citation_urls",
	];
	const rows = input.captures.map((c, idx) => {
		const citations = c.sources.filter((s) => s.isCitation);
		return [
			`[${idx + 1}]`,
			c.id,
			c.platform,
			c.promptIntent,
			c.promptText,
			c.status,
			c.capturedAt,
			citations.length,
			citations.map((s) => s.url).join(" | "),
		]
			.map(safeCsvCell)
			.join(",");
	});
	return `\uFEFF${header.map(safeCsvCell).join(",")}\n${rows.join("\n")}\n`;
}

export function renderReportMarkdown(input: ReportRenderInput): string {
	const lines: string[] = [
		`# ${input.title}`,
		"",
		`- **品牌**：${input.project.brandName}（${input.project.name}）`,
		`- **官网**：${input.project.websiteUrl ?? "未设置"}`,
		`- **批次**：\`${input.batch.id}\`（${input.batch.kind} · \`agent_browser\` · ${input.batch.accountCategory}）`,
		`- **冻结时间**：${input.generatedAt}`,
		`- **快照 SHA-256**：\`${input.snapshotHash}\``,
		"",
		"> 本报告基于浏览器网页端实测证据与确定性 V2 指标算法冻结，不代表消费端 App 个性化结果，不单独证明因果效果。",
		"",
		"## 核心确定性 V2 指标",
		"",
		"| 指标 | 综合（等权） | " + input.batch.platforms.join(" | ") + " |",
		"| --- | ---: | " + input.batch.platforms.map(() => "---:").join(" | ") + " |",
		`| 品牌提及率 | ${fmtPct(input.overall.brandMentionRate)} | ${input.batch.platforms.map((p) => fmtPct(input.platforms[p]?.brandMentionRate)).join(" | ")} |`,
		`| 综合推荐率 | ${fmtPct(input.overall.recommendationRate)} | ${input.batch.platforms.map((p) => fmtPct(input.platforms[p]?.recommendationRate)).join(" | ")} |`,
		`| 明确推荐率 | ${fmtPct(input.overall.explicitRecommendationRate)} | ${input.batch.platforms.map((p) => fmtPct(input.platforms[p]?.explicitRecommendationRate)).join(" | ")} |`,
		`| 首位推荐率 | ${fmtPct(input.overall.firstRecommendationRate)} | ${input.batch.platforms.map((p) => fmtPct(input.platforms[p]?.firstRecommendationRate)).join(" | ")} |`,
		`| 官网最终引用率 | ${fmtPct(input.overall.citationRate)} | ${input.batch.platforms.map((p) => fmtPct(input.platforms[p]?.citationRate)).join(" | ")} |`,
		`| 名单内声量份额 | ${fmtPct(input.overall.monitoredBrandShare)} | ${input.batch.platforms.map((p) => fmtPct(input.platforms[p]?.monitoredBrandShare)).join(" | ")} |`,
		"",
	];

	const intentEntries = Object.values(input.intentBreakdown);
	if (intentEntries.length > 0) {
		lines.push(
			"## 点名 vs 不点名意图分层",
			"",
			"| 意图分类 | 样本数 | 品牌提及率 | 官网最终引用率 |",
			"| --- | ---: | ---: | ---: |",
		);
		for (const row of intentEntries) {
			lines.push(`| ${row.label} | ${row.answers} | ${fmtPct(row.mentionRate)} | ${fmtPct(row.citationRate)} |`);
		}
		lines.push("");
	}

	if (input.competitors.length > 0) {
		lines.push("## 监测名单品牌提及对比", "", "| 品牌 | 提及率 |", "| --- | ---: |");
		lines.push(`| **${input.project.brandName}（目标）** | **${fmtPct(input.overall.brandMentionRate)}** |`);
		for (const comp of input.competitors) {
			lines.push(`| ${comp.name} | ${fmtPct(comp.mentionRate)} |`);
		}
		lines.push("");
	}

	if (input.narrativeMd) {
		lines.push("## 已批准报告叙述与诊断建议", "", input.narrativeMd.trim(), "");
	}

	lines.push("## 不可变证据索引", "");
	for (const [idx, cap] of input.captures.entries()) {
		const cites = cap.sources.filter((s) => s.isCitation);
		lines.push(
			`### [${idx + 1}] ${cap.platform} · ${cap.promptText}`,
			`- 状态：\`${cap.status}\` · 时间：${cap.capturedAt} · 最终引用：${cites.length} 条`,
		);
		if (cites.length > 0) {
			lines.push(`- 引用链接：${cites.map((s) => `[${s.domain}](${s.url})`).join("、")}`);
		}
		if (cap.answerText) {
			const excerpt = cap.answerText.length > 400 ? `${cap.answerText.slice(0, 400)}…` : cap.answerText;
			lines.push("", `> ${excerpt.replaceAll("\n", "\n> ")}`, "");
		}
	}

	return lines.join("\n");
}

export function renderReportHtml(input: ReportRenderInput): string {
	const platformHeaders = input.batch.platforms.map((p) => `<th>${escHtml(p)}</th>`).join("");
	const metricRow = (label: string, overallVal: number | null, pick: (m?: VisibilityMetrics) => number | null) =>
		`<tr><td>${escHtml(label)}</td><td class="num"><strong>${fmtPct(overallVal)}</strong></td>${input.batch.platforms
			.map((p) => `<td class="num">${fmtPct(pick(input.platforms[p]))}</td>`)
			.join("")}</tr>`;

	const evidenceItems = input.captures
		.map((cap, idx) => {
			const cites = cap.sources.filter((s) => s.isCitation);
			const citeHtml = cites.length
				? `<div class="cites">${cites
						.map(
							(s) =>
								`<a href="${escHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escHtml(s.title || s.domain)}</a>`,
						)
						.join(" · ")}</div>`
				: "";
			const body = cap.answerText ? `<pre class="answer">${escHtml(cap.answerText)}</pre>` : "";
			return `<article class="ev"><h4>[${idx + 1}] ${escHtml(cap.platform)} · ${escHtml(cap.promptText)}</h4><div class="meta">状态：${escHtml(cap.status)} · 意图：${escHtml(cap.promptIntent)} · 时间：${escHtml(cap.capturedAt)}</div>${citeHtml}${body}</article>`;
		})
		.join("");

	const narrativeSection = input.narrativeMd
		? `<section><h2>已批准报告叙述与建议</h2><pre class="narrative">${escHtml(input.narrativeMd)}</pre></section>`
		: "";

	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escHtml(input.title)}</title>
<style>
:root{color-scheme:light;--ink:#141418;--muted:#5b6472;--line:#e5e7eb;--bg:#ffffff;--soft:#f7f8fa;--accent:#f2581b;}
body{margin:0;padding:32px;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.6;}
main{max-width:980px;margin:0 auto;}
h1{margin:0 0 8px;font-size:24px;}
h2{margin:28px 0 12px;font-size:17px;border-bottom:1px solid var(--line);padding-bottom:6px;}
.meta{color:var(--muted);font-size:12.5px;margin-bottom:6px;}
.notice{background:var(--soft);border-left:3px solid var(--accent);padding:10px 14px;font-size:12.5px;color:var(--muted);margin:14px 0 20px;}
table{width:100%;border-collapse:collapse;font-size:13px;margin:10px 0;}
th,td{border:1px solid var(--line);padding:8px 10px;text-align:left;}
th{background:var(--soft);font-weight:600;}
td.num{text-align:right;font-variant-numeric:tabular-nums;}
.ev{border:1px solid var(--line);border-radius:8px;padding:12px 14px;margin:12px 0;page-break-inside:avoid;}
.ev h4{margin:0 0 6px;font-size:14px;}
.cites{font-size:12px;margin:6px 0;}
.cites a{color:#1d4ed8;text-decoration:none;}
pre.answer,pre.narrative{white-space:pre-wrap;word-break:break-word;background:var(--soft);padding:10px 12px;border-radius:6px;font-family:inherit;font-size:12.5px;margin:8px 0 0;}
@media print{body{padding:0;}}
</style>
</head>
<body>
<main>
<h1>${escHtml(input.title)}</h1>
<div class="meta">品牌：${escHtml(input.project.brandName)} · 官网：${escHtml(input.project.websiteUrl ?? "未设置")} · 批次：${escHtml(input.batch.id)} (${escHtml(input.batch.kind)})</div>
<div class="meta">冻结时间：${escHtml(input.generatedAt)} · SHA-256：<code>${escHtml(input.snapshotHash)}</code></div>
<div class="notice">本报告基于浏览器网页端实测证据（agent_browser）与确定性 V2 指标算法冻结，不代表消费端 App 个性化结果，不单独证明因果效果。</div>
<section>
<h2>核心确定性 V2 指标</h2>
<table>
<thead><tr><th>指标</th><th style="text-align:right">综合（等权）</th>${platformHeaders}</tr></thead>
<tbody>
${metricRow("综合品牌提及率", input.overall.brandMentionRate, (m) => m?.brandMentionRate ?? null)}
${metricRow("综合推荐率", input.overall.recommendationRate, (m) => m?.recommendationRate ?? null)}
${metricRow("明确推荐率", input.overall.explicitRecommendationRate, (m) => m?.explicitRecommendationRate ?? null)}
${metricRow("首位推荐率", input.overall.firstRecommendationRate, (m) => m?.firstRecommendationRate ?? null)}
${metricRow("官网最终引用率", input.overall.citationRate, (m) => m?.citationRate ?? null)}
${metricRow("名单内声量份额", input.overall.monitoredBrandShare, (m) => m?.monitoredBrandShare ?? null)}
</tbody>
</table>
</section>
${narrativeSection}
<section>
<h2>不可变证据索引（共 ${input.captures.length} 条）</h2>
${evidenceItems}
</section>
</main>
</body>
</html>`;
}
