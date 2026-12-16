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

  /**
   * v7：M3 商品推荐。
   * - qa.related_product_id：关联有赞商品 ID，问答页据此联动右侧推荐商品
   * - product（T05）：有赞商品信息表，商品链接只存原始值，禁止拼接
   * - recommendation（T06）：推荐记录表，保存商品快照，已复制/已发送/已购买三态严格独立
   */
  if (row.user_version < 7) {
    const qaCols = db.prepare("PRAGMA table_info(qa)").all() as Array<{ name: string }>;
    if (!qaCols.some((c) => c.name === "related_product_id")) {
      db.exec("ALTER TABLE qa ADD COLUMN related_product_id TEXT");
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_qa_product ON qa(related_product_id);

      CREATE TABLE IF NOT EXISTS product (
        youzan_product_id TEXT PRIMARY KEY,
        product_name      TEXT NOT NULL,
        product_category  TEXT NOT NULL DEFAULT '',
        spec              TEXT NOT NULL DEFAULT '',
        price             REAL NOT NULL DEFAULT 0,
        product_status    TEXT NOT NULL DEFAULT 'on_sale',
        product_url       TEXT NOT NULL DEFAULT '',
        image_url         TEXT,
        highlights        TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL,
        sync_state        TEXT NOT NULL DEFAULT 'dirty'
      );
      CREATE INDEX IF NOT EXISTS idx_product_status ON product(product_status);
      CREATE INDEX IF NOT EXISTS idx_product_category ON product(product_category);

      CREATE TABLE IF NOT EXISTS recommendation (
        no                    TEXT PRIMARY KEY,
        consultation_no       TEXT,
        youzan_product_id     TEXT NOT NULL,
        product_name_snapshot TEXT NOT NULL,
        product_spec_snapshot TEXT NOT NULL DEFAULT '',
        price_snapshot        REAL NOT NULL DEFAULT 0,
        product_url           TEXT NOT NULL DEFAULT '',
        agent_id              TEXT NOT NULL,
        recommend_time        TEXT NOT NULL,
        sent_status           TEXT NOT NULL DEFAULT 'unsent',
        send_channel          TEXT,
        recommend_script      TEXT NOT NULL DEFAULT '',
        recommend_result      TEXT NOT NULL DEFAULT 'no_feedback',
        copied_script_count   INTEGER NOT NULL DEFAULT 0,
        copied_link_count     INTEGER NOT NULL DEFAULT 0,
        updated_at            TEXT NOT NULL,
        sync_state            TEXT NOT NULL DEFAULT 'dirty'
      );
      CREATE INDEX IF NOT EXISTS idx_recommend_consult ON recommendation(consultation_no);
      CREATE INDEX IF NOT EXISTS idx_recommend_product ON recommendation(youzan_product_id);
      CREATE INDEX IF NOT EXISTS idx_recommend_agent ON recommendation(agent_id);
      CREATE INDEX IF NOT EXISTS idx_recommend_time ON recommendation(recommend_time);
    `);
    db.exec("PRAGMA user_version = 7");
  }

  /**
   * v8：M4 资料库（T09 产品知识资料、T10 医药知识资料、doc_chunk 章节切片索引）。
   * 未审核/停用资料不进入 doc_chunk，下架时立即清理索引。
   */
  if (row.user_version < 8) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS product_doc (
        product_no        TEXT PRIMARY KEY,
        youzan_product_id TEXT,
        product_name      TEXT NOT NULL,
        product_category  TEXT NOT NULL DEFAULT '',
        ingredients       TEXT NOT NULL DEFAULT '',
        specification     TEXT NOT NULL DEFAULT '',
        instructions      TEXT NOT NULL DEFAULT '',
        precautions       TEXT NOT NULL DEFAULT '',
        contraindications TEXT NOT NULL DEFAULT '',
        source_file       TEXT,
        source_text       TEXT NOT NULL DEFAULT '',
        version           TEXT NOT NULL DEFAULT 'v1.0',
        review_status     TEXT NOT NULL DEFAULT 'pending',
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL,
        sync_state        TEXT NOT NULL DEFAULT 'dirty'
      );
      CREATE INDEX IF NOT EXISTS idx_pdoc_status ON product_doc(review_status);
      CREATE INDEX IF NOT EXISTS idx_pdoc_product ON product_doc(youzan_product_id);

      CREATE TABLE IF NOT EXISTS medical_doc (
        doc_no         TEXT PRIMARY KEY,
        doc_name       TEXT NOT NULL,
        doc_type       TEXT NOT NULL DEFAULT '药品说明书',
        evidence_level TEXT NOT NULL DEFAULT '高（官方说明书/临床指南）',
        version        TEXT NOT NULL DEFAULT 'v1.0',
        source_file    TEXT,
        raw_text       TEXT NOT NULL DEFAULT '',
        has_text_layer INTEGER NOT NULL DEFAULT 1,
        review_status  TEXT NOT NULL DEFAULT 'pending',
        chunk_count    INTEGER NOT NULL DEFAULT 0,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        sync_state     TEXT NOT NULL DEFAULT 'dirty'
      );
      CREATE INDEX IF NOT EXISTS idx_mdoc_status ON medical_doc(review_status);
      CREATE INDEX IF NOT EXISTS idx_mdoc_type ON medical_doc(doc_type);

      CREATE TABLE IF NOT EXISTS doc_chunk (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        doc_no         TEXT NOT NULL,
        doc_kind       TEXT NOT NULL,
        chunk_index    INTEGER NOT NULL,
        section_path   TEXT NOT NULL DEFAULT '正文',
        page_no        INTEGER,
        content        TEXT NOT NULL,
        doc_name       TEXT NOT NULL,
        doc_type       TEXT NOT NULL,
        evidence_level TEXT,
        version        TEXT NOT NULL DEFAULT 'v1.0'
      );
      CREATE INDEX IF NOT EXISTS idx_chunk_doc ON doc_chunk(doc_no, doc_kind);
      CREATE INDEX IF NOT EXISTS idx_chunk_kind_type ON doc_chunk(doc_kind, doc_type);
    `);
    db.exec("PRAGMA user_version = 8");
  }

  /**
   * v9：M5 AI 质检（J01~J05）。
   * - quality_check：六维评分、风险分级与高风险人工复核记录（仅提示风险，不自动处罚）
   * - quality_rule：质检敏感词、高风险阈值与提示词模板配置
   */
  if (row.user_version < 9) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS quality_check (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        consultation_no  TEXT NOT NULL,
        agent_id         TEXT NOT NULL,
        question_text    TEXT NOT NULL,
        adopted_answer   TEXT,
        mode             TEXT NOT NULL DEFAULT 'rule',
        provider         TEXT,
        scores_json      TEXT NOT NULL,
        total_score      REAL NOT NULL,
        risk_level       TEXT NOT NULL DEFAULT 'normal',
        issues_json      TEXT NOT NULL DEFAULT '[]',
        suggestion       TEXT NOT NULL DEFAULT '',
        review_state     TEXT NOT NULL DEFAULT 'unreviewed',
        review_note      TEXT,
        reviewed_by      TEXT,
        reviewed_at      TEXT,
        created_at       TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_qc_consult ON quality_check(consultation_no);
      CREATE INDEX IF NOT EXISTS idx_qc_risk ON quality_check(risk_level, review_state);
      CREATE INDEX IF NOT EXISTS idx_qc_created ON quality_check(created_at);

      CREATE TABLE IF NOT EXISTS quality_rule (
        id                         INTEGER PRIMARY KEY CHECK (id = 1),
        medical_forbidden_words    TEXT NOT NULL,
        attitude_warning_words     TEXT NOT NULL,
        high_risk_score_threshold  INTEGER NOT NULL DEFAULT 70,
        high_risk_medical_threshold INTEGER NOT NULL DEFAULT 65,
        ai_prompt_template         TEXT NOT NULL,
        updated_at                 TEXT NOT NULL
      );
    `);
    db.exec("PRAGMA user_version = 9");
  }

  /**
   * v10：补齐 agent.username 列。
   *
   * 背景：M6 人员与权限模块的接口（GET/POST/PATCH /auth/agents）按
   * agent.username 查询与写入，但 v1 建表时只有 id，从未创建该列，
   * 导致人员列表、新增账号、编辑账号三条链路全部报
   * "no such column: username"。全新库同样复现，属上游缺陷。
   *
   * 处理：补列并把历史数据的 username 回填为工号（id）——
   * 本项目 username 与 id 语义一致，登录也一直按 id 进行。
   * SQLite 的 UNIQUE 不能随 ADD COLUMN 一起加，故先补列、再建唯一索引。
   */
  if (row.user_version < 10) {
    const cols = db.prepare("PRAGMA table_info(agent)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "username")) {
      db.exec(`ALTER TABLE agent ADD COLUMN username TEXT`);
    }
    db.exec(`UPDATE agent SET username = id WHERE username IS NULL OR username = ''`);
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_username ON agent(username)`);
    db.exec("PRAGMA user_version = 10");
  }

  if (row.user_version < 11) {
    const cols = db.prepare("PRAGMA table_info(agent)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "phone")) {
      db.exec(`ALTER TABLE agent ADD COLUMN phone TEXT`);
    }
    if (!cols.some((c) => c.name === "avatar")) {
      db.exec(`ALTER TABLE agent ADD COLUMN avatar TEXT`);
    }
    db.exec("PRAGMA user_version = 11");
  }

  /**
   * v12：多渠道全量商品档案 + 独立推荐池 + 有赞按 ID 增量同步字段。
   * 幂等补列，保留历史数据兼容。
   */
  if (row.user_version < 12) {
    const cols = db.prepare("PRAGMA table_info(product)").all() as Array<{ name: string }>;
    const existing = new Set(cols.map((c) => c.name));
    const additions: Array<[string, string]> = [
      ["sales_channel", "TEXT NOT NULL DEFAULT '云购商城'"],
      ["sku_code", "TEXT NOT NULL DEFAULT ''"],
      ["item_type", "TEXT NOT NULL DEFAULT '实物商品'"],
      ["sale_state", "TEXT NOT NULL DEFAULT '销售中'"],
      ["stock", "INTEGER NOT NULL DEFAULT 0"],
      ["category_l1", "TEXT NOT NULL DEFAULT ''"],
      ["category_l2", "TEXT NOT NULL DEFAULT ''"],
      ["product_line", "TEXT NOT NULL DEFAULT ''"],
      ["unit_spec", "TEXT NOT NULL DEFAULT ''"],
      ["pack_qty", "TEXT NOT NULL DEFAULT ''"],
      ["daily_dosage", "TEXT NOT NULL DEFAULT ''"],
      ["usage_method", "TEXT NOT NULL DEFAULT ''"],
      ["supply_days", "TEXT NOT NULL DEFAULT ''"],
      ["unit", "TEXT NOT NULL DEFAULT ''"],
      ["is_bundle", "INTEGER NOT NULL DEFAULT 0"],
      ["recommend_mode", "TEXT NOT NULL DEFAULT 'auto'"],
      ["is_pinned", "INTEGER NOT NULL DEFAULT 0"],
      ["match_status", "TEXT NOT NULL DEFAULT 'matched'"],
      ["source_updated_at", "TEXT"],
    ];
    for (const [col, def] of additions) {
      if (!existing.has(col)) {
        db.exec(`ALTER TABLE product ADD COLUMN ${col} ${def}`);
      }
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_product_channel ON product(sales_channel);
      CREATE INDEX IF NOT EXISTS idx_product_cat_l1 ON product(category_l1);
      CREATE INDEX IF NOT EXISTS idx_product_cat_l2 ON product(category_l2);
      CREATE INDEX IF NOT EXISTS idx_product_recommend ON product(recommend_mode, is_pinned);
      CREATE INDEX IF NOT EXISTS idx_product_match ON product(match_status);
    `);
    db.exec("PRAGMA user_version = 12");
  }
}
