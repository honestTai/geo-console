#!/usr/bin/env node
import { createInterface } from "node:readline";
import type { DatabaseSync } from "node:sqlite";
import { ZodError } from "zod";
import { openPluginDb, resolvePluginDbPath } from "./db";
import {
	archiveProject,
	buildReadonlySnapshot,
	decideApprovalByHuman,
	freezeReportSnapshot,
	GeoPluginError,
	getBatchDetail,
	getProjectDetail,
	getReportSnapshot,
	listBatches,
	listBrowserPlatformsStatus,
	listDrafts,
	listKnowledgeNotes,
	listProjects,
	listReports,
	listWebsiteAudits,
	updateBrowserPlatformPolicy,
} from "./domain";

export type ServiceEnvelope = { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };

type Handler = (db: DatabaseSync, params: Record<string, unknown>) => unknown;

const HANDLERS: Record<string, Handler> = {
	"dashboard.bootstrap": (db, params) => {
		const projects = listProjects(db, params.includeArchived === true);
		const policies = listBrowserPlatformsStatus(db);
		const pendingDrafts = listDrafts(db, { status: "awaiting_approval", limit: 100 });
		return {
			projects,
			policies,
			pendingApprovals: pendingDrafts.length,
			readonlySnapshot: buildReadonlySnapshot(db),
		};
	},
	"projects.list": (db, params) => ({
		projects: listProjects(db, params.includeArchived === true),
	}),
	"projects.get": (db, params) => getProjectDetail(db, String(params.projectId ?? "")),
	"projects.archive": (db, params) => ({
		project: archiveProject(db, String(params.projectId ?? "")),
		readonlySnapshot: buildReadonlySnapshot(db),
	}),
	"batches.list": (db, params) => ({
		batches: listBatches(db, String(params.projectId ?? ""), Number(params.limit ?? 20)),
	}),
	"batches.get": (db, params) =>
		getBatchDetail(db, String(params.batchId ?? ""), {
			platform: typeof params.platform === "string" ? params.platform : undefined,
			intent: typeof params.intent === "string" ? params.intent : undefined,
			status: typeof params.status === "string" ? params.status : undefined,
			limit: typeof params.limit === "number" ? params.limit : 40,
			offset: typeof params.offset === "number" ? params.offset : 0,
		}),
	"audits.list": (db, params) => ({
		audits: listWebsiteAudits(db, String(params.projectId ?? ""), Number(params.limit ?? 20)),
	}),
	"knowledge.list": (db, params) => ({
		notes: listKnowledgeNotes(db, String(params.projectId ?? ""), Number(params.limit ?? 50)),
	}),
	"drafts.list": (db, params) => ({
		drafts: listDrafts(db, {
			projectId: typeof params.projectId === "string" ? params.projectId : undefined,
			status: typeof params.status === "string" ? params.status : undefined,
			purpose: typeof params.purpose === "string" ? params.purpose : undefined,
			limit: typeof params.limit === "number" ? params.limit : 50,
		}),
	}),
	"approvals.decide": (db, params) => {
		const decided = decideApprovalByHuman(db, params);
		return { ...decided, readonlySnapshot: buildReadonlySnapshot(db) };
	},
	"reports.list": (db, params) => ({
		reports: listReports(db, String(params.projectId ?? ""), Number(params.limit ?? 20)),
	}),
	"reports.get": (db, params) => getReportSnapshot(db, String(params.reportId ?? ""), params.includeBodies !== false),
	"reports.freeze": (db, params) => freezeReportSnapshot(db, params),
	"policies.list": (db) => ({ policies: listBrowserPlatformsStatus(db) }),
	"policies.update": (db, params) => ({ policy: updateBrowserPlatformPolicy(db, params) }),
};

export function handleServiceCall(
	db: DatabaseSync,
	method: string,
	params: Record<string, unknown> = {},
): ServiceEnvelope {
	const handler = HANDLERS[method];
	if (!handler) {
		return { ok: false, error: { code: "UNKNOWN_METHOD", message: `不支持的服务方法：${method}` } };
	}
	try {
		return { ok: true, data: handler(db, params) };
	} catch (error) {
		if (error instanceof GeoPluginError) {
			return { ok: false, error: { code: error.code, message: error.message } };
		}
		if (error instanceof ZodError) {
			const issue = error.issues[0];
			return {
				ok: false,
				error: {
					code: "INVALID_ARGUMENT",
					message: issue ? `参数无效（${issue.path.join(".") || "input"}）：${issue.message}` : "参数无效",
				},
			};
		}
		return {
			ok: false,
			error: {
				code: "INTERNAL_ERROR",
				message: error instanceof Error ? error.message : "内部处理失败",
			},
		};
	}
}

export function startServiceLoop(dbPath: string = resolvePluginDbPath(import.meta.url)): void {
	const db = openPluginDb(dbPath);
	const rl = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });

	const writeLine = (payload: Record<string, unknown>) => {
		process.stdout.write(`${JSON.stringify(payload)}\n`);
	};

	rl.on("line", (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;
		let parsed: { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
		try {
			parsed = JSON.parse(trimmed) as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
		} catch {
			return;
		}
		if (parsed.jsonrpc !== "2.0" || typeof parsed.method !== "string") return;
		const params =
			parsed.params && typeof parsed.params === "object" && !Array.isArray(parsed.params)
				? (parsed.params as Record<string, unknown>)
				: {};
		const envelope = handleServiceCall(db, parsed.method, params);
		// Always reply inside `result` so hsocial v1 ServiceWorker preserves structured business errors.
		writeLine({ jsonrpc: "2.0", id: parsed.id ?? null, result: envelope });
	});

	const close = () => {
		try {
			db.close();
		} catch {
			// Ignore close error on shutdown.
		}
	};
	rl.once("close", close);
	process.once("SIGTERM", () => {
		close();
		process.exit(0);
	});
	process.once("SIGINT", () => {
		close();
		process.exit(0);
	});
}

const isEntrypoint =
	process.argv[1] !== undefined && (process.argv[1].endsWith("service.mjs") || process.argv[1].endsWith("service.ts"));
if (isEntrypoint) {
	startServiceLoop();
}
