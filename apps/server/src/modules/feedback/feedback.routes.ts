import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../../infra/http";
import { currentAgent, requireManager } from "../../infra/auth";
import * as repo from "./feedback.repo";

export const feedbackRoutes = Router();

const createSchema = z.object({
  type: z.enum(repo.FEEDBACK_TYPES),
  queryText: z.string().trim().min(1, "请填写被反馈的问题"),
  answerText: z.string().nullish(),
  answerMode: z.string().nullish(),
  qaId: z.string().nullish(),
  consultationNo: z.string().nullish(),
  note: z.string().trim().max(500, "备注不超过 500 字").nullish(),
});

feedbackRoutes.get("/", (req, res) => {
  const handledRaw = typeof req.query.handled === "string" ? req.query.handled : undefined;
  const handled = handledRaw === undefined ? undefined : handledRaw === "true";
  res.json({
    items: repo.listFeedback({ handled }),
    pending: repo.pendingFeedbackCount(),
    typeLabel: repo.FEEDBACK_TYPE_LABEL,
  });
});

feedbackRoutes.post("/", (req, res) => {
  const data = createSchema.parse(req.body);
  const me = currentAgent(req);

  const queryText = data.queryText.trim();
  if (repo.hasPendingFeedback(queryText)) {
    throw new HttpError(409, "该问题已在待处理列表中，无需重复反馈", "duplicate_feedback");
  }

  const item = repo.createFeedback({
    type: data.type,
    queryText,
    answerText: data.answerText ?? null,
    answerMode: data.answerMode ?? null,
    qaId: data.qaId ?? null,
    consultationNo: data.consultationNo ?? null,
    note: data.note ?? null,
    operator: me.id,
  });
  res.status(201).json(item);
});

feedbackRoutes.patch("/:id", (req, res) => {
  const body = z.object({ handled: z.boolean() }).parse(req.body);
  requireManager(req);
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) throw new HttpError(400, "反馈编号无效", "validation_error");
  const item = repo.markFeedbackHandled(id, body.handled);
  if (!item) throw new HttpError(404, "反馈记录不存在", "not_found");
  res.json(item);
});
