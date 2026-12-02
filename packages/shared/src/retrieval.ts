const PUNCT = /[\s,，。！？?、；;：:"'（）()【】\[\]{}<>·~@#$%^&*+=|\\/—]/g;
const STOP = new Set(["的", "了", "吗", "呢", "啊", "是", "和", "与", "在", "我", "你", "这", "那"]);

function normalize(text: string): string {
  return text.toLowerCase().replace(PUNCT, "");
}

function unigrams(text: string): string[] {
  const out: string[] = [];
  for (const ch of normalize(text)) {
    if (!STOP.has(ch)) out.push(ch);
  }
  return out;
}

function bigrams(text: string): string[] {
  const s = normalize(text);
  const out: string[] = [];
  for (let i = 0; i + 1 < s.length; i += 1) out.push(s.slice(i, i + 2));
  return out;
}

export interface ScoreTarget {
  question: string;
  similar: string[];
  answer: string;
}

export interface Corpus {
  df: Map<string, number>;
  total: number;
}

export type MatchedOn = "question" | "similar" | "answer";

export interface ScoreResult {
  score: number;
  matchedOn: MatchedOn;
}

/**
 * 用全部已发布知识统计文档频率，为每个 gram 计算 IDF。
 * 作用是自动压低「什么时候」「怎么」这类通用词的权重，替代分词器。
 */
export function buildCorpus(targets: ScoreTarget[]): Corpus {
  const df = new Map<string, number>();
  for (const t of targets) {
    const grams = new Set<string>([
      ...unigrams(t.question),
      ...bigrams(t.question),
      ...t.similar.flatMap((s) => unigrams(s)),
      ...t.similar.flatMap((s) => bigrams(s)),
      ...unigrams(t.answer),
      ...bigrams(t.answer),
    ]);
    grams.forEach((g) => df.set(g, (df.get(g) ?? 0) + 1));
  }
  return { df, total: targets.length };
}

function idf(gram: string, corpus: Corpus): number {
  const df = corpus.df.get(gram) ?? 0;
  return Math.log(1 + (corpus.total + 1) / (df + 1));
}

function weightedCoverage(query: string[], target: Set<string>, corpus: Corpus): number {
  const unique = Array.from(new Set(query));
  if (unique.length === 0) return 0;
  let totalWeight = 0;
  let hitWeight = 0;
  for (const g of unique) {
    const w = idf(g, corpus);
    totalWeight += w;
    if (target.has(g)) hitWeight += w;
  }
  return totalWeight === 0 ? 0 : hitWeight / totalWeight;
}

function textGrams(text: string): Set<string> {
  return new Set([...unigrams(text), ...bigrams(text)]);
}

function matchScore(query: string, text: string, corpus: Corpus): number {
  return (
    weightedCoverage(unigrams(query), textGrams(text), corpus) * 0.45 +
    weightedCoverage(bigrams(query), textGrams(text), corpus) * 0.55
  );
}

const RANK: Record<MatchedOn, number> = { question: 3, similar: 2, answer: 1 };

export function scoreOne(query: string, target: ScoreTarget, corpus: Corpus): ScoreResult {
  if (!query.trim()) return { score: 0, matchedOn: "answer" };

  const candidates: Array<{ score: number; matchedOn: MatchedOn }> = [
    { score: matchScore(query, target.question, corpus), matchedOn: "question" },
    { score: target.similar.reduce((max, s) => Math.max(max, matchScore(query, s, corpus)), 0) * 0.96, matchedOn: "similar" },
    { score: matchScore(query, target.answer, corpus) * 0.5, matchedOn: "answer" },
  ];

  return candidates.sort((a, b) => b.score - a.score || RANK[b.matchedOn] - RANK[a.matchedOn])[0];
}
