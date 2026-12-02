import { Router } from "express";
import { nowText, type OverviewMetrics } from "@csw/shared";
import { db } from "../../db/client";
import { pendingOutboxCount } from "../../infra/outbox";
import { consultStats } from "../consultation/consultation.repo";
import { qaStats } from "../qa/qa.repo";

export const dashboardRoutes = Router();

dashboardRoutes.get("/overview", (_req, res) => {
  const today = nowText().slice(0, 10);
  const consult = consultStats(today);
  const qa = qaStats();
  const lastAt = db.prepare("SELECT MAX(exported_at) AS at FROM outbox").get() as { at: string | null };

  const payload: OverviewMetrics = {
    todayConsult: consult.todayConsult,
    resolved: consult.resolved,
    pending: consult.pending,
    qaPublished: qa.published,
    pendingReviewQa: qa.pending,
    pendingExport: pendingOutboxCount(),
    lastSyncAt: lastAt.at ?? null,
    today,
  };

  res.json(payload);
});
