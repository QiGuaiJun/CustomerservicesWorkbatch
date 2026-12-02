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
  };
}

export interface ConsultQuery {
  keyword?: string;
  status?: string;
  channel?: string;
}

export function listConsultations(query: ConsultQuery = {}): ConsultationItem[] {
  const where: string[] = [];
  const params: string[] = [];

  if (query.status && query.status !== "all") {
    where.push("resolution_status = ?");
    params.push(query.status);
  }
  if (query.channel && query.channel !== "all") {
    where.push("channel = ?");
    params.push(query.channel);
  }
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim()}%`;
    where.push("(question LIKE ? OR no LIKE ?)");
    params.push(kw, kw);
  }

  const sql = `SELECT c.*, a.name AS agent_name FROM consultation c LEFT JOIN agent a ON a.id = c.agent_id ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY c.created_at DESC`;
  const rows = db.prepare(sql).all(...params) as unknown as ConsultRow[];
  return rows.map(toItem);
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

export function consultStats(todayPrefix: string): { todayConsult: number; resolved: number; pending: number } {
  const today = db.prepare("SELECT COUNT(*) AS c FROM consultation WHERE created_at LIKE ?").get(`${todayPrefix}%`) as {
    c: number;
  };
  const resolved = db.prepare("SELECT COUNT(*) AS c FROM consultation WHERE resolution_status = 'resolved'").get() as {
    c: number;
  };
  const pending = db.prepare("SELECT COUNT(*) AS c FROM consultation WHERE resolution_status = 'pending'").get() as {
    c: number;
  };
  return { todayConsult: today.c, resolved: resolved.c, pending: pending.c };
}
