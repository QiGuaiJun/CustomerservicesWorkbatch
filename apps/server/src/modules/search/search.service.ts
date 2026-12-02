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

/** 低于此分不做生成，直接拒答。必须用测试集校准，不允许拍脑袋调低 */
export const REJECT_THRESHOLD = 0.3;
/**
 * 展示门槛：绝对分 ≥ DISPLAY_THRESHOLD，且不低于榜首的 DISPLAY_RATIO。
 * 只取绝对阈值时，榜首 96% 会把 59% 的弱相关条目一起带出来，增加客服判断成本。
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
 * 沿用 0.3 会让「今天天气怎么样」这种问题被放进来（实测混到 0.41），
 * 因此向量模式单独用更高的绝对门槛。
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

export function isReliable(hits: SearchHit[]): boolean {
  return hits.length > 0 && hits[0].score >= REJECT_THRESHOLD;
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
