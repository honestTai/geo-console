import { randomUUID } from "node:crypto";
import type { Database } from "./database";
import type { BrowserCaptureFailureCode } from "./schema";

export const BROWSER_CAPTURE_CONTRACT = "geo.browser-capture.v1" as const;

const FORBIDDEN_CREDENTIAL_KEYS = /(?:cookie|password|passwd|secret|token|authorization|session_id|storage_state)/i;

function assertNoSecretsInMetadata(payload: Record<string, unknown>): void {
	for (const [key, value] of Object.entries(payload)) {
		if (FORBIDDEN_CREDENTIAL_KEYS.test(key)) {
			throw new Error("browser_credentials_forbidden");
		}
		if (value && typeof value === "object" && !Array.isArray(value)) {
			assertNoSecretsInMetadata(value as Record<string, unknown>);
		}
	}
}

export function validateLoopbackCdpUrl(rawUrl: string): string {
	const trimmed = rawUrl.trim();
	if (!trimmed) return "http://127.0.0.1:9222";
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error("browser_invalid_cdp_url");
	}
	if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol) || parsed.username || parsed.password) {
		throw new Error("browser_invalid_cdp_url");
	}
	const host = parsed.hostname.toLowerCase();
	if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1" && host !== "[::1]") {
		throw new Error("browser_cdp_must_be_loopback");
	}
	return parsed.toString().replace(/\/+$/, "");
}

export async function configureBrowserCaptureProfile(
	database: Database,
	input: {
		organizationId: string;
		projectId?: string | null;
		name: string;
		browserType?: "chrome_cdp" | "webbridge" | "playwright_local";
		cdpUrl?: string;
		accountCategory?: "anonymous" | "logged_in_user";
		rateLimitPerMinute?: number;
		dailyCap?: number;
		enabled?: boolean;
		actor: { kind: "user" | "agent"; id: string; runId?: string };
	},
) {
	const name = input.name.trim();
	if (!name) throw new Error("browser_profile_name_required");
	const browserType = input.browserType ?? "chrome_cdp";
	const cdpUrl = browserType === "webbridge" ? "" : validateLoopbackCdpUrl(input.cdpUrl ?? "http://127.0.0.1:9222");
	const accountCategory = input.accountCategory ?? "anonymous";
	const rateLimitPerMinute = Math.min(60, Math.max(1, Math.trunc(input.rateLimitPerMinute ?? 6)));
	const dailyCap = Math.min(5000, Math.max(1, Math.trunc(input.dailyCap ?? 200)));
	const enabled = input.enabled ?? true;
	const projectId = input.projectId ?? null;

	return database.transaction(async (tx) => {
		const existing = (
			await tx.query<{ id: string }>(
				`SELECT id FROM browser_capture_profiles
				 WHERE organization_id=$1 AND COALESCE(project_id,'')=COALESCE($2,'') AND name=$3 FOR UPDATE`,
				[input.organizationId, projectId, name],
			)
		).rows[0];
		const id = existing?.id ?? randomUUID();
		if (existing) {
			await tx.query(
				`UPDATE browser_capture_profiles
				 SET browser_type=$2, cdp_url=$3, account_category=$4, rate_limit_per_minute=$5,
				     daily_cap=$6, enabled=$7, updated_by=$8::jsonb, updated_at=now()
				 WHERE id=$1`,
				[id, browserType, cdpUrl, accountCategory, rateLimitPerMinute, dailyCap, enabled, JSON.stringify(input.actor)],
			);
		} else {
			await tx.query(
				`INSERT INTO browser_capture_profiles (
					id,organization_id,project_id,name,browser_type,cdp_url,account_category,
					rate_limit_per_minute,daily_cap,enabled,updated_by
				) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
				[
					id,
					input.organizationId,
					projectId,
					name,
					browserType,
					cdpUrl,
					accountCategory,
					rateLimitPerMinute,
					dailyCap,
					enabled,
					JSON.stringify(input.actor),
				],
			);
		}
		return (await tx.query<Record<string, unknown>>("SELECT * FROM browser_capture_profiles WHERE id=$1", [id]))
			.rows[0];
	});
}

export async function refreshBrowserCaptureRuntime(
	database: Database,
	input: {
		organizationId: string;
		profileId: string;
		runtimeStatus: "ready" | "degraded" | "offline";
		diagnostics?: Record<string, unknown>;
	},
) {
	const diagnostics = input.diagnostics ?? {};
	assertNoSecretsInMetadata(diagnostics);
	const res = await database.query<Record<string, unknown>>(
		`UPDATE browser_capture_profiles
		 SET runtime_status=$3, diagnostics=$4::jsonb, last_checked_at=now(), updated_at=now()
		 WHERE id=$1 AND organization_id=$2
		 RETURNING *`,
		[input.profileId, input.organizationId, input.runtimeStatus, JSON.stringify(diagnostics)],
	);
	if (!res.rows[0]) throw new Error("browser_profile_not_found");
	return res.rows[0];
}

async function enforceBrowserProfileAndDailyCap(
	tx: Database,
	organizationId: string,
	profileId: string | null | undefined,
	platform: string,
	dryRun: boolean,
) {
	let dailyCap = 200;
	if (profileId) {
		const prof = (
			await tx.query<{ enabled: boolean; daily_cap: number }>(
				"SELECT enabled,daily_cap FROM browser_capture_profiles WHERE id=$1 AND organization_id=$2",
				[profileId, organizationId],
			)
		).rows[0];
		if (!prof) throw new Error("browser_profile_not_found");
		if (!prof.enabled && !dryRun) throw new Error("browser_profile_disabled");
		dailyCap = prof.daily_cap;
	}
	if (dryRun) return;
	const usedToday =
		(
			await tx.query<{ count: number }>(
				`SELECT count(*)::int AS count FROM browser_captures
				 WHERE organization_id=$1 AND lower(platform)=lower($2) AND dry_run=false
				 AND captured_at >= date_trunc('day', now())`,
				[organizationId, platform.trim()],
			)
		).rows[0]?.count ?? 0;
	if (usedToday >= dailyCap) {
		throw new Error("browser_capture_daily_cap_exceeded");
	}
}

export async function recordBrowserCapture(
	database: Database,
	input: {
		organizationId: string;
		projectId?: string | null;
		profileId?: string | null;
		taskId?: string | null;
		runId?: string | null;
		agentId?: string | null;
		platform: string;
		queryText: string;
		region?: string;
		language?: string;
		accountCategory?: "anonymous" | "logged_in_user";
		browserInfo?: Record<string, unknown>;
		status: "complete" | "failed";
		failureCode?: BrowserCaptureFailureCode | null;
		answerText?: string;
		visibleSources?: Array<{ title?: string; url: string; cited?: boolean }>;
		domSummaryHash: string;
		screenshotSha256?: string | null;
		screenshotLocalRef?: string | null;
		dryRun?: boolean;
	},
): Promise<{ id: string; contractVersion: string; consumerAppEquivalent: false; dryRun: boolean }> {
	const browserInfo = input.browserInfo ?? {};
	assertNoSecretsInMetadata(browserInfo);
	if (!input.platform.trim() || !input.queryText.trim() || !input.domSummaryHash.trim()) {
		throw new Error("browser_capture_invalid_input");
	}
	if (input.status === "complete" && input.failureCode) {
		throw new Error("browser_capture_invalid_status");
	}
	if (input.status === "failed" && !input.failureCode) {
		throw new Error("browser_capture_failure_code_required");
	}

	const dryRun = Boolean(input.dryRun);
	const region = (input.region ?? "CN").trim();
	const language = (input.language ?? "zh-CN").trim();
	const accountCategory = input.accountCategory ?? "anonymous";
	const failureCode = input.status === "failed" ? (input.failureCode ?? "blocked") : null;
	const answerText = (input.answerText ?? "").trim();
	const visibleSources = JSON.stringify(input.visibleSources ?? []);
	const screenshotSha256 = input.screenshotSha256?.trim() || null;
	const screenshotLocalRef = input.screenshotLocalRef?.trim() || null;

	return database.transaction(async (tx) => {
		await enforceBrowserProfileAndDailyCap(tx, input.organizationId, input.profileId, input.platform, dryRun);
		const id = randomUUID();
		await tx.query(
			`INSERT INTO browser_captures (
				id,organization_id,project_id,profile_id,task_id,run_id,agent_id,
				contract_version,consumer_app_equivalent,platform,query_text,region,language,
				account_category,browser_info,status,failure_code,answer_text,visible_sources,
				dom_summary_hash,screenshot_sha256,screenshot_local_ref,dry_run
			) VALUES (
				$1,$2,$3,$4,$5,$6,$7,$8,false,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18::jsonb,$19,$20,$21,$22
			)`,
			[
				id,
				input.organizationId,
				input.projectId ?? null,
				input.profileId ?? null,
				input.taskId ?? null,
				input.runId ?? null,
				input.agentId ?? null,
				BROWSER_CAPTURE_CONTRACT,
				input.platform.trim().toLowerCase(),
				input.queryText.trim(),
				region,
				language,
				accountCategory,
				JSON.stringify(browserInfo),
				input.status,
				failureCode,
				answerText,
				visibleSources,
				input.domSummaryHash.trim(),
				screenshotSha256,
				screenshotLocalRef,
				dryRun,
			],
		);

		return {
			id,
			contractVersion: BROWSER_CAPTURE_CONTRACT,
			consumerAppEquivalent: false,
			dryRun,
		};
	});
}

export async function getBrowserCaptureStatus(
	database: Database,
	organizationId: string,
	projectId: string | null = null,
) {
	const [profilesRes, statsRes] = await Promise.all([
		database.query<Record<string, unknown>>(
			`SELECT * FROM browser_capture_profiles
			 WHERE organization_id=$1 AND ($2::text IS NULL OR project_id IS NULL OR project_id=$2)
			 ORDER BY enabled DESC, updated_at DESC`,
			[organizationId, projectId],
		),
		database.query<{ platform: string; status: string; failure_code: string | null; count: number }>(
			`SELECT platform, status, failure_code, count(*)::int AS count
			 FROM browser_captures
			 WHERE organization_id=$1 AND dry_run=false
			 AND ($2::text IS NULL OR project_id=$2)
			 AND captured_at >= date_trunc('day', now())
			 GROUP BY platform, status, failure_code`,
			[organizationId, projectId],
		),
	]);
	return {
		contractVersion: BROWSER_CAPTURE_CONTRACT,
		consumerAppEquivalent: false,
		comparableToApiBatches: false,
		profiles: profilesRes.rows,
		todayUsage: statsRes.rows,
	};
}
