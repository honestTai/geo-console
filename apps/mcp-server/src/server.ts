import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ZodError } from "zod";
import { type GeoApiClient, GeoApiError } from "./client";
import { GEO_MCP_TOOLS } from "./tools-catalog";
import { TOOL_HANDLERS } from "./tools-handlers";

export type JsonRpcRequest = {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: Record<string, unknown>;
};

export type JsonRpcResponse = {
	jsonrpc: "2.0";
	id: string | number | null;
	result?: unknown;
	error?: { code: number; message: string; data?: unknown };
};

const SERVER_INFO = {
	name: "zz-geo-mcp",
	version: "0.1.0",
};

const PROTOCOL_VERSION = "2025-03-26";
const GUIDE_URI = "geo://guide/workflow";

const INITIALIZE_INSTRUCTIONS =
	"ZZ Geo 本地全链路 MCP Server：负责客户建档、范围确认、AI 监测采集、官网审计、诊断整改、知识库与文章/报告及 P4–P6 扩展。Web/桌面端仅作只读 Dashboard 与人工审批台；请严格按 projectId 隔离客户，严禁伪造数据或绕过高风险门禁。";

async function readGuideResource(): Promise<string> {
	const here = dirname(fileURLToPath(import.meta.url));
	return readFile(resolve(here, "../SKILL.md"), "utf8");
}

function formatToolError(error: unknown): string {
	if (error instanceof GeoApiError) {
		const req = error.requestId ? ` (requestId: ${error.requestId})` : "";
		return `GEO API 错误 [${error.status}]: ${error.message}${req}`;
	}
	if (error instanceof ZodError) {
		return `参数校验失败: ${error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`;
	}
	return error instanceof Error ? error.message : String(error);
}

async function handleToolCall(client: GeoApiClient, params: Record<string, unknown>): Promise<unknown> {
	const name = typeof params.name === "string" ? params.name : "";
	const rawArgs = params.arguments;
	const args =
		rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
	const handler = TOOL_HANDLERS[name];
	if (!handler) {
		return {
			isError: true,
			content: [{ type: "text", text: `未知工具：${name || "(empty)"}。请先调用 tools/list 查看可用工具。` }],
		};
	}
	try {
		const result = await handler(client, args);
		return {
			content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
		};
	} catch (error) {
		return {
			isError: true,
			content: [{ type: "text", text: formatToolError(error) }],
		};
	}
}

export async function handleJsonRpcMessage(
	message: JsonRpcRequest,
	client: GeoApiClient,
): Promise<JsonRpcResponse | null> {
	// Notifications omit `id` and expect no reply.
	if (message.id === undefined) return null;
	const id = message.id ?? null;

	switch (message.method) {
		case "ping":
			return { jsonrpc: "2.0", id, result: {} };
		case "initialize":
			return {
				jsonrpc: "2.0",
				id,
				result: {
					protocolVersion: PROTOCOL_VERSION,
					serverInfo: SERVER_INFO,
					capabilities: { tools: {}, resources: {} },
					instructions: INITIALIZE_INSTRUCTIONS,
				},
			};
		case "tools/list":
			return {
				jsonrpc: "2.0",
				id,
				result: { tools: GEO_MCP_TOOLS },
			};
		case "tools/call":
			return {
				jsonrpc: "2.0",
				id,
				result: await handleToolCall(client, message.params ?? {}),
			};
		case "resources/list":
			return {
				jsonrpc: "2.0",
				id,
				result: {
					resources: [
						{
							uri: GUIDE_URI,
							name: "ZZ Geo MCP Workflow Guide",
							description: "全链路 MCP 工具操作手册、客户隔离规则与人工审批红线",
							mimeType: "text/markdown",
						},
					],
				},
			};
		case "resources/read": {
			const uri = typeof message.params?.uri === "string" ? message.params.uri : "";
			if (uri !== GUIDE_URI) {
				return { jsonrpc: "2.0", id, error: { code: -32602, message: `未知资源 URI: ${uri}` } };
			}
			return {
				jsonrpc: "2.0",
				id,
				result: {
					contents: [{ uri: GUIDE_URI, mimeType: "text/markdown", text: await readGuideResource() }],
				},
			};
		}
		default:
			return {
				jsonrpc: "2.0",
				id,
				error: { code: -32601, message: `Method not found: ${String(message.method ?? "")}` },
			};
	}
}
