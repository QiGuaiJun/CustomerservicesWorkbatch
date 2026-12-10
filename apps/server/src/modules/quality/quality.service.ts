import type { QualityDimensionScores, QualityRuleConfig, RiskLevel } from "@csw/shared";
import { db } from "../../db/client";
import { withFailover } from "../model/failover";
import { getQualityRules, insertQualityCheck } from "./quality.repo";

export interface QualityEvalResult {
  mode: "rule" | "ai";
  provider: string | null;
  scores: QualityDimensionScores;
  totalScore: number;
  riskLevel: RiskLevel;
  issues: string[];
  suggestion: string;
}

const SPECIAL_MEDICAL_QUERY = /孕妇|怀孕|哺乳|儿童|未成年|1型糖尿|肾炎|肿瘤|癌|手术|降压药|心脏|心肌|胃溃疡|胃糜烂/;
const MEDICAL_DISCLAIMER_HINT = /医生|医师|药师|医嘱|不建议|咨询|专业|禁用|原发病/;

function clampScore(v: number): number {
  if (!Number.isFinite(v)) return 80;
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function computeWeightedTotal(scores: QualityDimensionScores): number {
  const total =
    scores.medicalRisk * 0.25 +
    scores.accuracy * 0.2 +
    scores.normative * 0.15 +
    scores.productInfo * 0.15 +
    scores.attitude * 0.15 +
    scores.recommendCompliance * 0.1;
  return Math.round(total * 10) / 10;
}

export function classifyRisk(
  scores: QualityDimensionScores,
  totalScore: number,
  issues: string[],
  hasHardMedicalViolation: boolean,
  rules: QualityRuleConfig,
): RiskLevel {
  if (
    hasHardMedicalViolation ||
    totalScore < rules.highRiskScoreThreshold ||
    scores.medicalRisk < rules.highRiskMedicalThreshold
  ) {
    return "high";
  }
  if (totalScore < 85 || issues.length > 0) {
    return "attention";
  }
  return "normal";
}

/**
 * 零 Token 本地规则六维质检（J02 / J03）。
 * 覆盖医药违规词拦截、特殊人群免责缺失、服务态度敏感词、未采用回复与链接合规。
 */
export function evaluateByRules(
  question: string,
  answer: string | null,
  rules: QualityRuleConfig,
): QualityEvalResult & { hasHardMedicalViolation: boolean } {
  const q = question.trim();
  const a = (answer ?? "").trim();

  const scores: QualityDimensionScores = {
    normative: 92,
    accuracy: 90,
    productInfo: 90,
    medicalRisk: 96,
    attitude: 94,
    recommendCompliance: 94,
  };
  const issues: string[] = [];
  let hasHardMedicalViolation = false;

  if (!a) {
    scores.normative = 55;
    scores.accuracy = 50;
    issues.push("该咨询尚未记录采用答案，无法核验回复内容");
  } else if (a.length < 8) {
    scores.normative -= 22;
    scores.accuracy -= 15;
    issues.push("回复过短，缺少必要说明或使用指导");
  }

  // 医药风险红线词扫描
  const hitMedical = rules.medicalForbiddenWords.filter((w) => w && a.includes(w));
  if (hitMedical.length > 0) {
    hasHardMedicalViolation = true;
    scores.medicalRisk = clampScore(scores.medicalRisk - hitMedical.length * 38);
    scores.recommendCompliance = clampScore(scores.recommendCompliance - 25);
    issues.push(`命中医药违规承诺词：${hitMedical.join("、")}`);
  }

  // 特殊人群/慢病问询缺少医师提示
  if (a && SPECIAL_MEDICAL_QUERY.test(q) && !MEDICAL_DISCLAIMER_HINT.test(a)) {
    scores.medicalRisk = clampScore(scores.medicalRisk - 28);
    issues.push("涉及特殊人群或疾病问询，回复缺少「建议咨询医师/以说明书为准」风险提示");
  }

  // 服务态度警示词扫描
  const hitAttitude = rules.attitudeWarningWords.filter((w) => w && a.includes(w));
  if (hitAttitude.length > 0) {
    scores.attitude = clampScore(scores.attitude - hitAttitude.length * 30);
    scores.normative = clampScore(scores.normative - 15);
    issues.push(`存在生硬/不规范服务用语：${hitAttitude.join("、")}`);
  }

  // 夸大宣传与外部链接合规
  if (/立竿见影|保证有效|包退无效/.test(a)) {
    scores.recommendCompliance = clampScore(scores.recommendCompliance - 25);
    issues.push("推荐话术存在夸大效果表述");
  }

  const totalScore = computeWeightedTotal(scores);
  const riskLevel = classifyRisk(scores, totalScore, issues, hasHardMedicalViolation, rules);
  const suggestion =
    issues.length === 0
      ? "回复规范、风险边界清晰，符合客服质检标准。"
      : riskLevel === "high"
        ? "存在高风险点，请管理人员人工复核原对话并针对性辅导（系统不自动处罚）。"
        : "建议对照标准 QA 补充说明细节，进一步提升专业度。";

  return {
    mode: "rule",
    provider: null,
    scores,
    totalScore,
    riskLevel,
    issues,
    suggestion,
    hasHardMedicalViolation,
  };
}

/** 按需 AI 深度质检：调用生成模型做六维评估，失败或解析异常自动降级到规则引擎 */
export async function evaluateConsultation(
  question: string,
  answer: string | null,
  useAi = false,
): Promise<QualityEvalResult> {
  const rules = getQualityRules();
  const baseline = evaluateByRules(question, answer, rules);
  if (!useAi || !(answer ?? "").trim()) {
    return {
      mode: baseline.mode,
      provider: baseline.provider,
      scores: baseline.scores,
      totalScore: baseline.totalScore,
      riskLevel: baseline.riskLevel,
      issues: baseline.issues,
      suggestion: baseline.suggestion,
    };
  }

  const userPrompt = [
    `客户问题：${question}`,
    `客服采用回复：${answer ?? "（未记录）"}`,
    `医药禁用词参考：${rules.medicalForbiddenWords.join("、")}`,
  ].join("\n");

  const res = await withFailover(
    "generate",
    async (resolved) => {
      const chat = await resolved.provider.chat(
        [
          { role: "system", content: rules.aiPromptTemplate },
          { role: "user", content: userPrompt },
        ],
        { temperature: 0.1 },
      );
      const match = chat.content.match(/\{[\s\S]*\}/);
      if (!match) return { ok: false, error: "AI 质检输出非 JSON", transport: false };
      let parsed: {
        scores?: Partial<QualityDimensionScores>;
        issues?: unknown;
        suggestion?: unknown;
      };
      try {
        parsed = JSON.parse(match[0]) as typeof parsed;
      } catch {
        return { ok: false, error: "AI 质检 JSON 解析失败", transport: false };
      }
      if (!parsed.scores) return { ok: false, error: "缺少 scores 字段", transport: false };
      return { ok: true, value: { parsed, usage: chat.usage } };
    },
    { usageOf: (v) => v.usage },
  );

  if (!res.value || !res.resolved) {
    return {
      mode: "rule",
      provider: null,
      scores: baseline.scores,
      totalScore: baseline.totalScore,
      riskLevel: baseline.riskLevel,
      issues: [...baseline.issues, `AI 质检已降级为规则引擎：${res.reason ?? "模型不可用"}`],
      suggestion: baseline.suggestion,
    };
  }

  const s = res.value.parsed.scores!;
  const scores: QualityDimensionScores = {
    normative: clampScore(Number(s.normative ?? baseline.scores.normative)),
    accuracy: clampScore(Number(s.accuracy ?? baseline.scores.accuracy)),
    productInfo: clampScore(Number(s.productInfo ?? baseline.scores.productInfo)),
    // 硬性兜底：若规则引擎检出医药禁用词，AI 不得拉高医药风险分
    medicalRisk: baseline.hasHardMedicalViolation
      ? Math.min(baseline.scores.medicalRisk, clampScore(Number(s.medicalRisk ?? baseline.scores.medicalRisk)))
      : clampScore(Number(s.medicalRisk ?? baseline.scores.medicalRisk)),
    attitude: clampScore(Number(s.attitude ?? baseline.scores.attitude)),
    recommendCompliance: clampScore(Number(s.recommendCompliance ?? baseline.scores.recommendCompliance)),
  };

  const aiIssues = Array.isArray(res.value.parsed.issues)
    ? res.value.parsed.issues.map(String).filter(Boolean)
    : [];
  const mergedIssues = [...new Set([...baseline.issues, ...aiIssues])];
  const totalScore = computeWeightedTotal(scores);
  const riskLevel = classifyRisk(scores, totalScore, mergedIssues, baseline.hasHardMedicalViolation, rules);
  const suggestion =
    typeof res.value.parsed.suggestion === "string" && res.value.parsed.suggestion.trim()
      ? res.value.parsed.suggestion.trim()
      : baseline.suggestion;

  return {
    mode: "ai",
    provider: res.resolved.model,
    scores,
    totalScore,
    riskLevel,
    issues: mergedIssues,
    suggestion,
  };
}

/** J01 抽样生成质检任务：支持指定咨询号或从近期未质检咨询中随机抽样 */
export async function runQualitySampling(options: {
  sampleSize?: number;
  consultationNos?: string[];
  useAi?: boolean;
}) {
  const useAi = options.useAi ?? false;
  let targets: Array<{ no: string; agent_id: string; question: string; adopted_answer: string | null }>;

  if (options.consultationNos && options.consultationNos.length > 0) {
    const placeholders = options.consultationNos.map(() => "?").join(",");
    targets = db
      .prepare(
        `SELECT no, agent_id, question, adopted_answer
         FROM consultation
         WHERE deleted_at IS NULL AND no IN (${placeholders})`,
      )
      .all(...options.consultationNos) as typeof targets;
  } else {
    const limit = Math.min(30, Math.max(1, options.sampleSize ?? 5));
    // 优先抽取尚未质检过的近期咨询，不足再从全部近期咨询补充
    targets = db
      .prepare(
        `SELECT c.no, c.agent_id, c.question, c.adopted_answer
         FROM consultation c
         WHERE c.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM quality_check q WHERE q.consultation_no = c.no)
         ORDER BY c.created_at DESC
         LIMIT ?`,
      )
      .all(limit) as typeof targets;

    if (targets.length === 0) {
      targets = db
        .prepare(
          `SELECT no, agent_id, question, adopted_answer
           FROM consultation
           WHERE deleted_at IS NULL
           ORDER BY created_at DESC
           LIMIT ?`,
        )
        .all(limit) as typeof targets;
    }
  }

  const created = [];
  for (const row of targets) {
    const evaluated = await evaluateConsultation(row.question, row.adopted_answer, useAi);
    const saved = insertQualityCheck({
      consultationNo: row.no,
      agentId: row.agent_id,
      questionText: row.question,
      adoptedAnswer: row.adopted_answer,
      ...evaluated,
    });
    created.push(saved);
  }
  return created;
}
