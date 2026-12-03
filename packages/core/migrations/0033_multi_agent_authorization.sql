-- Multi-agent platform authorization catalog and policies (design: docs/multi-agent-platform-design.md, slice P1b).
-- New capabilities require explicit organization and role grants; existing revoked permissions are not restored.

INSERT INTO permissions(key,kind,group_label,label,parent_key,navigation_key,icon_key,position,built_in) VALUES
 ('page.agent_platform','page','机构管理','Agent 总控台',NULL,'agentPlatform','sparkles',106,true),
 ('agent_platform.agents.register','action','多 Agent 平台','注册 Agent','page.agent_platform',NULL,NULL,107,true),
 ('agent_platform.agents.approve','action','多 Agent 平台','批准或停用 Agent 与主控设置','page.agent_platform',NULL,NULL,108,true),
 ('agent_platform.runners.manage','action','多 Agent 平台','管理本地 Runner 令牌','page.agent_platform',NULL,NULL,109,true),
 ('agent_platform.rules.manage','action','多 Agent 平台','维护事件路由规则','page.agent_platform',NULL,NULL,110,true),
 ('agent_platform.events.ingest','action','多 Agent 平台','投递平台事件','page.agent_platform',NULL,NULL,111,true);

INSERT INTO authorization_policies(id,policy_key,kind,label,http_method,path_pattern,all_of,resource_type,resource_param,scope,built_in)
SELECT 'http:agent_platform:'||ordinal,method||' '||path,'http',label,method,path,requirements::jsonb,resource,param,scope,true
FROM (VALUES
 ('01','GET','/api/agent-platform/overview','Agent 平台概览','["page.agent_platform"]','organization',NULL,'organization'),
 ('02','GET','/api/agent-platform/agents','Agent 注册列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('03','POST','/api/agent-platform/agents','注册新 Agent','["page.agent_platform","agent_platform.agents.register"]','organization',NULL,'organization'),
 ('04','GET','/api/agent-platform/agents/:agentId','Agent 详情与版本历史','["page.agent_platform"]','platform_agent','agentId','organization'),
 ('05','POST','/api/agent-platform/agents/:agentId/approve','人工批准 Agent','["page.agent_platform","agent_platform.agents.approve"]','platform_agent','agentId','organization'),
 ('06','POST','/api/agent-platform/agents/:agentId/disable','停用 Agent','["page.agent_platform","agent_platform.agents.approve"]','platform_agent','agentId','organization'),
 ('07','PUT','/api/agent-platform/master-agent','配置机构主控 Agent','["page.agent_platform","agent_platform.agents.approve"]','organization',NULL,'organization'),
 ('08','GET','/api/agent-platform/runners','本地 Runner 列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('09','POST','/api/agent-platform/runners','创建本地 Runner 令牌','["page.agent_platform","agent_platform.runners.manage"]','organization',NULL,'organization'),
 ('10','POST','/api/agent-platform/runners/:runnerId/revoke','撤销本地 Runner 令牌','["page.agent_platform","agent_platform.runners.manage"]','agent_runner','runnerId','organization'),
 ('11','GET','/api/agent-platform/rules','事件路由规则列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('12','POST','/api/agent-platform/rules','新增路由规则版本','["page.agent_platform","agent_platform.rules.manage"]','organization',NULL,'organization'),
 ('13','GET','/api/agent-platform/events','平台事件列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('14','POST','/api/agent-platform/events','投递平台事件','["page.agent_platform","agent_platform.events.ingest"]','organization',NULL,'organization'),
 ('15','POST','/api/projects/:projectId/agent-events','投递客户项目事件','["page.agent_platform","agent_platform.events.ingest"]','project','projectId','project'),
 ('16','GET','/api/agent-platform/tasks','Agent 任务列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('17','GET','/api/agent-platform/tasks/:taskId','Agent 任务详情与运行记录','["page.agent_platform"]','agent_task','taskId','organization')
) AS routes(ordinal,method,path,label,requirements,resource,param,scope);

INSERT INTO authorization_policies(id,policy_key,kind,label,all_of,resource_type,scope,built_in)
SELECT 'execution:'||key,key,'execution',label,jsonb_build_array(key),'organization','organization',true
FROM permissions WHERE key IN (
 'agent_platform.agents.register',
 'agent_platform.agents.approve',
 'agent_platform.runners.manage',
 'agent_platform.rules.manage',
 'agent_platform.events.ingest'
);

-- Controlled MCP gateway tool policy (P1 placeholder: read-only task context; unregistered tools are denied by default).
INSERT INTO authorization_policies(id,policy_key,kind,label,all_of,resource_type,scope,built_in)
VALUES ('tool:agent_platform.tool.read_task_context','agent_platform.tool.read_task_context','execution','MCP 占位工具：读取当前任务上下文','["page.agent_platform"]','agent_task','organization',true);
