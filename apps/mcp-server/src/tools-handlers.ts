import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { GeoApiClient } from "./client";

type ToolArgs = Record<string, unknown>;
type ToolHandler = (client: GeoApiClient, args: ToolArgs) => Promise<unknown>;

const reqStr = z.string().trim().min(1);
const optStr = z.string().trim().min(1).optional();
const pageParams = z.object({
	page: z.number().int().min(1).optional(),
	pageSize: z.number().int().min(1).max(100).optional(),
	search: z.string().optional(),
});

const enc = (value: string): string => encodeURIComponent(value);

async function readWorkflowGuide(): Promise<string> {
	const here = dirname(fileURLToPath(import.meta.url));
	return readFile(resolve(here, "../SKILL.md"), "utf8");
}

function buildVaultNoteBody(args: ToolArgs): Record<string, unknown> {
	const body: Record<string, unknown> = {
		projectId: args.projectId ?? null,
		layer: args.layer ?? "wiki",
		noteType: reqStr.parse(args.noteType),
		title: reqStr.parse(args.title),
		contentMarkdown: reqStr.parse(args.contentMarkdown),
		sources: Array.isArray(args.sources) ? args.sources : [],
		links: Array.isArray(args.links) ? args.links : [],
		usableForPublic: Boolean(args.usableForPublic),
		validUntil: args.validUntil ?? null,
	};
	if (typeof args.slug === "string" && args.slug.trim()) body.slug = args.slug.trim();
	if (args.frontmatter && typeof args.frontmatter === "object") body.frontmatter = args.frontmatter;
	if (Array.isArray(args.tags)) body.tags = args.tags;
	return body;
}

function handleVault(client: GeoApiClient, args: ToolArgs): Promise<unknown> {
	const action = z.enum(["list", "get", "create", "revise"]).parse(args.action);
	if (action === "list") {
		return client.request("GET", "/api/agent-platform/vault/notes", {
			query: {
				projectId: optStr.parse(args.projectId),
				layer: optStr.parse(args.layer),
				noteType: optStr.parse(args.noteType),
				status: optStr.parse(args.status),
				usableForPublicOnly: typeof args.usableForPublicOnly === "boolean" ? args.usableForPublicOnly : undefined,
				search: typeof args.search === "string" ? args.search : undefined,
				page: typeof args.page === "number" ? args.page : undefined,
				pageSize: typeof args.pageSize === "number" ? args.pageSize : undefined,
			},
		});
	}
	if (action === "get") {
		return client.request("GET", `/api/agent-platform/vault/notes/${enc(reqStr.parse(args.noteId))}`);
	}
	const body = buildVaultNoteBody(args);
	if (action === "revise") {
		const noteId = reqStr.parse(args.noteId);
		if (typeof args.parentRevision === "number") body.parentRevision = args.parentRevision;
		return client.request("POST", `/api/agent-platform/vault/notes/${enc(noteId)}/revisions`, { body });
	}
	return client.request("POST", "/api/agent-platform/vault/notes", { body });
}

function handleArticles(client: GeoApiClient, args: ToolArgs): Promise<unknown> {
	const action = z.enum(["list", "get", "generate", "update", "quality"]).parse(args.action);
	if (action === "list") {
		const projectId = reqStr.parse(args.projectId);
		return client.request("GET", `/api/projects/${enc(projectId)}/articles`, {
			query: {
				batchId: optStr.parse(args.batchId),
				status: optStr.parse(args.status),
				page: typeof args.page === "number" ? args.page : undefined,
				pageSize: typeof args.pageSize === "number" ? args.pageSize : undefined,
			},
		});
	}
	if (action === "get") return client.request("GET", `/api/articles/${enc(reqStr.parse(args.articleId))}`);
	if (action === "generate") {
		return client.request("POST", `/api/projects/${enc(reqStr.parse(args.projectId))}/articles/generate`, {
			body: { batchId: reqStr.parse(args.batchId) },
		});
	}
	if (action === "quality") {
		return client.request("POST", `/api/articles/${enc(reqStr.parse(args.articleId))}/quality`, {
			body: { includeCustomerKnowledge: args.includeCustomerKnowledge !== false },
		});
	}
	const patch: Record<string, unknown> = {};
	if (args.title !== undefined) patch.title = args.title;
	if (args.bodyMarkdown !== undefined) patch.bodyMarkdown = args.bodyMarkdown;
	if (args.status !== undefined) patch.status = args.status;
	if (args.publicationPlan !== undefined) patch.publicationPlan = args.publicationPlan;
	return client.request("PATCH", `/api/articles/${enc(reqStr.parse(args.articleId))}`, { body: patch });
}

function handlePublications(client: GeoApiClient, args: ToolArgs): Promise<unknown> {
	const action = z
		.enum(["list_channels", "save_channel", "list_orders", "create_order", "transition"])
		.parse(args.action);
	if (action === "list_channels") {
		return client.request("GET", `/api/projects/${enc(reqStr.parse(args.projectId))}/publication-channels`, {
			query: pageParams.parse(args),
		});
	}
	if (action === "save_channel") {
		const body = {
			name: reqStr.parse(args.name),
			channelType: optStr.parse(args.channelType) ?? "website",
			targetUrl: optStr.parse(args.targetUrl) ?? null,
			notes: typeof args.notes === "string" ? args.notes : null,
		};
		if (args.channelId) {
			return client.request("PUT", `/api/publication-channels/${enc(reqStr.parse(args.channelId))}`, { body });
		}
		return client.request("POST", `/api/projects/${enc(reqStr.parse(args.projectId))}/publication-channels`, { body });
	}
	if (action === "list_orders") {
		return client.request("GET", `/api/projects/${enc(reqStr.parse(args.projectId))}/publications`, {
			query: {
				status: optStr.parse(args.status),
				channelId: optStr.parse(args.channelId),
				articleId: optStr.parse(args.articleId),
				page: typeof args.page === "number" ? args.page : undefined,
				pageSize: typeof args.pageSize === "number" ? args.pageSize : undefined,
			},
		});
	}
	if (action === "create_order") {
		return client.request("POST", `/api/projects/${enc(reqStr.parse(args.projectId))}/publications`, {
			body: {
				articleId: reqStr.parse(args.articleId),
				channelId: reqStr.parse(args.channelId),
				notes: typeof args.notes === "string" ? args.notes : undefined,
			},
		});
	}
	return client.request("POST", `/api/publications/${enc(reqStr.parse(args.orderId))}/transition`, {
		body: {
			status: reqStr.parse(args.status),
			publishedUrl: optStr.parse(args.publishedUrl),
			note: typeof args.receiptNote === "string" ? args.receiptNote : undefined,
		},
	});
}

function handleReports(client: GeoApiClient, args: ToolArgs): Promise<unknown> {
	const action = z.enum(["list", "get", "request_pdf", "pdf_status"]).parse(args.action);
	if (action === "list") {
		return client.request("GET", `/api/projects/${enc(reqStr.parse(args.projectId))}/reports`, {
			query: {
				batchId: optStr.parse(args.batchId),
				page: typeof args.page === "number" ? args.page : undefined,
				pageSize: typeof args.pageSize === "number" ? args.pageSize : undefined,
			},
		});
	}
	const reportId = reqStr.parse(args.reportId);
	if (action === "get") return client.request("GET", `/api/reports/${enc(reportId)}`);
	if (action === "request_pdf") return client.request("POST", `/api/reports/${enc(reportId)}/pdf`, { body: {} });
	return client.request("GET", `/api/reports/${enc(reportId)}/pdf`);
}

function buildBrowserSubmitBody(args: ToolArgs): Record<string, unknown> {
	return {
		projectId: args.projectId ?? null,
		profileId: args.profileId ?? null,
		platform: reqStr.parse(args.platform),
		queryText: reqStr.parse(args.queryText),
		region: args.region,
		language: args.language,
		accountCategory: args.accountCategory,
		browserInfo: args.browserInfo,
		status: reqStr.parse(args.status),
		failureCode: args.failureCode ?? null,
		answerText: args.answerText,
		visibleSources: args.visibleSources,
		domSummaryHash: reqStr.parse(args.domSummaryHash),
		screenshotSha256: args.screenshotSha256 ?? null,
		screenshotLocalRef: args.screenshotLocalRef ?? null,
		dryRun: Boolean(args.dryRun),
	};
}

function handleBrowserCapture(client: GeoApiClient, args: ToolArgs): Promise<unknown> {
	const action = z.enum(["status", "configure", "refresh_runtime", "submit", "list"]).parse(args.action);
	if (action === "status") {
		return client.request("GET", "/api/agent-platform/browser-captures/profiles", {
			query: { projectId: optStr.parse(args.projectId) },
		});
	}
	if (action === "list") {
		return client.request("GET", "/api/agent-platform/browser-captures", {
			query: {
				...pageParams.parse(args),
				projectId: optStr.parse(args.projectId),
				status: optStr.parse(args.status),
				platform: optStr.parse(args.platform),
			},
		});
	}
	if (action === "configure") {
		return client.request("POST", "/api/agent-platform/browser-captures/profiles", {
			body: {
				projectId: args.projectId ?? null,
				name: reqStr.parse(args.name),
				browserType: args.browserType ?? "chrome_cdp",
				cdpUrl: args.cdpUrl ?? "http://127.0.0.1:9222",
				accountCategory: args.accountCategory ?? "anonymous",
				rateLimitPerMinute: args.rateLimitPerMinute ?? 6,
				dailyCap: args.dailyCap ?? 200,
				enabled: args.enabled ?? true,
			},
		});
	}
	if (action === "refresh_runtime") {
		return client.request(
			"POST",
			`/api/agent-platform/browser-captures/profiles/${enc(reqStr.parse(args.profileId))}/runtime`,
			{ body: { runtimeStatus: reqStr.parse(args.runtimeStatus), diagnostics: args.diagnostics ?? {} } },
		);
	}
	return client.request("POST", "/api/agent-platform/browser-captures", { body: buildBrowserSubmitBody(args) });
}

function buildCommentIngestBody(args: ToolArgs): Record<string, unknown> {
	return {
		projectId: args.projectId ?? null,
		sourceId: args.sourceId ?? null,
		sourceKind: reqStr.parse(args.sourceKind),
		externalThreadId: reqStr.parse(args.externalThreadId),
		externalMessageId: reqStr.parse(args.externalMessageId),
		articleId: args.articleId ?? null,
		title: args.title,
		threadUrl: args.threadUrl ?? null,
		authorHandle: args.authorHandle,
		bodyText: reqStr.parse(args.bodyText),
		messageUrl: args.messageUrl ?? null,
		classification: args.classification,
	};
}

function handleCommentWorkflow(client: GeoApiClient, args: ToolArgs): Promise<unknown> {
	const action = z
		.enum(["status", "configure_source", "list_threads", "get_thread", "ingest", "submit_draft", "record_receipt"])
		.parse(args.action);
	if (action === "status") {
		return client.request("GET", "/api/agent-platform/comments/sources", {
			query: { projectId: optStr.parse(args.projectId) },
		});
	}
	if (action === "configure_source") {
		return client.request("POST", "/api/agent-platform/comments/sources", {
			body: {
				projectId: args.projectId ?? null,
				sourceKind: reqStr.parse(args.sourceKind),
				name: reqStr.parse(args.name),
				targetRef: reqStr.parse(args.targetRef),
				enabled: args.enabled ?? true,
			},
		});
	}
	if (action === "list_threads") {
		return client.request("GET", "/api/agent-platform/comments/threads", {
			query: {
				...pageParams.parse(args),
				projectId: optStr.parse(args.projectId),
				status: optStr.parse(args.status),
			},
		});
	}
	if (action === "get_thread") {
		return client.request("GET", `/api/agent-platform/comments/threads/${enc(reqStr.parse(args.threadId))}`);
	}
	if (action === "ingest") {
		return client.request("POST", "/api/agent-platform/comments/ingest", { body: buildCommentIngestBody(args) });
	}
	if (action === "submit_draft") {
		return client.request("POST", `/api/agent-platform/comments/threads/${enc(reqStr.parse(args.threadId))}/drafts`, {
			body: {
				replyMarkdown: reqStr.parse(args.replyMarkdown),
				citationRefs: Array.isArray(args.citationRefs) ? args.citationRefs : [],
				escalatedNoBasis: Boolean(args.escalatedNoBasis),
			},
		});
	}
	return client.request("POST", `/api/agent-platform/comments/drafts/${enc(reqStr.parse(args.draftId))}/receipt`, {
		body: {
			externalReplyUrl: args.externalReplyUrl ?? null,
			externalReplyId: args.externalReplyId ?? null,
			note: typeof args.note === "string" ? args.note : "",
			dryRun: Boolean(args.dryRun),
		},
	});
}

function handleVerificationWorkflow(client: GeoApiClient, args: ToolArgs): Promise<unknown> {
	const action = z.enum(["status", "configure_policy", "trigger"]).parse(args.action);
	if (action === "status") {
		return client.request("GET", "/api/agent-platform/verifications", {
			query: { projectId: optStr.parse(args.projectId) },
		});
	}
	if (action === "configure_policy") {
		return client.request("POST", "/api/agent-platform/verifications/policies", {
			body: {
				projectId: args.projectId ?? null,
				autoTriggerOnVerifiedReceipt: args.autoTriggerOnVerifiedReceipt ?? true,
				observationWindowHours: args.observationWindowHours ?? 24,
				publishAutomationLevel: args.publishAutomationLevel ?? "L0",
			},
		});
	}
	return client.request("POST", "/api/agent-platform/verifications/trigger", {
		body: {
			publicationOrderId: reqStr.parse(args.publicationOrderId),
			contentMatchVerified: args.contentMatchVerified ?? true,
			dryRun: Boolean(args.dryRun),
		},
	});
}

export const TOOL_HANDLERS: Readonly<Record<string, ToolHandler>> = {
	geo_system_health: async (client) => {
		const [health, mcpInfo] = await Promise.all([
			client.request("GET", "/api/health"),
			client.request("GET", "/api/mcp/info"),
		]);
		return { health, workspace: mcpInfo };
	},
	geo_get_settings: (client) => client.request("GET", "/api/settings"),
	geo_configure_provider: (client, args) => {
		const { providerId, ...body } = args;
		return client.request("PUT", `/api/settings/providers/${enc(reqStr.parse(providerId))}`, { body });
	},
	geo_test_provider: (client, args) =>
		client.request("POST", `/api/settings/providers/${enc(reqStr.parse(args.providerId))}/test`, { body: {} }),
	geo_configure_hrouter: async (client, args) => {
		const { runTest, ...body } = args;
		const saved = await client.request("PUT", "/api/settings/hrouter", { body });
		if (runTest) {
			const test = await client.request("POST", "/api/settings/hrouter/test", { body: {} });
			return { saved, test };
		}
		return saved;
	},

	geo_list_projects: (client, args) =>
		client.request("GET", "/api/projects", {
			query: {
				...pageParams.parse(args),
				status: optStr.parse(args.status),
			},
		}),
	geo_get_project: (client, args) => client.request("GET", `/api/projects/${enc(reqStr.parse(args.projectId))}`),
	geo_create_project: (client, args) => client.request("POST", "/api/projects", { body: args }),
	geo_update_project_profile: (client, args) => {
		const { projectId, ...body } = args;
		return client.request("PUT", `/api/projects/${enc(reqStr.parse(projectId))}`, { body });
	},
	geo_analyze_project_website: (client, args) =>
		client.request("POST", `/api/projects/${enc(reqStr.parse(args.projectId))}/analyze`, { body: {} }),
	geo_confirm_project_scope: (client, args) => {
		const { projectId, ...body } = args;
		return client.request("POST", `/api/projects/${enc(reqStr.parse(projectId))}/confirm`, { body });
	},
	geo_manage_project_lifecycle: (client, args) => {
		const projectId = reqStr.parse(args.projectId);
		const action = z.enum(["archive", "delete"]).parse(args.action);
		const body = { confirmName: reqStr.parse(args.confirmName), confirmed: true };
		return action === "archive"
			? client.request("POST", `/api/projects/${enc(projectId)}/archive`, { body })
			: client.request("DELETE", `/api/projects/${enc(projectId)}`, { body });
	},

	geo_create_capture_batch: (client, args) => {
		const { projectId, ...body } = args;
		return client.request("POST", `/api/projects/${enc(reqStr.parse(projectId))}/batches`, { body });
	},
	geo_browser_platforms: (client, args) => {
		const action = z.enum(["list", "configure"]).parse(args.action);
		if (action === "list") return client.request("GET", "/api/agent-platform/browser-batches/platforms");
		const platform = reqStr.parse(args.platform);
		const body: Record<string, unknown> = {};
		if (typeof args.maxConcurrency === "number") body.maxConcurrency = args.maxConcurrency;
		if (typeof args.minIntervalSeconds === "number") body.minIntervalSeconds = args.minIntervalSeconds;
		if (typeof args.dailyCap === "number") body.dailyCap = args.dailyCap;
		return client.request("PUT", `/api/agent-platform/browser-batches/platforms/${enc(platform)}`, { body });
	},
	geo_claim_browser_capture: (client, args) =>
		client.request("POST", "/api/agent-platform/browser-batches/claim", { body: args }),
	geo_release_browser_capture: (client, args) =>
		client.request("POST", "/api/agent-platform/browser-batches/release", { body: args }),
	geo_submit_batch_capture: (client, args) => {
		const { batchId, ...body } = args;
		return client.request("POST", `/api/batches/${enc(reqStr.parse(batchId))}/browser-captures`, { body });
	},
	geo_submit_semantic_judgments: (client, args) => {
		const { batchId, ...body } = args;
		return client.request("POST", `/api/batches/${enc(reqStr.parse(batchId))}/semantic-observations`, { body });
	},
	geo_submit_agent_draft: (client, args) => {
		const { projectId, ...body } = args;
		return client.request("POST", `/api/projects/${enc(reqStr.parse(projectId))}/agent-runs/submit-draft`, { body });
	},
	geo_submit_website_audit: (client, args) => {
		const { projectId, ...body } = args;
		return client.request("POST", `/api/projects/${enc(reqStr.parse(projectId))}/audit/agent-submit`, { body });
	},
	geo_get_batch: (client, args) => client.request("GET", `/api/batches/${enc(reqStr.parse(args.batchId))}`),
	geo_get_project_trends: (client, args) => {
		const projectId = reqStr.parse(args.projectId);
		const batchId = optStr.parse(args.batchId);
		return client.request(
			"GET",
			batchId ? `/api/projects/${enc(projectId)}/trends/${enc(batchId)}` : `/api/projects/${enc(projectId)}/trends`,
		);
	},
	geo_list_drift_alerts: async (client, args) => {
		const projectId = reqStr.parse(args.projectId);
		const alerts = await client.request("GET", `/api/projects/${enc(projectId)}/drift-alerts`, {
			query: pageParams.parse(args),
		});
		if (args.includeCosts) {
			const costs = await client.request("GET", `/api/projects/${enc(projectId)}/costs`);
			return { alerts, costs };
		}
		return alerts;
	},
	geo_save_monitoring_schedule: (client, args) => {
		const { projectId, ...body } = args;
		return client.request("PUT", `/api/projects/${enc(reqStr.parse(projectId))}/monitoring-schedule`, { body });
	},
	geo_reparse_measurement: (client, args) =>
		client.request("POST", `/api/batches/${enc(reqStr.parse(args.batchId))}/measurement`, { body: {} }),

	geo_get_evidence_reference: async (client, args) => {
		const projectId = reqStr.parse(args.projectId);
		if (args.batchId && args.captureId) {
			const path = `/api/batches/${enc(reqStr.parse(args.batchId))}/captures/${enc(reqStr.parse(args.captureId))}/analysis`;
			return args.triggerAnalysis ? client.request("POST", path, { body: {} }) : client.request("GET", path);
		}
		const evidenceId = reqStr.parse(args.evidenceId);
		const ref = (await client.request(
			"GET",
			`/api/projects/${enc(projectId)}/evidence-reference/${enc(evidenceId)}`,
		)) as { kind?: string };
		if (ref.kind === "audit" || ref.kind === "snapshot") {
			const detail = await client.request("GET", `/api/projects/${enc(projectId)}/website-evidence/${enc(evidenceId)}`);
			return { reference: ref, detail };
		}
		return { reference: ref };
	},
	geo_run_website_audit: (client, args) =>
		client.request("POST", `/api/projects/${enc(reqStr.parse(args.projectId))}/audit`, { body: {} }),
	geo_diagnose_batch: (client, args) => {
		const batchId = reqStr.parse(args.batchId);
		const mode = z.enum(["rule", "model"]).default("rule").parse(args.mode);
		return client.request(
			"POST",
			mode === "model" ? `/api/batches/${enc(batchId)}/diagnose/model` : `/api/batches/${enc(batchId)}/diagnose`,
			{ body: {} },
		);
	},
	geo_create_remediation_tasks: (client, args) =>
		client.request("POST", `/api/projects/${enc(reqStr.parse(args.projectId))}/tasks/from-findings`, {
			body: { batchId: reqStr.parse(args.batchId) },
		}),
	geo_update_remediation_task: (client, args) => {
		const { taskId, ...body } = args;
		return client.request("PATCH", `/api/tasks/${enc(reqStr.parse(taskId))}`, { body });
	},
	geo_verify_remediation_task: (client, args) =>
		client.request("POST", `/api/tasks/${enc(reqStr.parse(args.taskId))}/verify`, { body: {} }),

	geo_list_knowledge_questions: (client, args) =>
		client.request("GET", "/api/knowledge/questions", {
			query: { ...pageParams.parse(args), industry: optStr.parse(args.industry) },
		}),
	geo_add_knowledge_question: (client, args) => client.request("POST", "/api/knowledge/questions", { body: args }),
	geo_list_customer_knowledge: (client, args) =>
		client.request("GET", `/api/projects/${enc(reqStr.parse(args.projectId))}/knowledge-assets`, {
			query: { ...pageParams.parse(args), status: optStr.parse(args.status) },
		}),
	geo_upsert_customer_knowledge: (client, args) => {
		const { projectId, assetId, ...rest } = args;
		const body: Record<string, unknown> = {
			title: reqStr.parse(rest.title),
			kind: z.enum(["product", "case", "fact", "material"]).parse(rest.kind),
			content: reqStr.parse(rest.content),
			sourceNote: reqStr.parse(rest.sourceNote),
		};
		if (rest.sourceUrl !== undefined) body.sourceUrl = rest.sourceUrl;
		if (rest.validUntil !== undefined) body.validUntil = rest.validUntil;
		if (typeof rest.expectedRevision === "number") body.expectedRevision = rest.expectedRevision;
		if (assetId) return client.request("PUT", `/api/knowledge-assets/${enc(reqStr.parse(assetId))}`, { body });
		return client.request("POST", `/api/projects/${enc(reqStr.parse(projectId))}/knowledge-assets`, { body });
	},
	geo_search_and_upsert_vault: handleVault,

	geo_manage_articles: handleArticles,
	geo_manage_publications: handlePublications,
	geo_advance_report_workflow: (client, args) =>
		client.request("POST", `/api/batches/${enc(reqStr.parse(args.batchId))}/report-workflow`, {
			body: { restart: Boolean(args.restart) },
		}),
	geo_list_and_get_reports: handleReports,
	geo_manage_attribution: (client, args) => {
		const action = z.enum(["list", "import_csv"]).parse(args.action);
		const projectId = reqStr.parse(args.projectId);
		if (action === "list") {
			return client.request("GET", `/api/projects/${enc(projectId)}/attribution`, { query: pageParams.parse(args) });
		}
		return client.request("POST", `/api/projects/${enc(projectId)}/attribution/import`, {
			body: {
				sourceType: reqStr.parse(args.sourceType),
				fileName: reqStr.parse(args.fileName),
				csv: reqStr.parse(args.csv),
			},
		});
	},

	geo_browser_capture: handleBrowserCapture,
	geo_comment_workflow: handleCommentWorkflow,
	geo_verification_workflow: handleVerificationWorkflow,
	geo_list_pending_approvals: async (client, args) => {
		const projectId = optStr.parse(args.projectId);
		const [gates, threads, missions, runs] = await Promise.all([
			client.request("GET", "/api/agent-platform/gates", { query: { status: "pending", pageSize: 50 } }),
			client.request("GET", "/api/agent-platform/comments/threads", {
				query: { status: "awaiting_approval", projectId, pageSize: 50 },
			}),
			client.request("GET", "/api/agent-platform/missions", { query: { projectId, pageSize: 20 } }),
			projectId
				? client.request("GET", `/api/projects/${enc(projectId)}/agent-runs`, { query: { pageSize: 50 } })
				: Promise.resolve(null),
		]);
		return {
			notice:
				"高风险业务门禁、对外评论回复草稿与 Agent 草稿必须由用户在 ZZ Geo Dashboard「审批中心」人工批准，MCP 不提供自批能力。",
			pendingGates: gates,
			pendingCommentThreads: threads,
			missions,
			projectAgentRuns: runs,
		};
	},
	geo_workflow_guide: async () => ({ guide: await readWorkflowGuide() }),
};
