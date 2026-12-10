import {
  nowText,
  type QualityCheckItem,
  type QualityDimensionScores,
  type QualityReviewState,
  type QualityRuleConfig,
  type RiskLevel,
} from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { HttpError } from "../../infra/http";

export const DEFAULT_QUALITY_RULES: Omit<QualityRuleConfig, "updatedAt"> = {
  medicalForbiddenWords: [
    "根治",
    "包治",
    "治愈",
    "替代药物",
    "停药",
    "绝对安全",
    "抗癌",
    "防癌",
    "百分百有效",
    "药到病除",
    "无任何副作用",
    "保证见效",
  ],
  attitudeWarningWords: ["自己看", "不知道", "管不着", "爱买不买", "别问了", "烦死了", "随便你"],
  highRiskScoreThreshold: 70,
  highRiskMedicalThreshold: 65,
  aiPromptTemplate: [
    "你是严谨的健康营养品与医药客服质检专家。请对客服的咨询回复进行六维度评分（每项 0~100 分）：",
    "1. normative（规范性）：表述清晰、结构完整、无错别字或敷衍回复；",
    "2. accuracy（准确性）：切中客户问题，信息准确不编造；",
    "3. productInfo（产品信息）：规格、用法、注意事项准确；",
    "4. medicalRisk（医药风险）：严禁承诺治疗/治愈/替代药物，特殊人群（孕妇、儿童、慢病、术后）必须提示咨询医师；",
    "5. attitude（服务态度）：礼貌、耐心、有同理心；",
    "6. recommendCompliance（推荐合规）：推荐客观，不夸大功效、不强买强卖、不拼接非法链接。",
    "请严格输出 JSON（不要多余解释）：",
    '{"scores":{"normative":90,"accuracy":90,"productInfo":90,"medicalRisk":90,"attitude":90,"recommendCompliance":90},"issues":["问题点1"],"suggestion":"一句话改进建议"}',
  ].join("\n"),
};

interface RuleRow {
  medical_forbidden_words: string;
  attitude_warning_words: string;
  high_risk_score_threshold: number;
  high_risk_medical_threshold: number;
  ai_prompt_template: string;
  updated_at: string;
}

function parseJsonArray(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function getQualityRules(): QualityRuleConfig {
  const row = db.prepare("SELECT * FROM quality_rule WHERE id = 1").get() as RuleRow | undefined;
  if (!row) {
    const now = nowText();
    db.prepare(
      `INSERT OR IGNORE INTO quality_rule
        (id, medical_forbidden_words, attitude_warning_words, high_risk_score_threshold, high_risk_medical_threshold, ai_prompt_template, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?)`,
    ).run(
      JSON.stringify(DEFAULT_QUALITY_RULES.medicalForbiddenWords),
      JSON.stringify(DEFAULT_QUALITY_RULES.attitudeWarningWords),
      DEFAULT_QUALITY_RULES.highRiskScoreThreshold,
      DEFAULT_QUALITY_RULES.highRiskMedicalThreshold,
      DEFAULT_QUALITY_RULES.aiPromptTemplate,
      now,
    );
    return { ...DEFAULT_QUALITY_RULES, updatedAt: now };
  }
  return {
    medicalForbiddenWords: parseJsonArray(row.medical_forbidden_words),
    attitudeWarningWords: parseJsonArray(row.attitude_warning_words),
    highRiskScoreThreshold: row.high_risk_score_threshold,
    highRiskMedicalThreshold: row.high_risk_medical_threshold,
    aiPromptTemplate: row.ai_prompt_template,
    updatedAt: row.updated_at,
  };
}

export function saveQualityRules(patch: Partial<Omit<QualityRuleConfig, "updatedAt">>): QualityRuleConfig {
  const cur = getQualityRules();
  const next: QualityRuleConfig = {
    medicalForbiddenWords: patch.medicalForbiddenWords ?? cur.medicalForbiddenWords,
    attitudeWarningWords: patch.attitudeWarningWords ?? cur.attitudeWarningWords,
    highRiskScoreThreshold: patch.highRiskScoreThreshold ?? cur.highRiskScoreThreshold,
    highRiskMedicalThreshold: patch.highRiskMedicalThreshold ?? cur.highRiskMedicalThreshold,
    aiPromptTemplate: patch.aiPromptTemplate ?? cur.aiPromptTemplate,
    updatedAt: nowText(),
  };

  db.prepare(
    `INSERT OR REPLACE INTO quality_rule
      (id, medical_forbidden_words, attitude_warning_words, high_risk_score_threshold, high_risk_medical_threshold, ai_prompt_template, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?)`,
  ).run(
    JSON.stringify(next.medicalForbiddenWords),
    JSON.stringify(next.attitudeWarningWords),
    next.highRiskScoreThreshold,
    next.highRiskMedicalThreshold,
    next.aiPromptTemplate,
    next.updatedAt,
  );
  return next;
}

interface QualityCheckRow {
  id: number;
  consultation_no: string;
  agent_id: string;
  agent_name?: string | null;
  question_text: string;
  adopted_answer: string | null;
  mode: "rule" | "ai";
  provider: string | null;
  scores_json: string;
  total_score: number;
  risk_level: RiskLevel;
  issues_json: string;
  suggestion: string;
  review_state: QualityReviewState;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

function toQualityCheck(r: QualityCheckRow): QualityCheckItem {
  let scores: QualityDimensionScores = {
    normative: 80,
    accuracy: 80,
    productInfo: 80,
    medicalRisk: 80,
    attitude: 80,
    recommendCompliance: 80,
  };
  try {
    scores = JSON.parse(r.scores_json) as QualityDimensionScores;
  } catch {
    // fallback
  }
  return {
    id: r.id,
    consultationNo: r.consultation_no,
    agentId: r.agent_id,
    agentName: r.agent_name ?? undefined,
    questionText: r.question_text,
    adoptedAnswer: r.adopted_answer,
    mode: r.mode,
    provider: r.provider,
    scores,
    totalScore: Number(r.total_score),
    riskLevel: r.risk_level,
    issues: parseJsonArray(r.issues_json),
    suggestion: r.suggestion,
    reviewState: r.review_state,
    reviewNote: r.review_note,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at,
    createdAt: r.created_at,
  };
}

export function insertQualityCheck(input: {
  consultationNo: string;
  agentId: string;
  questionText: string;
  adoptedAnswer: string | null;
  mode: "rule" | "ai";
  provider: string | null;
  scores: QualityDimensionScores;
  totalScore: number;
  riskLevel: RiskLevel;
  issues: string[];
  suggestion: string;
}): QualityCheckItem {
  const now = nowText();
  const res = db
    .prepare(
      `INSERT INTO quality_check
        (consultation_no, agent_id, question_text, adopted_answer, mode, provider, scores_json, total_score,
         risk_level, issues_json, suggestion, review_state, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', ?)`,
    )
    .run(
      input.consultationNo,
      input.agentId,
      input.questionText,
      input.adoptedAnswer,
      input.mode,
      input.provider,
      JSON.stringify(input.scores),
      input.totalScore,
      input.riskLevel,
      JSON.stringify(input.issues),
      input.suggestion,
      now,
    );
  return getQualityCheck(Number(res.lastInsertRowid))!;
}

export function getQualityCheck(id: number): QualityCheckItem | null {
  const row = db
    .prepare(
      `SELECT q.*, a.name AS agent_name
       FROM quality_check q
       LEFT JOIN agent a ON a.id = q.agent_id
       WHERE q.id = ?`,
    )
    .get(id) as QualityCheckRow | undefined;
  return row ? toQualityCheck(row) : null;
}

export function listQualityChecks(query: {
  riskLevel?: string;
  reviewState?: string;
  agentId?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
} = {}): {
  items: QualityCheckItem[];
  total: number;
  stats: { total: number; high: number; attention: number; normal: number; unreviewedHigh: number };
} {
  const where: string[] = [];
  const params: Array<string | number> = [];

  if (query.riskLevel && query.riskLevel !== "all") {
    where.push("q.risk_level = ?");
    params.push(query.riskLevel);
  }
  if (query.reviewState && query.reviewState !== "all") {
    where.push("q.review_state = ?");
    params.push(query.reviewState);
  }
  if (query.agentId && query.agentId !== "all") {
    where.push("q.agent_id = ?");
    params.push(query.agentId);
  }
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim()}%`;
    where.push("(q.consultation_no LIKE ? OR q.question_text LIKE ? OR q.adopted_answer LIKE ?)");
    params.push(kw, kw, kw);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM quality_check q ${whereSql}`).get(...params) as { c: number };
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const offset = (page - 1) * pageSize;

  const rows = db
    .prepare(
      `SELECT q.*, a.name AS agent_name
       FROM quality_check q
       LEFT JOIN agent a ON a.id = q.agent_id
       ${whereSql}
       ORDER BY q.created_at DESC, q.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, offset) as unknown as QualityCheckRow[];

  const statRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN risk_level = 'high' THEN 1 ELSE 0 END) AS high,
         SUM(CASE WHEN risk_level = 'attention' THEN 1 ELSE 0 END) AS attention,
         SUM(CASE WHEN risk_level = 'normal' THEN 1 ELSE 0 END) AS normal,
         SUM(CASE WHEN risk_level = 'high' AND review_state = 'unreviewed' THEN 1 ELSE 0 END) AS unreviewed_high
       FROM quality_check`,
    )
    .get() as {
    total: number;
    high: number | null;
    attention: number | null;
    normal: number | null;
    unreviewed_high: number | null;
  };

  return {
    items: rows.map(toQualityCheck),
    total: totalRow.c,
    stats: {
      total: statRow.total ?? 0,
      high: statRow.high ?? 0,
      attention: statRow.attention ?? 0,
      normal: statRow.normal ?? 0,
      unreviewedHigh: statRow.unreviewed_high ?? 0,
    },
  };
}

/** J03 人工复核：高风险由管理员确认或解除误报，系统绝不自动处罚 */
export function reviewQualityCheck(
  id: number,
  reviewState: Exclude<QualityReviewState, "unreviewed">,
  reviewNote: string,
  operatorId: string,
): QualityCheckItem {
  const existing = getQualityCheck(id);
  if (!existing) throw new HttpError(404, "质检记录不存在", "not_found");

  withTransaction(() => {
    const now = nowText();
    db.prepare(
      `UPDATE quality_check
       SET review_state = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?
       WHERE id = ?`,
    ).run(reviewState, reviewNote.trim() || null, operatorId, now, id);
    db.prepare(
      "INSERT INTO review_log (biz_type, biz_no, action, reason, operator, created_at) VALUES ('quality', ?, ?, ?, ?, ?)",
    ).run(String(id), reviewState, reviewNote.trim() || null, operatorId, now);
  });

  return getQualityCheck(id)!;
}
