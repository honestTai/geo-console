#!/usr/bin/env node
import { StructuredLogger } from "@geo/logging";
import { startRunnerLoop } from "./runner";

export { type AcpSessionResult, executeAcpAgentSession } from "./acp-client";
export { probeLocalBrowserRuntime } from "./browser-probe";
export { mcpStdioBridgePath, type PreparedIsolation, prepareAgentIsolation } from "./isolation";
export { type LocalMcpProxy, type McpToolSchemaItem, startLocalMcpProxy } from "./mcp-proxy";
export {
	type ClaimedRunnerTask,
	type RunnerOptions,
	type RunOnceOutcome,
	runRunnerOnce,
	startRunnerLoop,
} from "./runner";
export { type SyncVaultMirrorOptions, type SyncVaultMirrorResult, syncVaultMirror } from "./vault-mirror";

const isMain = Boolean(
	process.argv[1]?.endsWith("/apps/runner/src/index.ts") || process.argv[1]?.endsWith("\\apps\\runner\\src\\index.ts"),
);

if (isMain) {
	const apiBaseUrl = process.env.GEO_API_URL?.trim() || "http://127.0.0.1:3010";
	const runnerToken = process.env.GEO_RUNNER_TOKEN?.trim() || "";
	if (!runnerToken) {
		console.error("缺少环境变量 GEO_RUNNER_TOKEN（请在总控台创建本地 Runner 后复制令牌）");
		process.exit(1);
	}

	const passthroughEnvKeys = (process.env.GEO_AGENT_PASSTHROUGH_ENV ?? "")
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean);

	const logger = new StructuredLogger("runner");
	logger.info("service.started", `GEO 本地 Runner 已启动，连接服务端 ${apiBaseUrl}`);

	const handle = startRunnerLoop({
		apiBaseUrl,
		runnerToken,
		passthroughEnvKeys,
		onLog(level, event, message, metadata) {
			logger[level](event, message, { metadata });
		},
	});

	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.on(signal, () => {
			void handle
				.stop()
				.then(() => logger.flush())
				.finally(() => process.exit(0));
		});
	}
}
