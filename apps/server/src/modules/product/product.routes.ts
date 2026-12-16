import { Router } from "express";
import { z } from "zod";
import { PRODUCT_MATCH_STATUSES, PRODUCT_STATUSES, RECOMMEND_MODES, ymd } from "@csw/shared";
import { requireManager } from "../../infra/auth";
import { toCsv } from "../../infra/csv";
import { HttpError } from "../../infra/http";
import {
  getProduct,
  importProductsCsv,
  listAllProducts,
  listProducts,
  listRelatedQasForProduct,
  updateProduct,
  upsertProduct,
} from "./product.repo";
import { buildMergedProductsWorkbook, syncYouzanProductsFromBuffer } from "./product-catalog.service";

export const productRoutes = Router();

const createSchema = z.object({
  youzanProductId: z.string().trim().min(1, "请填写商品ID").max(100),
  productName: z.string().trim().min(1, "请填写商品名称").max(200),
  productCategory: z.string().trim().max(100).optional(),
  spec: z.string().trim().max(200).optional(),
  price: z.number().min(0, "价格不能为负数").optional(),
  productStatus: z.enum(PRODUCT_STATUSES).optional(),
  productUrl: z.string().trim().max(1000).optional(),
  imageUrl: z.string().trim().max(1000).nullable().optional(),
  highlights: z.string().trim().max(500).nullable().optional(),
  salesChannel: z.string().trim().max(60).optional(),
  skuCode: z.string().trim().max(100).optional(),
  itemType: z.string().trim().max(40).optional(),
  saleState: z.string().trim().max(40).optional(),
  stock: z.number().min(0).optional(),
  categoryL1: z.string().trim().max(60).optional(),
  categoryL2: z.string().trim().max(60).optional(),
  productLine: z.string().trim().max(60).optional(),
  unitSpec: z.string().trim().max(40).optional(),
  packQty: z.string().trim().max(40).optional(),
  dailyDosage: z.string().trim().max(40).optional(),
  usageMethod: z.string().trim().max(120).optional(),
  supplyDays: z.string().trim().max(40).optional(),
  unit: z.string().trim().max(20).optional(),
  isBundle: z.boolean().optional(),
  recommendMode: z.enum(RECOMMEND_MODES).optional(),
  isPinned: z.boolean().optional(),
  matchStatus: z.enum(PRODUCT_MATCH_STATUSES).optional(),
});

const patchSchema = createSchema.omit({ youzanProductId: true }).partial();

const importSchema = z.object({
  csvText: z.string().min(1, "请上传或粘贴 CSV 内容"),
  strategy: z.enum(["upsert", "insert_only"]).optional(),
});

const syncYouzanSchema = z.object({
  fileName: z.string().trim().min(1, "请选择有赞商品表文件"),
  fileBase64: z.string().min(1, "文件内容为空"),
});

productRoutes.get("/", (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  const asStr = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  const viewRaw = asStr(req.query.view);
  const result = listProducts({
    view: viewRaw === "pool" || viewRaw === "archive" ? viewRaw : undefined,
    keyword: asStr(req.query.keyword),
    category: asStr(req.query.category),
    categoryL1: asStr(req.query.categoryL1),
    categoryL2: asStr(req.query.categoryL2),
    salesChannel: asStr(req.query.salesChannel),
    saleState: asStr(req.query.saleState),
    matchStatus: asStr(req.query.matchStatus),
    recommendMode: asStr(req.query.recommendMode),
    status: asStr(req.query.status),
    page: Number.isFinite(page) ? page : 1,
    pageSize: Number.isFinite(pageSize) ? pageSize : 20,
  });
  res.json(result);
});

productRoutes.get("/export", (_req, res) => {
  const items = listAllProducts();
  const buf = buildMergedProductsWorkbook(items);
  const stamp = ymd(new Date());
  const filename = `森山全量商品档案_含商品ID_${stamp}.xlsx`;
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="senshan-products-with-id_${stamp}.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
  res.send(buf);
});

productRoutes.get("/template", (_req, res) => {
  const csv = toCsv(
    ["有赞商品ID", "商品名称", "商品分类", "规格", "价格", "上下架状态", "商品链接", "卖点说明"],
    [
      [
        "YZ-20001",
        "示例商品名称",
        "钙铁锌营养",
        "60片/瓶",
        "98",
        "在售",
        "https://shop.example.youzan.com/v2/goods/yz20001",
        "温和易吸收，随餐服用",
      ],
    ],
  );
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="T05_product_template.csv"');
  res.send(csv);
});

productRoutes.post("/sync-youzan", (req, res) => {
  requireManager(req);
  const { fileBase64 } = syncYouzanSchema.parse(req.body);
  const cleaned = fileBase64.includes(",") ? fileBase64.split(",").pop()! : fileBase64;
  const buf = Buffer.from(cleaned, "base64");
  const report = syncYouzanProductsFromBuffer(buf);
  res.json(report);
});

productRoutes.get("/:id", (req, res) => {
  const item = getProduct(req.params.id);
  if (!item) throw new HttpError(404, "商品不存在", "not_found");
  const relatedQas = listRelatedQasForProduct(item.youzanProductId);
  res.json({ item, relatedQas });
});

productRoutes.post("/", (req, res) => {
  requireManager(req);
  const body = createSchema.parse(req.body);
  const { item, created } = upsertProduct(body);
  res.status(created ? 201 : 200).json({ item, created });
});

productRoutes.patch("/:id", (req, res) => {
  requireManager(req);
  const patch = patchSchema.parse(req.body);
  const item = updateProduct(req.params.id, patch);
  res.json({ item });
});

productRoutes.post("/import", (req, res) => {
  requireManager(req);
  const { csvText, strategy } = importSchema.parse(req.body);
  const report = importProductsCsv(csvText, strategy ?? "upsert");
  res.json(report);
});
