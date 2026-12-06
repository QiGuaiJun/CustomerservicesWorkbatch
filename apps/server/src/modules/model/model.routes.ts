import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../../infra/http";
import { currentAgent, requireManager } from "../../infra/auth";
import { breakerStatus, resetBreaker } from "./failover";
import { aiCallSummary } from "./ai-log.repo";
import * as repo from "./model.repo";

export const modelRoutes = Router();

const createSchema = z.object({
  name: z.string().trim().min(1, "请填写模型名称"),
  baseUrl: z.string().trim().url("地址格式不正确").min(1),
  model: z.string().trim().min(1, "请填写模型标识"),
  apiKey: z.string().optional(),
  purpose: z.enum(["generate", "embed"]).default("generate"),
  temperature: z.number().min(0).max(2).optional(),
  enabled: z.boolean().optional(),
});

const updateSchema = z.object({
  name: z.string().trim().min(1).optional(),
  baseUrl: z.string().trim().url("地址格式不正确").optional(),
  model: z.string().trim().min(1).optional(),
  apiKey: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  enabled: z.boolean().optional(),
});

// 模型配置属于系统级设置，仅管理人员可读写
modelRoutes.use((req, _res, next) => {
  requireManager(req);
  next();
});

modelRoutes.get("/", (_req, res) => {
  res.json({ items: repo.listModels() });
});

/**
 * 熔断状态：模型服务挂掉后，运维需要知道「现在是模型坏了，还是知识库没内容」。
 * 放在 /models 下因为它描述的就是模型配置的运行态。
 */
modelRoutes.get("/breakers", (_req, res) => {
  res.json({ items: breakerStatus() });
});

/** 手动复位：确认模型已恢复后不必等 5 分钟冷却 */
modelRoutes.post("/breakers/:id/reset", (req, res) => {
  resetBreaker(req.params.id);
  res.json({ ok: true });
});

/**
 * G13 调用留痕汇总：回答「这个月模型花了多少 Token、平均多慢、
 * 是不是有模型在频繁失败」这三个运维问题。
 */
modelRoutes.get("/usage", (req, res) => {
  const limit = Number.parseInt(typeof req.query.limit === "string" ? req.query.limit : "20", 10);
  res.json(aiCallSummary(Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 100) : 20));
});

modelRoutes.post("/", (req, res) => {
  const data = createSchema.parse(req.body);
  res.status(201).json(repo.createModel(data));
});

modelRoutes.patch("/:id", (req, res) => {
  const data = updateSchema.parse(req.body);
  const item = repo.updateModel(req.params.id, data);
  if (!item) throw new HttpError(404, "模型配置不存在", "not_found");
  res.json(item);
});

modelRoutes.delete("/:id", (req, res) => {
  currentAgent(req);
  if (!repo.removeModel(req.params.id)) throw new HttpError(404, "模型配置不存在", "not_found");
  res.json({ ok: true });
});

modelRoutes.post("/:id/default", (req, res) => {
  const item = repo.setDefaultModel(req.params.id);
  if (!item) throw new HttpError(404, "模型配置不存在", "not_found");
  res.json(item);
});

modelRoutes.post("/:id/test", async (req, res, next) => {
  try {
    const row = repo.getModelRow(req.params.id);
    if (!row) throw new HttpError(404, "模型配置不存在", "not_found");
    const provider = repo.buildProviderFromRow(row);

    const ping = await provider.ping();
    // 连通后再预热一次：本地模型冷启动可能耗时一分钟，提前加载避免首问超时
    const warmup = ping.ok ? await provider.warmup() : { ok: false, latencyMs: 0, message: "未连通，跳过预热" };

    res.json({
      id: row.id,
      model: row.model,
      baseUrl: row.base_url,
      ...ping,
      warmup,
    });
  } catch (err) {
    next(err);
  }
});
