/**
 * 索引库 schema（计划中的 schema.sql 以 TS 常量形式内联，避免 Electron 打包时
 * 处理额外资源文件）。所有建表都是幂等的；schema 版本通过 PRAGMA user_version 管理。
 *
 * 事实来源仍然是 raws/ + wiki/，这里的每一行都必须能追溯到
 * document_id + version_id + block_id。
 */

export const KB_SCHEMA_VERSION = 4;

export const KB_SCHEMA_SQL = /* sql */ `
CREATE TABLE IF NOT EXISTS knowledge_base (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document (
  id TEXT PRIMARY KEY,
  knowledge_base_id TEXT NOT NULL,
  source_uri TEXT,
  source_path TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'wiki',
  title TEXT,
  current_version_id TEXT,
  source_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_document_kb_status ON document(knowledge_base_id, status);

CREATE TABLE IF NOT EXISTS document_asset (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  source_path TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'raw',
  authoritative INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE(document_id, source_path)
);

CREATE TABLE IF NOT EXISTS document_version (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  version_no INTEGER NOT NULL,
  source_hash TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  embedding_model TEXT,
  revision_label TEXT,
  published_at TEXT,
  effective_from TEXT,
  effective_to TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  supersedes_version_id TEXT,
  change_summary TEXT,
  approval_state TEXT DEFAULT 'confirmed',
  created_at TEXT NOT NULL,
  UNIQUE(document_id, version_no),
  UNIQUE(document_id, content_hash)
);
CREATE INDEX IF NOT EXISTS idx_version_document_status ON document_version(document_id, status);
CREATE INDEX IF NOT EXISTS idx_version_effective ON document_version(status, effective_from, effective_to);

CREATE TABLE IF NOT EXISTS content_block (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  parent_block_id TEXT,
  ordinal INTEGER NOT NULL,
  heading_path TEXT,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  source_locator TEXT,
  token_count INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(version_id, ordinal)
);
CREATE INDEX IF NOT EXISTS idx_block_version ON content_block(version_id, ordinal);
CREATE INDEX IF NOT EXISTS idx_block_document ON content_block(document_id);

-- 跨版本向量复用：同一内容哈希在同一个模型下只生成一次 embedding。
CREATE TABLE IF NOT EXISTS embedding_cache (
  model_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  embedding BLOB NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (model_id, content_hash)
);

CREATE TABLE IF NOT EXISTS embedding_model (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  dimension INTEGER NOT NULL,
  metric TEXT NOT NULL DEFAULT 'cosine',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS index_setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS index_job (
  id TEXT PRIMARY KEY,
  document_id TEXT,
  version_id TEXT,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_job_status ON index_job(status, created_at);

CREATE TABLE IF NOT EXISTS processing_error (
  id TEXT PRIMARY KEY,
  document_id TEXT,
  block_id TEXT,
  stage TEXT NOT NULL,
  error_message TEXT NOT NULL,
  retryable INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_relation (
  id TEXT PRIMARY KEY,
  from_version_id TEXT NOT NULL,
  to_version_id TEXT NOT NULL,
  relation_type TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(from_version_id, to_version_id, relation_type)
);

-- 人工决策：重复候选处理状态与版本确认结果。pending 表示等待用户确认。
CREATE TABLE IF NOT EXISTS document_decision (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  related_id TEXT,
  decision TEXT NOT NULL DEFAULT 'pending',
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(kind, subject_id, related_id)
);

CREATE VIRTUAL TABLE IF NOT EXISTS content_blocks_fts USING fts5(
  block_id UNINDEXED,
  document_id UNINDEXED,
  version_id UNINDEXED,
  title,
  heading_path,
  content,
  source_path,
  tags,
  search_text,
  tokenize = 'unicode61'
);
`;
