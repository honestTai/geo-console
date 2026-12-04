import { chmod, lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { z } from "zod";

const vaultSnapshotSchema = z.object({
	generatedAt: z.string(),
	organizationId: z.string(),
	projectId: z.string().nullable(),
	files: z.array(
		z.object({
			relativePath: z.string().min(1).max(300),
			content: z.string(),
			contentHash: z.string(),
		}),
	),
});

type LocalVaultManifest = {
	generatedAt: string;
	organizationId: string;
	projectId: string | null;
	managedFiles: string[];
};

const MANIFEST_FILE = ".geo-vault-manifest.json";

function resolveSafeMirrorPath(rootDir: string, relPath: string): string {
	const normalized = relPath.trim().replaceAll("\\", "/");
	if (!normalized || normalized.startsWith("/") || normalized.includes("..") || !normalized.endsWith(".md")) {
		throw new Error(`unsafe_vault_mirror_path: ${relPath}`);
	}
	const full = resolve(rootDir, normalized);
	const rel = relative(rootDir, full);
	if (!rel || rel.startsWith("..") || rel.includes(`..${sep}`)) {
		throw new Error(`unsafe_vault_mirror_path: ${relPath}`);
	}
	return full;
}

async function assertNotSymlink(targetPath: string): Promise<boolean> {
	try {
		const stat = await lstat(targetPath);
		if (stat.isSymbolicLink()) {
			throw new Error(`vault_mirror_symlink_refused: ${targetPath}`);
		}
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return false;
		throw error;
	}
}

async function writeReadOnlyMirrorFile(filePath: string, content: string): Promise<void> {
	await mkdir(dirname(filePath), { recursive: true, mode: 0o755 });
	const exists = await assertNotSymlink(filePath);
	if (exists) {
		await chmod(filePath, 0o600).catch(() => undefined);
		await unlink(filePath);
	}
	await writeFile(filePath, content, { encoding: "utf8", mode: 0o444 });
	await chmod(filePath, 0o444);
}

export type SyncVaultMirrorOptions = {
	apiBaseUrl: string;
	runnerToken: string;
	targetDir: string;
	projectId?: string | null;
	fetchImpl?: typeof fetch;
};

export type SyncVaultMirrorResult = {
	targetDir: string;
	organizationId: string;
	projectId: string | null;
	generatedAt: string;
	syncedFiles: number;
	removedFiles: number;
};

/**
 * Syncs an organization/project Knowledge Vault from the server into a local read-only
 * Obsidian-compatible Markdown directory (`0444` files). Withdrawn or expired notes are
 * pruned using `.geo-vault-manifest.json` while untracked user files (e.g. `.obsidian/`) are untouched.
 */
export async function syncVaultMirror(options: SyncVaultMirrorOptions): Promise<SyncVaultMirrorResult> {
	const fetchFn = options.fetchImpl ?? fetch;
	const base = options.apiBaseUrl.replace(/\/+$/, "");
	const query = options.projectId ? `?projectId=${encodeURIComponent(options.projectId)}` : "";
	const res = await fetchFn(`${base}/api/runner/v1/vault/export${query}`, {
		method: "GET",
		headers: { authorization: `Bearer ${options.runnerToken}` },
	});
	if (!res.ok) {
		throw new Error(`vault_export_failed_${res.status}`);
	}
	const snapshot = vaultSnapshotSchema.parse(await res.json());

	const rootDir = resolve(options.targetDir);
	await mkdir(rootDir, { recursive: true, mode: 0o755 });
	await assertNotSymlink(rootDir);

	const manifestPath = resolve(rootDir, MANIFEST_FILE);
	let previousManaged = new Set<string>();
	try {
		const rawManifest = JSON.parse(await readFile(manifestPath, "utf8")) as Partial<LocalVaultManifest>;
		if (Array.isArray(rawManifest.managedFiles)) {
			previousManaged = new Set(rawManifest.managedFiles);
		}
	} catch {
		// First sync or missing manifest.
	}

	const nextManaged = new Set<string>();
	for (const file of snapshot.files) {
		const fullPath = resolveSafeMirrorPath(rootDir, file.relativePath);
		await writeReadOnlyMirrorFile(fullPath, file.content);
		nextManaged.add(file.relativePath);
	}

	let removedFiles = 0;
	for (const oldRel of previousManaged) {
		if (nextManaged.has(oldRel)) continue;
		const oldFull = resolveSafeMirrorPath(rootDir, oldRel);
		const exists = await assertNotSymlink(oldFull);
		if (exists) {
			await chmod(oldFull, 0o600).catch(() => undefined);
			await unlink(oldFull).catch(() => undefined);
			removedFiles += 1;
		}
	}

	const nextManifest: LocalVaultManifest = {
		generatedAt: snapshot.generatedAt,
		organizationId: snapshot.organizationId,
		projectId: snapshot.projectId,
		managedFiles: [...nextManaged].sort(),
	};
	if (await assertNotSymlink(manifestPath)) {
		await chmod(manifestPath, 0o600).catch(() => undefined);
	}
	await writeFile(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`, { mode: 0o600 });

	return {
		targetDir: rootDir,
		organizationId: snapshot.organizationId,
		projectId: snapshot.projectId,
		generatedAt: snapshot.generatedAt,
		syncedFiles: nextManaged.size,
		removedFiles,
	};
}
