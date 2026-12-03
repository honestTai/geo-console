-- Multi-agent platform P2: Missions, Gates, Decision Records, Run Budgets, Idempotent Tool Calls & MCP Gateway Policies
-- (design: docs/multi-agent-platform-design.md, slice P2).
-- Additive only: no existing evidence row or object is modified.

CREATE TABLE missions (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 title text NOT NULL,
 command_text text NOT NULL,
 status text NOT NULL DEFAULT 'planning' CHECK(status IN ('planning','awaiting_confirmation','running','completed','cancelled')),
 current_version integer NOT NULL DEFAULT 0 CHECK(current_version >= 0),
 confirmed_version integer,
 created_by text REFERENCES users(id),
 confirmed_by text REFERENCES users(id),
 confirmed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX missions_org_status_idx ON missions(organization_id, status, created_at DESC);

CREATE TABLE mission_versions (
 id text PRIMARY KEY,
 mission_id text NOT NULL REFERENCES missions(id),
 version integer NOT NULL CHECK(version >= 1),
 plan jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(plan)='array'),
 budget jsonb NOT NULL DEFAULT '{}'::jsonb,
 proposed_by jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(mission_id, version)
);

CREATE TABLE agent_gates (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 mission_id text REFERENCES missions(id),
 task_id text REFERENCES agent_tasks(id),
 run_id text REFERENCES agent_task_runs(id),
 requested_by_agent_id text REFERENCES agents(id),
 category text NOT NULL CHECK(category IN ('external_publish','budget_exceeded','data_export_or_delete','permission_or_secret','routing_or_gate_rule','public_knowledge')),
 title text NOT NULL,
 summary text NOT NULL DEFAULT '',
 payload jsonb NOT NULL DEFAULT '{}'::jsonb,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 decided_by text REFERENCES users(id),
 decision_note text,
 decided_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_gates_org_status_idx ON agent_gates(organization_id, status, created_at DESC);

CREATE TABLE decision_records (
 id text PRIMARY KEY,
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 gate_id text REFERENCES agent_gates(id),
 category text NOT NULL,
 decision text NOT NULL CHECK(decision IN ('approved','rejected')),
 note text NOT NULL DEFAULT '',
 context jsonb NOT NULL DEFAULT '{}'::jsonb,
 decided_by text REFERENCES users(id),
 decided_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX decision_records_org_idx ON decision_records(organization_id, decided_at DESC);

ALTER TABLE agent_tasks ADD COLUMN mission_id text REFERENCES missions(id);
ALTER TABLE agent_tasks ADD COLUMN parent_task_id text REFERENCES agent_tasks(id);
ALTER TABLE agent_tasks ADD COLUMN budget jsonb NOT NULL DEFAULT '{"maxWallClockSeconds":300,"maxToolCalls":16,"maxOutputBytes":262144,"maxCostMicros":null}'::jsonb;
ALTER TABLE agent_tasks ADD COLUMN allowed_domains jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(allowed_domains)='array');
CREATE INDEX agent_tasks_mission_idx ON agent_tasks(mission_id) WHERE mission_id IS NOT NULL;

ALTER TABLE agent_task_runs ADD COLUMN tool_calls_count integer NOT NULL DEFAULT 0 CHECK(tool_calls_count >= 0);
ALTER TABLE agent_task_runs ADD COLUMN isolation_info jsonb;

CREATE TABLE agent_task_tool_calls (
 run_id text NOT NULL REFERENCES agent_task_runs(id),
 tool_call_id text NOT NULL,
 task_id text NOT NULL REFERENCES agent_tasks(id),
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 tool_name text NOT NULL,
 args_hash text NOT NULL,
 status text NOT NULL CHECK(status IN ('complete','denied')),
 response jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(run_id, tool_call_id)
);
CREATE INDEX agent_task_tool_calls_task_idx ON agent_task_tool_calls(task_id, created_at ASC);

CREATE TABLE agent_task_artifacts (
 id text PRIMARY KEY,
 task_id text NOT NULL REFERENCES agent_tasks(id),
 run_id text NOT NULL REFERENCES agent_task_runs(id),
 organization_id text NOT NULL REFERENCES organizations(id),
 project_id text REFERENCES projects(id),
 agent_id text REFERENCES agents(id),
 kind text NOT NULL CHECK(kind IN ('article_draft','verification_summary','reply_draft','kb_proposal','capture_summary','task_note')),
 title text NOT NULL,
 content jsonb NOT NULL,
 citation_refs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(citation_refs)='array'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_task_artifacts_task_idx ON agent_task_artifacts(task_id, created_at ASC);

DO $$ DECLARE table_name text;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['mission_versions','decision_records','agent_task_tool_calls','agent_task_artifacts'] LOOP
  EXECUTE format('CREATE TRIGGER agent_history_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION geo_agent_history_immutable()', table_name);
 END LOOP;
 FOREACH table_name IN ARRAY ARRAY['missions','agent_gates','decision_records','agent_task_tool_calls','agent_task_artifacts'] LOOP
  EXECUTE format('CREATE TRIGGER geo_project_readonly BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION geo_guard_project_row()', table_name);
 END LOOP;
 EXECUTE format(
  'CREATE TRIGGER geo_project_readonly BEFORE INSERT OR UPDATE OR DELETE ON mission_versions FOR EACH ROW EXECUTE FUNCTION geo_guard_project_row(%L)',
  'SELECT project_id FROM missions WHERE id=$1->>''mission_id'''
 );
END $$;

INSERT INTO permissions(key,kind,group_label,label,parent_key,navigation_key,icon_key,position,built_in) VALUES
 ('agent_platform.missions.manage','action','多 Agent 平台','发起与确认总控 Mission','page.agent_platform',NULL,NULL,112,true),
 ('agent_platform.gates.decide','action','多 Agent 平台','审批业务门禁与决策记录','page.agent_platform',NULL,NULL,113,true);

INSERT INTO authorization_policies(id,policy_key,kind,label,http_method,path_pattern,all_of,resource_type,resource_param,scope,built_in)
SELECT 'http:agent_platform_p2:'||ordinal,method||' '||path,'http',label,method,path,requirements::jsonb,resource,param,scope,true
FROM (VALUES
 ('01','GET','/api/agent-platform/missions','总控 Mission 列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('02','POST','/api/agent-platform/missions','下发总控 Mission','["page.agent_platform","agent_platform.missions.manage"]','organization',NULL,'organization'),
 ('03','GET','/api/agent-platform/missions/:missionId','总控 Mission 详情与计划版本','["page.agent_platform"]','agent_mission','missionId','organization'),
 ('04','POST','/api/agent-platform/missions/:missionId/confirm','人工确认 Mission 计划版本','["page.agent_platform","agent_platform.missions.manage"]','agent_mission','missionId','organization'),
 ('05','GET','/api/agent-platform/gates','业务门禁待办列表','["page.agent_platform"]','organization',NULL,'organization'),
 ('06','POST','/api/agent-platform/gates/:gateId/decide','人工裁决业务门禁','["page.agent_platform","agent_platform.gates.decide"]','agent_gate','gateId','organization'),
 ('07','GET','/api/agent-platform/decisions','已决记录列表','["page.agent_platform"]','organization',NULL,'organization')
) AS routes(ordinal,method,path,label,requirements,resource,param,scope);

INSERT INTO authorization_policies(id,policy_key,kind,label,all_of,resource_type,scope,built_in)
SELECT 'execution:'||key,key,'execution',label,jsonb_build_array(key),'organization','organization',true
FROM permissions WHERE key IN ('agent_platform.missions.manage','agent_platform.gates.decide');

INSERT INTO authorization_policies(id,policy_key,kind,label,all_of,resource_type,scope,built_in) VALUES
 ('tool:agent_platform.tool.read_knowledge','agent_platform.tool.read_knowledge','execution','MCP 工具：只读查询已批准知识资料','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.request_gate','agent_platform.tool.request_gate','execution','MCP 工具：发起人工门禁待办','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.plan_mission','agent_platform.tool.plan_mission','execution','MCP 主控工具：提交 Mission 计划与预算版本','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.delegate_task','agent_platform.tool.delegate_task','execution','MCP 主控工具：按能力委派子任务','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.read_task_result','agent_platform.tool.read_task_result','execution','MCP 主控工具：读取子任务结果','["page.agent_platform"]','agent_task','organization',true),
 ('tool:agent_platform.tool.submit_task_artifact','agent_platform.tool.submit_task_artifact','execution','MCP 执行工具：提交任务草稿产出','["page.agent_platform"]','agent_task','organization',true);
