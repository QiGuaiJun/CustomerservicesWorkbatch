import { Router } from "express";
import { z } from "zod";
import { PRODUCT_STATUSES } from "@csw/shared";
import { requireManager } from "../../infra/auth";
import { toCsv } from "../../infra/csv";
import { HttpError } from "../../infra/http";
import {
  getProduct,
  importProductsCsv,
  listProducts,
  listRelatedQasForProduct,
  updateProduct,
  upsertProduct,
} from "./product.repo";

export const productRoutes = Router();

const createSchema = z.object({
  youzanProductId: z.string().trim().min(1, "请填写有赞商品ID").max(100),
  productName: z.string().trim().min(1, "请填写商品名称").max(200),
  productCategory: z.string().trim().max(100).optional(),
  spec: z.string().trim().max(200).optional(),
  price: z.number().min(0, "价格不能为负数").optional(),
  productStatus: z.enum(PRODUCT_STATUSES).optional(),
  productUrl: z.string().trim().max(1000).optional(),
  imageUrl: z.string().trim().max(1000).nullable().optional(),
  highlights: z.string().trim().max(500).nullable().optional(),
});

const patchSchema = createSchema.omit({ youzanProductId: true }).partial();

const importSchema = z.object({
  csvText: z.string().min(1, "请上传或粘贴 CSV 内容"),
  strategy: z.enum(["upsert", "insert_only"]).optional(),
});

productRoutes.get("/", (req, res) => {
  const page = Number(req.query.page ?? 1);
  const pageSize = Number(req.query.pageSize ?? 20);
  const result = listProducts({
    keyword: typeof req.query.keyword === "string" ? req.query.keyword : undefined,
    category: typeof req.query.category === "string" ? req.query.category : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: Number.isFinite(page) ? page : 1,
    pageSize: Number.isFinite(pageSize) ? pageSize : 20,
  });
  res.json(result);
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
