import { createRequire } from "node:module";
import { nowText, type QaStatus } from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { nextBizNo } from "../../infra/seq";
import { recordOutbox } from "../../infra/outbox";
import { HttpError } from "../../infra/http";
import { createProductDoc, reviewProductDoc } from "../knowledge/knowledge.repo";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const XLSX = require("xlsx") as {
  read: (buf: Buffer | string, opts: Record<string, unknown>) => { SheetNames: string[]; Sheets: Record<string, unknown> };
  utils: { sheet_to_json: <T>(ws: unknown, opts: Record<string, unknown>) => T[] };
};

const CATEGORY_ALIAS: Record<string, string> = {
  会员与活动: "会员",
  售后退换: "售后",
};

function parseWorkbookRows(fileName: string, fileBase64: string): { sheetName: string; rows: Array<Record<string, string>> } {
  const lower = fileName.toLowerCase();
  if (![".xlsx", ".xls", ".csv"].some((ext) => lower.endsWith(ext))) {
    throw new HttpError(400, "仅支持上传 .xlsx、.xls 或 .csv 文件");
  }
  const cleanB64 = fileBase64.includes(",") ? fileBase64.slice(fileBase64.indexOf(",") + 1) : fileBase64;
  const buf = Buffer.from(cleanB64, "base64");
  if (buf.length === 0) throw new HttpError(400, "上传文件为空");
  if (buf.length > 20 * 1024 * 1024) throw new HttpError(400, "单个表格文件不能超过 20 MB");

  let wb: { SheetNames: string[]; Sheets: Record<string, unknown> };
  if (lower.endsWith(".csv")) {
    // 兼容 UTF-8 / UTF-8 BOM 与 Windows GBK 编码 CSV
    let text = buf.toString("utf8").replace(/^\uFEFF/, "");
    if (text.includes("\uFFFD")) {
      try {
        text = new TextDecoder("gb18030").decode(buf);
      } catch {
        // 回退 UTF-8
      }
    }
    wb = XLSX.read(text, { type: "string" });
  } else {
    wb = XLSX.read(buf, { type: "buffer", codepage: 65001 });
  }

  const sheetName = wb.SheetNames[0];
  if (!sheetName || !wb.Sheets[sheetName]) {
    throw new HttpError(400, "未能从文件中读取到有效工作表");
  }
  const rows = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[sheetName], { defval: "", raw: false });
  return { sheetName, rows };
}

function pickCol(row: Record<string, string>, aliases: string[]): string {
  for (const key of Object.keys(row)) {
    const clean = key.replace(/^\uFEFF/, "").trim();
    if (aliases.includes(clean)) {
      const val = String(row[key] ?? "").trim();
      if (val) return val;
    }
  }
  return "";
}

function splitSimilar(raw: string): string[] {
  if (!raw.trim()) return [];
  return raw
    .split(/[\n\r;；、|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseMedicalFlag(raw: string, textForGuess: string): number {
  const v = raw.trim().toLowerCase();
  if (["是", "true", "1", "yes", "y"].includes(v)) return 1;
  if (["否", "false", "0", "no", "n"].includes(v)) return 0;
  return /(孕妇|哺乳|高血压|糖尿病|心脏病|肾炎|禁忌|副作用|不良反应|遵医嘱|咨询医生)/.test(textForGuess) ? 1 : 0;
}

/* ================================ QA 批量上传 ================================ */

export interface QaUploadOptions {
  fileName: string;
  fileBase64: string;
  dryRun?: boolean;
  strategy?: "insert-only" | "upsert";
  status?: QaStatus;
}

export interface QaUploadSample {
  rowNo: number;
  id: string;
  question: string;
  category: string;
  similarCount: number;
  answerPreview: string;
  action: "insert" | "update" | "skip";
  reason?: string;
}

export interface QaUploadResult {
  fileName: string;
  sheetName: string;
  dryRun: boolean;
  totalRows: number;
  inserted: number;
  updated: number;
  skipped: number;
  errors: Array<{ rowNo: number; message: string }>;
  sample: QaUploadSample[];
}

export function importQaFromUpload(opts: QaUploadOptions): QaUploadResult {
  const { sheetName, rows } = parseWorkbookRows(opts.fileName, opts.fileBase64);
  const strategy = opts.strategy ?? "insert-only";
  const targetStatus: QaStatus = opts.status ?? "pending";
  const dryRun = opts.dryRun ?? true;

  const existingById = new Map<string, string>();
  const existingByQuestion = new Map<string, string>();
  const existingRows = db.prepare("SELECT id, question FROM qa").all() as Array<{ id: string; question: string }>;
  for (const r of existingRows) {
    existingById.set(r.id, r.id);
    existingByQuestion.set(r.question.trim().toLowerCase(), r.id);
  }

  const errors: Array<{ rowNo: number; message: string }> = [];
  const sample: QaUploadSample[] = [];
  const pendingOps: Array<{
    action: "insert" | "update";
    id: string;
    question: string;
    similar: string[];
    answer: string;
    category: string;
    caution: string | null;
    isMedical: number;
    relatedProductId: string | null;
  }> = [];

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  rows.forEach((rawRow, idx) => {
    const rowNo = idx + 2;
    const question = pickCol(rawRow, ["标准问题", "问题", "客户问题", "咨询问题", "常见咨询问题", "question"]);
    const rawAnswer = pickCol(rawRow, ["标准答案", "答案", "标准回复", "回复", "客服回复", "参考回复", "answer"]);
    const answer = rawAnswer.replace(/^\s*答案\s*[:：]\s*/, "").trim();

    if (!question && !answer) return; // 跳过全空行
    if (!question || !answer) {
      skipped += 1;
      const msg = !question ? "缺少「标准问题」" : "缺少「标准答案」";
      errors.push({ rowNo, message: msg });
      if (sample.length < 20) {
        sample.push({
          rowNo,
          id: "—",
          question: question || "（空）",
          category: "—",
          similarCount: 0,
          answerPreview: answer.slice(0, 40) || "（空）",
          action: "skip",
          reason: msg,
        });
      }
      return;
    }

    const rawIdRaw = pickCol(rawRow, ["QA编号", "编号", "id", "qa_no"]);
    const rawId = /留空|自动生成/.test(rawIdRaw) ? "" : rawIdRaw;
    const rawCat = pickCol(rawRow, ["知识分类", "分类", "问题分类", "类别", "category"]) || "产品信息";
    const category = CATEGORY_ALIAS[rawCat] ?? rawCat;
    const similar = splitSimilar(pickCol(rawRow, ["相似问法", "相似问", "同义问", "similar"]));
    const caution = pickCol(rawRow, ["注意事项", "备注", "关联销售建议", "caution"]) || null;
    const isMedical = parseMedicalFlag(
      pickCol(rawRow, ["医药类", "是否医药", "医药安全", "is_medical"]),
      `${question} ${answer} ${caution ?? ""}`,
    );
    const relatedProductId = pickCol(rawRow, ["关联商品ID", "关联有赞商品ID", "商品ID", "related_product_id"]) || null;

    const matchedId = (rawId && existingById.get(rawId)) || existingByQuestion.get(question.trim().toLowerCase()) || "";

    if (matchedId) {
      if (strategy === "insert-only") {
        skipped += 1;
        if (sample.length < 20) {
          sample.push({
            rowNo,
            id: matchedId,
            question,
            category,
            similarCount: similar.length,
            answerPreview: answer.slice(0, 50),
            action: "skip",
            reason: "已存在（仅新增模式跳过）",
          });
        }
        return;
      }
      updated += 1;
      pendingOps.push({
        action: "update",
        id: matchedId,
        question,
        similar,
        answer,
        category,
        caution,
        isMedical,
        relatedProductId,
      });
      if (sample.length < 20) {
        sample.push({
          rowNo,
          id: matchedId,
          question,
          category,
          similarCount: similar.length,
          answerPreview: answer.slice(0, 50),
          action: "update",
        });
      }
    } else {
      inserted += 1;
      const previewId = rawId || "（自动生成编号）";
      pendingOps.push({
        action: "insert",
        id: rawId,
        question,
        similar,
        answer,
        category,
        caution,
        isMedical,
        relatedProductId,
      });
      if (sample.length < 20) {
        sample.push({
          rowNo,
          id: previewId,
          question,
          category,
          similarCount: similar.length,
          answerPreview: answer.slice(0, 50),
          action: "insert",
        });
      }
    }
  });

  if (!dryRun && pendingOps.length > 0) {
    const now = nowText();
    withTransaction(() => {
      const insertStmt = db.prepare(
        `INSERT INTO qa (id, question, similar, answer, category, status, caution, is_medical, related_product_id, used_count, created_at, updated_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'dirty')`,
      );
      const updateStmt = db.prepare(
        `UPDATE qa SET question = ?, similar = ?, answer = ?, category = ?, caution = ?, is_medical = ?, related_product_id = ?, updated_at = ?, sync_state = 'dirty' WHERE id = ?`,
      );

      for (const op of pendingOps) {
        if (op.action === "insert") {
          const finalId = op.id && !existingById.has(op.id) ? op.id : nextBizNo("qa");
          existingById.set(finalId, finalId);
          insertStmt.run(
            finalId,
            op.question,
            JSON.stringify(op.similar),
            op.answer,
            op.category,
            targetStatus,
            op.caution,
            op.isMedical,
            op.relatedProductId,
            now,
            now,
          );
          recordOutbox("qa", finalId, "insert");
        } else {
          updateStmt.run(
            op.question,
            JSON.stringify(op.similar),
            op.answer,
            op.category,
            op.caution,
            op.isMedical,
            op.relatedProductId,
            now,
            op.id,
          );
          recordOutbox("qa", op.id, "update");
        }
      }
    });
  }

  return {
    fileName: opts.fileName,
    sheetName,
    dryRun,
    totalRows: inserted + updated + skipped,
    inserted,
    updated,
    skipped,
    errors: errors.slice(0, 30),
    sample,
  };
}

/* ============================= 产品知识库批量上传 ============================= */

export interface ProductDocUploadOptions {
  fileName: string;
  fileBase64: string;
  dryRun?: boolean;
  autoPublish?: boolean;
  reviewerId?: string;
}

export interface ProductDocUploadSample {
  rowNo: number;
  productName: string;
  productCategory: string;
  specification: string;
  instructionsPreview: string;
  action: "insert" | "skip";
  reason?: string;
}

export interface ProductDocUploadResult {
  fileName: string;
  sheetName: string;
  dryRun: boolean;
  totalRows: number;
  inserted: number;
  skipped: number;
  errors: Array<{ rowNo: number; message: string }>;
  sample: ProductDocUploadSample[];
}

export function importProductDocsFromUpload(opts: ProductDocUploadOptions): ProductDocUploadResult {
  const { sheetName, rows } = parseWorkbookRows(opts.fileName, opts.fileBase64);
  const dryRun = opts.dryRun ?? true;

  const errors: Array<{ rowNo: number; message: string }> = [];
  const sample: ProductDocUploadSample[] = [];
  const pendingItems: Array<{
    productName: string;
    youzanProductId: string | null;
    productCategory: string;
    ingredients: string;
    specification: string;
    instructions: string;
    precautions: string;
    contraindications: string;
    version: string;
    sourceText: string;
  }> = [];

  let inserted = 0;
  let skipped = 0;

  rows.forEach((rawRow, idx) => {
    const rowNo = idx + 2;
    const productName = pickCol(rawRow, ["产品名称", "商品名称", "名称", "product_name", "productName"]);
    const youzanProductId = pickCol(rawRow, ["有赞商品ID", "关联商品ID", "商品ID", "商品编号", "youzan_product_id"]) || null;
    const productCategory = pickCol(rawRow, ["产品分类", "商品分类", "分类", "category"]);
    const ingredients = pickCol(rawRow, ["成分信息", "成分", "配料", "主要成分", "原料"]);
    const specification = pickCol(rawRow, ["规格", "产品规格", "包装规格"]);
    const instructions = pickCol(rawRow, ["使用说明", "服用方法", "用法用量", "食用方法", "用法"]);
    const precautions = pickCol(rawRow, ["注意事项", "备注", "温馨提示"]);
    const contraindications = pickCol(rawRow, ["禁忌", "不适宜人群", "禁忌症"]);
    const version = pickCol(rawRow, ["资料版本", "版本", "version"]) || "v1.0";
    const sourceText = pickCol(rawRow, ["原始资料文本", "说明书全文", "补充说明", "详情"]);

    const hasAnyContent = Boolean(
      productName || productCategory || ingredients || specification || instructions || precautions || contraindications || sourceText,
    );
    if (!hasAnyContent) return;

    if (!productName) {
      skipped += 1;
      errors.push({ rowNo, message: "缺少「产品名称」" });
      if (sample.length < 20) {
        sample.push({
          rowNo,
          productName: "（空）",
          productCategory: productCategory || "—",
          specification: specification || "—",
          instructionsPreview: instructions.slice(0, 40) || "—",
          action: "skip",
          reason: "缺少「产品名称」",
        });
      }
      return;
    }

    inserted += 1;
    pendingItems.push({
      productName,
      youzanProductId,
      productCategory,
      ingredients,
      specification,
      instructions,
      precautions,
      contraindications,
      version,
      sourceText,
    });
    if (sample.length < 20) {
      sample.push({
        rowNo,
        productName,
        productCategory: productCategory || "未分类",
        specification: specification || "—",
        instructionsPreview: (instructions || ingredients || sourceText).slice(0, 45) || "—",
        action: "insert",
      });
    }
  });

  if (!dryRun && pendingItems.length > 0) {
    for (const item of pendingItems) {
      const created = createProductDoc(item);
      if (opts.autoPublish && opts.reviewerId) {
        reviewProductDoc(created.productNo, "approve", "批量导入自动审核通过", opts.reviewerId);
      }
    }
  }

  return {
    fileName: opts.fileName,
    sheetName,
    dryRun,
    totalRows: inserted + skipped,
    inserted,
    skipped,
    errors: errors.slice(0, 30),
    sample,
  };
}
