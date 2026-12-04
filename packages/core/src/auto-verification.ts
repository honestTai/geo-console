import { randomUUID } from "node:crypto";
import type { Database } from "./database";

export const NON_CAUSAL_VERIFICATION_DISCLOSURE =
	"仅反映相同冻结采样配置下的配对观测变化，不构成文章发布导致模型推荐的因果证明。";

export async function configureVerificationPolicy(
	database: Database,
	input: {
		organizationId: string;
		projectId?: string | null;
		autoTriggerOnVerifiedReceipt?: boolean;
		observationWindowHours?: number;
		publishAutomationLevel?: "L0" | "L1" | "L2";
		actor: { kind: "user" | "agent"; id: string; runId?: string };
	},
) {
	const projectId = input.projectId ?? null;
	const autoTrigger = input.autoTriggerOnVerifiedReceipt ?? true;
	const windowHours = Math.min(720, Math.max(0, Math.trunc(input.observationWindowHours ?? 24)));
	const level = input.publishAutomationLevel ?? "L0";

	return database.transaction(async (tx) => {
		const existing = (
			await tx.query<{ id: string }>(
				`SELECT id FROM verification_policies
				 WHERE organization_id=$1 AND COALESCE(project_id,'')=COALESCE($2,'') FOR UPDATE`,
				[input.organizationId, projectId],
			)
		).rows[0];
		const id = existing?.id ?? randomUUID();
		if (existing) {
			await tx.query(
				`UPDATE verification_policies
				 SET auto_trigger_on_verified_receipt=$2, observation_window_hours=$3,
				     publish_automation_level=$4, updated_by=$5::jsonb, updated_at=now()
				 WHERE id=$1`,
				[id, autoTrigger, windowHours, level, JSON.stringify(input.actor)],
			);
		} else {
			await tx.query(
				`INSERT INTO verification_policies (
					id,organization_id,project_id,auto_trigger_on_verified_receipt,
					observation_window_hours,publish_automation_level,updated_by
				) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
				[id, input.organizationId, projectId, autoTrigger, windowHours, level, JSON.stringify(input.actor)],
			);
		}
		return (await tx.query<Record<string, unknown>>("SELECT * FROM verification_policies WHERE id=$1", [id])).rows[0];
	});
}

export function verifyPublishedUrlMatchesDomain(resultUrl: string, projectDomain: string | null): boolean {
	if (!projectDomain?.trim()) return false;
	try {
		const host = new URL(resultUrl).hostname.toLowerCase().replace(/^www\./, "");
		const target = projectDomain
			.trim()
			.toLowerCase()
			.replace(/^https?:\/\//, "")
			.replace(/^www\./, "")
			.replace(/\/.*$/, "");
		return host === target || host.endsWith(`.${target}`);
	} catch {
		return false;
	}
}

export async function computeRetestPairedSummary(
	database: Database,
	baselineBatchId: string,
	retestBatchId: string | null,
	windowEndsAtIso: string,
): Promise<{
	status: "pending_window" | "retesting" | "limited" | "completed" | "failed";
	summary: Record<string, unknown>;
}> {
	if (!retestBatchId) {
		return {
			status: "pending_window",
			summary: { note: "尚未创建同配置复测批次", comparable: false },
		};
	}

	const batch = (
		await database.query<{ status: string; config_hash: string }>(
			"SELECT status, config_hash FROM experiment_batches WHERE id=$1",
			[retestBatchId],
		)
	).rows[0];
	const baseBatch = (
		await database.query<{ config_hash: string }>("SELECT config_hash FROM experiment_batches WHERE id=$1", [
			baselineBatchId,
		])
	).rows[0];
	if (!batch || !baseBatch || batch.config_hash !== baseBatch.config_hash) {
		return {
			status: "failed",
			summary: { note: "复测批次缺失或与基线冻结 config 不一致", comparable: false },
		};
	}
	if (batch.status === "failed") {
		return { status: "failed", summary: { retestBatchStatus: "failed", comparable: false } };
	}
	if (batch.status !== "complete" && batch.status !== "partial") {
		const inWindow = new Date(windowEndsAtIso).getTime() > Date.now();
		return {
			status: inWindow ? "pending_window" : "retesting",
			summary: { retestBatchStatus: batch.status, windowOpen: inWindow, comparable: false },
		};
	}

	const driftRows = (
		await database.query<{
			provider_id: string;
			metric: string;
			result: {
				comparable?: boolean;
				pairedQuestions?: number;
				delta?: number | null;
				ci95?: [number, number] | null;
			};
		}>(
			`SELECT d.provider_id, d.metric, d.result
			 FROM measurement_drift_observations d
			 JOIN metric_snapshots m ON m.id=d.metric_id
			 JOIN metric_snapshots bm ON bm.id=d.baseline_metric_id
			 WHERE m.batch_id=$1 AND bm.batch_id=$2
			 ORDER BY d.provider_id ASC, d.metric ASC`,
			[retestBatchId, baselineBatchId],
		)
	).rows;

	if (driftRows.length === 0) {
		return {
			status: "limited",
			summary: {
				retestBatchStatus: batch.status,
				comparable: false,
				pairedObservations: [],
				note: "复测已完成采集，尚无达到门槛的共同有效问题配对快照（样本有限）",
			},
		};
	}

	const hasComparable = driftRows.some(
		(row) => row.result?.comparable === true && (row.result?.pairedQuestions ?? 0) >= 5,
	);
	return {
		status: hasComparable ? "completed" : "limited",
		summary: {
			retestBatchStatus: batch.status,
			comparable: hasComparable,
			pairedObservations: driftRows.map((row) => ({
				providerId: row.provider_id,
				metric: row.metric,
				pairedQuestions: row.result?.pairedQuestions ?? 0,
				delta: row.result?.delta ?? null,
				ci95: row.result?.ci95 ?? null,
				comparable: Boolean(row.result?.comparable),
			})),
			nonCausalDisclosure: NON_CAUSAL_VERIFICATION_DISCLOSURE,
		},
	};
}

export async function getVerificationStatus(
	database: Database,
	organizationId: string,
	projectId: string | null = null,
) {
	const [policyRes, pendingOrdersRes, verificationsRes] = await Promise.all([
		database.query<Record<string, unknown>>(
			`SELECT * FROM verification_policies
			 WHERE organization_id=$1 AND ($2::text IS NULL AND project_id IS NULL OR project_id=$2 OR project_id IS NULL)
			 ORDER BY (project_id IS NOT NULL) DESC, updated_at DESC LIMIT 1`,
			[organizationId, projectId],
		),
		database.query<Record<string, unknown>>(
			`SELECT o.id AS order_id, o.project_id, p.name AS project_name, o.article_id, o.article_version,
			        o.article_snapshot->>'title' AS article_title, o.completed_at,
			        CASE WHEN src.kind='retest' THEN src.compare_to_batch_id ELSE src.id END AS baseline_batch_id
			 FROM publication_orders o
			 JOIN projects p ON p.id=o.project_id AND p.deleted_at IS NULL
			 JOIN optimization_articles a ON a.id=o.article_id
			 JOIN experiment_batches src ON src.id=a.batch_id
			 WHERE o.organization_id=$1 AND o.status='verified'
			 AND ($2::text IS NULL OR o.project_id=$2)
			 AND NOT EXISTS (SELECT 1 FROM publication_verifications pv WHERE pv.publication_order_id=o.id)
			 ORDER BY o.completed_at DESC NULLS LAST LIMIT 20`,
			[organizationId, projectId],
		),
		database.query<
			Record<string, unknown> & {
				id: string;
				baseline_batch_id: string;
				retest_batch_id: string | null;
				window_ends_at: string;
			}
		>(
			`SELECT pv.*, p.name AS project_name
			 FROM publication_verifications pv
			 JOIN projects p ON p.id=pv.project_id AND p.deleted_at IS NULL
			 WHERE pv.organization_id=$1 AND ($2::text IS NULL OR pv.project_id=$2)
			 ORDER BY pv.updated_at DESC LIMIT 30`,
			[organizationId, projectId],
		),
	]);

	const refreshed: Record<string, unknown>[] = [];
	for (const row of verificationsRes.rows) {
		const computed = await computeRetestPairedSummary(
			database,
			row.baseline_batch_id,
			row.retest_batch_id,
			row.window_ends_at,
		);
		if (computed.status !== row.status) {
			await database.query(
				"UPDATE publication_verifications SET status=$2, comparison_summary=$3::jsonb, updated_at=now() WHERE id=$1",
				[row.id, computed.status, JSON.stringify(computed.summary)],
			);
		}
		refreshed.push({
			...row,
			status: computed.status,
			comparison_summary: computed.summary,
		});
	}

	return {
		policy: policyRes.rows[0] ?? null,
		pendingVerifiedOrders: pendingOrdersRes.rows,
		verifications: refreshed,
		nonCausalDisclosure: NON_CAUSAL_VERIFICATION_DISCLOSURE,
	};
}
