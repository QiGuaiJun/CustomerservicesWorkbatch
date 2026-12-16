import { describe, expect, it, vi } from "vitest";
import type { DocSearchHit, ProductItem, QaItem, SearchHit } from "@csw/shared";

/**
 * 引用校验是防幻觉的最后一道硬闸门，必须单独覆盖：
 * 模型可以编答案，但不能编出一条「原文里不存在的引用」。
 * 函数本身不导出，这里通过 generateAnswer 的公开行为间接验证——
 * 同时用假 provider 控制模型返回，不依赖真实模型服务。
 */

vi.mock("../model/model.repo", () => ({
  listEnabledRows: () => [],
  toResolved: () => {
    throw new Error("不应被调用");
  },
}));

/**
 * failover 会写调用留痕，而 ai-log.repo 依赖 node:sqlite。
 * 单测只关心闸门行为，留痕换成空实现。
 */
vi.mock("../model/ai-log.repo", () => ({
  recordAiCall: () => {},
}));

/**
 * search.service 会拉起 db/client → node:sqlite，单测不该依赖真实库，
 * 因此只补 generate.ts 实际用到的两个导出：阈值常量与 isReliable 判定。
 */
vi.mock("./search.service", () => ({
  REJECT_THRESHOLD: 0.62,
  VECTOR_REJECT_THRESHOLD: 0.82,
  isReliable: (hits: SearchHit[]) =>
    hits.length > 0 && (hits[0].score >= 0.62 || (hits[0].vectorScore ?? 0) >= 0.82),
}));

const { generateAnswer, generateGeneralAnswer } = await import("./generate");

function makeQa(overrides: Partial<QaItem> = {}): QaItem {
  return {
    id: "QA-TEST-0001",
    question: "支持七天无理由退货吗",
    similar: ["可以退货吗", "怎么退货"],
    answer: "未拆封商品支持 7 天无理由退货，需保持包装完整、赠品齐全。",
    category: "售后",
    status: "published",
    caution: null,
    isMedical: false,
    usedCount: 0,
    createdAt: "2026-11-12 10:00:00",
    updatedAt: "2026-11-12 10:00:00",
    syncState: "dirty",
    ...overrides,
  };
}

function makeHit(overrides: Partial<QaItem> = {}, score = 0.9): SearchHit {
  return { qa: makeQa(overrides), score, matchedOn: "question", vectorScore: score };
}

describe("generateAnswer 闸门与降级", () => {
  it("置信度不足时拒答，不调用模型", async () => {
    const hits = [makeHit({}, 0.2)];
    const result = await generateAnswer("今天天气怎么样", hits);

    expect(result.mode).toBe("rejected");
    expect(result.citations).toEqual([]);
    expect(result.provider).toBeNull();
    expect(result.text).toContain("实时外部信息或非客服业务范围");
  });

  it("没有任何检索结果时拒答", async () => {
    const result = await generateAnswer("随便问问", []);
    expect(result.mode).toBe("rejected");
    expect(result.threshold).toBeGreaterThan(0);
  });

  it("医疗意图问题跳过生成，只给原文摘录", async () => {
    const hits = [makeHit({ isMedical: true })];
    const result = await generateAnswer("孕妇可以吃吗", hits);

    expect(result.mode).toBe("excerpt");
    expect(result.medical).toBe(true);
    expect(result.provider).toBeNull();
    expect(result.degradedReason).toContain("以产品说明书与医师意见为准");
    expect(result.text).toContain("未拆封商品支持 7 天无理由退货");
  });

  it("top1 是医疗 QA 时，即使问法不含医疗词也走摘录", async () => {
    const hits = [makeHit({ isMedical: true })];
    const result = await generateAnswer("这个能吃吗", hits);
    expect(result.mode).toBe("excerpt");
    expect(result.medical).toBe(true);
  });

  it("未配置生成模型时降级为摘录并说明原因", async () => {
    // model.repo 的 listEnabledRows 被 mock 成空数组
    const hits = [makeHit()];
    const result = await generateAnswer("可以退货吗", hits);

    expect(result.mode).toBe("excerpt");
    expect(result.degradedReason).toContain("未配置生成模型");
    expect(result.provider).toBeNull();
  });

  it("拒答结果携带当前阈值，便于前端解释", async () => {
    const result = await generateAnswer("无关问题", [makeHit({}, 0.1)]);
    expect(result.threshold).toBe(0.62);
  });

  it("混合分不足但向量分达标时仍视为可靠", async () => {
    // 「买错东西了能退吗」的真实形态：字符分极低，向量分 0.8784
    const hit: SearchHit = {
      qa: makeQa(),
      score: 0.5943,
      matchedOn: "vector",
      vectorScore: 0.8784,
    };
    // 未配置生成模型 → 走摘录分支，说明确实通过了可靠性判定（而非拒答）
    const result = await generateAnswer("买错东西了能退吗", [hit]);
    expect(result.mode).toBe("excerpt");
    expect(result.degradedReason).toContain("未配置生成模型");
  });

  it("混合分与向量分都不达标时拒答", async () => {
    const hit: SearchHit = { qa: makeQa(), score: 0.58, matchedOn: "question", vectorScore: 0.7 };
    const result = await generateAnswer("模糊问题", [hit]);
    expect(result.mode).toBe("rejected");
  });

  it("方案 A：QA 未命中但产品说明书/医药书库命中时，自动联动返回内部资料摘录", async () => {
    const docHit: DocSearchHit = {
      docNo: "MD-001",
      docKind: "medical",
      docName: "本草纲目·草部",
      docType: "医学书籍",
      evidenceLevel: "高（权威典籍/国家药典）",
      version: "v1",
      sectionPath: "石斛",
      pageNo: 12,
      content: "石斛甘平无毒，主伤中，除痹，下气，补五脏虚劳羸瘦，强阴。",
      score: 0.65,
    };
    const result = await generateAnswer("本草纲目怎么记载石斛的", [], { docHits: [docHit] });
    expect(result.mode).toBe("excerpt");
    expect(result.sourceKind).toBe("knowledge");
    expect(result.medical).toBe(true);
    expect(result.text).toContain("本草纲目·草部");
  });

  it("方案 A：QA 未命中但商品目录命中时，联动商品信息作答（未配模型时回退原文摘录）", async () => {
    const product: ProductItem = {
      youzanProductId: "SS-0001",
      productName: "森山铁皮枫斗颗粒",
      productCategory: "铁皮枫斗",
      spec: "3g*20袋",
      price: 298,
      productStatus: "on_sale",
      productUrl: "https://example.com/p/1",
      imageUrl: null,
      highlights: "每日1-2次，每次1袋温开水冲服",
      salesChannel: "云购商城",
      skuCode: "",
      itemType: "实物商品",
      saleState: "销售中",
      stock: 50,
      categoryL1: "铁皮枫斗",
      categoryL2: "铁皮枫斗",
      productLine: "冲剂",
      unitSpec: "3g",
      packQty: "20",
      dailyDosage: "2",
      usageMethod: "每日1-2次，每次1袋",
      supplyDays: "10",
      unit: "袋",
      isBundle: false,
      recommendMode: "auto",
      isPinned: false,
      matchStatus: "matched",
      sourceUpdatedAt: null,
      inRecommendPool: true,
      createdAt: "2026-12-01 00:00:00",
      updatedAt: "2026-12-01 00:00:00",
      syncState: "exported",
    };
    const result = await generateAnswer("铁皮枫斗颗粒规格是多少", [], { products: [product] });
    expect(result.mode).toBe("excerpt");
    expect(result.sourceKind).toBe("knowledge");
    expect(result.text).toContain("森山铁皮枫斗颗粒");
  });

  it("非业务实时问句（如明天天气怎么样）即使古籍含相同字词也直接拒答", async () => {
    const fakeDocHit: DocSearchHit = {
      docNo: "MD-001",
      docKind: "medical",
      docName: "黄帝内经·素问",
      docType: "医学书籍",
      evidenceLevel: "高（权威典籍/国家药典）",
      version: "v1",
      sectionPath: "五常政大论",
      pageNo: 170,
      content: "天气赋之，阴阳之气，高下之理。",
      score: 0.9,
    };
    const result = await generateAnswer("明天天气怎么样", [], { docHits: [fakeDocHit] });
    expect(result.mode).toBe("rejected");
    expect(result.provider).toBeNull();
  });

  it("方案 B：无可用模型时按需通用参考优雅提示而非抛错", async () => {
    const result = await generateGeneralAnswer("明天天气怎么样");
    expect(result.mode).toBe("rejected");
    expect(result.sourceKind).toBe("general");
    expect(result.text).toContain("尚未配置可用的生成模型");
  });
});
