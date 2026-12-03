import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mcpStdioBridgePath } from "./isolation";

export type AcpSessionResult = {
	output: Record<string, unknown>;
	reportedUsage: Record<string, unknown> | null;
};

type JsonRpcEnvelope = {
	jsonrpc?: string;
	id?: number | string | null;
	method?: string;
	params?: Record<string, unknown>;
	result?: Record<string, unknown>;
	error?: { code?: number; message?: string };
};

function extractStreamedChunkText(params: Record<string, unknown> | undefined): string | null {
	if (!params) return null;
	const update = params.update as Record<string, unknown> | undefined;
	const content = update?.content as Record<string, unknown> | undefined;
	if (update?.sessionUpdate === "agent_message_chunk" && typeof content?.text === "string") {
		return content.text;
	}
	return typeof params.text === "string" ? params.text : null;
}

function buildAcpClientReply(msg: JsonRpcEnvelope): Record<string, unknown> | null {
	if (!msg.method || msg.id === undefined || msg.id === null) return null;
	if (msg.method === "session/request_permission") {
		return {
			jsonrpc: "2.0",
			id: msg.id,
			result: { outcome: { outcome: "cancelled" } },
		};
	}
	return {
		jsonrpc: "2.0",
		id: msg.id,
		error: { code: -32601, message: `Client capability disabled in T2 isolation: ${msg.method}` },
	};
}

function normalizeAcpPromptResult(
	sessionId: string,
	promptRes: Record<string, unknown>,
	streamedChunks: readonly string[],
): AcpSessionResult {
	const joinedText = streamedChunks.join("").trim();
	let structuredOutput: Record<string, unknown> = {
		protocol: "acp",
		sessionId,
		stopReason: promptRes.stopReason ?? "end_turn",
		text: joinedText,
	};
	if (promptRes.output && typeof promptRes.output === "object" && !Array.isArray(promptRes.output)) {
		structuredOutput = { ...structuredOutput, ...(promptRes.output as Record<string, unknown>) };
	} else if (joinedText.startsWith("{") && joinedText.endsWith("}")) {
		try {
			const parsed = JSON.parse(joinedText) as Record<string, unknown>;
			structuredOutput = { ...structuredOutput, data: parsed };
		} catch {
			// Keep plain streamed text.
		}
	}
	const reportedUsage =
		promptRes.usage && typeof promptRes.usage === "object" && !Array.isArray(promptRes.usage)
			? (promptRes.usage as Record<string, unknown>)
			: null;
	return { output: structuredOutput, reportedUsage };
}

/**
 * Runs a single task session over the Agent Client Protocol (ACP, JSON-RPC 2.0 over stdio):
 * `initialize` -> `session/new` (injecting the Runner's stdio MCP bridge) -> `session/prompt`
 * -> streams `session/update` notifications, denies host FS/terminal permission escalations,
 * and sends `session/cancel` before process termination on timeout or lease loss.
 */
export async function executeAcpAgentSession(params: {
	executable: string;
	args: string[];
	cwd: string;
	env: NodeJS.ProcessEnv;
	proxyUrl: string;
	localSecret: string;
	promptText: string;
	timeoutMs: number;
	maxOutputBytes: number;
	abortSignal: AbortSignal;
}): Promise<AcpSessionResult> {
	return new Promise((resolvePromise, rejectPromise) => {
		const child = spawn(params.executable, params.args, {
			cwd: params.cwd,
			env: params.env,
			stdio: ["pipe", "pipe", "pipe"],
		});

		let nextRpcId = 1;
		let sessionId: string | null = null;
		let totalBytes = 0;
		let settled = false;
		let killEscalation: ReturnType<typeof setTimeout> | null = null;
		const streamedChunks: string[] = [];
		const stderrChunks: Buffer[] = [];
		const pendingRequests = new Map<
			number,
			{ resolve(value: Record<string, unknown>): void; reject(err: Error): void }
		>();

		const sendJsonRpc = (payload: Record<string, unknown>) => {
			if (!child.stdin.destroyed && child.stdin.writable) {
				child.stdin.write(`${JSON.stringify(payload)}\n`);
			}
		};

		const terminateChild = (sendCancel: boolean) => {
			if (sendCancel && sessionId) {
				sendJsonRpc({
					jsonrpc: "2.0",
					method: "session/cancel",
					params: { sessionId },
				});
			}
			if (!child.killed) {
				child.kill("SIGTERM");
				killEscalation = setTimeout(() => {
					try {
						child.kill("SIGKILL");
					} catch {
						// Already exited.
					}
				}, 500);
				killEscalation.unref();
			}
		};

		const finish = (err?: Error, value?: AcpSessionResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutTimer);
			if (killEscalation) clearTimeout(killEscalation);
			params.abortSignal.removeEventListener("abort", onAbort);
			rl.close();
			for (const [, waiter] of pendingRequests) {
				waiter.reject(err ?? new Error("acp_session_closed"));
			}
			pendingRequests.clear();
			if (err) rejectPromise(err);
			else resolvePromise(value!);
		};

		const onAbort = () => {
			terminateChild(true);
			finish(new Error("lease_lost_or_runner_stopped"));
		};
		if (params.abortSignal.aborted) {
			onAbort();
			return;
		}
		params.abortSignal.addEventListener("abort", onAbort, { once: true });

		const timeoutTimer = setTimeout(() => {
			terminateChild(true);
			finish(new Error(`process_timeout: exceeded ${params.timeoutMs}ms`));
		}, params.timeoutMs);

		const callAcp = (method: string, rpcParams: Record<string, unknown>): Promise<Record<string, unknown>> => {
			const id = nextRpcId++;
			return new Promise((resolveCall, rejectCall) => {
				pendingRequests.set(id, { resolve: resolveCall, reject: rejectCall });
				sendJsonRpc({ jsonrpc: "2.0", id, method, params: rpcParams });
			});
		};

		const handleIncomingMessage = (msg: JsonRpcEnvelope) => {
			if (typeof msg.id === "number" && pendingRequests.has(msg.id) && !msg.method) {
				const waiter = pendingRequests.get(msg.id)!;
				pendingRequests.delete(msg.id);
				if (msg.error) {
					waiter.reject(new Error(`acp_rpc_error: ${msg.error.message ?? String(msg.error.code ?? "unknown")}`));
				} else {
					waiter.resolve(msg.result ?? {});
				}
				return;
			}
			const reply = buildAcpClientReply(msg);
			if (reply) {
				sendJsonRpc(reply);
				return;
			}
			if (msg.method === "session/update") {
				const chunk = extractStreamedChunkText(msg.params);
				if (chunk) streamedChunks.push(chunk);
			}
		};

		const rl = createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY });
		rl.on("line", (line) => {
			totalBytes += Buffer.byteLength(line, "utf8");
			if (totalBytes > params.maxOutputBytes) {
				terminateChild(true);
				finish(new Error(`output_limit_exceeded: exceeded ${params.maxOutputBytes} bytes`));
				return;
			}
			const trimmed = line.trim();
			if (!trimmed) return;
			try {
				handleIncomingMessage(JSON.parse(trimmed) as JsonRpcEnvelope);
			} catch {
				// Ignore non-JSON diagnostic lines unless stream fails without completing RPC.
			}
		});

		child.stderr.on("data", (chunk: Buffer) => {
			totalBytes += chunk.length;
			if (totalBytes <= params.maxOutputBytes) stderrChunks.push(chunk);
		});

		child.once("error", (err) => finish(err));
		child.once("close", (code, signal) => {
			if (!settled) {
				const errText = Buffer.concat(stderrChunks).toString("utf8").trim();
				finish(new Error(`acp_process_exited_early: ${errText || `code_${code ?? signal ?? "unknown"}`}`));
			}
		});

		void (async () => {
			try {
				await callAcp("initialize", {
					protocolVersion: 1,
					clientInfo: { name: "geo-runner", version: "0.2.0" },
					clientCapabilities: {
						fs: { readTextFile: false, writeTextFile: false },
						terminal: false,
					},
				});

				const created = await callAcp("session/new", {
					cwd: params.cwd,
					mcpServers: [
						{
							name: "geo_platform",
							command: process.execPath,
							args: [mcpStdioBridgePath],
							env: [
								{ name: "GEO_MCP_PROXY_URL", value: params.proxyUrl },
								{ name: "GEO_MCP_LOCAL_SECRET", value: params.localSecret },
							],
						},
					],
				});
				if (typeof created.sessionId !== "string" || !created.sessionId.trim()) {
					throw new Error("acp_invalid_session_id");
				}
				sessionId = created.sessionId;

				const promptRes = await callAcp("session/prompt", {
					sessionId,
					prompt: [{ type: "text", text: params.promptText }],
				});
				const normalized = normalizeAcpPromptResult(sessionId, promptRes, streamedChunks);
				terminateChild(false);
				finish(undefined, normalized);
			} catch (error) {
				terminateChild(true);
				finish(error instanceof Error ? error : new Error(String(error)));
			}
		})();
	});
}
