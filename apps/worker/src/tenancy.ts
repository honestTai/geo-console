import type { Database } from "@geo/core";
import { type ResourceType, resolveArtifact, resolveResource } from "./authorization/resources";

export type RequestResourceScope = { organizationId: string; projectId: string };
const resourcePrefixes: Record<string, ResourceType> = {
	projects: "project",
	batches: "batch",
	"agent-runs": "agent_run",
	"drift-alerts": "drift_alert",
	reports: "report",
	"report-shares": "report_share",
	articles: "article",
	tasks: "task",
};
/** Resource ownership inspection only. Call authorizeRequest for actual authorization. */
export async function requestResourceScope(database: Database, path: string): Promise<RequestResourceScope | null> {
	const parts = path.split("/");
	const type = parts[2] === "workbench" && parts[3] === "sessions" ? "session" : resourcePrefixes[parts[2]];
	if (!type) return null;
	let id: string;
	try {
		id = decodeURIComponent(parts[type === "session" ? 4 : 3] ?? "");
	} catch {
		return null;
	}
	const resource = await resolveResource(database, type, id);
	return resource?.organizationId && resource.projectId
		? { organizationId: resource.organizationId, projectId: resource.projectId }
		: null;
}
export async function requestResourceOrganization(database: Database, path: string) {
	return (await requestResourceScope(database, path))?.organizationId ?? null;
}
export function canAccessProject(projectId: string, allProjects: boolean, projectIds: string[]) {
	return allProjects || projectIds.includes(projectId);
}
/** Scope inspection only. Artifact HTTP access MUST use authorizeArtifact, which also checks functional rights. */
export async function canReadArtifact(
	database: Database,
	organizationId: string,
	artifactKey: string,
	allProjects: boolean,
	projectIds: string[],
) {
	const resource = await resolveArtifact(database, artifactKey);
	return Boolean(
		resource &&
			resource.organizationId === organizationId &&
			resource.projectId &&
			canAccessProject(resource.projectId, allProjects, projectIds),
	);
}
