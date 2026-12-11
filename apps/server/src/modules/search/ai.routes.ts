import { Router } from "express";
import { z } from "zod";
import { generateAnswer, generateGeneralAnswer, isNonBusinessQuery, rewriteAnswerTone } from "./generate";
import { isReliable, recordAdopt, searchKnowledge } from "./search.service";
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

aiRoutes.post("/search", async (req, res, next) => {
  try {
    const { query, history, naturalMedical } = searchSchema.parse(req.body);
    const hits = await searchKnowledge(query);
    const nonBiz = isNonBusinessQuery(query) && !isReliable(hits);
    const docHits = nonBiz ? [] : searchDocChunks({ query, docKind: "all", limit: 4, minScore: 0.4 });
    const productIds = hits
      .map((h) => h.qa.relatedProductId)
      .filter((id): id is string => Boolean(id));
    const boundProducts = getProductsByIds(productIds);
    const queriedProducts = nonBiz ? [] : searchProductsByQuery(query, 4);
    const seen = new Set(boundProducts.map((p) => p.youzanProductId));
    const relatedProducts = [
      ...boundProducts,
      ...queriedProducts.filter((p) => !seen.has(p.youzanProductId)),
    ].slice(0, 6);

    const answer = await generateAnswer(query, hits, {
      docHits,
      products: queriedProducts,
      history,
      naturalMedical: naturalMedical ?? true,
      autoGeneralFallback: true,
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
