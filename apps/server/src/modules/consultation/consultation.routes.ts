import { Router } from "express";
import { z } from "zod";
import { CHANNEL_LABEL, RESOLUTION_LABEL } from "@csw/shared";
import { HttpError } from "../../infra/http";
import { currentAgent, requireManager } from "../../infra/auth";
import { toCsv } from "../../infra/csv";
import * as repo from "./consultation.repo";

export const consultationRoutes = Router();

const createSchema = z.object({
  question: z.string().trim().min(1, "客户问题不能为空"),
  channel: z.enum(["wecom", "wechat", "phone"]),
  agentId: z.string().trim().min(1).optional(),
  customerLabel: z.string().nullish(),
  matchedQaIds: z.array(z.string()).optional(),
  adoptedAnswer: z.string().nullish(),
});

const updateSchema = z.object({
  resolutionStatus: z.enum(["pending", "resolved"]).optional(),
  resolutionNote: z.string().nullish(),
  adoptedAnswer: z.string().nullish(),
  matchedQaIds: z.array(z.string()).optional(),
});

function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function asInt(v: unknown): number | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
}

consultationRoutes.get("/", (req, res) => {
  const query: repo.ConsultQuery = {
    keyword: asString(req.query.keyword),
    status: asString(req.query.status),
    channel: asString(req.query.channel),
    agentId: asString(req.query.agentId),
    dateFrom: asString(req.query.dateFrom),
    dateTo: asString(req.query.dateTo),
    page: asInt(req.query.page),
    pageSize: asInt(req.query.pageSize),
  };
  const items = repo.listConsultations(query);
  res.json({
    items,
    total: repo.countConsultations(query),
    page: query.page ?? 1,
    pageSize: query.pageSize ?? items.length,
  });
});

/**
 * C08 按当前筛选条件导出 CSV。
 * 必须放在 "/:no" 之前，否则 "export" 会被当成咨询编号吃掉。
 */
consultationRoutes.get("/export", (req, res) => {
  const query: repo.ConsultQuery = {
    keyword: asString(req.query.keyword),
    status: asString(req.query.status),
    channel: asString(req.query.channel),
    agentId: asString(req.query.agentId),
    dateFrom: asString(req.query.dateFrom),
    dateTo: asString(req.query.dateTo),
  };
  const items = repo.listConsultations(query);
  const headers = ["咨询编号", "客户问题", "渠道", "客户标识", "负责人", "匹配QA编号", "采用答案", "处理状态", "解决时间", "处理备注", "创建时间", "更新时间"];
  const body = items.map((r) => [
    r.no,
    r.question,
    CHANNEL_LABEL[r.channel] ?? r.channel,
    r.customerLabel ?? "",
    r.agentName ?? r.agentId,
    r.matchedQaIds.join(", "),
    r.adoptedAnswer ?? "",
    RESOLUTION_LABEL[r.resolutionStatus] ?? r.resolutionStatus,
    r.resolvedAt ?? "",
    r.resolutionNote ?? "",
    r.createdAt,
    r.updatedAt,
  ]);

  // toCsv 内部已加 UTF-8 BOM 与 CRLF，此处不再重复加
  const csv = toCsv(headers, body);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="consultations-${stamp}.csv"`);
  res.send(csv);
});

consultationRoutes.get("/:no", (req, res) => {
  const item = repo.getConsultation(req.params.no);
  if (!item) throw new HttpError(404, "咨询记录不存在", "not_found");
  res.json(item);
});

consultationRoutes.post("/", (req, res) => {
  const data = createSchema.parse(req.body);
  const me = currentAgent(req);
  const item = repo.createConsultation({
    question: data.question,
    channel: data.channel,
    agentId: data.agentId ?? me.id,
    customerLabel: data.customerLabel ?? null,
    matchedQaIds: data.matchedQaIds,
    adoptedAnswer: data.adoptedAnswer ?? null,
  });
  res.status(201).json(item);
});

consultationRoutes.patch("/:no", (req, res) => {
  const data = updateSchema.parse(req.body);
  const me = currentAgent(req);
  const existing = repo.getConsultation(req.params.no);
  if (!existing) throw new HttpError(404, "咨询记录不存在", "not_found");

  // C05 编辑权限：客服只能改自己名下的记录，管理员可改全部
  if (me.role !== "manager" && existing.agentId !== me.id) {
    throw new HttpError(403, "只能修改本人负责的咨询记录", "forbidden");
  }

  const item = repo.updateConsultation(req.params.no, data);
  if (!item) throw new HttpError(404, "咨询记录不存在", "not_found");
  res.json(item);
});

/** C10 软删除，仅管理员；记录仍保留在库中，可从「已删除」视图恢复 */
consultationRoutes.delete("/:no", (req, res) => {
  const me = requireManager(req);
  const item = repo.softDeleteConsultation(req.params.no, me.id);
  if (!item) throw new HttpError(404, "咨询记录不存在", "not_found");
  res.json(item);
});

consultationRoutes.post("/:no/restore", (req, res) => {
  const me = requireManager(req);
  const item = repo.restoreConsultation(req.params.no, me.id);
  if (!item) throw new HttpError(404, "咨询记录不存在", "not_found");
  res.json(item);
});
