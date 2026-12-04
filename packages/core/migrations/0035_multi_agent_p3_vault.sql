-- Multi-agent platform P3: Structured Knowledge Vault (notes, revisions, links, schema conventions,
-- three-tier approval, full-text search, and lossless mapping from customer_knowledge_assets).
-- Design: docs/multi-agent-platform-design.md §10, §16, §18. Additive only.

CREATE TABLE kb_schema_versions (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 version integer NOT NULL CHECK(version >= 1),
 directories jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(directories)='array'),
 naming_rules text NOT NULL DEFAULT '',
 templates jsonb NOT NULL DEFAULT '{}'::jsonb,
 link_rules text NOT NULL DEFAULT '',
 quality_rules text NOT NULL DEFAULT '',
 created_by text REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX kb_schema_versions_scope_ver_idx
 ON kb_schema_versions(organization_id, COALESCE(project_id, ''), version);

CREATE TABLE kb_notes (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 legacy_asset_id text UNIQUE REFERENCES customer_knowledge_assets(id),
 slug text NOT NULL,
 layer text NOT NULL CHECK(layer IN ('raw','wiki')),
 note_type text NOT NULL CHECK(note_type IN (
  'customer_fact','product','case','faq','decision','answered_question','entity','topic','index','raw_source'
 )),
 title text NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','withdrawn','archived')),
 usable_for_public boolean NOT NULL DEFAULT false CHECK(NOT usable_for_public OR status = 'approved'),
 current_revision integer NOT NULL DEFAULT 1 CHECK(current_revision >= 1),
 active_revision integer,
 active_revision_id text,
 pending_revision_id text,
 valid_until timestamptz,
 created_by jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX kb_notes_scope_slug_idx
 ON kb_notes(organization_id, COALESCE(project_id, ''), slug);
CREATE INDEX kb_notes_org_project_status_idx
 ON kb_notes(organization_id, project_id, status, updated_at DESC);

CREATE TABLE kb_note_revisions (
 id text PRIMARY KEY,
 note_id text NOT NULL REFERENCES kb_notes(id),
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 revision integer NOT NULL CHECK(revision >= 1),
 parent_revision integer,
 title text NOT NULL,
 note_type text NOT NULL,
 content_markdown text NOT NULL,
 frontmatter jsonb NOT NULL DEFAULT '{}'::jsonb,
 tags jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(tags)='array'),
 sources jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(sources)='array'),
 links jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(links)='array'),
 valid_until timestamptz,
 risk_tier text NOT NULL CHECK(risk_tier IN ('low','medium','high')),
 requested_usable_for_public boolean NOT NULL DEFAULT false,
 content_hash text NOT NULL,
 search_tsv tsvector NOT NULL DEFAULT ''::tsvector,
 author jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(note_id, revision)
);
CREATE INDEX kb_note_revisions_fts_idx ON kb_note_revisions USING GIN (search_tsv);
CREATE INDEX kb_note_revisions_note_rev_idx ON kb_note_revisions(note_id, revision DESC);

CREATE TABLE kb_note_reviews (
 id text PRIMARY KEY,
 note_id text NOT NULL REFERENCES kb_notes(id),
 revision_id text NOT NULL REFERENCES kb_note_revisions(id),
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 action text NOT NULL CHECK(action IN (
  'auto_merge_low','auto_merge_medium','approve_internal','approve_public','reject','withdraw','archive','rollback'
 )),
 usable_for_public boolean NOT NULL DEFAULT false,
 note text NOT NULL DEFAULT '',
 actor jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kb_note_reviews_note_idx ON kb_note_reviews(note_id, created_at DESC);

CREATE TABLE kb_links (
 source_note_id text NOT NULL REFERENCES kb_notes(id) ON DELETE CASCADE,
 target_slug text NOT NULL,
 target_note_id text REFERENCES kb_notes(id) ON DELETE SET NULL,
 link_text text NOT NULL DEFAULT '',
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(source_note_id, target_slug)
);
CREATE INDEX kb_links_target_note_idx ON kb_links(target_note_id) WHERE target_note_id IS NOT NULL;
CREATE INDEX kb_links_org_target_slug_idx ON kb_links(organization_id, target_slug);

-- Raw layer ('raw') is strictly append-only like evidence: once created (revision 1), no UPDATE/DELETE on kb_notes
-- and no revision > 1 on kb_note_revisions.
CREATE FUNCTION geo_kb_raw_note_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_layer text;
BEGIN
 IF TG_TABLE_NAME = 'kb_notes' THEN
  IF OLD.layer = 'raw' THEN
   RAISE EXCEPTION 'kb_raw_note_immutable' USING ERRCODE = '55000';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
 END IF;
 IF TG_TABLE_NAME = 'kb_note_revisions' AND NEW.revision > 1 THEN
  SELECT layer INTO target_layer FROM kb_notes WHERE id = NEW.note_id;
  IF target_layer = 'raw' THEN
   RAISE EXCEPTION 'kb_raw_note_immutable' USING ERRCODE = '55000';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER kb_raw_note_immutable_notes
 BEFORE UPDATE OR DELETE ON kb_notes
 FOR EACH ROW EXECUTE FUNCTION geo_kb_raw_note_guard();

CREATE TRIGGER kb_raw_note_immutable_revisions
 BEFORE INSERT ON kb_note_revisions
 FOR EACH ROW EXECUTE FUNCTION geo_kb_raw_note_guard();

DO $$ DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['kb_schema_versions','kb_note_revisions','kb_note_reviews'] LOOP
  EXECUTE format('CREATE TRIGGER agent_history_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION geo_agent_history_immutable()', table_name);
 END LOOP;
 FOREACH table_name IN ARRAY ARRAY['kb_schema_versions','kb_notes','kb_note_revisions','kb_note_reviews','kb_links'] LOOP
  EXECUTE format('CREATE TRIGGER geo_project_readonly BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION geo_guard_project_row()', table_name);
 END LOOP;
END $$;

-- §10.7 Lossless non-destructive backfill of existing customer_knowledge_assets into Vault notes.
INSERT INTO kb_notes (
 id, organization_id, project_id, legacy_asset_id, slug, layer, note_type, title,
 status, usable_for_public, current_revision, active_revision, active_revision_id,
 valid_until, created_by, created_at, updated_at
)
SELECT
 'kbn_' || a.id,
 a.organization_id,
 a.project_id,
 a.id,
 'legacy/' || a.id,
 'wiki',
 CASE a.kind WHEN 'product' THEN 'product' WHEN 'case' THEN 'case' ELSE 'customer_fact' END,
 a.title,
 a.status,
 (a.status = 'approved'),
 a.current_revision,
 CASE WHEN a.status = 'approved' THEN a.current_revision ELSE NULL END,
 CASE WHEN a.status = 'approved' THEN 'kbr_' || r.id ELSE NULL END,
 r.valid_until,
 jsonb_build_object('kind', 'user', 'id', COALESCE(a.created_by, 'legacy')),
 a.created_at,
 a.updated_at
FROM customer_knowledge_assets a
JOIN customer_knowledge_revisions r ON r.asset_id = a.id AND r.revision = a.current_revision
ON CONFLICT (legacy_asset_id) DO NOTHING;

INSERT INTO kb_note_revisions (
 id, note_id, organization_id, project_id, revision, parent_revision, title, note_type,
 content_markdown, frontmatter, tags, sources, links, valid_until, risk_tier,
 requested_usable_for_public, content_hash, search_tsv, author, created_at
)
SELECT
 'kbr_' || r.id,
 'kbn_' || r.asset_id,
 a.organization_id,
 r.project_id,
 r.revision,
 CASE WHEN r.revision > 1 THEN r.revision - 1 ELSE NULL END,
 r.title,
 CASE r.kind WHEN 'product' THEN 'product' WHEN 'case' THEN 'case' ELSE 'customer_fact' END,
 r.content,
 jsonb_build_object('legacyKind', r.kind),
 '[]'::jsonb,
 jsonb_build_array(
  jsonb_strip_nulls(jsonb_build_object('kind', 'legacy_asset', 'refId', r.id, 'url', r.source_url, 'note', r.source_note))
 ),
 '[]'::jsonb,
 r.valid_until,
 'high',
 true,
 r.content_hash,
 to_tsvector('simple', COALESCE(r.title, '') || ' ' || COALESCE(r.content, '')),
 jsonb_build_object('kind', 'user', 'id', COALESCE(r.created_by, 'legacy')),
 r.created_at
FROM customer_knowledge_revisions r
JOIN customer_knowledge_assets a ON a.id = r.asset_id
ON CONFLICT (id) DO NOTHING;

INSERT INTO permissions(key,kind,group_label,label,parent_key,navigation_key,icon_key,position,built_in) VALUES
 ('agent_platform.vault.manage','action','多 Agent 平台','维护知识库 Vault 笔记与回滚','page.agent_platform',NULL,NULL,114,true),
 ('agent_platform.vault.approve','action','多 Agent 平台','审批知识库高风险对外修订与撤回','page.agent_platform',NULL,NULL,115,true),
 ('agent_platform.vault.schema','action','多 Agent 平台','维护知识库约定层 Schema 版本','page.agent_platform',NULL,NULL,116,true);

INSERT INTO authorization_policies(id,policy_key,kind,label,http_method,path_pattern,all_of,resource_type,resource_param,scope,built_in)
SELECT 'http:agent_platform_p3:'||ordinal,method||' '||path,'http',label,method,path,requirements::jsonb,resource,param,scope,true
FROM (VALUES
 ('01','GET','/api/agent-platform/vault/notes','查询知识库 Vault 笔记列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('02','POST','/api/agent-platform/vault/notes','新建知识库 Vault 笔记','["page.agent_platform","agent_platform.vault.manage"]','organization',NULL,'organization'),
 ('03','GET','/api/agent-platform/vault/notes/:noteId','读取笔记详情、修订历史与双向链接图','["page.agent_platform"]','kb_note','noteId','organization'),
 ('04','POST','/api/agent-platform/vault/notes/:noteId/revisions','提交笔记新修订','["page.agent_platform","agent_platform.vault.manage"]','kb_note','noteId','organization'),
 ('05','POST','/api/agent-platform/vault/notes/:noteId/review','人工审批、撤回或归档笔记修订','["page.agent_platform","agent_platform.vault.approve"]','kb_note','noteId','organization'),
 ('06','POST','/api/agent-platform/vault/notes/:noteId/rollback','一键回滚笔记至指定历史修订','["page.agent_platform","agent_platform.vault.manage"]','kb_note','noteId','organization'),
 ('07','GET','/api/agent-platform/vault/schema','读取知识库约定层 Schema 版本','["page.agent_platform"]','organization',NULL,'organization'),
 ('08','POST','/api/agent-platform/vault/schema','新增知识库约定层 Schema 版本','["page.agent_platform","agent_platform.vault.schema"]','organization',NULL,'organization'),
 ('09','GET','/api/agent-platform/vault/export','导出只读 Markdown 镜像快照','["page.agent_platform"]','organization',NULL,'organization')
) AS routes(ordinal,method,path,label,requirements,resource,param,scope);

INSERT INTO authorization_policies(id,policy_key,kind,label,all_of,resource_type,scope,built_in)
SELECT 'execution:'||key,key,'execution',label,jsonb_build_array(key),'organization','organization',true
FROM permissions WHERE key IN ('agent_platform.vault.manage','agent_platform.vault.approve','agent_platform.vault.schema');

INSERT INTO authorization_policies(id,policy_key,kind,label,all_of,resource_type,scope,built_in) VALUES
 ('tool:agent_platform.tool.propose_kb_revision','agent_platform.tool.propose_kb_revision','execution','MCP 执行工具：提交知识库 Vault 修订提案（三档审批）','["page.agent_platform"]','agent_task','organization',true);
