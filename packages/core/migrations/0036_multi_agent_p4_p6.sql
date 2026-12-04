-- Multi-agent platform P4–P6:
-- P4: Browser Capture (`geo.browser-capture.v1`, independent from API batches, MCP-configurable local runtime).
-- P5: Comment Reply Closed Loop (`comment_sources/threads/messages`, `reply_drafts/receipts`, Vault precipitation).
-- P6: Auto-Verification Closed Loop (`verification_policies`, `publication_verifications`, baseline-config retest).
-- Additive only: raw `query_captures` and API `metric_snapshots` are untouched.

-- ============================================================================
-- P4: Browser Capture
-- ============================================================================
CREATE TABLE browser_capture_profiles (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 name text NOT NULL,
 browser_type text NOT NULL DEFAULT 'chrome_cdp' CHECK(browser_type IN ('chrome_cdp','webbridge','playwright_local')),
 cdp_url text NOT NULL DEFAULT 'http://127.0.0.1:9222',
 account_category text NOT NULL DEFAULT 'anonymous' CHECK(account_category IN ('anonymous','logged_in_user')),
 rate_limit_per_minute integer NOT NULL DEFAULT 6 CHECK(rate_limit_per_minute BETWEEN 1 AND 60),
 daily_cap integer NOT NULL DEFAULT 200 CHECK(daily_cap BETWEEN 1 AND 5000),
 enabled boolean NOT NULL DEFAULT true,
 runtime_status text NOT NULL DEFAULT 'unknown' CHECK(runtime_status IN ('unknown','ready','degraded','offline')),
 diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb,
 last_checked_at timestamptz,
 updated_by jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX browser_capture_profiles_scope_name_idx
 ON browser_capture_profiles(organization_id, COALESCE(project_id, ''), name);

CREATE TABLE browser_captures (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 profile_id text REFERENCES browser_capture_profiles(id),
 task_id text REFERENCES agent_tasks(id),
 run_id text REFERENCES agent_task_runs(id),
 agent_id text REFERENCES agents(id),
 contract_version text NOT NULL DEFAULT 'geo.browser-capture.v1' CHECK(contract_version = 'geo.browser-capture.v1'),
 consumer_app_equivalent boolean NOT NULL DEFAULT false CHECK(consumer_app_equivalent = false),
 platform text NOT NULL,
 query_text text NOT NULL,
 region text NOT NULL DEFAULT 'CN',
 language text NOT NULL DEFAULT 'zh-CN',
 account_category text NOT NULL DEFAULT 'anonymous' CHECK(account_category IN ('anonymous','logged_in_user')),
 browser_info jsonb NOT NULL DEFAULT '{}'::jsonb,
 status text NOT NULL CHECK(status IN ('complete','failed')),
 failure_code text CHECK(failure_code IS NULL OR failure_code IN (
  'captcha_required','login_required','ui_changed','blocked','render_timeout','rate_limited'
 )),
 answer_text text NOT NULL DEFAULT '',
 visible_sources jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(visible_sources)='array'),
 dom_summary_hash text NOT NULL,
 screenshot_sha256 text,
 screenshot_local_ref text,
 dry_run boolean NOT NULL DEFAULT false,
 captured_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status = 'complete' AND failure_code IS NULL) OR (status = 'failed' AND failure_code IS NOT NULL))
);
CREATE INDEX browser_captures_org_project_idx
 ON browser_captures(organization_id, project_id, captured_at DESC);

-- ============================================================================
-- P5: Comment Reply Closed Loop
-- ============================================================================
CREATE TABLE comment_sources (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 source_kind text NOT NULL CHECK(source_kind IN ('github_issues','wechat_official','x_replies','site_comments')),
 name text NOT NULL,
 target_ref text NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 sync_cursor text,
 last_synced_at timestamptz,
 updated_by jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX comment_sources_scope_idx
 ON comment_sources(organization_id, COALESCE(project_id, ''), source_kind, target_ref);

CREATE TABLE comment_threads (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 source_id text REFERENCES comment_sources(id),
 source_kind text NOT NULL CHECK(source_kind IN ('github_issues','wechat_official','x_replies','site_comments')),
 external_thread_id text NOT NULL,
 article_id text REFERENCES optimization_articles(id),
 title text NOT NULL DEFAULT '',
 thread_url text,
 classification text NOT NULL DEFAULT 'unclassified' CHECK(classification IN ('unclassified','question','feedback','spam','sensitive')),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','awaiting_approval','approved_to_send','replied','ignored','escalated')),
 message_count integer NOT NULL DEFAULT 0,
 last_message_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id, source_kind, external_thread_id)
);
CREATE INDEX comment_threads_org_status_idx
 ON comment_threads(organization_id, status, last_message_at DESC);

CREATE TABLE comment_messages (
 id text PRIMARY KEY,
 thread_id text NOT NULL REFERENCES comment_threads(id),
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 external_message_id text NOT NULL,
 author_handle text NOT NULL DEFAULT 'anonymous',
 body_text text NOT NULL,
 message_url text,
 posted_at timestamptz NOT NULL DEFAULT now(),
 ingested_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(thread_id, external_message_id)
);

CREATE TABLE reply_drafts (
 id text PRIMARY KEY,
 thread_id text NOT NULL REFERENCES comment_threads(id),
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 task_id text REFERENCES agent_tasks(id),
 run_id text REFERENCES agent_task_runs(id),
 agent_id text REFERENCES agents(id),
 version integer NOT NULL CHECK(version >= 1),
 reply_markdown text NOT NULL,
 citation_refs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(citation_refs)='array'),
 escalated_no_basis boolean NOT NULL DEFAULT false,
 gate_id text REFERENCES agent_gates(id),
 status text NOT NULL DEFAULT 'pending_approval' CHECK(status IN ('pending_approval','approved','rejected','sent','superseded')),
 approved_by text REFERENCES users(id),
 approval_note text,
 approved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(thread_id, version)
);
CREATE INDEX reply_drafts_org_status_idx ON reply_drafts(organization_id, status, created_at DESC);

CREATE TABLE reply_receipts (
 id text PRIMARY KEY,
 draft_id text NOT NULL UNIQUE REFERENCES reply_drafts(id),
 thread_id text NOT NULL REFERENCES comment_threads(id),
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 delivery_mode text NOT NULL CHECK(delivery_mode IN ('manual_human','agent_assisted_after_approval')),
 external_reply_url text,
 external_reply_id text,
 vault_note_id text REFERENCES kb_notes(id),
 actor jsonb NOT NULL,
 note text NOT NULL DEFAULT '',
 sent_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- P6: Auto-Verification Closed Loop
-- ============================================================================
CREATE TABLE verification_policies (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 auto_trigger_on_verified_receipt boolean NOT NULL DEFAULT true,
 observation_window_hours integer NOT NULL DEFAULT 24 CHECK(observation_window_hours BETWEEN 0 AND 720),
 publish_automation_level text NOT NULL DEFAULT 'L0' CHECK(publish_automation_level IN ('L0','L1','L2')),
 updated_by jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX verification_policies_scope_idx
 ON verification_policies(organization_id, COALESCE(project_id, ''));

CREATE TABLE publication_verifications (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text NOT NULL REFERENCES projects(id),
 publication_order_id text NOT NULL UNIQUE REFERENCES publication_orders(id),
 publication_receipt_id text REFERENCES publication_receipts(id),
 article_id text NOT NULL REFERENCES optimization_articles(id),
 article_version integer NOT NULL,
 baseline_batch_id text NOT NULL REFERENCES experiment_batches(id),
 retest_batch_id text REFERENCES experiment_batches(id),
 url_domain_verified boolean NOT NULL DEFAULT false,
 content_match_verified boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'pending_window' CHECK(status IN ('pending_window','retesting','limited','completed','failed')),
 window_ends_at timestamptz NOT NULL,
 comparison_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
 non_causal_disclosure text NOT NULL DEFAULT '仅反映相同冻结采样配置下的配对观测变化，不构成文章发布导致模型推荐的因果证明。',
 triggered_by jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX publication_verifications_org_idx
 ON publication_verifications(organization_id, project_id, updated_at DESC);

-- ============================================================================
-- Immutability & Project Lifecycle Guards
-- ============================================================================
DO $$ DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['browser_captures','comment_messages','reply_receipts'] LOOP
  EXECUTE format('CREATE TRIGGER agent_history_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION geo_agent_history_immutable()', table_name);
 END LOOP;
 FOREACH table_name IN ARRAY ARRAY[
  'browser_capture_profiles','browser_captures',
  'comment_sources','comment_threads','comment_messages','reply_drafts','reply_receipts',
  'verification_policies','publication_verifications'
 ] LOOP
  EXECUTE format('CREATE TRIGGER geo_project_readonly BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION geo_guard_project_row()', table_name);
 END LOOP;
END $$;

-- ============================================================================
-- Permissions & Authorization Policies (P4–P6)
-- ============================================================================
INSERT INTO permissions(key,kind,group_label,label,parent_key,navigation_key,icon_key,position,built_in) VALUES
 ('agent_platform.browser.manage','action','多 Agent 平台','配置本地浏览器采样通道','page.agent_platform',NULL,NULL,117,true),
 ('agent_platform.comments.manage','action','多 Agent 平台','管理评论来源、批准回复与登记回执','page.agent_platform',NULL,NULL,118,true),
 ('agent_platform.verify.manage','action','多 Agent 平台','配置与触发发布后自动复测验证','page.agent_platform',NULL,NULL,119,true);

INSERT INTO authorization_policies(id,policy_key,kind,label,http_method,path_pattern,all_of,resource_type,resource_param,scope,built_in)
SELECT 'http:agent_platform_p4_p6:'||ordinal,method||' '||path,'http',label,method,path,requirements::jsonb,resource,param,scope,true
FROM (VALUES
 ('01','GET','/api/agent-platform/browser-captures/profiles','浏览器采样运行态与配置列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('02','POST','/api/agent-platform/browser-captures/profiles','保存浏览器采样配置','["page.agent_platform","agent_platform.browser.manage"]','organization',NULL,'organization'),
 ('03','GET','/api/agent-platform/browser-captures','独立口径浏览器采样记录列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('04','GET','/api/agent-platform/comments/sources','评论接入源列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('05','POST','/api/agent-platform/comments/sources','配置评论接入源','["page.agent_platform","agent_platform.comments.manage"]','organization',NULL,'organization'),
 ('06','GET','/api/agent-platform/comments/threads','评论讨论串与回复草稿列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('07','GET','/api/agent-platform/comments/threads/:threadId','评论讨论串详情','["page.agent_platform"]','comment_thread','threadId','organization'),
 ('08','POST','/api/agent-platform/comments/drafts/:draftId/approve','人工批准或拒绝评论回复草稿','["page.agent_platform","agent_platform.comments.manage"]','reply_draft','draftId','organization'),
 ('09','POST','/api/agent-platform/comments/drafts/:draftId/receipt','登记评论发送回执并沉淀知识库','["page.agent_platform","agent_platform.comments.manage"]','reply_draft','draftId','organization'),
 ('10','GET','/api/agent-platform/verifications','发布后自动验证与配对复测列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('11','POST','/api/agent-platform/verifications/policies','保存发布自动验证策略','["page.agent_platform","agent_platform.verify.manage"]','organization',NULL,'organization'),
 ('12','POST','/api/agent-platform/verifications/trigger','对已复核发布回执触发同配置复测验证','["page.agent_platform","agent_platform.verify.manage"]','organization',NULL,'organization')
) AS routes(ordinal,method,path,label,requirements,resource,param,scope);

INSERT INTO authorization_policies(id,policy_key,kind,label,all_of,resource_type,scope,built_in)
SELECT 'execution:'||key,key,'execution',label,jsonb_build_array(key),'organization','organization',true
FROM permissions WHERE key IN ('agent_platform.browser.manage','agent_platform.comments.manage','agent_platform.verify.manage');

INSERT INTO authorization_policies(id,policy_key,kind,label,all_of,resource_type,scope,built_in) VALUES
 ('tool:agent_platform.tool.browser_capture_status','agent_platform.tool.browser_capture_status','execution','MCP 工具：查询本机浏览器采样通道状态与配额','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.configure_browser_capture','agent_platform.tool.configure_browser_capture','execution','MCP 执行工具：配置本机浏览器采样连接参数','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.refresh_browser_runtime','agent_platform.tool.refresh_browser_runtime','execution','MCP 执行工具：上报本机浏览器运行态自检结果','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.submit_browser_capture','agent_platform.tool.submit_browser_capture','execution','MCP 执行工具：提交独立口径浏览器采样证据或 dry_run 预检','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.comment_sources_status','agent_platform.tool.comment_sources_status','execution','MCP 工具：查询评论接入源与待处理讨论串状态','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.configure_comment_source','agent_platform.tool.configure_comment_source','execution','MCP 执行工具：配置评论来源订阅参数','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.ingest_comment_message','agent_platform.tool.ingest_comment_message','execution','MCP 执行工具：只读同步外部读者评论并触发路由','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.submit_reply_draft','agent_platform.tool.submit_reply_draft','execution','MCP 执行工具：提交带已批引用的评论回复草稿并进入人工门禁','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.record_reply_receipt','agent_platform.tool.record_reply_receipt','execution','MCP 执行工具：登记经人工批准后的评论发送回执并沉淀问答','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.verification_status','agent_platform.tool.verification_status','execution','MCP 工具：查询待复测发布回执与自动验证进度','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.configure_verification_policy','agent_platform.tool.configure_verification_policy','execution','MCP 执行工具：配置发布后自动验证窗口与级别','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.trigger_publication_verification','agent_platform.tool.trigger_publication_verification','execution','MCP 执行工具：核验发布回执并触发同基线配置复测对比','["page.agent_platform"]','agent_task','organization',true);
