-- 纯 MCP 零 Key 优先 + 本地浏览器子智能体正式批次链路（agent_browser）+ 跨客户平台并发租约：
-- 1. 新增 browser_platform_policies 表，按 AI 网页平台全局控制跨客户并行并发数、最小请求间隔与日上限，防止多客户并行触发风控。
-- 2. 新增零 Key MCP 路由授权策略（浏览器批任务领取/释放、批次浏览器证据回写、外部语义判定回写、Agent 结构化草稿提交、浏览器官网审计回写）。

CREATE TABLE IF NOT EXISTS browser_platform_policies (
  platform text PRIMARY KEY,
  max_concurrency integer NOT NULL DEFAULT 1 CHECK (max_concurrency BETWEEN 1 AND 5),
  min_interval_seconds integer NOT NULL DEFAULT 10 CHECK (min_interval_seconds BETWEEN 0 AND 600),
  daily_cap integer NOT NULL DEFAULT 200 CHECK (daily_cap BETWEEN 1 AND 5000),
  last_dispatched_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO browser_platform_policies (platform, max_concurrency, min_interval_seconds, daily_cap)
VALUES
  ('deepseek_web', 1, 10, 200),
  ('kimi_web', 1, 10, 200),
  ('doubao_web', 1, 10, 200),
  ('qwen_web', 1, 10, 200),
  ('yuanbao_web', 1, 10, 200),
  ('chatgpt_web', 1, 10, 200),
  ('perplexity_web', 1, 10, 200),
  ('claude_web', 1, 10, 200),
  ('gemini_web', 1, 10, 200)
ON CONFLICT (platform) DO NOTHING;

INSERT INTO authorization_policies
  (id, policy_key, kind, label, http_method, path_pattern, any_of, all_of, resource_type, resource_param, scope, owner_only, system_only, allow_suspended, enabled, built_in)
VALUES
  (
    'policy-http-browser-batches-platforms-get',
    'http.agent_platform.browser_batches.platforms',
    'http',
    '查询各 AI 网页平台并发与速率策略',
    'GET',
    '/api/agent-platform/browser-batches/platforms',
    '["page.agent_platform","page.monitor"]'::jsonb,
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
    'policy-http-browser-batches-platforms-put',
    'http.agent_platform.browser_batches.platform_update',
    'http',
    '配置指定 AI 网页平台的全局并发、间隔与日上限',
    'PUT',
    '/api/agent-platform/browser-batches/platforms/:platform',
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
    'policy-http-browser-batches-claim',
    'http.agent_platform.browser_batches.claim',
    'http',
    '按平台并发租约领取待采集的浏览器批次样本',
    'POST',
    '/api/agent-platform/browser-batches/claim',
    '["agent_platform.browser.manage","agent.run"]'::jsonb,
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
    'policy-http-browser-batches-release',
    'http.agent_platform.browser_batches.release',
    'http',
    '释放未完成的浏览器批次采样租约',
    'POST',
    '/api/agent-platform/browser-batches/release',
    '["agent_platform.browser.manage","agent.run"]'::jsonb,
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
    'policy-http-batch-browser-captures-submit',
    'http.batches.browser_captures.submit',
    'http',
    '向正式批次写入不可变浏览器采样证据',
    'POST',
    '/api/batches/:batchId/browser-captures',
    '["agent_platform.browser.manage","agent.run"]'::jsonb,
    '[]'::jsonb,
    'batch',
    'batchId',
    'project',
    false,
    false,
    false,
    true,
    true
  ),
  (
    'policy-http-batch-semantic-submit',
    'http.batches.semantic_observations.submit',
    'http',
    '提交本地 MCP Agent 结构化原子语义判定并计算 V2 指标',
    'POST',
    '/api/batches/:batchId/semantic-observations',
    '["agent.run"]'::jsonb,
    '[]'::jsonb,
    'batch',
    'batchId',
    'project',
    false,
    false,
    false,
    true,
    true
  ),
  (
    'policy-http-project-agent-draft-submit',
    'http.projects.agent_runs.submit_draft',
    'http',
    '由本地 MCP Agent 提交待人工审批的结构化业务草稿',
    'POST',
    '/api/projects/:projectId/agent-runs/submit-draft',
    '["agent.run"]'::jsonb,
    '[]'::jsonb,
    'project',
    'projectId',
    'project',
    false,
    false,
    false,
    true,
    true
  ),
  (
    'policy-http-project-audit-agent-submit',
    'http.projects.audit.agent_submit',
    'http',
    '提交浏览器子智能体观测到的官网 GEO 审计证据',
    'POST',
    '/api/projects/:projectId/audit/agent-submit',
    '["audit.run","agent.run"]'::jsonb,
    '[]'::jsonb,
    'project',
    'projectId',
    'project',
    false,
    false,
    false,
    true,
    true
  )
ON CONFLICT (id) DO NOTHING;
