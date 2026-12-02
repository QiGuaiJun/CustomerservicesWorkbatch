import { Router } from "express";
import { requireManager } from "../../infra/auth";
import { clearIndex, indexStatus, rebuildIndex } from "./vector";

export const indexRoutes = Router();

indexRoutes.get("/status", (_req, res) => {
  res.json(indexStatus());
});

indexRoutes.post("/rebuild", async (req, res, next) => {
  try {
    requireManager(req);
    const result = await rebuildIndex();
    res.json({ ...result, status: indexStatus() });
  } catch (err) {
    next(err);
  }
});

indexRoutes.delete("/", (req, res, next) => {
  try {
    requireManager(req);
    clearIndex();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
