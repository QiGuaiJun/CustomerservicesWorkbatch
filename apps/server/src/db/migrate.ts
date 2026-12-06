import { db } from "./client";

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS agent (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'agent',
  status        TEXT NOT NULL DEFAULT 'active',
  password_hash TEXT,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS qa (
  id          TEXT PRIMARY KEY,
  question    TEXT NOT NULL,
  similar     TEXT NOT NULL DEFAULT '[]',
  answer      TEXT NOT NULL,
  category    TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft',
  caution     TEXT,
  is_medical  INTEGER NOT NULL DEFAULT 0,
  used_count  INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  sync_state  TEXT NOT NULL DEFAULT 'dirty'
);
CREATE INDEX IF NOT EXISTS idx_qa_status ON qa(status);
CREATE INDEX IF NOT EXISTS idx_qa_category ON qa(category);

CREATE TABLE IF NOT EXISTS consultation (
  no                      TEXT PRIMARY KEY,
  question                TEXT NOT NULL,
  channel                 TEXT NOT NULL,
  customer_label          TEXT,
  customer_contact_masked TEXT,
  agent_id                TEXT NOT NULL,
  matched_qa_ids          TEXT NOT NULL DEFAULT '[]',
  adopted_answer          TEXT,
  resolution_status       TEXT NOT NULL DEFAULT 'pending',
  resolved_at             TEXT,
  resolution_note         TEXT,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  sync_state              TEXT NOT NULL DEFAULT 'dirty'
);
CREATE INDEX IF NOT EXISTS idx_consult_created ON consultation(created_at);
CREATE INDEX IF NOT EXISTS idx_consult_status ON consultation(resolution_status);

CREATE TABLE IF NOT EXISTS qa_match (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  consultation_no TEXT,
  qa_id           TEXT NOT NULL,
  query_text      TEXT NOT NULL,
  score           REAL NOT NULL,
  matched_on      TEXT NOT NULL,
  adopted         INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_match_qa ON qa_match(qa_id);

CREATE TABLE IF NOT EXISTS sequence (
  prefix  TEXT NOT NULL,
  date    TEXT NOT NULL,
  last_no INTEGER NOT NULL,
  PRIMARY KEY (prefix, date)
);

CREATE TABLE IF NOT EXISTS review_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  biz_type    TEXT NOT NULL,
  biz_no      TEXT NOT NULL,
  action      TEXT NOT NULL,
  reason      TEXT,
  operator    TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_biz ON review_log(biz_no);

CREATE TABLE IF NOT EXISTS outbox (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  biz_no     TEXT NOT NULL,
  op         TEXT NOT NULL,
  state      TEXT NOT NULL DEFAULT 'pending',
  retry      INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL
);
`;

export function migrate(): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };

  if (row.user_version < 1) {
    db.exec(SCHEMA_V1);
    db.exec("PRAGMA user_version = 1");
  }

  /**
   * v2：同步模型由双向回写改为单向导出（见 docs/adr/adr-001-single-direction-export.md）。
   * outbox 增加 exported_at；旧的 acked 状态与 synced 标记统一归入 exported。
   */
  if (row.user_version < 2) {
    db.exec("ALTER TABLE outbox ADD COLUMN exported_at TEXT");
    db.exec("UPDATE outbox SET state = 'exported' WHERE state = 'acked'");
    db.exec("UPDATE qa SET sync_state = 'exported' WHERE sync_state = 'synced'");
    db.exec("UPDATE consultation SET sync_state = 'exported' WHERE sync_state = 'synced'");
    db.exec("PRAGMA user_version = 2");
  }

  /** v3：服务端会话表，配合 HttpOnly Cookie 使用 */
  if (row.user_version < 3) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS session (
        id         TEXT PRIMARY KEY,
        agent_id   TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_session_expires ON session(expires_at);
    `);
    db.exec("PRAGMA user_version = 3");
  }

  /** v4：多模型配置。api_key 加密存储，接口永不回传明文 */
  if (row.user_version < 4) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS model_config (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        provider    TEXT NOT NULL DEFAULT 'openai-compatible',
        base_url    TEXT NOT NULL,
        model       TEXT NOT NULL,
        api_key_enc TEXT,
        purpose     TEXT NOT NULL DEFAULT 'generate',
        temperature REAL NOT NULL DEFAULT 0.2,
        enabled     INTEGER NOT NULL DEFAULT 1,
        is_default  INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_model_purpose ON model_config(purpose, is_default);
    `);
    db.exec("PRAGMA user_version = 4");
  }

  /**
   * v5：向量索引。
   * 每个 QA 的「标准问题」与「每条相似问法」各存一条向量，指向同一 QA，
   * 检索时按 QA 取最高分——这是提升同义表达召回的主要手段。
   */
  if (row.user_version < 5) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS qa_vector (
        qa_id       TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        chunk_text  TEXT NOT NULL,
        dim         INTEGER NOT NULL,
        vector      BLOB NOT NULL,
        model       TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        PRIMARY KEY (qa_id, chunk_index)
      );
      CREATE INDEX IF NOT EXISTS idx_vector_model ON qa_vector(model);
    `);
    db.exec("PRAGMA user_version = 5");
  }

  /**
   * v6：M1 补齐项。
   * - consultation.deleted_at：C10 软删除，保留审计痕迹，列表与统计一律排除
   * - answer_feedback：G11 答案反馈，进知识盲区池（不准确/已过期/建议修改）
   * - ai_call_log：G13 调用留痕，记录模型、Token、耗时，便于成本核算与排障
   */
  if (row.user_version < 6) {
    const cols = db.prepare("PRAGMA table_info(consultation)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "deleted_at")) {
      db.exec("ALTER TABLE consultation ADD COLUMN deleted_at TEXT");
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_consult_deleted ON consultation(deleted_at);

      CREATE TABLE IF NOT EXISTS answer_feedback (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        type            TEXT NOT NULL,
        query_text      TEXT NOT NULL,
        answer_text     TEXT,
        answer_mode     TEXT,
        qa_id           TEXT,
        consultation_no TEXT,
        note            TEXT,
        operator        TEXT NOT NULL,
        handled         INTEGER NOT NULL DEFAULT 0,
        created_at      TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_feedback_handled ON answer_feedback(handled, created_at);

      CREATE TABLE IF NOT EXISTS ai_call_log (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        model_config_id   TEXT,
        model_name        TEXT,
        purpose           TEXT NOT NULL,
        ok                INTEGER NOT NULL,
        prompt_tokens     INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        duration_ms       INTEGER NOT NULL DEFAULT 0,
        error_message     TEXT,
        created_at        TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_log_created ON ai_call_log(created_at);
    `);
    db.exec("PRAGMA user_version = 6");
  }
}
