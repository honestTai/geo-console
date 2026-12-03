import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
export const mcpStdioBridgePath = resolve(currentDir, "mcp-stdio-bridge.ts");

const FORBIDDEN_ENV_PATTERN = /^(?:GEO_|DATABASE_URL$|AWS_|SSH_|COOKIE|.*(?:SECRET|TOKEN|PASSWORD|PRIVATE_KEY)$)/i;

export type PreparedIsolation = {
	workDir: string;
	mcpConfigPath: string;
	env: NodeJS.ProcessEnv;
	wrapCommand(executable: string, args: string[]): { executable: string; args: string[] };
	isolationInfo: {
		trustTier: "T1" | "T2";
		isolatedWorkDir: boolean;
		strippedHostEnv: boolean;
		runAsOsUser: string | null;
		macSandboxExec: boolean;
		allowedDomains: string[];
	};
};

function sanitizeSeatbeltPath(pathValue: string): string {
	return pathValue.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

function buildDarwinSeatbeltProfile(workDir: string, proxyPort: number): string {
	const safeWorkDir = sanitizeSeatbeltPath(workDir);
	return [
		"(version 1)",
		"(deny default)",
		"(allow process*)",
		"(allow signal (target same-sandbox))",
		"(allow dynamic-code-generation)",
		"(allow sysctl-read)",
		"(allow mach-lookup)",
		"(allow ipc-posix-shm*)",
		"(allow file-read*)",
		`(allow file-write* (subpath "${safeWorkDir}") (literal "/dev/null"))`,
		`(allow network-outbound (remote tcp "localhost:${proxyPort}"))`,
	].join("\n");
}

/**
 * Prepares T1/T2 isolated workspace, stripped environment, MCP client config file,
 * and optional OS-user (`sudo -n -u`) + macOS Seatbelt (`sandbox-exec`) wrappers.
 */
export async function prepareAgentIsolation(params: {
	trustTier: "T1" | "T2";
	proxyUrl: string;
	localSecret: string;
	taskId: string;
	runId: string;
	capability: string;
	skill: string | null;
	taskPrompt: string;
	allowedDomains: string[];
	passthroughEnvKeys?: readonly string[];
	t2RunAsUser?: string | null;
	enableMacSandboxExec?: boolean;
}): Promise<PreparedIsolation> {
	const workDir = await mkdtemp(join(tmpdir(), "geo-runner-t2-"));
	const tmpSubDir = join(workDir, "tmp");
	const configSubDir = join(workDir, ".config");
	await mkdir(tmpSubDir, { recursive: true, mode: 0o700 });
	await mkdir(configSubDir, { recursive: true, mode: 0o700 });
	await chmod(workDir, 0o700);

	const mcpConfigPath = join(workDir, "geo-mcp-config.json");
	const mcpConfig = {
		mcpServers: {
			geo_platform: {
				command: process.execPath,
				args: [mcpStdioBridgePath],
				env: {
					GEO_MCP_PROXY_URL: params.proxyUrl,
					GEO_MCP_LOCAL_SECRET: params.localSecret,
				},
			},
		},
	};
	await writeFile(mcpConfigPath, `${JSON.stringify(mcpConfig, null, 2)}\n`, { mode: 0o600 });

	const env: NodeJS.ProcessEnv = {
		PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
		HOME: workDir,
		TMPDIR: tmpSubDir,
		XDG_CONFIG_HOME: configSubDir,
		NODE_ENV: process.env.NODE_ENV ?? "production",
		LANG: process.env.LANG ?? "en_US.UTF-8",
		GEO_MCP_PROXY_URL: params.proxyUrl,
		GEO_MCP_LOCAL_SECRET: params.localSecret,
		GEO_MCP_CONFIG_PATH: mcpConfigPath,
		GEO_TASK_ID: params.taskId,
		GEO_RUN_ID: params.runId,
		GEO_TASK_CAPABILITY: params.capability,
		GEO_TASK_PROMPT: params.taskPrompt,
		GEO_ALLOWED_DOMAINS: params.allowedDomains.join(","),
		...(params.skill ? { GEO_TASK_SKILL: params.skill } : {}),
	};

	for (const key of params.passthroughEnvKeys ?? []) {
		const trimmed = key.trim();
		if (!trimmed || FORBIDDEN_ENV_PATTERN.test(trimmed)) continue;
		const val = process.env[trimmed];
		if (val !== undefined) env[trimmed] = val;
	}

	const runAsOsUser =
		params.trustTier === "T2" ? params.t2RunAsUser?.trim() || process.env.GEO_T2_OS_USER?.trim() || null : null;
	const macSandboxExec =
		params.trustTier === "T2" &&
		process.platform === "darwin" &&
		(params.enableMacSandboxExec ?? process.env.GEO_T2_SANDBOX_EXEC === "true") &&
		params.allowedDomains.length === 0;

	let seatbeltProfilePath: string | null = null;
	if (macSandboxExec) {
		const proxyPort = Number(new URL(params.proxyUrl).port);
		seatbeltProfilePath = join(workDir, "t2-seatbelt.sb");
		await writeFile(seatbeltProfilePath, buildDarwinSeatbeltProfile(workDir, proxyPort), { mode: 0o600 });
	}

	return {
		workDir,
		mcpConfigPath,
		env,
		wrapCommand(executable: string, args: string[]) {
			let cmd = executable;
			let cmdArgs = [...args];
			if (seatbeltProfilePath) {
				cmdArgs = ["-f", seatbeltProfilePath, cmd, ...cmdArgs];
				cmd = "/usr/bin/sandbox-exec";
			}
			if (runAsOsUser) {
				cmdArgs = ["-n", "-u", runAsOsUser, "--", cmd, ...cmdArgs];
				cmd = "sudo";
			}
			return { executable: cmd, args: cmdArgs };
		},
		isolationInfo: {
			trustTier: params.trustTier,
			isolatedWorkDir: true,
			strippedHostEnv: true,
			runAsOsUser,
			macSandboxExec,
			allowedDomains: params.allowedDomains,
		},
	};
}
