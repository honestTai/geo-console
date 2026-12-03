#!/usr/bin/env node
import { createInterface } from "node:readline";

/**
 * Standard MCP JSON-RPC 2.0 stdio bridge for ACP (`session/new` `mcpServers`) and `cli-exec` (`--mcp-config`).
 * Forwards `tools/list` and `tools/call` to the Runner's loopback HTTP MCP proxy (`127.0.0.1`)
 * so external CLI/ACP Agents never receive Runner device tokens or server URLs.
 */

type JsonRpcMessage = {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: Record<string, unknown>;
};

const proxyUrl = process.env.GEO_MCP_PROXY_URL?.trim() ?? "";
const localSecret = process.env.GEO_MCP_LOCAL_SECRET?.trim() ?? "";

function writeMessage(payload: Record<string, unknown>): void {
	process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function handleLine(line: string): Promise<void> {
	const trimmed = line.trim();
	if (!trimmed) return;

	let msg: JsonRpcMessage;
	try {
		msg = JSON.parse(trimmed) as JsonRpcMessage;
	} catch {
		writeMessage({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
		return;
	}

	// JSON-RPC notifications (no `id`) do not expect a response.
	if (msg.id === undefined) return;

	if (!proxyUrl || !localSecret) {
		writeMessage({
			jsonrpc: "2.0",
			id: msg.id,
			error: { code: -32001, message: "Missing local MCP proxy configuration" },
		});
		return;
	}

	if (msg.method === "ping") {
		writeMessage({ jsonrpc: "2.0", id: msg.id, result: {} });
		return;
	}

	if (msg.method === "initialize" || msg.method === "tools/list" || msg.method === "tools/call") {
		try {
			const upstream = await fetch(proxyUrl, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-geo-mcp-secret": localSecret,
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: msg.id,
					method: msg.method,
					params: msg.params ?? {},
				}),
			});
			const body = (await upstream.json()) as Record<string, unknown>;
			writeMessage(body);
		} catch (error) {
			writeMessage({
				jsonrpc: "2.0",
				id: msg.id,
				error: {
					code: -32002,
					message: error instanceof Error ? error.message : "Local MCP proxy request failed",
				},
			});
		}
		return;
	}

	writeMessage({
		jsonrpc: "2.0",
		id: msg.id,
		error: { code: -32601, message: `Method not found: ${String(msg.method ?? "")}` },
	});
}

const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
rl.on("line", (line) => {
	void handleLine(line);
});
