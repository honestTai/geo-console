import { describe, expect, it } from "vitest";
import { migrateDatabase, openMemoryDatabase } from "./database";
import {
	addKbSchemaVersion,
	evaluateKbCitationsFreshness,
	exportKbVaultMirrorSnapshot,
	getKbNoteWithGraph,
	proposeKbNoteRevision,
	reviewKbNoteRevision,
	rollbackKbNote,
	searchKbNotes,
} from "./kb-vault";

async function seedVaultFixture() {
	const db = openMemoryDatabase();
	await migrateDatabase(db);
	await db.query(
		"INSERT INTO users (id,organization_id,email,display_name,role,password_hash) VALUES ('u1','default','u1@example.com','管理员','admin','h')",
	);
	await db.query(
		`INSERT INTO projects (id,organization_id,name,website_url,domain,region,language,status)
		 VALUES ('p1','default','精密阀门客户','https://valve.example.com','valve.example.com','中国','zh-CN','active')`,
	);
	await db.query(
		`INSERT INTO agents (id,organization_id,name,adapter,command,capabilities,trust_tier,status,approved_by,approved_at)
		 VALUES ('a1','default','知识整理 Agent','builtin','[]'::jsonb,'["kb.maintain"]'::jsonb,'T2','approved','u1',now())`,
	);
	return db;
}

describe("结构化知识库 Vault 核心契约 (P3a)", () => {
	it("三档审批：无来源断言被拒，低/中风险自动合并（仅内部），高风险（对外事实）必须人工批准", async () => {
		const db = await seedVaultFixture();
		try {
			// 无来源的非索引笔记禁止合并
			await expect(
				proposeKbNoteRevision(db, {
					organizationId: "default",
					projectId: "p1",
					slug: "topics/missing-source",
					noteType: "topic",
					title: "缺少出处的断言",
					contentMarkdown: "这段内容没有任何来源出处。",
					sources: [],
					author: { kind: "agent", id: "a1" },
				}),
			).rejects.toThrow("kb_sources_required");

			// 低风险：索引页自动合并
			const indexRes = await proposeKbNoteRevision(db, {
				organizationId: "default",
				projectId: "p1",
				slug: "index/overview",
				noteType: "index",
				title: "精密阀门知识总索引",
				contentMarkdown: "核心目录：[[topics/seal-research]] 与 [[facts/valve-temp]]",
				author: { kind: "agent", id: "a1" },
			});
			expect(indexRes.riskTier).toBe("low");
			expect(indexRes.merged).toBe(true);
			expect(indexRes.usableForPublic).toBe(false);

			// 中风险：带来源的内部研究自动合并（usableForPublic=false）
			const medRes = await proposeKbNoteRevision(db, {
				organizationId: "default",
				projectId: "p1",
				slug: "topics/seal-research",
				noteType: "topic",
				title: "密封材料耐温内部调研",
				contentMarkdown: "内部技术白皮书显示氟橡胶长期工作上限约 200℃。",
				sources: [{ kind: "url", url: "https://valve.example.com/spec.pdf", note: "官方规格书第 4 页" }],
				tags: ["密封", "耐高温"],
				author: { kind: "agent", id: "a1" },
			});
			expect(medRes.riskTier).toBe("medium");
			expect(medRes.merged).toBe(true);
			expect(medRes.usableForPublic).toBe(false);

			// 低风险：正文事实未变、仅补标签与双向链接时自动走 low 档合并
			const tagUpdate = await proposeKbNoteRevision(db, {
				organizationId: "default",
				projectId: "p1",
				noteId: medRes.noteId,
				parentRevision: 1,
				noteType: "topic",
				title: "密封材料耐温内部调研",
				contentMarkdown: "内部技术白皮书显示氟橡胶长期工作上限约 200℃。",
				sources: [{ kind: "url", url: "https://valve.example.com/spec.pdf", note: "官方规格书第 4 页" }],
				tags: ["密封", "耐高温", "ISO-9001"],
				links: ["facts/valve-temp"],
				author: { kind: "agent", id: "a1" },
			});
			expect(tagUpdate.riskTier).toBe("low");
			expect(tagUpdate.merged).toBe(true);
			expect(tagUpdate.revision).toBe(2);

			// 高风险：Agent 请求 usableForPublic=true 时严禁自动合并，自动挂起并生成人工门禁
			const highRes = await proposeKbNoteRevision(db, {
				organizationId: "default",
				projectId: "p1",
				slug: "facts/valve-temp",
				noteType: "product",
				title: "HT-500 高温球阀额定工作温度",
				contentMarkdown: "HT-500 系列高温球阀持续耐温达 450℃，适用于半导体工艺管路。",
				sources: [{ kind: "url", url: "https://valve.example.com/ht500", note: "产品手册" }],
				usableForPublic: true,
				author: { kind: "agent", id: "a1" },
			});
			expect(highRes.riskTier).toBe("high");
			expect(highRes.merged).toBe(false);
			expect(highRes.status).toBe("draft");
			expect(highRes.usableForPublic).toBe(false);
			expect(highRes.gateId).toBeTruthy();

			// 人工批准后变为 usableForPublic=true，且对应门禁同步结案
			const approved = await reviewKbNoteRevision(db, {
				organizationId: "default",
				noteId: highRes.noteId,
				revision: 1,
				decision: "approve_public",
				note: "已核对产品手册原件，允许支撑对外文章与评论回复",
				decidedByUserId: "u1",
			});
			expect(approved).toEqual({ status: "approved", usableForPublic: true, activeRevision: 1 });

			const gateStatus = (
				await db.query<{ status: string }>("SELECT status FROM agent_gates WHERE id=$1", [highRes.gateId])
			).rows[0]?.status;
			expect(gateStatus).toBe("approved");

			// Agent 再次修改已对外批准的笔记时，即使传 usableForPublic=false 也属于 high 档，原已批准版本保持不变
			const modifyPublic = await proposeKbNoteRevision(db, {
				organizationId: "default",
				projectId: "p1",
				noteId: highRes.noteId,
				parentRevision: 1,
				noteType: "product",
				title: "HT-500 高温球阀额定工作温度（Agent 拟改 500℃）",
				contentMarkdown: "拟改为 500℃（未经人工复核）。",
				sources: [{ kind: "url", url: "https://valve.example.com/ht500", note: "产品手册" }],
				usableForPublic: false,
				author: { kind: "agent", id: "a1" },
			});
			expect(modifyPublic.riskTier).toBe("high");
			expect(modifyPublic.merged).toBe(false);

			const graph = await getKbNoteWithGraph(db, "default", highRes.noteId);
			expect(graph?.note.active_revision).toBe(1);
			expect(graph?.note.usable_for_public).toBe(true);
			// 先建的 index/overview 和 topics/seal-research 都指向 facts/valve-temp，自动回填反向链接
			expect(graph?.backlinks).toHaveLength(2);
		} finally {
			await db.close();
		}
	});

	it("父修订冲突拒绝静默覆盖、支持一键回滚，且 raw 原始层与历史修订严格不可变", async () => {
		const db = await seedVaultFixture();
		try {
			const rawNote = await proposeKbNoteRevision(db, {
				organizationId: "default",
				projectId: "p1",
				slug: "raw/capture-001",
				layer: "raw",
				noteType: "raw_source",
				title: "读者提问原始摘录",
				contentMarkdown: "请问贵司球阀在氢氟酸工况下能否使用？",
				sources: [{ kind: "url", url: "https://github.com/example/issues/12", note: "GitHub Issue #12" }],
				author: { kind: "agent", id: "a1" },
			});
			expect(rawNote.merged).toBe(true);

			// raw 层禁止任何修订覆盖或删除
			await expect(
				proposeKbNoteRevision(db, {
					organizationId: "default",
					projectId: "p1",
					noteId: rawNote.noteId,
					parentRevision: 1,
					noteType: "raw_source",
					title: "试图篡改原始摘录",
					contentMarkdown: "篡改内容",
					sources: [{ kind: "url", url: "https://github.com/example/issues/12", note: "GitHub Issue #12" }],
					author: { kind: "agent", id: "a1" },
				}),
			).rejects.toThrow("kb_raw_note_immutable");

			await expect(db.query("DELETE FROM kb_notes WHERE id=$1", [rawNote.noteId])).rejects.toThrow(
				/kb_raw_note_immutable/,
			);
			await expect(db.query("DELETE FROM kb_note_revisions WHERE id=$1", [rawNote.revisionId])).rejects.toThrow(
				/immutable/,
			);

			// wiki 层父版本冲突保护 + 一键回滚
			const wiki = await proposeKbNoteRevision(db, {
				organizationId: "default",
				projectId: "p1",
				slug: "faq/hf-acid",
				noteType: "faq",
				title: "氢氟酸工况选型说明",
				contentMarkdown: "第一版：需采用全衬 PFA 阀体，见 [[raw/capture-001]]。",
				sources: [{ kind: "raw_note", refId: rawNote.noteId, note: "原始问题归档" }],
				author: { kind: "agent", id: "a1" },
			});
			await proposeKbNoteRevision(db, {
				organizationId: "default",
				projectId: "p1",
				noteId: wiki.noteId,
				parentRevision: 1,
				noteType: "faq",
				title: "氢氟酸工况选型说明",
				contentMarkdown: "第二版：补充工作压力范围 PN16。",
				sources: [{ kind: "raw_note", refId: rawNote.noteId, note: "原始问题归档" }],
				author: { kind: "agent", id: "a1" },
			});

			// 仍基于旧的 v1 提交会被冲突拦截
			await expect(
				proposeKbNoteRevision(db, {
					organizationId: "default",
					projectId: "p1",
					noteId: wiki.noteId,
					parentRevision: 1,
					noteType: "faq",
					title: "过期并发覆盖",
					contentMarkdown: "不应成功",
					sources: [{ kind: "raw_note", refId: rawNote.noteId, note: "原始问题归档" }],
					author: { kind: "agent", id: "a1" },
				}),
			).rejects.toThrow("kb_parent_revision_conflict");

			const rolled = await rollbackKbNote(db, {
				organizationId: "default",
				noteId: wiki.noteId,
				targetRevision: 1,
				actorUserId: "u1",
			});
			expect(rolled.newRevision).toBe(3);
			const detail = await getKbNoteWithGraph(db, "default", wiki.noteId);
			expect(detail).not.toBeNull();
			expect((detail!.revisions[0] as { content_markdown: string }).content_markdown).toContain(
				"第一版：需采用全衬 PFA",
			);
		} finally {
			await db.close();
		}
	});

	it("全文检索、只读镜像导出、引用过期/撤回失效检测与客户封档只读保护", async () => {
		const db = await seedVaultFixture();
		try {
			await addKbSchemaVersion(db, {
				organizationId: "default",
				projectId: "p1",
				directories: ["raw", "facts", "faq", "index"],
				namingRules: "全部使用小写连字符路径",
				linkRules: "实体首次出现使用 [[slug]] 链接",
				qualityRules: "对外公开事实须附可核验来源与有效期",
				createdBy: "u1",
			});

			const futureIso = new Date(Date.now() + 86_400_000).toISOString();
			const pubNote = await proposeKbNoteRevision(db, {
				organizationId: "default",
				projectId: "p1",
				slug: "facts/semiconductor-purity",
				noteType: "customer_fact",
				title: "半导体超高纯隔膜阀洁净度参数",
				contentMarkdown: "内表面电抛光粗糙度 Ra <= 0.13 微米，满足 SEMI F57 标准。",
				tags: ["SEMI-F57", "超高纯"],
				sources: [{ kind: "url", url: "https://valve.example.com/semi-f57", note: "检测报告" }],
				validUntil: futureIso,
				usableForPublic: true,
				allowHumanDirectPublicApproval: true,
				author: { kind: "user", id: "u1" },
			});
			expect(pubNote.usableForPublic).toBe(true);

			// PostgreSQL GIN 全文检索（中文词组 + 英文标准号）
			const zhHits = await searchKbNotes(db, {
				organizationId: "default",
				projectId: "p1",
				query: "超高纯隔膜阀",
				usableForPublicOnly: true,
				limit: 10,
				offset: 0,
			});
			expect(zhHits.total).toBe(1);

			const enHits = await searchKbNotes(db, {
				organizationId: "default",
				projectId: "p1",
				query: "SEMI F57",
				limit: 10,
				offset: 0,
			});
			expect(enHits.total).toBe(1);

			// 只读镜像快照包含 _schema.md、_index.md 与对应 Markdown 笔记
			const snapshot = await exportKbVaultMirrorSnapshot(db, { organizationId: "default", projectId: "p1" });
			expect(snapshot.files.map((f) => f.relativePath)).toEqual([
				"_schema.md",
				"_index.md",
				"facts/semiconductor-purity.md",
			]);
			expect(snapshot.files[2].content).toContain('"readOnlyMirror": true');

			// 初始引用新鲜度为 allFresh=true；撤回后立即标记引用失效
			const freshBefore = await evaluateKbCitationsFreshness(db, "default", [pubNote.revisionId]);
			expect(freshBefore.allFresh).toBe(true);

			await reviewKbNoteRevision(db, {
				organizationId: "default",
				noteId: pubNote.noteId,
				revision: 1,
				decision: "withdraw",
				note: "参数检测报告正在换版重测，暂时撤回",
				decidedByUserId: "u1",
			});

			const freshAfterWithdraw = await evaluateKbCitationsFreshness(db, "default", [pubNote.revisionId]);
			expect(freshAfterWithdraw.allFresh).toBe(false);
			expect(freshAfterWithdraw.staleRevisionIds).toEqual([pubNote.revisionId]);

			// 客户封档后禁止对 Vault 新增或修改
			await db.query("UPDATE projects SET status='archived', archived_at=now() WHERE id='p1'");
			await expect(
				proposeKbNoteRevision(db, {
					organizationId: "default",
					projectId: "p1",
					slug: "index/blocked",
					noteType: "index",
					title: "封档后禁止写入",
					contentMarkdown: "不应写入",
					author: { kind: "user", id: "u1" },
				}),
			).rejects.toThrow(/project_archived/);
		} finally {
			await db.close();
		}
	});
});
