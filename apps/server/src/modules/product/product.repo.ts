import {
  nowText,
  type ProductItem,
  type ProductMatchStatus,
  type ProductStatus,
  type QaItem,
  type QaStatus,
  type RecommendMode,
} from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { recordOutbox } from "../../infra/outbox";
import { HttpError } from "../../infra/http";
import { computeInRecommendPool } from "./product-catalog.service";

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
  sales_channel?: string;
  sku_code?: string;
  item_type?: string;
  sale_state?: string;
  stock?: number;
  category_l1?: string;
  category_l2?: string;
  product_line?: string;
  unit_spec?: string;
  pack_qty?: string;
  daily_dosage?: string;
  usage_method?: string;
  supply_days?: string;
  unit?: string;
  is_bundle?: number;
  recommend_mode?: RecommendMode;
  is_pinned?: number;
  match_status?: ProductMatchStatus;
  source_updated_at?: string | null;
  created_at: string;
  updated_at: string;
  sync_state: ProductItem["syncState"];
}

function toProduct(row: ProductRow): ProductItem {
  const salesChannel = row.sales_channel || "云购商城";
  const saleState = row.sale_state || (row.product_status === "on_sale" ? "销售中" : "仓库中（下架）");
  const itemType = row.item_type || "实物商品";
  const categoryL1 = row.category_l1 ?? "";
  const categoryL2 = row.category_l2 ?? "";
  const recommendMode: RecommendMode =
    row.recommend_mode === "force_in" || row.recommend_mode === "force_out" ? row.recommend_mode : "auto";
  const matchStatus: ProductMatchStatus =
    row.match_status === "auto_inferred" || row.match_status === "manual" ? row.match_status : "matched";

  const inRecommendPool = computeInRecommendPool({
    productName: row.product_name,
    productStatus: row.product_status,
    salesChannel,
    saleState,
    itemType,
    categoryL1,
    recommendMode,
  });

  return {
    youzanProductId: row.youzan_product_id,
    productName: row.product_name,
    productCategory: row.product_category || categoryL2 || categoryL1,
    spec: row.spec,
    price: Number(row.price),
    productStatus: row.product_status,
    productUrl: row.product_url,
    imageUrl: row.image_url,
    highlights: row.highlights,
    salesChannel,
    skuCode: row.sku_code ?? "",
    itemType,
    saleState,
    stock: Number(row.stock ?? 0),
    categoryL1,
    categoryL2,
    productLine: row.product_line ?? "",
    unitSpec: row.unit_spec ?? "",
    packQty: row.pack_qty ?? "",
    dailyDosage: row.daily_dosage ?? "",
    usageMethod: row.usage_method ?? "",
    supplyDays: row.supply_days ?? "",
    unit: row.unit ?? "",
    isBundle: row.is_bundle === 1,
    recommendMode,
    isPinned: row.is_pinned === 1,
    matchStatus,
    sourceUpdatedAt: row.source_updated_at ?? null,
    inRecommendPool,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    syncState: row.sync_state,
  };
}

export interface ProductQuery {
  view?: "pool" | "archive";
  keyword?: string;
  category?: string;
  categoryL1?: string;
  categoryL2?: string;
  salesChannel?: string;
  saleState?: string;
  matchStatus?: string;
  recommendMode?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

export interface ProductCatalogStats {
  totalArchive: number;
  inPool: number;
  onSale: number;
  offSale: number;
  offlineStore: number;
  needsReview: number;
}

export function listAllProducts(): ProductItem[] {
  const rows = db
    .prepare(
      `SELECT * FROM product
       ORDER BY is_pinned DESC, CASE product_status WHEN 'on_sale' THEN 0 ELSE 1 END, sales_channel ASC, updated_at DESC`,
    )
    .all() as unknown as ProductRow[];
  return rows.map(toProduct);
}

export function listProducts(query: ProductQuery = {}): {
  items: ProductItem[];
  total: number;
  categories: string[];
  categoriesL1: string[];
  categoriesL2: string[];
  channels: string[];
  saleStates: string[];
  stats: ProductCatalogStats;
} {
  const allItems = listAllProducts();

  const stats: ProductCatalogStats = {
    totalArchive: allItems.length,
    inPool: 0,
    onSale: 0,
    offSale: 0,
    offlineStore: 0,
    needsReview: 0,
  };
  const catSet = new Set<string>();
  const catL1Set = new Set<string>();
  const catL2Set = new Set<string>();
  const chSet = new Set<string>();
  const stateSet = new Set<string>();

  for (const p of allItems) {
    if (p.inRecommendPool) stats.inPool += 1;
    if (p.productStatus === "on_sale") stats.onSale += 1;
    else stats.offSale += 1;
    if (p.salesChannel.includes("森宇会员")) stats.offlineStore += 1;
    if (p.matchStatus === "auto_inferred") stats.needsReview += 1;
    if (p.productCategory) catSet.add(p.productCategory);
    if (p.categoryL1) catL1Set.add(p.categoryL1);
    if (p.categoryL2) catL2Set.add(p.categoryL2);
    if (p.salesChannel) chSet.add(p.salesChannel);
    if (p.saleState) stateSet.add(p.saleState);
  }

  const kw = query.keyword?.trim().toLowerCase() ?? "";
  const filtered = allItems.filter((p) => {
    if (query.view === "pool" && !p.inRecommendPool) return false;
    if (query.status && query.status !== "all" && p.productStatus !== query.status) return false;
    if (query.salesChannel && query.salesChannel !== "all" && p.salesChannel !== query.salesChannel) return false;
    if (query.saleState && query.saleState !== "all" && p.saleState !== query.saleState) return false;
    if (query.category && query.category !== "all" && p.productCategory !== query.category && p.categoryL2 !== query.category) {
      return false;
    }
    if (query.categoryL1 && query.categoryL1 !== "all" && p.categoryL1 !== query.categoryL1) return false;
    if (query.categoryL2 && query.categoryL2 !== "all" && p.categoryL2 !== query.categoryL2) return false;
    if (query.matchStatus && query.matchStatus !== "all" && p.matchStatus !== query.matchStatus) return false;
    if (query.recommendMode && query.recommendMode !== "all" && p.recommendMode !== query.recommendMode) return false;
    if (kw) {
      const hay = `${p.youzanProductId} ${p.skuCode} ${p.productName} ${p.spec} ${p.productCategory} ${p.categoryL1} ${p.categoryL2} ${p.productLine} ${p.salesChannel}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 20));
  const offset = (page - 1) * pageSize;

  return {
    items: filtered.slice(offset, offset + pageSize),
    total: filtered.length,
    categories: [...catSet].sort((a, b) => a.localeCompare(b, "zh-CN")),
    categoriesL1: [...catL1Set].sort((a, b) => a.localeCompare(b, "zh-CN")),
    categoriesL2: [...catL2Set].sort((a, b) => a.localeCompare(b, "zh-CN")),
    channels: [...chSet],
    saleStates: [...stateSet],
    stats,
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

  const poolProducts = listAllProducts().filter((p) => p.inRecommendPool);

  const scored: Array<{ item: ProductItem; score: number }> = [];
  for (const item of poolProducts) {
    const name = item.productName.toLowerCase();
    const cat = `${item.productCategory} ${item.categoryL1} ${item.categoryL2} ${item.productLine}`.toLowerCase();
    const extra = `${item.spec} ${item.usageMethod} ${item.highlights ?? ""}`.toLowerCase();
    let score = item.isPinned ? 1.2 : 0;
    let nameHit = false;
    for (const t of termList) {
      const tl = t.toLowerCase();
      if (name.includes(tl)) {
        score += tl.length >= 3 ? 4 : 2.5;
        nameHit = true;
      } else if (cat.includes(tl)) {
        score += 1.8;
        nameHit = true;
      } else if (extra.includes(tl)) {
        score += 1;
      }
    }
    if (nameHit && score >= 2.5) {
      scored.push({ item, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item);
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
  salesChannel?: string;
  skuCode?: string;
  itemType?: string;
  saleState?: string;
  stock?: number;
  categoryL1?: string;
  categoryL2?: string;
  productLine?: string;
  unitSpec?: string;
  packQty?: string;
  dailyDosage?: string;
  usageMethod?: string;
  supplyDays?: string;
  unit?: string;
  isBundle?: boolean;
  recommendMode?: RecommendMode;
  isPinned?: boolean;
  matchStatus?: ProductMatchStatus;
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
  if (!id) throw new HttpError(400, "商品ID不能为空", "invalid_product_id");
  if (!name) throw new HttpError(400, "商品名称不能为空", "invalid_product_name");

  const url = normalizeProductUrl(input.productUrl);
  const price = Number.isFinite(input.price) ? Math.max(0, Number(input.price)) : 0;
  const stock = Number.isFinite(input.stock) ? Math.max(0, Math.floor(Number(input.stock))) : 0;
  const status = input.productStatus ?? "on_sale";
  const saleState = input.saleState?.trim() || (status === "on_sale" ? "销售中" : "仓库中（下架）");
  const salesChannel = input.salesChannel?.trim() || "云购商城";
  const categoryL1 = (input.categoryL1 ?? "").trim();
  const categoryL2 = (input.categoryL2 ?? "").trim();
  const productCategory = (input.productCategory ?? "").trim() || categoryL2 || categoryL1;

  const created = withTransaction((): boolean => {
    const existing = getProduct(id);
    const now = nowText();
    if (existing) {
      db.prepare(
        `UPDATE product
         SET product_name = ?, product_category = ?, spec = ?, price = ?, product_status = ?,
             product_url = ?, image_url = ?, highlights = ?,
             sales_channel = ?, sku_code = ?, item_type = ?, sale_state = ?, stock = ?,
             category_l1 = ?, category_l2 = ?, product_line = ?,
             unit_spec = ?, pack_qty = ?, daily_dosage = ?, usage_method = ?, supply_days = ?, unit = ?,
             is_bundle = ?, recommend_mode = ?, is_pinned = ?, match_status = ?,
             updated_at = ?, sync_state = 'dirty'
         WHERE youzan_product_id = ?`,
      ).run(
        name,
        productCategory || existing.productCategory,
        input.spec !== undefined ? input.spec.trim() : existing.spec,
        price,
        status,
        url || existing.productUrl,
        input.imageUrl !== undefined ? input.imageUrl?.trim() || null : existing.imageUrl,
        input.highlights !== undefined ? input.highlights?.trim() || null : existing.highlights,
        input.salesChannel !== undefined ? salesChannel : existing.salesChannel,
        input.skuCode !== undefined ? input.skuCode.trim() : existing.skuCode,
        input.itemType !== undefined ? input.itemType.trim() : existing.itemType,
        input.saleState !== undefined ? saleState : existing.saleState,
        input.stock !== undefined ? stock : existing.stock,
        input.categoryL1 !== undefined ? categoryL1 : existing.categoryL1,
        input.categoryL2 !== undefined ? categoryL2 : existing.categoryL2,
        input.productLine !== undefined ? input.productLine.trim() : existing.productLine,
        input.unitSpec !== undefined ? input.unitSpec.trim() : existing.unitSpec,
        input.packQty !== undefined ? input.packQty.trim() : existing.packQty,
        input.dailyDosage !== undefined ? input.dailyDosage.trim() : existing.dailyDosage,
        input.usageMethod !== undefined ? input.usageMethod.trim() : existing.usageMethod,
        input.supplyDays !== undefined ? input.supplyDays.trim() : existing.supplyDays,
        input.unit !== undefined ? input.unit.trim() : existing.unit,
        input.isBundle !== undefined ? (input.isBundle ? 1 : 0) : existing.isBundle ? 1 : 0,
        input.recommendMode ?? existing.recommendMode,
        input.isPinned !== undefined ? (input.isPinned ? 1 : 0) : existing.isPinned ? 1 : 0,
        input.matchStatus ?? existing.matchStatus,
        now,
        id,
      );
      recordOutbox("product", id, "update");
      return false;
    }

    db.prepare(
      `INSERT INTO product
        (youzan_product_id, product_name, product_category, spec, price, product_status, product_url, image_url, highlights,
         sales_channel, sku_code, item_type, sale_state, stock, category_l1, category_l2, product_line,
         unit_spec, pack_qty, daily_dosage, usage_method, supply_days, unit, is_bundle,
         recommend_mode, is_pinned, match_status, created_at, updated_at, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'dirty')`,
    ).run(
      id,
      name,
      productCategory,
      (input.spec ?? "").trim(),
      price,
      status,
      url,
      input.imageUrl?.trim() || null,
      input.highlights?.trim() || null,
      salesChannel,
      (input.skuCode ?? "").trim(),
      (input.itemType ?? "实物商品").trim(),
      saleState,
      stock,
      categoryL1,
      categoryL2,
      (input.productLine ?? "").trim(),
      (input.unitSpec ?? "").trim(),
      (input.packQty ?? "").trim(),
      (input.dailyDosage ?? "").trim(),
      (input.usageMethod ?? "").trim(),
      (input.supplyDays ?? "").trim(),
      (input.unit ?? "").trim(),
      input.isBundle ? 1 : 0,
      input.recommendMode ?? "auto",
      input.isPinned ? 1 : 0,
      input.matchStatus ?? "manual",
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
  salesChannel?: string;
  skuCode?: string;
  itemType?: string;
  saleState?: string;
  stock?: number;
  categoryL1?: string;
  categoryL2?: string;
  productLine?: string;
  unitSpec?: string;
  packQty?: string;
  dailyDosage?: string;
  usageMethod?: string;
  supplyDays?: string;
  unit?: string;
  isBundle?: boolean;
  recommendMode?: RecommendMode;
  isPinned?: boolean;
  matchStatus?: ProductMatchStatus;
}

export function updateProduct(youzanProductId: string, patch: UpdateProductPatch): ProductItem {
  const current = getProduct(youzanProductId);
  if (!current) throw new HttpError(404, "商品不存在", "not_found");

  const nextUrl = patch.productUrl !== undefined ? normalizeProductUrl(patch.productUrl) : current.productUrl;
  const nextPrice = patch.price !== undefined ? Math.max(0, Number(patch.price)) : current.price;
  const nextStock = patch.stock !== undefined ? Math.max(0, Math.floor(Number(patch.stock))) : current.stock;
  const nextName = patch.productName !== undefined ? patch.productName.trim() : current.productName;
  if (!nextName) throw new HttpError(400, "商品名称不能为空", "invalid_product_name");

  const nextCatL1 = patch.categoryL1 !== undefined ? patch.categoryL1.trim() : current.categoryL1;
  const nextCatL2 = patch.categoryL2 !== undefined ? patch.categoryL2.trim() : current.categoryL2;
  const nextCategory =
    patch.productCategory !== undefined
      ? patch.productCategory.trim()
      : nextCatL2 || nextCatL1 || current.productCategory;
  const nextStatus = patch.productStatus ?? current.productStatus;
  const nextSaleState =
    patch.saleState !== undefined
      ? patch.saleState.trim()
      : patch.productStatus !== undefined
        ? patch.productStatus === "on_sale"
          ? "销售中"
          : "仓库中（下架）"
        : current.saleState;

  withTransaction(() => {
    db.prepare(
      `UPDATE product
       SET product_name = ?, product_category = ?, spec = ?, price = ?, product_status = ?,
           product_url = ?, image_url = ?, highlights = ?,
           sales_channel = ?, sku_code = ?, item_type = ?, sale_state = ?, stock = ?,
           category_l1 = ?, category_l2 = ?, product_line = ?,
           unit_spec = ?, pack_qty = ?, daily_dosage = ?, usage_method = ?, supply_days = ?, unit = ?,
           is_bundle = ?, recommend_mode = ?, is_pinned = ?, match_status = ?,
           updated_at = ?, sync_state = 'dirty'
       WHERE youzan_product_id = ?`,
    ).run(
      nextName,
      nextCategory,
      patch.spec !== undefined ? patch.spec.trim() : current.spec,
      nextPrice,
      nextStatus,
      nextUrl,
      patch.imageUrl !== undefined ? patch.imageUrl?.trim() || null : current.imageUrl,
      patch.highlights !== undefined ? patch.highlights?.trim() || null : current.highlights,
      patch.salesChannel !== undefined ? patch.salesChannel.trim() : current.salesChannel,
      patch.skuCode !== undefined ? patch.skuCode.trim() : current.skuCode,
      patch.itemType !== undefined ? patch.itemType.trim() : current.itemType,
      nextSaleState,
      nextStock,
      nextCatL1,
      nextCatL2,
      patch.productLine !== undefined ? patch.productLine.trim() : current.productLine,
      patch.unitSpec !== undefined ? patch.unitSpec.trim() : current.unitSpec,
      patch.packQty !== undefined ? patch.packQty.trim() : current.packQty,
      patch.dailyDosage !== undefined ? patch.dailyDosage.trim() : current.dailyDosage,
      patch.usageMethod !== undefined ? patch.usageMethod.trim() : current.usageMethod,
      patch.supplyDays !== undefined ? patch.supplyDays.trim() : current.supplyDays,
      patch.unit !== undefined ? patch.unit.trim() : current.unit,
      patch.isBundle !== undefined ? (patch.isBundle ? 1 : 0) : current.isBundle ? 1 : 0,
      patch.recommendMode ?? current.recommendMode,
      patch.isPinned !== undefined ? (patch.isPinned ? 1 : 0) : current.isPinned ? 1 : 0,
      patch.matchStatus ?? current.matchStatus,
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
