import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CHANNEL_LABEL,
  QA_STATUS_LABEL,
  RESOLUTION_LABEL,
  nowText,
  ymd,
  type Channel,
  type QaStatus,
  type ResolutionStatus,
} from "@csw/shared";
import { db, projectRoot } from "../../db/client";
import { toCsv } from "../../infra/csv";
import { markAllExported, pendingGroups, pendingOutboxCount } from "../../infra/outbox";

const SCHEMA_VERSION = 1;

export interface ExportFileInfo {
  name: string;
  table: string;
  rows: number;
  columns: number;
}

export interface ExportResult {
  packageId: string;
  dir: string;
  generatedAt: string;
  files: ExportFileInfo[];
  totalRows: number;
  pendingBefore: number;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function parseList(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
}

interface QaExportRow {
  id: string;
  question: string;
  similar: string;
  answer: string;
  category: string;
  status: QaStatus;
  caution: string | null;
  is_medical: number;
  used_count: number;
  created_at: string;
  updated_at: string;
}

function buildQaCsv(): { content: string; rows: number; columns: number } {
  const rows = db.prepare("SELECT * FROM qa ORDER BY id").all() as unknown as QaExportRow[];
  const headers = [
    "QA编号",
    "标准问题",
    "相似问法",
    "标准答案",
    "知识分类",
    "审核状态",
    "注意事项",
    "医药类",
    "采用次数",
    "创建时间",
    "更新时间",
  ];
  const body = rows.map((r) => [
    r.id,
    r.question,
    parseList(r.similar).join(" | "),
    r.answer,
    r.category,
    QA_STATUS_LABEL[r.status] ?? r.status,
    r.caution ?? "",
    r.is_medical === 1 ? "是" : "否",
    String(r.used_count),
    r.created_at,
    r.updated_at,
  ]);
  return { content: toCsv(headers, body), rows: rows.length, columns: headers.length };
}

interface ConsultExportRow {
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

function buildConsultCsv(): { content: string; rows: number; columns: number } {
  const rows = db
    .prepare("SELECT c.*, a.name AS agent_name FROM consultation c LEFT JOIN agent a ON a.id = c.agent_id ORDER BY c.no")
    .all() as unknown as ConsultExportRow[];
  const headers = [
    "咨询编号",
    "客户问题",
    "渠道",
    "客户标识",
    "负责客服",
    "匹配QA编号",
    "采用答案",
    "处理状态",
    "解决时间",
    "处理备注",
    "创建时间",
    "更新时间",
  ];
  const body = rows.map((r) => [
    r.no,
    r.question,
    CHANNEL_LABEL[r.channel] ?? r.channel,
    r.customer_label ?? "",
    r.agent_name ?? r.agent_id,
    parseList(r.matched_qa_ids).join(", "),
    r.adopted_answer ?? "",
    RESOLUTION_LABEL[r.resolution_status] ?? r.resolution_status,
    r.resolved_at ?? "",
    r.resolution_note ?? "",
    r.created_at,
    r.updated_at,
  ]);
  return { content: toCsv(headers, body), rows: rows.length, columns: headers.length };
}

interface MatchExportRow {
  id: number;
  consultation_no: string | null;
  qa_id: string;
  query_text: string;
  score: number;
  matched_on: string;
  adopted: number;
  created_at: string;
}

const MATCHED_ON_LABEL: Record<string, string> = {
  question: "标准问题",
  similar: "相似问法",
  answer: "答案正文",
};

function buildMatchCsv(): { content: string; rows: number; columns: number } {
  const rows = db.prepare("SELECT * FROM qa_match ORDER BY id").all() as unknown as MatchExportRow[];
  const headers = ["记录ID", "咨询编号", "QA编号", "客户问题", "匹配分数", "命中位置", "是否采用", "记录时间"];
  const body = rows.map((r) => [
    String(r.id),
    r.consultation_no ?? "",
    r.qa_id,
    r.query_text,
    r.score.toFixed(3),
    MATCHED_ON_LABEL[r.matched_on] ?? r.matched_on,
    r.adopted === 1 ? "是" : "否",
    r.created_at,
  ]);
  return { content: toCsv(headers, body), rows: rows.length, columns: headers.length };
}

/**
 * 生成全量快照导出包（ADR-001：单向导出，不做增量 diff）。
 * 全量而非增量：数据量在千级，快照更易校验，也便于首次在 WPS 侧初始化。
 */
export function exportSnapshot(): ExportResult {
  const now = new Date();
  const packageId = `${ymd(now)}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const relDir = `data/exchange/out/${packageId}`;
  const absDir = resolve(projectRoot, relDir);
  mkdirSync(absDir, { recursive: true });

  const pendingBefore = pendingOutboxCount();
  const groups = pendingGroups();
  const generatedAt = nowText(now);

  const specs: Array<{ table: string; name: string; build: () => { content: string; rows: number; columns: number } }> = [
    { table: "qa", name: "qa.csv", build: buildQaCsv },
    { table: "consultation", name: "consultation.csv", build: buildConsultCsv },
    { table: "qa_match", name: "qa_match.csv", build: buildMatchCsv },
  ];

  const files: ExportFileInfo[] = [];
  for (const spec of specs) {
    const built = spec.build();
    writeFileSync(resolve(absDir, spec.name), built.content, "utf8");
    files.push({ name: spec.name, table: spec.table, rows: built.rows, columns: built.columns });
  }

  const manifest = {
    packageId,
    schemaVersion: SCHEMA_VERSION,
    generatedAt,
    direction: "single-way-export",
    note: "单向导出快照。WPS 侧仅作查阅与留档，修改不会回流工作台。",
    pendingBefore,
    pendingGroups: groups,
    files,
  };
  writeFileSync(resolve(absDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

  markAllExported();

  return {
    packageId,
    dir: relDir,
    generatedAt,
    files,
    totalRows: files.reduce((sum, f) => sum + f.rows, 0),
    pendingBefore,
  };
}

export interface ExchangeStatus {
  pendingTotal: number;
  pendingGroups: Array<{ table: string; count: number }>;
  lastExportAt: string | null;
}

export function exchangeStatus(): ExchangeStatus {
  const row = db.prepare("SELECT MAX(exported_at) AS at FROM outbox").get() as { at: string | null };
  return {
    pendingTotal: pendingOutboxCount(),
    pendingGroups: pendingGroups(),
    lastExportAt: row.at ?? null,
  };
}
