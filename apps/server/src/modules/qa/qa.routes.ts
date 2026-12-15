import { Router } from "express";
import { z } from "zod";
import { QA_STATUS_LABEL, ymd } from "@csw/shared";
import { HttpError } from "../../infra/http";
import { currentAgent, requireManager } from "../../infra/auth";
import { toCsv } from "../../infra/csv";
import * as repo from "./qa.repo";

export const qaRoutes = Router();

const createSchema = z.object({
  question: z.string().trim().min(1, "标准问题不能为空"),
  answer: z.string().trim().min(1, "标准答案不能为空"),
  category: z.string().trim().min(1, "知识分类不能为空"),
  similar: z.array(z.string().trim().min(1)).default([]),
  caution: z.string().nullish(),
  isMedical: z.boolean().optional(),
  relatedProductId: z.string().trim().max(100).nullish(),
});

const updateSchema = createSchema.partial();

const reviewSchema = z.object({
  action: z.enum(["approve", "reject", "disable"]),
  reason: z.string().optional(),
});

qaRoutes.get("/stats", (_req, res) => {
  res.json(repo.qaStats());
});

qaRoutes.get("/", (req, res) => {
  const asString = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  res.json({
    items: repo.listQa({
      keyword: asString(req.query.keyword),
      status: asString(req.query.status),
      category: asString(req.query.category),
    }),
  });
});

qaRoutes.get("/export", (req, res) => {
  const asString = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  const items = repo.listQa({
    keyword: asString(req.query.keyword),
    status: asString(req.query.status),
    category: asString(req.query.category),
    limit: 5000,
  });

  const headers = [
    "QA编号",
    "标准问题",
    "相似问法",
    "标准答案",
    "知识分类",
    "关联商品ID",
    "审核状态",
    "注意事项",
    "医药类",
    "采用次数",
    "创建时间",
    "更新时间",
  ];
  const rows = items.map((item) => [
    item.id,
    item.question,
    item.similar.join(" | "),
    item.answer,
    item.category,
    item.relatedProductId ?? "",
    QA_STATUS_LABEL[item.status] ?? item.status,
    item.caution ?? "",
    item.isMedical ? "是" : "否",
    String(item.usedCount),
    item.createdAt,
    item.updatedAt,
  ]);

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${ymd(now)}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const filename = `森山QA知识库_${stamp}.csv`;
  const csv = toCsv(headers, rows);

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="qa-knowledge_${stamp}.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
  res.send(csv);
});

qaRoutes.get("/:id", (req, res) => {
  const item = repo.getQa(req.params.id);
  if (!item) throw new HttpError(404, "QA 不存在", "not_found");
  res.json(item);
});

qaRoutes.post("/", (req, res) => {
  const data = createSchema.parse(req.body);
  const agent = currentAgent(req);
  const item = repo.createQa({
    ...data,
    caution: data.caution ?? null,
    createdBy: agent.id,
  });
  res.status(201).json(item);
});

qaRoutes.patch("/:id", (req, res) => {
  const data = updateSchema.parse(req.body);
  const item = repo.updateQa(req.params.id, data);
  if (!item) throw new HttpError(404, "QA 不存在", "not_found");
  res.json(item);
});

qaRoutes.post("/:id/review", (req, res) => {
  const { action, reason } = reviewSchema.parse(req.body);
  if (action === "reject" && !reason?.trim()) {
    throw new HttpError(400, "驳回必须填写原因");
  }
  // PRD §6：审核为管理人员专属，客服只能提交待审
  const manager = requireManager(req);
  const item = repo.reviewQa(req.params.id, action, reason ?? "", manager.id);
  if (!item) throw new HttpError(404, "QA 不存在", "not_found");
  res.json(item);
});
