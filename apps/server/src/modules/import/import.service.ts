import { createRequire } from "node:module";
import { existsSync, readdirSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { nowText, type QaStatus } from "@csw/shared";
import { db, projectRoot, withTransaction } from "../../db/client";
import { nextBizNo } from "../../infra/seq";
import { recordOutbox } from "../../infra/outbox";
import { HttpError } from "../../infra/http";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const XLSX = require("xlsx") as {
  readFile: (p: string) => { SheetNames: string[]; Sheets: Record<string, unknown> };
  utils: { sheet_to_json: <T>(ws: unknown, opts: Record<string, unknown>) => T[] };
};

const DATA_ROOT = resolve(projectRoot, "data");

const REQUIRED_QA_COLUMNS = ["QA编号", "标准问题", "标准答案"] as const;

/** 数据里的分类名与系统分类不一致时归并，避免出现游离分类 */
const CATEGORY_ALIAS: Record<string, string> = {
  会员与活动: "会员",
  售后退换: "售后",
};

/** 两类导入的默认工作表，找不到时回退到第一个 sheet */
const DEFAULT_SHEET: Record<ImportKind, string> = {
  qa: "T03_QA知识表",
  similar: "02_相似问法补录表",
};

export type ImportKind = "qa" | "similar";
export type ImportStatus = "pending" | "draft" | "published";
export type ImportStrategy = "insert-only" | "upsert";

export interface ImportableFile {
  path: string;
  name: string;
  dir: string;
  sizeKB: number;
  modifiedAt: string;
}

const SCAN_DIRS = ["data/input", "data/output"];
const ALLOWED_EXT = [".xlsx", ".xls", ".csv"];

export function listImportableFiles(): ImportableFile[] {
  const result: ImportableFile[] = [];
  for (const dir of SCAN_DIRS) {
    const abs = resolve(projectRoot, dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs)) {
      if (name.startsWith("~$") || name.startsWith(".")) continue;
      if (!ALLOWED_EXT.some((ext) => name.toLowerCase().endsWith(ext))) continue;
      const full = resolve(abs, name);
      const stat = statSync(full);
      if (!stat.isFile()) continue;
      result.push({
        path: `${dir}/${name}`,
        name,
        dir,
        sizeKB: Math.round(stat.size / 1024),
        modifiedAt: nowText(stat.mtime),
      });
    }
  }
  return result.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));
}

/** 只允许读 data/ 下的文件，避免通过接口读取任意路径 */
function resolveDataFile(filePath: string): string {
  const abs = resolve(projectRoot, filePath);
  const rel = relative(DATA_ROOT, abs);
  if (rel.startsWith("..") || rel.includes(":")) {
    throw new HttpError(400, "只能导入 data/ 目录下的文件");
  }
  if (!existsSync(abs)) {
    throw new HttpError(404, `文件不存在：${filePath}`);
  }
  return abs;
}

function cleanAnswer(raw: string): string {
  // 源数据普遍带「答案:」前缀，属模板遗留，导入时剥离
  return raw.replace(/^\s*答案\s*[:：]\s*/, "").trim();
}

function splitSimilar(raw: string): string[] {
  if (!raw.trim()) return [];
  return raw
    .split(/[\n\r;；、|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeCategory(raw: string): { value: string; mapped: boolean } {
  const trimmed = raw.trim() || "未分类";
  const alias = CATEGORY_ALIAS[trimmed];
  return alias ? { value: alias, mapped: true } : { value: trimmed, mapped: false };
}

interface SheetRows {
  sheetName: string;
  sheetNames: string[];
  rows: Array<Record<string, string>>;
}

function readSheet(filePath: string, preferred?: string): SheetRows {
  const abs = resolveDataFile(filePath);
  const wb = XLSX.readFile(abs);
  const target = preferred && wb.SheetNames.includes(preferred) ? preferred : wb.SheetNames[0];
  const ws = wb.Sheets[target];
  if (!ws) throw new HttpError(400, "无法读取指定工作表");
  const rows = XLSX.utils.sheet_to_json<Record<string, string>>(ws, { defval: "", raw: false });
  return { sheetName: target, sheetNames: wb.SheetNames, rows };
}

/* ---------------------------------- QA 导入 ---------------------------------- */

export interface QaPreviewRow {
  rowNo: number;
  id: string;
  question: string;
  category: string;
  similarCount: number;
  answerLength: number;
  exists: boolean;
}

interface ParsedQaRow {
  rowNo: number;
  id: string;
  question: string;
  answer: string;
  category: string;
  similar: string[];
  caution: string | null;
  isMedical: boolean;
}

function parseQaRows(rows: Array<Record<string, string>>, sheetName: string) {
  const headers = Object.keys(rows[0] ?? {});
  const missing = REQUIRED_QA_COLUMNS.filter((c) => !headers.includes(c));
  if (missing.length > 0) {
    throw new HttpError(
      400,
      `工作表「${sheetName}」缺少必需列：${missing.join("、")}。当前列：${headers.slice(0, 8).join("、")}…`,
    );
  }

  const parsed: ParsedQaRow[] = [];
  const skipped: Array<{ rowNo: number; reason: string }> = [];
  const seenIds = new Set<string>();
  const seenQuestions = new Map<string, number>();
  const mappingCount = new Map<string, number>();
  const warnings: string[] = [];

  rows.forEach((row, index) => {
    const rowNo = index + 2;
    const id = String(row["QA编号"] ?? "").trim();
    const question = String(row["标准问题"] ?? "").trim();
    const answerRaw = String(row["标准答案"] ?? "");

    if (!id) {
      skipped.push({ rowNo, reason: "缺少 QA编号" });
      return;
    }
    if (!question) {
      skipped.push({ rowNo, reason: "缺少标准问题" });
      return;
    }
    if (!answerRaw.trim()) {
      skipped.push({ rowNo, reason: "缺少标准答案" });
      return;
    }
    if (seenIds.has(id)) {
      skipped.push({ rowNo, reason: `文件内编号重复：${id}` });
      return;
    }
    const prev = seenQuestions.get(question);
    if (prev !== undefined) {
      skipped.push({ rowNo, reason: `问题与第 ${prev} 行重复` });
      return;
    }

    seenIds.add(id);
    seenQuestions.set(question, rowNo);

    const answer = cleanAnswer(answerRaw);
    if (!answer) {
      skipped.push({ rowNo, reason: "答案剥离前缀后为空" });
      return;
    }

    const rawCategory = String(row["知识分类"] ?? "").trim();
    const { value: category, mapped } = normalizeCategory(rawCategory);
    if (mapped) mappingCount.set(rawCategory, (mappingCount.get(rawCategory) ?? 0) + 1);

    parsed.push({
      rowNo,
      id,
      question,
      answer,
      category,
      similar: splitSimilar(String(row["相似问法"] ?? "")),
      caution: String(row["注意事项"] ?? "").trim() || null,
      isMedical: category === "医药安全",
    });
  });

  if (parsed.length > 0 && parsed.every((r) => r.similar.length === 0)) {
    warnings.push(
      "全部记录的「相似问法」为空，检索只能命中标准问题原文，客户换个说法就可能匹配不到。建议补录后再上线。",
    );
  }
  const medicalNoCaution = parsed.filter((r) => r.isMedical && !r.caution).length;
  if (medicalNoCaution > 0) {
    warnings.push(`${medicalNoCaution} 条医药安全类 QA 缺少「注意事项」，合规提示会缺失。`);
  }

  return {
    parsed,
    skipped,
    warnings,
    categoryMapping: Array.from(mappingCount.entries()).map(([from, count]) => ({
      from,
      to: CATEGORY_ALIAS[from],
      count,
    })),
  };
}

/* -------------------------------- 相似问法补录 -------------------------------- */

export interface SimilarPreviewRow {
  rowNo: number;
  id: string;
  question: string;
  existingCount: number;
  adding: string[];
  duplicated: string[];
  qaExists: boolean;
}

interface ParsedSimilarRow {
  rowNo: number;
  id: string;
  similar: string[];
}

/** 补录表用「相似问法1..N」多列存放，这里动态识别，兼容列数变化 */
function collectSimilarColumns(headers: string[]): string[] {
  return headers.filter((h) => /^相似问法\s*\d*$/.test(h.trim()));
}

function parseSimilarRows(rows: Array<Record<string, string>>, sheetName: string) {
  const headers = Object.keys(rows[0] ?? {});
  if (!headers.includes("QA编号")) {
    throw new HttpError(400, `工作表「${sheetName}」缺少「QA编号」列`);
  }
  const similarCols = collectSimilarColumns(headers);
  if (similarCols.length === 0) {
    throw new HttpError(
      400,
      `工作表「${sheetName}」没有找到「相似问法」列（应为「相似问法1」「相似问法2」等）。当前列：${headers.slice(0, 10).join("、")}…`,
    );
  }

  const parsed: ParsedSimilarRow[] = [];
  const skipped: Array<{ rowNo: number; reason: string }> = [];
  const seen = new Set<string>();

  rows.forEach((row, index) => {
    const rowNo = index + 2;
    const id = String(row["QA编号"] ?? "").trim();
    if (!id) {
      skipped.push({ rowNo, reason: "缺少 QA编号" });
      return;
    }
    if (seen.has(id)) {
      skipped.push({ rowNo, reason: `文件内编号重复：${id}` });
      return;
    }
    seen.add(id);

    const values = similarCols.flatMap((col) => splitSimilar(String(row[col] ?? "")));
    const unique: string[] = [];
    for (const v of values) {
      const trimmed = v.trim();
      if (trimmed && !unique.includes(trimmed)) unique.push(trimmed);
    }

    if (unique.length === 0) {
      skipped.push({ rowNo, reason: "没有填写相似问法" });
      return;
    }
    parsed.push({ rowNo, id, similar: unique });
  });

  return { parsed, skipped, similarCols };
}

function safeParse(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
}

/* ---------------------------------- 预览 ---------------------------------- */

export interface QaPreviewResult {
  kind: "qa";
  file: string;
  sheetName: string;
  sheetNames: string[];
  totalRows: number;
  validRows: number;
  newCount: number;
  updateCount: number;
  skipped: Array<{ rowNo: number; reason: string }>;
  warnings: string[];
  categoryMapping: Array<{ from: string; to: string; count: number }>;
  categoryDistribution: Array<{ category: string; count: number }>;
  sample: QaPreviewRow[];
}

export interface SimilarPreviewResult {
  kind: "similar";
  file: string;
  sheetName: string;
  sheetNames: string[];
  totalRows: number;
  validRows: number;
  matchedCount: number;
  missingCount: number;
  newSimilarCount: number;
  duplicateCount: number;
  skipped: Array<{ rowNo: number; reason: string }>;
  warnings: string[];
  sample: SimilarPreviewRow[];
}

export type PreviewResult = QaPreviewResult | SimilarPreviewResult;

export function previewImport(filePath: string, sheetName?: string, kind: ImportKind = "qa"): PreviewResult {
  return kind === "similar" ? previewSimilar(filePath, sheetName) : previewQa(filePath, sheetName);
}

function previewQa(filePath: string, sheetName?: string): QaPreviewResult {
  const { sheetName: sheet, sheetNames, rows } = readSheet(filePath, sheetName ?? DEFAULT_SHEET.qa);
  const { parsed, skipped, warnings, categoryMapping } = parseQaRows(rows, sheet);

  const existing = new Set(
    parsed.length === 0
      ? []
      : (
          db
            .prepare(`SELECT id FROM qa WHERE id IN (${parsed.map(() => "?").join(",")})`)
            .all(...parsed.map((p) => p.id)) as unknown as Array<{ id: string }>
        ).map((r) => r.id),
  );

  const dist = new Map<string, number>();
  parsed.forEach((p) => dist.set(p.category, (dist.get(p.category) ?? 0) + 1));
  const newCount = parsed.filter((p) => !existing.has(p.id)).length;

  return {
    kind: "qa",
    file: filePath,
    sheetName: sheet,
    sheetNames,
    totalRows: rows.length,
    validRows: parsed.length,
    newCount,
    updateCount: parsed.length - newCount,
    skipped,
    warnings,
    categoryMapping,
    categoryDistribution: Array.from(dist.entries())
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count),
    sample: parsed.slice(0, 10).map((p) => ({
      rowNo: p.rowNo,
      id: p.id,
      question: p.question,
      category: p.category,
      similarCount: p.similar.length,
      answerLength: p.answer.length,
      exists: existing.has(p.id),
    })),
  };
}

function previewSimilar(filePath: string, sheetName?: string): SimilarPreviewResult {
  const { sheetName: sheet, sheetNames, rows } = readSheet(filePath, sheetName ?? DEFAULT_SHEET.similar);
  const { parsed, skipped } = parseSimilarRows(rows, sheet);

  const stmt = db.prepare("SELECT id, question, similar FROM qa WHERE id = ?");
  let matched = 0;
  let missing = 0;
  let newSimilar = 0;
  let duplicate = 0;
  const sample: SimilarPreviewRow[] = [];
  const warnings: string[] = [];

  for (const row of parsed) {
    const hit = stmt.get(row.id) as { id: string; question: string; similar: string } | undefined;
    const existing = hit ? safeParse(hit.similar) : [];
    const duplicated = hit ? row.similar.filter((s) => existing.includes(s)) : [];
    const adding = hit ? row.similar.filter((s) => !existing.includes(s)) : row.similar;

    if (hit) {
      matched += 1;
      newSimilar += adding.length;
      duplicate += duplicated.length;
    } else {
      missing += 1;
    }

    if (sample.length < 10) {
      sample.push({
        rowNo: row.rowNo,
        id: row.id,
        question: hit?.question ?? "（知识库中没有这个编号）",
        existingCount: existing.length,
        adding,
        duplicated,
        qaExists: Boolean(hit),
      });
    }
  }

  if (missing > 0) {
    warnings.push(`${missing} 条编号在知识库中不存在，合并时会被跳过。请先导入对应 QA 再补录问法。`);
  }
  if (duplicate > 0) {
    warnings.push(`${duplicate} 条问法与已有内容重复，不会重复写入。`);
  }

  return {
    kind: "similar",
    file: filePath,
    sheetName: sheet,
    sheetNames,
    totalRows: rows.length,
    validRows: parsed.length,
    matchedCount: matched,
    missingCount: missing,
    newSimilarCount: newSimilar,
    duplicateCount: duplicate,
    skipped,
    warnings,
    sample,
  };
}

/* ---------------------------------- 写入 ---------------------------------- */

export interface CommitResult {
  kind: ImportKind;
  inserted: number;
  updated: number;
  skippedExisting: number;
  skippedMissing: number;
  addedSimilar: number;
  status: QaStatus | null;
}

export interface CommitOptions {
  filePath: string;
  sheetName?: string;
  kind: ImportKind;
  strategy: ImportStrategy;
  status: ImportStatus;
}

export function commitImport(options: CommitOptions): CommitResult {
  return options.kind === "similar" ? commitSimilar(options) : commitQa(options);
}

function commitQa(options: CommitOptions): CommitResult {
  const { sheetName: sheet, rows } = readSheet(options.filePath, options.sheetName ?? DEFAULT_SHEET.qa);
  const { parsed } = parseQaRows(rows, sheet);

  const result: CommitResult = {
    kind: "qa",
    inserted: 0,
    updated: 0,
    skippedExisting: 0,
    skippedMissing: 0,
    addedSimilar: 0,
    status: options.status,
  };

  withTransaction(() => {
    const insert = db.prepare(
      `INSERT INTO qa (id, question, similar, answer, category, status, caution, is_medical, used_count, created_by, created_at, updated_at, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'import', ?, ?, 'dirty')`,
    );
    const update = db.prepare(
      `UPDATE qa SET question = ?, similar = ?, answer = ?, category = ?, caution = ?, is_medical = ?, updated_at = ?, sync_state = 'dirty'
       WHERE id = ?`,
    );
    const exists = db.prepare("SELECT id FROM qa WHERE id = ?");

    for (const row of parsed) {
      const now = nowText();
      const found = exists.get(row.id) as { id: string } | undefined;

      if (found) {
        if (options.strategy === "insert-only") {
          result.skippedExisting += 1;
          continue;
        }
        update.run(
          row.question,
          JSON.stringify(row.similar),
          row.answer,
          row.category,
          row.caution,
          row.isMedical ? 1 : 0,
          now,
          row.id,
        );
        result.updated += 1;
      } else {
        insert.run(
          row.id || nextBizNo("qa"),
          row.question,
          JSON.stringify(row.similar),
          row.answer,
          row.category,
          options.status,
          row.caution,
          row.isMedical ? 1 : 0,
          now,
          now,
        );
        result.inserted += 1;
      }
      recordOutbox("qa", row.id, found ? "update" : "insert");
    }
  });

  return result;
}

/**
 * 相似问法补录：只向已有 QA 追加问法，不改答案、不改审核状态。
 * 问法只是召回入口，不影响答案准确性，因此已发布知识补录问法无需重新审核。
 */
function commitSimilar(options: CommitOptions): CommitResult {
  const { sheetName: sheet, rows } = readSheet(options.filePath, options.sheetName ?? DEFAULT_SHEET.similar);
  const { parsed } = parseSimilarRows(rows, sheet);

  const result: CommitResult = {
    kind: "similar",
    inserted: 0,
    updated: 0,
    skippedExisting: 0,
    skippedMissing: 0,
    addedSimilar: 0,
    status: null,
  };

  withTransaction(() => {
    const select = db.prepare("SELECT similar FROM qa WHERE id = ?");
    const update = db.prepare("UPDATE qa SET similar = ?, updated_at = ?, sync_state = 'dirty' WHERE id = ?");

    for (const row of parsed) {
      const hit = select.get(row.id) as { similar: string } | undefined;
      if (!hit) {
        result.skippedMissing += 1;
        continue;
      }

      const existing = safeParse(hit.similar);
      const merged = [...existing];
      for (const s of row.similar) {
        if (!merged.includes(s)) merged.push(s);
      }

      if (merged.length === existing.length) {
        result.skippedExisting += 1;
        continue;
      }

      update.run(JSON.stringify(merged), nowText(), row.id);
      result.addedSimilar += merged.length - existing.length;
      result.updated += 1;
      recordOutbox("qa", row.id, "update");
    }
  });

  return result;
}
