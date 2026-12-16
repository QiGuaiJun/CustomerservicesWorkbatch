import { createRequire } from "node:module";
import { nowText, type ProductItem, type ProductStatus, type RecommendMode } from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { HttpError } from "../../infra/http";
import { recordOutbox } from "../../infra/outbox";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx") as typeof import("xlsx");

/**
 * 规则初筛默认排除的「非公开/活动专享/测试」一级分类。
 * 管理员仍可通过 recommendMode = 'force_in' 手动强制入池。
 */
export const EXCLUDED_POOL_CATEGORY_L1 = new Set([
  "测试商品",
  "生日礼",
  "直播专享",
  "秀禾店专享",
  "积分加钱购",
  "合作会员专享",
  "会员权益专享",
  "女企协会专享",
  "引流活动",
  "充值有礼",
  "新人礼",
  "文旅类",
  "员工内购",
  "建行专享",
  "移动专享",
  "联通专享",
  "电视台中奖",
  "森博会专享",
  "秒杀福利",
  "团购套组",
  "晚安计划",
  "百度星选",
]);

/** 标题命中这些词时，自动初筛默认不进入常规推荐池（仍可人工 force_in） */
const EXCLUDED_POOL_TITLE_PATTERNS: RegExp[] = [
  /测试/,
  /不发货/,
  /勿拍/,
  /专享/,
  /专属/,
  /生日礼/,
  /福袋/,
  /门票/,
  /报名费/,
  /报名入口/,
  /自提/,
  /内购/,
  /抽奖/,
  /奖品/,
  /优惠券/,
  /抵扣券/,
  /抵用[券劵]/,
  /会员日/,
  /积分/,
  /直播/,
  /秒杀/,
  /补拍/,
  /老带新/,
  /试饮/,
  /沙龙/,
  /评价不发/,
  /体验[官者]/,
  /团购/,
  /度星选/,
];

export interface PoolEvalInput {
  productName: string;
  productStatus: ProductStatus;
  salesChannel: string;
  saleState: string;
  itemType: string;
  categoryL1: string;
  recommendMode: RecommendMode;
}

/**
 * 计算单条商品当前是否应进入「独立推荐池」。
 * 规则：
 * 1. 下架商品一律不进入活跃推荐池（避免客服推错断货链接）
 * 2. recommendMode = 'force_out' 一律排除
 * 3. recommendMode = 'force_in'（且在售）一律进入（允许管理员手动纳入活动品/门店品）
 * 4. recommendMode = 'auto' 时：仅保留云购/双平台、销售中/部分售罄、实物商品、非排除类目与非专享测试标题
 */
export function computeInRecommendPool(input: PoolEvalInput): boolean {
  if (input.recommendMode === "force_out") return false;
  if (input.productStatus !== "on_sale") return false;
  if (input.recommendMode === "force_in") return true;

  if (input.salesChannel === "森宇会员（线下门店）" || input.salesChannel === "森宇会员") return false;
  if (input.saleState === "已售罄" || input.saleState === "仓库中（下架）") return false;
  if (input.itemType === "虚拟商品") return false;
  if (input.categoryL1 && EXCLUDED_POOL_CATEGORY_L1.has(input.categoryL1.trim())) return false;
  if (EXCLUDED_POOL_TITLE_PATTERNS.some((re) => re.test(input.productName))) return false;
  return true;
}

export interface InferredClassification {
  categoryL1: string;
  categoryL2: string;
  productLine: string;
  isBundle: boolean;
}

/**
 * 当有赞新品暂未出现在内部《商品字典》中时，按标题关键词自动初判分类，
 * 并标记 match_status = 'auto_inferred' 供管理员在后台快速复核。
 */
export function inferProductClassification(name: string, itemType = "实物商品"): InferredClassification {
  const s = name.trim();
  const isBundle = /套[组盒装]|礼包|\+/.test(s);

  let categoryL2 = "其他";
  let productLine = "";
  if (/孢子粉胶囊/.test(s)) {
    categoryL2 = "孢子粉胶囊";
    productLine = "孢子粉胶囊";
  } else if (/孢子粉/.test(s)) {
    categoryL2 = "孢子粉";
    productLine = "孢子粉";
  } else if (/葆真片/.test(s)) {
    categoryL2 = "葆真片";
    productLine = "葆真片";
  } else if (/西洋参颗粒|灵芝西洋参/.test(s) && !/浸膏|饮/.test(s)) {
    categoryL2 = "西洋参";
    productLine = "西洋参颗粒";
  } else if (/马鹿茸/.test(s)) {
    categoryL2 = "马鹿茸";
    productLine = "马鹿茸";
  } else if (/铁皮枫斗胶囊|枫斗胶囊/.test(s)) {
    categoryL2 = "胶囊";
    productLine = "胶囊";
  } else if (/铁皮枫斗冲剂|枫斗冲剂|悦享装|冲剂/.test(s)) {
    categoryL2 = "冲剂";
    productLine = "冲剂";
  } else if (/蛋白[质]?粉/.test(s)) {
    categoryL2 = "蛋白粉";
    productLine = "蛋白粉";
  } else if (/浸膏/.test(s)) {
    categoryL2 = "浸膏";
    productLine = "浸膏";
  } else if (/人参粉/.test(s)) {
    categoryL2 = "人参粉";
    productLine = "人参粉";
  } else if (/石斛花(?!.*(茶|饮|膏|饼|糖))|鲜铁皮石斛花/.test(s)) {
    categoryL2 = "石斛花";
    productLine = "石斛花";
  } else if (/鲜条|鲜石斛/.test(s)) {
    categoryL2 = "石斛鲜条";
    productLine = "鲜石斛";
  } else if (/干品|饮片/.test(s)) {
    categoryL2 = "饮片类";
    productLine = "饮片类";
  } else if (/酒|啤酒|酱10|酱15/.test(s)) {
    categoryL2 = "酒类";
    productLine = "酒类";
  } else if (/驻颜|牙膏|洗发|沐浴|面膜|手膜|足膜|护手霜|洁面|乳液|精华|面霜|眼霜|卸妆|精油|发膜|舒养膏|紫草|护肤/.test(s)) {
    categoryL2 = "日化用品";
    productLine = "日化用品";
  } else if (/饮品|饮料|原浆|枸杞浆|雪梨浆|气正饮|陈皮饮|青柠饮|姜茶|姜汤|茶|咖啡|口服液|石斛饮|阿胶浆|灵芝饮/.test(s)) {
    categoryL2 = "饮品类";
    productLine = "饮品类";
  } else if (/桑[椹葚]|红枣糕|山楂糕|枇杷膏|薄荷膏|玉竹膏|酸枣仁膏|猴菇粉|挂面|小笼包|肉粽|花饼|糖果|香菇|香梨|翠冠梨|花生|玉米/.test(s)) {
    categoryL2 = "食品类";
    productLine = "食品类";
  } else if (/门票|康养游|鉴真游|悦养游|研学|旅游券|小镇/.test(s)) {
    categoryL2 = "文旅类";
    productLine = "文旅类";
  } else if (/杯|伞|泡脚包|洗脸巾|棉柔巾|养生锤|叶醋|菜籽油|葵花籽油|大米|购物袋/.test(s)) {
    categoryL2 = "生活用品";
    productLine = "生活用品";
  }

  let categoryL1 = categoryL2;
  if (/测试|不发货|勿拍/.test(s)) categoryL1 = "测试商品";
  else if (/生日礼/.test(s)) categoryL1 = "生日礼";
  else if (/秀禾店/.test(s)) categoryL1 = "秀禾店专享";
  else if (/女企协会/.test(s)) categoryL1 = "女企协会专享";
  else if (/直播/.test(s)) categoryL1 = "直播专享";
  else if (/积分|周四会员日/.test(s)) categoryL1 = "积分加钱购";
  else if (/新人礼|新人入会|新客福利|新人福利/.test(s)) categoryL1 = "新人礼";
  else if (/充100送100/.test(s)) categoryL1 = "充值有礼";
  else if (/员工内购/.test(s)) categoryL1 = "员工内购";
  else if (/建行/.test(s)) categoryL1 = "建行专享";
  else if (/移动员工/.test(s)) categoryL1 = "移动专享";
  else if (/联通/.test(s)) categoryL1 = "联通专享";
  else if (/会员专享|会员尊享|铂金会员|钻石会员|黄金会员/.test(s)) categoryL1 = "会员权益专享";
  else if (/秒杀/.test(s)) categoryL1 = "秒杀福利";
  else if (/度星选/.test(s)) categoryL1 = "百度星选";
  else if (/爱心装|爱心传递|爱心传承/.test(s)) categoryL1 = "爱心装";
  else if (/清养装|清养体验/.test(s)) categoryL1 = "清养装";
  else if (/悦享装/.test(s)) categoryL1 = "悦享装";
  else if (itemType === "虚拟商品" && categoryL2 === "其他") categoryL1 = "引流活动";

  return { categoryL1, categoryL2, productLine, isBundle };
}

export function normalizeYouzanSaleState(rawOnSale: string, rawShelf: string, rawSale: string): {
  saleState: string;
  productStatus: ProductStatus;
} {
  const onSale = rawOnSale.trim();
  const shelf = rawShelf.trim();
  const sale = rawSale.trim();

  if (onSale) {
    const isOn = onSale === "销售中" || onSale === "部分售罄" || onSale === "在售";
    return { saleState: onSale, productStatus: isOn ? "on_sale" : "off_sale" };
  }
  if (shelf === "下架") {
    return { saleState: "仓库中（下架）", productStatus: "off_sale" };
  }
  if (sale === "已售罄") {
    return { saleState: "已售罄", productStatus: "off_sale" };
  }
  return { saleState: sale || "销售中", productStatus: "on_sale" };
}

export interface YouzanSyncReport {
  total: number;
  inserted: number;
  updated: number;
  newlyOnSale: number;
  newlyOffSale: number;
  needsReviewCount: number;
  errors: Array<{ row: number; message: string }>;
}

/**
 * 有赞商品 Excel 增量同步（严格基于 10 位商品ID）：
 * - 已存在商品：仅更新交易动态字段（名称、编码、类型、状态、价格、库存、链接、有赞更新时间），
 *   绝不覆盖已维护的分类、服用属性、卖点、推荐池人工设置和置顶状态！
 * - 新增商品：自动运行规则初判归类并标为 auto_inferred（待复核）。
 */
export function syncYouzanProductsFromBuffer(buffer: Buffer): YouzanSyncReport {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const sheetName = wb.SheetNames.includes("商品列表") ? "商品列表" : wb.SheetNames[0];
  if (!sheetName) {
    throw new HttpError(400, "上传的文件中没有可读取的工作表", "empty_workbook");
  }
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], { defval: "" });
  if (rows.length === 0) {
    throw new HttpError(400, "工作表内容为空", "empty_sheet");
  }

  const firstKeys = Object.keys(rows[0] ?? {});
  const hasIdCol = firstKeys.some((k) => ["商品ID", "有赞商品ID", "youzan_product_id"].includes(k.trim()));
  const hasNameCol = firstKeys.some((k) => ["商品名称", "product_name"].includes(k.trim()));
  if (!hasIdCol || !hasNameCol) {
    throw new HttpError(400, "未识别到「商品ID」与「商品名称」列，请上传有赞后台导出的商品列表文件", "missing_columns");
  }

  const pick = (r: Record<string, unknown>, keys: string[]): string => {
    for (const k of keys) {
      if (r[k] !== undefined && r[k] !== null && String(r[k]).trim() !== "") {
        return String(r[k]).trim();
      }
    }
    return "";
  };

  let inserted = 0;
  let updated = 0;
  let newlyOnSale = 0;
  let newlyOffSale = 0;
  let needsReviewCount = 0;
  const errors: Array<{ row: number; message: string }> = [];
  const now = nowText();

  withTransaction(() => {
    const selStmt = db.prepare("SELECT youzan_product_id, product_status FROM product WHERE youzan_product_id = ?");
    const updStmt = db.prepare(`
      UPDATE product
      SET product_name = ?,
          sku_code = ?,
          item_type = ?,
          sale_state = ?,
          product_status = ?,
          price = ?,
          stock = ?,
          product_url = ?,
          source_updated_at = ?,
          updated_at = ?,
          sync_state = 'dirty'
      WHERE youzan_product_id = ?
    `);
    const insStmt = db.prepare(`
      INSERT INTO product (
        youzan_product_id, product_name, product_category, spec, price, product_status, product_url,
        image_url, highlights, sales_channel, sku_code, item_type, sale_state, stock,
        category_l1, category_l2, product_line, unit_spec, pack_qty, daily_dosage, usage_method,
        supply_days, unit, is_bundle, recommend_mode, is_pinned, match_status, source_updated_at,
        created_at, updated_at, sync_state
      ) VALUES (?, ?, ?, '', ?, ?, ?, NULL, NULL, '云购商城', ?, ?, ?, ?, ?, ?, ?, '', '', '', '', '', '', ?, 'auto', 0, 'auto_inferred', ?, ?, ?, 'dirty')
    `);

    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const rowNo = i + 2;
      const id = pick(r, ["商品ID", "有赞商品ID", "youzan_product_id"]);
      const name = pick(r, ["商品名称", "product_name"]);
      if (!id || !name) {
        errors.push({ row: rowNo, message: "商品ID 或 商品名称为空，已跳过" });
        continue;
      }

      const skuCode = pick(r, ["商品编码", "sku_code"]);
      const itemType = pick(r, ["商品类型", "item_type"]) || "实物商品";
      const { saleState, productStatus } = normalizeYouzanSaleState(
        pick(r, ["在售状态"]),
        pick(r, ["上下架状态"]),
        pick(r, ["销售状态"]),
      );
      const priceNum = Number(pick(r, ["售价（元）", "售价", "价格", "price"]).replace(/^[¥￥]/, ""));
      const price = Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 0;
      const stockNum = Number(pick(r, ["库存数量", "库存", "stock"]));
      const stock = Number.isFinite(stockNum) && stockNum >= 0 ? Math.floor(stockNum) : 0;
      const urlRaw = pick(r, ["商品链接", "链接", "product_url"]);
      const productUrl = /^https?:\/\/\S+$/i.test(urlRaw) ? urlRaw : "";
      const sourceUpdatedAt = pick(r, ["更新时间", "创建时间"]) || null;

      const existing = selStmt.get(id) as { youzan_product_id: string; product_status: ProductStatus } | undefined;
      if (existing) {
        if (existing.product_status !== "on_sale" && productStatus === "on_sale") newlyOnSale += 1;
        if (existing.product_status === "on_sale" && productStatus !== "on_sale") newlyOffSale += 1;
        updStmt.run(name, skuCode, itemType, saleState, productStatus, price, stock, productUrl, sourceUpdatedAt, now, id);
        recordOutbox("product", id, "update");
        updated += 1;
      } else {
        const inferred = inferProductClassification(name, itemType);
        const primaryCat = inferred.categoryL2 !== "其他" ? inferred.categoryL2 : inferred.categoryL1;
        insStmt.run(
          id,
          name,
          primaryCat,
          price,
          productStatus,
          productUrl,
          skuCode,
          itemType,
          saleState,
          stock,
          inferred.categoryL1,
          inferred.categoryL2,
          inferred.productLine,
          inferred.isBundle ? 1 : 0,
          sourceUpdatedAt,
          now,
          now,
        );
        recordOutbox("product", id, "insert");
        inserted += 1;
        needsReviewCount += 1;
      }
    }
  });

  return {
    total: rows.length,
    inserted,
    updated,
    newlyOnSale,
    newlyOffSale,
    needsReviewCount,
    errors: errors.slice(0, 50),
  };
}

/** 导出带唯一商品ID的完整多渠道融合商品档案（.xlsx） */
export function buildMergedProductsWorkbook(items: ProductItem[]): Buffer {
  const sheetRows = items.map((p) => ({
    商品ID: p.youzanProductId,
    商品编码: p.skuCode,
    商品名称: p.productName,
    售卖渠道: p.salesChannel,
    在售状态: p.saleState,
    上下架状态: p.productStatus === "on_sale" ? "在售" : "下架",
    "售价（元）": p.price,
    库存数量: p.stock,
    商品类型: p.itemType,
    一级分类: p.categoryL1,
    二级分类: p.categoryL2,
    产品类别: p.productLine,
    商品规格: p.spec,
    单份规格: p.unitSpec,
    包装数量: p.packQty,
    每日服用数量: p.dailyDosage,
    服用方法: p.usageMethod,
    理论服用天数: p.supplyDays,
    单位: p.unit,
    是否套组: p.isBundle ? "是" : "否",
    独立推荐池: p.inRecommendPool ? "已入池" : "未入池",
    推荐池模式: p.recommendMode === "force_in" ? "人工入池" : p.recommendMode === "force_out" ? "人工排除" : "规则自动",
    是否置顶: p.isPinned ? "是" : "否",
    归类核验状态: p.matchStatus === "matched" ? "字典已匹配" : p.matchStatus === "manual" ? "人工已核验" : "规则初判待复核",
    商品链接: p.productUrl,
    卖点说明: p.highlights ?? "",
    有赞更新时间: p.sourceUpdatedAt ?? "",
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  ws["!cols"] = [
    { wch: 14 },
    { wch: 14 },
    { wch: 46 },
    { wch: 18 },
    { wch: 14 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 14 },
    { wch: 12 },
    { wch: 12 },
    { wch: 14 },
    { wch: 10 },
    { wch: 10 },
    { wch: 12 },
    { wch: 18 },
    { wch: 12 },
    { wch: 8 },
    { wch: 8 },
    { wch: 10 },
    { wch: 10 },
    { wch: 8 },
    { wch: 14 },
    { wch: 42 },
    { wch: 30 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, "全量商品档案_含ID");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
