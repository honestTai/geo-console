-- 单工作区模式：移除开源版多租户管理与机构授权上限配置，保留基于客户项目的访问隔离。
DELETE FROM authorization_policies WHERE path_pattern LIKE '/api/organizations%';
DELETE FROM permission_routes WHERE path_pattern LIKE '/api/organizations%';
DELETE FROM role_permissions WHERE permission_key IN ('page.organizations', 'organization.manage');
DELETE FROM organization_permissions WHERE permission_key IN ('page.organizations', 'organization.manage');
DELETE FROM permissions WHERE key IN ('page.organizations', 'organization.manage');

UPDATE organizations
SET name = CASE WHEN name = '默认机构' THEN '默认工作区' ELSE name END,
    suspended_at = NULL,
    suspended_reason = NULL,
    authz_version = authz_version + 1,
    updated_at = now()
WHERE id = 'default';

INSERT INTO organization_permissions (organization_id, permission_key)
SELECT 'default', key
FROM permissions
WHERE system_only = false AND enabled = true
ON CONFLICT (organization_id, permission_key) DO NOTHING;

-- 同步三空间信息架构分组文案（客户工作台 / Agent 协作 / 系统管理）。
UPDATE permissions
SET group_label = 'Agent 协作',
    label = 'Agent 总控台'
WHERE key = 'page.agent_platform';

UPDATE permissions
SET group_label = '系统管理',
    label = '成员管理'
WHERE key = 'page.members';

UPDATE permissions
SET group_label = '系统管理'
WHERE key IN ('page.customers', 'page.knowledge', 'page.settings', 'page.audit_logs', 'page.service_logs', 'page.rbac');

UPDATE roles
SET name = '工作区管理员'
WHERE system_key = 'admin' AND name = '机构管理员';
