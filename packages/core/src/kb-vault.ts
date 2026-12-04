import { createHash, randomUUID } from "node:crypto";
import { requestAgentGate } from "./agent-platform";
import type { Database } from "./database";
import type { KbLayer, KbNoteStatus, KbNoteType, KbReviewAction, KbRiskTier, KbSourceRef } from "./schema";

export type KbAuthor = {
	kind: "user" | "agent";
	id: string;
	runId?: string;
	taskId?: string;
	missionId?: string | null;
};

export type ProposeKbRevisionInput = {
	organizationId: string;
	projectId?: string | null;
	noteId?: string | null;
	slug?: string;
	layer?: KbLayer;
	noteType: KbNoteType;
	title: string;
	contentMarkdown: string;
	frontmatter?: Record<string, unknown>;
	tags?: string[];
	sources?: KbSourceRef[];
	links?: string[];
	validUntil?: string | null;
	parentRevision?: number | null;
	usableForPublic?: boolean;
	allowHumanDirectPublicApproval?: boolean;
	createGateOnPending?: boolean;
	author: KbAuthor;
};

export type ProposeKbRevisionResult = {
	noteId: string;
	slug: string;
	revision: number;
	revisionId: string;
	riskTier: KbRiskTier;
	merged: boolean;
	status: KbNoteStatus;
	usableForPublic: boolean;
	gateId: string | null;
};

const SLUG_SEGMENT_PATTERN = /^[a-z0-9\u4e00-\u9fa5][a-z0-9\u4e00-\u9fa5._-]*$/i;
const CJK_RUN_PATTERN = /[\u4e00-\u9fff]{2,}/g;
const WORD_TOKEN_PATTERN = /[a-z0-9][a-z0-9_-]*/gi;

export function normalizeKbSlug(raw: string): string {
	const cleaned = raw
		.trim()
		.replace(/\.md$/i, "")
		.replaceAll("\\", "/")
		.replace(/^\/+|\/+$/g, "");
	const parts = cleaned.split("/").filter(Boolean);
	if (parts.length === 0 || parts.length > 6) throw new Error("kb_invalid_slug");
	for (const part of parts) {
		if (part === "." || part === ".." || part.startsWith("_") || !SLUG_SEGMENT_PATTERN.test(part)) {
			throw new Error("kb_invalid_slug");
		}
	}
	return parts.join("/").toLowerCase();
}

export function extractWikiLinks(contentMarkdown: string, explicitLinks: readonly string[] = []): string[] {
	const out = new Set<string>();
	const wikiRegex = /\[\[([^[\]|#]+)(?:#[^[\]|]*)?(?:\|[^[\]]+)?\]\]/g;
	for (const match of contentMarkdown.matchAll(wikiRegex)) {
		try {
			out.add(normalizeKbSlug(match[1]));
		} catch {
			// Skip malformed wiki link target.
		}
	}
	for (const item of explicitLinks) {
		try {
			out.add(normalizeKbSlug(item));
		} catch {
			// Skip malformed link.
		}
	}
	return [...out].sort();
}

export function buildVaultSearchTokens(text: string): string {
	const tokens = new Set<string>();
	const lower = text.toLowerCase();
	for (const match of lower.matchAll(WORD_TOKEN_PATTERN)) {
		tokens.add(match[0].slice(0, 64));
	}
	for (const match of lower.matchAll(CJK_RUN_PATTERN)) {
		const run = match[0];
		tokens.add(run.slice(0, 32));
		for (let i = 0; i < run.length - 1; i++) {
			tokens.add(run.slice(i, i + 2));
		}
	}
	for (const single of lower.matchAll(/[\u4e00-\u9fff]/g)) {
		tokens.add(single[0]);
	}
	return [...tokens].join(" ");
}

export function buildVaultTsQuery(rawQuery: string): string | null {
	const trimmed = rawQuery.trim().toLowerCase();
	if (!trimmed) return null;
	const terms = new Set<string>();
	for (const match of trimmed.matchAll(WORD_TOKEN_PATTERN)) {
		terms.add(match[0].slice(0, 64).replaceAll("'", ""));
	}
	for (const match of trimmed.matchAll(CJK_RUN_PATTERN)) {
		const run = match[0];
		for (let i = 0; i < run.length - 1; i++) {
			terms.add(run.slice(i, i + 2));
		}
	}
	if (terms.size === 0) {
		for (const ch of trimmed.matchAll(/[\u4e00-\u9fff]/g)) terms.add(ch[0]);
	}
	const list = [...terms].slice(0, 16);
	return list.length > 0 ? list.join(" & ") : null;
}

function normalizeBodyForComparison(markdown: string): string {
	return markdown
		.replace(/\[\[([^[\]|#]+)(?:\|([^\]]+))?\]\]/g, "$1")
		.replace(/\s+/g, " ")
		.trim();
}

function validateKbSources(sources: readonly KbSourceRef[], noteType: KbNoteType): KbSourceRef[] {
	const cleaned = sources
		.map((item) => ({
			kind: item.kind,
			...(item.refId?.trim() ? { refId: item.refId.trim() } : {}),
			...(item.url?.trim() ? { url: item.url.trim() } : {}),
			note: item.note?.trim() ?? "",
		}))
		.filter((item) => Boolean(item.note || item.url || item.refId));
	for (const src of cleaned) {
		if (src.url) {
			const parsed = new URL(src.url);
			if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
				throw new Error("kb_invalid_source_url");
			}
		}
	}
	if (noteType !== "index" && cleaned.length === 0) {
		throw new Error("kb_sources_required");
	}
	return cleaned;
}

/**
 * Deterministic server-side risk tier classification (§10.4):
 * - `high`: requesting `usableForPublic=true`, or modifying a note currently `usable_for_public=true`.
 * - `low`: `index` notes, or existing wiki notes where body facts did not change (only tags/links/frontmatter).
 * - `medium`: new or updated internal wiki notes (`usableForPublic=false`) with verified sources.
 */
export function classifyKbRevisionRisk(params: {
	layer: KbLayer;
	noteType: KbNoteType;
	requestedUsableForPublic: boolean;
	existingUsableForPublic: boolean;
	existingBodyMarkdown: string | null;
	nextBodyMarkdown: string;
}): KbRiskTier {
	if (params.requestedUsableForPublic || params.existingUsableForPublic) return "high";
	if (params.layer === "raw") return "medium";
	if (params.noteType === "index") return "low";
	if (
		params.existingBodyMarkdown !== null &&
		normalizeBodyForComparison(params.existingBodyMarkdown) === normalizeBodyForComparison(params.nextBodyMarkdown)
	) {
		return "low";
	}
	return "medium";
}

async function syncNoteLinksInTx(
	tx: Database,
	params: {
		sourceNoteId: string;
		sourceSlug: string;
		organizationId: string;
		projectId: string | null;
		activeLinks: readonly string[];
	},
): Promise<void> {
	await tx.query("DELETE FROM kb_links WHERE source_note_id=$1", [params.sourceNoteId]);
	for (const targetSlug of params.activeLinks) {
		if (targetSlug === params.sourceSlug) continue;
		const targetRow = (
			await tx.query<{ id: string }>(
				`SELECT id FROM kb_notes
				 WHERE organization_id=$1 AND COALESCE(project_id, '')=COALESCE($2, '') AND slug=$3`,
				[params.organizationId, params.projectId, targetSlug],
			)
		).rows[0];
		await tx.query(
			`INSERT INTO kb_links (source_note_id,target_slug,target_note_id,link_text,organization_id,project_id)
			 VALUES ($1,$2,$3,$4,$5,$6)
			 ON CONFLICT (source_note_id,target_slug) DO UPDATE SET target_note_id=EXCLUDED.target_note_id`,
			[params.sourceNoteId, targetSlug, targetRow?.id ?? null, targetSlug, params.organizationId, params.projectId],
		);
	}
	await tx.query(
		`UPDATE kb_links SET target_note_id=$1
		 WHERE organization_id=$2 AND COALESCE(project_id, '')=COALESCE($3, '') AND target_slug=$4 AND target_note_id IS NULL`,
		[params.sourceNoteId, params.organizationId, params.projectId, params.sourceSlug],
	);
}

type ExistingNoteLockRow = {
	id: string;
	slug: string;
	layer: KbLayer;
	status: KbNoteStatus;
	usable_for_public: boolean;
	current_revision: number;
	active_revision_id: string | null;
};

async function loadExistingNoteForProposal(
	tx: Database,
	organizationId: string,
	projectId: string | null,
	noteId: string | null | undefined,
	slug: string | undefined,
): Promise<ExistingNoteLockRow | null> {
	if (noteId) {
		const row = (
			await tx.query<ExistingNoteLockRow>(
				`SELECT id,slug,layer,status,usable_for_public,current_revision,active_revision_id
				 FROM kb_notes WHERE id=$1 AND organization_id=$2 AND COALESCE(project_id,'')=COALESCE($3,'') FOR UPDATE`,
				[noteId, organizationId, projectId],
			)
		).rows[0];
		if (!row) throw new Error("kb_note_not_found");
		return row;
	}
	if (!slug) return null;
	return (
		(
			await tx.query<ExistingNoteLockRow>(
				`SELECT id,slug,layer,status,usable_for_public,current_revision,active_revision_id
				 FROM kb_notes WHERE organization_id=$1 AND COALESCE(project_id,'')=COALESCE($2,'') AND slug=$3 FOR UPDATE`,
				[organizationId, projectId, slug],
			)
		).rows[0] ?? null
	);
}

function decideMergeOutcome(params: {
	riskTier: KbRiskTier;
	requestedUsableForPublic: boolean;
	allowHumanDirectPublicApproval: boolean;
	authorKind: "user" | "agent";
}): { merged: boolean; usableForPublic: boolean; reviewAction: KbReviewAction | null } {
	if (params.riskTier === "low") {
		return { merged: true, usableForPublic: false, reviewAction: "auto_merge_low" };
	}
	if (params.riskTier === "medium") {
		return { merged: true, usableForPublic: false, reviewAction: "auto_merge_medium" };
	}
	if (params.authorKind === "user" && params.allowHumanDirectPublicApproval) {
		return {
			merged: true,
			usableForPublic: params.requestedUsableForPublic,
			reviewAction: params.requestedUsableForPublic ? "approve_public" : "approve_internal",
		};
	}
	return { merged: false, usableForPublic: false, reviewAction: null };
}

function validateProposalConcurrency(
	existing: ExistingNoteLockRow | null,
	parentRevision: number | null | undefined,
): void {
	if (existing?.layer === "raw") throw new Error("kb_raw_note_immutable");
	if (existing?.status === "archived") throw new Error("kb_note_archived");
	if (existing && (parentRevision ?? null) !== existing.current_revision) {
		throw new Error("kb_parent_revision_conflict");
	}
	if (!existing && parentRevision != null) {
		throw new Error("kb_parent_revision_conflict");
	}
}

async function upsertKbNoteHeaderInTx(
	tx: Database,
	params: {
		existing: ExistingNoteLockRow | null;
		noteId: string;
		organizationId: string;
		projectId: string | null;
		slug: string;
		layer: KbLayer;
		noteType: KbNoteType;
		title: string;
		revision: number;
		revisionId: string;
		merged: boolean;
		usableForPublic: boolean;
		validUntil: string | null;
		author: KbAuthor;
	},
): Promise<void> {
	if (!params.existing) {
		const initialStatus: KbNoteStatus = params.merged ? "approved" : "draft";
		await tx.query(
			`INSERT INTO kb_notes (
				id,organization_id,project_id,slug,layer,note_type,title,status,usable_for_public,
				current_revision,active_revision,active_revision_id,pending_revision_id,valid_until,created_by
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$11,$12,$13,$14::jsonb)`,
			[
				params.noteId,
				params.organizationId,
				params.projectId,
				params.slug,
				params.layer,
				params.noteType,
				params.title,
				initialStatus,
				params.usableForPublic,
				params.merged ? 1 : null,
				params.merged ? params.revisionId : null,
				params.merged ? null : params.revisionId,
				params.merged ? params.validUntil : null,
				JSON.stringify(params.author),
			],
		);
		return;
	}
	if (params.merged) {
		await tx.query(
			`UPDATE kb_notes
			 SET title=$2, note_type=$3, status='approved', usable_for_public=$4,
			     current_revision=$5, active_revision=$5, active_revision_id=$6, pending_revision_id=NULL,
			     valid_until=$7, updated_at=now()
			 WHERE id=$1`,
			[
				params.noteId,
				params.title,
				params.noteType,
				params.usableForPublic,
				params.revision,
				params.revisionId,
				params.validUntil,
			],
		);
		return;
	}
	await tx.query(`UPDATE kb_notes SET current_revision=$2, pending_revision_id=$3, updated_at=now() WHERE id=$1`, [
		params.noteId,
		params.revision,
		params.revisionId,
	]);
}

async function resolveProposalSpecInTx(
	tx: Database,
	input: ProposeKbRevisionInput,
	projectId: string | null,
	contentMarkdown: string,
) {
	const requestedSlug = input.slug ? normalizeKbSlug(input.slug) : undefined;
	const existing = await loadExistingNoteForProposal(tx, input.organizationId, projectId, input.noteId, requestedSlug);
	validateProposalConcurrency(existing, input.parentRevision);

	const slug = existing?.slug ?? requestedSlug;
	if (!slug) throw new Error("kb_invalid_slug");
	const layer: KbLayer = existing?.layer ?? input.layer ?? (input.noteType === "raw_source" ? "raw" : "wiki");
	if (layer === "raw" && input.usableForPublic) throw new Error("kb_raw_not_public");

	const existingBody = existing?.active_revision_id
		? ((
				await tx.query<{ content_markdown: string }>("SELECT content_markdown FROM kb_note_revisions WHERE id=$1", [
					existing.active_revision_id,
				])
			).rows[0]?.content_markdown ?? null)
		: null;

	return {
		existing,
		slug,
		layer,
		existingBody,
		cleanedSources: validateKbSources(input.sources ?? [], input.noteType),
		links: extractWikiLinks(contentMarkdown, input.links ?? []),
		tags: [...new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))].slice(0, 32),
	};
}

export async function proposeKbNoteRevision(
	database: Database,
	input: ProposeKbRevisionInput,
): Promise<ProposeKbRevisionResult> {
	const title = input.title.trim();
	const contentMarkdown = input.contentMarkdown.trim();
	if (!title || !contentMarkdown) throw new Error("kb_title_and_content_required");
	const projectId = input.projectId ?? null;
	const validUntil = input.validUntil?.trim() || null;
	if (validUntil && new Date(validUntil).getTime() <= Date.now()) {
		throw new Error("kb_revision_expired");
	}

	return database.transaction(async (tx) => {
		const spec = await resolveProposalSpecInTx(tx, input, projectId, contentMarkdown);
		const requestedPublic = Boolean(input.usableForPublic);
		const riskTier = classifyKbRevisionRisk({
			layer: spec.layer,
			noteType: input.noteType,
			requestedUsableForPublic: requestedPublic,
			existingUsableForPublic: Boolean(spec.existing?.usable_for_public),
			existingBodyMarkdown: spec.existingBody,
			nextBodyMarkdown: contentMarkdown,
		});
		const outcome = decideMergeOutcome({
			riskTier,
			requestedUsableForPublic: requestedPublic,
			allowHumanDirectPublicApproval: Boolean(input.allowHumanDirectPublicApproval),
			authorKind: input.author.kind,
		});

		const noteId = spec.existing?.id ?? randomUUID();
		const revision = (spec.existing?.current_revision ?? 0) + 1;
		const revisionId = randomUUID();
		const contentHash = createHash("sha256")
			.update(
				JSON.stringify({
					title,
					noteType: input.noteType,
					contentMarkdown,
					tags: spec.tags,
					sources: spec.cleanedSources,
					links: spec.links,
				}),
			)
			.digest("hex");
		const searchTokens = buildVaultSearchTokens(`${title} ${spec.slug} ${spec.tags.join(" ")} ${contentMarkdown}`);

		await upsertKbNoteHeaderInTx(tx, {
			existing: spec.existing,
			noteId,
			organizationId: input.organizationId,
			projectId,
			slug: spec.slug,
			layer: spec.layer,
			noteType: input.noteType,
			title,
			revision,
			revisionId,
			merged: outcome.merged,
			usableForPublic: outcome.usableForPublic,
			validUntil,
			author: input.author,
		});

		await tx.query(
			`INSERT INTO kb_note_revisions (
				id,note_id,organization_id,project_id,revision,parent_revision,title,note_type,
				content_markdown,frontmatter,tags,sources,links,valid_until,risk_tier,
				requested_usable_for_public,content_hash,search_tsv,author
			) VALUES (
				$1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14,$15,$16,$17,
				to_tsvector('simple',$18),$19::jsonb
			)`,
			[
				revisionId,
				noteId,
				input.organizationId,
				projectId,
				revision,
				spec.existing?.current_revision ?? null,
				title,
				input.noteType,
				contentMarkdown,
				JSON.stringify(input.frontmatter ?? {}),
				JSON.stringify(spec.tags),
				JSON.stringify(spec.cleanedSources),
				JSON.stringify(spec.links),
				validUntil,
				riskTier,
				requestedPublic,
				contentHash,
				searchTokens,
				JSON.stringify(input.author),
			],
		);

		if (outcome.merged && outcome.reviewAction) {
			await recordAutoMergeAndLinksInTx(tx, {
				noteId,
				slug: spec.slug,
				revisionId,
				organizationId: input.organizationId,
				projectId,
				reviewAction: outcome.reviewAction,
				usableForPublic: outcome.usableForPublic,
				author: input.author,
				links: spec.links,
			});
		}

		const gateId =
			!outcome.merged && (input.author.kind === "agent" || input.createGateOnPending)
				? await requestAgentGate(tx, {
						organizationId: input.organizationId,
						projectId,
						missionId: input.author.missionId ?? null,
						taskId: input.author.taskId ?? null,
						runId: input.author.runId ?? null,
						requestedByAgentId: input.author.kind === "agent" ? input.author.id : null,
						category: "public_knowledge",
						title: `知识库高风险修订待审：${title} (v${revision})`,
						summary: `笔记 ${spec.slug} 请求标记为可对外使用或修改已公开事实，须人工审核批准。`,
						payload: { noteId, slug: spec.slug, revision, revisionId },
					})
				: null;

		const finalStatus = (
			await tx.query<{ status: KbNoteStatus; usable_for_public: boolean }>(
				"SELECT status,usable_for_public FROM kb_notes WHERE id=$1",
				[noteId],
			)
		).rows[0];

		return {
			noteId,
			slug: spec.slug,
			revision,
			revisionId,
			riskTier,
			merged: outcome.merged,
			status: finalStatus.status,
			usableForPublic: finalStatus.usable_for_public,
			gateId,
		};
	});
}

async function recordAutoMergeAndLinksInTx(
	tx: Database,
	params: {
		noteId: string;
		slug: string;
		revisionId: string;
		organizationId: string;
		projectId: string | null;
		reviewAction: KbReviewAction;
		usableForPublic: boolean;
		author: KbAuthor;
		links: readonly string[];
	},
): Promise<void> {
	await tx.query(
		`INSERT INTO kb_note_reviews (id,note_id,revision_id,organization_id,project_id,action,usable_for_public,note,actor)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
		[
			randomUUID(),
			params.noteId,
			params.revisionId,
			params.organizationId,
			params.projectId,
			params.reviewAction,
			params.usableForPublic,
			params.reviewAction.startsWith("auto_merge") ? "受控规则校验通过后自动合并" : "人工直接核准",
			JSON.stringify(params.author),
		],
	);
	await syncNoteLinksInTx(tx, {
		sourceNoteId: params.noteId,
		sourceSlug: params.slug,
		organizationId: params.organizationId,
		projectId: params.projectId,
		activeLinks: params.links,
	});
}

async function applyReviewMutationInTx(
	tx: Database,
	params: {
		organizationId: string;
		noteRow: { id: string; project_id: string | null; slug: string };
		revRow: {
			id: string;
			title: string;
			note_type: KbNoteType;
			sources: KbSourceRef[];
			links: string[];
			valid_until: string | null;
		};
		revision: number;
		decision: "approve_public" | "approve_internal" | "reject" | "withdraw" | "archive";
		trimmedNote: string;
		decidedByUserId: string | null;
	},
): Promise<void> {
	if (params.decision === "approve_public" || params.decision === "approve_internal") {
		if (params.revRow.note_type !== "index" && (!params.revRow.sources || params.revRow.sources.length === 0)) {
			throw new Error("kb_sources_required");
		}
		if (params.revRow.valid_until && new Date(params.revRow.valid_until).getTime() <= Date.now()) {
			throw new Error("kb_revision_expired");
		}
		const usableForPublic = params.decision === "approve_public";
		await tx.query(
			`UPDATE kb_notes
			 SET title=$2, note_type=$3, status='approved', usable_for_public=$4,
			     active_revision=$5, active_revision_id=$6,
			     pending_revision_id=CASE WHEN pending_revision_id=$6 THEN NULL ELSE pending_revision_id END,
			     valid_until=$7, updated_at=now()
			 WHERE id=$1`,
			[
				params.noteRow.id,
				params.revRow.title,
				params.revRow.note_type,
				usableForPublic,
				params.revision,
				params.revRow.id,
				params.revRow.valid_until,
			],
		);
		await syncNoteLinksInTx(tx, {
			sourceNoteId: params.noteRow.id,
			sourceSlug: params.noteRow.slug,
			organizationId: params.organizationId,
			projectId: params.noteRow.project_id,
			activeLinks: params.revRow.links ?? [],
		});
		await tx.query(
			`UPDATE agent_gates SET status='approved', decided_by=$2, decision_note=$3, decided_at=now()
			 WHERE organization_id=$1 AND category='public_knowledge' AND status='pending'
			 AND payload->>'revisionId'=$4`,
			[params.organizationId, params.decidedByUserId, params.trimmedNote, params.revRow.id],
		);
		return;
	}
	if (params.decision === "reject") {
		await tx.query(
			`UPDATE kb_notes
			 SET pending_revision_id=CASE WHEN pending_revision_id=$2 THEN NULL ELSE pending_revision_id END,
			     updated_at=now()
			 WHERE id=$1`,
			[params.noteRow.id, params.revRow.id],
		);
		await tx.query(
			`UPDATE agent_gates SET status='rejected', decided_by=$2, decision_note=$3, decided_at=now()
			 WHERE organization_id=$1 AND category='public_knowledge' AND status='pending'
			 AND payload->>'revisionId'=$4`,
			[params.organizationId, params.decidedByUserId, params.trimmedNote, params.revRow.id],
		);
		return;
	}
	const nextStatus: KbNoteStatus = params.decision === "withdraw" ? "withdrawn" : "archived";
	await tx.query(
		`UPDATE kb_notes SET status=$2, usable_for_public=false, pending_revision_id=NULL, updated_at=now() WHERE id=$1`,
		[params.noteRow.id, nextStatus],
	);
	await tx.query("DELETE FROM kb_links WHERE source_note_id=$1", [params.noteRow.id]);
}

export async function reviewKbNoteRevision(
	database: Database,
	input: {
		organizationId: string;
		noteId: string;
		revision: number;
		decision: "approve_public" | "approve_internal" | "reject" | "withdraw" | "archive";
		note: string;
		decidedByUserId: string | null;
	},
): Promise<{ status: KbNoteStatus; usableForPublic: boolean; activeRevision: number | null }> {
	return database.transaction(async (tx) => {
		const noteRow = (
			await tx.query<{
				id: string;
				project_id: string | null;
				slug: string;
				layer: KbLayer;
			}>("SELECT id,project_id,slug,layer FROM kb_notes WHERE id=$1 AND organization_id=$2 FOR UPDATE", [
				input.noteId,
				input.organizationId,
			])
		).rows[0];
		if (!noteRow) throw new Error("kb_note_not_found");
		if (noteRow.layer === "raw") throw new Error("kb_raw_note_immutable");

		const revRow = (
			await tx.query<{
				id: string;
				title: string;
				note_type: KbNoteType;
				sources: KbSourceRef[];
				links: string[];
				valid_until: string | null;
			}>(
				"SELECT id,title,note_type,sources,links,valid_until FROM kb_note_revisions WHERE note_id=$1 AND revision=$2",
				[input.noteId, input.revision],
			)
		).rows[0];
		if (!revRow) throw new Error("kb_revision_not_found");

		const actor = { kind: "user", id: input.decidedByUserId ?? "local" };
		const trimmedNote = input.note.trim().slice(0, 2000);
		await applyReviewMutationInTx(tx, {
			organizationId: input.organizationId,
			noteRow,
			revRow,
			revision: input.revision,
			decision: input.decision,
			trimmedNote,
			decidedByUserId: input.decidedByUserId,
		});

		const updated = (
			await tx.query<{ status: KbNoteStatus; usable_for_public: boolean; active_revision: number | null }>(
				"SELECT status,usable_for_public,active_revision FROM kb_notes WHERE id=$1",
				[noteRow.id],
			)
		).rows[0];

		await tx.query(
			`INSERT INTO kb_note_reviews (id,note_id,revision_id,organization_id,project_id,action,usable_for_public,note,actor)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
			[
				randomUUID(),
				noteRow.id,
				revRow.id,
				input.organizationId,
				noteRow.project_id,
				input.decision,
				updated.usable_for_public,
				trimmedNote,
				JSON.stringify(actor),
			],
		);
		await tx.query(
			`INSERT INTO decision_records (id,organization_id,project_id,category,decision,note,context,decided_by)
			 VALUES ($1,$2,$3,'public_knowledge',$4,$5,$6::jsonb,$7)`,
			[
				randomUUID(),
				input.organizationId,
				noteRow.project_id,
				input.decision.startsWith("approve") ? "approved" : "rejected",
				trimmedNote || `知识库操作：${input.decision}`,
				JSON.stringify({ noteId: noteRow.id, slug: noteRow.slug, revision: input.revision, action: input.decision }),
				input.decidedByUserId,
			],
		);

		return {
			status: updated.status,
			usableForPublic: updated.usable_for_public,
			activeRevision: updated.active_revision,
		};
	});
}

export async function rollbackKbNote(
	database: Database,
	input: {
		organizationId: string;
		noteId: string;
		targetRevision: number;
		actorUserId: string | null;
		note?: string;
	},
): Promise<{ newRevision: number; revisionId: string }> {
	return database.transaction(async (tx) => {
		const noteRow = (
			await tx.query<{
				id: string;
				project_id: string | null;
				slug: string;
				layer: KbLayer;
				current_revision: number;
			}>(
				"SELECT id,project_id,slug,layer,current_revision FROM kb_notes WHERE id=$1 AND organization_id=$2 FOR UPDATE",
				[input.noteId, input.organizationId],
			)
		).rows[0];
		if (!noteRow) throw new Error("kb_note_not_found");
		if (noteRow.layer === "raw") throw new Error("kb_raw_note_immutable");

		const target = (
			await tx.query<{
				title: string;
				note_type: KbNoteType;
				content_markdown: string;
				frontmatter: Record<string, unknown>;
				tags: string[];
				sources: KbSourceRef[];
				links: string[];
				valid_until: string | null;
				content_hash: string;
			}>(
				`SELECT title,note_type,content_markdown,frontmatter,tags,sources,links,valid_until,content_hash
				 FROM kb_note_revisions WHERE note_id=$1 AND revision=$2`,
				[noteRow.id, input.targetRevision],
			)
		).rows[0];
		if (!target) throw new Error("kb_revision_not_found");

		const newRevision = noteRow.current_revision + 1;
		const revisionId = randomUUID();
		const actor = { kind: "user", id: input.actorUserId ?? "local" };
		const searchTokens = buildVaultSearchTokens(
			`${target.title} ${noteRow.slug} ${(target.tags ?? []).join(" ")} ${target.content_markdown}`,
		);

		await tx.query(
			`INSERT INTO kb_note_revisions (
				id,note_id,organization_id,project_id,revision,parent_revision,title,note_type,
				content_markdown,frontmatter,tags,sources,links,valid_until,risk_tier,
				requested_usable_for_public,content_hash,search_tsv,author
			) VALUES (
				$1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14,'low',false,$15,
				to_tsvector('simple',$16),$17::jsonb
			)`,
			[
				revisionId,
				noteRow.id,
				input.organizationId,
				noteRow.project_id,
				newRevision,
				noteRow.current_revision,
				target.title,
				target.note_type,
				target.content_markdown,
				JSON.stringify({ ...(target.frontmatter ?? {}), rolledBackFromRevision: input.targetRevision }),
				JSON.stringify(target.tags ?? []),
				JSON.stringify(target.sources ?? []),
				JSON.stringify(target.links ?? []),
				target.valid_until,
				target.content_hash,
				searchTokens,
				JSON.stringify(actor),
			],
		);

		await tx.query(
			`UPDATE kb_notes
			 SET title=$2, note_type=$3, status='approved', usable_for_public=false,
			     current_revision=$4, active_revision=$4, active_revision_id=$5, pending_revision_id=NULL,
			     valid_until=$6, updated_at=now()
			 WHERE id=$1`,
			[noteRow.id, target.title, target.note_type, newRevision, revisionId, target.valid_until],
		);

		await tx.query(
			`INSERT INTO kb_note_reviews (id,note_id,revision_id,organization_id,project_id,action,usable_for_public,note,actor)
			 VALUES ($1,$2,$3,$4,$5,'rollback',false,$6,$7::jsonb)`,
			[
				randomUUID(),
				noteRow.id,
				revisionId,
				input.organizationId,
				noteRow.project_id,
				(input.note?.trim() || `一键回滚至 v${input.targetRevision}`).slice(0, 2000),
				JSON.stringify(actor),
			],
		);

		await syncNoteLinksInTx(tx, {
			sourceNoteId: noteRow.id,
			sourceSlug: noteRow.slug,
			organizationId: input.organizationId,
			projectId: noteRow.project_id,
			activeLinks: target.links ?? [],
		});

		return { newRevision, revisionId };
	});
}

export async function addKbSchemaVersion(
	database: Database,
	input: {
		organizationId: string;
		projectId?: string | null;
		directories: string[];
		namingRules: string;
		templates?: Record<string, string>;
		linkRules?: string;
		qualityRules?: string;
		createdBy: string | null;
	},
): Promise<{ id: string; version: number }> {
	const projectId = input.projectId ?? null;
	return database.transaction(async (tx) => {
		const latest = (
			await tx.query<{ max_ver: number | null }>(
				`SELECT max(version)::int AS max_ver FROM kb_schema_versions
				 WHERE organization_id=$1 AND COALESCE(project_id,'')=COALESCE($2,'')`,
				[input.organizationId, projectId],
			)
		).rows[0];
		const version = (latest?.max_ver ?? 0) + 1;
		const id = randomUUID();
		await tx.query(
			`INSERT INTO kb_schema_versions (
				id,organization_id,project_id,version,directories,naming_rules,templates,link_rules,quality_rules,created_by
			) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9,$10)`,
			[
				id,
				input.organizationId,
				projectId,
				version,
				JSON.stringify(input.directories.map((d) => d.trim()).filter(Boolean)),
				input.namingRules.trim(),
				JSON.stringify(input.templates ?? {}),
				(input.linkRules ?? "").trim(),
				(input.qualityRules ?? "").trim(),
				input.createdBy,
			],
		);
		return { id, version };
	});
}

export async function getLatestKbSchema(database: Database, organizationId: string, projectId: string | null = null) {
	const rows = (
		await database.query<Record<string, unknown>>(
			`SELECT * FROM kb_schema_versions
			 WHERE organization_id=$1 AND ($2::text IS NULL AND project_id IS NULL OR project_id=$2 OR project_id IS NULL)
			 ORDER BY (project_id IS NOT NULL) DESC, version DESC LIMIT 1`,
			[organizationId, projectId],
		)
	).rows;
	return rows[0] ?? null;
}

export async function searchKbNotes(
	database: Database,
	params: {
		organizationId: string;
		allowedProjectIds?: string[] | null;
		projectId?: string | null;
		query?: string | null;
		layer?: KbLayer | null;
		noteType?: KbNoteType | null;
		status?: KbNoteStatus | null;
		usableForPublicOnly?: boolean;
		excludeExpired?: boolean;
		limit: number;
		offset: number;
	},
) {
	const tsQuery = params.query ? buildVaultTsQuery(params.query) : null;
	const filterArgs = [
		params.organizationId,
		params.allowedProjectIds ?? null,
		params.projectId ?? null,
		params.layer ?? null,
		params.noteType ?? null,
		params.status ?? null,
		Boolean(params.usableForPublicOnly),
		Boolean(params.excludeExpired),
		tsQuery,
	];

	const whereClause = `
		n.organization_id=$1
		AND (n.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=n.project_id AND p.deleted_at IS NULL))
		AND ($2::text[] IS NULL OR n.project_id IS NULL OR n.project_id=ANY($2::text[]))
		AND ($3::text IS NULL OR n.project_id=$3)
		AND ($4::text IS NULL OR n.layer=$4)
		AND ($5::text IS NULL OR n.note_type=$5)
		AND ($6::text IS NULL OR n.status=$6)
		AND (NOT $7::boolean OR n.usable_for_public=true)
		AND (NOT $8::boolean OR n.valid_until IS NULL OR n.valid_until > now())
		AND ($9::text IS NULL OR rev.search_tsv @@ to_tsquery('simple', $9))
	`;

	const [countRes, rowsRes] = await Promise.all([
		database.query<{ count: number }>(
			`SELECT count(*)::int AS count
			 FROM kb_notes n
			 JOIN kb_note_revisions rev ON rev.note_id=n.id AND rev.revision=COALESCE(n.active_revision, n.current_revision)
			 WHERE ${whereClause}`,
			filterArgs,
		),
		database.query<Record<string, unknown>>(
			`SELECT n.*, p.name AS project_name,
			        rev.id AS displayed_revision_id, rev.tags, rev.sources, rev.links, rev.risk_tier,
			        (n.valid_until IS NOT NULL AND n.valid_until <= now()) AS expired,
			        CASE WHEN $9::text IS NOT NULL THEN ts_rank_cd(rev.search_tsv, to_tsquery('simple', $9)) ELSE 0 END AS rank_score,
			        (SELECT count(*)::int FROM kb_links l WHERE l.target_note_id=n.id) AS backlink_count
			 FROM kb_notes n
			 LEFT JOIN projects p ON p.id=n.project_id
			 JOIN kb_note_revisions rev ON rev.note_id=n.id AND rev.revision=COALESCE(n.active_revision, n.current_revision)
			 WHERE ${whereClause}
			 ORDER BY rank_score DESC, n.updated_at DESC
			 LIMIT $10 OFFSET $11`,
			[...filterArgs, params.limit, params.offset],
		),
	]);

	return { total: countRes.rows[0]?.count ?? 0, rows: rowsRes.rows };
}

export async function getKbNoteWithGraph(database: Database, organizationId: string, noteId: string) {
	const note = (
		await database.query<Record<string, unknown> & { id: string; project_id: string | null; slug: string }>(
			`SELECT n.*, p.name AS project_name,
			        (n.valid_until IS NOT NULL AND n.valid_until <= now()) AS expired
			 FROM kb_notes n LEFT JOIN projects p ON p.id=n.project_id
			 WHERE n.id=$1 AND n.organization_id=$2 AND (n.project_id IS NULL OR p.deleted_at IS NULL)`,
			[noteId, organizationId],
		)
	).rows[0];
	if (!note) return null;

	const [revisionsRes, reviewsRes, outboundRes, backlinksRes] = await Promise.all([
		database.query<Record<string, unknown>>(
			`SELECT id,revision,parent_revision,title,note_type,content_markdown,frontmatter,tags,sources,links,
			        valid_until,risk_tier,requested_usable_for_public,content_hash,author,created_at
			 FROM kb_note_revisions WHERE note_id=$1 ORDER BY revision DESC`,
			[noteId],
		),
		database.query<Record<string, unknown>>(
			`SELECT id,revision_id,action,usable_for_public,note,actor,created_at
			 FROM kb_note_reviews WHERE note_id=$1 ORDER BY created_at DESC`,
			[noteId],
		),
		database.query<Record<string, unknown>>(
			`SELECT l.target_slug, l.target_note_id, tn.title AS target_title, tn.status AS target_status
			 FROM kb_links l LEFT JOIN kb_notes tn ON tn.id=l.target_note_id
			 WHERE l.source_note_id=$1 ORDER BY l.target_slug ASC`,
			[noteId],
		),
		database.query<Record<string, unknown>>(
			`SELECT l.source_note_id, sn.slug AS source_slug, sn.title AS source_title, sn.status AS source_status
			 FROM kb_links l JOIN kb_notes sn ON sn.id=l.source_note_id
			 WHERE l.organization_id=$1 AND (l.target_note_id=$2 OR (COALESCE(l.project_id,'')=COALESCE($3,'') AND l.target_slug=$4))
			 ORDER BY sn.slug ASC`,
			[organizationId, noteId, note.project_id, note.slug],
		),
	]);

	return {
		note,
		revisions: revisionsRes.rows,
		reviews: reviewsRes.rows,
		outboundLinks: outboundRes.rows,
		backlinks: backlinksRes.rows,
	};
}

/**
 * Checks whether cited `kb_note_revisions.id` references are still the note's active, approved,
 * and un-expired revision (§10.5: modifying, withdrawing, or expiring a note marks old outputs stale).
 */
export async function evaluateKbCitationsFreshness(
	database: Database,
	organizationId: string,
	citationRefs: readonly string[],
): Promise<{
	checkedVaultRevisionIds: string[];
	staleRevisionIds: string[];
	allFresh: boolean;
}> {
	const uniqueRefs = [...new Set(citationRefs.map((r) => r.trim()).filter(Boolean))];
	if (uniqueRefs.length === 0) {
		return { checkedVaultRevisionIds: [], staleRevisionIds: [], allFresh: true };
	}
	const rows = (
		await database.query<{
			revision_id: string;
			status: KbNoteStatus;
			active_revision_id: string | null;
			valid_until: string | null;
		}>(
			`SELECT r.id AS revision_id, n.status, n.active_revision_id, n.valid_until
			 FROM kb_note_revisions r
			 JOIN kb_notes n ON n.id=r.note_id
			 WHERE r.organization_id=$1 AND r.id=ANY($2::text[])`,
			[organizationId, uniqueRefs],
		)
	).rows;

	const checkedVaultRevisionIds = rows.map((row) => row.revision_id);
	const staleRevisionIds = rows
		.filter(
			(row) =>
				row.status !== "approved" ||
				row.active_revision_id !== row.revision_id ||
				Boolean(row.valid_until && new Date(row.valid_until).getTime() <= Date.now()),
		)
		.map((row) => row.revision_id);

	return {
		checkedVaultRevisionIds,
		staleRevisionIds,
		allFresh: staleRevisionIds.length === 0,
	};
}

export function renderObsidianNoteMarkdown(params: {
	id: string;
	slug: string;
	title: string;
	layer: KbLayer;
	noteType: KbNoteType;
	status: KbNoteStatus;
	usableForPublic: boolean;
	revision: number;
	revisionId: string;
	validUntil: string | null;
	tags: readonly string[];
	sources: readonly KbSourceRef[];
	links: readonly string[];
	contentMarkdown: string;
}): string {
	const frontmatterObj = {
		geoNoteId: params.id,
		slug: params.slug,
		title: params.title,
		layer: params.layer,
		type: params.noteType,
		status: params.status,
		usableForPublic: params.usableForPublic,
		revision: params.revision,
		revisionId: params.revisionId,
		validUntil: params.validUntil,
		tags: params.tags,
		sources: params.sources,
		links: params.links,
		readOnlyMirror: true,
	};
	return `---\n${JSON.stringify(frontmatterObj, null, 2)}\n---\n\n# ${params.title}\n\n${params.contentMarkdown.trim()}\n`;
}

export async function exportKbVaultMirrorSnapshot(
	database: Database,
	params: { organizationId: string; projectId?: string | null },
): Promise<{
	generatedAt: string;
	organizationId: string;
	projectId: string | null;
	files: Array<{ relativePath: string; content: string; contentHash: string }>;
}> {
	const projectId = params.projectId ?? null;
	const [schemaRow, notesRes] = await Promise.all([
		getLatestKbSchema(database, params.organizationId, projectId),
		database.query<{
			id: string;
			slug: string;
			title: string;
			layer: KbLayer;
			note_type: KbNoteType;
			status: KbNoteStatus;
			usable_for_public: boolean;
			active_revision: number;
			active_revision_id: string;
			valid_until: string | null;
			content_markdown: string;
			tags: string[];
			sources: KbSourceRef[];
			links: string[];
			content_hash: string;
		}>(
			`SELECT n.id,n.slug,n.title,n.layer,n.note_type,n.status,n.usable_for_public,
			        n.active_revision,n.active_revision_id,n.valid_until,
			        r.content_markdown,r.tags,r.sources,r.links,r.content_hash
			 FROM kb_notes n
			 JOIN kb_note_revisions r ON r.id=n.active_revision_id
			 WHERE n.organization_id=$1
			 AND ($2::text IS NULL AND n.project_id IS NULL OR n.project_id=$2)
			 AND n.status='approved'
			 AND (n.valid_until IS NULL OR n.valid_until > now())
			 ORDER BY n.slug ASC`,
			[params.organizationId, projectId],
		),
	]);

	const files: Array<{ relativePath: string; content: string; contentHash: string }> = [];
	const schemaText = schemaRow
		? `# 知识库约定层 Schema (v${String(schemaRow.version)})\n\n- 目录规范：${JSON.stringify(schemaRow.directories)}\n- 命名规则：${String(schemaRow.naming_rules || "默认")}\n- 链接规则：${String(schemaRow.link_rules || "双向 Wiki 链接")}\n- 质量规则：${String(schemaRow.quality_rules || "无来源断言禁止批准")}\n`
		: "# 知识库约定层 Schema\n\n当前使用平台默认三层规范（raw / wiki / schema），本地目录为只读镜像，修改须提交服务端修订。\n";
	files.push({
		relativePath: "_schema.md",
		content: schemaText,
		contentHash: createHash("sha256").update(schemaText).digest("hex"),
	});

	const indexLines = [
		"# GEO 知识库只读镜像索引",
		"",
		"> 本目录为服务端知识库 Vault 的只读 Markdown 镜像，可直接用 Obsidian 打开或供本地 CLI Agent 阅读；请勿直接编辑本地镜像文件。",
		"",
		...notesRes.rows.map(
			(row) =>
				`- [[${row.slug}]] — ${row.title}（${row.layer}/${row.note_type}，v${row.active_revision}，${row.usable_for_public ? "可对外引用" : "仅内部参考"}）`,
		),
		"",
	].join("\n");
	files.push({
		relativePath: "_index.md",
		content: indexLines,
		contentHash: createHash("sha256").update(indexLines).digest("hex"),
	});

	for (const row of notesRes.rows) {
		const content = renderObsidianNoteMarkdown({
			id: row.id,
			slug: row.slug,
			title: row.title,
			layer: row.layer,
			noteType: row.note_type,
			status: row.status,
			usableForPublic: row.usable_for_public,
			revision: row.active_revision,
			revisionId: row.active_revision_id,
			validUntil: row.valid_until,
			tags: row.tags ?? [],
			sources: row.sources ?? [],
			links: row.links ?? [],
			contentMarkdown: row.content_markdown,
		});
		files.push({
			relativePath: `${row.slug}.md`,
			content,
			contentHash: createHash("sha256").update(content).digest("hex"),
		});
	}

	return {
		generatedAt: new Date().toISOString(),
		organizationId: params.organizationId,
		projectId,
		files,
	};
}
