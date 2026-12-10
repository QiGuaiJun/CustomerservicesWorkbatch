import { Router } from "express";
import { z } from "zod";
import { requireManager } from "../../infra/auth";
import { HttpError } from "../../infra/http";
import {
  getQualityCheck,
  getQualityRules,
  listQualityChecks,
  reviewQualityCheck,
  saveQualityRules,
} from "./quality.repo";
import { evaluateConsultation, runQualitySampling } from "./quality.service";

export const qualityRoutes = Router();

const sampleSchema = z.object({
  sampleSize: z.number().int().min(1).max(30).optional(),
  consultationNos: z.array(z.string().trim().min(1)).max(30).optional(),
  useAi: z.boolean().optional(),
});

const adhocSchema = z.object({
  question: z.string().trim().min(1, "请填写客户问题"),
  answer: z.string().trim().min(1, "请填写待检回复"),
  useAi: z.boolean().optional(),
});

const reviewSchema = z.object({
  reviewState: z.enum(["confirmed_risk", "false_positive", "coached"]),
  reviewNote: z.string().max(500).optional(),
});

const rulesSchema = z.object({
  medicalForbiddenWords: z.array(z.string().trim().min(1)).optional(),
  attitudeWarningWords: z.array(z.string().trim().min(1)).optional(),
  highRiskScoreThreshold: z.number().int().min(30).max(95).optional(),
  highRiskMedicalThreshold: z.number().int().min(30).max(95).optional(),
  aiPromptTemplate: z.string().trim().min(10).max(4000).optional(),
});

qualityRoutes.get("/", (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  res.json(
    listQualityChecks({
      riskLevel: typeof req.query.riskLevel === "string" ? req.query.riskLevel : undefined,
      reviewState: typeof req.query.reviewState === "string" ? req.query.reviewState : undefined,
      agentId: typeof req.query.agentId === "string" ? req.query.agentId : undefined,
      keyword: typeof req.query.keyword === "string" ? req.query.keyword : undefined,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 20,
    }),
  );
});

qualityRoutes.get("/rules", (_req, res) => {
  res.json({ rules: getQualityRules() });
});

qualityRoutes.put("/rules", (req, res) => {
  requireManager(req);
  const patch = rulesSchema.parse(req.body);
  res.json({ rules: saveQualityRules(patch) });
});

qualityRoutes.post("/sample", async (req, res, next) => {
  try {
    requireManager(req);
    const body = sampleSchema.parse(req.body);
    const items = await runQualitySampling(body);
    res.status(201).json({ count: items.length, items });
  } catch (err) {
    next(err);
  }
});

/** 即时试检（不落库，方便管理员演练测试规则与提示词效果） */
qualityRoutes.post("/preview", async (req, res, next) => {
  try {
    const { question, answer, useAi } = adhocSchema.parse(req.body);
    const result = await evaluateConsultation(question, answer, useAi ?? false);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

qualityRoutes.get("/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(400, "无效的质检编号", "invalid_id");
  const item = getQualityCheck(id);
  if (!item) throw new HttpError(404, "质检记录不存在", "not_found");
  res.json({ item });
});

qualityRoutes.post("/:id/review", (req, res) => {
  const manager = requireManager(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(400, "无效的质检编号", "invalid_id");
  const { reviewState, reviewNote } = reviewSchema.parse(req.body);
  const item = reviewQualityCheck(id, reviewState, reviewNote ?? "", manager.id);
  res.json({ item });
});
