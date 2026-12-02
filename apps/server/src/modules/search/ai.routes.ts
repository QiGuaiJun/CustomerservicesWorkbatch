import { Router } from "express";
import { z } from "zod";
import { generateAnswer } from "./generate";
import { recordAdopt, searchKnowledge } from "./search.service";

export const aiRoutes = Router();

const searchSchema = z.object({
  query: z.string().trim().min(1, "请输入客户问题"),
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
    const { query } = searchSchema.parse(req.body);
    const hits = await searchKnowledge(query);
    const answer = await generateAnswer(query, hits);
    res.json({ query, hits, answer });
  } catch (err) {
    next(err);
  }
});

aiRoutes.post("/adopt", (req, res) => {
  const data = adoptSchema.parse(req.body);
  recordAdopt(data);
  res.json({ ok: true });
});
