import { nowText, type Channel, type ConsultationItem, type ResolutionStatus } from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { nextBizNo } from "../../infra/seq";
import { recordOutbox } from "../../infra/outbox";

interface ConsultRow {
  no: string;
  question: string;
  channel: Channel;
  customer_label: string | null;
  agent_id: string;
  agent_name: string | null;
  matched_qa_ids: string;
  adopted_answer: string | null;
  resolution_status: ResolutionStatus;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function parseIds(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function toItem(row: ConsultRow): ConsultationItem {
  return {
    no: row.no,
    question: row.question,
    channel: row.channel,
    customerLabel: row.customer_label,
    agentId: row.agent_id,
    agentName: row.agent_name ?? row.agent_id,
    matchedQaIds: parseIds(row.matched_qa_ids),
    adoptedAnswer: row.adopted_answer,
    resolutionStatus: row.resolution_status,
    resolvedAt: row.resolved_at,
    resolutionNote: row.resolution_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

export interface ConsultQuery {
  keyword?: string;
  status?: string;
  channel?: string;
  agentId?: string;
  /** 创建时间下界（含），YYYY-MM-DD */
  dateFrom?: string;
  /** 创建时间上界（含当天整天），YYYY-MM-DD */
  dateTo?: string;
  /** 1 起的页码；不传则不翻页，走 limit 截断（首页最近咨询用） */
  page?: number;
  pageSize?: number;
  /** 仅管理员可用：连已软删除的一起列出 */
  includeDeleted?: boolean;
}

/**
 * 条件拼装与「已删除」过滤共用一处，避免列表和计数口径漂移。
 * 软删除记录在列表、统计、导出中一律排除（C10 要求保留审计痕迹但不影响业务视图）。
 */
function buildWhere(query: ConsultQuery): { sql: string; params: string[] } {
  const where: string[] = [];
  const params: string[] = [];

  if (!query.includeDeleted) where.push("c.deleted_at IS NULL");
  if (query.status && query.status !== "all") {
    where.push("c.resolution_status = ?");
    params.push(query.status);
  }
  if (query.channel && query.channel !== "all") {
    where.push("c.channel = ?");
    params.push(query.channel);
  }
  if (query.agentId && query.agentId !== "all") {
    where.push("c.agent_id = ?");
    params.push(query.agentId);
  }
  if (query.dateFrom) {
    where.push("c.created_at >= ?");
    params.push(query.dateFrom);
  }
  if (query.dateTo) {
    // created_at 存的是 "YYYY-MM-DD HH:mm:ss"，补到当天最后一秒才能含整天，
    // 且仍是范围比较，可以走 idx_consult_created 索引
    where.push("c.created_at <= ?");
    params.push(`${query.dateTo} 23:59:59`);
  }
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim()}%`;
    where.push("(c.question LIKE ? OR c.no LIKE ? OR c.customer_label LIKE ?)");
    params.push(kw, kw, kw);
  }
  return { sql: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

export function listConsultations(query: ConsultQuery = {}): ConsultationItem[] {
  const { sql: whereSql, params } = buildWhere(query);

  let pagination = "";
  if (query.page && query.pageSize) {
    const size = Math.max(1, Math.min(query.pageSize, 200));
    const offset = (Math.max(1, query.page) - 1) * size;
    pagination = `LIMIT ${size} OFFSET ${offset}`;
  }

  const sql = `SELECT c.*, a.name AS agent_name FROM consultation c LEFT JOIN agent a ON a.id = c.agent_id ${whereSql} ORDER BY c.created_at DESC, c.no DESC ${pagination}`;
  const rows = db.prepare(sql).all(...params) as unknown as ConsultRow[];
  return rows.map(toItem);
}

/** 与 listConsultations 同条件，供分页器显示总数 */
export function countConsultations(query: ConsultQuery = {}): number {
  const { sql: whereSql, params } = buildWhere(query);
  const row = db
    .prepare(`SELECT COUNT(*) AS c FROM consultation c ${whereSql}`)
    .get(...params) as { c: number };
  return row.c;
}

export function getConsultation(no: string): ConsultationItem | null {
  const row = db
    .prepare("SELECT c.*, a.name AS agent_name FROM consultation c LEFT JOIN agent a ON a.id = c.agent_id WHERE c.no = ?")
    .get(no) as ConsultRow | undefined;
  return row ? toItem(row) : null;
}

export interface CreateConsultInput {
  question: string;
  channel: Channel;
  agentId: string;
  customerLabel?: string | null;
  matchedQaIds?: string[];
  adoptedAnswer?: string | null;
}

export function createConsultation(input: CreateConsultInput): ConsultationItem {
  const no = withTransaction((): string => {
    const newNo = nextBizNo("consultation");
    const now = nowText();
    db.prepare(
      `INSERT INTO consultation (no, question, channel, customer_label, agent_id, matched_qa_ids, adopted_answer, resolution_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    ).run(
      newNo,
      input.question,
      input.channel,
      input.customerLabel ?? null,
      input.agentId,
      JSON.stringify(input.matchedQaIds ?? []),
      input.adoptedAnswer ?? null,
      now,
      now,
    );
    recordOutbox("consultation", newNo, "insert");
    return newNo;
  });

  return getConsultation(no) as ConsultationItem;
}

export interface UpdateConsultInput {
  resolutionStatus?: ResolutionStatus;
  resolutionNote?: string | null;
  adoptedAnswer?: string | null;
  matchedQaIds?: string[];
}

export function updateConsultation(no: string, input: UpdateConsultInput): ConsultationItem | null {
  const existing = getConsultation(no);
  if (!existing) return null;

  const nextStatus = input.resolutionStatus ?? existing.resolutionStatus;
  const resolvedAt = nextStatus === "resolved" ? (existing.resolvedAt ?? nowText()) : null;

  withTransaction((): void => {
    db.prepare(
      `UPDATE consultation SET resolution_status = ?, resolved_at = ?, resolution_note = ?, adopted_answer = ?, matched_qa_ids = ?, updated_at = ?, sync_state = 'dirty'
       WHERE no = ?`,
    ).run(
      nextStatus,
      resolvedAt,
      input.resolutionNote !== undefined ? input.resolutionNote : existing.resolutionNote,
      input.adoptedAnswer !== undefined ? input.adoptedAnswer : existing.adoptedAnswer,
      JSON.stringify(input.matchedQaIds ?? existing.matchedQaIds),
      nowText(),
      no,
    );
    recordOutbox("consultation", no, "update");
  });

  return getConsultation(no);
}

/**
 * C10 软删除：只置 deleted_at，不动物理行，便于审计与误删恢复。
 * 调用方必须校验管理员权限（在 routes 层做，repo 不感知会话）。
 */
export function softDeleteConsultation(no: string, operator: string): ConsultationItem | null {
  const existing = getConsultation(no);
  if (!existing) return null;
  if (existing.deletedAt) return existing;

  withTransaction((): void => {
    db.prepare("UPDATE consultation SET deleted_at = ?, updated_at = ?, sync_state = 'dirty' WHERE no = ?").run(
      nowText(),
      nowText(),
      no,
    );
    db.prepare(
      "INSERT INTO review_log (biz_type, biz_no, action, reason, operator, created_at) VALUES ('consultation', ?, 'delete', ?, ?, ?)",
    ).run(no, "软删除", operator, nowText());
    recordOutbox("consultation", no, "delete");
  });

  return getConsultation(no);
}

/** 误删恢复：管理员撤销软删除 */
export function restoreConsultation(no: string, operator: string): ConsultationItem | null {
  const existing = getConsultation(no);
  if (!existing) return null;
  if (!existing.deletedAt) return existing;

  withTransaction((): void => {
    db.prepare("UPDATE consultation SET deleted_at = NULL, updated_at = ?, sync_state = 'dirty' WHERE no = ?").run(
      nowText(),
      no,
    );
    db.prepare(
      "INSERT INTO review_log (biz_type, biz_no, action, reason, operator, created_at) VALUES ('consultation', ?, 'restore', ?, ?, ?)",
    ).run(no, "撤销删除", operator, nowText());
    recordOutbox("consultation", no, "update");
  });

  return getConsultation(no);
}

export function consultStats(todayPrefix: string): { todayConsult: number; resolved: number; pending: number } {
  const today = db
    .prepare("SELECT COUNT(*) AS c FROM consultation WHERE created_at LIKE ? AND deleted_at IS NULL")
    .get(`${todayPrefix}%`) as { c: number };
  const resolved = db
    .prepare("SELECT COUNT(*) AS c FROM consultation WHERE resolution_status = 'resolved' AND deleted_at IS NULL")
    .get() as { c: number };
  const pending = db
    .prepare("SELECT COUNT(*) AS c FROM consultation WHERE resolution_status = 'pending' AND deleted_at IS NULL")
    .get() as { c: number };
  return { todayConsult: today.c, resolved: resolved.c, pending: pending.c };
}
