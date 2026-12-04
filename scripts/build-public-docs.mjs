import { writeFile } from "node:fs/promises";
import { buildDiscovery } from "./build-discovery.mjs";
import { guide, guideVersion } from "./public-guide-data.mjs";

const escape = (text) =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

let lastGroup = "";
const links = guide
	.map((item) => {
		const heading = item.group !== lastGroup ? `<p class="toc-group">${escape(item.group)}</p>` : "";
		lastGroup = item.group;
		return `${heading}<a href="#${item.id}">${escape(item.title)}</a>`;
	})
	.join("\n");

const sections = guide
	.map(
		(item, index) => `<section class="help-section" id="${item.id}">
  <div class="chapter"><span>${String(index + 1).padStart(2, "0")} / ${escape(item.group)}</span><h2>${escape(item.title)}</h2><p>${escape(item.intro)}</p></div>
  ${item.image ? `<figure class="screenshot"><a href="assets/current/${item.image}.jpg" target="_blank" rel="noopener" aria-label="查看${escape(item.title)}截图原图"><img src="assets/current/${item.image}.jpg" width="1440" height="1000" alt="${escape(item.title)}实际界面（HRouter 公开实测案例）" loading="lazy"></a><figcaption>${escape(item.title)} · 实际界面 / ${guideVersion} / HRouter 公开实测，保留真实空状态</figcaption></figure>` : ""}
  <h3>操作步骤</h3><ol>${item.steps.map((step) => `<li>${escape(step)}</li>`).join("")}</ol>
  <div class="expected"><strong>完成后</strong><p>${escape(item.result)}</p></div><p class="notice"><strong>注意：</strong>${escape(item.note)}</p>
</section>`,
	)
	.join("\n");

const screenshotCount = guide.filter((item) => item.image).length;
const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#f5f7fa"><title>ZZ Geo 帮助中心与操作手册</title><meta name="description" content="ZZ Geo v0.2.0 完整操作手册：涵盖纯 MCP 零 Key 优先（46 工具）、9 大 AI 网页平台浏览器批次与跨客户租约、可选 5 家云端联网 API、证据与官网审计、审批中心、结构化知识库 Vault 与复测报告交付。"><link rel="icon" href="../assets/brand.svg"><link rel="stylesheet" href="styles.css"><script src="app.js" defer></script></head>
<body><a class="skip-link" href="#manual">跳到正文</a><header class="help-topbar"><a class="help-brand" href="../index.html"><img src="../assets/brand.svg" width="30" height="30" alt=""><strong>ZZ Geo</strong><span>帮助中心</span></a><label class="help-search"><span class="sr-only">搜索操作手册</span><input id="helpSearch" type="search" placeholder="搜索操作、MCP、页面或 Vault" autocomplete="off"></label><div class="top-actions"><button type="button" id="printManual" title="打印完整手册">打印</button><a href="ZZ-Geo-操作手册.pdf" download>下载 PDF</a><a class="trial-link" href="mailto:honest.tai@outlook.com?subject=ZZ%20Geo%20申请体验账号">申请体验</a></div></header>
<div class="help-layout"><aside class="help-sidebar"><p class="toc-title">操作手册 <span>${guideVersion}</span></p><nav aria-label="章节目录">${links}</nav><a class="toc-home" href="../index.html">返回官网 ↗</a></aside><main class="help-main" id="manual"><div class="manual-intro"><p class="eyebrow">ZZ GEO v0.2.0 / PRODUCT GUIDE</p><h1>零 Key 纯 MCP，<br>从实测留证到闭环交付。</h1><p>覆盖 46 工具本地 MCP 接入、9 大 AI 网页平台浏览器子智能体采样、可选 5 家云端 API、官网审计、审批中心、知识库 Vault 与冻结复测报告。<br>每一章都明确操作前提、步骤、预期结果与安全红线。</p><div class="manual-meta"><span>完整开源 · AGPL-3.0</span><span>${guide.length} 章 · ${screenshotCount} 张实景图 · ${guideVersion}</span></div><p class="intro-note">截图来自 ZZ Geo v0.2.0 运行 HRouter（hrouter.net）公开实测数据的真实界面。空状态与受阻记录如实保留，不是功能缺失。</p></div><label class="mobile-toc">跳转章节 <select id="mobileTocSelect">${guide.map((item) => `<option value="${item.id}">${escape(item.title)}</option>`).join("")}</select></label><div id="searchEmpty" class="search-empty" role="status">没有匹配的章节，请更换搜索词。</div>${sections}<footer class="page-footer">ZZ Geo · 完整开源 / 技术服务与体验申请：honest.tai@outlook.com<br>项目采用 AGPL-3.0；第三方组件保留原有许可。</footer></main></div></body></html>`;

await writeFile("landing/help/index.html", html);

const markdown =
	`# ZZ Geo 操作手册\n\n> 版本：v0.2.0（${guideVersion}）· 共 ${guide.length} 章、${screenshotCount} 张真实界面截图（含 HRouter 公开实测案例，保留真实空状态）。\n>\n> 本文档与在线帮助中心（\`landing/help/index.html\`）及 A4 PDF 手册（\`landing/help/ZZ-Geo-操作手册.pdf\`）由同一内容源 [\`scripts/public-guide-data.mjs\`](../scripts/public-guide-data.mjs) 生成。官方体验账号请邮件联系 \`honest.tai@outlook.com\`。\n\n## 目录\n\n` +
	guide.map((item, index) => `${index + 1}. [${item.title}](#${index + 1}-${item.id})（${item.group}）`).join("\n") +
	"\n\n---\n\n" +
	guide
		.map(
			(item, index) =>
				`<a id="${index + 1}-${item.id}"></a>\n\n## ${index + 1}. ${item.title}\n\n**分组**：${item.group}\n\n${item.intro}\n\n${item.image ? `![${item.title}](../landing/help/assets/current/${item.image}.jpg)\n\n` : ""}### 操作步骤\n\n${item.steps.map((step, stepIndex) => `${stepIndex + 1}. ${step}`).join("\n")}\n\n**完成后**：${item.result}\n\n> **注意**：${item.note}\n`,
		)
		.join("\n");

await writeFile("docs/user-guide.md", markdown);
console.log(`Built ${guide.length} help chapters and ${screenshotCount} screenshot references.`);
await buildDiscovery();
