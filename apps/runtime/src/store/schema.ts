import {
  OPERATION_RECEIPTS_SCHEMA,
  CHECKPOINT_INVALIDATION_SCHEMA,
} from './migrations/runtime-reliability.js'
import { DEVELOPER_SCHEMA } from './migrations/developer.js'
import { WORKFLOW_AUTHORING_SCHEMA } from './migrations/workflow-authoring.js'
import {
  WORKFLOW_SCHEMA,
  WORKFLOW_EXECUTION_SCHEMA,
  WORKFLOW_RESULT_SCHEMA,
} from './migrations/workflows.js'
import { BROWSER_DATA_SCHEMA } from './migrations/browser-data.js'
// 存储结构定义：schema DDL 与当前版本号（版本迁移逻辑见 migrations.ts）。

export const SCHEMA = `
${WORKFLOW_AUTHORING_SCHEMA}
${WORKFLOW_SCHEMA}
${WORKFLOW_EXECUTION_SCHEMA}
${WORKFLOW_RESULT_SCHEMA}
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  folder_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  git_branch TEXT,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  execution_mode TEXT NOT NULL DEFAULT 'execute',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  parts_json TEXT NOT NULL DEFAULT '[]',
  reasoning TEXT NOT NULL DEFAULT '',
  provider_continuation_json TEXT,
  request_attempts_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_history
  ON messages(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_turn_anchors
  ON messages(session_id, created_at) WHERE role = 'user' AND status <> 'superseded';
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  provider_id TEXT,
  model TEXT,
  started_at TEXT,
  completed_at TEXT,
  error_code TEXT,
  retry_of_run_id TEXT,
  superseded_by_run_id TEXT,
  agent_id TEXT,
  parent_run_id TEXT,
  delegation_id TEXT,
  skill_id TEXT,
  agent_template_id TEXT,
  usage_json TEXT,
  performance_json TEXT,
  media_options_json TEXT,
  media_job_json TEXT,
  plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  plan_step_id TEXT REFERENCES plan_steps(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS turn_executions (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  phase TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  model_request_json TEXT,
  assistant_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  tool_batch_json TEXT,
  pending_interaction_id TEXT,
  pending_approval_id TEXT,
  continuation_reason TEXT,
  runtime_state_json TEXT,
  checkpoint_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_turn_executions_run_attempt
  ON turn_executions(run_id, attempt);
CREATE INDEX IF NOT EXISTS idx_turn_executions_active
  ON turn_executions(run_id, completed_at);
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE TABLE IF NOT EXISTS plan_documents (
  plan_id TEXT PRIMARY KEY REFERENCES plans(id) ON DELETE CASCADE,
  document_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS plan_steps (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plans_session ON plans(session_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_plans_one_active_session ON plans(session_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_plan_steps_plan ON plan_steps(plan_id, created_at);
CREATE TABLE IF NOT EXISTS run_events (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  attempt INTEGER,
  max_retries INTEGER,
  reason TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_run_events_session ON run_events(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, created_at);
CREATE TABLE IF NOT EXISTS tool_calls (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  args_json TEXT NOT NULL,
  result_json TEXT,
  status TEXT NOT NULL,
  error_code TEXT,
  approval_grant_id TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  timing_json TEXT
);
CREATE TABLE IF NOT EXISTS user_interactions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  tool_call_id TEXT NOT NULL UNIQUE REFERENCES tool_calls(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  questions_json TEXT NOT NULL,
  answers_json TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_user_interactions_pending
  ON user_interactions(status, created_at);
CREATE TABLE IF NOT EXISTS provider_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  models TEXT NOT NULL,
  capabilities TEXT NOT NULL DEFAULT '["chat"]',
  secret_ref TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  endpoint_mode TEXT NOT NULL DEFAULT 'base',
  api_format TEXT NOT NULL DEFAULT 'openai-chat',
  headers_json TEXT NOT NULL DEFAULT '[]',
  temperature REAL,
  max_tokens INTEGER,
  context_window INTEGER,
  context_budget INTEGER,
  reasoning_effort TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS provider_models (
  routing_json TEXT,
  provider_id TEXT NOT NULL REFERENCES provider_profiles(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  temperature REAL,
  max_tokens INTEGER,
  context_window INTEGER,
  context_budget INTEGER,
  reasoning_effort TEXT,
  reasoning_options_json TEXT NOT NULL DEFAULT '[{"label":"低","value":"low"},{"label":"中","value":"medium"},{"label":"高","value":"high"}]',
  reasoning_effort_supported INTEGER NOT NULL DEFAULT 0,
  reasoning_mode TEXT NOT NULL DEFAULT 'manual',
  thinking_supported INTEGER,
  reasoning_capabilities_json TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (provider_id, model)
);
CREATE INDEX IF NOT EXISTS idx_provider_models_provider
  ON provider_models(provider_id, updated_at DESC);
-- MCP server 配置与最后运行状态(工具清单在运行时内存)。
CREATE TABLE IF NOT EXISTS mcp_servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  command TEXT NOT NULL,
  args_json TEXT NOT NULL DEFAULT '[]',
  env_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'disabled',
  tool_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL
);
-- Plugin Foundation：首批只加载纯声明式 skill，provider/tool 为契约预留。
CREATE TABLE IF NOT EXISTS plugins (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  version TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  source TEXT NOT NULL,
  source_ref TEXT,
  scope TEXT NOT NULL DEFAULT 'global',
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  install_path TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  compat_json TEXT,
  manifest_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Agent 运行时全局设置(单行 JSON,id 恒为 1)。
CREATE TABLE IF NOT EXISTS agent_settings (
  id INTEGER PRIMARY KEY,
  settings_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- B1 低敏浏览器偏好(单行 JSON,id 恒为 1)，不保存凭据或网站数据。
${BROWSER_DATA_SCHEMA}
CREATE TABLE IF NOT EXISTS browser_settings (
  id INTEGER PRIMARY KEY,
  settings_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Phase 1B：每项目一份 Workspace 索引快照；项目删除级联清掉。
CREATE TABLE IF NOT EXISTS workspace_index (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  version INTEGER NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  stale_at TEXT,
  file_count INTEGER NOT NULL DEFAULT 0,
  dir_count INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  ext_stats_json TEXT NOT NULL DEFAULT '[]',
  truncated INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
-- Phase 1B：Asset 元数据与引用(内容在数据目录 assets/<projectId>/,
-- 按项目隔离);run_id 产出来源,node_run_id 多 Agent 阶段预留。
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  system_prompt TEXT NOT NULL,
  policy_json TEXT NOT NULL DEFAULT '{"version":1,"permissionCeiling":"workspace-read","allowedTools":["get_current_time","web.fetch","skill.use","file.read","file.list","file.glob","file.grep"],"canDelegate":true}',
  source TEXT NOT NULL DEFAULT 'builtin',
  builtin INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS delegations (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  parent_run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  root_run_id TEXT,
  parent_agent_id TEXT,
  agent_id TEXT NOT NULL,
  task TEXT NOT NULL,
  status TEXT NOT NULL,
  child_run_id TEXT,
  child_session_id TEXT,
  execution_json TEXT,
  instance_json TEXT,
  result TEXT,
  result_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_delegations_session ON delegations(session_id, created_at);
CREATE TABLE IF NOT EXISTS mutation_receipts (
  id TEXT PRIMARY KEY,
  root_run_id TEXT NOT NULL,
  workflow_run_id TEXT,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  delegation_id TEXT REFERENCES delegations(id) ON DELETE SET NULL,
  agent_instance_id TEXT,
  tool_call_id TEXT NOT NULL UNIQUE REFERENCES tool_calls(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  changed_files_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mutation_receipts_root ON mutation_receipts(root_run_id, created_at);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  run_id TEXT,
  node_run_id TEXT,
  file_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  hash TEXT NOT NULL,
  uri TEXT NOT NULL,
  created_by TEXT NOT NULL,
  preview_status TEXT NOT NULL DEFAULT 'ready',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS context_checkpoints (
  session_id TEXT PRIMARY KEY
    REFERENCES sessions(id) ON DELETE CASCADE,
  through_message_id TEXT
    REFERENCES messages(id) ON DELETE SET NULL,
  source_hash TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  token_estimate INTEGER NOT NULL,
  model TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tool_calls_message ON tool_calls(message_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tool_calls_run ON tool_calls(run_id, created_at);
CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, created_at);
${OPERATION_RECEIPTS_SCHEMA}
${CHECKPOINT_INVALIDATION_SCHEMA}
${DEVELOPER_SCHEMA}
`

/** 当前 schema 版本；递增时必须在 runMigrations 中补充对应升级路径。 */
export const LATEST_SCHEMA_VERSION = 57
