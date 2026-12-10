import { Router } from "express";
import { z } from "zod";
import { RECOMMEND_RESULTS, SEND_CHANNELS, SENT_STATUSES } from "@csw/shared";
import { currentAgent } from "../../infra/auth";
import { HttpError } from "../../infra/http";
import { getProduct, listRelatedQasForProduct } from "../product/product.repo";
import {
  createRecommendation,
  getRecommendation,
  listRecommendations,
  recordRecommendationCopy,
  updateRecommendation,
} from "./recommendation.repo";
import { generateRecommendScript } from "./script.service";

export const recommendationRoutes = Router();

const createSchema = z.object({
  youzanProductId: z.string().trim().min(1, "请选择商品"),
  consultationNo: z.string().trim().max(64).nullable().optional(),
  recommendScript: z.string().max(4000).optional(),
});

const scriptSchema = z.object({
  youzanProductId: z.string().trim().min(1, "请选择商品"),
  customerQuestion: z.string().max(1000).optional(),
  useAi: z.boolean().optional(),
});

const copySchema = z.object({
  target: z.enum(["script", "link"]),
});

const patchSchema = z.object({
  recommendScript: z.string().max(4000).optional(),
  sentStatus: z.enum(SENT_STATUSES).optional(),
  sendChannel: z.enum(SEND_CHANNELS).nullable().optional(),
  recommendResult: z.enum(RECOMMEND_RESULTS).optional(),
});

recommendationRoutes.get("/", (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  const result = listRecommendations({
    keyword: typeof req.query.keyword === "string" ? req.query.keyword : undefined,
    consultationNo: typeof req.query.consultationNo === "string" ? req.query.consultationNo : undefined,
    agentId: typeof req.query.agentId === "string" ? req.query.agentId : undefined,
    sentStatus: typeof req.query.sentStatus === "string" ? req.query.sentStatus : undefined,
    recommendResult: typeof req.query.recommendResult === "string" ? req.query.recommendResult : undefined,
    dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
    dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
    page: Number.isFinite(page) ? page : 1,
    pageSize: Number.isFinite(pageSize) ? pageSize : 20,
  });
  res.json(result);
});

recommendationRoutes.post("/script", async (req, res, next) => {
  try {
    const body = scriptSchema.parse(req.body);
    const product = getProduct(body.youzanProductId);
    if (!product) throw new HttpError(404, "商品不存在", "product_not_found");
    const relatedQas = listRelatedQasForProduct(product.youzanProductId);
    const result = await generateRecommendScript(product, relatedQas, body.customerQuestion, body.useAi ?? false);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

recommendationRoutes.post("/", (req, res) => {
  const agent = currentAgent(req);
  const body = createSchema.parse(req.body);
  const item = createRecommendation({
    youzanProductId: body.youzanProductId,
    consultationNo: body.consultationNo ?? null,
    recommendScript: body.recommendScript,
    agentId: agent.id,
  });
  res.status(201).json({ item });
});

recommendationRoutes.get("/:no", (req, res) => {
  const item = getRecommendation(req.params.no);
  if (!item) throw new HttpError(404, "推荐记录不存在", "not_found");
  res.json({ item });
});

recommendationRoutes.post("/:no/copy", (req, res) => {
  const { target } = copySchema.parse(req.body);
  const item = recordRecommendationCopy(req.params.no, target);
  res.json({ item });
});

recommendationRoutes.patch("/:no", (req, res) => {
  const agent = currentAgent(req);
  const patch = patchSchema.parse(req.body);
  const item = updateRecommendation(req.params.no, patch, agent);
  res.json({ item });
});
