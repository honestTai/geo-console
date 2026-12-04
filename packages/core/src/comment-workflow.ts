import { randomUUID } from "node:crypto";
import { ingestEvent, requestAgentGate, routeEvent } from "./agent-platform";
import type { Database } from "./database";
import { evaluateKbCitationsFreshness, proposeKbNoteRevision } from "./kb-vault";

export type CommentSourceKind = "github_issues" | "wechat_official" | "x_replies" | "site_comments";
export type CommentClassification = "unclassified" | "question" | "feedback" | "spam" | "sensitive";

const FORBIDDEN_CAUSAL_CLAIM = /(?:保证排名第一|100%被推荐|确保进入首推|保证被AI推荐|本文直接导致推荐)/i;
const FORBIDDEN_SOURCE_SECRET = /(?:cookie|password|passwd|secret|access_token|session)/i;

export async function configureCommentSource(
	database: Database,
	input: {
		organizationId: string;
		projectId?: string | null;
		sourceKind: CommentSourceKind;
		name: string;
		targetRef: string;
		enabled?: boolean;
		syncCursor?: string | null;
		actor: { kind: "user" | "agent"; id: string; runId?: string };
	},
) {
	const name = input.name.trim();
	const targetRef = input.targetRef.trim();
	if (!name || !targetRef) throw new Error("comment_source_invalid");
	if (FORBIDDEN_SOURCE_SECRET.test(targetRef)) throw new Error("comment_source_credentials_forbidden");
	const projectId = input.projectId ?? null;
	const enabled = input.enabled ?? true;

	return database.transaction(async (tx) => {
		const existing = (
			await tx.query<{ id: string }>(
				`SELECT id FROM comment_sources
				 WHERE organization_id=$1 AND COALESCE(project_id,'')=COALESCE($2,'')
				 AND source_kind=$3 AND target_ref=$4 FOR UPDATE`,
				[input.organizationId, projectId, input.sourceKind, targetRef],
			)
		).rows[0];
		const id = existing?.id ?? randomUUID();
		if (existing) {
			await tx.query(
				`UPDATE comment_sources
				 SET name=$2, enabled=$3, sync_cursor=COALESCE($4, sync_cursor),
				     last_synced_at=now(), updated_by=$5::jsonb, updated_at=now()
				 WHERE id=$1`,
				[id, name, enabled, input.syncCursor ?? null, JSON.stringify(input.actor)],
			);
		} else {
			await tx.query(
				`INSERT INTO comment_sources (
					id,organization_id,project_id,source_kind,name,target_ref,enabled,sync_cursor,last_synced_at,updated_by
				) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9::jsonb)`,
				[
					id,
					input.organizationId,
					projectId,
					input.sourceKind,
					name,
					targetRef,
					enabled,
					input.syncCursor ?? null,
					JSON.stringify(input.actor),
				],
			);
		}
		return (await tx.query<Record<string, unknown>>("SELECT * FROM comment_sources WHERE id=$1", [id])).rows[0];
	});
}

function initialThreadStatusForClassification(classification: CommentClassification): string {
	if (classification === "spam") return "ignored";
	if (classification === "sensitive") return "escalated";
	return "open";
}

async function ensureCommentThreadInTx(
	tx: Database,
	input: {
		organizationId: string;
		projectId: string | null;
		sourceId?: string | null;
		sourceKind: CommentSourceKind;
		externalThreadId: string;
		articleId?: string | null;
		title: string;
		threadUrl: string | null;
		classification: CommentClassification;
		initialStatus: string;
	},
): Promise<{ id: string; status: string }> {
	const existing = (
		await tx.query<{ id: string; status: string }>(
			`SELECT id,status FROM comment_threads
			 WHERE organization_id=$1 AND source_kind=$2 AND external_thread_id=$3 FOR UPDATE`,
			[input.organizationId, input.sourceKind, input.externalThreadId],
		)
	).rows[0];
	if (existing) return existing;

	const threadId = randomUUID();
	await tx.query(
		`INSERT INTO comment_threads (
			id,organization_id,project_id,source_id,source_kind,external_thread_id,
			article_id,title,thread_url,classification,status,message_count
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,0)`,
		[
			threadId,
			input.organizationId,
			input.projectId,
			input.sourceId ?? null,
			input.sourceKind,
			input.externalThreadId,
			input.articleId ?? null,
			input.title,
			input.threadUrl,
			input.classification,
			input.initialStatus,
		],
	);
	return { id: threadId, status: input.initialStatus };
}

async function dispatchCommentMessageOutcome(
	tx: Database,
	params: {
		organizationId: string;
		projectId: string | null;
		sourceKind: CommentSourceKind;
		extThread: string;
		extMsg: string;
		threadId: string;
		messageId: string;
		classification: CommentClassification;
		titleOrBody: string;
		bodyText: string;
		link: string | null;
	},
): Promise<{ eventId: string | null; escalatedGateId: string | null }> {
	if (params.classification === "sensitive") {
		const escalatedGateId = await requestAgentGate(tx, {
			organizationId: params.organizationId,
			projectId: params.projectId,
			category: "external_publish",
			title: `敏感读者评论转人工处理：${params.titleOrBody.slice(0, 60)}`,
			summary: "涉及投诉、法务或敏感信息，系统不自动生成对外答复，请人工审阅。",
			payload: { threadId: params.threadId, messageId: params.messageId },
		});
		return { eventId: null, escalatedGateId };
	}
	if (params.classification === "spam") {
		return { eventId: null, escalatedGateId: null };
	}
	const ev = await ingestEvent(tx, {
		organizationId: params.organizationId,
		projectId: params.projectId,
		source: "comment",
		type: "comment.new",
		subject: { kind: "comment_thread", id: params.threadId, messageId: params.messageId },
		summary: params.bodyText.slice(0, 200),
		link: params.link,
		dedupeKey: `comment:${params.sourceKind}:${params.extThread}:${params.extMsg}`,
	});
	if (!ev.duplicate) await routeEvent(tx, ev.id);
	return { eventId: ev.id, escalatedGateId: null };
}

export async function ingestCommentMessage(
	database: Database,
	input: {
		organizationId: string;
		projectId?: string | null;
		sourceId?: string | null;
		sourceKind: CommentSourceKind;
		externalThreadId: string;
		externalMessageId: string;
		articleId?: string | null;
		title?: string;
		threadUrl?: string | null;
		authorHandle?: string;
		bodyText: string;
		messageUrl?: string | null;
		classification?: CommentClassification;
	},
): Promise<{
	threadId: string;
	messageId: string;
	duplicate: boolean;
	status: string;
	eventId: string | null;
	escalatedGateId: string | null;
}> {
	const extThread = input.externalThreadId.trim();
	const extMsg = input.externalMessageId.trim();
	const bodyText = input.bodyText.trim();
	if (!extThread || !extMsg || !bodyText) throw new Error("comment_message_invalid");
	const classification: CommentClassification = input.classification ?? "question";
	const projectId = input.projectId ?? null;
	const initialStatus = initialThreadStatusForClassification(classification);
	const title = (input.title ?? bodyText.slice(0, 80)).trim();
	const threadUrl = input.threadUrl?.trim() || null;
	const messageUrl = input.messageUrl?.trim() || null;
	const authorHandle = (input.authorHandle ?? "reader").trim() || "reader";

	return database.transaction(async (tx) => {
		const thread = await ensureCommentThreadInTx(tx, {
			organizationId: input.organizationId,
			projectId,
			sourceId: input.sourceId,
			sourceKind: input.sourceKind,
			externalThreadId: extThread,
			articleId: input.articleId,
			title,
			threadUrl,
			classification,
			initialStatus,
		});

		const dupMsg = (
			await tx.query<{ id: string }>("SELECT id FROM comment_messages WHERE thread_id=$1 AND external_message_id=$2", [
				thread.id,
				extMsg,
			])
		).rows[0];
		if (dupMsg) {
			return {
				threadId: thread.id,
				messageId: dupMsg.id,
				duplicate: true,
				status: thread.status,
				eventId: null,
				escalatedGateId: null,
			};
		}

		const messageId = randomUUID();
		await tx.query(
			`INSERT INTO comment_messages (
				id,thread_id,organization_id,project_id,external_message_id,author_handle,body_text,message_url
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
			[messageId, thread.id, input.organizationId, projectId, extMsg, authorHandle, bodyText, messageUrl],
		);
		await tx.query(
			`UPDATE comment_threads
			 SET message_count=message_count+1, classification=$2, status=$3, last_message_at=now(), updated_at=now()
			 WHERE id=$1`,
			[thread.id, classification, initialStatus],
		);

		const outcome = await dispatchCommentMessageOutcome(tx, {
			organizationId: input.organizationId,
			projectId,
			sourceKind: input.sourceKind,
			extThread,
			extMsg,
			threadId: thread.id,
			messageId,
			classification,
			titleOrBody: input.title ?? bodyText,
			bodyText,
			link: messageUrl ?? threadUrl,
		});

		return {
			threadId: thread.id,
			messageId,
			duplicate: false,
			status: initialStatus,
			eventId: outcome.eventId,
			escalatedGateId: outcome.escalatedGateId,
		};
	});
}

async function verifyReplyCitationsInTx(
	tx: Database,
	organizationId: string,
	projectId: string | null,
	citationRefs: readonly string[],
): Promise<string[]> {
	const refs = [...new Set(citationRefs.map((r) => r.trim()).filter(Boolean))];
	if (refs.length === 0) throw new Error("comment_reply_citations_required");

	const [vaultRes, legacyRes, evidenceRes] = await Promise.all([
		tx.query<{ id: string }>(
			`SELECT r.id FROM kb_note_revisions r JOIN kb_notes n ON n.id=r.note_id
			 WHERE r.organization_id=$1 AND r.id=ANY($2::text[])
			 AND ($3::text IS NULL OR n.project_id IS NULL OR n.project_id=$3)
			 AND n.status='approved' AND n.usable_for_public=true AND n.active_revision_id=r.id
			 AND (n.valid_until IS NULL OR n.valid_until > now())`,
			[organizationId, refs, projectId],
		),
		projectId
			? tx.query<{ id: string }>(
					`SELECT r.id FROM customer_knowledge_revisions r JOIN customer_knowledge_assets a ON a.id=r.asset_id
					 WHERE r.project_id=$1 AND r.id=ANY($2::text[])
					 AND a.status='approved' AND a.current_revision=r.revision
					 AND (r.valid_until IS NULL OR r.valid_until > now())`,
					[projectId, refs],
				)
			: Promise.resolve({ rows: [] as Array<{ id: string }> }),
		projectId
			? tx.query<{ id: string }>(
					`SELECT id FROM query_captures WHERE project_id=$1 AND id=ANY($2::text[]) AND status='complete'
					 UNION ALL
					 SELECT id FROM website_snapshots WHERE project_id=$1 AND id=ANY($2::text[])`,
					[projectId, refs],
				)
			: Promise.resolve({ rows: [] as Array<{ id: string }> }),
	]);

	const validSet = new Set([
		...vaultRes.rows.map((r) => r.id),
		...legacyRes.rows.map((r) => r.id),
		...evidenceRes.rows.map((r) => r.id),
	]);
	if (validSet.size !== refs.length) {
		throw new Error("comment_reply_citations_invalid");
	}
	return refs;
}

export async function submitCommentReplyDraft(
	database: Database,
	input: {
		organizationId: string;
		threadId: string;
		taskId?: string | null;
		runId?: string | null;
		agentId?: string | null;
		replyMarkdown: string;
		citationRefs?: string[];
		escalatedNoBasis?: boolean;
	},
): Promise<{ draftId: string; version: number; gateId: string; escalatedNoBasis: boolean }> {
	const replyMarkdown = input.replyMarkdown.trim();
	if (!replyMarkdown) throw new Error("comment_reply_empty");
	if (FORBIDDEN_CAUSAL_CLAIM.test(replyMarkdown)) {
		throw new Error("comment_reply_causal_claim_forbidden");
	}

	return database.transaction(async (tx) => {
		const thread = (
			await tx.query<{ id: string; project_id: string | null; title: string; classification: string }>(
				"SELECT id,project_id,title,classification FROM comment_threads WHERE id=$1 AND organization_id=$2 FOR UPDATE",
				[input.threadId, input.organizationId],
			)
		).rows[0];
		if (!thread) throw new Error("comment_thread_not_found");
		if (thread.classification === "sensitive") throw new Error("comment_thread_sensitive_manual_only");

		const escalatedNoBasis = Boolean(input.escalatedNoBasis);
		const verifiedRefs = escalatedNoBasis
			? []
			: await verifyReplyCitationsInTx(tx, input.organizationId, thread.project_id, input.citationRefs ?? []);

		const maxVer =
			(
				await tx.query<{ v: number | null }>("SELECT max(version)::int AS v FROM reply_drafts WHERE thread_id=$1", [
					thread.id,
				])
			).rows[0]?.v ?? 0;
		const version = maxVer + 1;
		const draftId = randomUUID();

		await tx.query("UPDATE reply_drafts SET status='superseded' WHERE thread_id=$1 AND status='pending_approval'", [
			thread.id,
		]);

		const gateId = await requestAgentGate(tx, {
			organizationId: input.organizationId,
			projectId: thread.project_id,
			taskId: input.taskId ?? null,
			runId: input.runId ?? null,
			requestedByAgentId: input.agentId ?? null,
			category: "external_publish",
			title: escalatedNoBasis
				? `评论无可靠依据转人工：${thread.title.slice(0, 60)}`
				: `读者评论回复待人工批准：${thread.title.slice(0, 60)} (v${version})`,
			summary: replyMarkdown.slice(0, 300),
			payload: { replyDraftId: draftId, threadId: thread.id, version, escalatedNoBasis },
		});

		await tx.query(
			`INSERT INTO reply_drafts (
				id,thread_id,organization_id,project_id,task_id,run_id,agent_id,
				version,reply_markdown,citation_refs,escalated_no_basis,gate_id,status
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,'pending_approval')`,
			[
				draftId,
				thread.id,
				input.organizationId,
				thread.project_id,
				input.taskId ?? null,
				input.runId ?? null,
				input.agentId ?? null,
				version,
				replyMarkdown,
				JSON.stringify(verifiedRefs),
				escalatedNoBasis,
				gateId,
			],
		);
		await tx.query("UPDATE comment_threads SET status=$2, updated_at=now() WHERE id=$1", [
			thread.id,
			escalatedNoBasis ? "escalated" : "awaiting_approval",
		]);

		return { draftId, version, gateId, escalatedNoBasis };
	});
}

export async function decideCommentReplyDraft(
	database: Database,
	input: {
		organizationId: string;
		draftId: string;
		decision: "approved" | "rejected";
		note: string;
		decidedByUserId: string | null;
	},
) {
	return database.transaction(async (tx) => {
		const draft = (
			await tx.query<{
				id: string;
				thread_id: string;
				project_id: string | null;
				status: string;
				gate_id: string | null;
				escalated_no_basis: boolean;
			}>(
				`SELECT id,thread_id,project_id,status,gate_id,escalated_no_basis
				 FROM reply_drafts WHERE id=$1 AND organization_id=$2 FOR UPDATE`,
				[input.draftId, input.organizationId],
			)
		).rows[0];
		if (!draft) throw new Error("reply_draft_not_found");
		if (draft.status !== "pending_approval") throw new Error("reply_draft_already_decided");
		if (input.decision === "approved" && draft.escalated_no_basis) {
			throw new Error("reply_draft_no_basis_cannot_send");
		}

		const trimmed = input.note.trim().slice(0, 2000);
		await tx.query(
			`UPDATE reply_drafts SET status=$2, approved_by=$3, approval_note=$4, approved_at=now() WHERE id=$1`,
			[draft.id, input.decision, input.decidedByUserId, trimmed],
		);
		await tx.query("UPDATE comment_threads SET status=$2, updated_at=now() WHERE id=$1", [
			draft.thread_id,
			input.decision === "approved" ? "approved_to_send" : "open",
		]);
		if (draft.gate_id) {
			await tx.query(
				`UPDATE agent_gates SET status=$2, decided_by=$3, decision_note=$4, decided_at=now()
				 WHERE id=$1 AND status='pending'`,
				[draft.gate_id, input.decision, input.decidedByUserId, trimmed],
			);
		}
		await tx.query(
			`INSERT INTO decision_records (id,organization_id,project_id,gate_id,category,decision,note,context,decided_by)
			 VALUES ($1,$2,$3,$4,'external_publish',$5,$6,$7::jsonb,$8)`,
			[
				randomUUID(),
				input.organizationId,
				draft.project_id,
				draft.gate_id,
				input.decision,
				trimmed || `评论回复${input.decision === "approved" ? "人工批准" : "人工退回"}`,
				JSON.stringify({ replyDraftId: draft.id, threadId: draft.thread_id }),
				input.decidedByUserId,
			],
		);
		return { draftId: draft.id, status: input.decision };
	});
}

export async function recordCommentReplyReceipt(
	database: Database,
	input: {
		organizationId: string;
		draftId: string;
		deliveryMode: "manual_human" | "agent_assisted_after_approval";
		externalReplyUrl?: string | null;
		externalReplyId?: string | null;
		note?: string;
		dryRun?: boolean;
		actor: { kind: "user" | "agent"; id: string; runId?: string };
	},
): Promise<{ receiptId: string | null; vaultNoteId: string | null; dryRun: boolean }> {
	return database.transaction(async (tx) => {
		const draft = (
			await tx.query<{
				id: string;
				thread_id: string;
				project_id: string | null;
				version: number;
				reply_markdown: string;
				citation_refs: string[];
				status: string;
				approved_by: string | null;
			}>(
				`SELECT id,thread_id,project_id,version,reply_markdown,citation_refs,status,approved_by
				 FROM reply_drafts WHERE id=$1 AND organization_id=$2 FOR UPDATE`,
				[input.draftId, input.organizationId],
			)
		).rows[0];
		if (!draft) throw new Error("reply_draft_not_found");
		if (draft.status !== "approved") throw new Error("comment_reply_not_approved");

		const freshness = await evaluateKbCitationsFreshness(tx, input.organizationId, draft.citation_refs ?? []);
		if (!freshness.allFresh) throw new Error("comment_reply_citations_stale");

		if (input.dryRun) {
			return { receiptId: null, vaultNoteId: null, dryRun: true };
		}

		const thread = (
			await tx.query<{ id: string; title: string; thread_url: string | null }>(
				"SELECT id,title,thread_url FROM comment_threads WHERE id=$1",
				[draft.thread_id],
			)
		).rows[0];
		const firstMsg = (
			await tx.query<{ body_text: string }>(
				"SELECT body_text FROM comment_messages WHERE thread_id=$1 ORDER BY posted_at ASC LIMIT 1",
				[draft.thread_id],
			)
		).rows[0];

		const vaultNote = await proposeKbNoteRevision(tx, {
			organizationId: input.organizationId,
			projectId: draft.project_id,
			slug: `answered/${draft.thread_id.replace(/[^a-z0-9]/gi, "").slice(0, 12)}-v${draft.version}`,
			layer: "wiki",
			noteType: "answered_question",
			title: `已答读者提问：${thread.title.slice(0, 80)}`,
			contentMarkdown: `## 读者原问题\n\n${firstMsg?.body_text ?? thread.title}\n\n## 经人工批准的正式回复 (v${draft.version})\n\n${draft.reply_markdown}`,
			frontmatter: {
				threadId: draft.thread_id,
				draftId: draft.id,
				approvedBy: draft.approved_by,
			},
			sources: [
				{
					kind: thread.thread_url ? "url" : "evidence",
					...(thread.thread_url ? { url: thread.thread_url } : { refId: draft.thread_id }),
					note: `评论回复回执留存（批准人：${draft.approved_by ?? "local"}）`,
				},
			],
			usableForPublic: false,
			author: input.actor,
		});

		const receiptId = randomUUID();
		await tx.query(
			`INSERT INTO reply_receipts (
				id,draft_id,thread_id,organization_id,project_id,delivery_mode,
				external_reply_url,external_reply_id,vault_note_id,actor,note
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
			[
				receiptId,
				draft.id,
				draft.thread_id,
				input.organizationId,
				draft.project_id,
				input.deliveryMode,
				input.externalReplyUrl?.trim() || null,
				input.externalReplyId?.trim() || null,
				vaultNote.noteId,
				JSON.stringify(input.actor),
				(input.note ?? "").trim().slice(0, 2000),
			],
		);
		await tx.query("UPDATE reply_drafts SET status='sent' WHERE id=$1", [draft.id]);
		await tx.query("UPDATE comment_threads SET status='replied', updated_at=now() WHERE id=$1", [draft.thread_id]);

		return { receiptId, vaultNoteId: vaultNote.noteId, dryRun: false };
	});
}

export async function getCommentSourcesStatus(
	database: Database,
	organizationId: string,
	projectId: string | null = null,
) {
	const [sourcesRes, countsRes] = await Promise.all([
		database.query<Record<string, unknown>>(
			`SELECT * FROM comment_sources
			 WHERE organization_id=$1 AND ($2::text IS NULL OR project_id IS NULL OR project_id=$2)
			 ORDER BY enabled DESC, updated_at DESC`,
			[organizationId, projectId],
		),
		database.query<{ status: string; count: number }>(
			`SELECT status, count(*)::int AS count FROM comment_threads
			 WHERE organization_id=$1 AND ($2::text IS NULL OR project_id=$2)
			 GROUP BY status`,
			[organizationId, projectId],
		),
	]);
	return { sources: sourcesRes.rows, threadCounts: countsRes.rows };
}
