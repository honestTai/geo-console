#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(PLUGIN_ROOT, "../..");
const DIST_DIR = join(PLUGIN_ROOT, "dist");
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_UI_ASSET_BYTES = 4 * 1024 * 1024;

function loadEsbuild() {
	const pnpmDir = join(REPO_ROOT, "node_modules/.pnpm");
	const candidates = [
		join(PLUGIN_ROOT, "node_modules/esbuild/package.json"),
		join(REPO_ROOT, "node_modules/esbuild/package.json"),
	];
	if (existsSync(pnpmDir)) {
		for (const entry of readdirSync(pnpmDir).sort().reverse()) {
			if (entry.startsWith("esbuild@")) {
				candidates.push(join(pnpmDir, entry, "node_modules/esbuild/package.json"));
			}
		}
	}
	for (const pkgPath of candidates) {
		if (existsSync(pkgPath)) {
			const req = createRequire(pkgPath);
			return req(dirname(pkgPath));
		}
	}
	throw new Error("未找到 esbuild，请先在仓库根目录运行 corepack pnpm install");
}

function assertCleanRegularTree(dir) {
	for (const ent of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, ent.name);
		const st = lstatSync(full);
		if (st.isSymbolicLink()) throw new Error(`插件包包含非法符号链接：${full}`);
		if (st.isDirectory()) {
			assertCleanRegularTree(full);
		} else if (!st.isFile() || st.nlink !== 1) {
			throw new Error(`插件包包含非常规或硬链接文件：${full}`);
		}
	}
}

function assertUiAssetBudgets(uiDir) {
	for (const ent of readdirSync(uiDir, { withFileTypes: true })) {
		const full = join(uiDir, ent.name);
		if (ent.isDirectory()) assertUiAssetBudgets(full);
		else {
			const size = statSync(full).size;
			if (size > MAX_UI_ASSET_BYTES) {
				throw new Error(`UI 资源超过 4 MiB 上限：${full} (${size} bytes)`);
			}
		}
	}
}

async function main() {
	const esbuild = loadEsbuild();
	const manifest = JSON.parse(readFileSync(join(PLUGIN_ROOT, "manifest.json"), "utf8"));
	const pluginId = manifest.id;
	const version = manifest.version;

	const stageDir = join(DIST_DIR, pluginId);
	rmSync(DIST_DIR, { recursive: true, force: true });
	mkdirSync(join(stageDir, "mcp"), { recursive: true });

	const commonBuild = {
		bundle: true,
		format: "esm",
		platform: "node",
		target: "node22",
		minify: true,
		sourcemap: false,
		legalComments: "none",
		external: ["node:sqlite"],
		banner: {
			js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
		},
	};

	await esbuild.build({
		...commonBuild,
		entryPoints: [join(PLUGIN_ROOT, "src/service.ts")],
		outfile: join(stageDir, "service.mjs"),
	});
	await esbuild.build({
		...commonBuild,
		entryPoints: [join(PLUGIN_ROOT, "src/mcp.ts")],
		outfile: join(stageDir, "mcp/server.mjs"),
	});

	cpSync(join(PLUGIN_ROOT, "manifest.json"), join(stageDir, "manifest.json"), { dereference: true });
	cpSync(join(PLUGIN_ROOT, "ui"), join(stageDir, "ui"), { recursive: true, dereference: true });
	cpSync(join(PLUGIN_ROOT, "skills"), join(stageDir, "skills"), { recursive: true, dereference: true });
	if (existsSync(join(REPO_ROOT, "LICENSE.md"))) {
		cpSync(join(REPO_ROOT, "LICENSE.md"), join(stageDir, "LICENSE.md"), { dereference: true });
	}
	if (existsSync(join(REPO_ROOT, "THIRD_PARTY_NOTICES.md"))) {
		cpSync(join(REPO_ROOT, "THIRD_PARTY_NOTICES.md"), join(stageDir, "THIRD_PARTY_NOTICES.md"), { dereference: true });
	}

	assertCleanRegularTree(stageDir);
	assertUiAssetBudgets(join(stageDir, "ui"));

	const archiveName = `${pluginId}-${version}.tgz`;
	const archivePath = join(DIST_DIR, archiveName);
	execFileSync("tar", ["-czf", archivePath, "-C", DIST_DIR, pluginId]);

	const archiveBuf = readFileSync(archivePath);
	if (archiveBuf.length > MAX_ARCHIVE_BYTES) {
		throw new Error(`插件包体积超限：${archiveBuf.length} bytes > ${MAX_ARCHIVE_BYTES} bytes`);
	}
	const sha256 = createHash("sha256").update(archiveBuf).digest("hex");
	const summary = {
		id: pluginId,
		version,
		archive: archivePath,
		bytes: archiveBuf.length,
		kb: Number((archiveBuf.length / 1024).toFixed(1)),
		sha256,
		serviceBytes: statSync(join(stageDir, "service.mjs")).size,
		mcpBytes: statSync(join(stageDir, "mcp/server.mjs")).size,
	};
	writeFileSync(join(DIST_DIR, "package-info.json"), `${JSON.stringify(summary, null, 2)}\n`);
	process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

main().catch((err) => {
	process.stderr.write(`${err instanceof Error ? err.stack || err.message : String(err)}\n`);
	process.exit(1);
});
