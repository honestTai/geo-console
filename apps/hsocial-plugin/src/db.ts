import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const PLUGIN_ID = "zz-geo";

export const DEFAULT_BROWSER_PLATFORMS = [
	{ platform: "chatgpt_web", displayName: "ChatGPT 网页端", maxConcurrency: 1, minIntervalSec: 30, dailyCap: 60 },
	{ platform: "yuanbao_web", displayName: "腾讯元宝网页端", maxConcurrency: 1, minIntervalSec: 25, dailyCap: 80 },
	{ platform: "deepseek_web", displayName: "DeepSeek 网页端", maxConcurrency: 1, minIntervalSec: 30, dailyCap: 60 },
	{ platform: "kimi_web", displayName: "Kimi 网页端", maxConcurrency: 1, minIntervalSec: 25, dailyCap: 80 },
	{ platform: "doubao_web", displayName: "豆包网页端", maxConcurrency: 1, minIntervalSec: 30, dailyCap: 60 },
	{ platform: "qwen_web", displayName: "通义千问网页端", maxConcurrency: 1, minIntervalSec: 25, dailyCap: 80 },
	{ platform: "perplexity_web", displayName: "Perplexity 网页端", maxConcurrency: 1, minIntervalSec: 30, dailyCap: 50 },
	{ platform: "claude_web", displayName: "Claude 网页端", maxConcurrency: 1, minIntervalSec: 35, dailyCap: 40 },
	{ platform: "gemini_web", displayName: "Gemini 网页端", maxConcurrency: 1, minIntervalSec: 30, dailyCap: 60 },
] as const;

/**
 * Resolve the shared SQLite file path for both `service.mjs` and `mcp/server.mjs`
 * without requiring any custom environment variable from hsocial.
 *
 * When installed under `<hsocialHome>/plugins/<pluginId>/...`, walking up to the
 * `plugins` parent directory resolves `<hsocialHome>/plugin-data/<pluginId>/geo.sqlite`
 * identically even when `HSOCIAL_HOME` is customized.
 */
export function resolvePluginDbPath(moduleUrl: string = import.meta.url, env: NodeJS.ProcessEnv = process.env): string {
	const explicit = env.ZZ_GEO_PLUGIN_DB_PATH?.trim();
	if (explicit) return resolve(explicit);

	const hsocialEnv = env.HSOCIAL_HOME?.trim();
	if (hsocialEnv) {
		return join(resolve(hsocialEnv), "plugin-data", PLUGIN_ID, "geo.sqlite");
	}

	try {
		let dir = dirname(fileURLToPath(moduleUrl));
		for (let depth = 0; depth < 6; depth += 1) {
			const parent = dirname(dir);
			if (parent === dir) break;
			if (basename(parent) === "plugins" && basename(dir) === PLUGIN_ID) {
				const homeRoot = dirname(parent);
				return join(homeRoot, "plugin-data", PLUGIN_ID, "geo.sqlite");
			}
			dir = parent;
		}
	} catch {
		// Fall back to default ~/.hsocial path.
	}

	return join(homedir(), ".hsocial", "plugin-data", PLUGIN_ID, "geo.sqlite");
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS projects (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	brand_name TEXT NOT NULL,
	aliases_json TEXT NOT NULL DEFAULT '[]',
	website_url TEXT,
	domains_json TEXT NOT NULL DEFAULT '[]',
	industry TEXT NOT NULL DEFAULT '',
	description TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
	active_scope_version INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_scopes (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id),
	version INTEGER NOT NULL,
	competitors_json TEXT NOT NULL DEFAULT '[]',
	prompts_json TEXT NOT NULL DEFAULT '[]',
	notes TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	UNIQUE(project_id, version)
);

CREATE TABLE IF NOT EXISTS browser_platform_policies (
	platform TEXT PRIMARY KEY,
	display_name TEXT NOT NULL,
	enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
	max_concurrency INTEGER NOT NULL DEFAULT 1 CHECK (max_concurrency >= 1 AND max_concurrency <= 10),
	min_interval_sec INTEGER NOT NULL DEFAULT 25 CHECK (min_interval_sec >= 0 AND min_interval_sec <= 3600),
	daily_cap INTEGER NOT NULL DEFAULT 60 CHECK (daily_cap >= 1 AND daily_cap <= 5000),
	last_claimed_at TEXT,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS experiment_batches (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id),
	kind TEXT NOT NULL CHECK (kind IN ('quick_audit', 'baseline', 'retest')),
	scope_version INTEGER NOT NULL,
	status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'complete', 'partial', 'failed')),
	compare_to_batch_id TEXT REFERENCES experiment_batches(id),
	account_category TEXT NOT NULL DEFAULT 'anonymous' CHECK (account_category IN ('anonymous', 'logged_in_user')),
	platforms_json TEXT NOT NULL,
	frozen_config_json TEXT NOT NULL,
	contract_json TEXT NOT NULL,
	planned_samples INTEGER NOT NULL,
	completed_samples INTEGER NOT NULL DEFAULT 0,
	failed_samples INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	completed_at TEXT
);

CREATE TABLE IF NOT EXISTS capture_jobs (
	id TEXT PRIMARY KEY,
	batch_id TEXT NOT NULL REFERENCES experiment_batches(id),
	project_id TEXT NOT NULL REFERENCES projects(id),
	prompt_id TEXT NOT NULL,
	prompt_text TEXT NOT NULL,
	prompt_intent TEXT NOT NULL DEFAULT 'unbranded',
	platform TEXT NOT NULL,
	attempt INTEGER NOT NULL CHECK (attempt >= 1),
	sample_key TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'leased', 'complete', 'failed')),
	lease_id TEXT,
	lease_generation INTEGER NOT NULL DEFAULT 0,
	lease_owner TEXT,
	lease_expires_at TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE(batch_id, sample_key)
);

CREATE INDEX IF NOT EXISTS idx_capture_jobs_queue ON capture_jobs(status, platform, created_at);
CREATE INDEX IF NOT EXISTS idx_capture_jobs_batch ON capture_jobs(batch_id, status);

CREATE TABLE IF NOT EXISTS query_captures (
	id TEXT PRIMARY KEY,
	batch_id TEXT NOT NULL REFERENCES experiment_batches(id),
	job_id TEXT NOT NULL UNIQUE REFERENCES capture_jobs(id),
	project_id TEXT NOT NULL REFERENCES projects(id),
	prompt_id TEXT NOT NULL,
	prompt_text TEXT NOT NULL,
	prompt_intent TEXT NOT NULL DEFAULT 'unbranded',
	platform TEXT NOT NULL,
	attempt INTEGER NOT NULL,
	sample_key TEXT NOT NULL,
	status TEXT NOT NULL,
	answer_text TEXT,
	sources_json TEXT NOT NULL DEFAULT '[]',
	query_fan_out_json TEXT NOT NULL DEFAULT '[]',
	source_visibility TEXT NOT NULL DEFAULT 'unavailable',
	fanout_visibility TEXT NOT NULL DEFAULT 'unavailable',
	page_url TEXT NOT NULL,
	content_hash TEXT,
	failure_code TEXT,
	failure_message TEXT,
	latency_ms INTEGER NOT NULL DEFAULT 0,
	captured_at TEXT NOT NULL,
	raw_record_json TEXT NOT NULL,
	UNIQUE(batch_id, sample_key)
);

CREATE INDEX IF NOT EXISTS idx_query_captures_batch ON query_captures(batch_id, platform);
CREATE INDEX IF NOT EXISTS idx_query_captures_project ON query_captures(project_id, captured_at);

CREATE TRIGGER IF NOT EXISTS trg_query_captures_no_update
BEFORE UPDATE ON query_captures
BEGIN
	SELECT RAISE(ABORT, 'query_captures is append-only immutable evidence');
END;

CREATE TRIGGER IF NOT EXISTS trg_query_captures_no_delete
BEFORE DELETE ON query_captures
BEGIN
	SELECT RAISE(ABORT, 'query_captures is append-only immutable evidence');
END;

CREATE TABLE IF NOT EXISTS semantic_observations (
	id TEXT PRIMARY KEY,
	batch_id TEXT NOT NULL REFERENCES experiment_batches(id),
	capture_id TEXT NOT NULL REFERENCES query_captures(id),
	project_id TEXT NOT NULL REFERENCES projects(id),
	validation_status TEXT NOT NULL CHECK (validation_status IN ('valid', 'needs_review', 'failed')),
	issues_json TEXT NOT NULL DEFAULT '[]',
	observation_json TEXT NOT NULL,
	contract_json TEXT NOT NULL,
	adopted INTEGER NOT NULL DEFAULT 0 CHECK (adopted IN (0, 1)),
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_semantic_obs_batch ON semantic_observations(batch_id, capture_id, adopted);

CREATE TABLE IF NOT EXISTS metric_snapshots (
	id TEXT PRIMARY KEY,
	batch_id TEXT NOT NULL REFERENCES experiment_batches(id),
	project_id TEXT NOT NULL REFERENCES projects(id),
	platform_metrics_json TEXT NOT NULL,
	overall_metrics_json TEXT NOT NULL,
	intent_breakdown_json TEXT NOT NULL DEFAULT '{}',
	drift_json TEXT,
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_metric_snapshots_batch ON metric_snapshots(batch_id, created_at);

CREATE TABLE IF NOT EXISTS website_audits (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id),
	page_url TEXT NOT NULL,
	score INTEGER NOT NULL CHECK (score >= 0 AND score <= 100),
	findings_json TEXT NOT NULL DEFAULT '[]',
	checks_json TEXT NOT NULL DEFAULT '[]',
	summary TEXT NOT NULL DEFAULT '',
	captured_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_website_audits_project ON website_audits(project_id, captured_at);

CREATE TRIGGER IF NOT EXISTS trg_website_audits_no_update
BEFORE UPDATE ON website_audits
BEGIN
	SELECT RAISE(ABORT, 'website_audits is append-only immutable evidence');
END;

CREATE TRIGGER IF NOT EXISTS trg_website_audits_no_delete
BEFORE DELETE ON website_audits
BEGIN
	SELECT RAISE(ABORT, 'website_audits is append-only immutable evidence');
END;

CREATE TABLE IF NOT EXISTS drafts (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id),
	batch_id TEXT REFERENCES experiment_batches(id),
	purpose TEXT NOT NULL CHECK (purpose IN ('diagnosis', 'remediation', 'article', 'report_narrative')),
	title TEXT NOT NULL,
	summary TEXT NOT NULL DEFAULT '',
	content_md TEXT NOT NULL,
	structured_json TEXT NOT NULL DEFAULT '{}',
	evidence_ids_json TEXT NOT NULL DEFAULT '[]',
	revision INTEGER NOT NULL DEFAULT 1,
	content_hash TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'awaiting_approval' CHECK (status IN ('awaiting_approval', 'approved', 'rejected')),
	submitted_by TEXT NOT NULL DEFAULT 'mcp_agent',
	created_at TEXT NOT NULL,
	decided_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_drafts_project_status ON drafts(project_id, status, created_at);

CREATE TABLE IF NOT EXISTS approval_decisions (
	id TEXT PRIMARY KEY,
	draft_id TEXT NOT NULL REFERENCES drafts(id),
	project_id TEXT NOT NULL REFERENCES projects(id),
	decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
	note TEXT NOT NULL DEFAULT '',
	decided_by TEXT NOT NULL DEFAULT 'dashboard_human',
	draft_revision INTEGER NOT NULL,
	content_hash TEXT NOT NULL,
	created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS trg_approval_decisions_no_update
BEFORE UPDATE ON approval_decisions
BEGIN
	SELECT RAISE(ABORT, 'approval_decisions is append-only immutable audit log');
END;

CREATE TRIGGER IF NOT EXISTS trg_approval_decisions_no_delete
BEFORE DELETE ON approval_decisions
BEGIN
	SELECT RAISE(ABORT, 'approval_decisions is append-only immutable audit log');
END;

CREATE TABLE IF NOT EXISTS report_snapshots (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id),
	batch_id TEXT NOT NULL REFERENCES experiment_batches(id),
	draft_id TEXT REFERENCES drafts(id),
	title TEXT NOT NULL,
	snapshot_hash TEXT NOT NULL,
	payload_json TEXT NOT NULL,
	html_content TEXT NOT NULL,
	markdown_content TEXT NOT NULL,
	csv_content TEXT NOT NULL,
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_report_snapshots_project ON report_snapshots(project_id, created_at);

CREATE TRIGGER IF NOT EXISTS trg_report_snapshots_no_update
BEFORE UPDATE ON report_snapshots
BEGIN
	SELECT RAISE(ABORT, 'report_snapshots is append-only immutable evidence');
END;

CREATE TRIGGER IF NOT EXISTS trg_report_snapshots_no_delete
BEFORE DELETE ON report_snapshots
BEGIN
	SELECT RAISE(ABORT, 'report_snapshots is append-only immutable evidence');
END;

CREATE TABLE IF NOT EXISTS knowledge_notes (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id),
	kind TEXT NOT NULL CHECK (kind IN ('fact', 'publication_receipt')),
	title TEXT NOT NULL,
	content TEXT NOT NULL,
	source_url TEXT,
	verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_knowledge_notes_project ON knowledge_notes(project_id, kind, updated_at);
`;

export function openPluginDb(dbPath: string = resolvePluginDbPath()): DatabaseSync {
	if (dbPath !== ":memory:") {
		mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
	}
	const db = new DatabaseSync(dbPath);
	db.exec("PRAGMA journal_mode = WAL;");
	db.exec("PRAGMA synchronous = NORMAL;");
	db.exec("PRAGMA busy_timeout = 5000;");
	db.exec("PRAGMA foreign_keys = ON;");
	db.exec(SCHEMA_SQL);
	seedBrowserPolicies(db);
	return db;
}

function seedBrowserPolicies(db: DatabaseSync): void {
	const now = new Date().toISOString();
	const stmt = db.prepare(`
		INSERT OR IGNORE INTO browser_platform_policies
			(platform, display_name, enabled, max_concurrency, min_interval_sec, daily_cap, updated_at)
		VALUES (?, ?, 1, ?, ?, ?, ?)
	`);
	for (const p of DEFAULT_BROWSER_PLATFORMS) {
		stmt.run(p.platform, p.displayName, p.maxConcurrency, p.minIntervalSec, p.dailyCap, now);
	}
}

export function withWriteTx<T>(db: DatabaseSync, work: () => T): T {
	db.exec("BEGIN IMMEDIATE;");
	try {
		const result = work();
		db.exec("COMMIT;");
		return result;
	} catch (error) {
		try {
			db.exec("ROLLBACK;");
		} catch {
			// Ignore rollback error if transaction already aborted.
		}
		throw error;
	}
}
