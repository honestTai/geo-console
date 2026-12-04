import { randomUUID } from "node:crypto";
import {
	AGENT_BROWSER_ADAPTER_VERSION,
	type BrowserPlatformId,
	browserPlatformDefinitions,
	browserPlatformIds,
	type CaptureJobPayload,
	type Database,
	type FrozenBatchConfig,
	type WebsiteAuditResult,
} from "@geo/core";
import {
	captureFailureCodeSchema,
	captureStatusSchema,
	measurementContractSchema,
	queryCaptureV2Schema,
	type SemanticObservation,
	validateSemanticObservation,
} from "@geo/evidence";
import { z } from "zod";
import { assertBatchCaptureContract } from "./capture-contract";
import { brandsFor, computeAndSaveMetricSnapshot, currentMeasurement, rawCaptures, recordPass } from "./measurement";
import { putArtifact } from "./object-store";
import { assertProjectAccess } from "./project-state";
import { refreshBatchStatus } from "./service";
import { HttpInputError, normalizeDomain, parseJsonColumn, sha256, stableJson, tryNormalizeDomain } from "./utils";

const browserPlatformEnum = z.enum(browserPlatformIds);

const platformPolicyPatchSchema = z.strictObject({
	maxConcurrency: z.int().min(1).max(5).optional(),
	minIntervalSeconds: z.int().min(0).max(600).optional(),
	dailyCap: z.int().min(1).max(5000).optional(),
});

const claimBrowserCaptureSchema = z.strictObject({
	projectId: z.string().trim().min(1).max(120).optional(),
	batchId: z.string().trim().min(1).max(120).optional(),
	platforms: z.array(browserPlatformEnum).min(1).max(20).optional(),
	workerId: z.string().trim().min(1).max(120).default("local-mcp-browser"),
	leaseSeconds: z.int().min(30).max(900).default(300),
});

const releaseBrowserCaptureSchema = z.strictObject({
	jobId: z.string().trim().min(1).max(120),
	workerId: z.string().trim().min(1).max(120).optional(),
	reason: z.string().trim().max(500).optional(),
});

const visibleSourceInputSchema = z.strictObject({
	url: z.url().refine((v) => ["http:", "https:"].includes(new URL(v).protocol), "引用来源只允许 HTTP(S)"),
	title: z.string().trim().max(300).nullable().optional(),
	isCitation: z.boolean().default(true),
});

const submitBatchBrowserCaptureSchema = z.strictObject({
	jobId: z.string().trim().min(1).max(120),
	workerId: z.string().trim().min(1).max(120).optional(),
	status: captureStatusSchema,
	answerText: z.string().max(120_000).nullable().optional(),
	sources: z.array(visibleSourceInputSchema).max(200).default([]),
	queryFanOut: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
	sourceVisibility: z.enum(["available", "partial", "unavailable"]).optional(),
	fanoutVisibility: z.enum(["available", "partial", "unavailable"]).default("unavailable"),
	pageUrl: z.url().optional(),
	domSummaryHash: z.string().trim().min(1).max(200),
	screenshotSha256: z.string().trim().max(200).nullable().optional(),
	screenshotLocalRef: z.string().trim().max(500).nullable().optional(),
	browserInfo: z.record(z.string(), z.unknown()).default({}),
	latencyMs: z.int().nonnegative().default(0),
	failureCode: captureFailureCodeSchema.nullable().optional(),
	failureMessage: z.string().trim().max(1000).nullable().optional(),
});

const flexibleSpanSchema = z.strictObject({
	text: z.string().min(1),
	start: z.int().nonnegative().optional(),
	end: z.int().positive().optional(),
});

const flexibleBrandSignalSchema = z.strictObject({
	brandId: z.string().min(1),
	mention: z.boolean(),
	context: z.enum(["recommendation", "comparison", "factual", "warning", "exclusion"]),
	sentiment: z.enum(["positive", "neutral", "negative", "mixed", "unclear"]),
	recommendation: z.enum(["explicit", "implicit", "none", "against"]),
	rank: z.int().positive().nullable(),
	evidenceSpans: z.array(flexibleSpanSchema).max(20),
});

const flexibleObservationSchema = z.strictObject({
	schemaVersion: z.literal("geo.semantic-observation.v1").default("geo.semantic-observation.v1"),
	parseStatus: z.enum(["valid", "needs_review", "failed"]).default("valid"),
	answerIntent: z.enum(["purchase_recommendation", "comparison", "informational", "other"]),
	hasExplicitRecommendationList: z.boolean(),
	brandSignals: z.array(flexibleBrandSignalSchema).max(100),
	ambiguityReasons: z.array(z.string().min(1)).max(30).default([]),
});

const submitSemanticObservationsSchema = z.strictObject({
	observations: z
		.array(
			z.strictObject({
				captureId: z.string().trim().min(1),
				observation: flexibleObservationSchema,
			}),
		)
		.min(1)
		.max(200),
	finalize: z.boolean().default(true),
	agentModelId: z.string().trim().min(1).max(120).optional(),
});

const agentWebsiteAuditSchema = z.strictObject({
	requestedUrl: z.url(),
	finalUrl: z.url().optional(),
	status: z.int().min(100).max(599).default(200),
	title: z.string().trim().max(300).nullable().optional(),
	metaDescription: z.string().trim().max(1000).nullable().optional(),
	h1Count: z.int().nonnegative().default(1),
	canonical: z.string().trim().max(1000).nullable().optional(),
	structuredDataTypes: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
	robotsTxt: z
		.strictObject({
			ok: z.boolean(),
			status: z.int().nullable().default(null),
			blocksAiBots: z.array(z.string()).default([]),
			error: z.string().nullable().default(null),
		})
		.optional(),
	sitemap: z
		.strictObject({
			ok: z.boolean(),
			status: z.int().nullable().default(null),
			urlCount: z.int().nonnegative().default(0),
			error: z.string().nullable().default(null),
		})
		.optional(),
	llmsTxt: z
		.strictObject({
			ok: z.boolean(),
			status: z.int().nullable().default(null),
			error: z.string().nullable().default(null),
		})
		.optional(),
	checks: z
		.array(
			z.strictObject({
				id: z.string().trim().min(1).max(80),
				label: z.string().trim().min(1).max(160),
				status: z.enum(["pass", "warning", "fail", "skip"]),
				detail: z.string().trim().min(1).max(1000),
				weight: z.number().min(0).max(100).default(10),
				recommendation: z.string().trim().max(1000).optional(),
				verification: z.string().trim().max(1000).optional(),
			}),
		)
		.min(1)
		.max(30),
	screenshotSha256: z.string().trim().max(200).nullable().optional(),
	observedNote: z.string().trim().max(1000).optional(),
});

export const ISOLATION_POLICY_INSTRUCTION =
	"为本任务使用独立新对话或无痕浏览器上下文，严禁复用其他客户或上一题的聊天线程；遇登录墙或验证码必须立即停止并诚实上报 login_required / challenge_required，严禁绕过验证码。";

export async function listBrowserPlatformPolicies(database: Database, organizationId: string) {
	const [policies, activeRows, todayRows, pendingRows] = await Promise.all([
		database.query<{
			platform: BrowserPlatformId;
			max_concurrency: number;
			min_interval_seconds: number;
			daily_cap: number;
			last_dispatched_at: string | null;
			updated_at: string;
		}>("SELECT * FROM browser_platform_policies ORDER BY platform"),
		database.query<{ platform: string; count: number }>(
			`SELECT payload->>'platform' AS platform, count(*)::int AS count
			 FROM jobs WHERE type='browser_capture' AND status='leased' AND lease_expires_at > now()
			 GROUP BY payload->>'platform'`,
		),
		database.query<{ platform: string; count: number }>(
			`SELECT c.platform, count(*)::int AS count
			 FROM query_captures c JOIN projects p ON p.id=c.project_id
			 WHERE p.organization_id=$1 AND c.capture_mode='agent_browser' AND c.captured_at >= date_trunc('day', now())
			 GROUP BY c.platform`,
			[organizationId],
		),
		database.query<{ platform: string; count: number }>(
			`SELECT j.payload->>'platform' AS platform, count(*)::int AS count
			 FROM jobs j JOIN projects p ON p.id=j.payload->>'projectId'
			 WHERE j.type='browser_capture' AND j.status='pending' AND p.organization_id=$1 AND p.deleted_at IS NULL
			 GROUP BY j.payload->>'platform'`,
			[organizationId],
		),
	]);
	const activeMap = new Map(activeRows.rows.map((r) => [r.platform, r.count]));
	const todayMap = new Map(todayRows.rows.map((r) => [r.platform, r.count]));
	const pendingMap = new Map(pendingRows.rows.map((r) => [r.platform, r.count]));
	return {
		platforms: policies.rows.map((row) => {
			const meta = browserPlatformDefinitions[row.platform];
			return {
				platform: row.platform,
				label: meta?.label ?? row.platform,
				url: meta?.url ?? null,
				disclosure: meta?.disclosure ?? "",
				maxConcurrency: row.max_concurrency,
				minIntervalSeconds: row.min_interval_seconds,
				dailyCap: row.daily_cap,
				lastDispatchedAt: row.last_dispatched_at,
				activeLeases: activeMap.get(row.platform) ?? 0,
				todayCaptures: todayMap.get(row.platform) ?? 0,
				pendingJobs: pendingMap.get(row.platform) ?? 0,
			};
		}),
	};
}

export async function updateBrowserPlatformPolicy(database: Database, platformRaw: string, rawInput: unknown) {
	const platform = browserPlatformEnum.parse(platformRaw);
	const input = platformPolicyPatchSchema.parse(rawInput);
	const row = (
		await database.query<{
			platform: BrowserPlatformId;
			max_concurrency: number;
			min_interval_seconds: number;
			daily_cap: number;
		}>(
			`INSERT INTO browser_platform_policies (platform, max_concurrency, min_interval_seconds, daily_cap, updated_at)
			 VALUES ($1, $2, $3, $4, now())
			 ON CONFLICT (platform) DO UPDATE SET
			   max_concurrency = COALESCE($5, browser_platform_policies.max_concurrency),
			   min_interval_seconds = COALESCE($6, browser_platform_policies.min_interval_seconds),
			   daily_cap = COALESCE($7, browser_platform_policies.daily_cap),
			   updated_at = now()
			 RETURNING platform, max_concurrency, min_interval_seconds, daily_cap`,
			[
				platform,
				input.maxConcurrency ?? 1,
				input.minIntervalSeconds ?? 10,
				input.dailyCap ?? 200,
				input.maxConcurrency ?? null,
				input.minIntervalSeconds ?? null,
				input.dailyCap ?? null,
			],
		)
	).rows[0];
	return {
		platform: row.platform,
		label: browserPlatformDefinitions[row.platform].label,
		maxConcurrency: row.max_concurrency,
		minIntervalSeconds: row.min_interval_seconds,
		dailyCap: row.daily_cap,
	};
}

type ClaimCandidate = {
	id: string;
	payload: CaptureJobPayload;
	project_name: string;
	batch_config: FrozenBatchConfig;
};

type PlatformPolicyRow = {
	platform: BrowserPlatformId;
	max_concurrency: number;
	min_interval_seconds: number;
	daily_cap: number;
	last_dispatched_at: string | null;
};

async function evaluatePlatformAvailability(
	tx: Database,
	organizationId: string,
	platform: BrowserPlatformId,
): Promise<{
	allowed: boolean;
	reason?: "platform_busy" | "platform_cooldown" | "daily_cap_reached";
	retryAfterSeconds?: number;
}> {
	const policy = (
		await tx.query<PlatformPolicyRow>("SELECT * FROM browser_platform_policies WHERE platform=$1 FOR UPDATE", [
			platform,
		])
	).rows[0];
	const maxConcurrency = policy?.max_concurrency ?? 1;
	const minIntervalSeconds = policy?.min_interval_seconds ?? 10;
	const dailyCap = policy?.daily_cap ?? 200;

	const activeCount = Number(
		(
			await tx.query<{ count: number }>(
				`SELECT count(*)::int AS count FROM jobs
				 WHERE type='browser_capture' AND status='leased' AND lease_expires_at > now() AND payload->>'platform'=$1`,
				[platform],
			)
		).rows[0].count,
	);
	if (activeCount >= maxConcurrency) {
		return { allowed: false, reason: "platform_busy", retryAfterSeconds: Math.max(5, minIntervalSeconds) };
	}

	if (policy?.last_dispatched_at && minIntervalSeconds > 0) {
		const elapsedSec = (Date.now() - new Date(policy.last_dispatched_at).getTime()) / 1000;
		if (elapsedSec < minIntervalSeconds) {
			return {
				allowed: false,
				reason: "platform_cooldown",
				retryAfterSeconds: Math.max(1, Math.ceil(minIntervalSeconds - elapsedSec)),
			};
		}
	}

	const todayCount = Number(
		(
			await tx.query<{ count: number }>(
				`SELECT count(*)::int AS count FROM query_captures c JOIN projects p ON p.id=c.project_id
				 WHERE p.organization_id=$1 AND c.capture_mode='agent_browser' AND c.platform=$2
				   AND c.captured_at >= date_trunc('day', now())`,
				[organizationId, platform],
			)
		).rows[0].count,
	);
	if (todayCount >= dailyCap) {
		return { allowed: false, reason: "daily_cap_reached", retryAfterSeconds: 3600 };
	}
	return { allowed: true };
}

async function tryClaimCandidateRow(
	tx: Database,
	row: ClaimCandidate,
	input: z.infer<typeof claimBrowserCaptureSchema>,
) {
	const payload = parseJsonColumn<CaptureJobPayload>(row.payload as unknown as string | CaptureJobPayload);
	const platform = payload.platform as BrowserPlatformId;
	const claimed = await tx.query<{ id: string; lease_expires_at: string }>(
		`UPDATE jobs
		 SET status='leased', attempts=attempts+1, lease_owner=$2,
		     lease_expires_at=now() + ($3::text || ' seconds')::interval, updated_at=now()
		 WHERE id=$1 AND status='pending'
		 RETURNING id, lease_expires_at`,
		[row.id, input.workerId, String(input.leaseSeconds)],
	);
	if (claimed.rows.length === 0) return null;

	await tx.query("UPDATE browser_platform_policies SET last_dispatched_at=now(), updated_at=now() WHERE platform=$1", [
		platform,
	]);
	await tx.query("UPDATE experiment_batches SET status='running' WHERE id=$1 AND status='queued'", [payload.batchId]);
	const config = parseJsonColumn<FrozenBatchConfig>(row.batch_config as unknown as string | FrozenBatchConfig);
	const meta = browserPlatformDefinitions[platform];
	return {
		claimed: true as const,
		lease: {
			jobId: row.id,
			workerId: input.workerId,
			leaseExpiresAt: claimed.rows[0].lease_expires_at,
			sampleKey: payload.sampleKey,
			projectId: payload.projectId,
			projectName: row.project_name,
			batchId: payload.batchId,
			promptId: payload.promptId,
			platform,
			platformLabel: meta?.label ?? platform,
			platformUrl: meta?.url ?? null,
			attempt: payload.attempt,
			question: payload.prompt,
			region: payload.region,
			language: payload.locale,
			brands: payload.brands,
			accountCategory: config.browserCapture?.accountCategory ?? "anonymous",
			isolationPolicy: {
				mode: "fresh_isolated_context" as const,
				instruction: ISOLATION_POLICY_INSTRUCTION,
			},
		},
	};
}

async function claimFirstAvailableCandidate(
	tx: Database,
	organizationId: string,
	candidates: ClaimCandidate[],
	input: z.infer<typeof claimBrowserCaptureSchema>,
) {
	const blockedMap = new Map<string, { platform: string; reason: string; retryAfterSeconds: number }>();
	const allowedSet = new Set<string>();
	for (const row of candidates) {
		const payload = parseJsonColumn<CaptureJobPayload>(row.payload as unknown as string | CaptureJobPayload);
		const platform = payload.platform as BrowserPlatformId;
		if (blockedMap.has(platform)) continue;
		if (!allowedSet.has(platform)) {
			const check = await evaluatePlatformAvailability(tx, organizationId, platform);
			if (!check.allowed) {
				blockedMap.set(platform, {
					platform,
					reason: check.reason ?? "platform_busy",
					retryAfterSeconds: check.retryAfterSeconds ?? 10,
				});
				continue;
			}
			allowedSet.add(platform);
		}
		const result = await tryClaimCandidateRow(tx, row, input);
		if (result) return result;
	}
	const blockedPlatforms = [...blockedMap.values()];
	const minWait = blockedPlatforms.reduce((min, b) => Math.min(min, b.retryAfterSeconds), 60);
	return {
		claimed: false as const,
		reason: (blockedPlatforms[0]?.reason ?? "platform_busy") as
			| "platform_busy"
			| "platform_cooldown"
			| "daily_cap_reached",
		retryAfterSeconds: minWait,
		blockedPlatforms,
	};
}

/**
 * 跨客户按平台全局并发/间隔/日上限租约协调器：
 * 多客户并行时保证同一 AI 网页平台不超并发、不突发高频请求，并为每条样本显式返回会话隔离策略。
 */
export async function claimBrowserCaptureJob(database: Database, organizationId: string, rawInput: unknown) {
	const input = claimBrowserCaptureSchema.parse(rawInput ?? {});
	return database.transaction(async (tx) => {
		await tx.query(
			`UPDATE jobs SET status='pending', lease_owner=NULL, lease_expires_at=NULL, updated_at=now()
			 WHERE type='browser_capture' AND status='leased' AND lease_expires_at <= now()`,
		);
		const candidates = await tx.query<ClaimCandidate>(
			`SELECT j.id, j.payload, p.name AS project_name, b.config AS batch_config
			 FROM jobs j
			 JOIN experiment_batches b ON b.id = j.payload->>'batchId'
			 JOIN projects p ON p.id = b.project_id
			 WHERE j.type='browser_capture'
			   AND j.status='pending'
			   AND j.attempts < j.max_attempts
			   AND j.available_at <= now()
			   AND p.organization_id = $1
			   AND p.deleted_at IS NULL
			   AND p.status <> 'archived'
			   AND ($2::text IS NULL OR b.project_id = $2)
			   AND ($3::text IS NULL OR b.id = $3)
			   AND ($4::text[] IS NULL OR (j.payload->>'platform') = ANY($4::text[]))
			 ORDER BY j.available_at ASC, j.created_at ASC
			 LIMIT 40`,
			[organizationId, input.projectId ?? null, input.batchId ?? null, input.platforms ?? null],
		);
		if (candidates.rows.length === 0) {
			return { claimed: false as const, reason: "queue_empty" as const, retryAfterSeconds: 0, blockedPlatforms: [] };
		}
		return claimFirstAvailableCandidate(tx, organizationId, candidates.rows, input);
	});
}

export async function releaseBrowserCaptureJob(database: Database, organizationId: string, rawInput: unknown) {
	const input = releaseBrowserCaptureSchema.parse(rawInput);
	const row = (
		await database.query<{ id: string }>(
			`UPDATE jobs j SET status='pending', lease_owner=NULL, lease_expires_at=NULL,
			 last_error=COALESCE($3, last_error), updated_at=now()
			 FROM experiment_batches b JOIN projects p ON p.id=b.project_id
			 WHERE j.id=$1 AND j.type='browser_capture' AND j.status='leased'
			   AND b.id = j.payload->>'batchId' AND p.organization_id=$2
			   AND ($4::text IS NULL OR j.lease_owner=$4)
			 RETURNING j.id`,
			[input.jobId, organizationId, input.reason ?? null, input.workerId ?? null],
		)
	).rows[0];
	if (!row) throw new HttpInputError("未找到可释放的浏览器采样租约", 404);
	return { released: true, jobId: row.id };
}

function detectBrandMatches(
	answerText: string | null,
	brands: CaptureJobPayload["brands"],
): Array<{ brandId: string; matchedAlias: string; position: number }> {
	if (!answerText) return [];
	const lower = answerText.toLowerCase();
	const out: Array<{ brandId: string; matchedAlias: string; position: number }> = [];
	for (const brand of brands) {
		const aliases = [...new Set([brand.name, ...brand.aliases].map((v) => v.trim()).filter(Boolean))];
		let bestIdx = Number.POSITIVE_INFINITY;
		let bestAlias = "";
		for (const alias of aliases) {
			const idx = lower.indexOf(alias.toLowerCase());
			if (idx >= 0 && idx < bestIdx) {
				bestIdx = idx;
				bestAlias = alias;
			}
		}
		if (bestAlias) out.push({ brandId: brand.id, matchedAlias: bestAlias, position: bestIdx });
	}
	return out.sort((a, b) => a.position - b.position);
}

const STATUS_TO_FAILURE_CODE: Record<string, z.infer<typeof captureFailureCodeSchema>> = {
	challenge_required: "verification_required",
	login_required: "login_expired",
	rate_limited: "rate_limited",
	timeout: "answer_timeout",
};

async function loadBrowserCaptureSubmissionTarget(
	database: Database,
	organizationId: string,
	batchId: string,
	input: z.infer<typeof submitBatchBrowserCaptureSchema>,
) {
	const batch = (
		await database.query<{ id: string; project_id: string; organization_id: string; config: FrozenBatchConfig }>(
			`SELECT b.id, b.project_id, p.organization_id, b.config
			 FROM experiment_batches b JOIN projects p ON p.id=b.project_id
			 WHERE b.id=$1 AND p.organization_id=$2 AND p.deleted_at IS NULL`,
			[batchId, organizationId],
		)
	).rows[0];
	if (!batch) throw new HttpInputError("采集批次不存在", 404);
	const config = parseJsonColumn<FrozenBatchConfig>(batch.config as unknown as string | FrozenBatchConfig);
	if (config.captureMode !== "agent_browser") {
		throw new HttpInputError("该批次不是浏览器子智能体（agent_browser）批次，不能写入网页采样证据", 409);
	}
	await assertProjectAccess(database, batch.project_id, true);

	const job = (
		await database.query<{ id: string; status: string; lease_owner: string | null; payload: CaptureJobPayload }>(
			"SELECT id, status, lease_owner, payload FROM jobs WHERE id=$1 AND type='browser_capture'",
			[input.jobId],
		)
	).rows[0];
	if (!job) throw new HttpInputError("浏览器采样任务不存在", 404);
	const payload = parseJsonColumn<CaptureJobPayload>(job.payload as unknown as string | CaptureJobPayload);
	if (payload.batchId !== batchId || payload.projectId !== batch.project_id) {
		throw new HttpInputError("采样任务不属于当前批次或客户", 409);
	}
	if (input.workerId && job.status === "leased" && job.lease_owner && job.lease_owner !== input.workerId) {
		throw new HttpInputError("采样任务当前由其他执行者持有租约", 409);
	}
	return { batch, config, job, payload };
}

export async function submitBatchBrowserCapture(
	database: Database,
	organizationId: string,
	batchId: string,
	rawInput: unknown,
) {
	const input = submitBatchBrowserCaptureSchema.parse(rawInput);
	const { batch, config, job, payload } = await loadBrowserCaptureSubmissionTarget(
		database,
		organizationId,
		batchId,
		input,
	);
	if (payload.sampleKey) {
		const existing = (
			await database.query<{ id: string; status: string }>(
				"SELECT id, status FROM query_captures WHERE sample_key=$1",
				[payload.sampleKey],
			)
		).rows[0];
		if (existing) return { captureId: existing.id, status: existing.status, duplicate: true };
	}

	const platform = payload.platform as BrowserPlatformId;
	const meta = browserPlatformDefinitions[platform];
	const answerText = input.status === "complete" ? input.answerText?.trim() || null : null;
	const normalizedSources = input.sources.map((src, idx) => ({
		url: src.url,
		domain: tryNormalizeDomain(src.url) ?? new URL(src.url).hostname,
		title: src.title?.trim() || null,
		position: idx + 1,
		isCitation: src.isCitation,
	}));
	const sourceVisibility = input.sourceVisibility ?? (normalizedSources.length > 0 ? "available" : "unavailable");
	const failureCode =
		input.status === "complete" ? null : (input.failureCode ?? STATUS_TO_FAILURE_CODE[input.status] ?? "unknown");

	const captureId = randomUUID();
	const rawArtifactKey = `captures/${batch.project_id}/${captureId}.json`;
	const executorId = input.workerId ?? job.lease_owner ?? "local-mcp-browser";
	await putArtifact(
		rawArtifactKey,
		JSON.stringify({
			contract: AGENT_BROWSER_ADAPTER_VERSION,
			platform,
			pageUrl: input.pageUrl ?? meta.url,
			domSummaryHash: input.domSummaryHash,
			screenshotSha256: input.screenshotSha256 ?? null,
			screenshotLocalRef: input.screenshotLocalRef ?? null,
			accountCategory: config.browserCapture?.accountCategory ?? "anonymous",
			sessionIsolation: "fresh_isolated_context",
			browserInfo: input.browserInfo,
			sources: normalizedSources,
			answerText,
			status: input.status,
			failureCode,
			failureMessage: input.failureMessage ?? null,
		}),
		"application/json",
	);

	const capture = queryCaptureV2Schema.parse({
		schemaVersion: "geo.query-capture.v2",
		captureId,
		jobId: job.id,
		sampleKey: payload.sampleKey,
		projectId: batch.project_id,
		promptId: payload.promptId,
		prompt: payload.prompt,
		engine: platform,
		captureMode: "agent_browser",
		attempt: payload.attempt,
		capturedAt: new Date().toISOString(),
		locale: payload.locale,
		region: payload.region,
		status: input.status,
		answerText,
		brandMatches: detectBrandMatches(answerText, payload.brands),
		sources: normalizedSources,
		queryFanOut: input.queryFanOut,
		sourceVisibility,
		fanoutVisibility: input.fanoutVisibility,
		evidence: {
			endpoint: input.pageUrl ?? meta.url,
			rawResponseObjectKey: rawArtifactKey,
			requestId: input.domSummaryHash,
		},
		model: `${platform}:web`,
		protocol: "agent-browser-web",
		searchToolVersion: AGENT_BROWSER_ADAPTER_VERSION,
		adapterVersion: AGENT_BROWSER_ADAPTER_VERSION,
		executorId,
		usage: null,
		costMicros: 0,
		latencyMs: input.latencyMs,
		contentHash: answerText ? sha256(answerText) : null,
		failureCode,
		failureMessage: input.failureMessage?.trim() || null,
	});

	await database.transaction(async (tx) => {
		await tx.query(
			`INSERT INTO query_captures
			 (id,job_id,batch_id,project_id,prompt_id,platform,attempt,status,answer_text,brand_matches,sources,
			  query_fan_out,page_url,content_hash,adapter_version,failure_code,failure_message,captured_at,
			  schema_version,capture_mode,model,protocol,search_tool_version,source_visibility,fanout_visibility,
			  raw_artifact_key,provider_request_id,usage,cost_micros,latency_ms,executor_id,sample_key)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13,$14,$15,$16,$17,$18,
			  $19,$20,$21,$22,$23,$24,$25,$26,$27,$28::jsonb,$29,$30,$31,$32)`,
			[
				capture.captureId,
				capture.jobId,
				batchId,
				capture.projectId,
				capture.promptId,
				capture.engine,
				capture.attempt,
				capture.status,
				capture.answerText,
				JSON.stringify(capture.brandMatches),
				JSON.stringify(capture.sources),
				JSON.stringify(capture.queryFanOut),
				capture.evidence.endpoint,
				capture.contentHash,
				capture.adapterVersion,
				capture.failureCode,
				capture.failureMessage,
				capture.capturedAt,
				capture.schemaVersion,
				capture.captureMode,
				capture.model,
				capture.protocol,
				capture.searchToolVersion,
				capture.sourceVisibility,
				capture.fanoutVisibility,
				capture.evidence.rawResponseObjectKey,
				capture.evidence.requestId,
				null,
				0,
				capture.latencyMs,
				capture.executorId,
				payload.sampleKey ?? null,
			],
		);
		await tx.query(
			"UPDATE jobs SET status='complete', lease_owner=NULL, lease_expires_at=NULL, updated_at=now() WHERE id=$1",
			[job.id],
		);
	});
	await refreshBatchStatus(database, batchId);
	const batchState = (
		await database.query<{ status: string }>("SELECT status FROM experiment_batches WHERE id=$1", [batchId])
	).rows[0]?.status;
	return {
		captureId: capture.captureId,
		status: capture.status,
		batchStatus: batchState ?? "running",
		duplicate: false,
	};
}

function resolveVerbatimSpans(obs: z.infer<typeof flexibleObservationSchema>, answerText: string): SemanticObservation {
	return {
		...obs,
		brandSignals: obs.brandSignals.map((sig) => ({
			...sig,
			evidenceSpans: sig.evidenceSpans.map((span) => {
				if (
					typeof span.start === "number" &&
					typeof span.end === "number" &&
					answerText.slice(span.start, span.end) === span.text
				) {
					return { start: span.start, end: span.end, text: span.text };
				}
				const idx = answerText.indexOf(span.text);
				if (idx >= 0) {
					return { start: idx, end: idx + span.text.length, text: span.text };
				}
				return { start: span.start ?? 0, end: span.end ?? span.text.length, text: span.text };
			}),
		})),
	};
}

/**
 * 零 Key MCP 语义判定写回：宿主 Agent 提交逐条原子语义判定，后端严格执行 validateSemanticObservation
 * 原文片段与品牌白名单校验，并在全部或按需 finalize 时立即计算确定性 V2 MetricSnapshot。
 */
export async function submitBatchSemanticObservations(
	database: Database,
	organizationId: string,
	batchId: string,
	rawInput: unknown,
	actorUserId: string | null,
) {
	const input = submitSemanticObservationsSchema.parse(rawInput);
	return database.transaction(async (tx) => {
		const batch = (
			await tx.query<{ id: string; project_id: string; status: string; config: FrozenBatchConfig }>(
				`SELECT b.id, b.project_id, b.status, b.config
				 FROM experiment_batches b JOIN projects p ON p.id=b.project_id
				 WHERE b.id=$1 AND p.organization_id=$2 AND p.deleted_at IS NULL FOR UPDATE OF b`,
				[batchId, organizationId],
			)
		).rows[0];
		if (!batch) throw new HttpInputError("采集批次不存在", 404);
		await assertBatchCaptureContract(tx, batchId);
		const config = parseJsonColumn<FrozenBatchConfig>(batch.config as unknown as string | FrozenBatchConfig);
		const current = await currentMeasurement(tx, batchId);
		if (!current.runId) throw new HttpInputError("该批次缺少语义测量运行记录", 409);

		const run = (
			await tx.query<{
				id: string;
				organization_id: string;
				project_id: string;
				batch_id: string;
				contract: unknown;
				contract_hash: string;
				status: string;
				current_metric_id: string | null;
			}>("SELECT * FROM semantic_parse_runs WHERE id=$1 FOR UPDATE", [current.runId])
		).rows[0];
		const parsedContract = measurementContractSchema.parse(parseJsonColumn(run.contract));
		if (parsedContract.semantic.modelProvider !== "mcp_agent") {
			throw new HttpInputError("该批次冻结的是 HRouter 云端语义测量契约，不能混用本地 MCP 语义提交", 409);
		}
		const typedRun = { ...run, contract: parsedContract };

		const captures = await rawCaptures(tx, batchId);
		const captureMap = new Map(captures.filter((c) => c.status === "complete").map((c) => [c.captureId, c]));
		const brands = brandsFor(batch.project_id, config);

		const results: Array<{ captureId: string; observationId: string; status: string; issues: string[] }> = [];
		for (const item of input.observations) {
			const capture = captureMap.get(item.captureId);
			if (!capture) throw new HttpInputError(`采样证据 ${item.captureId} 不存在或不是本批次有效回答`, 404);
			const resolved = resolveVerbatimSpans(item.observation, capture.answerText ?? "");
			const validation = validateSemanticObservation(resolved, capture.answerText ?? "", brands);
			const obsId = await recordPass(
				tx,
				typedRun,
				capture,
				"primary",
				{
					source: "mcp_agent",
					agentModelId: input.agentModelId ?? parsedContract.semantic.modelId,
					observation: resolved,
				},
				validation,
				null,
				actorUserId,
				false,
			);
			if (validation.status === "valid") {
				await tx.query(
					`INSERT INTO semantic_selections (run_id, capture_id, observation_id) VALUES ($1,$2,$3)
					 ON CONFLICT (run_id, capture_id) DO UPDATE SET observation_id=excluded.observation_id`,
					[typedRun.id, capture.captureId, obsId],
				);
			}
			results.push({
				captureId: capture.captureId,
				observationId: obsId,
				status: validation.status,
				issues: validation.issues,
			});
		}

		await tx.query(
			"UPDATE semantic_parse_runs SET status='running', updated_at=now() WHERE id=$1 AND status='queued'",
			[typedRun.id],
		);

		let snapshot: { snapshotId: string; status: string; overallStatus: string } | null = null;
		if (input.finalize && ["complete", "partial"].includes(batch.status)) {
			const computed = await computeAndSaveMetricSnapshot(tx, typedRun);
			snapshot = {
				snapshotId: computed.snapshotId,
				status: computed.status,
				overallStatus: computed.payload.overall.status,
			};
		}
		return { runId: typedRun.id, recorded: results, snapshot };
	});
}

function buildBrowserWebsiteAuditResult(params: {
	id: string;
	project: {
		name: string;
		website_url: string | null;
		region: string;
		language: string;
		industry: string | null;
	};
	input: z.infer<typeof agentWebsiteAuditSchema>;
	checkedAt: string;
	evidenceKey: string;
	evidenceHash: string;
}): WebsiteAuditResult {
	const { id, project, input, checkedAt, evidenceKey, evidenceHash } = params;
	const totalWeight = input.checks.reduce((sum, c) => sum + (c.status === "skip" ? 0 : c.weight), 0);
	const earnedWeight = input.checks.reduce(
		(sum, c) => sum + (c.status === "pass" ? c.weight : c.status === "warning" ? c.weight * 0.5 : 0),
		0,
	);
	const score = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : null;
	const ok = input.status >= 200 && input.status < 400;
	const hasIssues = input.checks.some((c) => c.status === "fail" || c.status === "warning");
	const verdict: WebsiteAuditResult["verdict"] = !ok ? "blocked" : hasIssues ? "ready_with_warnings" : "ready";
	const finalUrl = input.finalUrl ?? input.requestedUrl;
	return {
		schemaVersion: "geo.website-audit.v2",
		customer: {
			name: project.name,
			websiteUrl: project.website_url,
			region: project.region,
			language: project.language,
			industry: project.industry,
		},
		requestedUrl: input.requestedUrl,
		checkedAt,
		verdict,
		score,
		limitations: [
			input.observedNote?.trim() || "本条官网审计证据由本地浏览器子智能体实测提交，已记录原始观测快照与哈希。",
		],
		transport: {
			https: { ok, status: input.status, error: ok ? null : `HTTP ${input.status}` },
			httpFallback: { checked: false, ok: false, status: null, error: null },
			browserFallback: { checked: true, ok, status: input.status, error: ok ? null : `HTTP ${input.status}` },
		},
		homepage: {
			auditedUrl: finalUrl,
			auditedWith: "browser_fallback",
			title: input.title ?? null,
			description: input.metaDescription ?? null,
			canonical: input.canonical ?? null,
			language: project.language,
			h1Count: input.h1Count,
			h2Count: 0,
			wordCount: 0,
			structuredDataTypes: input.structuredDataTypes,
			hasContactSignals: false,
			hasBrandMention: Boolean(input.title?.toLowerCase().includes(project.name.toLowerCase())),
			contentHash: evidenceHash,
		},
		discovery: {
			robots: {
				ok: input.robotsTxt?.ok ?? false,
				status: input.robotsTxt?.status ?? null,
				blockedBots: input.robotsTxt?.blocksAiBots ?? [],
				error: input.robotsTxt?.error ?? "未在本次浏览器观测中拉取",
			},
			sitemap: input.sitemap ?? { ok: false, status: null, urlCount: 0, error: "未在本次浏览器观测中拉取" },
			llmsTxt: input.llmsTxt ?? { ok: false, status: null, error: "未在本次浏览器观测中拉取" },
		},
		evidence: [
			{
				id: `${id}:browser`,
				kind: "homepage",
				url: finalUrl,
				objectKey: evidenceKey,
				contentType: "application/json",
				contentHash: evidenceHash,
				status: input.status,
				error: ok ? null : `HTTP ${input.status}`,
				excerpt: input.observedNote?.trim() || input.title || undefined,
			},
		],
		checks: input.checks.map((check) => ({ ...check, evidenceIds: [`${id}:browser`] })),
	};
}

/**
 * 浏览器子智能体提交官网 GEO 审计证据（当服务端受控抓取被本机代理 Fake-IP 拦截或站点高度 JS 渲染时作为合法补充渠道）。
 */
export async function submitAgentWebsiteAudit(
	database: Database,
	organizationId: string,
	projectId: string,
	rawInput: unknown,
) {
	const input = agentWebsiteAuditSchema.parse(rawInput);
	const project = (
		await database.query<{
			id: string;
			name: string;
			domain: string | null;
			website_url: string | null;
			region: string;
			language: string;
			industry: string | null;
		}>(
			"SELECT id, name, domain, website_url, region, language, industry FROM projects WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL",
			[projectId, organizationId],
		)
	).rows[0];
	if (!project) throw new HttpInputError("客户项目不存在", 404);
	await assertProjectAccess(database, projectId, true);

	const requestedDomain = normalizeDomain(new URL(input.requestedUrl).hostname);
	if (project.domain && normalizeDomain(project.domain) !== requestedDomain) {
		throw new HttpInputError(`提交的审计网址域名（${requestedDomain}）与客户官网域名（${project.domain}）不一致`, 400);
	}

	const checkedAt = new Date().toISOString();
	const id = randomUUID();
	const evidenceKey = `website-audits/${projectId}/${id}-browser.json`;
	const serialized = JSON.stringify({ source: "agent_browser", checkedAt, ...input });
	const evidenceHash = input.screenshotSha256 ?? sha256(serialized);
	await putArtifact(evidenceKey, serialized, "application/json");

	const result = buildBrowserWebsiteAuditResult({ id, project, input, checkedAt, evidenceKey, evidenceHash });
	const resultHash = sha256(stableJson(result));
	await database.query(
		`INSERT INTO website_audits (id, project_id, requested_url, result, result_hash, checked_at)
		 VALUES ($1,$2,$3,$4::jsonb,$5,$6)`,
		[id, projectId, input.requestedUrl, JSON.stringify(result), resultHash, checkedAt],
	);
	return { id, score: result.score, resultHash, checkedAt, source: "agent_browser" };
}
