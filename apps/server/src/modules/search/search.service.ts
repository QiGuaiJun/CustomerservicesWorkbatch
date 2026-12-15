import {
  buildCorpus,
  nowText,
  scoreOne,
  type Corpus,
  type QaItem,
  type SearchHit,
} from "@csw/shared";
import { allQaForSearch, incrementUsed } from "../qa/qa.repo";
import { db, withTransaction } from "../../db/client";
import { searchByVector } from "./vector";

/**
 * 拒答阈值。判定用「或」连接两个信号，任一达标即视为有依据：
 *
 *   混合分 >= REJECT_THRESHOLD  或  向量分 >= VECTOR_REJECT_THRESHOLD
 *
 * 为什么不能只看混合分：混合分 = 0.65×向量 + 0.35×字符。当问法与知识库用词完全不重合
 * 但语义高度一致时（「买错东西了能退吗」vs「支持七天无理由退货吗」），
 * 字符分只有 0.066，把向量分 0.8784 硬拉到 0.5943，被单阈值误拒——这是真实业务问题，
 * 不是测试构造。
 *
 * 由 tests/fixtures/retrieval-cases.json 标定（2026-12-06，105 条用例）：
 *   单用 hybrid>=0.60        → 误答 1，可回答率 80.5%
 *   hybrid>=0.60 或 vec>=0.78 → 误答 1（N11「发票丢了能补吗」），可回答率 87.0%
 *   hybrid>=0.62 或 vec>=0.82 → 误答 0，可回答率 83.1%   ← 选定
 *
 * 选后者是因为 PRD §8.2 把「无依据回答率 = 0」定为硬指标。代价是 3.9 个百分点的
 * 可回答率，但这部分问法并非无解——它们仍以候选形式（DISPLAY_THRESHOLD）列给客服，
 * 由人一键采用。客服场景里答错的代价远高于要求人工确认，所以这里宁可保守。
 *
 * 注意：knowledge base 只有 10 条 QA，N11 这类「同域邻近但意图不同」的难负例
 * 靠调阈值无法根治，真正的解法是补足 QA 覆盖（如「发票丢失能否补开」）。
 * 阈值只应随知识库规模增长而重新标定，不要为个别样本反复贴边调整。
 */
export const REJECT_THRESHOLD = 0.62;
/** 向量分单独达标线。与 REJECT_THRESHOLD 取「或」，补字符信号失效时的语义召回 */
export const VECTOR_REJECT_THRESHOLD = 0.82;
/**
 * 展示门槛：绝对分 ≥ DISPLAY_THRESHOLD，且不低于榜首的 DISPLAY_RATIO。
 * 只取绝对阈值时，榜首 96% 会把 59% 的弱相关条目一起带出来，增加客服判断成本。
 *
 * 展示门槛刻意低于拒答阈值：分数落在 [展示, 拒答) 区间的条目仍然列给客服参考，
 * 但系统不会据此生成答案——「能看见候选」与「敢下结论」是两件事。
 */
export const DISPLAY_THRESHOLD = 0.3;
export const DISPLAY_RATIO = 0.7;

/**
 * 混合检索权重。向量负责语义（换种说法也能命中），字符负责精确（专有名词、型号、编号）。
 * 只用向量会漏掉「QA20261202-0001」这类精确串，只用字符则处理不了同义表达，所以两者加权。
 */
export const VECTOR_WEIGHT = 0.65;

/**
 * 向量模式下的展示门槛。bge-m3 的余弦基线偏高（无关问题也有 0.5~0.6），
 * 沿用 0.3 会让「今天天气怎么样」这类问题被列进来，因此向量模式单独用更高门槛。
 */
export const VECTOR_DISPLAY_THRESHOLD = 0.45;

interface KnowledgeIndex {
  rows: QaItem[];
  corpus: Corpus;
}

/**
 * 每次请求重建字符索引：已发布 QA 在千级以内，重建耗时毫秒级，
 * 换来「审核/停用后立即生效」，不需要处理缓存失效。
 */
function loadIndex(): KnowledgeIndex {
  const rows = allQaForSearch();
  const corpus = buildCorpus(rows);
  return { rows, corpus };
}

export async function searchKnowledgeRaw(query: string, limit = 8): Promise<SearchHit[]> {
  if (!query.trim()) return [];
  const { rows, corpus } = loadIndex();
  if (rows.length === 0) return [];

  const charScores = new Map<string, { score: number; matchedOn: SearchHit["matchedOn"] }>();
  for (const qa of rows) {
    const scored = scoreOne(query, qa, corpus);
    charScores.set(qa.id, { score: scored.score, matchedOn: scored.matchedOn });
  }

  const vectorHits = await searchByVector(query).catch((err: unknown) => {
    console.warn("[search] 向量召回不可用，回退字符匹配:", err instanceof Error ? err.message : err);
    return null;
  });

  return rows
    .map((qa): SearchHit => {
      const char = charScores.get(qa.id) ?? { score: 0, matchedOn: "answer" as const };
      if (!vectorHits) {
        return { qa, score: char.score, matchedOn: char.matchedOn, vectorScore: 0 };
      }

      const vectorScore = vectorHits.get(qa.id)?.score ?? 0;
      const score = VECTOR_WEIGHT * vectorScore + (1 - VECTOR_WEIGHT) * char.score;
      const matchedOn: SearchHit["matchedOn"] =
        char.score < 0.25 && vectorScore >= 0.6 ? "vector" : char.matchedOn;

      return { qa, score, matchedOn, vectorScore: Number(vectorScore.toFixed(4)) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export async function searchKnowledge(query: string, limit = 5): Promise<SearchHit[]> {
  if (!query.trim()) return [];
  const { rows, corpus } = loadIndex();
  if (rows.length === 0) return [];

  const charScores = new Map<string, { score: number; matchedOn: SearchHit["matchedOn"] }>();
  for (const qa of rows) {
    const scored = scoreOne(query, qa, corpus);
    charScores.set(qa.id, { score: scored.score, matchedOn: scored.matchedOn });
  }

  // 向量召回失败（未配置模型、索引为空、服务不可用）时静默回退纯字符匹配，不打断问答
  const vectorHits = await searchByVector(query).catch((err: unknown) => {
    console.warn("[search] 向量召回不可用，回退字符匹配:", err instanceof Error ? err.message : err);
    return null;
  });

  const sorted = rows
    .map((qa): SearchHit => {
      const char = charScores.get(qa.id) ?? { score: 0, matchedOn: "answer" as const };
      if (!vectorHits) {
        return { qa, score: char.score, matchedOn: char.matchedOn, vectorScore: 0 };
      }

      const vectorScore = vectorHits.get(qa.id)?.score ?? 0;
      const score = VECTOR_WEIGHT * vectorScore + (1 - VECTOR_WEIGHT) * char.score;

      // 字符几乎没命中、但语义强相关时标为 vector，便于客服理解「为什么这条会被召回」
      const matchedOn: SearchHit["matchedOn"] =
        char.score < 0.25 && vectorScore >= 0.6 ? "vector" : char.matchedOn;

      return { qa, score, matchedOn, vectorScore: Number(vectorScore.toFixed(4)) };
    })
    .sort((a, b) => b.score - a.score);

  /** 相对截断：低于榜首 70% 的条目即使过绝对阈值也不展示 */
  const absThreshold = vectorHits ? VECTOR_DISPLAY_THRESHOLD : DISPLAY_THRESHOLD;
  const cutoff = Math.max(absThreshold, sorted[0].score * DISPLAY_RATIO);
  return sorted.filter((h) => h.score >= cutoff).slice(0, limit);
}

/**
 * 是否有可靠依据作答。两个信号取「或」：
 *   混合分达标（字符与语义都参与），或向量分单独达标（语义强、用词不重合）。
 * 见 REJECT_THRESHOLD 上方注释里的标定数据。
 */
export function isReliable(hits: SearchHit[]): boolean {
  if (hits.length === 0) return false;
  const top = hits[0];
  if (top.score >= REJECT_THRESHOLD) return true;
  return (top.vectorScore ?? 0) >= VECTOR_REJECT_THRESHOLD;
}

// 答案生成已迁移至 ./generate.ts（含引用校验、医疗闸门与降级链），此处只保留检索与阈值判定。

export interface AdoptInput {
  query: string;
  qaId: string;
  score: number;
  matchedOn: string;
  consultationNo?: string;
}

/** 采用记录是「QA 采用率」与「知识盲区分析」的唯一数据来源，必须落库 */
export function recordAdopt(input: AdoptInput): void {
  withTransaction((): void => {
    db.prepare(
      "INSERT INTO qa_match (consultation_no, qa_id, query_text, score, matched_on, adopted, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)",
    ).run(input.consultationNo ?? null, input.qaId, input.query, input.score, input.matchedOn, nowText());
    incrementUsed(input.qaId);
  });
}
