import { existsSync } from "node:fs";
import { extname, resolve } from "node:path";
import { Router } from "express";
import { z } from "zod";
import { EVIDENCE_LEVELS, MEDICAL_DOC_TYPES } from "@csw/shared";
import { projectRoot } from "../../db/client";
import { requireManager } from "../../infra/auth";
import { toCsv } from "../../infra/csv";
import { HttpError } from "../../infra/http";
import {
  createMedicalDoc,
  createProductDoc,
  getMedicalDoc,
  getProductDoc,
  importProductDocsCsv,
  listMedicalDocs,
  listProductDocs,
  reviewMedicalDoc,
  reviewProductDoc,
  searchDocChunks,
  updateMedicalDoc,
  updateProductDoc,
} from "./knowledge.repo";
import { importPublicDomainBook, searchPublicDomainBooks } from "./public-books.service";

export const knowledgeRoutes = Router();

const productDocSchema = z.object({
  youzanProductId: z.string().trim().max(100).nullable().optional(),
  productName: z.string().trim().min(1, "请填写产品名称").max(200),
  productCategory: z.string().trim().max(100).optional(),
  ingredients: z.string().max(4000).optional(),
  specification: z.string().max(500).optional(),
  instructions: z.string().max(4000).optional(),
  precautions: z.string().max(4000).optional(),
  contraindications: z.string().max(4000).optional(),
  sourceFileName: z.string().max(260).optional(),
  sourceFileBase64: z.string().optional(),
  sourceText: z.string().max(100_000).optional(),
  version: z.string().trim().max(40).optional(),
});

const medicalDocSchema = z.object({
  docName: z.string().trim().min(1, "请填写资料名称").max(200),
  docType: z.enum(MEDICAL_DOC_TYPES),
  evidenceLevel: z.enum(EVIDENCE_LEVELS),
  version: z.string().trim().max(40).optional(),
  rawText: z.string().max(200_000).optional(),
  fileName: z.string().max(260).optional(),
  fileBase64: z.string().optional(),
});

const reviewSchema = z.object({
  action: z.enum(["approve", "reject", "disable"]),
  reason: z.string().max(500).optional(),
});

// ==================== 产品知识库（E01~E06） ====================

knowledgeRoutes.get("/product", (req, res) => {
  const items = listProductDocs({
    keyword: typeof req.query.keyword === "string" ? req.query.keyword : undefined,
    category: typeof req.query.category === "string" ? req.query.category : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
  });
  res.json({ items });
});

knowledgeRoutes.get("/product/template", (_req, res) => {
  const csv = toCsv(
    ["产品名称", "有赞商品ID", "产品分类", "成分信息", "规格", "使用说明", "注意事项", "禁忌", "资料版本"],
    [
      [
        "柠檬酸钙维生素D3咀嚼片",
        "YZ-10001",
        "钙铁锌营养",
        "柠檬酸钙、维生素D3",
        "60片/瓶",
        "每日1-2片，随餐或餐后嚼服",
        "不宜超过推荐量或与同类营养素补充剂同时食用",
        "高钙血症患者禁用",
        "v1.0",
      ],
    ],
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="T09_product_doc_template.csv"');
  res.send(csv);
});

knowledgeRoutes.post("/product/import", (req, res) => {
  requireManager(req);
  const { csvText } = z.object({ csvText: z.string().min(1) }).parse(req.body);
  res.json(importProductDocsCsv(csvText));
});

knowledgeRoutes.get("/product/:no", (req, res) => {
  const item = getProductDoc(req.params.no);
  if (!item) throw new HttpError(404, "产品资料不存在", "not_found");
  res.json({ item });
});

knowledgeRoutes.post("/product", (req, res) => {
  const body = productDocSchema.parse(req.body);
  const item = createProductDoc(body);
  res.status(201).json({ item });
});

knowledgeRoutes.patch("/product/:no", (req, res) => {
  const patch = productDocSchema.partial().parse(req.body);
  const item = updateProductDoc(req.params.no, patch);
  res.json({ item });
});

knowledgeRoutes.post("/product/:no/review", (req, res) => {
  const manager = requireManager(req);
  const { action, reason } = reviewSchema.parse(req.body);
  const item = reviewProductDoc(req.params.no, action, reason ?? "", manager.id);
  res.json({ item });
});

// ==================== 医药知识库（F01~F07） ====================

knowledgeRoutes.get("/medical", (req, res) => {
  const items = listMedicalDocs({
    keyword: typeof req.query.keyword === "string" ? req.query.keyword : undefined,
    docType: typeof req.query.docType === "string" ? req.query.docType : undefined,
    evidenceLevel: typeof req.query.evidenceLevel === "string" ? req.query.evidenceLevel : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
  });
  res.json({ items });
});

const importPublicBookSchema = z.object({
  title: z.string().trim().min(1, "书名不能为空"),
  downloadUrl: z.string().trim().url("无效的下载链接").optional(),
  rawText: z.string().trim().optional(),
  docType: z.enum(MEDICAL_DOC_TYPES).default("医学书籍"),
  evidenceLevel: z.enum(EVIDENCE_LEVELS).default("中（专业文献/教材）"),
  version: z.string().trim().optional(),
  autoPublish: z.boolean().optional(),
});

knowledgeRoutes.get("/medical/public-search", async (req, res, next) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const lang = typeof req.query.lang === "string" ? req.query.lang : undefined;
    const rawSource = typeof req.query.source === "string" ? req.query.source : "tcm";
    const source = rawSource === "europepmc" || rawSource === "gutenberg" ? rawSource : "tcm";
    const items = await searchPublicDomainBooks(q, lang, source);
    res.json({ query: q, source, items });
  } catch (err) {
    next(err);
  }
});

knowledgeRoutes.post("/medical/import-public", async (req, res, next) => {
  try {
    const manager = requireManager(req);
    const body = importPublicBookSchema.parse(req.body);
    const result = await importPublicDomainBook({ ...body, operatorId: manager.id });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

knowledgeRoutes.get("/medical/:no", (req, res) => {
  const found = getMedicalDoc(req.params.no);
  if (!found) throw new HttpError(404, "医药资料不存在", "not_found");
  res.json(found);
});

/** 原件在线阅读流（用于 PDF 电子书直接在阅读器内嵌翻阅） */
knowledgeRoutes.get("/medical/:no/file", (req, res) => {
  const found = getMedicalDoc(req.params.no);
  if (!found || !found.item.sourceFile) {
    throw new HttpError(404, "该书目暂无原始电子书附件", "file_not_found");
  }
  const absPath = resolve(projectRoot, found.item.sourceFile);
  const uploadsRoot = resolve(projectRoot, "data", "uploads");
  if (!absPath.startsWith(uploadsRoot) || !existsSync(absPath)) {
    throw new HttpError(404, "原始电子书文件不存在", "file_not_found");
  }
  const ext = extname(absPath).toLowerCase();
  if (ext === ".pdf") res.setHeader("Content-Type", "application/pdf");
  else if (ext === ".epub") res.setHeader("Content-Type", "application/epub+zip");
  else if (ext === ".txt" || ext === ".md") res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", "inline");
  res.sendFile(absPath);
});

knowledgeRoutes.post("/medical", (req, res) => {
  const body = medicalDocSchema.parse(req.body);
  const item = createMedicalDoc(body);
  res.status(201).json({ item });
});

knowledgeRoutes.patch("/medical/:no", (req, res) => {
  const patch = medicalDocSchema.partial().parse(req.body);
  const item = updateMedicalDoc(req.params.no, patch);
  res.json({ item });
});

knowledgeRoutes.post("/medical/:no/review", (req, res) => {
  const manager = requireManager(req);
  const { action, reason } = reviewSchema.parse(req.body);
  const result = reviewMedicalDoc(req.params.no, action, reason ?? "", manager.id);
  res.json(result);
});

// ==================== 跨资料库片段检索（F05/F06） ====================

knowledgeRoutes.get("/search", (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q : "";
  const docKind =
    req.query.kind === "product" || req.query.kind === "medical" ? req.query.kind : "all";
  const docType = typeof req.query.docType === "string" ? req.query.docType : undefined;
  const limit = Number(req.query.limit ?? 10);
  const items = searchDocChunks({
    query: q,
    docKind,
    docType,
    limit: Number.isFinite(limit) ? Math.min(30, Math.max(1, limit)) : 10,
    minScore: 0.2,
  });
  res.json({ query: q, items });
});
