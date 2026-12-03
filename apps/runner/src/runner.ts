import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { safeErrorMessage } from "@geo/logging";
import { z } from "zod";
import { startLocalMcpProxy } from "./mcp-proxy";

const runnerDir = dirname(fileURLToPath(import.meta.url));
const builtinAgentCliPath = resolve(runnerDir, "builtin-agent-cli.ts");

const claimedTaskSchema = z.object({
	taskId: z.string(),
	runId: z.string(),
	attempt: z.number(),
	capability: z.string(),
	skill: z.string().nullable(),
	agentId: z.string(),
	input: z.record(z.string(), z.unknown()),
	projectId: z.string().nullable(),
	organizationId: z.string(),
	leaseExpiresAt: z.string(),
	agent: z.object({
		id: z.string(),
		name: z.string(),
		adapter: z.enum(["acp", "cli-exec", "builtin"]),
		command: z.array(z.string()),
		capabilities: z.array(z.string()),
		trustTier: z.enum(["T1", "T2"]),
	}),
	mcpTools: z.array(z.string()).default(["read_task_context"]),
	runToken: z.string(),
});

export type ClaimedRunnerTask = z.infer<typeof claimedTaskSchema>;

export type RunnerOptions = {
	apiBaseUrl: string;
	runnerToken: string;
	leaseSeconds?: number;
	heartbeatIntervalMs?: number;
	longPollWaitMs?: number;
	taskTimeoutMs?: number;
	maxOutputBytes?: number;
	fetchImpl?: typeof fetch;
	onLog?: (level: "info" | "warn" | "error", event: string, message: string, meta?: Record<string, unknown>) => void;
};

export type RunOnceOutcome =
	| { status: "idle" }
	| { status: "completed"; taskId: string; runId: string }
	| { status: "failed"; taskId: string; runId: string; error: string };

function buildIsolatedAgentEnv(params: {
	workDir: string;
	proxyUrl: string;
	localSecret: string;
	task: ClaimedRunnerTask;
}): NodeJS.ProcessEnv {
	// Strip host secrets, tokens, cookies and database URLs so T1/T2 CLI processes only see the local MCP proxy.
	return {
		PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
		HOME: params.workDir,
		TMPDIR: params.workDir,
		NODE_ENV: process.env.NODE_ENV ?? "production",
		LANG: process.env.LANG ?? "en_US.UTF-8",
		GEO_MCP_PROXY_URL: params.proxyUrl,
		GEO_MCP_LOCAL_SECRET: params.localSecret,
		GEO_TASK_ID: params.task.taskId,
		GEO_RUN_ID: params.task.runId,
		GEO_TASK_CAPABILITY: params.task.capability,
		...(params.task.skill ? { GEO_TASK_SKILL: params.task.skill } : {}),
	};
}

function resolveSpawnCommand(agent: ClaimedRunnerTask["agent"]): { executable: string; args: string[] } {
	if (agent.adapter === "builtin") {
		return { executable: process.execPath, args: [builtinAgentCliPath] };
	}
	if (agent.command.length === 0) {
		throw new Error("agent_command_empty");
	}
	return { executable: agent.command[0], args: agent.command.slice(1) };
}

async function executeCliProcess(params: {
	executable: string;
	args: string[];
	cwd: string;
	env: NodeJS.ProcessEnv;
	timeoutMs: number;
	maxOutputBytes: number;
	abortSignal: AbortSignal;
}): Promise<{ stdout: string; stderr: string }> {
	return new Promise((resolvePromise, rejectPromise) => {
		const child = spawn(params.executable, params.args, {
			cwd: params.cwd,
			env: params.env,
			stdio: ["ignore", "pipe", "pipe"],
		});

		const stdoutChunks: Buffer[] = [];
		const stderrChunks: Buffer[] = [];
		let totalBytes = 0;
		let settled = false;
		let killEscalation: ReturnType<typeof setTimeout> | null = null;

		const terminateChild = () => {
			if (child.killed) return;
			child.kill("SIGTERM");
			killEscalation = setTimeout(() => {
				try {
					child.kill("SIGKILL");
				} catch {
					// Process already exited.
				}
			}, 500);
			killEscalation.unref();
		};

		const finish = (err?: Error, result?: { stdout: string; stderr: string }) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutTimer);
			if (killEscalation) clearTimeout(killEscalation);
			params.abortSignal.removeEventListener("abort", onAbort);
			if (err) rejectPromise(err);
			else resolvePromise(result!);
		};

		const onAbort = () => {
			terminateChild();
			finish(new Error("lease_lost_or_runner_stopped"));
		};
		if (params.abortSignal.aborted) {
			onAbort();
			return;
		}
		params.abortSignal.addEventListener("abort", onAbort, { once: true });

		const timeoutTimer = setTimeout(() => {
			terminateChild();
			finish(new Error(`process_timeout: exceeded ${params.timeoutMs}ms`));
		}, params.timeoutMs);

		const onChunk = (target: Buffer[], chunk: Buffer) => {
			totalBytes += chunk.length;
			if (totalBytes > params.maxOutputBytes) {
				terminateChild();
				finish(new Error(`output_limit_exceeded: exceeded ${params.maxOutputBytes} bytes`));
				return;
			}
			target.push(chunk);
		};

		child.stdout.on("data", (chunk: Buffer) => onChunk(stdoutChunks, chunk));
		child.stderr.on("data", (chunk: Buffer) => onChunk(stderrChunks, chunk));
		child.once("error", (error) => finish(error));
		child.once("close", (code, signal) => {
			const stdout = Buffer.concat(stdoutChunks).toString("utf8");
			const stderr = Buffer.concat(stderrChunks).toString("utf8");
			if (code === 0) {
				finish(undefined, { stdout, stderr });
			} else {
				const detail = stderr.trim() || stdout.trim() || `exit_code_${code ?? signal ?? "unknown"}`;
				finish(new Error(`agent_process_failed: ${detail.slice(0, 1000)}`));
			}
		});
	});
}

function parseAgentEnvelope(stdout: string): {
	output: unknown;
	reportedUsage: Record<string, unknown> | null;
} {
	const trimmed = stdout.trim();
	if (!trimmed) return { output: { text: "" }, reportedUsage: null };
	const lastLine = trimmed.split(/\r?\n/).at(-1) ?? trimmed;
	try {
		const parsed = JSON.parse(lastLine) as Record<string, unknown>;
		if ("output" in parsed) {
			const usage =
				parsed.reportedUsage && typeof parsed.reportedUsage === "object" && !Array.isArray(parsed.reportedUsage)
					? (parsed.reportedUsage as Record<string, unknown>)
					: null;
			return { output: parsed.output, reportedUsage: usage };
		}
		return { output: parsed, reportedUsage: null };
	} catch {
		return { output: { text: trimmed }, reportedUsage: null };
	}
}

export async function claimNextTaskFromServer(
	options: RunnerOptions,
	signal?: AbortSignal,
): Promise<ClaimedRunnerTask | null> {
	const fetchFn = options.fetchImpl ?? fetch;
	const base = options.apiBaseUrl.replace(/\/+$/, "");
	const response = await fetchFn(`${base}/api/runner/v1/tasks/claim`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${options.runnerToken}`,
			"content-type": "application/json",
		},
		body: JSON.stringify({
			waitMs: options.longPollWaitMs ?? 25_000,
			leaseSeconds: options.leaseSeconds ?? 120,
		}),
		signal,
	});
	if (!response.ok) {
		const errBody = (await response.json().catch(() => ({}))) as { error?: string };
		throw new Error(errBody.error ?? `Runner claim failed with HTTP ${response.status}`);
	}
	const body = (await response.json()) as { task: unknown };
	if (!body.task) return null;
	return claimedTaskSchema.parse(body.task);
}

/**
 * Claims at most one task via long-polling, starts a local loopback MCP proxy, renews the lease
 * periodically, runs the CLI Agent process in an isolated directory, and writes back the outcome.
 */
export async function runRunnerOnce(options: RunnerOptions, stopSignal?: AbortSignal): Promise<RunOnceOutcome> {
	const fetchFn = options.fetchImpl ?? fetch;
	const base = options.apiBaseUrl.replace(/\/+$/, "");
	const leaseSeconds = options.leaseSeconds ?? 120;
	const heartbeatIntervalMs = options.heartbeatIntervalMs ?? Math.max(1_000, Math.floor((leaseSeconds * 1000) / 3));
	const taskTimeoutMs = options.taskTimeoutMs ?? 60_000;
	const maxOutputBytes = options.maxOutputBytes ?? 256 * 1024;

	const task = await claimNextTaskFromServer(options, stopSignal);
	if (!task) return { status: "idle" };

	const proxy = await startLocalMcpProxy({
		apiBaseUrl: base,
		initialRunToken: task.runToken,
		allowedTools: task.mcpTools,
		fetchImpl: fetchFn,
	});
	const workDir = await mkdtemp(join(tmpdir(), "geo-runner-run-"));
	const runAbort = new AbortController();
	const onExternalStop = () => runAbort.abort();
	stopSignal?.addEventListener("abort", onExternalStop, { once: true });

	const heartbeatTimer = setInterval(async () => {
		try {
			const res = await fetchFn(`${base}/api/runner/v1/tasks/${encodeURIComponent(task.taskId)}/heartbeat`, {
				method: "POST",
				headers: {
					authorization: `Bearer ${options.runnerToken}`,
					"content-type": "application/json",
				},
				body: JSON.stringify({ leaseSeconds }),
			});
			if (!res.ok) {
				options.onLog?.("warn", "runner.lease_lost", `任务 ${task.taskId} 续租被拒绝 (${res.status})，终止子进程`);
				runAbort.abort();
				return;
			}
			const hb = (await res.json()) as { runToken?: string | null };
			if (hb.runToken) proxy.updateRunToken(hb.runToken);
		} catch (error) {
			options.onLog?.("warn", "runner.heartbeat_failed", safeErrorMessage(error), { taskId: task.taskId });
		}
	}, heartbeatIntervalMs);
	heartbeatTimer.unref();

	try {
		const { executable, args } = resolveSpawnCommand(task.agent);
		const { stdout } = await executeCliProcess({
			executable,
			args,
			cwd: workDir,
			env: buildIsolatedAgentEnv({
				workDir,
				proxyUrl: proxy.url,
				localSecret: proxy.localSecret,
				task,
			}),
			timeoutMs: taskTimeoutMs,
			maxOutputBytes,
			abortSignal: runAbort.signal,
		});

		const parsed = parseAgentEnvelope(stdout);
		await fetchFn(`${base}/api/runner/v1/tasks/${encodeURIComponent(task.taskId)}/complete`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${options.runnerToken}`,
				"content-type": "application/json",
			},
			body: JSON.stringify(parsed),
		});
		options.onLog?.("info", "runner.task_completed", `任务 ${task.taskId} 已完成`, {
			taskId: task.taskId,
			runId: task.runId,
			agentId: task.agent.id,
		});
		return { status: "completed", taskId: task.taskId, runId: task.runId };
	} catch (error) {
		const message = safeErrorMessage(error);
		await fetchFn(`${base}/api/runner/v1/tasks/${encodeURIComponent(task.taskId)}/fail`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${options.runnerToken}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({ error: message }),
		}).catch(() => undefined);
		options.onLog?.("error", "runner.task_failed", message, {
			taskId: task.taskId,
			runId: task.runId,
			agentId: task.agent.id,
		});
		return { status: "failed", taskId: task.taskId, runId: task.runId, error: message };
	} finally {
		clearInterval(heartbeatTimer);
		stopSignal?.removeEventListener("abort", onExternalStop);
		await proxy.close().catch(() => undefined);
		await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
	}
}

export function startRunnerLoop(options: RunnerOptions): { stop(): Promise<void> } {
	const controller = new AbortController();
	const loopPromise = (async () => {
		while (!controller.signal.aborted) {
			try {
				await runRunnerOnce(options, controller.signal);
			} catch (error) {
				if (controller.signal.aborted) break;
				options.onLog?.("error", "runner.poll_error", safeErrorMessage(error));
				await new Promise((resolve) => setTimeout(resolve, 1_000));
			}
		}
	})();

	return {
		async stop() {
			controller.abort();
			await loopPromise;
		},
	};
}
