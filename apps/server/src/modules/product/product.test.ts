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

import { migrate } from "../../db/migrate";
import { getProduct, importProductsCsv, normalizeProductUrl, parseCsvTable } from "./product.repo";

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
});
