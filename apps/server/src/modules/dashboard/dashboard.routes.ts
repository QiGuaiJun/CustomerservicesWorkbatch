import { Router } from "express";
import { nowText, type OverviewMetrics } from "@csw/shared";
import { db } from "../../db/client";
import { pendingOutboxCount } from "../../infra/outbox";
import { consultStats } from "../consultation/consultation.repo";
import { pendingFeedbackCount } from "../feedback/feedback.repo";
import { qaStats } from "../qa/qa.repo";

export const dashboardRoutes = Router();

/**
 * B05 热门问题。
 *
 * 按 PRD 要求「先做精确匹配聚合，不做聚类」：直接按问题原文分组计数。
 * 只统计近 30 天已解决/待处理的非删除记录——把已删除的算进去会让
 * 客服看到「没人问过的问题排第一」。
 */
interface HotQuestion {
  question: string;
  count: number;
  lastAskedAt: string;
}

function hotQuestions(days: number, limit: number): HotQuestion[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT question, COUNT(*) AS c, MAX(created_at) AS last_at
       FROM consultation
       WHERE deleted_at IS NULL AND created_at >= ?
       GROUP BY question
       ORDER BY c DESC, last_at DESC
       LIMIT ?`,
    )
    .all(since, limit) as Array<{ question: string; c: number; last_at: string }>;
  return rows.map((r) => ({ question: r.question, count: r.c, lastAskedAt: r.last_at }));
}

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

dashboardRoutes.get("/hot-questions", (req, res) => {
  const days = Number.parseInt(typeof req.query.days === "string" ? req.query.days : "30", 10);
  const limit = Number.parseInt(typeof req.query.limit === "string" ? req.query.limit : "8", 10);
  res.json({
    days: Number.isFinite(days) ? days : 30,
    items: hotQuestions(Number.isFinite(days) ? days : 30, Number.isFinite(limit) ? Math.min(limit, 30) : 8),
    pendingFeedback: pendingFeedbackCount(),
  });
});
