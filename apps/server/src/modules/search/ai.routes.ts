import { Router } from "express";
import { z } from "zod";
import type { SearchHit } from "@csw/shared";
import { generateAnswer, generateGeneralAnswer, isNonBusinessQuery, rewriteAnswerTone } from "./generate";
import { isReliable, recordAdopt, searchKnowledgeRaw } from "./search.service";
import { rerankDocHits, rerankQaHits, understandQuery } from "./rerank";
import { getProductsByIds, searchProductsByQuery } from "../product/product.repo";
import { searchDocChunks } from "../knowledge/knowledge.repo";

export const aiRoutes = Router();

const searchSchema = z.object({
  query: z.string().trim().min(1, "请输入客户问题"),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1),
      }),
    )
    .max(8)
    .optional(),
  naturalMedical: z.boolean().optional(),
});

const rewriteSchema = z.object({
  text: z.string().trim().min(1, "待改写文本不能为空"),
  tone: z.enum(["friendly", "concise", "professional"]),
  medical: z.boolean().optional(),
});

const adoptSchema = z.object({
  query: z.string().trim().min(1),
  qaId: z.string().trim().min(1),
  score: z.number().min(0).max(1),
  matchedOn: z.enum(["question", "similar", "answer", "vector"]).default("question"),
  consultationNo: z.string().optional(),
});

function mergeCandidates(primary: SearchHit[], secondary: SearchHit[], max = 8): SearchHit[] {
  const byId = new Map<string, SearchHit>();
  for (const h of [...primary, ...secondary]) {
    const prev = byId.get(h.qa.id);
    if (!prev || h.score > prev.score) {
      byId.set(h.qa.id, h);
    }
  }
  return [...byId.values()].sort((a, b) => b.score - a.score).slice(0, max);
}

aiRoutes.post("/search", async (req, res, next) => {
  try {
    const { query, history, naturalMedical } = searchSchema.parse(req.body);
    const nonBizRaw = isNonBusinessQuery(query);

    // 第一阶段：静默理解用户真实诉求与检索扩写词
    const understood = nonBizRaw
      ? { intent: query, product: "", rewrittenQuery: query, isPrivateContact: false }
      : await understandQuery(query);

    // 粗召回：原问 + 诉求扩写问双路召回，确保真正回答诉求的 QA 进入候选池
    const rawPrimary = await searchKnowledgeRaw(query, 10);
    const rawExpanded =
      understood.rewrittenQuery && understood.rewrittenQuery !== query
        ? await searchKnowledgeRaw(understood.rewrittenQuery, 10)
        : [];
    const mergedCandidates = mergeCandidates(rawPrimary, rawExpanded, 12);

    // 第二阶段：按真实诉求逐条精排打分，直接过滤 < 60% 的跑题条目
    const { hits } = nonBizRaw
      ? { hits: [] as SearchHit[] }
      : await rerankQaHits(query, understood, mergedCandidates, 5);

    const nonBiz = nonBizRaw && !isReliable(hits);
    const rawDocPrimary = nonBiz ? [] : searchDocChunks({ query, docKind: "all", limit: 6, minScore: 0.45 });
    const rawDocByProduct =
      !nonBiz && understood.product
        ? searchDocChunks({ query: understood.product, docKind: "all", limit: 6, minScore: 0.45 })
        : [];
    const docByKey = new Map<string, (typeof rawDocPrimary)[number]>();
    for (const d of [...rawDocPrimary, ...rawDocByProduct]) {
      const k = `${d.docNo}:${d.sectionPath}:${d.pageNo ?? 0}`;
      const prev = docByKey.get(k);
      if (!prev || d.score > prev.score) docByKey.set(k, d);
    }
    const mergedRawDocs = [...docByKey.values()].sort((a, b) => b.score - a.score).slice(0, 6);
    const docHits = nonBiz ? [] : await rerankDocHits(query, understood, mergedRawDocs);

    // 医药古籍（docKind === "medical"）仅作为右侧内部查阅参考，严禁直接喂给 AI 生成对外客服回复
    const productDocHits = docHits.filter((d) => d.docKind === "product");

    // 仅当有真实 QA / 产品说明书命中或明确问及具体产品（非联系方式未命中）时才展示关联商品
    const hasEvidence = hits.length > 0 || productDocHits.length > 0;
    const productIds = hits
      .map((h) => h.qa.relatedProductId)
      .filter((id): id is string => Boolean(id));
    const boundProducts = hasEvidence ? getProductsByIds(productIds) : [];
    const productSearchText = understood.product || query;
    const queriedProducts =
      !nonBiz && !understood.isPrivateContact && (hasEvidence || Boolean(understood.product))
        ? searchProductsByQuery(productSearchText, 4)
        : [];
    const seen = new Set(boundProducts.map((p) => p.youzanProductId));
    const relatedProducts = [
      ...boundProducts,
      ...queriedProducts.filter((p) => !seen.has(p.youzanProductId)),
    ].slice(0, 6);

    const answer = await generateAnswer(query, hits, {
      docHits: productDocHits,
      products: hasEvidence ? queriedProducts : [],
      history,
      naturalMedical: naturalMedical ?? true,
      // 严格「未命中即留白」：未命中时不自动生成通用 AI 猜测，仅由客服按需手动点击
      autoGeneralFallback: false,
    });
    res.json({ query, hits, answer, relatedProducts, docHits });
  } catch (err) {
    next(err);
  }
});

/** 一键换语气润色（更亲切 / 更简洁 / 更专业） */
aiRoutes.post("/rewrite", async (req, res, next) => {
  try {
    const { text, tone, medical } = rewriteSchema.parse(req.body);
    const result = await rewriteAnswerTone(text, tone, medical ?? false);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/** 方案 B：按需手动调用 AI 通用参考草稿（不自动触发，节省模型额度） */
aiRoutes.post("/general", async (req, res, next) => {
  try {
    const { query } = searchSchema.parse(req.body);
    const answer = await generateGeneralAnswer(query);
    res.json({ query, answer });
  } catch (err) {
    next(err);
  }
});

aiRoutes.post("/adopt", (req, res) => {
  const data = adoptSchema.parse(req.body);
  recordAdopt(data);
  res.json({ ok: true });
});
