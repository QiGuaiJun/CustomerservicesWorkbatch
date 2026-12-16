import { existsSync } from "node:fs";
import { resolve } from "node:path";
import cors from "cors";
import express, { type NextFunction, type Request, type Response, Router } from "express";
import { ZodError } from "zod";
import { projectRoot } from "./db/client";
import { HttpError } from "./infra/http";
import { requireAuth } from "./infra/auth";
import { authRoutes } from "./modules/auth/auth.routes";
import { qaRoutes } from "./modules/qa/qa.routes";
import { consultationRoutes } from "./modules/consultation/consultation.routes";
import { aiRoutes } from "./modules/search/ai.routes";
import { dashboardRoutes } from "./modules/dashboard/dashboard.routes";
import { exchangeRoutes } from "./modules/exchange/exchange.routes";
import { modelRoutes } from "./modules/model/model.routes";
import { importRoutes } from "./modules/import/import.routes";
import { indexRoutes } from "./modules/search/index.routes";
import { feedbackRoutes } from "./modules/feedback/feedback.routes";
import { productRoutes } from "./modules/product/product.routes";
import { recommendationRoutes } from "./modules/recommendation/recommendation.routes";
import { analyticsRoutes } from "./modules/analytics/analytics.routes";
import { knowledgeRoutes } from "./modules/knowledge/knowledge.routes";
import { qualityRoutes } from "./modules/quality/quality.routes";

export const app = express();

app.set("trust proxy", 1);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "30mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "csw-server" });
});

app.use("/api/auth", authRoutes);

/** 业务接口统一要求登录，操作人从会话取，不再信任请求头 */
const protectedApi = Router();
protectedApi.use(requireAuth);
protectedApi.use("/qa", qaRoutes);
protectedApi.use("/consultations", consultationRoutes);
protectedApi.use("/ai", aiRoutes);
protectedApi.use("/dashboard", dashboardRoutes);
protectedApi.use("/exchange", exchangeRoutes);
protectedApi.use("/models", modelRoutes);
protectedApi.use("/import", importRoutes);
protectedApi.use("/index", indexRoutes);
protectedApi.use("/feedback", feedbackRoutes);
protectedApi.use("/products", productRoutes);
protectedApi.use("/recommendations", recommendationRoutes);
protectedApi.use("/analytics", analyticsRoutes);
protectedApi.use("/knowledge", knowledgeRoutes);
protectedApi.use("/quality", qualityRoutes);
app.use("/api", protectedApi);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "not_found", message: "接口不存在" });
});

// 生产单端口托管：构建后直接由后端提供前端静态页面与 SPA 路由回退
const webDistDir = resolve(projectRoot, "apps/web/dist");
if (existsSync(resolve(webDistDir, "index.html"))) {
  app.use(express.static(webDistDir, { maxAge: "1h", index: false }));
  app.get("*", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.sendFile(resolve(webDistDir, "index.html"));
  });
}

app.use((_req, res) => {
  res.status(404).json({ error: "not_found", message: "接口不存在" });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "validation_error",
      message: err.issues[0]?.message ?? "参数校验失败",
      details: err.issues,
    });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : "服务器内部错误";
  console.error("[unhandled]", err);
  res.status(400).json({ error: "request_failed", message });
});
