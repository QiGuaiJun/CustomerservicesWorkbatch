import { beforeEach, describe, expect, it, vi } from "vitest";

const memDb = vi.hoisted(() => {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as {
    DatabaseSync: new (path: string) => { exec: (sql: string) => void; prepare: (sql: string) => any };
  };
  return new DatabaseSync(":memory:");
});

vi.mock("../../db/client", () => ({
  db: memDb,
  dbPath: ":memory:",
  projectRoot: process.cwd(),
  withTransaction<T>(fn: () => T): T {
    memDb.exec("BEGIN");
    try {
      const r = fn();
      memDb.exec("COMMIT");
      return r;
    } catch (err) {
      memDb.exec("ROLLBACK");
      throw err;
    }
  },
}));

import { createRequire } from "node:module";
import { migrate } from "../../db/migrate";
import { getProduct, importProductsCsv, normalizeProductUrl, parseCsvTable, updateProduct } from "./product.repo";
import { computeInRecommendPool, syncYouzanProductsFromBuffer } from "./product-catalog.service";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx") as typeof import("xlsx");

beforeEach(() => {
  migrate();
  memDb.exec("DELETE FROM product; DELETE FROM outbox;");
});

describe("product CSV & URL rules", () => {
  it("parseCsvTable 正确处理 UTF-8 BOM、CRLF 与引号内逗号", () => {
    const csv =
      '\uFEFF有赞商品ID,商品名称,规格,价格\r\nYZ-9001,"柠檬酸钙,含D3",60片/瓶,98\r\nYZ-9002,"复合""多维""片",90片/瓶,128\r\n';
    const rows = parseCsvTable(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0][0]).toBe("有赞商品ID");
    expect(rows[1][1]).toBe("柠檬酸钙,含D3");
    expect(rows[2][1]).toBe('复合"多维"片');
  });

  it("normalizeProductUrl 只接受完整 http(s) 链接或空字符串，禁止不完整片段", () => {
    expect(normalizeProductUrl("")).toBe("");
    expect(normalizeProductUrl("  ")).toBe("");
    expect(normalizeProductUrl("https://shop.example.youzan.com/v2/goods/123")).toBe(
      "https://shop.example.youzan.com/v2/goods/123",
    );
    expect(() => normalizeProductUrl("/v2/goods/123")).toThrow(/http/);
    expect(() => normalizeProductUrl("youzan.com/123")).toThrow(/http/);
  });

  it("importProductsCsv 按商品 ID 去重更新，并拦截非法链接行", () => {
    const csv1 = [
      "有赞商品ID,商品名称,商品分类,规格,价格,上下架状态,商品链接",
      "YZ-1,钙片A,钙铁锌,60片,98,在售,https://shop.example.youzan.com/v2/goods/1",
      "YZ-2,非法链接商品,钙铁锌,30片,50,在售,/relative/url",
    ].join("\r\n");

    const r1 = importProductsCsv(csv1, "upsert");
    expect(r1.inserted).toBe(1);
    expect(r1.errors).toHaveLength(1);
    expect(getProduct("YZ-1")?.price).toBe(98);

    const csv2 = [
      "有赞商品ID,商品名称,价格,上下架状态",
      "YZ-1,钙片A新版,118,下架",
    ].join("\r\n");

    const rSkip = importProductsCsv(csv2, "insert_only");
    expect(rSkip.skipped).toBe(1);
    expect(getProduct("YZ-1")?.price).toBe(98);

    const rUpsert = importProductsCsv(csv2, "upsert");
    expect(rUpsert.updated).toBe(1);
    expect(getProduct("YZ-1")?.price).toBe(118);
    expect(getProduct("YZ-1")?.productStatus).toBe("off_sale");
  });

  it("独立推荐池规则初筛自动排除测试/专享/下架/线下门店，并支持人工入池与排除", () => {
    expect(
      computeInRecommendPool({
        productName: "森山牌铁皮枫斗冲剂3g*60包铁盒装",
        productStatus: "on_sale",
        salesChannel: "云购商城",
        saleState: "销售中",
        itemType: "实物商品",
        categoryL1: "冲剂",
        recommendMode: "auto",
      }),
    ).toBe(true);

    expect(
      computeInRecommendPool({
        productName: "【测试商品不发货】森山牙膏",
        productStatus: "on_sale",
        salesChannel: "云购商城",
        saleState: "销售中",
        itemType: "实物商品",
        categoryL1: "测试商品",
        recommendMode: "auto",
      }),
    ).toBe(false);

    expect(
      computeInRecommendPool({
        productName: "冲剂60包铁盒装",
        productStatus: "on_sale",
        salesChannel: "森宇会员（线下门店）",
        saleState: "门店在售",
        itemType: "实物商品",
        categoryL1: "冲剂",
        recommendMode: "auto",
      }),
    ).toBe(false);

    expect(
      computeInRecommendPool({
        productName: "冲剂60包铁盒装",
        productStatus: "on_sale",
        salesChannel: "森宇会员（线下门店）",
        saleState: "门店在售",
        itemType: "实物商品",
        categoryL1: "冲剂",
        recommendMode: "force_in",
      }),
    ).toBe(true);
  });

  it("syncYouzanProductsFromBuffer 按真实商品ID增量更新价格与库存，且不覆盖人工分类与推荐池配置", () => {
    const wb1 = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet([
      {
        商品ID: "6610078986",
        商品名称: "森山牌铁皮枫斗冲剂3g*60包铁盒装",
        商品编码: "13002166",
        商品类型: "实物商品",
        在售状态: "销售中",
        上下架状态: "上架",
        销售状态: "发售中",
        "售价（元）": 1080,
        库存数量: 50,
        商品链接: "https://h5.youzan.com/v2/goods/test1",
        更新时间: "2026-12-16 10:00:00",
      },
    ]);
    XLSX.utils.book_append_sheet(wb1, ws1, "商品列表");
    const buf1 = XLSX.write(wb1, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const r1 = syncYouzanProductsFromBuffer(buf1);
    expect(r1.inserted).toBe(1);
    expect(r1.needsReviewCount).toBe(1);
    expect(getProduct("6610078986")?.inRecommendPool).toBe(true);

    // 管理员人工核验分类、置顶并写卖点
    updateProduct("6610078986", {
      categoryL1: "冲剂",
      categoryL2: "冲剂",
      usageMethod: "1包/次，2次/日",
      supplyDays: "30",
      isPinned: true,
      matchStatus: "manual",
      highlights: "送礼热销经典款",
    });

    // 二次同步：改价、降库存，但必须保留人工维护的分类/用法/置顶/卖点
    const wb2 = XLSX.utils.book_new();
    const ws2 = XLSX.utils.json_to_sheet([
      {
        商品ID: "6610078986",
        商品名称: "森山牌铁皮枫斗冲剂3g*60包铁盒装（升级版）",
        商品编码: "13002166",
        商品类型: "实物商品",
        在售状态: "销售中",
        上下架状态: "上架",
        销售状态: "发售中",
        "售价（元）": 1120,
        库存数量: 32,
        商品链接: "https://h5.youzan.com/v2/goods/test1",
        更新时间: "2026-12-17 10:00:00",
      },
    ]);
    XLSX.utils.book_append_sheet(wb2, ws2, "商品列表");
    const buf2 = XLSX.write(wb2, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const r2 = syncYouzanProductsFromBuffer(buf2);
    expect(r2.updated).toBe(1);
    const updated = getProduct("6610078986")!;
    expect(updated.price).toBe(1120);
    expect(updated.stock).toBe(32);
    expect(updated.isPinned).toBe(true);
    expect(updated.matchStatus).toBe("manual");
    expect(updated.usageMethod).toBe("1包/次，2次/日");
    expect(updated.highlights).toBe("送礼热销经典款");
  });
});
