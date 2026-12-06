import { readFileSync } from "node:fs";
import { searchKnowledge, REJECT_THRESHOLD, VECTOR_REJECT_THRESHOLD, isReliable } from "./search.service";
import type { SearchHit } from "@csw/shared";

/**
 * 检索基线评测。
 *
 * 用固定测试集跑出可复现的命中率数字，替代「感觉还挺准」的主观判断。
 * 阈值校准也依赖这里：输出分档统计，能看出拒答阈值卡在哪个区间最合理。
 *
 * 判定口径：
 *   正样本（expect=hit）  top1 命中预期 QA 且通过可靠性判定 → correct
 *                         top1 命中预期 QA 但分数低于阈值 → 召回对但会被误拒 → below_threshold
 *                         top1 是别的 QA                     → wrong
 *                         没有结果                            → empty
 *   负样本（expect=reject）没有可靠结果 → correct（正确拒答）
 *                         有可靠结果       → false_positive（该拒却答，最危险）
 */

export interface CaseResult {
  id: string;
  query: string;
  expect: "hit" | "reject";
  expectedQaId?: string;
  topQaId: string | null;
  topScore: number;
  hitCount: number;
  outcome: "correct" | "below_threshold" | "wrong" | "empty" | "false_positive";
  /** top1 排名位置（仅正样本，1 表示第一就中） */
  rank: number | null;
}

export interface EvalSummary {
  total: number;
  positives: number;
  negatives: number;
  /** 正样本 top1 命中率（含低于阈值的） */
  recallAt1: number;
  /** 正样本 top3 命中率 */
  recallAt3: number;
  /** 正样本「命中且通过阈值」的比例 —— 端到端可回答率 */
  answerableRate: number;
  /** 负样本正确拒答率 */
  rejectRate: number;
  /** 负样本误答数，必须为 0 */
  falsePositives: number;
  /** 正样本被阈值误杀的条数 */
  belowThreshold: number;
  threshold: number;
  durationMs: number;
  cases: CaseResult[];
  /** 分数分布，用于校准阈值 */
  scoreBuckets: {
    /** 正样本 top1 分数（升序） */
    positiveTopScores: number[];
    /** 负样本 top1 分数（升序） */
    negativeTopScores: number[];
  };
}

interface CaseFile {
  cases: Array<{
    id: string;
    query: string;
    expect: "hit" | "reject";
    qaId?: string;
  }>;
}

function rate(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : Number((numerator / denominator).toFixed(4));
}

async function evalOne(
  item: CaseFile["cases"][number],
  limit: number,
): Promise<{ result: CaseResult; hits: SearchHit[] }> {
  const hits = await searchKnowledge(item.query, limit);
  const top = hits[0] ?? null;
  const topQaId = top?.qa.id ?? null;
  const topScore = top ? Number(top.score.toFixed(4)) : 0;

  if (item.expect === "reject") {
    const reliable = isReliable(hits);
    return {
      hits,
      result: {
        id: item.id,
        query: item.query,
        expect: "reject",
        topQaId,
        topScore,
        hitCount: hits.length,
        outcome: reliable ? "false_positive" : "correct",
        rank: null,
      },
    };
  }

  if (!top) {
    return {
      hits,
      result: {
        id: item.id,
        query: item.query,
        expect: "hit",
        expectedQaId: item.qaId,
        topQaId: null,
        topScore: 0,
        hitCount: 0,
        outcome: "empty",
        rank: null,
      },
    };
  }

  const index = hits.findIndex((h) => h.qa.id === item.qaId);
  const rank = index === -1 ? null : index + 1;

  let outcome: CaseResult["outcome"];
  if (topQaId === item.qaId) {
    outcome = isReliable(hits) ? "correct" : "below_threshold";
  } else if (!isReliable(hits)) {
    // top1 不是目标，且整体不可靠 —— 客服看到的是拒答，仍在「没答错」
    outcome = "below_threshold";
  } else {
    outcome = "wrong";
  }

  return {
    hits,
    result: {
      id: item.id,
      query: item.query,
      expect: "hit",
      expectedQaId: item.qaId,
      topQaId,
      topScore,
      hitCount: hits.length,
      outcome,
      rank,
    },
  };
}

export async function runEval(cases: CaseFile["cases"], limit = 5): Promise<EvalSummary> {
  const started = Date.now();
  const results: CaseResult[] = [];
  const positiveTopScores: number[] = [];
  const negativeTopScores: number[] = [];

  for (const item of cases) {
    const { result } = await evalOne(item, limit);
    results.push(result);
    if (result.topQaId) {
      if (item.expect === "hit") positiveTopScores.push(result.topScore);
      else negativeTopScores.push(result.topScore);
    }
  }

  const positives = results.filter((r) => r.expect === "hit");
  const negatives = results.filter((r) => r.expect === "reject");

  const at1 = positives.filter((r) => r.topQaId === r.expectedQaId).length;
  const at3 = positives.filter((r) => r.rank !== null && r.rank <= 3).length;
  const answerable = positives.filter((r) => r.outcome === "correct").length;
  const rejected = negatives.filter((r) => r.outcome === "correct").length;
  const falsePositives = negatives.filter((r) => r.outcome === "false_positive").length;

  return {
    total: results.length,
    positives: positives.length,
    negatives: negatives.length,
    recallAt1: rate(at1, positives.length),
    recallAt3: rate(at3, positives.length),
    answerableRate: rate(answerable, positives.length),
    rejectRate: rate(rejected, negatives.length),
    falsePositives,
    belowThreshold: positives.filter((r) => r.outcome === "below_threshold").length,
    threshold: REJECT_THRESHOLD,
    durationMs: Date.now() - started,
    cases: results,
    scoreBuckets: {
      positiveTopScores: positiveTopScores.sort((a, b) => a - b),
      negativeTopScores: negativeTopScores.sort((a, b) => a - b),
    },
  };
}

export function loadCases(filePath: string): CaseFile["cases"] {
  const raw = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw) as CaseFile;
  if (!Array.isArray(parsed.cases) || parsed.cases.length === 0) {
    throw new Error(`测试集为空或格式不正确：${filePath}`);
  }
  return parsed.cases;
}

/** 汇总成可直接打印的文本，脚本与测试共用 */
export function formatSummary(summary: EvalSummary): string {
  const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;
  const lines: string[] = [
    `用例 ${summary.total} 条（正样本 ${summary.positives} / 负样本 ${summary.negatives}），耗时 ${(summary.durationMs / 1000).toFixed(1)}s`,
    `正样本 top1 命中率   ${pct(summary.recallAt1)}`,
    `正样本 top3 命中率   ${pct(summary.recallAt3)}`,
    `端到端可回答率       ${pct(summary.answerableRate)}  (混合分≥${summary.threshold} 或向量分≥${VECTOR_REJECT_THRESHOLD})`,
    `负样本正确拒答率     ${pct(summary.rejectRate)}`,
    `负样本误答数         ${summary.falsePositives}${summary.falsePositives > 0 ? "  ← 必须为 0" : ""}`,
    `正样本被阈值误杀     ${summary.belowThreshold}`,
  ];

  const bad = summary.cases.filter((c) => c.outcome === "wrong" || c.outcome === "false_positive" || c.outcome === "empty");
  if (bad.length > 0) {
    lines.push("", "问题用例：");
    for (const c of bad) {
      lines.push(
        `  ${c.id} [${c.outcome}] "${c.query}" → top1=${c.topQaId ?? "none"} (${c.topScore})` +
          (c.expectedQaId ? ` 期望=${c.expectedQaId}` : ""),
      );
    }
  }

  const below = summary.cases.filter((c) => c.outcome === "below_threshold");
  if (below.length > 0) {
    lines.push("", "命中但低于阈值（阈值可能偏严）：");
    for (const c of below) {
      lines.push(`  ${c.id} "${c.query}" → ${c.topQaId} (${c.topScore})`);
    }
  }

  return lines.join("\n");
}
