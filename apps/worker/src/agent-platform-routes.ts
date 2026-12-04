import type { IncomingMessage, ServerResponse } from "node:http";
import type { Database } from "@geo/core";
import {
	approvePlatformReplyDraft,
	getPlatformCommentThread,
	ingestPlatformCommentMessage,
	listPlatformBrowserCaptures,
	listPlatformBrowserProfiles,
	listPlatformCommentSources,
	listPlatformCommentThreads,
	listPlatformVerifications,
	recordPlatformReplyReceipt,
	refreshPlatformBrowserRuntime,
	savePlatformBrowserProfile,
	savePlatformCommentSource,
	savePlatformVerificationPolicy,
	submitPlatformBrowserCapture,
	submitPlatformCommentReplyDraft,
	triggerPlatformVerification,
} from "./agent-platform-extensions";
import {
	addPlatformRoutingRule,
	approvePlatformAgent,
	callRunnerMcpTool,
	claimRunnerTaskWithLongPoll,
	completeRunnerTask,
	confirmPlatformMission,
	createPlatformMission,
	createPlatformRunner,
	decidePlatformGate,
	disablePlatformAgent,
	failRunnerTask,
	getAgentPlatformOverview,
	getPlatformAgent,
	getPlatformMission,
	getPlatformTask,
	heartbeatRunnerTask,
	ingestPlatformEvent,
	listPlatformAgents,
	listPlatformDecisions,
	listPlatformEvents,
	listPlatformGates,
	listPlatformMissions,
	listPlatformRoutingRules,
	listPlatformRunners,
	listPlatformTasks,
	registerPlatformAgent,
	revokePlatformRunner,
	updatePlatformMasterAgent,
} from "./agent-platform-service";
import {
	addPlatformVaultSchema,
	exportPlatformVaultMirror,
	exportRunnerVaultMirror,
	getPlatformVaultNote,
	getPlatformVaultSchema,
	listPlatformVaultNotes,
	reviewPlatformVaultNote,
	rollbackPlatformVaultNote,
	savePlatformVaultNote,
} from "./agent-platform-vault";
import type { Identity } from "./auth";
import { actorFromIdentity } from "./authorization";
import { routeMatch } from "./http-routes";
import { parsePagination } from "./pagination";
import { json, readJson } from "./utils";
import {
	claimBrowserCaptureJob,
	listBrowserPlatformPolicies,
	releaseBrowserCaptureJob,
	updateBrowserPlatformPolicy,
} from "./zero-key-mcp";

/**
 * Runner protocol routes (`/api/runner/v1/*`).
 * Authenticated by Runner device token (`claim/heartbeat/complete/fail`) or per-Run short-lived token (`mcp/call`).
 */
export async function handleRunnerRoutes(
	database: Database,
	request: IncomingMessage,
	response: ServerResponse,
	path: string,
): Promise<{ handled: boolean; organizationId: string | null }> {
	if (!path.startsWith("/api/runner/v1/")) return { handled: false, organizationId: null };
	const method = request.method ?? "GET";
	const authHeader = request.headers.authorization;

	if (path === "/api/runner/v1/tasks/claim" && method === "POST") {
		const abort = new AbortController();
		const onClose = () => abort.abort();
		request.once("close", onClose);
		try {
			const body = await readJson(request, 16 * 1024);
			const result = await claimRunnerTaskWithLongPoll(database, authHeader, body, abort.signal);
			json(response, 200, { task: result.task });
			return { handled: true, organizationId: result.organizationId };
		} finally {
			request.off("close", onClose);
		}
	}

	const taskAction = routeMatch(path, /^\/api\/runner\/v1\/tasks\/([^/]+)\/(heartbeat|complete|fail)$/);
	if (taskAction && method === "POST") {
		const [taskId, kind] = taskAction;
		const body = await readJson(request, 256 * 1024);
		if (kind === "heartbeat") {
			const result = await heartbeatRunnerTask(database, authHeader, taskId, body);
			json(response, 200, {
				renewed: result.renewed,
				leaseExpiresAt: result.leaseExpiresAt,
				runToken: result.runToken,
			});
			return { handled: true, organizationId: result.organizationId };
		}
		if (kind === "complete") {
			const result = await completeRunnerTask(database, authHeader, taskId, body);
			json(response, 200, { completed: result.completed });
			return { handled: true, organizationId: result.organizationId };
		}
		const result = await failRunnerTask(database, authHeader, taskId, body);
		json(response, 200, { failed: result.failed });
		return { handled: true, organizationId: result.organizationId };
	}

	if (path === "/api/runner/v1/mcp/call" && method === "POST") {
		const body = await readJson(request, 256 * 1024);
		const result = await callRunnerMcpTool(database, authHeader, body);
		json(response, 200, { result: result.result, replayed: result.replayed });
		return { handled: true, organizationId: result.organizationId };
	}

	if (path === "/api/runner/v1/vault/export" && method === "GET") {
		const url = new URL(request.url ?? path, "http://localhost");
		const result = await exportRunnerVaultMirror(database, authHeader, url.searchParams.get("projectId"));
		json(response, 200, result.snapshot);
		return { handled: true, organizationId: result.organizationId };
	}

	json(response, 404, { error: "Runner 接口不存在" });
	return { handled: true, organizationId: null };
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Explicit HTTP dispatch mirrors registered authorization policies; business rules live in agent-platform-service.ts.
export async function handleAgentPlatformRoutes(
	database: Database,
	request: IncomingMessage,
	response: ServerResponse,
	path: string,
	identity: Identity,
): Promise<boolean> {
	const method = request.method ?? "GET";
	const actor = actorFromIdentity(identity);
	const url = new URL(request.url ?? path, "http://localhost");

	const projectEvents = routeMatch(path, /^\/api\/projects\/([^/]+)\/agent-events$/);
	if (projectEvents && method === "POST") {
		const result = await ingestPlatformEvent(
			database,
			identity.organizationId,
			await readJson(request),
			actor,
			projectEvents[0],
		);
		json(response, result.duplicate ? 200 : 201, result);
		return true;
	}

	if (!path.startsWith("/api/agent-platform/")) return false;

	if (path === "/api/agent-platform/overview" && method === "GET") {
		json(response, 200, await getAgentPlatformOverview(database, identity));
		return true;
	}

	if (path === "/api/agent-platform/agents") {
		if (method === "GET") {
			json(
				response,
				200,
				await listPlatformAgents(
					database,
					identity.organizationId,
					parsePagination(url),
					url.searchParams.get("status"),
				),
			);
			return true;
		}
		if (method === "POST") {
			json(
				response,
				201,
				await registerPlatformAgent(database, identity.organizationId, await readJson(request), actor),
			);
			return true;
		}
	}

	const agentRoute = routeMatch(path, /^\/api\/agent-platform\/agents\/([^/]+)(?:\/(approve|disable))?$/);
	if (agentRoute) {
		const [agentId, action] = agentRoute;
		if (method === "GET" && !action) {
			json(response, 200, await getPlatformAgent(database, identity.organizationId, agentId));
			return true;
		}
		if (method === "POST" && action === "approve") {
			json(response, 200, await approvePlatformAgent(database, identity.organizationId, agentId, actor));
			return true;
		}
		if (method === "POST" && action === "disable") {
			json(response, 200, await disablePlatformAgent(database, identity.organizationId, agentId, actor));
			return true;
		}
	}

	if (path === "/api/agent-platform/master-agent" && method === "PUT") {
		json(
			response,
			200,
			await updatePlatformMasterAgent(database, identity.organizationId, await readJson(request), actor),
		);
		return true;
	}

	if (path === "/api/agent-platform/runners") {
		if (method === "GET") {
			json(response, 200, await listPlatformRunners(database, identity.organizationId, parsePagination(url)));
			return true;
		}
		if (method === "POST") {
			json(
				response,
				201,
				await createPlatformRunner(database, identity.organizationId, await readJson(request), actor),
			);
			return true;
		}
	}

	const runnerRevoke = routeMatch(path, /^\/api\/agent-platform\/runners\/([^/]+)\/revoke$/);
	if (runnerRevoke && method === "POST") {
		json(response, 200, await revokePlatformRunner(database, identity.organizationId, runnerRevoke[0], actor));
		return true;
	}

	if (path === "/api/agent-platform/rules") {
		if (method === "GET") {
			json(response, 200, await listPlatformRoutingRules(database, identity, parsePagination(url)));
			return true;
		}
		if (method === "POST") {
			json(
				response,
				201,
				await addPlatformRoutingRule(database, identity.organizationId, await readJson(request), actor),
			);
			return true;
		}
	}

	if (path === "/api/agent-platform/events") {
		if (method === "GET") {
			json(
				response,
				200,
				await listPlatformEvents(database, identity, parsePagination(url), {
					projectId: url.searchParams.get("projectId"),
					status: url.searchParams.get("status"),
				}),
			);
			return true;
		}
		if (method === "POST") {
			const result = await ingestPlatformEvent(database, identity.organizationId, await readJson(request), actor);
			json(response, result.duplicate ? 200 : 201, result);
			return true;
		}
	}

	if (path === "/api/agent-platform/tasks" && method === "GET") {
		json(
			response,
			200,
			await listPlatformTasks(database, identity, parsePagination(url), {
				projectId: url.searchParams.get("projectId"),
				status: url.searchParams.get("status"),
			}),
		);
		return true;
	}

	const taskRoute = routeMatch(path, /^\/api\/agent-platform\/tasks\/([^/]+)$/);
	if (taskRoute && method === "GET") {
		json(response, 200, await getPlatformTask(database, identity, taskRoute[0]));
		return true;
	}

	if (path === "/api/agent-platform/missions") {
		if (method === "GET") {
			json(
				response,
				200,
				await listPlatformMissions(database, identity, parsePagination(url), url.searchParams.get("projectId")),
			);
			return true;
		}
		if (method === "POST") {
			json(
				response,
				201,
				await createPlatformMission(database, identity.organizationId, await readJson(request), actor),
			);
			return true;
		}
	}

	const missionRoute = routeMatch(path, /^\/api\/agent-platform\/missions\/([^/]+)(?:\/(confirm))?$/);
	if (missionRoute) {
		const [missionId, action] = missionRoute;
		if (method === "GET" && !action) {
			json(response, 200, await getPlatformMission(database, identity, missionId));
			return true;
		}
		if (method === "POST" && action === "confirm") {
			json(
				response,
				200,
				await confirmPlatformMission(database, identity.organizationId, missionId, await readJson(request), actor),
			);
			return true;
		}
	}

	if (path === "/api/agent-platform/gates" && method === "GET") {
		json(
			response,
			200,
			await listPlatformGates(database, identity, parsePagination(url), url.searchParams.get("status")),
		);
		return true;
	}

	const gateDecide = routeMatch(path, /^\/api\/agent-platform\/gates\/([^/]+)\/decide$/);
	if (gateDecide && method === "POST") {
		json(
			response,
			200,
			await decidePlatformGate(database, identity.organizationId, gateDecide[0], await readJson(request), actor),
		);
		return true;
	}

	if (path === "/api/agent-platform/decisions" && method === "GET") {
		json(response, 200, await listPlatformDecisions(database, identity, parsePagination(url)));
		return true;
	}

	if (path === "/api/agent-platform/vault/notes") {
		if (method === "GET") {
			json(
				response,
				200,
				await listPlatformVaultNotes(database, identity, parsePagination(url), {
					projectId: url.searchParams.get("projectId"),
					layer: url.searchParams.get("layer"),
					noteType: url.searchParams.get("noteType"),
					status: url.searchParams.get("status"),
					usableForPublicOnly: url.searchParams.get("usableForPublicOnly") === "true",
				}),
			);
			return true;
		}
		if (method === "POST") {
			const viaMcpClient = String(request.headers["x-geo-client"] ?? "").toLowerCase() === "mcp";
			json(
				response,
				201,
				await savePlatformVaultNote(
					database,
					identity.organizationId,
					null,
					await readJson(request, 256 * 1024),
					actor,
					{ viaMcpClient },
				),
			);
			return true;
		}
	}

	const vaultNoteRoute = routeMatch(
		path,
		/^\/api\/agent-platform\/vault\/notes\/([^/]+)(?:\/(revisions|review|rollback))?$/,
	);
	if (vaultNoteRoute) {
		const [noteId, action] = vaultNoteRoute;
		if (method === "GET" && !action) {
			json(response, 200, await getPlatformVaultNote(database, identity, noteId));
			return true;
		}
		if (method === "POST" && action === "revisions") {
			const viaMcpClient = String(request.headers["x-geo-client"] ?? "").toLowerCase() === "mcp";
			json(
				response,
				200,
				await savePlatformVaultNote(
					database,
					identity.organizationId,
					noteId,
					await readJson(request, 256 * 1024),
					actor,
					{ viaMcpClient },
				),
			);
			return true;
		}
		if (method === "POST" && action === "review") {
			json(
				response,
				200,
				await reviewPlatformVaultNote(database, identity.organizationId, noteId, await readJson(request), actor),
			);
			return true;
		}
		if (method === "POST" && action === "rollback") {
			json(
				response,
				200,
				await rollbackPlatformVaultNote(database, identity.organizationId, noteId, await readJson(request), actor),
			);
			return true;
		}
	}

	if (path === "/api/agent-platform/vault/schema") {
		if (method === "GET") {
			json(response, 200, await getPlatformVaultSchema(database, identity, url.searchParams.get("projectId")));
			return true;
		}
		if (method === "POST") {
			json(
				response,
				201,
				await addPlatformVaultSchema(database, identity.organizationId, await readJson(request), actor),
			);
			return true;
		}
	}

	if (path === "/api/agent-platform/vault/export" && method === "GET") {
		json(response, 200, await exportPlatformVaultMirror(database, identity, url.searchParams.get("projectId")));
		return true;
	}

	if (path === "/api/agent-platform/browser-captures/profiles") {
		if (method === "GET") {
			json(response, 200, await listPlatformBrowserProfiles(database, identity, url.searchParams.get("projectId")));
			return true;
		}
		if (method === "POST") {
			json(
				response,
				201,
				await savePlatformBrowserProfile(database, identity.organizationId, await readJson(request), actor),
			);
			return true;
		}
	}

	const browserRuntimeRoute = routeMatch(path, /^\/api\/agent-platform\/browser-captures\/profiles\/([^/]+)\/runtime$/);
	if (browserRuntimeRoute && method === "POST") {
		json(
			response,
			200,
			await refreshPlatformBrowserRuntime(
				database,
				identity.organizationId,
				browserRuntimeRoute[0],
				await readJson(request),
				actor,
			),
		);
		return true;
	}

	if (path === "/api/agent-platform/browser-captures") {
		if (method === "GET") {
			json(
				response,
				200,
				await listPlatformBrowserCaptures(database, identity, parsePagination(url), {
					projectId: url.searchParams.get("projectId"),
					status: url.searchParams.get("status"),
					platform: url.searchParams.get("platform"),
				}),
			);
			return true;
		}
		if (method === "POST") {
			json(
				response,
				201,
				await submitPlatformBrowserCapture(
					database,
					identity.organizationId,
					await readJson(request, 256 * 1024),
					actor,
				),
			);
			return true;
		}
	}

	if (path === "/api/agent-platform/comments/sources") {
		if (method === "GET") {
			json(response, 200, await listPlatformCommentSources(database, identity, url.searchParams.get("projectId")));
			return true;
		}
		if (method === "POST") {
			json(
				response,
				201,
				await savePlatformCommentSource(database, identity.organizationId, await readJson(request), actor),
			);
			return true;
		}
	}

	if (path === "/api/agent-platform/comments/ingest" && method === "POST") {
		const result = await ingestPlatformCommentMessage(
			database,
			identity.organizationId,
			await readJson(request),
			actor,
		);
		json(response, result.duplicate ? 200 : 201, result);
		return true;
	}

	if (path === "/api/agent-platform/comments/threads" && method === "GET") {
		json(
			response,
			200,
			await listPlatformCommentThreads(database, identity, parsePagination(url), {
				projectId: url.searchParams.get("projectId"),
				status: url.searchParams.get("status"),
			}),
		);
		return true;
	}

	const threadRoute = routeMatch(path, /^\/api\/agent-platform\/comments\/threads\/([^/]+)(?:\/(drafts))?$/);
	if (threadRoute) {
		const [threadId, action] = threadRoute;
		if (method === "GET" && !action) {
			json(response, 200, await getPlatformCommentThread(database, identity, threadId));
			return true;
		}
		if (method === "POST" && action === "drafts") {
			json(
				response,
				201,
				await submitPlatformCommentReplyDraft(
					database,
					identity.organizationId,
					threadId,
					await readJson(request),
					actor,
				),
			);
			return true;
		}
	}

	const draftRoute = routeMatch(path, /^\/api\/agent-platform\/comments\/drafts\/([^/]+)\/(approve|receipt)$/);
	if (draftRoute && method === "POST") {
		const [draftId, action] = draftRoute;
		if (action === "approve") {
			json(
				response,
				200,
				await approvePlatformReplyDraft(database, identity.organizationId, draftId, await readJson(request), actor),
			);
			return true;
		}
		json(
			response,
			200,
			await recordPlatformReplyReceipt(database, identity.organizationId, draftId, await readJson(request), actor),
		);
		return true;
	}

	if (path === "/api/agent-platform/browser-batches/platforms" && method === "GET") {
		json(response, 200, await listBrowserPlatformPolicies(database, identity.organizationId));
		return true;
	}

	const browserPlatformRoute = routeMatch(path, /^\/api\/agent-platform\/browser-batches\/platforms\/([^/]+)$/);
	if (browserPlatformRoute && method === "PUT") {
		json(response, 200, await updateBrowserPlatformPolicy(database, browserPlatformRoute[0], await readJson(request)));
		return true;
	}

	if (path === "/api/agent-platform/browser-batches/claim" && method === "POST") {
		json(response, 200, await claimBrowserCaptureJob(database, identity.organizationId, await readJson(request)));
		return true;
	}

	if (path === "/api/agent-platform/browser-batches/release" && method === "POST") {
		json(response, 200, await releaseBrowserCaptureJob(database, identity.organizationId, await readJson(request)));
		return true;
	}

	if (path === "/api/agent-platform/verifications" && method === "GET") {
		json(response, 200, await listPlatformVerifications(database, identity, url.searchParams.get("projectId")));
		return true;
	}

	if (path === "/api/agent-platform/verifications/policies" && method === "POST") {
		json(
			response,
			200,
			await savePlatformVerificationPolicy(database, identity.organizationId, await readJson(request), actor),
		);
		return true;
	}

	if (path === "/api/agent-platform/verifications/trigger" && method === "POST") {
		json(
			response,
			200,
			await triggerPlatformVerification(database, identity.organizationId, await readJson(request), actor),
		);
		return true;
	}

	return false;
}
