import { Router } from "express";
import { BACKUP_KEEP, createBackup, listBackups } from "../../infra/backup";
import { exchangeStatus, exportSnapshot } from "./exchange.service";

export const exchangeRoutes = Router();

exchangeRoutes.get("/status", (_req, res) => {
  res.json(exchangeStatus());
});

exchangeRoutes.post("/export", (_req, res) => {
  const result = exportSnapshot();
  res.json(result);
});

exchangeRoutes.get("/backups", (_req, res) => {
  res.json({ items: listBackups(), keep: BACKUP_KEEP });
});

exchangeRoutes.post("/backup", (_req, res) => {
  res.json(createBackup());
});
