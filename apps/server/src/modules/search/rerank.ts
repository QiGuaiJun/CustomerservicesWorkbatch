import type { DocSearchHit, SearchHit } from "@csw/shared";
import { withFailover } from "../model/failover";
import type { ChatMessage } from "../../infra/llm/provider";

export interface UnderstoodQuery {
  intent: string;
  product: string;
  rewrittenQuery: string;
  isPrivateContact: boolean;
}

const PRIVATE_CONTACT_RE = /(客服电话|电话是多少|联系电话|服务热线|售后电话|投诉电话|手机号|微信号|门店地址|公司地址|官方邮箱)/;

const UNDERSTAND_PROMPT = `你是森山医药健康电商客服系统的「问题意图理解器」。
请分析客户提问的真实诉求，只输出一个合法 JSON 对象（不要 markdown 代码块，不要任何解释）：
{
  "intent": "用一句话精准概括客户真正想问的核心诉求",
  "product": "涉及的产品名称（如 铁皮枫斗冲剂 / 枫斗胶囊 / 灵芝孢子粉；未提及产品则为空字符串）",
  "rewrittenQuery": "适合知识库检索的完整关键词与同义表达（用空格分隔，例如：铁皮枫斗冲剂 怎么吃 服用方法 每日用量 冲泡水温 什么时间吃）",
  "isPrivateContact": false
}
规则：
- 若客户询问客服电话、热线、微信号、门店地址等企业专属联系方式，isPrivateContact 必须为 true。
- rewrittenQuery 要补全口语简称的真实含义（如“冲剂怎么吃”→补全“铁皮枫斗冲剂 服用方法 每日几包 水温 饭前饭后 什么时间服用”）。`;

const RERANK_QA_PROMPT = `你是森山医药健康客服知识库的「严格相关性裁判」。
请根据【客户原话】与【真实诉求】，逐条评判每条候选 QA 能否直接、准确地回答客户的真实诉求，给出 0–100 的整数匹配度分数。

严格打分标准：
- 90–100：该条 QA 的问题与答案直接、完整地回答了客户的真实诉求（例如问「怎么吃」，QA 给出早晚几包、水温、水量、饭前饭后等通用用法；问「孕妇能喝吗」，QA 明确回答孕妇能否服用）；
- 70–89：该条 QA 的答案能回答客户的主要诉求或高度直接相关；
- 20–45：答非所问或适用对象错配，必须严厉压低分数：
  1) 客户问通用问题（如「冲剂怎么吃」，未提任何疾病/症状），而 QA 是针对特定疾病或特殊人群的（如「胃溃疡」「咳嗽」「糖尿病」「拉肚子」），必须打 ≤40 分！
  2) 客户问特定人群或症状（如「孕妇能喝吗」），而 QA 问的是其他不相关的人群/场景（如「年轻人」「空腹」「气血虚」「胃溃疡」），必须打 ≤35 分！
  3) 客户问「客服电话是多少」，任何不涉及电话号码的 QA 必须打 0–10 分！
- 0–19：完全无关。

只输出一个 JSON 对象，按每条实际相关性拉开分差（不要给多条打相同分数，不要 markdown 代码块，不要解释）：
{"scores":[{"id":"QA-A","score":95},{"id":"QA-B","score":35},{"id":"QA-C","score":10}]}`;

const RERANK_DOC_PROMPT = `你是森山医药健康知识库的「资料片段相关性裁判」。
请根据【客户原话】与【真实诉求】，逐条评判每个内部资料片段能否直接回答客户的真实诉求，给出 0–100 的整数分数：
- 80–100：片段内容直接包含能回答该诉求的具体信息；
- 60–79：片段内容部分回答该诉求；
- 0–55：仅产品名相同但未回答具体诉求，或完全无关。

只输出一个 JSON 对象（不要 markdown 代码块，不要解释）：
{"scores":[{"idx":0,"score":85}]}`;

function extractJsonObject(raw: string): Record<string, unknown> | null {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) text = fence[1].trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * 第一阶段：理解用户的真实诉求与检索改写词。
 * 若本地/云端模型不可用，自动降级为规则兜底，不阻塞检索。
 */
export async function understandQuery(query: string): Promise<UnderstoodQuery> {
  const trimmed = query.trim();
  const fallback: UnderstoodQuery = {
    intent: trimmed,
    product: "",
    rewrittenQuery: trimmed,
    isPrivateContact: PRIVATE_CONTACT_RE.test(trimmed),
  };
  if (!trimmed) return fallback;

  const messages: ChatMessage[] = [
    { role: "system", content: UNDERSTAND_PROMPT },
    { role: "user", content: `客户原话：${trimmed}` },
  ];

  const res = await withFailover(
    "generate",
    async (resolved) => {
      try {
        const out = await resolved.provider.chat(messages, { temperature: 0 });
        const parsed = extractJsonObject(out.content);
        if (!parsed) return { ok: false as const, error: "意图 JSON 解析失败", transport: false };
        return { ok: true as const, value: { parsed, usage: out.usage } };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : "意图理解调用失败",
          transport: true,
        };
      }
    },
    { usageOf: (v) => v.usage },
  );

  if (!res.value) return fallback;

  const p = res.value.parsed;
  const intent = typeof p.intent === "string" && p.intent.trim() ? p.intent.trim() : trimmed;
  const product = typeof p.product === "string" ? p.product.trim() : "";
  const rewrittenQuery =
    typeof p.rewrittenQuery === "string" && p.rewrittenQuery.trim() ? p.rewrittenQuery.trim() : trimmed;
  const isPrivateContact =
    Boolean(p.isPrivateContact) || PRIVATE_CONTACT_RE.test(trimmed) || PRIVATE_CONTACT_RE.test(intent);

  return { intent, product, rewrittenQuery, isPrivateContact };
}

export const RERANK_DISPLAY_MIN = 0.6;
export const RERANK_RELIABLE_MIN = 0.7;

function normalizeForExact(text: string): string {
  return text
    .replace(/^【[^】]+】\s*/, "")
    .replace(/[？?！!。，,、；;：:\s]/g, "")
    .toLowerCase();
}

function isExactQaMatch(query: string, qa: SearchHit["qa"]): boolean {
  const nq = normalizeForExact(query);
  if (nq.length < 2) return false;
  if (normalizeForExact(qa.question) === nq) return true;
  return qa.similar.some((s) => normalizeForExact(s) === nq);
}

/**
 * 第二阶段：按「真实诉求能否被该 QA 答案解决」逐条精排打分，
 * 过滤掉 < 60% 的跑题/弱相关条目，返回真正准确的匹配度百分比。
 * 若客户原话与标准问/相似问 100% 精准一致，直接锁定 100% 匹配度。
 */
export async function rerankQaHits(
  query: string,
  understood: UnderstoodQuery,
  candidates: SearchHit[],
  limit = 5,
): Promise<{ hits: SearchHit[]; reranked: boolean }> {
  if (candidates.length === 0) return { hits: [], reranked: false };

  // 将 100% 精准原问/相似问匹配置顶，避免被截断出精排候选池
  const exactIds = new Set(candidates.filter((h) => isExactQaMatch(query, h.qa)).map((h) => h.qa.id));
  const ordered = [
    ...candidates.filter((h) => exactIds.has(h.qa.id)),
    ...candidates.filter((h) => !exactIds.has(h.qa.id)),
  ];
  const topCandidates = ordered.slice(0, 8);
  const candidateLines = topCandidates
    .map(
      (h) =>
        `id=${h.qa.id} | 问题：${h.qa.question} | 答案：${h.qa.answer.replace(/\s+/g, " ").slice(0, 140)}`,
    )
    .join("\n");

  const messages: ChatMessage[] = [
    { role: "system", content: RERANK_QA_PROMPT },
    {
      role: "user",
      content: `【客户原话】：${query}\n【真实诉求】：${understood.intent}${understood.product ? `\n【涉及产品】：${understood.product}` : ""}\n\n候选 QA：\n${candidateLines}`,
    },
  ];

  const res = await withFailover(
    "generate",
    async (resolved) => {
      try {
        const out = await resolved.provider.chat(messages, { temperature: 0 });
        const parsed = extractJsonObject(out.content);
        if (!parsed || !Array.isArray(parsed.scores)) {
          return { ok: false as const, error: "精排 JSON 解析失败", transport: false };
        }
        return { ok: true as const, value: { scores: parsed.scores as unknown[], usage: out.usage } };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : "精排调用失败",
          transport: true,
        };
      }
    },
    { usageOf: (v) => v.usage },
  );

  if (!res.value) {
    // 模型不可用时，若为企业联系方式提问且候选里不含电话关键词，直接返回空避免误导
    if (understood.isPrivateContact) {
      const contactOnly = topCandidates.filter((h) => /(电话|热线|400|联系|微信)/.test(`${h.qa.question}${h.qa.answer}`));
      return { hits: contactOnly.slice(0, limit), reranked: false };
    }
    return { hits: topCandidates.filter((h) => h.score >= 0.62).slice(0, limit), reranked: false };
  }

  const scoreMap = new Map<string, number>();
  for (const item of res.value.scores) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as { id?: unknown; score?: unknown };
    if (typeof rec.id === "string" && typeof rec.score === "number" && Number.isFinite(rec.score)) {
      const clamped = Math.max(0, Math.min(100, Math.round(rec.score))) / 100;
      scoreMap.set(rec.id, clamped);
    }
  }

  const rerankedHits = topCandidates
    .map((h): SearchHit => {
      const llmScore = exactIds.has(h.qa.id) ? 1 : (scoreMap.get(h.qa.id) ?? 0);
      const finalScore = Number(llmScore.toFixed(4));
      return {
        ...h,
        score: finalScore,
        vectorScore: finalScore,
      };
    })
    .filter((h) => h.score >= RERANK_DISPLAY_MIN)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return { hits: rerankedHits, reranked: true };
}

/**
 * 确定性诉求-字段一致性校验：
 * 防止客户问「功效/作用」，而产品说明书只命中「成分/规格/用法」（正文完全没写功效）时被小模型误判高分。
 */
function docAnswersQueryIntent(query: string, doc: DocSearchHit): boolean {
  const q = query.trim();
  const content = doc.content;

  // 客户明确问「功效/作用/好处/效果」，正文必须真的包含功效/作用/调节/改善/增强/免疫等表述
  if (/(功效|作用|好处|效果|主治|有什么用|能治|改善什么)/.test(q)) {
    const hasEfficacyInfo = /(功效|作用|保健功能|增强免疫|免疫调节|缓解|改善|调节|延缓|抗疲劳|补益|滋补|主[：: ]|益气|养阴|补肾|健脾|安神)/.test(
      content,
    );
    if (!hasEfficacyInfo) return false;
  }

  return true;
}

/**
 * 对产品说明书/医药书库候选片段做严格相关性过滤，防止未命中时把不相关资料塞进参考回复。
 */
export async function rerankDocHits(
  query: string,
  understood: UnderstoodQuery,
  docHits: DocSearchHit[],
): Promise<DocSearchHit[]> {
  if (docHits.length === 0) return [];

  if (understood.isPrivateContact) {
    const contactDocs = docHits.filter((d) => /(电话|热线|400|联系|微信|地址)/.test(d.content));
    if (contactDocs.length === 0) return [];
  }

  const intentMatchedDocs = docHits.filter((d) => docAnswersQueryIntent(query, d));
  if (intentMatchedDocs.length === 0) return [];

  const topDocs = intentMatchedDocs.slice(0, 4);
  const lines = topDocs
    .map(
      (d, idx) =>
        `idx=${idx} | 文档：《${d.docName}》${d.sectionPath} | 内容：${d.content.replace(/\s+/g, " ").slice(0, 180)}`,
    )
    .join("\n");

  const messages: ChatMessage[] = [
    { role: "system", content: RERANK_DOC_PROMPT },
    {
      role: "user",
      content: `【客户原话】：${query}\n【真实诉求】：${understood.intent}\n\n内部资料片段：\n${lines}`,
    },
  ];

  const res = await withFailover(
    "generate",
    async (resolved) => {
      try {
        const out = await resolved.provider.chat(messages, { temperature: 0 });
        const parsed = extractJsonObject(out.content);
        if (!parsed || !Array.isArray(parsed.scores)) {
          return { ok: false as const, error: "资料精排解析失败", transport: false };
        }
        return { ok: true as const, value: { scores: parsed.scores as unknown[], usage: out.usage } };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : "资料精排失败",
          transport: true,
        };
      }
    },
    { usageOf: (v) => v.usage },
  );

  if (!res.value) {
    return topDocs.filter((d) => d.score >= 0.55);
  }

  const scoreMap = new Map<number, number>();
  for (const item of res.value.scores) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as { idx?: unknown; score?: unknown };
    if (typeof rec.idx === "number" && typeof rec.score === "number" && Number.isFinite(rec.score)) {
      scoreMap.set(rec.idx, Math.max(0, Math.min(100, Math.round(rec.score))) / 100);
    }
  }

  return topDocs
    .map((d, idx) => ({ ...d, score: Number((scoreMap.get(idx) ?? 0).toFixed(4)) }))
    .filter((d) => d.score >= RERANK_DISPLAY_MIN)
    .sort((a, b) => b.score - a.score);
}
