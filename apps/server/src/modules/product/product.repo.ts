import { nowText, type ProductItem, type ProductStatus, type QaItem, type QaStatus } from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { recordOutbox } from "../../infra/outbox";
import { HttpError } from "../../infra/http";

interface ProductRow {
  youzan_product_id: string;
  product_name: string;
  product_category: string;
  spec: string;
  price: number;
  product_status: ProductStatus;
  product_url: string;
  image_url: string | null;
  highlights: string | null;
  created_at: string;
  updated_at: string;
  sync_state: ProductItem["syncState"];
}

function toProduct(row: ProductRow): ProductItem {
  return {
    youzanProductId: row.youzan_product_id,
    productName: row.product_name,
    productCategory: row.product_category,
    spec: row.spec,
    price: Number(row.price),
    productStatus: row.product_status,
    productUrl: row.product_url,
    imageUrl: row.image_url,
    highlights: row.highlights,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    syncState: row.sync_state,
  };
}

export interface ProductQuery {
  keyword?: string;
  category?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

export function listProducts(query: ProductQuery = {}): {
  items: ProductItem[];
  total: number;
  categories: string[];
} {
  const where: string[] = [];
  const params: Array<string | number> = [];

  if (query.status && query.status !== "all") {
    where.push("product_status = ?");
    params.push(query.status);
  }
  if (query.category && query.category !== "all") {
    where.push("product_category = ?");
    params.push(query.category);
  }
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim()}%`;
    where.push("(youzan_product_id LIKE ? OR product_name LIKE ? OR spec LIKE ? OR product_category LIKE ?)");
    params.push(kw, kw, kw, kw);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM product ${whereSql}`).get(...params) as { c: number };
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 20));
  const offset = (page - 1) * pageSize;

  const rows = db
    .prepare(`SELECT * FROM product ${whereSql} ORDER BY CASE product_status WHEN 'on_sale' THEN 0 ELSE 1 END, updated_at DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, offset) as unknown as ProductRow[];

  const catRows = db
    .prepare("SELECT DISTINCT product_category AS c FROM product WHERE product_category <> '' ORDER BY product_category ASC")
    .all() as unknown as Array<{ c: string }>;

  return {
    items: rows.map(toProduct),
    total: totalRow.c,
    categories: catRows.map((r) => r.c),
  };
}

export function getProduct(youzanProductId: string): ProductItem | null {
  const row = db.prepare("SELECT * FROM product WHERE youzan_product_id = ?").get(youzanProductId) as
    | ProductRow
    | undefined;
  return row ? toProduct(row) : null;
}

export function getProductsByIds(ids: string[]): ProductItem[] {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (unique.length === 0) return [];
  const placeholders = unique.map(() => "?").join(",");
  const rows = db
    .prepare(`SELECT * FROM product WHERE youzan_product_id IN (${placeholders})`)
    .all(...unique) as unknown as ProductRow[];
  return rows.map(toProduct);
}

const PRODUCT_STOP_WORDS = new Set([
  "请问",
  "怎么",
  "什么",
  "可以",
  "能不能",
  "多少",
  "价格",
  "规格",
  "推荐",
  "适合",
  "你们",
  "这个",
  "那个",
  "一下",
  "有没有",
  "是否",
  "今天",
  "明天",
  "天气",
]);

/**
 * 供智能问答四库联动使用的轻量商品检索：
 * 提取客户问题中的有效词干，按商品名/分类/卖点命中数排序，仅返回确实相关的在售商品。
 */
export function searchProductsByQuery(query: string, limit = 4): ProductItem[] {
  const cleaned = query
    .replace(/[？?！!，,。.\s、：:（）()【】[\]「」""''怎么吗呢啊吧的了么]/g, " ")
    .trim();
  if (!cleaned) return [];

  const tokens = new Set<string>();
  for (const part of cleaned.split(/\s+/)) {
    if (part.length < 2) continue;
    if (!PRODUCT_STOP_WORDS.has(part)) tokens.add(part);
    if (/^[\u4e00-\u9fa5]+$/.test(part) && part.length >= 4) {
      for (let i = 0; i <= part.length - 2; i += 2) {
        const sub = part.slice(i, i + 2);
        if (!PRODUCT_STOP_WORDS.has(sub)) tokens.add(sub);
      }
      if (part.length >= 3) {
        for (let i = 0; i <= part.length - 3; i += 1) {
          const sub3 = part.slice(i, i + 3);
          if (!PRODUCT_STOP_WORDS.has(sub3)) tokens.add(sub3);
        }
      }
    }
  }
  const termList = [...tokens].slice(0, 12);
  if (termList.length === 0) return [];

  const rows = db
    .prepare("SELECT * FROM product WHERE product_status = 'on_sale'")
    .all() as unknown as ProductRow[];

  const scored: Array<{ row: ProductRow; score: number }> = [];
  for (const row of rows) {
    const name = row.product_name.toLowerCase();
    const cat = row.product_category.toLowerCase();
    const extra = `${row.spec} ${row.highlights ?? ""}`.toLowerCase();
    let score = 0;
    let nameHit = false;
    for (const t of termList) {
      const tl = t.toLowerCase();
      if (name.includes(tl)) {
        score += tl.length >= 3 ? 4 : 2.5;
        nameHit = true;
      } else if (cat.includes(tl)) {
        score += 1.5;
      } else if (extra.includes(tl)) {
        score += 1;
      }
    }
    if (nameHit && score >= 2.5) {
      scored.push({ row, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => toProduct(s.row));
}

interface RelatedQaRow {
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

export function listRelatedQasForProduct(youzanProductId: string): QaItem[] {
  const rows = db
    .prepare("SELECT * FROM qa WHERE related_product_id = ? AND status = 'published' ORDER BY used_count DESC, updated_at DESC")
    .all(youzanProductId) as unknown as RelatedQaRow[];
  return rows.map((row) => {
    let similar: string[] = [];
    try {
      const parsed: unknown = JSON.parse(row.similar);
      if (Array.isArray(parsed)) similar = parsed.filter((v): v is string => typeof v === "string");
    } catch {
      similar = [];
    }
    return {
      id: row.id,
      question: row.question,
      similar,
      answer: row.answer,
      category: row.category,
      status: row.status,
      caution: row.caution,
      isMedical: row.is_medical === 1,
      relatedProductId: row.related_product_id,
      usedCount: row.used_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      syncState: row.sync_state,
    };
  });
}

export interface UpsertProductInput {
  youzanProductId: string;
  productName: string;
  productCategory?: string;
  spec?: string;
  price?: number;
  productStatus?: ProductStatus;
  productUrl?: string;
  imageUrl?: string | null;
  highlights?: string | null;
}

/** 校验商品链接：只接受原始 http(s) 链接或空字符串，禁止自行拼接 */
export function normalizeProductUrl(raw?: string | null): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (!/^https?:\/\/\S+$/i.test(trimmed)) {
    throw new HttpError(400, "商品链接必须为完整的 http:// 或 https:// 地址（禁止手动拼接）", "invalid_url");
  }
  return trimmed;
}

export function upsertProduct(input: UpsertProductInput): { item: ProductItem; created: boolean } {
  const id = input.youzanProductId.trim();
  const name = input.productName.trim();
  if (!id) throw new HttpError(400, "有赞商品ID不能为空", "invalid_product_id");
  if (!name) throw new HttpError(400, "商品名称不能为空", "invalid_product_name");

  const url = normalizeProductUrl(input.productUrl);
  const price = Number.isFinite(input.price) ? Math.max(0, Number(input.price)) : 0;

  const created = withTransaction((): boolean => {
    const existing = db.prepare("SELECT youzan_product_id FROM product WHERE youzan_product_id = ?").get(id);
    const now = nowText();
    if (existing) {
      db.prepare(
        `UPDATE product
         SET product_name = ?, product_category = ?, spec = ?, price = ?, product_status = ?,
             product_url = ?, image_url = ?, highlights = ?, updated_at = ?, sync_state = 'dirty'
         WHERE youzan_product_id = ?`,
      ).run(
        name,
        (input.productCategory ?? "").trim(),
        (input.spec ?? "").trim(),
        price,
        input.productStatus ?? "on_sale",
        url,
        input.imageUrl?.trim() || null,
        input.highlights?.trim() || null,
        now,
        id,
      );
      recordOutbox("product", id, "update");
      return false;
    }

    db.prepare(
      `INSERT INTO product
        (youzan_product_id, product_name, product_category, spec, price, product_status, product_url, image_url, highlights, created_at, updated_at, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'dirty')`,
    ).run(
      id,
      name,
      (input.productCategory ?? "").trim(),
      (input.spec ?? "").trim(),
      price,
      input.productStatus ?? "on_sale",
      url,
      input.imageUrl?.trim() || null,
      input.highlights?.trim() || null,
      now,
      now,
    );
    recordOutbox("product", id, "insert");
    return true;
  });

  const item = getProduct(id);
  if (!item) throw new Error("商品写入失败");
  return { item, created };
}

export interface UpdateProductPatch {
  productName?: string;
  productCategory?: string;
  spec?: string;
  price?: number;
  productStatus?: ProductStatus;
  productUrl?: string;
  imageUrl?: string | null;
  highlights?: string | null;
}

export function updateProduct(youzanProductId: string, patch: UpdateProductPatch): ProductItem {
  const current = getProduct(youzanProductId);
  if (!current) throw new HttpError(404, "商品不存在", "not_found");

  const nextUrl = patch.productUrl !== undefined ? normalizeProductUrl(patch.productUrl) : current.productUrl;
  const nextPrice = patch.price !== undefined ? Math.max(0, Number(patch.price)) : current.price;
  const nextName = patch.productName !== undefined ? patch.productName.trim() : current.productName;
  if (!nextName) throw new HttpError(400, "商品名称不能为空", "invalid_product_name");

  withTransaction(() => {
    db.prepare(
      `UPDATE product
       SET product_name = ?, product_category = ?, spec = ?, price = ?, product_status = ?,
           product_url = ?, image_url = ?, highlights = ?, updated_at = ?, sync_state = 'dirty'
       WHERE youzan_product_id = ?`,
    ).run(
      nextName,
      patch.productCategory !== undefined ? patch.productCategory.trim() : current.productCategory,
      patch.spec !== undefined ? patch.spec.trim() : current.spec,
      nextPrice,
      patch.productStatus ?? current.productStatus,
      nextUrl,
      patch.imageUrl !== undefined ? patch.imageUrl?.trim() || null : current.imageUrl,
      patch.highlights !== undefined ? patch.highlights?.trim() || null : current.highlights,
      nowText(),
      youzanProductId,
    );
    recordOutbox("product", youzanProductId, "update");
  });

  return getProduct(youzanProductId)!;
}

/** RFC 4180 兼容 CSV 解析，支持 UTF-8 BOM、CRLF/LF、引号内逗号与换行 */
export function parseCsvTable(raw: string): string[][] {
  const text = raw.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      row.push(cell);
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

const HEADER_ALIAS: Record<string, keyof UpsertProductInput> = {
  有赞商品ID: "youzanProductId",
  商品ID: "youzanProductId",
  youzan_product_id: "youzanProductId",
  商品名称: "productName",
  product_name: "productName",
  商品分类: "productCategory",
  product_category: "productCategory",
  规格: "spec",
  spec: "spec",
  价格: "price",
  price: "price",
  上下架状态: "productStatus",
  状态: "productStatus",
  product_status: "productStatus",
  商品链接: "productUrl",
  链接: "productUrl",
  product_url: "productUrl",
  图片链接: "imageUrl",
  image_url: "imageUrl",
  卖点说明: "highlights",
  highlights: "highlights",
};

function parseStatus(raw: string): ProductStatus {
  const s = raw.trim().toLowerCase();
  if (s === "下架" || s === "off_sale" || s === "off" || s === "停售") return "off_sale";
  return "on_sale";
}

export interface ProductImportResult {
  total: number;
  inserted: number;
  updated: number;
  skipped: number;
  errors: Array<{ row: number; message: string }>;
}

export function importProductsCsv(csvText: string, strategy: "upsert" | "insert_only" = "upsert"): ProductImportResult {
  const table = parseCsvTable(csvText);
  if (table.length < 2) {
    throw new HttpError(400, "CSV 内容为空或缺少数据行", "empty_csv");
  }

  const headers = table[0].map((h) => h.trim());
  const colIndex = new Map<keyof UpsertProductInput, number>();
  headers.forEach((h, idx) => {
    const mapped = HEADER_ALIAS[h];
    if (mapped && !colIndex.has(mapped)) colIndex.set(mapped, idx);
  });

  if (!colIndex.has("youzanProductId") || !colIndex.has("productName")) {
    throw new HttpError(400, "缺少必填列：「有赞商品ID」与「商品名称」（按列名匹配，请使用 T05 模板）", "missing_columns");
  }

  const errors: Array<{ row: number; message: string }> = [];
  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  const getCell = (cols: string[], key: keyof UpsertProductInput): string => {
    const idx = colIndex.get(key);
    return idx === undefined ? "" : (cols[idx] ?? "").trim();
  };

  for (let i = 1; i < table.length; i += 1) {
    const cols = table[i];
    const rowNo = i + 1;
    const id = getCell(cols, "youzanProductId");
    const name = getCell(cols, "productName");
    if (!id || !name) {
      errors.push({ row: rowNo, message: "有赞商品ID 或 商品名称 为空" });
      continue;
    }

    const priceRaw = getCell(cols, "price");
    let price = 0;
    if (priceRaw) {
      const parsed = Number(priceRaw.replace(/^[¥￥]/, ""));
      if (!Number.isFinite(parsed) || parsed < 0) {
        errors.push({ row: rowNo, message: `价格格式无效：${priceRaw}` });
        continue;
      }
      price = parsed;
    }

    const urlRaw = getCell(cols, "productUrl");
    if (urlRaw && !/^https?:\/\/\S+$/i.test(urlRaw)) {
      errors.push({ row: rowNo, message: `商品链接需为 http(s) 完整地址：${urlRaw}` });
      continue;
    }

    const exists = getProduct(id);
    if (exists && strategy === "insert_only") {
      skipped += 1;
      continue;
    }

    const res = upsertProduct({
      youzanProductId: id,
      productName: name,
      productCategory: getCell(cols, "productCategory"),
      spec: getCell(cols, "spec"),
      price,
      productStatus: parseStatus(getCell(cols, "productStatus")),
      productUrl: urlRaw,
      imageUrl: getCell(cols, "imageUrl") || null,
      highlights: getCell(cols, "highlights") || null,
    });
    if (res.created) inserted += 1;
    else updated += 1;
  }

  return {
    total: table.length - 1,
    inserted,
    updated,
    skipped,
    errors,
  };
}
