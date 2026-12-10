import { nowText, type QaItem, type QaStatus } from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { nextBizNo } from "../../infra/seq";
import { recordOutbox } from "../../infra/outbox";

interface QaRow {
  id: string;
  question: string;
  similar: string;
  answer: string;
  category: string;
  status: QaStatus;
  caution: string | null;
  is_medical: number;
  related_product_id: string | null;
  used_count: number;
  created_at: string;
  updated_at: string;
  sync_state: QaItem["syncState"];
}

function parseSimilar(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function toQa(row: QaRow): QaItem {
  return {
    id: row.id,
    question: row.question,
    similar: parseSimilar(row.similar),
    answer: row.answer,
    category: row.category,
    status: row.status,
    caution: row.caution,
    isMedical: row.is_medical === 1,
    relatedProductId: row.related_product_id ?? null,
    usedCount: row.used_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    syncState: row.sync_state,
  };
}

export interface QaQuery {
  keyword?: string;
  status?: string;
  category?: string;
  limit?: number;
}

export function listQa(query: QaQuery = {}): QaItem[] {
  const where: string[] = [];
  const params: string[] = [];

  if (query.status && query.status !== "all") {
    where.push("status = ?");
    params.push(query.status);
  }
  if (query.category && query.category !== "all") {
    where.push("category = ?");
    params.push(query.category);
  }
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim()}%`;
    where.push("(question LIKE ? OR answer LIKE ? OR id LIKE ?)");
    params.push(kw, kw, kw);
  }

  const sql = `SELECT * FROM qa ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY updated_at DESC`;
  const rows = db.prepare(sql).all(...params) as unknown as QaRow[];
  return rows.slice(0, query.limit ?? 500).map(toQa);
}

export function getQa(id: string): QaItem | null {
  const row = db.prepare("SELECT * FROM qa WHERE id = ?").get(id) as QaRow | undefined;
  return row ? toQa(row) : null;
}

export interface CreateQaInput {
  question: string;
  answer: string;
  category: string;
  similar: string[];
  caution?: string | null;
  isMedical?: boolean;
  relatedProductId?: string | null;
  createdBy: string;
}

export function createQa(input: CreateQaInput): QaItem {
  const id = withTransaction((): string => {
    const newId = nextBizNo("qa");
    const now = nowText();
    db.prepare(
      `INSERT INTO qa (id, question, similar, answer, category, status, caution, is_medical, related_product_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
    ).run(
      newId,
      input.question,
      JSON.stringify(input.similar),
      input.answer,
      input.category,
      input.caution ?? null,
      input.isMedical ? 1 : 0,
      input.relatedProductId?.trim() || null,
      input.createdBy,
      now,
      now,
    );
    recordOutbox("qa", newId, "insert");
    return newId;
  });

  return getQa(id) as QaItem;
}

export interface UpdateQaInput {
  question?: string;
  answer?: string;
  category?: string;
  similar?: string[];
  caution?: string | null;
  isMedical?: boolean;
  relatedProductId?: string | null;
}

/** 关键字段（答案、适用范围）变更后必须重新审核，不允许直接覆盖已发布内容 */
export function updateQa(id: string, input: UpdateQaInput): QaItem | null {
  const existing = getQa(id);
  if (!existing) return null;

  const answerChanged = input.answer !== undefined && input.answer !== existing.answer;
  const shouldReviewAgain = existing.status === "published" && (answerChanged || input.similar !== undefined);

  withTransaction((): void => {
    db.prepare(
      `UPDATE qa SET question = ?, similar = ?, answer = ?, category = ?, caution = ?, is_medical = ?, related_product_id = ?, status = ?, updated_at = ?, sync_state = 'dirty'
       WHERE id = ?`,
    ).run(
      input.question ?? existing.question,
      JSON.stringify(input.similar ?? existing.similar),
      input.answer ?? existing.answer,
      input.category ?? existing.category,
      input.caution !== undefined ? input.caution : existing.caution,
      (input.isMedical ?? existing.isMedical) ? 1 : 0,
      input.relatedProductId !== undefined ? input.relatedProductId?.trim() || null : existing.relatedProductId ?? null,
      shouldReviewAgain ? "pending" : existing.status,
      nowText(),
      id,
    );
    recordOutbox("qa", id, "update");
  });

  return getQa(id);
}

export type ReviewAction = "approve" | "reject" | "disable";

export function reviewQa(id: string, action: ReviewAction, reason: string, operator: string): QaItem | null {
  const existing = getQa(id);
  if (!existing) return null;
  if (action === "reject" && !reason.trim()) {
    throw new Error("驳回必须填写原因");
  }

  const nextStatus: QaStatus = action === "approve" ? "published" : action === "reject" ? "rejected" : "disabled";

  withTransaction((): void => {
    const now = nowText();
    db.prepare("UPDATE qa SET status = ?, updated_at = ?, sync_state = 'dirty' WHERE id = ?").run(
      nextStatus,
      now,
      id,
    );
    db.prepare(
      "INSERT INTO review_log (biz_type, biz_no, action, reason, operator, created_at) VALUES ('qa', ?, ?, ?, ?, ?)",
    ).run(id, action, reason || null, operator, now);
    recordOutbox("qa", id, "update");
  });

  return getQa(id);
}

export function incrementUsed(id: string): void {
  db.prepare("UPDATE qa SET used_count = used_count + 1 WHERE id = ?").run(id);
}

export function qaStats(): Record<QaStatus, number> & { total: number } {
  const rows = db.prepare("SELECT status, COUNT(*) AS c FROM qa GROUP BY status").all() as Array<{
    status: QaStatus;
    c: number;
  }>;
  const base = { draft: 0, pending: 0, published: 0, rejected: 0, disabled: 0, total: 0 };
  for (const row of rows) {
    base[row.status] = row.c;
    base.total += row.c;
  }
  return base;
}

export function publishedTargets(): Array<{ id: string; question: string; similar: string[]; answer: string }> {
  const rows = db.prepare("SELECT id, question, similar, answer FROM qa WHERE status = 'published'").all() as Array<{
    id: string;
    question: string;
    similar: string;
    answer: string;
  }>;
  return rows.map((r) => ({ id: r.id, question: r.question, similar: parseSimilar(r.similar), answer: r.answer }));
}

export function allQaForSearch(): QaItem[] {
  const rows = db.prepare("SELECT * FROM qa WHERE status = 'published'").all() as unknown as QaRow[];
  return rows.map(toQa);
}
