import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../../infra/http";
import * as repo from "./consultation.repo";

export const consultationRoutes = Router();

const createSchema = z.object({
  question: z.string().trim().min(1, "客户问题不能为空"),
  channel: z.enum(["wecom", "wechat", "phone"]),
  agentId: z.string().trim().min(1).default("A001"),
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

consultationRoutes.get("/", (req, res) => {
  const asString = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  res.json({
    items: repo.listConsultations({
      keyword: asString(req.query.keyword),
      status: asString(req.query.status),
      channel: asString(req.query.channel),
    }),
  });
});

consultationRoutes.get("/:no", (req, res) => {
  const item = repo.getConsultation(req.params.no);
  if (!item) throw new HttpError(404, "咨询记录不存在", "not_found");
  res.json(item);
});

consultationRoutes.post("/", (req, res) => {
  const data = createSchema.parse(req.body);
  const item = repo.createConsultation({
    question: data.question,
    channel: data.channel,
    agentId: data.agentId,
    customerLabel: data.customerLabel ?? null,
    matchedQaIds: data.matchedQaIds,
    adoptedAnswer: data.adoptedAnswer ?? null,
  });
  res.status(201).json(item);
});

consultationRoutes.patch("/:no", (req, res) => {
  const data = updateSchema.parse(req.body);
  const item = repo.updateConsultation(req.params.no, data);
  if (!item) throw new HttpError(404, "咨询记录不存在", "not_found");
  res.json(item);
});
