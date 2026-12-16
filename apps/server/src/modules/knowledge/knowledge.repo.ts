import {
  nowText,
  type DocChunkItem,
  type DocReviewStatus,
  type DocSearchHit,
  type EvidenceLevel,
  type MedicalDocItem,
  type MedicalDocType,
  type ProductDocItem,
} from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { HttpError } from "../../infra/http";
import { recordOutbox } from "../../infra/outbox";
import { chunkDocumentText, parseUploadedDocument } from "../../infra/parse/doc-parser";
import { nextBizNo } from "../../infra/seq";
import { parseCsvTable } from "../product/product.repo";

interface ProductDocRow {
  product_no: string;
  youzan_product_id: string | null;
  product_name: string;
  product_category: string;
  ingredients: string;
  specification: string;
  instructions: string;
  precautions: string;
  contraindications: string;
  source_file: string | null;
  source_text: string;
  version: string;
  review_status: DocReviewStatus;
  created_at: string;
  updated_at: string;
  sync_state: ProductDocItem["syncState"];
}

interface MedicalDocRow {
  doc_no: string;
  doc_name: string;
  doc_type: MedicalDocType;
  evidence_level: EvidenceLevel;
  version: string;
  source_file: string | null;
  raw_text: string;
  has_text_layer: number;
  review_status: DocReviewStatus;
  chunk_count: number;
  created_at: string;
  updated_at: string;
  sync_state: MedicalDocItem["syncState"];
}

interface ChunkRow {
  id: number;
  doc_no: string;
  doc_kind: "product" | "medical";
  chunk_index: number;
  section_path: string;
  page_no: number | null;
  content: string;
  doc_name: string;
  doc_type: string;
  evidence_level: string | null;
  version: string;
}

function toProductDoc(r: ProductDocRow): ProductDocItem {
  return {
    productNo: r.product_no,
    youzanProductId: r.youzan_product_id,
    productName: r.product_name,
    productCategory: r.product_category,
    ingredients: r.ingredients,
    specification: r.specification,
    instructions: r.instructions,
    precautions: r.precautions,
    contraindications: r.contraindications,
    sourceFile: r.source_file,
    sourceText: r.source_text,
    version: r.version,
    reviewStatus: r.review_status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    syncState: r.sync_state,
  };
}

function toMedicalDoc(r: MedicalDocRow): MedicalDocItem {
  return {
    docNo: r.doc_no,
    docName: r.doc_name,
    docType: r.doc_type,
    evidenceLevel: r.evidence_level,
    version: r.version,
    sourceFile: r.source_file,
    rawText: r.raw_text,
    hasTextLayer: r.has_text_layer === 1,
    reviewStatus: r.review_status,
    chunkCount: r.chunk_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    syncState: r.sync_state,
  };
}

function toChunk(r: ChunkRow): DocChunkItem {
  return {
    id: r.id,
    docNo: r.doc_no,
    docKind: r.doc_kind,
    chunkIndex: r.chunk_index,
    sectionPath: r.section_path,
    pageNo: r.page_no,
    content: r.content,
    docName: r.doc_name,
    docType: r.doc_type,
    evidenceLevel: r.evidence_level,
    version: r.version,
  };
}

function deleteChunks(docNo: string, docKind: "product" | "medical"): void {
  db.prepare("DELETE FROM doc_chunk WHERE doc_no = ? AND doc_kind = ?").run(docNo, docKind);
}

function rebuildProductDocChunks(doc: ProductDocItem): number {
  deleteChunks(doc.productNo, "product");
  const sections: Array<[string, string]> = [
    ["成分信息", doc.ingredients],
    ["规格", doc.specification],
    ["使用说明", doc.instructions],
    ["注意事项", doc.precautions],
    ["禁忌", doc.contraindications],
  ];
  const combinedParts = sections
    .filter(([, text]) => text.trim().length > 0)
    .map(([title, text]) => `【${title}】\n${text.trim()}`);
  if (doc.sourceText.trim()) {
    combinedParts.push(`【原始资料】\n${doc.sourceText.trim()}`);
  }
  const chunks = chunkDocumentText(combinedParts.join("\n\n"));
  const insert = db.prepare(
    `INSERT INTO doc_chunk (doc_no, doc_kind, chunk_index, section_path, page_no, content, doc_name, doc_type, evidence_level, version)
     VALUES (?, 'product', ?, ?, ?, ?, ?, '产品资料', NULL, ?)`,
  );
  for (const ch of chunks) {
    insert.run(doc.productNo, ch.chunkIndex, ch.sectionPath, ch.pageNo, ch.content, doc.productName, doc.version);
  }
  return chunks.length;
}

function rebuildMedicalDocChunks(doc: MedicalDocItem): number {
  deleteChunks(doc.docNo, "medical");
  const chunks = chunkDocumentText(doc.rawText);
  const insert = db.prepare(
    `INSERT INTO doc_chunk (doc_no, doc_kind, chunk_index, section_path, page_no, content, doc_name, doc_type, evidence_level, version)
     VALUES (?, 'medical', ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const ch of chunks) {
    insert.run(
      doc.docNo,
      ch.chunkIndex,
      ch.sectionPath,
      ch.pageNo,
      ch.content,
      doc.docName,
      doc.docType,
      doc.evidenceLevel,
      doc.version,
    );
  }
  db.prepare("UPDATE medical_doc SET chunk_count = ? WHERE doc_no = ?").run(chunks.length, doc.docNo);
  return chunks.length;
}

// ==================== E. 产品知识库（T09） ====================

export function listProductDocs(query: { keyword?: string; category?: string; status?: string } = {}): ProductDocItem[] {
  const where: string[] = [];
  const params: string[] = [];
  if (query.status && query.status !== "all") {
    where.push("review_status = ?");
    params.push(query.status);
  }
  if (query.category && query.category !== "all") {
    where.push("product_category = ?");
    params.push(query.category);
  }
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim()}%`;
    where.push("(product_no LIKE ? OR product_name LIKE ? OR ingredients LIKE ? OR youzan_product_id LIKE ?)");
    params.push(kw, kw, kw, kw);
  }
  const sql = `SELECT * FROM product_doc ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY updated_at DESC`;
  const rows = db.prepare(sql).all(...params) as unknown as ProductDocRow[];
  return rows.map(toProductDoc);
}

export function getProductDoc(productNo: string): ProductDocItem | null {
  const row = db.prepare("SELECT * FROM product_doc WHERE product_no = ?").get(productNo) as ProductDocRow | undefined;
  return row ? toProductDoc(row) : null;
}

export interface CreateProductDocInput {
  youzanProductId?: string | null;
  productName: string;
  productCategory?: string;
  ingredients?: string;
  specification?: string;
  instructions?: string;
  precautions?: string;
  contraindications?: string;
  sourceFileName?: string;
  sourceFileBase64?: string;
  sourceText?: string;
  version?: string;
}

export function createProductDoc(input: CreateProductDocInput): ProductDocItem {
  let sourceFile: string | null = null;
  let sourceText = (input.sourceText ?? "").trim();

  if (input.sourceFileName && input.sourceFileBase64) {
    const buf = Buffer.from(input.sourceFileBase64, "base64");
    const parsed = parseUploadedDocument("product", input.sourceFileName, buf, true);
    sourceFile = parsed.savedRelPath;
    if (!sourceText && parsed.text) sourceText = parsed.text;
  }

  const no = withTransaction((): string => {
    const productNo = nextBizNo("product");
    const now = nowText();
    db.prepare(
      `INSERT INTO product_doc
        (product_no, youzan_product_id, product_name, product_category, ingredients, specification,
         instructions, precautions, contraindications, source_file, source_text, version, review_status,
         created_at, updated_at, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 'dirty')`,
    ).run(
      productNo,
      input.youzanProductId?.trim() || null,
      input.productName.trim(),
      (input.productCategory ?? "").trim(),
      (input.ingredients ?? "").trim(),
      (input.specification ?? "").trim(),
      (input.instructions ?? "").trim(),
      (input.precautions ?? "").trim(),
      (input.contraindications ?? "").trim(),
      sourceFile,
      sourceText,
      (input.version ?? "v1.0").trim() || "v1.0",
      now,
      now,
    );
    recordOutbox("product_doc", productNo, "insert");
    return productNo;
  });

  return getProductDoc(no)!;
}

export function updateProductDoc(productNo: string, patch: Partial<CreateProductDocInput>): ProductDocItem {
  const existing = getProductDoc(productNo);
  if (!existing) throw new HttpError(404, "产品资料不存在", "not_found");

  let nextSourceFile = existing.sourceFile;
  let nextSourceText = patch.sourceText !== undefined ? patch.sourceText.trim() : existing.sourceText;
  if (patch.sourceFileName && patch.sourceFileBase64) {
    const buf = Buffer.from(patch.sourceFileBase64, "base64");
    const parsed = parseUploadedDocument("product", patch.sourceFileName, buf, true);
    nextSourceFile = parsed.savedRelPath;
    if (parsed.text) nextSourceText = parsed.text;
  }

  // 已发布资料被修改后回退待审核，并移除旧索引（E05）
  const nextStatus: DocReviewStatus = existing.reviewStatus === "published" ? "pending" : existing.reviewStatus;

  withTransaction(() => {
    db.prepare(
      `UPDATE product_doc
       SET youzan_product_id = ?, product_name = ?, product_category = ?, ingredients = ?, specification = ?,
           instructions = ?, precautions = ?, contraindications = ?, source_file = ?, source_text = ?,
           version = ?, review_status = ?, updated_at = ?, sync_state = 'dirty'
       WHERE product_no = ?`,
    ).run(
      patch.youzanProductId !== undefined ? patch.youzanProductId?.trim() || null : existing.youzanProductId,
      patch.productName !== undefined ? patch.productName.trim() : existing.productName,
      patch.productCategory !== undefined ? patch.productCategory.trim() : existing.productCategory,
      patch.ingredients !== undefined ? patch.ingredients.trim() : existing.ingredients,
      patch.specification !== undefined ? patch.specification.trim() : existing.specification,
      patch.instructions !== undefined ? patch.instructions.trim() : existing.instructions,
      patch.precautions !== undefined ? patch.precautions.trim() : existing.precautions,
      patch.contraindications !== undefined ? patch.contraindications.trim() : existing.contraindications,
      nextSourceFile,
      nextSourceText,
      patch.version !== undefined ? patch.version.trim() || existing.version : existing.version,
      nextStatus,
      nowText(),
      productNo,
    );
    deleteChunks(productNo, "product");
    recordOutbox("product_doc", productNo, "update");
  });

  return getProductDoc(productNo)!;
}

export function reviewProductDoc(
  productNo: string,
  action: "approve" | "reject" | "disable",
  reason: string,
  operator: string,
): ProductDocItem {
  const existing = getProductDoc(productNo);
  if (!existing) throw new HttpError(404, "产品资料不存在", "not_found");
  if (action === "reject" && !reason.trim()) {
    throw new HttpError(400, "驳回必须填写原因", "reason_required");
  }
  const nextStatus: DocReviewStatus = action === "approve" ? "published" : action === "reject" ? "rejected" : "disabled";

  withTransaction(() => {
    const now = nowText();
    db.prepare("UPDATE product_doc SET review_status = ?, updated_at = ?, sync_state = 'dirty' WHERE product_no = ?").run(
      nextStatus,
      now,
      productNo,
    );
    db.prepare(
      "INSERT INTO review_log (biz_type, biz_no, action, reason, operator, created_at) VALUES ('product_doc', ?, ?, ?, ?, ?)",
    ).run(productNo, action, reason || null, operator, now);
    if (nextStatus === "published") {
      rebuildProductDocChunks({ ...existing, reviewStatus: "published" });
    } else {
      deleteChunks(productNo, "product");
    }
    recordOutbox("product_doc", productNo, "update");
  });

  return getProductDoc(productNo)!;
}

export function importProductDocsCsv(csvText: string): { total: number; inserted: number; errors: Array<{ row: number; message: string }> } {
  const table = parseCsvTable(csvText);
  if (table.length < 2) throw new HttpError(400, "CSV 内容为空或缺少数据行", "empty_csv");
  const headers = table[0].map((h) => h.trim());
  const idx = (names: string[]): number => headers.findIndex((h) => names.includes(h));

  const iName = idx(["产品名称", "product_name"]);
  if (iName < 0) throw new HttpError(400, "缺少必填列：「产品名称」", "missing_columns");

  const iYz = idx(["有赞商品ID", "youzan_product_id"]);
  const iCat = idx(["产品分类", "product_category"]);
  const iIng = idx(["成分信息", "ingredients"]);
  const iSpec = idx(["规格", "specification"]);
  const iInst = idx(["使用说明", "instructions"]);
  const iPrec = idx(["注意事项", "precautions"]);
  const iContra = idx(["禁忌", "contraindications"]);
  const iVer = idx(["资料版本", "version"]);

  let inserted = 0;
  const errors: Array<{ row: number; message: string }> = [];

  for (let r = 1; r < table.length; r += 1) {
    const cols = table[r];
    const name = (cols[iName] ?? "").trim();
    if (!name) {
      errors.push({ row: r + 1, message: "产品名称为空" });
      continue;
    }
    createProductDoc({
      productName: name,
      youzanProductId: iYz >= 0 ? cols[iYz] : undefined,
      productCategory: iCat >= 0 ? cols[iCat] : undefined,
      ingredients: iIng >= 0 ? cols[iIng] : undefined,
      specification: iSpec >= 0 ? cols[iSpec] : undefined,
      instructions: iInst >= 0 ? cols[iInst] : undefined,
      precautions: iPrec >= 0 ? cols[iPrec] : undefined,
      contraindications: iContra >= 0 ? cols[iContra] : undefined,
      version: iVer >= 0 && cols[iVer]?.trim() ? cols[iVer].trim() : "v1.0",
    });
    inserted += 1;
  }

  return { total: table.length - 1, inserted, errors };
}

// ==================== F. 医药知识库（T10，图书馆模式） ====================

export function listMedicalDocs(query: {
  keyword?: string;
  docType?: string;
  evidenceLevel?: string;
  status?: string;
} = {}): MedicalDocItem[] {
  const where: string[] = [];
  const params: string[] = [];
  if (query.status && query.status !== "all") {
    where.push("review_status = ?");
    params.push(query.status);
  }
  if (query.docType && query.docType !== "all") {
    where.push("doc_type = ?");
    params.push(query.docType);
  }
  if (query.evidenceLevel && query.evidenceLevel !== "all") {
    where.push("evidence_level = ?");
    params.push(query.evidenceLevel);
  }
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim()}%`;
    where.push("(doc_no LIKE ? OR doc_name LIKE ? OR raw_text LIKE ?)");
    params.push(kw, kw, kw);
  }
  const sql = `SELECT * FROM medical_doc ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY updated_at DESC`;
  const rows = db.prepare(sql).all(...params) as unknown as MedicalDocRow[];
  return rows.map(toMedicalDoc);
}

export function getMedicalDoc(docNo: string): { item: MedicalDocItem; chunks: DocChunkItem[] } | null {
  const row = db.prepare("SELECT * FROM medical_doc WHERE doc_no = ?").get(docNo) as MedicalDocRow | undefined;
  if (!row) return null;
  const chunkRows = db
    .prepare("SELECT * FROM doc_chunk WHERE doc_no = ? AND doc_kind = 'medical' ORDER BY chunk_index ASC")
    .all(docNo) as unknown as ChunkRow[];
  return { item: toMedicalDoc(row), chunks: chunkRows.map(toChunk) };
}

export interface CreateMedicalDocInput {
  docName: string;
  docType: MedicalDocType;
  evidenceLevel: EvidenceLevel;
  version?: string;
  rawText?: string;
  fileName?: string;
  fileBase64?: string;
}

export function createMedicalDoc(input: CreateMedicalDocInput): MedicalDocItem {
  let sourceFile: string | null = null;
  let rawText = (input.rawText ?? "").trim();
  let hasTextLayer = rawText.length > 0;

  if (input.fileName && input.fileBase64) {
    const buf = Buffer.from(input.fileBase64, "base64");
    const parsed = parseUploadedDocument("medical", input.fileName, buf, true);
    sourceFile = parsed.savedRelPath;
    if (!rawText) {
      rawText = parsed.text;
      hasTextLayer = parsed.hasTextLayer;
    } else {
      hasTextLayer = true;
    }
  }

  const no = withTransaction((): string => {
    const docNo = nextBizNo("doc");
    const now = nowText();
    db.prepare(
      `INSERT INTO medical_doc
        (doc_no, doc_name, doc_type, evidence_level, version, source_file, raw_text, has_text_layer,
         review_status, chunk_count, created_at, updated_at, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, 'dirty')`,
    ).run(
      docNo,
      input.docName.trim(),
      input.docType,
      input.evidenceLevel,
      (input.version ?? "v1.0").trim() || "v1.0",
      sourceFile,
      rawText,
      hasTextLayer ? 1 : 0,
      now,
      now,
    );
    recordOutbox("medical_doc", docNo, "insert");
    return docNo;
  });

  return getMedicalDoc(no)!.item;
}

export function updateMedicalDoc(docNo: string, patch: Partial<CreateMedicalDocInput>): MedicalDocItem {
  const found = getMedicalDoc(docNo);
  if (!found) throw new HttpError(404, "医药资料不存在", "not_found");
  const existing = found.item;

  let nextSourceFile = existing.sourceFile;
  let nextRawText = patch.rawText !== undefined ? patch.rawText.trim() : existing.rawText;
  let nextHasTextLayer = nextRawText.length > 0 ? true : existing.hasTextLayer;

  if (patch.fileName && patch.fileBase64) {
    const buf = Buffer.from(patch.fileBase64, "base64");
    const parsed = parseUploadedDocument("medical", patch.fileName, buf, true);
    nextSourceFile = parsed.savedRelPath;
    if (parsed.text) {
      nextRawText = parsed.text;
      nextHasTextLayer = parsed.hasTextLayer;
    }
  }

  const nextStatus: DocReviewStatus = existing.reviewStatus === "published" ? "pending" : existing.reviewStatus;

  withTransaction(() => {
    db.prepare(
      `UPDATE medical_doc
       SET doc_name = ?, doc_type = ?, evidence_level = ?, version = ?, source_file = ?,
           raw_text = ?, has_text_layer = ?, review_status = ?, chunk_count = ?, updated_at = ?, sync_state = 'dirty'
       WHERE doc_no = ?`,
    ).run(
      patch.docName !== undefined ? patch.docName.trim() : existing.docName,
      patch.docType ?? existing.docType,
      patch.evidenceLevel ?? existing.evidenceLevel,
      patch.version !== undefined ? patch.version.trim() || existing.version : existing.version,
      nextSourceFile,
      nextRawText,
      nextHasTextLayer ? 1 : 0,
      nextStatus,
      0,
      nowText(),
      docNo,
    );
    deleteChunks(docNo, "medical");
    recordOutbox("medical_doc", docNo, "update");
  });

  return getMedicalDoc(docNo)!.item;
}

export function reviewMedicalDoc(
  docNo: string,
  action: "approve" | "reject" | "disable",
  reason: string,
  operator: string,
): { item: MedicalDocItem; chunks: DocChunkItem[] } {
  const found = getMedicalDoc(docNo);
  if (!found) throw new HttpError(404, "医药资料不存在", "not_found");
  const existing = found.item;
  if (action === "reject" && !reason.trim()) {
    throw new HttpError(400, "驳回必须填写原因", "reason_required");
  }
  if (action === "approve" && !existing.rawText.trim()) {
    throw new HttpError(400, "该资料暂无正文（如扫描件请先人工录入文本）后再审核上架", "empty_text");
  }

  const nextStatus: DocReviewStatus = action === "approve" ? "published" : action === "reject" ? "rejected" : "disabled";

  withTransaction(() => {
    const now = nowText();
    db.prepare("UPDATE medical_doc SET review_status = ?, updated_at = ?, sync_state = 'dirty' WHERE doc_no = ?").run(
      nextStatus,
      now,
      docNo,
    );
    db.prepare(
      "INSERT INTO review_log (biz_type, biz_no, action, reason, operator, created_at) VALUES ('medical_doc', ?, ?, ?, ?, ?)",
    ).run(docNo, action, reason || null, operator, now);

    if (nextStatus === "published") {
      rebuildMedicalDocChunks({ ...existing, reviewStatus: "published" });
    } else {
      deleteChunks(docNo, "medical");
      db.prepare("UPDATE medical_doc SET chunk_count = 0 WHERE doc_no = ?").run(docNo);
    }
    recordOutbox("medical_doc", docNo, "update");
  });

  return getMedicalDoc(docNo)!;
}

// ==================== 资料片段检索（F05/F06 + 问答页联动） ====================

const DOC_QUERY_NOISE =
  /请问|怎么样|怎么办|怎么吃|怎么喝|怎么用|怎么|为什么|什么|能不能|可以吗|可以|有没有|是不是|多少|如何服用|如何|哪里|一下|这个|那个|你们|我们|今天|明天|后天|昨天|有什么|是什么|功效与作用|功效作用|功效|作用|好处|效果|用途|主治|用法用量|用法|用量|服用方法|服用|禁忌|注意事项|注意|成分|配料|规格|价格|多少钱|介绍|说明|适合|人群|推荐|[？?！!，,。.\s、：:（）()【】[\]「」""''吗呢啊吧的了么]/g;

/** 古籍中常见的“复方配料顺带提及”特征，用于降低非主药条文的误命中 */
const PRESCRIPTION_LIST_NOISE = /共为末|每服|煎汤送下|酒调服|为丸|水煎服|一两|五钱|二两|三钱/;

function tokenizeChars(text: string): { singles: Set<string>; bigrams: Set<string> } {
  const clean = text.toLowerCase().replace(/[^\u4e00-\u9fa5a-z0-9]/g, "");
  const singles = new Set<string>();
  const bigrams = new Set<string>();
  for (let i = 0; i < clean.length; i += 1) {
    singles.add(clean[i]);
    if (i + 1 < clean.length) bigrams.add(clean.slice(i, i + 2));
  }
  return { singles, bigrams };
}

function scoreChunk(query: string, chunk: ChunkRow): number {
  const stripped = query.trim().replace(DOC_QUERY_NOISE, "").trim();
  const effectiveQuery = stripped.length >= 2 ? stripped : query.trim();
  const qTok = tokenizeChars(effectiveQuery);
  if (qTok.singles.size === 0) return 0;

  const title = `${chunk.doc_name} ${chunk.section_path}`.toLowerCase();
  const haystack = `${chunk.doc_name} ${chunk.section_path} ${chunk.content}`;
  const hayLower = haystack.toLowerCase();
  const cTok = tokenizeChars(haystack);

  let singleHit = 0;
  for (const ch of qTok.singles) {
    if (cTok.singles.has(ch)) singleHit += 1;
  }
  let bigramHit = 0;
  for (const bg of qTok.bigrams) {
    if (cTok.bigrams.has(bg)) bigramHit += 1;
  }

  // 长于 1 字的查询如果连一个连续双字词都没命中，视为无关（杜绝古文散落单字凑分）
  if (qTok.bigrams.size > 0 && bigramHit === 0) {
    return 0;
  }

  const qLower = effectiveQuery.toLowerCase();
  const inTitle = qLower.length >= 2 && title.includes(qLower);
  const inBody = qLower.length >= 2 && hayLower.includes(qLower);

  // 古籍医药库严格主词约束：3~6字明确主词（如“马鹿茸”“铁皮石斛”）若正文/标题中未整词出现，禁止仅靠子词拆字误捞
  if (chunk.doc_kind === "medical" && qLower.length >= 3 && qLower.length <= 6 && !inTitle && !inBody) {
    return 0;
  }

  const sScore = singleHit / qTok.singles.size;
  const bScore = qTok.bigrams.size > 0 ? bigramHit / qTok.bigrams.size : sScore;
  // 以连续双字词命中率为主，大幅压低散落单字权重
  let score = 0.15 * sScore + 0.85 * bScore;

  if (inTitle) {
    score = Math.min(1, score + 0.3);
  } else if (inBody) {
    score = Math.min(1, score + 0.2);
  } else if (qTok.bigrams.size >= 3 && bigramHit === 1) {
    // 较长问句只偶然碰上 1 个双字词且不在标题中，压低得分防误命中
    score = Math.min(score, 0.28);
  }

  // 古籍中仅作为复方配料顺带提及（如“鹿茸一两…共为末”）而非主条目时降权
  if (chunk.doc_kind === "medical" && !inTitle && PRESCRIPTION_LIST_NOISE.test(chunk.content)) {
    score *= 0.5;
  }

  return Math.round(score * 1000) / 1000;
}

export function searchDocChunks(options: {
  query: string;
  docKind?: "product" | "medical" | "all";
  docType?: string;
  limit?: number;
  minScore?: number;
}): DocSearchHit[] {
  const q = options.query.trim();
  if (!q) return [];

  const where: string[] = [];
  const params: string[] = [];
  if (options.docKind && options.docKind !== "all") {
    where.push("doc_kind = ?");
    params.push(options.docKind);
  }
  if (options.docType && options.docType !== "all") {
    where.push("doc_type = ?");
    params.push(options.docType);
  }

  const rows = db
    .prepare(`SELECT * FROM doc_chunk ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`)
    .all(...params) as unknown as ChunkRow[];

  const minScore = options.minScore ?? 0.25;
  const scored: DocSearchHit[] = [];
  for (const row of rows) {
    const score = scoreChunk(q, row);
    if (score < minScore) continue;
    scored.push({
      docNo: row.doc_no,
      docKind: row.doc_kind,
      docName: row.doc_name,
      docType: row.doc_type,
      evidenceLevel: row.evidence_level,
      version: row.version,
      sectionPath: row.section_path,
      pageNo: row.page_no,
      content: row.content,
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, options.limit ?? 5);
}
