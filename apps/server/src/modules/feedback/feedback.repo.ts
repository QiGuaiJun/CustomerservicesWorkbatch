import { FEEDBACK_TYPES, FEEDBACK_TYPE_LABEL, nowText, type FeedbackItem, type FeedbackType } from "@csw/shared";
import { db } from "../../db/client";

/**
 * G11 答案反馈 / 知识盲区池。
 *
 * 与「QA 审核」分开：反馈是「客服觉得答案有问题」的原始信号，不是审核动作。
 * 未处理（handled = 0）的反馈就是待办清单，管理人员补完 QA 后置为已处理。
 *
 * 类型枚举与标签定义在 packages/shared，前后端共用一份，避免两边漂移。
 */
export { FEEDBACK_TYPES, FEEDBACK_TYPE_LABEL, type FeedbackType };

interface FeedbackRow {
  id: number;
  type: FeedbackType;
  query_text: string;
  answer_text: string | null;
  answer_mode: string | null;
  qa_id: string | null;
  consultation_no: string | null;
  note: string | null;
  operator: string;
  handled: number;
  created_at: string;
}

function toItem(row: FeedbackRow): FeedbackItem {
  return {
    id: row.id,
    type: row.type,
    queryText: row.query_text,
    answerText: row.answer_text,
    answerMode: row.answer_mode,
    qaId: row.qa_id,
    consultationNo: row.consultation_no,
    note: row.note,
    operator: row.operator,
    handled: row.handled === 1,
    createdAt: row.created_at,
  };
}

export interface CreateFeedbackInput {
  type: FeedbackType;
  queryText: string;
  answerText?: string | null;
  answerMode?: string | null;
  qaId?: string | null;
  consultationNo?: string | null;
  note?: string | null;
  operator: string;
}

export function createFeedback(input: CreateFeedbackInput): FeedbackItem {
  const info = db
    .prepare(
      `INSERT INTO answer_feedback (type, query_text, answer_text, answer_mode, qa_id, consultation_no, note, operator, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.type,
      input.queryText,
      input.answerText ?? null,
      input.answerMode ?? null,
      input.qaId ?? null,
      input.consultationNo ?? null,
      input.note ?? null,
      input.operator,
      nowText(),
    );
  const id = Number(info.lastInsertRowid);
  const row = db.prepare("SELECT * FROM answer_feedback WHERE id = ?").get(id) as unknown as FeedbackRow;
  return toItem(row);
}

export function listFeedback(params: { handled?: boolean; limit?: number } = {}): FeedbackItem[] {
  const where: string[] = [];
  const args: number[] = [];
  if (params.handled !== undefined) {
    where.push("handled = ?");
    args.push(params.handled ? 1 : 0);
  }
  const sql = `SELECT * FROM answer_feedback ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, id DESC`;
  const rows = db.prepare(sql).all(...args) as unknown as FeedbackRow[];
  return rows.slice(0, params.limit ?? 200).map(toItem);
}

/** 同一问题重复反馈时只累加、不刷屏：返回真实待处理条数供首页待办展示 */
export function pendingFeedbackCount(): number {
  const row = db.prepare("SELECT COUNT(*) AS c FROM answer_feedback WHERE handled = 0").get() as { c: number };
  return row.c;
}

export function markFeedbackHandled(id: number, handled: boolean): FeedbackItem | null {
  const exists = db.prepare("SELECT id FROM answer_feedback WHERE id = ?").get(id) as { id: number } | undefined;
  if (!exists) return null;
  db.prepare("UPDATE answer_feedback SET handled = ? WHERE id = ?").run(handled ? 1 : 0, id);
  const row = db.prepare("SELECT * FROM answer_feedback WHERE id = ?").get(id) as unknown as FeedbackRow;
  return toItem(row);
}

/**
 * 同一问题已被反馈过且仍未处理时不再重复插入，
 * 避免客服连续点按钮把待办清单刷满。
 */
export function hasPendingFeedback(queryText: string): boolean {
  const row = db
    .prepare("SELECT id FROM answer_feedback WHERE handled = 0 AND query_text = ? LIMIT 1")
    .get(queryText.trim()) as { id: number } | undefined;
  return Boolean(row);
}
