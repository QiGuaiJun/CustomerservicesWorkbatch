import { Router } from "express";
import { z } from "zod";
import { requireManager } from "../../infra/auth";
import { commitImport, listImportableFiles, previewImport } from "./import.service";

export const importRoutes = Router();

const kindSchema = z.enum(["qa", "similar"]).default("qa");

const previewSchema = z.object({
  filePath: z.string().trim().min(1, "请填写文件路径"),
  sheetName: z.string().trim().optional(),
  kind: kindSchema,
});

const commitSchema = previewSchema.extend({
  strategy: z.enum(["insert-only", "upsert"]).default("insert-only"),
  status: z.enum(["pending", "draft", "published"]).default("pending"),
});

// 导入会写入业务数据，仅管理人员可操作
importRoutes.use((req, _res, next) => {
  requireManager(req);
  next();
});

importRoutes.get("/files", (_req, res) => {
  res.json({ items: listImportableFiles() });
});

importRoutes.post("/preview", (req, res) => {
  const data = previewSchema.parse(req.body);
  res.json(previewImport(data.filePath, data.sheetName, data.kind));
});

importRoutes.post("/commit", (req, res) => {
  const data = commitSchema.parse(req.body);
  res.json(commitImport(data));
});
