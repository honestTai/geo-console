#!/usr/bin/env node
import { createInterface } from "node:readline";
import { GeoApiClient } from "./client";
import { handleJsonRpcMessage, type JsonRpcRequest } from "./server";

const client = GeoApiClient.fromEnv(process.env);

function writeResponse(payload: Record<string, unknown>): void {
	process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function processLine(line: string): Promise<void> {
	const trimmed = line.trim();
	if (!trimmed) return;
	let parsed: JsonRpcRequest;
	try {
		parsed = JSON.parse(trimmed) as JsonRpcRequest;
	} catch {
		writeResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
		return;
	}
	const reply = await handleJsonRpcMessage(parsed, client);
	if (reply) writeResponse(reply);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
rl.on("line", (line) => {
	void processLine(line);
});
