import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Router } from "express";
import { projectRoot } from "../../db/client";
import { HttpError } from "../../infra/http";
import { BACKUP_KEEP, createBackup, listBackups } from "../../infra/backup";
import { exchangeStatus, exportSnapshot } from "./exchange.service";

const ALLOWED_EXPORT_FILES = new Set([
  "qa.csv",
  "consultation.csv",
  "qa_match.csv",
  "product.csv",
  "recommendation.csv",
  "manifest.json",
]);

export const exchangeRoutes = Router();

exchangeRoutes.get("/status", (_req, res) => {
  res.json(exchangeStatus());
});

exchangeRoutes.post("/export", (_req, res) => {
  const result = exportSnapshot();
  res.json(result);
});

exchangeRoutes.get("/download/:packageId/:fileName", (req, res) => {
  const { packageId, fileName } = req.params;
  if (!/^[0-9_]+$/.test(packageId) || !ALLOWED_EXPORT_FILES.has(fileName)) {
    throw new HttpError(400, "非法导出文件路径");
  }
  const absPath = resolve(projectRoot, "data/exchange/out", packageId, fileName);
  if (!existsSync(absPath)) {
    throw new HttpError(404, "导出文件不存在", "not_found");
  }
  const content = readFileSync(absPath);
  const isJson = fileName.endsWith(".json");
  res.setHeader("Content-Type", isJson ? "application/json; charset=utf-8" : "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(`${packageId}_${fileName}`)}`,
  );
  res.send(content);
});

exchangeRoutes.get("/backups", (_req, res) => {
  res.json({ items: listBackups(), keep: BACKUP_KEEP });
});

exchangeRoutes.post("/backup", (_req, res) => {
  res.json(createBackup());
});
