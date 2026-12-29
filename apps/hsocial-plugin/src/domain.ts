import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
	ALGORITHM_VERSION,
	type BrowserPlatform,
	browserPlatformSchema,
	type CaptureFailureCode,
	type CaptureStatus,
	type CitationSource,
	captureFailureCodeSchema,
	captureStatusSchema,
	citationSourceSchema,
	type FrozenMeasurementContract,
	MEASUREMENT_VERSION,
	measurementContractSchema,
	type QueryCaptureV2,
	queryCaptureV2Schema,
	type SemanticBrand,
	type SemanticObservation,
	validateSemanticObservation,
} from "@geo/evidence";
import {
	type AdoptedObservation,
	calculateEqualWeightedOverall,
	calculateVisibilityMetrics,
	type OverallVisibilityMetrics,
	pairedDrift,
	type RateKey,
	type VisibilityMetrics,
} from "@geo/metrics";
import { z } from "zod";
import { withWriteTx } from "./db";
import { renderReportCsv, renderReportHtml, renderReportMarkdown } from "./report-render";

export class GeoPluginError extends Error {
	constructor(
		readonly code: string,
		message: string,
		readonly detail?: unknown,
	) {
		super(message);
		this.name = "GeoPluginError";
	}
}

export type PromptIntent = "named" | "unbranded" | "comparison";

export type ScopedCompetitor = {
	id: string;
	name: string;
	aliases: string[];
	domain: string | null;
};

export type ScopedPrompt = {
	id: string;
	text: string;
	intent: PromptIntent;
	topic: string;
};

export type ProjectRecord = {
	id: string;
	name: string;
	brandName: string;
	aliases: string[];
	websiteUrl: string | null;
	domains: string[];
	industry: string;
	description: string;
	status: "draft" | "active" | "archived";
	activeScopeVersion: number;
	createdAt: string;
	updatedAt: string;
};

export type ScopeRecord = {
	id: string;
	projectId: string;
	version: number;
	competitors: ScopedCompetitor[];
	prompts: ScopedPrompt[];
	notes: string;
	createdAt: string;
};

export type PlatformPolicyRecord = {
	platform: BrowserPlatform;
	displayName: string;
	enabled: boolean;
	maxConcurrency: number;
	minIntervalSec: number;
	dailyCap: number;
	lastClaimedAt: string | null;
	activeLeases: number;
	queuedJobs: number;
	claimedToday: number;
};

export type BatchSummary = {
	id: string;
	projectId: string;
	kind: "quick_audit" | "baseline" | "retest";
	scopeVersion: number;
	status: "queued" | "running" | "complete" | "partial" | "failed";
	compareToBatchId: string | null;
	accountCategory: "anonymous" | "logged_in_user";
	platforms: BrowserPlatform[];
	plannedSamples: number;
	completedSamples: number;
	failedSamples: number;
	createdAt: string;
	completedAt: string | null;
	latestSnapshot: MetricSnapshotRecord | null;
};

export type MetricSnapshotRecord = {
	id: string;
	batchId: string;
	projectId: string;
	platformMetrics: Record<string, VisibilityMetrics>;
	overallMetrics: OverallVisibilityMetrics;
	intentBreakdown: Record<
		string,
		{
			label: string;
			answers: number;
			mentions: number;
			mentionRate: number | null;
			citations: number;
			citationRate: number | null;
		}
	>;
	drift: Record<string, ReturnType<typeof pairedDrift>> | null;
	createdAt: string;
};

export type DraftPurpose = "diagnosis" | "remediation" | "article" | "report_narrative";

export type DraftRecord = {
	id: string;
	projectId: string;
	batchId: string | null;
	purpose: DraftPurpose;
	title: string;
	summary: string;
	contentMd: string;
	structured: Record<string, unknown>;
	evidenceIds: string[];
	revision: number;
	contentHash: string;
	status: "awaiting_approval" | "approved" | "rejected";
	submittedBy: string;
	createdAt: string;
	decidedAt: string | null;
};

type FrozenBatchConfig = {
	projectId: string;
	brandName: string;
	aliases: string[];
	domains: string[];
	scopeVersion: number;
	competitors: ScopedCompetitor[];
	prompts: ScopedPrompt[];
	platforms: BrowserPlatform[];
	repeats: number;
	accountCategory: "anonymous" | "logged_in_user";
	adapterVersion: string;
};

const INTENT_LABELS: Record<PromptIntent, string> = {
	named: "点名品牌问题",
	unbranded: "不点名选型问题",
	comparison: "竞品横向对比问题",
};

const PLATFORM_URLS: Record<BrowserPlatform, string> = {
	chatgpt_web: "https://chatgpt.com/",
	yuanbao_web: "https://yuanbao.tencent.com/",
	deepseek_web: "https://chat.deepseek.com/",
	kimi_web: "https://kimi.moonshot.cn/",
	doubao_web: "https://www.doubao.com/",
	qwen_web: "https://tongyi.aliyun.com/",
	perplexity_web: "https://www.perplexity.ai/",
	claude_web: "https://claude.ai/",
	gemini_web: "https://gemini.google.com/",
};

function sha256(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function nowIso(): string {
	return new Date().toISOString();
}

function parseJson<T>(raw: unknown, fallback: T): T {
	if (typeof raw !== "string" || !raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function normalizeWebsiteDomain(websiteUrl: string | null | undefined, explicitDomains?: string[]): string[] {
	const set = new Set<string>();
	for (const d of explicitDomains ?? []) {
		const cleaned = d
			.trim()
			.toLowerCase()
			.replace(/^https?:\/\//, "")
			.replace(/\/.*$/, "")
			.replace(/^www\./, "");
		if (cleaned) set.add(cleaned);
	}
	if (websiteUrl) {
		try {
			const host = new URL(websiteUrl).hostname.toLowerCase().replace(/^www\./, "");
			if (host) set.add(host);
		} catch {
			// Ignore malformed optional URL; schema validation handles strict cases.
		}
	}
	return [...set];
}

function mapProjectRow(row: Record<string, unknown>): ProjectRecord {
	return {
		id: String(row.id),
		name: String(row.name),
		brandName: String(row.brand_name),
		aliases: parseJson<string[]>(row.aliases_json, []),
		websiteUrl: row.website_url ? String(row.website_url) : null,
		domains: parseJson<string[]>(row.domains_json, []),
		industry: String(row.industry ?? ""),
		description: String(row.description ?? ""),
		status: String(row.status) as ProjectRecord["status"],
		activeScopeVersion: Number(row.active_scope_version ?? 0),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
	};
}

function mapScopeRow(row: Record<string, unknown>): ScopeRecord {
	return {
		id: String(row.id),
		projectId: String(row.project_id),
		version: Number(row.version),
		competitors: parseJson<ScopedCompetitor[]>(row.competitors_json, []),
		prompts: parseJson<ScopedPrompt[]>(row.prompts_json, []),
		notes: String(row.notes ?? ""),
		createdAt: String(row.created_at),
	};
}

function mapSnapshotRow(row: Record<string, unknown>): MetricSnapshotRecord {
	return {
		id: String(row.id),
		batchId: String(row.batch_id),
		projectId: String(row.project_id),
		platformMetrics: parseJson<Record<string, VisibilityMetrics>>(row.platform_metrics_json, {}),
		overallMetrics: parseJson<OverallVisibilityMetrics>(row.overall_metrics_json, {} as OverallVisibilityMetrics),
		intentBreakdown: parseJson<MetricSnapshotRecord["intentBreakdown"]>(row.intent_breakdown_json, {}),
		drift: row.drift_json ? parseJson<MetricSnapshotRecord["drift"]>(row.drift_json, null) : null,
		createdAt: String(row.created_at),
	};
}

function mapDraftRow(row: Record<string, unknown>): DraftRecord {
	return {
		id: String(row.id),
		projectId: String(row.project_id),
		batchId: row.batch_id ? String(row.batch_id) : null,
		purpose: String(row.purpose) as DraftPurpose,
		title: String(row.title),
		summary: String(row.summary ?? ""),
		contentMd: String(row.content_md),
		structured: parseJson<Record<string, unknown>>(row.structured_json, {}),
		evidenceIds: parseJson<string[]>(row.evidence_ids_json, []),
		revision: Number(row.revision ?? 1),
		contentHash: String(row.content_hash),
		status: String(row.status) as DraftRecord["status"],
		submittedBy: String(row.submitted_by ?? "mcp_agent"),
		createdAt: String(row.created_at),
		decidedAt: row.decided_at ? String(row.decided_at) : null,
	};
}

function requireProject(db: DatabaseSync, projectId: string): ProjectRecord {
	const row = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as Record<string, unknown> | undefined;
	if (!row) throw new GeoPluginError("NOT_FOUND", `客户项目不存在：${projectId}`);
	return mapProjectRow(row);
}

function getLatestSnapshotForBatch(db: DatabaseSync, batchId: string): MetricSnapshotRecord | null {
	const row = db
		.prepare("SELECT * FROM metric_snapshots WHERE batch_id = ? ORDER BY created_at DESC LIMIT 1")
		.get(batchId) as Record<string, unknown> | undefined;
	return row ? mapSnapshotRow(row) : null;
}

function buildMeasurementContract(
	batchId: string,
	repeats: number,
	mode: "quick" | "formal",
): FrozenMeasurementContract {
	const windows =
		repeats === 1
			? ["PT0M"]
			: repeats === 3
				? ["PT0M", "PT240M", "PT1440M"]
				: Array.from({ length: repeats }, (_, idx) => `PT${Math.round((idx * 1440) / Math.max(1, repeats - 1))}M`);
	return measurementContractSchema.parse({
		contractVersion: MEASUREMENT_VERSION,
		sampling: {
			mode,
			repeats,
			executionWindows: windows,
			minimumSuccessfulRepeatsPerPrompt: 1,
			minimumPromptCoverage: mode === "quick" ? 0.5 : 0.8,
		},
		semantic: {
			schemaVersion: "geo.semantic-observation.v1",
			promptVersion: "semantic.atomic.v1",
			modelProvider: "mcp_agent",
			modelId: "local-mcp-agent",
			modelRevision: null,
			endpoint: "mcp://zz-geo",
			validatorVersion: "semantic.evidence.v1",
			adjudicationPolicyVersion: "independent-agreement.v1",
		},
		metrics: {
			algorithmVersion: ALGORITHM_VERSION,
			intervalMethod: "cluster-bootstrap-percentile",
			bootstrapIterations: 2000,
			bootstrapSeed: batchId,
			minimumEligiblePrompts: 2,
			minimumParseCoverage: 0.8,
			maximumIntervalWidth: 0.3,
			reportabilityPolicyVersion: "coverage-gates.v1",
			driftPolicyVersion: "paired-delta95.v1",
		},
		surfaces: {
			api: { enabled: false },
			consumerApp: { enabled: true, contractVersion: "agent-browser.v1" },
		},
	});
}

function buildBrandWhitelist(project: ProjectRecord, competitors: ScopedCompetitor[]): SemanticBrand[] {
	return [
		{ id: project.id, name: project.brandName, aliases: project.aliases },
		...competitors.map((c) => ({ id: c.id, name: c.name, aliases: c.aliases })),
	];
}

// ---------------------------------------------------------------------------
// Projects & Scopes
// ---------------------------------------------------------------------------

const createProjectSchema = z.object({
	name: z.string().trim().min(1).max(80),
	brandName: z.string().trim().min(1).max(80).optional(),
	aliases: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
	websiteUrl: z.url().max(300).optional(),
	domains: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
	industry: z.string().trim().max(80).optional(),
	description: z.string().trim().max(500).optional(),
});

export function createProject(db: DatabaseSync, raw: unknown): ProjectRecord {
	const input = createProjectSchema.parse(raw);
	const now = nowIso();
	const id = `prj_${randomUUID().slice(0, 12)}`;
	const brandName = input.brandName ?? input.name;
	const domains = normalizeWebsiteDomain(input.websiteUrl, input.domains);
	const aliases = [...new Set((input.aliases ?? []).map((s) => s.trim()).filter(Boolean))];
	withWriteTx(db, () => {
		db.prepare(`
			INSERT INTO projects (id, name, brand_name, aliases_json, website_url, domains_json, industry, description, status, active_scope_version, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', 0, ?, ?)
		`).run(
			id,
			input.name,
			brandName,
			JSON.stringify(aliases),
			input.websiteUrl ?? null,
			JSON.stringify(domains),
			input.industry ?? "",
			input.description ?? "",
			now,
			now,
		);
	});
	return requireProject(db, id);
}

export function listProjects(
	db: DatabaseSync,
	includeArchived = false,
): Array<ProjectRecord & { latestBatch: BatchSummary | null; pendingApprovals: number }> {
	const rows = (
		includeArchived
			? db.prepare("SELECT * FROM projects ORDER BY updated_at DESC").all()
			: db.prepare("SELECT * FROM projects WHERE status != 'archived' ORDER BY updated_at DESC").all()
	) as Array<Record<string, unknown>>;
	return rows.map((row) => {
		const project = mapProjectRow(row);
		const batches = listBatches(db, project.id, 1);
		const pending = db
			.prepare("SELECT COUNT(*) AS cnt FROM drafts WHERE project_id = ? AND status = 'awaiting_approval'")
			.get(project.id) as { cnt: number };
		return { ...project, latestBatch: batches[0] ?? null, pendingApprovals: Number(pending?.cnt ?? 0) };
	});
}

export function getProjectDetail(db: DatabaseSync, projectId: string) {
	const project = requireProject(db, projectId);
	const scopeRow = db
		.prepare("SELECT * FROM project_scopes WHERE project_id = ? ORDER BY version DESC LIMIT 1")
		.get(projectId) as Record<string, unknown> | undefined;
	const scope = scopeRow ? mapScopeRow(scopeRow) : null;
	const batches = listBatches(db, projectId, 20);
	const audits = listWebsiteAudits(db, projectId, 10);
	const knowledge = listKnowledgeNotes(db, projectId, 50);
	const pendingCount = db
		.prepare("SELECT COUNT(*) AS cnt FROM drafts WHERE project_id = ? AND status = 'awaiting_approval'")
		.get(projectId) as { cnt: number };
	return {
		project,
		scope,
		brands: buildBrandWhitelist(project, scope?.competitors ?? []),
		batches,
		audits,
		knowledge,
		pendingApprovals: Number(pendingCount?.cnt ?? 0),
	};
}

export function archiveProject(db: DatabaseSync, projectId: string): ProjectRecord {
	const project = requireProject(db, projectId);
	if (project.status === "archived") return project;
	const activeJobs = db
		.prepare("SELECT COUNT(*) AS cnt FROM capture_jobs WHERE project_id = ? AND status IN ('queued', 'leased')")
		.get(projectId) as { cnt: number };
	if (Number(activeJobs?.cnt ?? 0) > 0) {
		throw new GeoPluginError("CONFLICT", "该项目仍有未完成的采集任务，请先等待任务收敛后再封档");
	}
	withWriteTx(db, () => {
		db.prepare("UPDATE projects SET status = 'archived', updated_at = ? WHERE id = ?").run(nowIso(), projectId);
	});
	return requireProject(db, projectId);
}

const confirmScopeSchema = z.object({
	projectId: z.string().min(1),
	aliases: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
	websiteUrl: z.url().max(300).optional(),
	domains: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
	competitors: z
		.array(
			z.object({
				id: z.string().trim().min(1).max(64).optional(),
				name: z.string().trim().min(1).max(80),
				aliases: z.array(z.string().trim().min(1).max(60)).max(15).optional(),
				domain: z.string().trim().max(120).nullable().optional(),
			}),
		)
		.max(30)
		.default([]),
	prompts: z
		.array(
			z.object({
				id: z.string().trim().min(1).max(64).optional(),
				text: z.string().trim().min(2).max(500),
				intent: z.enum(["named", "unbranded", "comparison"]).default("unbranded"),
				topic: z.string().trim().max(60).optional(),
			}),
		)
		.min(1)
		.max(100),
	notes: z.string().trim().max(500).optional(),
});

export function confirmProjectScope(db: DatabaseSync, raw: unknown): { project: ProjectRecord; scope: ScopeRecord } {
	const input = confirmScopeSchema.parse(raw);
	const project = requireProject(db, input.projectId);
	if (project.status === "archived") {
		throw new GeoPluginError("PROJECT_ARCHIVED", "项目已封档，禁止修改监测范围");
	}
	const prevRow = db
		.prepare("SELECT * FROM project_scopes WHERE project_id = ? ORDER BY version DESC LIMIT 1")
		.get(project.id) as Record<string, unknown> | undefined;
	const prevScope = prevRow ? mapScopeRow(prevRow) : null;
	const nextVersion = (prevScope?.version ?? 0) + 1;

	const competitors: ScopedCompetitor[] = input.competitors.map((comp) => {
		const matched = prevScope?.competitors.find(
			(old) =>
				(comp.id && old.id === comp.id) ||
				old.name.toLowerCase() === comp.name.toLowerCase() ||
				(comp.domain && old.domain && old.domain.toLowerCase() === comp.domain.toLowerCase()),
		);
		return {
			id: matched?.id ?? comp.id ?? `comp_${randomUUID().slice(0, 8)}`,
			name: comp.name,
			aliases: [...new Set((comp.aliases ?? []).map((a) => a.trim()).filter(Boolean))],
			domain: comp.domain
				? comp.domain
						.trim()
						.toLowerCase()
						.replace(/^www\./, "")
				: null,
		};
	});

	const prompts: ScopedPrompt[] = input.prompts.map((prompt) => {
		const matched = prevScope?.prompts.find(
			(old) => (prompt.id && old.id === prompt.id) || old.text.trim() === prompt.text.trim(),
		);
		return {
			id: matched?.id ?? prompt.id ?? `q_${randomUUID().slice(0, 8)}`,
			text: prompt.text.trim(),
			intent: prompt.intent,
			topic: prompt.topic?.trim() || "核心选型",
		};
	});

	const now = nowIso();
	const scopeId = `scp_${randomUUID().slice(0, 12)}`;
	const nextAliases = input.aliases ? [...new Set(input.aliases)] : project.aliases;
	const nextWebsite = input.websiteUrl ?? project.websiteUrl;
	const nextDomains =
		input.domains || input.websiteUrl
			? normalizeWebsiteDomain(nextWebsite, input.domains ?? project.domains)
			: project.domains;

	withWriteTx(db, () => {
		db.prepare(`
			INSERT INTO project_scopes (id, project_id, version, competitors_json, prompts_json, notes, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
		`).run(
			scopeId,
			project.id,
			nextVersion,
			JSON.stringify(competitors),
			JSON.stringify(prompts),
			input.notes ?? "",
			now,
		);
		db.prepare(`
			UPDATE projects
			SET aliases_json = ?, website_url = ?, domains_json = ?, status = 'active', active_scope_version = ?, updated_at = ?
			WHERE id = ?
		`).run(JSON.stringify(nextAliases), nextWebsite, JSON.stringify(nextDomains), nextVersion, now, project.id);
	});

	const updatedScope = mapScopeRow(
		db.prepare("SELECT * FROM project_scopes WHERE id = ?").get(scopeId) as Record<string, unknown>,
	);
	return { project: requireProject(db, project.id), scope: updatedScope };
}

// ---------------------------------------------------------------------------
// Browser Platform Policies & Cross-Customer Leases
// ---------------------------------------------------------------------------

function expireStaleLeases(db: DatabaseSync, now: string): void {
	db.prepare(`
		UPDATE capture_jobs
		SET status = 'queued', lease_id = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
		WHERE status = 'leased' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?
	`).run(now, now);
}

export function listBrowserPlatformsStatus(db: DatabaseSync): PlatformPolicyRecord[] {
	const now = nowIso();
	withWriteTx(db, () => expireStaleLeases(db, now));
	const todayPrefix = now.slice(0, 10);
	const rows = db.prepare("SELECT * FROM browser_platform_policies ORDER BY platform ASC").all() as Array<
		Record<string, unknown>
	>;
	return rows.map((row) => {
		const platform = String(row.platform) as BrowserPlatform;
		const active = db
			.prepare("SELECT COUNT(*) AS cnt FROM capture_jobs WHERE platform = ? AND status = 'leased'")
			.get(platform) as { cnt: number };
		const queued = db
			.prepare("SELECT COUNT(*) AS cnt FROM capture_jobs WHERE platform = ? AND status = 'queued'")
			.get(platform) as { cnt: number };
		const today = db
			.prepare("SELECT COUNT(*) AS cnt FROM query_captures WHERE platform = ? AND captured_at >= ?")
			.get(platform, `${todayPrefix}T00:00:00.000Z`) as { cnt: number };
		return {
			platform,
			displayName: String(row.display_name),
			enabled: Number(row.enabled) === 1,
			maxConcurrency: Number(row.max_concurrency),
			minIntervalSec: Number(row.min_interval_sec),
			dailyCap: Number(row.daily_cap),
			lastClaimedAt: row.last_claimed_at ? String(row.last_claimed_at) : null,
			activeLeases: Number(active?.cnt ?? 0),
			queuedJobs: Number(queued?.cnt ?? 0),
			claimedToday: Number(today?.cnt ?? 0),
		};
	});
}

const updatePolicySchema = z.object({
	platform: browserPlatformSchema,
	enabled: z.boolean().optional(),
	maxConcurrency: z.int().min(1).max(10).optional(),
	minIntervalSec: z.int().min(0).max(3600).optional(),
	dailyCap: z.int().min(1).max(5000).optional(),
});

export function updateBrowserPlatformPolicy(db: DatabaseSync, raw: unknown): PlatformPolicyRecord {
	const input = updatePolicySchema.parse(raw);
	const existing = db.prepare("SELECT * FROM browser_platform_policies WHERE platform = ?").get(input.platform) as
		| Record<string, unknown>
		| undefined;
	if (!existing) throw new GeoPluginError("NOT_FOUND", `未知平台：${input.platform}`);
	withWriteTx(db, () => {
		db.prepare(`
			UPDATE browser_platform_policies
			SET enabled = ?, max_concurrency = ?, min_interval_sec = ?, daily_cap = ?, updated_at = ?
			WHERE platform = ?
		`).run(
			input.enabled === undefined ? Number(existing.enabled) : input.enabled ? 1 : 0,
			input.maxConcurrency ?? Number(existing.max_concurrency),
			input.minIntervalSec ?? Number(existing.min_interval_sec),
			input.dailyCap ?? Number(existing.daily_cap),
			nowIso(),
			input.platform,
		);
	});
	const refreshed = listBrowserPlatformsStatus(db).find((p) => p.platform === input.platform);
	if (!refreshed) throw new GeoPluginError("NOT_FOUND", `平台不存在：${input.platform}`);
	return refreshed;
}

// ---------------------------------------------------------------------------
// Batches, Capture Leasing & Immutable Captures
// ---------------------------------------------------------------------------

const createBatchSchema = z.object({
	projectId: z.string().min(1),
	kind: z.enum(["quick_audit", "baseline", "retest"]),
	platforms: z.array(browserPlatformSchema).min(1).max(9).optional(),
	repeats: z.int().min(1).max(5).optional(),
	accountCategory: z.enum(["anonymous", "logged_in_user"]).default("anonymous"),
	compareToBatchId: z.string().min(1).optional(),
});

function resolveBatchConfig(
	db: DatabaseSync,
	project: ProjectRecord,
	input: z.infer<typeof createBatchSchema>,
): FrozenBatchConfig {
	if (input.kind === "retest") {
		if (!input.compareToBatchId) {
			throw new GeoPluginError("INVALID_ARGUMENT", "复测批次（retest）必须指定 compareToBatchId 对应的基线批次");
		}
		const baseRow = db
			.prepare("SELECT * FROM experiment_batches WHERE id = ? AND project_id = ?")
			.get(input.compareToBatchId, project.id) as Record<string, unknown> | undefined;
		if (!baseRow) throw new GeoPluginError("NOT_FOUND", `未找到同客户基线批次：${input.compareToBatchId}`);
		if (String(baseRow.kind) !== "baseline") {
			throw new GeoPluginError("INVALID_ARGUMENT", "复测只能对照 baseline 基线批次，不可对照快审或复测");
		}
		if (!["complete", "partial"].includes(String(baseRow.status))) {
			throw new GeoPluginError("CONFLICT", "基线批次尚未完成，暂不可创建同配置复测");
		}
		return parseJson<FrozenBatchConfig>(baseRow.frozen_config_json, {} as FrozenBatchConfig);
	}

	const scopeRow = db
		.prepare("SELECT * FROM project_scopes WHERE project_id = ? AND version = ?")
		.get(project.id, project.activeScopeVersion) as Record<string, unknown> | undefined;
	if (!scopeRow) throw new GeoPluginError("CONFLICT", "请先调用 geo_confirm_project_scope 确认监测范围并激活客户");
	const scope = mapScopeRow(scopeRow);
	const platforms = [...new Set(input.platforms ?? ["chatgpt_web", "yuanbao_web"])] as BrowserPlatform[];
	const repeats = input.kind === "quick_audit" ? 1 : (input.repeats ?? 1);
	return {
		projectId: project.id,
		brandName: project.brandName,
		aliases: project.aliases,
		domains: project.domains,
		scopeVersion: scope.version,
		competitors: scope.competitors,
		prompts: scope.prompts,
		platforms,
		repeats,
		accountCategory: input.accountCategory,
		adapterVersion: "agent-browser.v1",
	};
}

export function createCaptureBatch(db: DatabaseSync, raw: unknown): BatchSummary {
	const input = createBatchSchema.parse(raw);
	const project = requireProject(db, input.projectId);
	if (project.status !== "active") {
		throw new GeoPluginError("CONFLICT", `项目当前状态为 ${project.status}，请先激活监测范围且未封档`);
	}
	const frozen = resolveBatchConfig(db, project, input);
	const batchId = `bat_${randomUUID().slice(0, 12)}`;
	const mode: "quick" | "formal" = frozen.repeats === 1 ? "quick" : "formal";
	const contract = buildMeasurementContract(batchId, frozen.repeats, mode);
	const now = nowIso();
	const plannedSamples = frozen.prompts.length * frozen.platforms.length * frozen.repeats;

	withWriteTx(db, () => {
		db.prepare(`
			INSERT INTO experiment_batches
				(id, project_id, kind, scope_version, status, compare_to_batch_id, account_category, platforms_json, frozen_config_json, contract_json, planned_samples, created_at)
			VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)
		`).run(
			batchId,
			project.id,
			input.kind,
			frozen.scopeVersion,
			input.kind === "retest" ? (input.compareToBatchId ?? null) : null,
			frozen.accountCategory,
			JSON.stringify(frozen.platforms),
			JSON.stringify(frozen),
			JSON.stringify(contract),
			plannedSamples,
			now,
		);
		const insertJob = db.prepare(`
			INSERT INTO capture_jobs
				(id, batch_id, project_id, prompt_id, prompt_text, prompt_intent, platform, attempt, sample_key, status, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
		`);
		for (const platform of frozen.platforms) {
			for (const prompt of frozen.prompts) {
				for (let attempt = 1; attempt <= frozen.repeats; attempt += 1) {
					const sampleKey = `${platform}:${prompt.id}:${attempt}`;
					insertJob.run(
						`job_${randomUUID().slice(0, 12)}`,
						batchId,
						project.id,
						prompt.id,
						prompt.text,
						prompt.intent,
						platform,
						attempt,
						sampleKey,
						now,
						now,
					);
				}
			}
		}
		db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, project.id);
	});

	return getBatchSummary(db, batchId);
}

export function listBatches(db: DatabaseSync, projectId: string, limit = 20): BatchSummary[] {
	const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
	const rows = db
		.prepare("SELECT * FROM experiment_batches WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
		.all(projectId, safeLimit) as Array<Record<string, unknown>>;
	return rows.map((row) => {
		const id = String(row.id);
		return {
			id,
			projectId: String(row.project_id),
			kind: String(row.kind) as BatchSummary["kind"],
			scopeVersion: Number(row.scope_version),
			status: String(row.status) as BatchSummary["status"],
			compareToBatchId: row.compare_to_batch_id ? String(row.compare_to_batch_id) : null,
			accountCategory: String(row.account_category) as BatchSummary["accountCategory"],
			platforms: parseJson<BrowserPlatform[]>(row.platforms_json, []),
			plannedSamples: Number(row.planned_samples),
			completedSamples: Number(row.completed_samples),
			failedSamples: Number(row.failed_samples),
			createdAt: String(row.created_at),
			completedAt: row.completed_at ? String(row.completed_at) : null,
			latestSnapshot: getLatestSnapshotForBatch(db, id),
		};
	});
}

function getBatchSummary(db: DatabaseSync, batchId: string): BatchSummary {
	const row = db.prepare("SELECT * FROM experiment_batches WHERE id = ?").get(batchId) as
		| Record<string, unknown>
		| undefined;
	if (!row) throw new GeoPluginError("NOT_FOUND", `批次不存在：${batchId}`);
	return {
		id: String(row.id),
		projectId: String(row.project_id),
		kind: String(row.kind) as BatchSummary["kind"],
		scopeVersion: Number(row.scope_version),
		status: String(row.status) as BatchSummary["status"],
		compareToBatchId: row.compare_to_batch_id ? String(row.compare_to_batch_id) : null,
		accountCategory: String(row.account_category) as BatchSummary["accountCategory"],
		platforms: parseJson<BrowserPlatform[]>(row.platforms_json, []),
		plannedSamples: Number(row.planned_samples),
		completedSamples: Number(row.completed_samples),
		failedSamples: Number(row.failed_samples),
		createdAt: String(row.created_at),
		completedAt: row.completed_at ? String(row.completed_at) : null,
		latestSnapshot: getLatestSnapshotForBatch(db, String(row.id)),
	};
}

const claimLeaseSchema = z.object({
	workerId: z.string().trim().min(1).max(80),
	projectId: z.string().min(1).optional(),
	batchId: z.string().min(1).optional(),
	platforms: z.array(browserPlatformSchema).min(1).max(9).optional(),
	leaseTtlSec: z.int().min(30).max(900).default(240),
});

function checkPlatformEligibility(
	db: DatabaseSync,
	platform: BrowserPlatform,
	nowDate: Date,
	todayStart: string,
):
	| { ok: true }
	| {
			ok: false;
			reason: "platform_busy" | "platform_cooldown" | "daily_cap_reached" | "platform_disabled";
			retrySec: number;
	  } {
	const policy = db.prepare("SELECT * FROM browser_platform_policies WHERE platform = ?").get(platform) as
		| Record<string, unknown>
		| undefined;
	if (!policy || Number(policy.enabled) !== 1) return { ok: false, reason: "platform_disabled", retrySec: 30 };

	const active = db
		.prepare("SELECT COUNT(*) AS cnt FROM capture_jobs WHERE platform = ? AND status = 'leased'")
		.get(platform) as { cnt: number };
	if (Number(active.cnt) >= Number(policy.max_concurrency)) {
		return { ok: false, reason: "platform_busy", retrySec: 15 };
	}

	const todayCount = db
		.prepare("SELECT COUNT(*) AS cnt FROM query_captures WHERE platform = ? AND captured_at >= ?")
		.get(platform, todayStart) as { cnt: number };
	if (Number(todayCount.cnt) >= Number(policy.daily_cap)) {
		return { ok: false, reason: "daily_cap_reached", retrySec: 300 };
	}

	if (policy.last_claimed_at) {
		const elapsedSec = (nowDate.getTime() - Date.parse(String(policy.last_claimed_at))) / 1000;
		const waitSec = Math.ceil(Number(policy.min_interval_sec) - elapsedSec);
		if (waitSec > 0) return { ok: false, reason: "platform_cooldown", retrySec: waitSec };
	}
	return { ok: true };
}

function queryCandidateCaptureJobs(
	db: DatabaseSync,
	input: z.infer<typeof claimLeaseSchema>,
): Array<Record<string, unknown>> {
	const clauses: string[] = ["j.status = 'queued'"];
	const args: Array<string | number> = [];
	if (input.projectId) {
		clauses.push("j.project_id = ?");
		args.push(input.projectId);
	}
	if (input.batchId) {
		clauses.push("j.batch_id = ?");
		args.push(input.batchId);
	}
	if (input.platforms?.length) {
		clauses.push(`j.platform IN (${input.platforms.map(() => "?").join(",")})`);
		args.push(...input.platforms);
	}
	return db
		.prepare(`
			SELECT j.*, b.account_category, p.brand_name, p.website_url
			FROM capture_jobs j
			JOIN experiment_batches b ON b.id = j.batch_id
			JOIN projects p ON p.id = j.project_id
			WHERE ${clauses.join(" AND ")}
			ORDER BY j.created_at ASC
			LIMIT 50
		`)
		.all(...args) as Array<Record<string, unknown>>;
}

export function claimBrowserCapture(db: DatabaseSync, raw: unknown) {
	const input = claimLeaseSchema.parse(raw);
	return withWriteTx(db, () => {
		const nowDate = new Date();
		const now = nowDate.toISOString();
		const todayStart = `${now.slice(0, 10)}T00:00:00.000Z`;
		expireStaleLeases(db, now);

		const candidates = queryCandidateCaptureJobs(db, input);
		if (!candidates.length) {
			return { claimed: false as const, reason: "queue_empty" as const, retryAfterSeconds: 0 };
		}

		let minRetrySec = 30;
		let blockedReason: "platform_busy" | "platform_cooldown" | "daily_cap_reached" | "platform_disabled" =
			"platform_busy";

		for (const job of candidates) {
			const platform = String(job.platform) as BrowserPlatform;
			const check = checkPlatformEligibility(db, platform, nowDate, todayStart);
			if (!check.ok) {
				blockedReason = check.reason;
				minRetrySec =
					check.reason === "daily_cap_reached"
						? Math.max(minRetrySec, check.retrySec)
						: Math.min(minRetrySec, check.retrySec);
				continue;
			}

			const leaseId = `lse_${randomUUID().slice(0, 14)}`;
			const nextGen = Number(job.lease_generation ?? 0) + 1;
			const expiresAt = new Date(nowDate.getTime() + input.leaseTtlSec * 1000).toISOString();

			db.prepare(`
				UPDATE capture_jobs
				SET status = 'leased', lease_id = ?, lease_generation = ?, lease_owner = ?, lease_expires_at = ?, updated_at = ?
				WHERE id = ? AND status = 'queued'
			`).run(leaseId, nextGen, input.workerId, expiresAt, now, String(job.id));
			db.prepare("UPDATE browser_platform_policies SET last_claimed_at = ?, updated_at = ? WHERE platform = ?").run(
				now,
				now,
				platform,
			);
			db.prepare("UPDATE experiment_batches SET status = 'running' WHERE id = ? AND status = 'queued'").run(
				String(job.batch_id),
			);

			return {
				claimed: true as const,
				lease: { jobId: String(job.id), leaseId, leaseGeneration: nextGen, workerId: input.workerId, expiresAt },
				job: {
					jobId: String(job.id),
					batchId: String(job.batch_id),
					projectId: String(job.project_id),
					brandName: String(job.brand_name),
					platform,
					platformUrl: PLATFORM_URLS[platform],
					promptId: String(job.prompt_id),
					promptText: String(job.prompt_text),
					promptIntent: String(job.prompt_intent),
					attempt: Number(job.attempt),
					sampleKey: String(job.sample_key),
					accountCategory: String(job.account_category),
				},
				isolationPolicy: {
					contextMode: "fresh_isolated_context",
					reusePreviousChat: false,
					onCaptchaOrLoginWall: "stop_and_report_honestly_never_bypass",
				},
			};
		}

		return { claimed: false as const, reason: blockedReason, retryAfterSeconds: Math.max(1, minRetrySec) };
	});
}

const releaseLeaseSchema = z.object({
	jobId: z.string().min(1),
	leaseId: z.string().min(1),
	leaseGeneration: z.int().positive(),
	workerId: z.string().min(1),
});

export function releaseBrowserCapture(db: DatabaseSync, raw: unknown): { released: boolean } {
	const input = releaseLeaseSchema.parse(raw);
	return withWriteTx(db, () => {
		const res = db
			.prepare(`
				UPDATE capture_jobs
				SET status = 'queued', lease_id = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
				WHERE id = ? AND status = 'leased' AND lease_id = ? AND lease_generation = ? AND lease_owner = ?
			`)
			.run(nowIso(), input.jobId, input.leaseId, input.leaseGeneration, input.workerId);
		return { released: Number(res.changes ?? 0) > 0 };
	});
}

const submitCaptureSchema = z.object({
	batchId: z.string().min(1),
	jobId: z.string().min(1),
	leaseId: z.string().min(1),
	leaseGeneration: z.int().positive(),
	workerId: z.string().min(1),
	status: captureStatusSchema,
	answerText: z.string().nullable().optional(),
	pageUrl: z.url().optional(),
	sources: z
		.array(
			z.object({
				url: z.url(),
				title: z.string().trim().min(1).nullable().optional(),
				position: z.int().positive().optional(),
				isCitation: z.boolean().default(true),
			}),
		)
		.max(200)
		.default([]),
	queryFanOut: z.array(z.string().trim().min(1)).max(30).default([]),
	sourceVisibility: z.enum(["available", "partial", "unavailable"]).optional(),
	fanoutVisibility: z.enum(["available", "partial", "unavailable"]).default("unavailable"),
	failureCode: captureFailureCodeSchema.nullable().optional(),
	failureMessage: z.string().trim().max(500).nullable().optional(),
	latencyMs: z.int().nonnegative().default(0),
	model: z.string().trim().min(1).max(80).default("web-default"),
});

function inferFailureCode(status: CaptureStatus, provided?: CaptureFailureCode | null): CaptureFailureCode | null {
	if (status === "complete") return null;
	if (provided) return provided;
	if (status === "login_required" || status === "auth_required") return "login_expired";
	if (status === "challenge_required") return "verification_required";
	if (status === "rate_limited") return "rate_limited";
	if (status === "timeout") return "answer_timeout";
	if (status === "no_answer") return "no_answer";
	if (status === "page_contract_changed") return "page_contract_changed";
	return "unknown";
}

function convergeBatchStatus(db: DatabaseSync, batchId: string, now: string): string {
	const counts = db
		.prepare(`
			SELECT
				SUM(CASE WHEN status = 'complete' THEN 1 ELSE 0 END) AS ok_cnt,
				SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS fail_cnt,
				SUM(CASE WHEN status IN ('queued', 'leased') THEN 1 ELSE 0 END) AS open_cnt
			FROM capture_jobs WHERE batch_id = ?
		`)
		.get(batchId) as { ok_cnt: number; fail_cnt: number; open_cnt: number };
	const completed = Number(counts.ok_cnt ?? 0);
	const failed = Number(counts.fail_cnt ?? 0);
	const open = Number(counts.open_cnt ?? 0);
	const nextStatus =
		open > 0 ? "running" : completed > 0 && failed === 0 ? "complete" : completed > 0 ? "partial" : "failed";
	db.prepare(`
		UPDATE experiment_batches
		SET completed_samples = ?, failed_samples = ?, status = ?, completed_at = ?
		WHERE id = ?
	`).run(completed, failed, nextStatus, open === 0 ? now : null, batchId);
	return nextStatus;
}

function assertValidActiveLease(
	job: Record<string, unknown>,
	input: z.infer<typeof submitCaptureSchema>,
	now: string,
): void {
	const leaseExpired = Boolean(job.lease_expires_at && String(job.lease_expires_at) <= now);
	const mismatch =
		String(job.status) !== "leased" ||
		String(job.lease_id) !== input.leaseId ||
		Number(job.lease_generation) !== input.leaseGeneration ||
		String(job.lease_owner) !== input.workerId;
	if (mismatch || leaseExpired) {
		throw new GeoPluginError("GEO_LEASE_EXPIRED", "采集租约已过期或与当前执行者不匹配，请重新领取租约");
	}
}

function buildValidatedCaptureRecord(
	job: Record<string, unknown>,
	input: z.infer<typeof submitCaptureSchema>,
	captureId: string,
	answerText: string | null,
	contentHash: string | null,
	now: string,
): {
	captureRecord: QueryCaptureV2;
	normalizedSources: CitationSource[];
	pageUrl: string;
	sourceVisibility: string;
	failureCode: CaptureFailureCode | null;
} {
	const platform = String(job.platform) as BrowserPlatform;
	const normalizedSources: CitationSource[] = input.sources.map((src, idx) =>
		citationSourceSchema.parse({
			url: src.url,
			domain: new URL(src.url).hostname.toLowerCase().replace(/^www\./, ""),
			title: src.title ?? null,
			position: src.position ?? idx + 1,
			isCitation: src.isCitation,
		}),
	);
	const pageUrl = input.pageUrl ?? PLATFORM_URLS[platform];
	const sourceVisibility = input.sourceVisibility ?? (normalizedSources.length > 0 ? "available" : "unavailable");
	const failureCode = inferFailureCode(input.status, input.failureCode);

	const captureRecord: QueryCaptureV2 = queryCaptureV2Schema.parse({
		schemaVersion: "geo.query-capture.v2",
		captureId,
		jobId: input.jobId,
		sampleKey: String(job.sample_key),
		projectId: String(job.project_id),
		promptId: String(job.prompt_id),
		prompt: String(job.prompt_text),
		engine: platform,
		captureMode: "agent_browser",
		attempt: Number(job.attempt),
		capturedAt: now,
		locale: "zh-CN",
		region: "CN",
		status: input.status,
		answerText,
		brandMatches: [],
		sources: normalizedSources,
		queryFanOut: input.queryFanOut,
		sourceVisibility,
		fanoutVisibility: input.fanoutVisibility,
		evidence: { endpoint: pageUrl, rawResponseObjectKey: null, requestId: input.leaseId },
		model: input.model,
		protocol: "agent-browser.v1",
		searchToolVersion: "browser-web.v1",
		adapterVersion: "agent-browser.v1",
		executorId: input.workerId,
		usage: null,
		costMicros: 0,
		latencyMs: input.latencyMs,
		contentHash,
		failureCode,
		failureMessage: input.status === "complete" ? null : (input.failureMessage ?? input.status),
	});
	return { captureRecord, normalizedSources, pageUrl, sourceVisibility, failureCode };
}

export function submitBatchCapture(db: DatabaseSync, raw: unknown) {
	const input = submitCaptureSchema.parse(raw);
	return withWriteTx(db, () => {
		const now = nowIso();
		const job = db
			.prepare("SELECT * FROM capture_jobs WHERE id = ? AND batch_id = ?")
			.get(input.jobId, input.batchId) as Record<string, unknown> | undefined;
		if (!job) throw new GeoPluginError("NOT_FOUND", `采集任务不存在：${input.jobId}`);

		const answerText = input.status === "complete" ? input.answerText?.trim() || null : null;
		const contentHash = answerText ? sha256(answerText) : null;

		const existingCapture = db.prepare("SELECT * FROM query_captures WHERE job_id = ?").get(input.jobId) as
			| Record<string, unknown>
			| undefined;
		if (existingCapture) {
			if (existingCapture.content_hash === contentHash && existingCapture.status === input.status) {
				return {
					captureId: String(existingCapture.id),
					idempotentReplay: true,
					batchStatus: getBatchSummary(db, input.batchId).status,
				};
			}
			throw new GeoPluginError("CONFLICT", "该样本已有不可变证据记录，严禁覆写，请新建批次复测");
		}

		assertValidActiveLease(job, input, now);
		const captureId = `cap_${randomUUID().slice(0, 12)}`;
		const built = buildValidatedCaptureRecord(job, input, captureId, answerText, contentHash, now);

		db.prepare(`
			INSERT INTO query_captures (
				id, batch_id, job_id, project_id, prompt_id, prompt_text, prompt_intent, platform, attempt, sample_key,
				status, answer_text, sources_json, query_fan_out_json, source_visibility, fanout_visibility, page_url,
				content_hash, failure_code, failure_message, latency_ms, captured_at, raw_record_json
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`).run(
			captureId,
			input.batchId,
			input.jobId,
			String(job.project_id),
			String(job.prompt_id),
			String(job.prompt_text),
			String(job.prompt_intent),
			String(job.platform),
			Number(job.attempt),
			String(job.sample_key),
			input.status,
			answerText,
			JSON.stringify(built.normalizedSources),
			JSON.stringify(input.queryFanOut),
			built.sourceVisibility,
			input.fanoutVisibility,
			built.pageUrl,
			contentHash,
			built.failureCode,
			built.captureRecord.failureMessage,
			input.latencyMs,
			now,
			JSON.stringify(built.captureRecord),
		);

		db.prepare(`
			UPDATE capture_jobs
			SET status = ?, lease_id = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
			WHERE id = ?
		`).run(input.status === "complete" ? "complete" : "failed", now, input.jobId);

		const batchStatus = convergeBatchStatus(db, input.batchId, now);
		return { captureId, idempotentReplay: false, batchStatus };
	});
}

// ---------------------------------------------------------------------------
// Zero-Key V2 Semantic Judgments & Deterministic Metric Snapshots
// ---------------------------------------------------------------------------

const submitSemanticSchema = z.object({
	batchId: z.string().min(1),
	modelId: z.string().trim().min(1).max(80).default("local-mcp-agent"),
	finalize: z.boolean().default(true),
	observations: z
		.array(
			z.object({
				captureId: z.string().min(1),
				observation: z.unknown(),
			}),
		)
		.min(1)
		.max(200),
});

function rowHasCitedDomain(row: Record<string, unknown>, domainSet: Set<string>): boolean {
	const sources = parseJson<CitationSource[]>(row.sources_json, []);
	return sources.some((s) => s.isCitation && domainSet.has(s.domain.toLowerCase().replace(/^www\./, "")));
}

function resolvePromptIntent(raw: unknown): PromptIntent {
	const candidate = String(raw || "unbranded") as PromptIntent;
	return candidate in INTENT_LABELS ? candidate : "unbranded";
}

function accumulateIntentBucket(
	bucket: { answers: number; mentions: number; cited: number; observable: number },
	row: Record<string, unknown>,
	obs: SemanticObservation | undefined,
	targetBrandId: string,
	domainSet: Set<string>,
): void {
	if (obs) {
		bucket.answers += 1;
		if (obs.brandSignals.some((s) => s.brandId === targetBrandId && s.mention)) bucket.mentions += 1;
	}
	if (String(row.source_visibility) !== "unavailable" && domainSet.size > 0) {
		bucket.observable += 1;
		if (rowHasCitedDomain(row, domainSet)) bucket.cited += 1;
	}
}

function computeIntentBreakdown(
	captures: Array<Record<string, unknown>>,
	adoptedByCapture: Map<string, SemanticObservation>,
	targetBrandId: string,
	targetDomains: string[],
) {
	const domainSet = new Set(targetDomains.map((d) => d.toLowerCase().replace(/^www\./, "")));
	const buckets = new Map<PromptIntent, { answers: number; mentions: number; cited: number; observable: number }>();

	for (const row of captures) {
		if (String(row.status) !== "complete" || !row.answer_text) continue;
		const intent = resolvePromptIntent(row.prompt_intent);
		const bucket = buckets.get(intent) ?? { answers: 0, mentions: 0, cited: 0, observable: 0 };
		accumulateIntentBucket(bucket, row, adoptedByCapture.get(String(row.id)), targetBrandId, domainSet);
		buckets.set(intent, bucket);
	}

	const out: MetricSnapshotRecord["intentBreakdown"] = {};
	for (const intent of ["named", "unbranded", "comparison"] as PromptIntent[]) {
		const b = buckets.get(intent);
		if (!b || (b.answers === 0 && b.observable === 0)) continue;
		out[intent] = {
			label: INTENT_LABELS[intent],
			answers: b.answers,
			mentions: b.mentions,
			mentionRate: b.answers > 0 ? b.mentions / b.answers : null,
			citations: b.cited,
			citationRate: b.observable > 0 ? b.cited / b.observable : null,
		};
	}
	return out;
}

export function submitSemanticJudgments(db: DatabaseSync, raw: unknown) {
	const input = submitSemanticSchema.parse(raw);
	return withWriteTx(db, () => {
		const batchRow = db.prepare("SELECT * FROM experiment_batches WHERE id = ?").get(input.batchId) as
			| Record<string, unknown>
			| undefined;
		if (!batchRow) throw new GeoPluginError("NOT_FOUND", `批次不存在：${input.batchId}`);

		const project = requireProject(db, String(batchRow.project_id));
		const frozen = parseJson<FrozenBatchConfig>(batchRow.frozen_config_json, {} as FrozenBatchConfig);
		const contract = parseJson<FrozenMeasurementContract>(batchRow.contract_json, {} as FrozenMeasurementContract);
		const brands = buildBrandWhitelist(project, frozen.competitors);
		const now = nowIso();

		const results: Array<{ captureId: string; status: string; issues: string[]; observationId: string | null }> = [];
		const insertObs = db.prepare(`
			INSERT INTO semantic_observations
				(id, batch_id, capture_id, project_id, validation_status, issues_json, observation_json, contract_json, adopted, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`);

		for (const item of input.observations) {
			const cap = db
				.prepare("SELECT * FROM query_captures WHERE id = ? AND batch_id = ?")
				.get(item.captureId, input.batchId) as Record<string, unknown> | undefined;
			if (!cap || String(cap.status) !== "complete" || !cap.answer_text) {
				results.push({
					captureId: item.captureId,
					status: "failed",
					issues: ["未找到该批次的完整回答证据"],
					observationId: null,
				});
				continue;
			}
			const validation = validateSemanticObservation(item.observation, String(cap.answer_text), brands);
			const obsId = `sem_${randomUUID().slice(0, 12)}`;
			const adopted = validation.status === "valid" ? 1 : 0;
			if (adopted) {
				db.prepare("UPDATE semantic_observations SET adopted = 0 WHERE batch_id = ? AND capture_id = ?").run(
					input.batchId,
					item.captureId,
				);
			}
			insertObs.run(
				obsId,
				input.batchId,
				item.captureId,
				project.id,
				validation.status,
				JSON.stringify(validation.issues),
				JSON.stringify(validation.observation ?? item.observation),
				JSON.stringify(contract.semantic),
				adopted,
				now,
			);
			results.push({
				captureId: item.captureId,
				status: validation.status,
				issues: validation.issues,
				observationId: obsId,
			});
		}

		let snapshot: MetricSnapshotRecord | null = null;
		if (input.finalize) {
			snapshot = computeAndStoreMetricSnapshot(db, batchRow, project, frozen, contract, brands, now);
		}

		return { results, snapshot };
	});
}

function computeAndStoreMetricSnapshot(
	db: DatabaseSync,
	batchRow: Record<string, unknown>,
	project: ProjectRecord,
	frozen: FrozenBatchConfig,
	contract: FrozenMeasurementContract,
	brands: SemanticBrand[],
	now: string,
): MetricSnapshotRecord {
	const batchId = String(batchRow.id);
	const capRows = db
		.prepare("SELECT * FROM query_captures WHERE batch_id = ? ORDER BY captured_at ASC")
		.all(batchId) as Array<Record<string, unknown>>;
	const obsRows = db
		.prepare("SELECT * FROM semantic_observations WHERE batch_id = ? AND adopted = 1")
		.all(batchId) as Array<Record<string, unknown>>;

	const adoptedList: AdoptedObservation[] = obsRows.map((r) => ({
		id: String(r.id),
		captureId: String(r.capture_id),
		contract: parseJson(r.contract_json, contract.semantic),
		observation: parseJson<SemanticObservation>(r.observation_json, {} as SemanticObservation),
	}));
	const adoptedByCapture = new Map(adoptedList.map((a) => [a.captureId, a.observation]));

	const promptIds = frozen.prompts.map((p) => p.id);
	const platformMetrics: Record<string, VisibilityMetrics> = {};
	for (const platform of frozen.platforms) {
		const capturesForPlatform = capRows
			.filter((r) => String(r.platform) === platform)
			.map((r) => parseJson<QueryCaptureV2>(r.raw_record_json, {} as QueryCaptureV2));
		const obsForPlatform = adoptedList.filter((o) => capturesForPlatform.some((c) => c.captureId === o.captureId));
		platformMetrics[platform] = calculateVisibilityMetrics({
			captures: capturesForPlatform,
			observations: obsForPlatform,
			promptIds,
			targetBrandId: project.id,
			targetDomains: frozen.domains,
			brands,
			contract,
		});
	}

	const overall = calculateEqualWeightedOverall(Object.values(platformMetrics), contract);
	const intentBreakdown = computeIntentBreakdown(capRows, adoptedByCapture, project.id, frozen.domains);

	let drift: MetricSnapshotRecord["drift"] = null;
	if (batchRow.compare_to_batch_id) {
		const baseSnap = getLatestSnapshotForBatch(db, String(batchRow.compare_to_batch_id));
		if (baseSnap) {
			const keys: RateKey[] = ["brandMentionRate", "recommendationRate", "firstRecommendationRate", "citationRate"];
			drift = {};
			for (const platform of frozen.platforms) {
				const before = baseSnap.platformMetrics[platform];
				const after = platformMetrics[platform];
				if (!before || !after) continue;
				for (const key of keys) {
					drift[`${platform}:${key}`] = pairedDrift(before, after, key, contract);
				}
			}
		}
	}

	const snapId = `ms_${randomUUID().slice(0, 12)}`;
	db.prepare(`
		INSERT INTO metric_snapshots (id, batch_id, project_id, platform_metrics_json, overall_metrics_json, intent_breakdown_json, drift_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`).run(
		snapId,
		batchId,
		project.id,
		JSON.stringify(platformMetrics),
		JSON.stringify(overall),
		JSON.stringify(intentBreakdown),
		drift ? JSON.stringify(drift) : null,
		now,
	);
	return mapSnapshotRow(
		db.prepare("SELECT * FROM metric_snapshots WHERE id = ?").get(snapId) as Record<string, unknown>,
	);
}

export function getBatchDetail(
	db: DatabaseSync,
	batchId: string,
	opts: { platform?: string; intent?: string; status?: string; limit?: number; offset?: number } = {},
) {
	const summary = getBatchSummary(db, batchId);
	const batchRow = db.prepare("SELECT frozen_config_json FROM experiment_batches WHERE id = ?").get(batchId) as {
		frozen_config_json: string;
	};
	const frozen = parseJson<FrozenBatchConfig>(batchRow.frozen_config_json, {} as FrozenBatchConfig);
	const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 30)));
	const offset = Math.max(0, Math.floor(opts.offset ?? 0));

	const where: string[] = ["batch_id = ?"];
	const params: Array<string | number> = [batchId];
	if (opts.platform && opts.platform !== "all") {
		where.push("platform = ?");
		params.push(opts.platform);
	}
	if (opts.intent && opts.intent !== "all") {
		where.push("prompt_intent = ?");
		params.push(opts.intent);
	}
	if (opts.status && opts.status !== "all") {
		where.push("status = ?");
		params.push(opts.status);
	}

	const totalRow = db
		.prepare(`SELECT COUNT(*) AS cnt FROM query_captures WHERE ${where.join(" AND ")}`)
		.get(...params) as { cnt: number };
	const capRows = db
		.prepare(`SELECT * FROM query_captures WHERE ${where.join(" AND ")} ORDER BY captured_at ASC LIMIT ? OFFSET ?`)
		.all(...params, limit, offset) as Array<Record<string, unknown>>;

	const obsRows = db
		.prepare(
			"SELECT capture_id, validation_status, issues_json, observation_json FROM semantic_observations WHERE batch_id = ? AND adopted = 1",
		)
		.all(batchId) as Array<Record<string, unknown>>;
	const obsByCapture = new Map(obsRows.map((o) => [String(o.capture_id), o]));

	const captures = capRows.map((r) => {
		const obs = obsByCapture.get(String(r.id));
		return {
			id: String(r.id),
			jobId: String(r.job_id),
			platform: String(r.platform),
			promptId: String(r.prompt_id),
			promptText: String(r.prompt_text),
			promptIntent: String(r.prompt_intent),
			attempt: Number(r.attempt),
			status: String(r.status),
			answerText: r.answer_text ? String(r.answer_text) : null,
			sources: parseJson<CitationSource[]>(r.sources_json, []),
			sourceVisibility: String(r.source_visibility),
			pageUrl: String(r.page_url),
			contentHash: r.content_hash ? String(r.content_hash) : null,
			failureCode: r.failure_code ? String(r.failure_code) : null,
			failureMessage: r.failure_message ? String(r.failure_message) : null,
			capturedAt: String(r.captured_at),
			semantic: obs
				? {
						status: String(obs.validation_status),
						issues: parseJson<string[]>(obs.issues_json, []),
						observation: parseJson<SemanticObservation>(obs.observation_json, {} as SemanticObservation),
					}
				: null,
		};
	});

	const statusCounts = db
		.prepare("SELECT status, COUNT(*) AS cnt FROM query_captures WHERE batch_id = ? GROUP BY status")
		.all(batchId) as Array<{ status: string; cnt: number }>;

	return {
		batch: summary,
		frozenConfig: {
			brandName: frozen.brandName,
			domains: frozen.domains,
			competitors: frozen.competitors,
			prompts: frozen.prompts,
			repeats: frozen.repeats,
			platforms: frozen.platforms,
		},
		statusCounts: Object.fromEntries(statusCounts.map((s) => [s.status, Number(s.cnt)])),
		captures,
		pagination: { total: Number(totalRow?.cnt ?? 0), limit, offset },
	};
}

export function getProjectTrends(db: DatabaseSync, projectId: string) {
	requireProject(db, projectId);
	const batches = listBatches(db, projectId, 30).reverse();
	return {
		projectId,
		points: batches
			.filter((b) => b.latestSnapshot)
			.map((b) => ({
				batchId: b.id,
				kind: b.kind,
				compareToBatchId: b.compareToBatchId,
				accountCategory: b.accountCategory,
				platforms: b.platforms,
				createdAt: b.createdAt,
				overall: b.latestSnapshot?.overallMetrics ?? null,
				platformMetrics: b.latestSnapshot?.platformMetrics ?? {},
				drift: b.latestSnapshot?.drift ?? null,
			})),
	};
}

// ---------------------------------------------------------------------------
// Website Audits & Knowledge / Publication Receipts
// ---------------------------------------------------------------------------

const submitWebsiteAuditSchema = z.object({
	projectId: z.string().min(1),
	pageUrl: z.url(),
	score: z.int().min(0).max(100),
	summary: z.string().trim().max(1000).default(""),
	findings: z
		.array(
			z.object({
				severity: z.enum(["critical", "warning", "info"]),
				category: z.string().trim().min(1).max(60),
				title: z.string().trim().min(1).max(140),
				detail: z.string().trim().min(1).max(600),
				recommendation: z.string().trim().max(600).optional(),
			}),
		)
		.max(50)
		.default([]),
	checks: z
		.array(
			z.object({
				name: z.string().trim().min(1).max(80),
				passed: z.boolean(),
				note: z.string().trim().max(300).optional(),
			}),
		)
		.max(50)
		.default([]),
});

export function submitWebsiteAudit(db: DatabaseSync, raw: unknown) {
	const input = submitWebsiteAuditSchema.parse(raw);
	const project = requireProject(db, input.projectId);
	if (project.status === "archived") throw new GeoPluginError("PROJECT_ARCHIVED", "项目已封档");
	const id = `aud_${randomUUID().slice(0, 12)}`;
	const now = nowIso();
	withWriteTx(db, () => {
		db.prepare(`
			INSERT INTO website_audits (id, project_id, page_url, score, findings_json, checks_json, summary, captured_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		`).run(
			id,
			project.id,
			input.pageUrl,
			input.score,
			JSON.stringify(input.findings),
			JSON.stringify(input.checks),
			input.summary,
			now,
		);
	});
	return { id, projectId: project.id, pageUrl: input.pageUrl, score: input.score, capturedAt: now };
}

export function listWebsiteAudits(db: DatabaseSync, projectId: string, limit = 20) {
	const rows = db
		.prepare("SELECT * FROM website_audits WHERE project_id = ? ORDER BY captured_at DESC LIMIT ?")
		.all(projectId, Math.max(1, Math.min(50, limit))) as Array<Record<string, unknown>>;
	return rows.map((r) => ({
		id: String(r.id),
		projectId: String(r.project_id),
		pageUrl: String(r.page_url),
		score: Number(r.score),
		summary: String(r.summary ?? ""),
		findings: parseJson<Array<Record<string, unknown>>>(r.findings_json, []),
		checks: parseJson<Array<Record<string, unknown>>>(r.checks_json, []),
		capturedAt: String(r.captured_at),
	}));
}

const upsertKnowledgeSchema = z.object({
	projectId: z.string().min(1),
	id: z.string().min(1).optional(),
	kind: z.enum(["fact", "publication_receipt"]).default("fact"),
	title: z.string().trim().min(1).max(160),
	content: z.string().trim().min(1).max(4000),
	sourceUrl: z.url().max(400).optional(),
});

export function upsertKnowledgeNote(db: DatabaseSync, raw: unknown) {
	const input = upsertKnowledgeSchema.parse(raw);
	const project = requireProject(db, input.projectId);
	if (project.status === "archived") throw new GeoPluginError("PROJECT_ARCHIVED", "项目已封档");
	const now = nowIso();
	const id = input.id ?? `kn_${randomUUID().slice(0, 12)}`;
	withWriteTx(db, () => {
		const existing = db.prepare("SELECT id FROM knowledge_notes WHERE id = ? AND project_id = ?").get(id, project.id);
		if (existing) {
			db.prepare(`
				UPDATE knowledge_notes SET kind = ?, title = ?, content = ?, source_url = ?, updated_at = ?
				WHERE id = ? AND project_id = ?
			`).run(input.kind, input.title, input.content, input.sourceUrl ?? null, now, id, project.id);
		} else {
			db.prepare(`
				INSERT INTO knowledge_notes (id, project_id, kind, title, content, source_url, verified, created_at, updated_at)
				VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
			`).run(id, project.id, input.kind, input.title, input.content, input.sourceUrl ?? null, now, now);
		}
	});
	return { id, projectId: project.id, kind: input.kind, title: input.title, updatedAt: now };
}

export function listKnowledgeNotes(db: DatabaseSync, projectId: string, limit = 50) {
	const rows = db
		.prepare("SELECT * FROM knowledge_notes WHERE project_id = ? ORDER BY updated_at DESC LIMIT ?")
		.all(projectId, Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
	return rows.map((r) => ({
		id: String(r.id),
		projectId: String(r.project_id),
		kind: String(r.kind) as "fact" | "publication_receipt",
		title: String(r.title),
		content: String(r.content),
		sourceUrl: r.source_url ? String(r.source_url) : null,
		verified: Number(r.verified) === 1,
		createdAt: String(r.created_at),
		updatedAt: String(r.updated_at),
	}));
}

// ---------------------------------------------------------------------------
// Drafts (MCP submits awaiting_approval) & Human Approvals (UI Service ONLY!)
// ---------------------------------------------------------------------------

const submitDraftSchema = z.object({
	projectId: z.string().min(1),
	batchId: z.string().min(1).optional(),
	purpose: z.enum(["diagnosis", "remediation", "article", "report_narrative"]),
	title: z.string().trim().min(1).max(160),
	summary: z.string().trim().max(600).default(""),
	contentMd: z.string().trim().min(1).max(60_000),
	structured: z.record(z.string(), z.unknown()).default({}),
	evidenceIds: z.array(z.string().min(1)).max(200).default([]),
});

export function submitAgentDraft(db: DatabaseSync, raw: unknown): DraftRecord {
	const input = submitDraftSchema.parse(raw);
	const project = requireProject(db, input.projectId);
	if (project.status === "archived") throw new GeoPluginError("PROJECT_ARCHIVED", "项目已封档");
	if (input.batchId) {
		const b = db
			.prepare("SELECT id FROM experiment_batches WHERE id = ? AND project_id = ?")
			.get(input.batchId, project.id);
		if (!b) throw new GeoPluginError("INVALID_ARGUMENT", "批次与当前客户项目不匹配");
	}
	for (const evId of input.evidenceIds) {
		const foundCap = db.prepare("SELECT id FROM query_captures WHERE id = ? AND project_id = ?").get(evId, project.id);
		const foundAud = db.prepare("SELECT id FROM website_audits WHERE id = ? AND project_id = ?").get(evId, project.id);
		if (!foundCap && !foundAud) {
			throw new GeoPluginError("INVALID_ARGUMENT", `引用的证据 ID 不属于当前项目：${evId}`);
		}
	}

	const id = `drf_${randomUUID().slice(0, 12)}`;
	const now = nowIso();
	const contentHash = sha256(`${input.title}\n${input.contentMd}\n${JSON.stringify(input.structured)}`);
	const prev = db
		.prepare("SELECT MAX(revision) AS rev FROM drafts WHERE project_id = ? AND purpose = ?")
		.get(project.id, input.purpose) as { rev: number | null };
	const revision = Number(prev?.rev ?? 0) + 1;

	withWriteTx(db, () => {
		db.prepare(`
			INSERT INTO drafts
				(id, project_id, batch_id, purpose, title, summary, content_md, structured_json, evidence_ids_json, revision, content_hash, status, submitted_by, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_approval', 'mcp_agent', ?)
		`).run(
			id,
			project.id,
			input.batchId ?? null,
			input.purpose,
			input.title,
			input.summary,
			input.contentMd,
			JSON.stringify(input.structured),
			JSON.stringify(input.evidenceIds),
			revision,
			contentHash,
			now,
		);
	});

	return mapDraftRow(db.prepare("SELECT * FROM drafts WHERE id = ?").get(id) as Record<string, unknown>);
}

export function listDrafts(
	db: DatabaseSync,
	opts: { projectId?: string; status?: string; purpose?: string; limit?: number } = {},
): DraftRecord[] {
	const where: string[] = [];
	const params: Array<string | number> = [];
	if (opts.projectId) {
		where.push("project_id = ?");
		params.push(opts.projectId);
	}
	if (opts.status && opts.status !== "all") {
		where.push("status = ?");
		params.push(opts.status);
	}
	if (opts.purpose && opts.purpose !== "all") {
		where.push("purpose = ?");
		params.push(opts.purpose);
	}
	const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 50)));
	const sql = `SELECT * FROM drafts ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT ?`;
	const rows = db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>;
	return rows.map(mapDraftRow);
}

const decideApprovalSchema = z.object({
	draftId: z.string().min(1),
	decision: z.enum(["approved", "rejected"]),
	expectedRevision: z.int().positive().optional(),
	note: z.string().trim().max(500).default(""),
});

/** UI Service ONLY — NEVER expose this function to MCP tools. */
export function decideApprovalByHuman(db: DatabaseSync, raw: unknown) {
	const input = decideApprovalSchema.parse(raw);
	return withWriteTx(db, () => {
		const row = db.prepare("SELECT * FROM drafts WHERE id = ?").get(input.draftId) as
			| Record<string, unknown>
			| undefined;
		if (!row) throw new GeoPluginError("NOT_FOUND", `草稿不存在：${input.draftId}`);
		const draft = mapDraftRow(row);
		if (draft.status !== "awaiting_approval") {
			throw new GeoPluginError("CONFLICT", `该草稿已处理（当前状态：${draft.status}），不可重复审批`);
		}
		if (input.expectedRevision !== undefined && draft.revision !== input.expectedRevision) {
			throw new GeoPluginError("CONFLICT", "草稿版本已变更，请刷新后重新核对再审批");
		}
		const now = nowIso();
		const decisionId = `dec_${randomUUID().slice(0, 12)}`;
		db.prepare(`
			INSERT INTO approval_decisions (id, draft_id, project_id, decision, note, decided_by, draft_revision, content_hash, created_at)
			VALUES (?, ?, ?, ?, ?, 'dashboard_human', ?, ?, ?)
		`).run(decisionId, draft.id, draft.projectId, input.decision, input.note, draft.revision, draft.contentHash, now);
		db.prepare("UPDATE drafts SET status = ?, decided_at = ? WHERE id = ? AND status = 'awaiting_approval'").run(
			input.decision,
			now,
			draft.id,
		);
		return {
			decisionId,
			draft: mapDraftRow(db.prepare("SELECT * FROM drafts WHERE id = ?").get(draft.id) as Record<string, unknown>),
		};
	});
}

// ---------------------------------------------------------------------------
// Frozen Reports (UI Service freezes; both UI & MCP can read frozen snapshots)
// ---------------------------------------------------------------------------

const freezeReportSchema = z.object({
	projectId: z.string().min(1),
	batchId: z.string().min(1),
	draftId: z.string().min(1).optional(),
	title: z.string().trim().min(1).max(160).optional(),
});

/** UI Service ONLY — freezes deterministic HTML/Markdown/CSV report snapshot. */
export function freezeReportSnapshot(db: DatabaseSync, raw: unknown) {
	const input = freezeReportSchema.parse(raw);
	return withWriteTx(db, () => {
		const project = requireProject(db, input.projectId);
		const detail = getBatchDetail(db, input.batchId, { limit: 100, offset: 0 });
		if (detail.batch.projectId !== project.id) {
			throw new GeoPluginError("FORBIDDEN", "批次不属于当前客户项目");
		}
		const snap = detail.batch.latestSnapshot;
		if (!snap) {
			throw new GeoPluginError("CONFLICT", "该批次尚未生成确定性 V2 指标快照，请先完成语义判定");
		}

		let narrativeMd: string | null = null;
		let draftId: string | null = null;
		if (input.draftId) {
			const draftRow = db
				.prepare("SELECT * FROM drafts WHERE id = ? AND project_id = ?")
				.get(input.draftId, project.id) as Record<string, unknown> | undefined;
			if (!draftRow) throw new GeoPluginError("NOT_FOUND", "报告叙述草稿不存在");
			const draft = mapDraftRow(draftRow);
			if (draft.status !== "approved") {
				throw new GeoPluginError("FORBIDDEN", "只能基于已人工批准的报告叙述草稿冻结正式报告");
			}
			narrativeMd = draft.contentMd;
			draftId = draft.id;
		}

		const now = nowIso();
		const title = input.title ?? `${project.brandName} GEO 可见度冻结报告（${now.slice(0, 10)}）`;
		const competitors = detail.frozenConfig.competitors.map((comp) => {
			const rates = Object.values(snap.platformMetrics)
				.map((m) => m.competitorMentionRates[comp.id])
				.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
			return {
				id: comp.id,
				name: comp.name,
				mentionRate: rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null,
			};
		});

		const payload = {
			title,
			generatedAt: now,
			project: {
				id: project.id,
				name: project.name,
				brandName: project.brandName,
				websiteUrl: project.websiteUrl,
				domains: detail.frozenConfig.domains,
			},
			batch: {
				id: detail.batch.id,
				kind: detail.batch.kind,
				accountCategory: detail.batch.accountCategory,
				platforms: detail.batch.platforms,
				plannedSamples: detail.batch.plannedSamples,
				completedSamples: detail.batch.completedSamples,
				failedSamples: detail.batch.failedSamples,
				createdAt: detail.batch.createdAt,
			},
			overall: snap.overallMetrics,
			platforms: snap.platformMetrics,
			intentBreakdown: snap.intentBreakdown,
			competitors,
			narrativeMd,
			captures: detail.captures.map((c) => ({
				id: c.id,
				platform: c.platform,
				promptText: c.promptText,
				promptIntent: c.promptIntent,
				status: c.status,
				capturedAt: c.capturedAt,
				answerText: c.answerText,
				sources: c.sources,
			})),
		};

		const payloadJson = JSON.stringify(payload);
		const snapshotHash = sha256(payloadJson);
		const renderInput = { ...payload, snapshotHash };
		const html = renderReportHtml(renderInput);
		const markdown = renderReportMarkdown(renderInput);
		const csv = renderReportCsv(renderInput);
		const id = `rpt_${randomUUID().slice(0, 12)}`;

		db.prepare(`
			INSERT INTO report_snapshots
				(id, project_id, batch_id, draft_id, title, snapshot_hash, payload_json, html_content, markdown_content, csv_content, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`).run(id, project.id, detail.batch.id, draftId, title, snapshotHash, payloadJson, html, markdown, csv, now);

		return { id, projectId: project.id, batchId: detail.batch.id, draftId, title, snapshotHash, createdAt: now };
	});
}

export function listReports(db: DatabaseSync, projectId: string, limit = 20) {
	const rows = db
		.prepare(
			"SELECT id, project_id, batch_id, draft_id, title, snapshot_hash, created_at FROM report_snapshots WHERE project_id = ? ORDER BY created_at DESC LIMIT ?",
		)
		.all(projectId, Math.max(1, Math.min(50, limit))) as Array<Record<string, unknown>>;
	return rows.map((r) => ({
		id: String(r.id),
		projectId: String(r.project_id),
		batchId: String(r.batch_id),
		draftId: r.draft_id ? String(r.draft_id) : null,
		title: String(r.title),
		snapshotHash: String(r.snapshot_hash),
		createdAt: String(r.created_at),
	}));
}

export function getReportSnapshot(db: DatabaseSync, reportId: string, includeBodies = true) {
	const row = db.prepare("SELECT * FROM report_snapshots WHERE id = ?").get(reportId) as
		| Record<string, unknown>
		| undefined;
	if (!row) throw new GeoPluginError("NOT_FOUND", `报告快照不存在：${reportId}`);
	return {
		id: String(row.id),
		projectId: String(row.project_id),
		batchId: String(row.batch_id),
		draftId: row.draft_id ? String(row.draft_id) : null,
		title: String(row.title),
		snapshotHash: String(row.snapshot_hash),
		createdAt: String(row.created_at),
		payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
		...(includeBodies
			? {
					html: String(row.html_content),
					markdown: String(row.markdown_content),
					csv: String(row.csv_content),
				}
			: {}),
	};
}

/** Lightweight sanitized snapshot for readonly paired mobile fallback via `storage.get`. */
export function buildReadonlySnapshot(db: DatabaseSync) {
	const projects = listProjects(db, false).slice(0, 12);
	const totalPending = projects.reduce((sum, p) => sum + p.pendingApprovals, 0);
	return {
		updatedAt: nowIso(),
		totalPendingApprovals: totalPending,
		projects: projects.map((p) => ({
			id: p.id,
			name: p.name,
			brandName: p.brandName,
			websiteUrl: p.websiteUrl,
			status: p.status,
			pendingApprovals: p.pendingApprovals,
			latestBatch: p.latestBatch
				? {
						id: p.latestBatch.id,
						kind: p.latestBatch.kind,
						status: p.latestBatch.status,
						platforms: p.latestBatch.platforms,
						completedSamples: p.latestBatch.completedSamples,
						plannedSamples: p.latestBatch.plannedSamples,
						brandMentionRate: p.latestBatch.latestSnapshot?.overallMetrics?.brandMentionRate ?? null,
						recommendationRate: p.latestBatch.latestSnapshot?.overallMetrics?.recommendationRate ?? null,
						citationRate: p.latestBatch.latestSnapshot?.overallMetrics?.citationRate ?? null,
						monitoredBrandShare: p.latestBatch.latestSnapshot?.overallMetrics?.monitoredBrandShare ?? null,
					}
				: null,
		})),
	};
}
