import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { guide, guideVersion } from "./public-guide-data.mjs";

const require = createRequire(resolve("apps/worker/package.json"));
const { load } = require("cheerio");
const origin = "https://www.honesttai.com";
const repository = "https://github.com/honestTai/geo-console";
const pages = [
	{
		file: "index.html",
		path: "/",
		title: "ZZ Geo | 零 Key 纯 MCP 开源 AI 搜索监测与 GEO 证据工作台",
		description:
			"无需第三方 API Key，通过 46 个标准 MCP 工具让本地 Agent 驱动 9 大 AI 网页平台实测留证、官网体检、V2 指标、知识库 Vault 与冻结复测报告；可选接入 5 家云端联网 API。AGPL-3.0 完整开源。",
		markdown: "/index.md",
		type: "WebPage",
	},
	{
		file: "help/index.html",
		path: "/help/",
		title: "ZZ Geo 帮助中心与操作手册",
		description:
			"ZZ Geo v0.2.0 完整操作手册：涵盖 46 工具纯 MCP 零 Key 接入、9 大 AI 网页平台浏览器批次与跨客户租约、可选 5 家云端 API、证据与官网审计、审批中心、知识库 Vault 与复测报告交付。",
		markdown: "/help/index.md",
		type: "TechArticle",
	},
	{
		file: "licensing.html",
		path: "/licensing.html",
		title: "完整开源与技术服务 | ZZ Geo",
		description: "ZZ Geo 使用 AGPL-3.0-only，允许依协议商用。了解源码获取、第三方许可及可选技术服务。",
		markdown: null,
		type: "WebPage",
	},
];

export async function buildDiscovery() {
	for (const page of pages) {
		const file = resolve("landing", page.file);
		const $ = load(await readFile(file, "utf8"));
		$("title").text(page.title);
		$(
			'meta[name="description"],meta[property^="og:"],meta[name^="twitter:"],link[rel="canonical"],link[rel="describedby"],link[rel="alternate"][type="text/markdown"],script[data-discovery]',
		).remove();
		const meta = (attributes) => $("<meta>").attr(attributes).appendTo("head");
		meta({ name: "description", content: page.description });
		for (const [property, content] of Object.entries({
			"og:title": page.title,
			"og:description": page.description,
			"og:type": page.type === "TechArticle" ? "article" : "website",
			"og:url": origin + page.path,
			"og:site_name": "ZZ Geo",
			"og:locale": "zh_CN",
			"og:image": origin + "/help/assets/current/overview.jpg",
			"og:image:alt": "ZZ Geo 项目总览看板（HRouter 公开实测界面）",
		}))
			meta({ property, content });
		meta({ name: "twitter:card", content: "summary_large_image" });
		$("<link>").attr({ rel: "canonical", href: origin + page.path }).appendTo("head");
		$("<link>").attr({ rel: "describedby", href: "/llms.txt", type: "text/plain" }).appendTo("head");
		if (page.markdown) $("<link>").attr({ rel: "alternate", href: page.markdown, type: "text/markdown" }).appendTo("head");
		const graph = [
			{ "@type": "WebSite", "@id": origin + "/#website", name: "ZZ Geo", url: origin + "/", inLanguage: "zh-CN" },
			{
				"@type": page.type,
				"@id": origin + page.path + "#page",
				name: page.title,
				description: page.description,
				url: origin + page.path,
				inLanguage: "zh-CN",
				isPartOf: { "@id": origin + "/#website" },
			},
		];
		if (page.path === "/")
			graph.push({
				"@type": "SoftwareSourceCode",
				name: "ZZ Geo",
				description: page.description,
				codeRepository: repository,
				programmingLanguage: "TypeScript",
				license: "https://www.gnu.org/licenses/agpl-3.0.html",
				url: origin + "/",
				runtimePlatform: "Node.js 24",
			});
		$("<script>")
			.attr({ type: "application/ld+json", "data-discovery": "true" })
			.text(JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replaceAll("<", "\\u003c"))
			.appendTo("head");
		await writeFile(file, $.html());
	}
	// Index only canonical public HTML pages. Do not publish guessed dates or fragment URLs.
	const sitemap = load('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>', {
		xml: true,
	});
	for (const page of pages) sitemap("urlset").append(sitemap("<url/>").append(sitemap("<loc/>").text(origin + page.path)));
	await writeFile("landing/sitemap.xml", sitemap.xml() + "\n");
	await writeFile(
		"landing/robots.txt",
		`User-agent: *\nDisallow: /\nAllow: /$\nAllow: /help/\nAllow: /licensing.html$\nAllow: /assets/\nAllow: /site.css$\nAllow: /index.md$\nAllow: /llms.txt$\nAllow: /llms-full.txt$\nAllow: /sitemap.xml\n\nSitemap: ${origin}/sitemap.xml\n`,
	);
	const summary = `# ZZ Geo v0.2.0\n\n> ZZ Geo 是采用 AGPL-3.0-only 的开源 AI 搜索监测、内容运营与多 Agent 协作工作台，采用「纯 MCP 零 Key 优先 + 浏览器子智能体实测 + 极简只读 Dashboard 人工审批」架构。\n\n项目涵盖两大协同体系：\n1. **纯 MCP 零 Key 优先与核心 GEO 证据闭环（46 工具）**：本地 stdio MCP（apps/mcp-server）直接供 Claude Code / Cursor / Codex / Antigravity 调用，无需任何第三方 API Key 即可发起 9 大 AI 网页平台（ChatGPT / 腾讯元宝 / DeepSeek / Kimi / 豆包 / 通义千问 / Perplexity / Claude / Gemini）的正式浏览器批次（agent-browser.v1），由服务端 browser_platform_policies 协调多客户并行时的单平台并发/冷却/日上限与空白会话隔离；支持原文片段校验的零 Key V2 语义打分（mcp_agent）、官网浏览器体检、规则/深度诊断、双轨整改验收、同配置配对复测与 HTML/PDF/Word 冻结报告交付。云端 5 大联网搜索 API（DeepSeek、Kimi、豆包火山方舟、通义千问 DashScope、元宝搜索源 + 混元合成）与 HRouter 降级为可选高级配置，与浏览器批次严格互斥不混比。\n2. **单管理员客户隔离与多 Agent 协作平台（P1–P6）**：移除多租户与重型 RBAC 成员管理，保留单工作区管理员 + 按客户 project_id 严格隔离的 2 空间 10 视图只读 Dashboard；高风险门禁、Vault 对外事实、Agent 草稿与对外评论一律收敛至「审批中心」人工批准，MCP 严禁自批。内置 ACP / cli-exec 本地 Runner（T2 隔离）、Obsidian 式三层知识库 Vault（0444 只读本地镜像）、读者评论闭环与发布后自动复测。\n\n浏览器网页端采样与云端 API 采样分属不同冻结口径，均不等同于手机 App 回答。登录墙、验证码与失败状态如实记录，绝不绕过验证码或用合成数据补齐；同配置复测仅反映相同条件下的配对观测变化，不单独证明因果效果，不保证排名、收录或收益。\n\n官网 Demo 使用浏览器内存中的模拟记录，不连接业务 API。帮助截图来自 ZZ Geo v0.2.0 运行 HRouter（https://hrouter.net/）公开实测数据的真实界面。官方体验账号通过 honest.tai@outlook.com 私下申请，不开放自助注册。\n\n可按 AGPL-3.0 商用，修改、分发及网络服务须遵守适用条款。服务器与可选云端供应商调用费用由使用者承担。部署、培训、维护和定制是可选服务。\n\nHRouter（https://hrouter.net/）是本项目赞助商与公开实测标的。\n`;
	await writeFile(
		"landing/index.md",
		summary +
			`\n## 项目入口\n\n- [完整源码](${repository})\n- [操作手册（${guide.length} 章 · ${guideVersion}）](${origin}/help/index.md)\n- [Docker 一键启动](${repository}/blob/main/docs/docker-quickstart.md)\n- [多 Agent 协作平台架构](${repository}/blob/main/docs/multi-agent-platform-design.md)\n- [许可证](${origin}/LICENSE.txt)\n`,
	);
	const manual =
		`# ZZ Geo 操作手册\n\n版本：${guideVersion}（共 ${guide.length} 章）。以下说明与公开帮助网页及 PDF 手册来自同一份内容源。\n\n` +
		guide
			.map(
				(item, index) =>
					`## ${index + 1}. ${item.title}\n\n分组：${item.group}\n\n${item.intro}\n\n${item.steps.map((step, stepIndex) => `${stepIndex + 1}. ${step}`).join("\n")}\n\n完成后：${item.result}\n\n注意：${item.note}\n`,
			)
			.join("\n");
	await writeFile("landing/help/index.md", manual);
	await writeFile("landing/llms-full.txt", summary + "\n" + manual);
	await writeFile(
		"landing/llms.txt",
		`# ZZ Geo\n\n> 零 Key 纯 MCP 开源 AI 搜索监测、内容运营与多 Agent 协作工作台（v0.2.0），AGPL-3.0-only，支持本机零 Key 启动、Docker 自部署、桌面客户端运行与依协议商用。\n\n支持 46 个标准 stdio MCP 工具与 9 大 AI 网页平台浏览器正式批次（agent-browser.v1），并保留 5 家云端联网 API 作为可选高级配置；两种采样口径严格互斥，均不等同于手机 App 回答。元宝云端渠道为“元宝搜索源 + 混元合成”。官网 Demo 是隔离模拟环境；不保证排名、收录或收益，不宣称因果。\n\n## 产品与使用\n\n- [产品说明](${origin}/index.md): v0.2.0 纯 MCP 零 Key 架构、跨客户平台并发租约、使用成本、许可和体验申请。\n- [操作手册](${origin}/help/index.md): 共 ${guide.length} 章，覆盖零 Key MCP 接入、浏览器/云端采样、证据、审计、审批中心、Vault 与报告全流程。\n- [v0.2.0 发布说明](${repository}/blob/main/docs/releases/v0.2.0.md): 核心升级与 HRouter 首轮公开零 Key 实测案例。\n- [Docker 一键启动](${repository}/blob/main/docs/docker-quickstart.md): 环境要求、随机密钥、启动与停止。\n- [多 Agent 平台设计](${repository}/blob/main/docs/multi-agent-platform-design.md): ACP / MCP 网关、本地 Runner、Vault、评论与自动复测闭环。\n- [完整说明](${origin}/llms-full.txt): 产品和操作手册的合并文本。\n\n## 源码与许可\n\n- [GitHub 仓库](${repository}): 全部业务源码、MCP Server、构建与部署文件。\n- [AGPL-3.0 全文](${origin}/LICENSE.txt): 使用、修改、分发及网络服务义务。\n- [指标口径](${repository}/blob/main/docs/visibility-measurement-v2.md): V2 分母、汇总与比较边界。\n\n## Optional\n\n- [赞助商与实测标的 HRouter](https://hrouter.net/): AI 编程模型按量计费 API 路由网关。\n`,
	);
	console.log("Built robots, sitemap, llms.txt/full text, public Markdown and structured metadata.");
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await buildDiscovery();
