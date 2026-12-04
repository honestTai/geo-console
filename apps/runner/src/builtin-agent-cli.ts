#!/usr/bin/env node

/**
 * Built-in minimal self-developed CLI Agent for slice P1c.
 * Runs in an isolated working directory without server credentials or external LLM SDKs;
 * accesses task context exclusively through the Runner's local loopback MCP proxy.
 */

type RpcResponse<T> = {
	result?: T;
	error?: { code: number; message: string };
};

async function callMcp<T>(
	proxyUrl: string,
	localSecret: string,
	method: string,
	params: Record<string, unknown> = {},
): Promise<T> {
	const response = await fetch(proxyUrl, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"x-geo-mcp-secret": localSecret,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
	const payload = (await response.json()) as RpcResponse<T>;
	if (!response.ok || payload.error) {
		throw new Error(payload.error?.message ?? `MCP HTTP ${response.status}`);
	}
	return payload.result as T;
}

async function main(): Promise<void> {
	const proxyUrl = process.env.GEO_MCP_PROXY_URL?.trim();
	const localSecret = process.env.GEO_MCP_LOCAL_SECRET?.trim();
	if (!proxyUrl || !localSecret) {
		throw new Error("missing_local_mcp_proxy_env");
	}

	await callMcp(proxyUrl, localSecret, "initialize", {
		clientInfo: { name: "geo-builtin-minimal-agent", version: "0.1.0" },
	});
	const listed = await callMcp<{ tools: Array<{ name: string }> }>(proxyUrl, localSecret, "tools/list");
	if (!listed.tools.some((tool) => tool.name === "read_task_context")) {
		throw new Error("read_task_context_tool_unavailable");
	}

	const toolResult = await callMcp<{
		structuredContent?: {
			taskId: string;
			runId: string;
			capability: string;
			skill: string | null;
			project: { id: string; name: string | null; domain: string | null } | null;
			input: Record<string, unknown>;
		};
	}>(proxyUrl, localSecret, "tools/call", {
		name: "read_task_context",
		arguments: {},
	});

	const ctx = toolResult.structuredContent;
	if (!ctx) throw new Error("empty_task_context");

	const summaryText = typeof ctx.input?.summary === "string" ? ctx.input.summary : "";
	const envelope = {
		output: {
			agent: "geo-builtin-minimal-agent",
			taskId: ctx.taskId,
			runId: ctx.runId,
			capability: ctx.capability,
			skill: ctx.skill,
			projectId: ctx.project?.id ?? null,
			acknowledgedSummary: summaryText,
			handledAt: new Date().toISOString(),
		},
		// Built-in minimal agent performs deterministic local processing with no external model billing.
		reportedUsage: null,
	};
	process.stdout.write(`${JSON.stringify(envelope)}\n`);
}

main().catch((error) => {
	process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 1;
});
