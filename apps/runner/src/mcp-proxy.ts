import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type McpToolSchemaItem = {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
};

export type LocalMcpProxy = {
	url: string;
	localSecret: string;
	updateRunToken(nextToken: string): void;
	close(): Promise<void>;
};

type JsonRpcRequest = {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: Record<string, unknown>;
};

const DEFAULT_TOOLS: readonly McpToolSchemaItem[] = [
	{
		name: "read_task_context",
		description: "读取当前任务的冻结输入快照与客户标识（只读）",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
	},
];

async function readBody(req: IncomingMessage, maxBytes = 256 * 1024): Promise<string> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.length;
		if (total > maxBytes) throw new Error("mcp_payload_too_large");
		chunks.push(buf);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function sendRpc(res: ServerResponse, status: number, body: Record<string, unknown>): void {
	const text = JSON.stringify(body);
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"content-length": Buffer.byteLength(text),
		"cache-control": "no-store",
	});
	res.end(text);
}

/**
 * Starts a loopback-only (`127.0.0.1`) MCP HTTP proxy for a single Task Run.
 * Holds the server-issued short-lived `runToken` in memory so child CLI/ACP Agents never see
 * the Runner device token or server credentials.
 */
export async function startLocalMcpProxy(options: {
	apiBaseUrl: string;
	initialRunToken: string;
	allowedTools?: readonly string[];
	toolSchemas?: readonly McpToolSchemaItem[];
	maxToolCalls?: number;
	maxPayloadBytes?: number;
	fetchImpl?: typeof fetch;
}): Promise<LocalMcpProxy> {
	let currentRunToken = options.initialRunToken;
	let completedCalls = 0;
	const localSecret = randomBytes(24).toString("base64url");
	const schemas = options.toolSchemas?.length ? options.toolSchemas : DEFAULT_TOOLS;
	const allowed = new Set(options.allowedTools ?? schemas.map((item) => item.name));
	const maxCalls = options.maxToolCalls ?? 64;
	const maxBytes = options.maxPayloadBytes ?? 256 * 1024;
	const fetchFn = options.fetchImpl ?? fetch;
	const base = options.apiBaseUrl.replace(/\/+$/, "");

	// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Single JSON-RPC 2.0 MCP boundary handles auth, initialize, tools/list and forwarded tools/call.
	const server = createServer(async (req, res) => {
		if (req.method !== "POST" || req.url !== "/mcp") {
			sendRpc(res, 404, { jsonrpc: "2.0", id: null, error: { code: -32601, message: "Not found" } });
			return;
		}
		if (req.headers["x-geo-mcp-secret"] !== localSecret) {
			sendRpc(res, 401, { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized local client" } });
			return;
		}

		let rpc: JsonRpcRequest;
		try {
			rpc = JSON.parse(await readBody(req, maxBytes)) as JsonRpcRequest;
		} catch (error) {
			const tooLarge = error instanceof Error && error.message === "mcp_payload_too_large";
			sendRpc(res, tooLarge ? 413 : 400, {
				jsonrpc: "2.0",
				id: null,
				error: { code: tooLarge ? -32003 : -32700, message: tooLarge ? "Payload exceeds budget" : "Invalid JSON" },
			});
			return;
		}

		const id = rpc.id ?? null;
		if (rpc.method === "initialize") {
			sendRpc(res, 200, {
				jsonrpc: "2.0",
				id,
				result: {
					protocolVersion: "2025-03-26",
					serverInfo: { name: "geo_platform", version: "0.2.0" },
					capabilities: { tools: {} },
				},
			});
			return;
		}

		if (rpc.method === "tools/list") {
			sendRpc(res, 200, {
				jsonrpc: "2.0",
				id,
				result: {
					tools: schemas.filter((tool) => allowed.has(tool.name)),
				},
			});
			return;
		}

		if (rpc.method === "tools/call") {
			const toolName = typeof rpc.params?.name === "string" ? rpc.params.name : "";
			const toolArgs =
				rpc.params?.arguments && typeof rpc.params.arguments === "object" && !Array.isArray(rpc.params.arguments)
					? (rpc.params.arguments as Record<string, unknown>)
					: {};
			const explicitCallId =
				typeof rpc.params?.toolCallId === "string" && rpc.params.toolCallId.trim()
					? rpc.params.toolCallId.trim()
					: id !== null
						? `rpc-${String(id)}-${toolName}`
						: randomUUID();

			if (!toolName || !allowed.has(toolName)) {
				sendRpc(res, 403, {
					jsonrpc: "2.0",
					id,
					error: { code: -32602, message: `Tool not permitted: ${toolName || "unknown"}` },
				});
				return;
			}
			if (completedCalls >= maxCalls) {
				sendRpc(res, 429, {
					jsonrpc: "2.0",
					id,
					error: { code: -32004, message: `Tool call limit exceeded (${maxCalls})` },
				});
				return;
			}

			try {
				const upstream = await fetchFn(`${base}/api/runner/v1/mcp/call`, {
					method: "POST",
					headers: {
						authorization: `Bearer ${currentRunToken}`,
						"content-type": "application/json",
					},
					body: JSON.stringify({ toolCallId: explicitCallId, tool: toolName, arguments: toolArgs }),
				});
				const payload = (await upstream.json().catch(() => ({}))) as {
					result?: unknown;
					replayed?: boolean;
					error?: string;
				};
				if (!upstream.ok) {
					sendRpc(res, upstream.status, {
						jsonrpc: "2.0",
						id,
						error: { code: -32000, message: payload.error ?? `Upstream HTTP ${upstream.status}` },
					});
					return;
				}
				if (!payload.replayed) completedCalls += 1;
				sendRpc(res, 200, {
					jsonrpc: "2.0",
					id,
					result: {
						content: [{ type: "text", text: JSON.stringify(payload.result ?? null) }],
						structuredContent: payload.result ?? null,
					},
				});
				return;
			} catch (error) {
				sendRpc(res, 502, {
					jsonrpc: "2.0",
					id,
					error: { code: -32002, message: error instanceof Error ? error.message : "Upstream gateway unreachable" },
				});
				return;
			}
		}

		sendRpc(res, 400, {
			jsonrpc: "2.0",
			id,
			error: { code: -32601, message: `Unsupported method: ${String(rpc.method ?? "")}` },
		});
	});

	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", reject);
			resolve();
		});
	});

	const { port } = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${port}/mcp`,
		localSecret,
		updateRunToken(nextToken: string) {
			if (nextToken) currentRunToken = nextToken;
		},
		close() {
			return new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}
