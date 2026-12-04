-- 单管理员 + 本地 MCP + 只读 Dashboard 模式：
-- 1. 彻底移除 RBAC 角色/权限管理与多成员管理路由、策略及菜单项；保留单工作区管理员与按客户 project_id 严格数据隔离。
-- 2. 补充 P4–P5 本地 MCP 直连策略与 MCP 接入状态查询策略，使本地 Agent 通过 stdio MCP 可全链路配置与写入（高风险审批仍由用户在 Dashboard 人工裁决）。

DELETE FROM authorization_policies
WHERE path_pattern LIKE '/api/rbac%'
   OR path_pattern LIKE '/api/users%';

DELETE FROM permission_routes
WHERE path_pattern LIKE '/api/rbac%'
   OR path_pattern LIKE '/api/users%';

DELETE FROM role_permissions
WHERE permission_key IN ('page.rbac', 'rbac.manage', 'page.members', 'members.manage');

DELETE FROM organization_permissions
WHERE permission_key IN ('page.rbac', 'rbac.manage', 'page.members', 'members.manage');

DELETE FROM permissions
WHERE key IN ('page.rbac', 'rbac.manage', 'page.members', 'members.manage');

-- 停用历史非管理员账号（若从旧版本升级），保证单管理员模式一致性。
UPDATE users
SET disabled_at = COALESCE(disabled_at, now()),
    updated_at = now()
WHERE is_super_admin = false AND role <> 'admin' AND disabled_at IS NULL;

-- 为本地 MCP 直连补充 P4–P5 写入策略及接入信息只读策略。
INSERT INTO authorization_policies
  (id, policy_key, kind, label, http_method, path_pattern, any_of, all_of, resource_type, resource_param, scope, owner_only, system_only, allow_suspended, enabled, built_in)
VALUES
  (
    'policy-http-mcp-info',
    'http.mcp.info',
    'http',
    '查询本地 MCP 接入状态与摘要',
    'GET',
    '/api/mcp/info',
    '["page.overview","page.settings","page.agent_platform"]'::jsonb,
    '[]'::jsonb,
    'organization',
    NULL,
    'organization',
    false,
    false,
    false,
    true,
    true
  ),
  (
    'policy-http-browser-profile-runtime',
    'http.agent_platform.browser_profiles.runtime',
    'http',
    '上报本地浏览器采样通道运行态',
    'POST',
    '/api/agent-platform/browser-captures/profiles/:profileId/runtime',
    '["agent_platform.browser.manage"]'::jsonb,
    '[]'::jsonb,
    'organization',
    NULL,
    'organization',
    false,
    false,
    false,
    true,
    true
  ),
  (
    'policy-http-browser-captures-submit',
    'http.agent_platform.browser_captures.submit',
    'http',
    '提交独立口径浏览器采样证据',
    'POST',
    '/api/agent-platform/browser-captures',
    '["agent_platform.browser.manage"]'::jsonb,
    '[]'::jsonb,
    'organization',
    NULL,
    'organization',
    false,
    false,
    false,
    true,
    true
  ),
  (
    'policy-http-comments-ingest',
    'http.agent_platform.comments.ingest',
    'http',
    '同步外部读者评论消息',
    'POST',
    '/api/agent-platform/comments/ingest',
    '["agent_platform.comments.manage"]'::jsonb,
    '[]'::jsonb,
    'organization',
    NULL,
    'organization',
    false,
    false,
    false,
    true,
    true
  ),
  (
    'policy-http-comments-draft-submit',
    'http.agent_platform.comments.drafts.submit',
    'http',
    '提交评论回复草稿待人工审批',
    'POST',
    '/api/agent-platform/comments/threads/:threadId/drafts',
    '["agent_platform.comments.manage"]'::jsonb,
    '[]'::jsonb,
    'comment_thread',
    'threadId',
    'project',
    false,
    false,
    false,
    true,
    true
  )
ON CONFLICT (policy_key) DO NOTHING;

UPDATE organizations
SET authz_version = authz_version + 1,
    updated_at = now()
WHERE id = 'default';
