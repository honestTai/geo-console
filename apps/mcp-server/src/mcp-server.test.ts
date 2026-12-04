import { describe, expect, it, vi } from "vitest";
import { GeoApiClient } from "./client";
import { handleJsonRpcMessage } from "./server";
import { GEO_MCP_TOOLS } from "./tools-catalog";
import { TOOL_HANDLERS } from "./tools-handlers";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json", ...headers },
	});
}

describe("@geo/mcp-server", () => {
	it("catalog and handlers stay 1:1 and exclude high-risk self-approval actions", () => {
		const catalogNames = GEO_MCP_TOOLS.map((t) => t.name).sort();
		const handlerNames = Object.keys(TOOL_HANDLERS).sort();
		expect(catalogNames).toEqual(handlerNames);
		expect(catalogNames.length).toBeGreaterThanOrEqual(45);

		// Safety invariant: MCP must never expose gate/draft/comment self-approval tools.
		for (const name of catalogNames) {
			expect(name).not.toMatch(/approve|decide_gate/i);
		}
	});

	it("handles initialize, ping, notifications, resources/list, resources/read and tools/list", async () => {
		const client = new GeoApiClient({ apiUrl: "http://127.0.0.1:3010", fetchImpl: vi.fn() });

		expect(await handleJsonRpcMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, client)).toBeNull();
		expect(await handleJsonRpcMessage({ jsonrpc: "2.0", id: 1, method: "ping" }, client)).toEqual({
			jsonrpc: "2.0",
			id: 1,
			result: {},
		});

		const init = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 2, method: "initialize" }, client);
		expect(init?.result).toMatchObject({
			protocolVersion: "2025-03-26",
			serverInfo: { name: "zz-geo-mcp" },
		});

		const list = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" }, client);
		expect((list?.result as { tools?: unknown[] } | undefined)?.tools).toHaveLength(GEO_MCP_TOOLS.length);

		const resources = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 4, method: "resources/list" }, client);
		expect((resources?.result as { resources?: Array<{ uri: string }> } | undefined)?.resources?.[0]?.uri).toBe(
			"geo://guide/workflow",
		);

		const guide = await handleJsonRpcMessage(
			{ jsonrpc: "2.0", id: 5, method: "resources/read", params: { uri: "geo://guide/workflow" } },
			client,
		);
		const text = (guide?.result as { contents?: Array<{ text: string }> } | undefined)?.contents?.[0]?.text ?? "";
		expect(text).toContain("zz-geo-mcp");
		expect(text).toContain("证据不可变");
	});

	it("dispatches core workflow, P4-P6 and pending approval tools with Bearer token auth", async () => {
		const calls: Array<{ method: string; url: string; auth: string | null; body: unknown }> = [];
		const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			const headers = new Headers(init?.headers);
			const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ method: init?.method ?? "GET", url, auth: headers.get("authorization"), body });
			return jsonResponse({ ok: true, url });
		});

		const client = new GeoApiClient({
			apiUrl: "http://127.0.0.1:3010",
			apiToken: "test-static-token-12345678",
			fetchImpl: fetchMock as unknown as typeof fetch,
		});

		const call = async (name: string, args: Record<string, unknown> = {}) => {
			const res = await handleJsonRpcMessage(
				{ jsonrpc: "2.0", id: name, method: "tools/call", params: { name, arguments: args } },
				client,
			);
			const payload = res?.result as { isError?: boolean; content: Array<{ text: string }> };
			expect(payload.isError).toBeUndefined();
			return JSON.parse(payload.content[0].text);
		};

		await call("geo_system_health");
		await call("geo_create_project", { name: "Acme", region: "CN", language: "zh-CN" });
		await call("geo_create_capture_batch", {
			projectId: "p1",
			kind: "quick_audit",
			captureMode: "agent_browser",
			platforms: ["deepseek_web"],
		});
		await call("geo_browser_platforms", { action: "list" });
		await call("geo_browser_platforms", {
			action: "configure",
			platform: "deepseek_web",
			maxConcurrency: 1,
			minIntervalSeconds: 10,
		});
		await call("geo_claim_browser_capture", { projectId: "p1", workerId: "w1" });
		await call("geo_release_browser_capture", { jobId: "j1", workerId: "w1" });
		await call("geo_submit_batch_capture", {
			batchId: "b1",
			jobId: "j1",
			status: "complete",
			answerText: "测试回答",
			domSummaryHash: "hash-1",
		});
		await call("geo_submit_semantic_judgments", {
			batchId: "b1",
			observations: [
				{
					captureId: "c1",
					observation: { answerIntent: "informational", hasExplicitRecommendationList: false, brandSignals: [] },
				},
			],
		});
		await call("geo_submit_agent_draft", {
			projectId: "p1",
			purpose: "diagnosis",
			batchId: "b1",
			evidenceIds: ["c1"],
			draft: { summary: "ok", findings: [] },
		});
		await call("geo_submit_website_audit", {
			projectId: "p1",
			requestedUrl: "https://example.com",
			checks: [{ id: "title", label: "标题", status: "pass", detail: "正常" }],
		});
		await call("geo_browser_capture", {
			action: "submit",
			projectId: "p1",
			platform: "deepseek_web",
			queryText: "测试问题",
			status: "failed",
			failureCode: "captcha_required",
			domSummaryHash: "abc123",
			dryRun: true,
		});
		await call("geo_comment_workflow", {
			action: "submit_draft",
			threadId: "t1",
			replyMarkdown: "基于公开文档说明。",
			citationRefs: ["rev-1"],
		});
		await call("geo_verification_workflow", {
			action: "trigger",
			publicationOrderId: "pub-1",
			dryRun: true,
		});
		await call("geo_upsert_customer_knowledge", {
			projectId: "p1",
			title: "产品规格",
			kind: "product",
			content: "实测支持多模型路由。",
			sourceNote: "官网公开文档核验",
			sourceUrl: "https://example.com/docs",
		});
		await call("geo_search_and_upsert_vault", {
			action: "create",
			projectId: "p1",
			layer: "wiki",
			noteType: "product",
			slug: "products/example",
			title: "公开产品事实",
			contentMarkdown: "按量计费。",
			sources: [{ kind: "url", url: "https://example.com", note: "官网" }],
			links: ["raw/example"],
			tags: ["pricing"],
			usableForPublic: true,
		});
		const approvals = await call("geo_list_pending_approvals", { projectId: "p1" });
		expect(approvals.notice).toContain("Dashboard");

		expect(calls.every((c) => c.auth === "Bearer test-static-token-12345678")).toBe(true);
		expect(calls.some((c) => c.url.endsWith("/api/projects") && c.method === "POST")).toBe(true);
		expect(calls.some((c) => c.url.endsWith("/api/agent-platform/browser-captures") && c.method === "POST")).toBe(true);
		expect(calls.some((c) => c.url.endsWith("/api/agent-platform/comments/threads/t1/drafts"))).toBe(true);
		expect(
			calls.some(
				(c) =>
					c.url.endsWith("/api/projects/p1/knowledge-assets") &&
					(c.body as Record<string, unknown>)?.kind === "product" &&
					(c.body as Record<string, unknown>)?.sourceNote === "官网公开文档核验",
			),
		).toBe(true);
		expect(
			calls.some(
				(c) =>
					c.url.endsWith("/api/agent-platform/vault/notes") &&
					Array.isArray((c.body as Record<string, unknown>)?.sources) &&
					Array.isArray((c.body as Record<string, unknown>)?.links) &&
					(c.body as Record<string, unknown>)?.usableForPublic === true,
			),
		).toBe(true);
	});

	it("auto-authenticates with admin email/password on 401 and formats errors cleanly", async () => {
		let loggedIn = false;
		const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			if (url.endsWith("/api/auth/login")) {
				loggedIn = true;
				return jsonResponse({ sessionToken: "mcp-session-xyz" });
			}
			const headers = new Headers(init?.headers);
			if (headers.get("authorization") !== "Bearer mcp-session-xyz") {
				return jsonResponse({ error: "请先登录" }, 401, { "x-request-id": "req-401" });
			}
			return jsonResponse({ items: [], total: 0 });
		});

		const client = new GeoApiClient({
			apiUrl: "http://127.0.0.1:3010",
			adminEmail: "admin@geo.local",
			adminPassword: "strong-password-1234",
			fetchImpl: fetchMock as unknown as typeof fetch,
		});

		const res = await handleJsonRpcMessage(
			{ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "geo_list_projects", arguments: {} } },
			client,
		);
		expect(loggedIn).toBe(true);
		const payload = res?.result as { isError?: boolean; content: Array<{ text: string }> };
		expect(payload.isError).toBeUndefined();
		expect(JSON.parse(payload.content[0].text)).toEqual({ items: [], total: 0 });

		// Missing required arg returns clean isError message instead of throwing.
		const bad = await handleJsonRpcMessage(
			{ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "geo_get_project", arguments: {} } },
			client,
		);
		const badPayload = bad?.result as { isError?: boolean; content: Array<{ text: string }> };
		expect(badPayload.isError).toBe(true);
		expect(badPayload.content[0].text).toContain("参数校验失败");
	});
});
