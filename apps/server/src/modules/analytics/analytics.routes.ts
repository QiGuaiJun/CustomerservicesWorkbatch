import { Router } from "express";
import { nowText } from "@csw/shared";
import { buildAnalyticsExportCsv, drilldownConsultations, getAnalyticsSummary } from "./analytics.repo";

export const analyticsRoutes = Router();

function asStr(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

analyticsRoutes.get("/summary", (req, res) => {
  const data = getAnalyticsSummary({
    dateFrom: asStr(req.query.dateFrom),
    dateTo: asStr(req.query.dateTo),
  });
  res.json(data);
});

analyticsRoutes.get("/drilldown", (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  const data = drilldownConsultations({
    dateFrom: asStr(req.query.dateFrom),
    dateTo: asStr(req.query.dateTo),
    channel: asStr(req.query.channel),
    agentId: asStr(req.query.agentId),
    status: asStr(req.query.status),
    page: Number.isFinite(page) ? page : 1,
    pageSize: Number.isFinite(pageSize) ? pageSize : 20,
  });
  res.json(data);
});

analyticsRoutes.get("/export", (req, res) => {
  const dateFrom = asStr(req.query.dateFrom);
  const dateTo = asStr(req.query.dateTo);
  const csv = buildAnalyticsExportCsv({ dateFrom, dateTo });
  const stamp = nowText().slice(0, 10).replace(/-/g, "");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="analytics_${stamp}.csv"`);
  res.send(csv);
});
