import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent, ProductItem, QaItem } from "@csw/shared";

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
import { updateProduct, upsertProduct } from "../product/product.repo";
import {
  createRecommendation,
  recordRecommendationCopy,
  updateRecommendation,
} from "./recommendation.repo";
import { buildTemplateScript, hasUnauthorizedUrl } from "./script.service";

const TEST_PRODUCT_ID = "YZ-TEST-M3-001";

const agent1: Agent = { id: "A001", name: "小李", role: "agent" };
const agent2: Agent = { id: "A002", name: "小王", role: "agent" };
const manager: Agent = { id: "A000", name: "王管理", role: "manager" };

beforeEach(() => {
  migrate();
  memDb.exec("DELETE FROM recommendation; DELETE FROM product; DELETE FROM outbox; DELETE FROM sequence;");
  upsertProduct({
    youzanProductId: TEST_PRODUCT_ID,
    productName: "测试钙片",
    productCategory: "测试分类",
    spec: "60片/瓶",
    price: 99,
    productStatus: "on_sale",
    productUrl: "https://shop.example.youzan.com/v2/goods/test-m3-001",
    highlights: "随餐服用更易吸收",
  });
});

describe("recommendation 三态独立与快照隔离", () => {
  it("商品改名改价不影响已生成推荐记录的快照", () => {
    const rec = createRecommendation({
      youzanProductId: TEST_PRODUCT_ID,
      consultationNo: "ZX20261209-9999",
      recommendScript: "测试话术",
      agentId: agent1.id,
    });

    updateProduct(TEST_PRODUCT_ID, { productName: "测试钙片（新版）", price: 159 });

    const copied = recordRecommendationCopy(rec.no, "script");
    expect(copied.productNameSnapshot).toBe("测试钙片");
    expect(copied.priceSnapshot).toBe(99);
  });

  it("已复制 / 已发送 / 推荐结果 三态严格独立，绝不互相赋值", () => {
    const rec = createRecommendation({
      youzanProductId: TEST_PRODUCT_ID,
      recommendScript: "测试话术",
      agentId: agent1.id,
    });

    // 1. 复制话术与链接只累加计数，不改变 sentStatus 和 recommendResult
    const afterScript = recordRecommendationCopy(rec.no, "script");
    const afterLink = recordRecommendationCopy(rec.no, "link");
    expect(afterScript.copiedScriptCount).toBe(1);
    expect(afterLink.copiedLinkCount).toBe(1);
    expect(afterLink.sentStatus).toBe("unsent");
    expect(afterLink.recommendResult).toBe("no_feedback");

    // 2. 标记已发送必须选渠道
    expect(() => updateRecommendation(rec.no, { sentStatus: "sent" }, agent1)).toThrow(/发送渠道/);

    // 3. 标记已发送不改变 recommendResult
    const afterSent = updateRecommendation(
      rec.no,
      { sentStatus: "sent", sendChannel: "wecom" },
      agent1,
    );
    expect(afterSent.sentStatus).toBe("sent");
    expect(afterSent.sendChannel).toBe("wecom");
    expect(afterSent.recommendResult).toBe("no_feedback");

    // 4. 单独更新结果不改写发送态与复制数
    const afterPurchased = updateRecommendation(
      rec.no,
      { recommendResult: "purchased" },
      agent1,
    );
    expect(afterPurchased.recommendResult).toBe("purchased");
    expect(afterPurchased.sentStatus).toBe("sent");
    expect(afterPurchased.copiedScriptCount).toBe(1);
    expect(afterPurchased.copiedLinkCount).toBe(1);
  });

  it("非管理员不可修改他人推荐记录，管理员可修改", () => {
    const rec = createRecommendation({
      youzanProductId: TEST_PRODUCT_ID,
      agentId: agent1.id,
    });

    expect(() => updateRecommendation(rec.no, { recommendResult: "interested" }, agent2)).toThrow(/本人/);
    const updated = updateRecommendation(rec.no, { recommendResult: "interested" }, manager);
    expect(updated.recommendResult).toBe("interested");
  });
});

describe("recommendation 话术模板与链接校验", () => {
  const sampleProduct: ProductItem = {
    youzanProductId: TEST_PRODUCT_ID,
    productName: "柠檬酸钙咀嚼片",
    productCategory: "钙铁锌营养",
    spec: "60片/瓶",
    price: 98,
    productStatus: "on_sale",
    productUrl: "https://shop.example.youzan.com/v2/goods/yz10001",
    imageUrl: null,
    highlights: "随餐服用更易吸收",
    salesChannel: "云购商城",
    skuCode: "",
    itemType: "实物商品",
    saleState: "销售中",
    stock: 100,
    categoryL1: "钙铁锌营养",
    categoryL2: "钙铁锌营养",
    productLine: "钙铁锌营养",
    unitSpec: "",
    packQty: "60",
    dailyDosage: "2",
    usageMethod: "随餐服用",
    supplyDays: "30",
    unit: "片",
    isBundle: false,
    recommendMode: "auto",
    isPinned: false,
    matchStatus: "matched",
    sourceUpdatedAt: null,
    inRecommendPool: true,
    createdAt: "2026-12-09 10:00:00",
    updatedAt: "2026-12-09 10:00:00",
    syncState: "dirty",
  };

  const medicalQa: QaItem = {
    id: "QA20261120-0001",
    question: "钙片怎么吃",
    similar: [],
    answer: "建议按说明书推荐量随餐服用。",
    category: "产品服用",
    status: "published",
    caution: "不得加量",
    isMedical: true,
    relatedProductId: TEST_PRODUCT_ID,
    usedCount: 10,
    createdAt: "2026-11-20 10:00:00",
    updatedAt: "2026-11-20 10:00:00",
    syncState: "exported",
  };

  it("本地模板话术零 Token 生成，命中医药 QA 时自动带合规提示", () => {
    const res = buildTemplateScript(sampleProduct, [medicalQa], "钙片饭前还是饭后吃");
    expect(res.mode).toBe("template");
    expect(res.provider).toBeNull();
    expect(res.script).toContain("柠檬酸钙咀嚼片");
    expect(res.script).toContain("60片/瓶");
    expect(res.script).toContain("咨询医师或药师");
  });

  it("hasUnauthorizedUrl 拦截 AI 编造的未知链接", () => {
    expect(hasUnauthorizedUrl("欢迎咨询，链接见下方", sampleProduct.productUrl)).toBe(false);
    expect(hasUnauthorizedUrl(`点击 ${sampleProduct.productUrl} 查看`, sampleProduct.productUrl)).toBe(false);
    expect(hasUnauthorizedUrl("点击 https://fake.example.com/buy 查看", sampleProduct.productUrl)).toBe(true);
  });
});
