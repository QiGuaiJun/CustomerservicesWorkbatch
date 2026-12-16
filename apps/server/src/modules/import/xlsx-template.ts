import { createRequire } from "node:module";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { CATEGORIES } from "@csw/shared";
import { db } from "../../db/client";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const XLSX = require("xlsx") as {
  utils: {
    book_new: () => unknown;
    aoa_to_sheet: (data: string[][]) => Record<string, unknown>;
    book_append_sheet: (wb: unknown, ws: unknown, name: string) => void;
  };
  write: (wb: unknown, opts: Record<string, unknown>) => Buffer;
};

interface DataValidationRule {
  sqref: string;
  /** 列表公式，如 `"是,否"` 或 `'下拉选项'!$A$2:$A$50` */
  formula1: string;
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function buildDataValidationsXml(rules: DataValidationRule[]): string {
  if (rules.length === 0) return "";
  const items = rules
    .map(
      (r) =>
        `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="${escapeXml(r.sqref)}"><formula1>${escapeXml(r.formula1)}</formula1></dataValidation>`,
    )
    .join("");
  return `<dataValidations count="${rules.length}">${items}</dataValidations>`;
}

/**
 * 在 SheetJS 生成的 .xlsx ZIP 缓冲区中向指定 worksheet XML 注入标准 OOXML <dataValidations>，
 * 让 Microsoft Excel 与 WPS 表格原生渲染下拉选择框。
 */
function injectWorksheetXml(xlsxBuf: Buffer, targetEntry: string, transform: (xml: string) => string): Buffer {
  // 定位 End of Central Directory (EOCD)
  let eocdOffset = -1;
  for (let i = xlsxBuf.length - 22; i >= Math.max(0, xlsxBuf.length - 65557); i -= 1) {
    if (xlsxBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return xlsxBuf;

  const cdCount = xlsxBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = xlsxBuf.readUInt32LE(eocdOffset + 16);

  interface ZipEntry {
    nameBuf: Buffer;
    extraBuf: Buffer;
    commentBuf: Buffer;
    flags: number;
    method: number;
    modTime: number;
    modDate: number;
    crc: number;
    compSize: number;
    uncompSize: number;
    intAttr: number;
    extAttr: number;
    data: Buffer;
  }

  const entries: ZipEntry[] = [];
  let ptr = cdOffset;
  for (let i = 0; i < cdCount; i += 1) {
    if (xlsxBuf.readUInt32LE(ptr) !== 0x02014b50) break;
    const flags = xlsxBuf.readUInt16LE(ptr + 8);
    const method = xlsxBuf.readUInt16LE(ptr + 10);
    const modTime = xlsxBuf.readUInt16LE(ptr + 12);
    const modDate = xlsxBuf.readUInt16LE(ptr + 14);
    const crc = xlsxBuf.readUInt32LE(ptr + 16);
    const compSize = xlsxBuf.readUInt32LE(ptr + 20);
    const uncompSize = xlsxBuf.readUInt32LE(ptr + 24);
    const nameLen = xlsxBuf.readUInt16LE(ptr + 28);
    const extraLen = xlsxBuf.readUInt16LE(ptr + 30);
    const commentLen = xlsxBuf.readUInt16LE(ptr + 32);
    const intAttr = xlsxBuf.readUInt16LE(ptr + 36);
    const extAttr = xlsxBuf.readUInt32LE(ptr + 38);
    const localOffset = xlsxBuf.readUInt32LE(ptr + 42);

    const nameBuf = xlsxBuf.subarray(ptr + 46, ptr + 46 + nameLen);
    const commentBuf = xlsxBuf.subarray(ptr + 46 + nameLen + extraLen, ptr + 46 + nameLen + extraLen + commentLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    const localNameLen = xlsxBuf.readUInt16LE(localOffset + 26);
    const localExtraLen = xlsxBuf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    let data = xlsxBuf.subarray(dataStart, dataStart + compSize);

    const name = nameBuf.toString("utf8");
    if (name === targetEntry) {
      const rawXml = method === 8 ? inflateRawSync(data).toString("utf8") : data.toString("utf8");
      const nextXml = transform(rawXml);
      const nextRaw = Buffer.from(nextXml, "utf8");
      const nextComp = deflateRawSync(nextRaw);
      entries.push({
        nameBuf,
        extraBuf: Buffer.alloc(0),
        commentBuf,
        flags: flags & ~0x08,
        method: 8,
        modTime,
        modDate,
        crc: crc32(nextRaw) >>> 0,
        compSize: nextComp.length,
        uncompSize: nextRaw.length,
        intAttr,
        extAttr,
        data: nextComp,
      });
    } else {
      entries.push({
        nameBuf,
        extraBuf: Buffer.alloc(0),
        commentBuf,
        flags: flags & ~0x08,
        method,
        modTime,
        modDate,
        crc,
        compSize,
        uncompSize,
        intAttr,
        extAttr,
        data,
      });
    }
  }

  // 重新拼装标准 ZIP
  const localChunks: Buffer[] = [];
  const cdChunks: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(e.flags, 6);
    lfh.writeUInt16LE(e.method, 8);
    lfh.writeUInt16LE(e.modTime, 10);
    lfh.writeUInt16LE(e.modDate, 12);
    lfh.writeUInt32LE(e.crc, 14);
    lfh.writeUInt32LE(e.compSize, 18);
    lfh.writeUInt32LE(e.uncompSize, 22);
    lfh.writeUInt16LE(e.nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localChunks.push(lfh, e.nameBuf, e.data);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(e.flags, 8);
    cdh.writeUInt16LE(e.method, 10);
    cdh.writeUInt16LE(e.modTime, 12);
    cdh.writeUInt16LE(e.modDate, 14);
    cdh.writeUInt32LE(e.crc, 16);
    cdh.writeUInt32LE(e.compSize, 20);
    cdh.writeUInt32LE(e.uncompSize, 24);
    cdh.writeUInt16LE(e.nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(e.commentBuf.length, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(e.intAttr, 36);
    cdh.writeUInt32LE(e.extAttr, 38);
    cdh.writeUInt32LE(offset, 42);
    cdChunks.push(cdh, e.nameBuf, e.commentBuf);

    offset += lfh.length + e.nameBuf.length + e.data.length;
  }

  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

function queryProductOptions(): { ids: string[]; categories: string[] } {
  const idRows = db
    .prepare("SELECT youzan_product_id FROM product WHERE product_status = 'on_sale' ORDER BY youzan_product_id LIMIT 200")
    .all() as Array<{ youzan_product_id: string }>;
  const catRows = db
    .prepare(
      `SELECT DISTINCT product_category AS cat FROM product_doc WHERE product_category IS NOT NULL AND product_category != ''
       UNION
       SELECT DISTINCT product_category AS cat FROM product WHERE product_category IS NOT NULL AND product_category != ''
       LIMIT 100`,
    )
    .all() as Array<{ cat: string }>;

  const ids = idRows.map((r) => r.youzan_product_id).filter(Boolean);
  const defaultCats = ["冲剂", "胶囊", "饮品", "灵芝孢子粉", "礼盒", "钙铁锌营养", "其他"];
  const catSet = new Set<string>([...defaultCats, ...catRows.map((r) => r.cat).filter(Boolean)]);
  return {
    ids: ids.length > 0 ? ids : ["SS-0033", "SS-0001"],
    categories: [...catSet],
  };
}

/** 生成带原生 Excel/WPS 下拉选择框的 QA 知识库导入模板 (.xlsx) */
export function buildQaTemplateXlsx(): Buffer {
  const { ids } = queryProductOptions();
  const wb = XLSX.utils.book_new();

  const mainRows = [
    ["标准问题", "标准答案", "知识分类", "相似问法", "注意事项", "医药类", "关联商品ID", "审核状态", "QA编号"],
    [
      "【枫斗冲剂】冲剂每天吃几包？",
      "每日2次，每次1包（早晚各1包），用80℃左右热水120-200ml（150ml最佳）冲服。",
      "产品服用",
      "冲剂一天喝几包 | 每天用量是多少",
      "脾胃虚寒者建议饭后半小时服用",
      "否",
      ids[0] ?? "SS-0033",
      "已发布",
      "",
    ],
  ];
  const wsMain = XLSX.utils.aoa_to_sheet(mainRows);
  wsMain["!cols"] = [
    { wch: 30 },
    { wch: 46 },
    { wch: 14 },
    { wch: 28 },
    { wch: 28 },
    { wch: 10 },
    { wch: 16 },
    { wch: 12 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMain, "QA导入模板");

  const maxRows = Math.max(CATEGORIES.length, ids.length, 3);
  const optRows: string[][] = [["知识分类", "医药类", "审核状态", "关联商品ID"]];
  const medOpts = ["否", "是"];
  const statusOpts = ["已发布", "待审核", "草稿"];
  for (let i = 0; i < maxRows; i += 1) {
    optRows.push([CATEGORIES[i] ?? "", medOpts[i] ?? "", statusOpts[i] ?? "", ids[i] ?? ""]);
  }
  const wsOpt = XLSX.utils.aoa_to_sheet(optRows);
  wsOpt["!cols"] = [{ wch: 14 }, { wch: 10 }, { wch: 12 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsOpt, "下拉选项");

  const rawBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const validationsXml = buildDataValidationsXml([
    { sqref: "C2:C500", formula1: `'下拉选项'!$A$2:$A$${CATEGORIES.length + 1}` },
    { sqref: "F2:F500", formula1: `'下拉选项'!$B$2:$B$3` },
    { sqref: "G2:G500", formula1: `'下拉选项'!$D$2:$D$${ids.length + 1}` },
    { sqref: "H2:H500", formula1: `'下拉选项'!$C$2:$C$4` },
  ]);

  return injectWorksheetXml(rawBuf, "xl/worksheets/sheet1.xml", (xml) =>
    xml.replace("</worksheet>", `${validationsXml}</worksheet>`),
  );
}

/** 生成带原生 Excel/WPS 下拉选择框的产品知识库导入模板 (.xlsx) */
export function buildProductDocTemplateXlsx(): Buffer {
  const { ids, categories } = queryProductOptions();
  const versions = ["v1.0", "v1.1", "v2.0"];
  const wb = XLSX.utils.book_new();

  const mainRows = [
    ["产品名称", "有赞商品ID", "产品分类", "成分信息", "规格", "使用说明", "注意事项", "禁忌", "资料版本"],
    [
      "森山牌铁皮枫斗冲剂（示例，导入前可修改或删除本行）",
      ids[0] ?? "SS-0033",
      categories[0] ?? "冲剂",
      "三年生铁皮石斛（森山一号）、西洋参、玉竹、麦冬",
      "3g*60包",
      "每日2次，每次1包（早晚各1包），80℃左右热水120-200ml（150ml最佳）冲服",
      "服用期间避免大量食用萝卜，与绿茶建议间隔1-2小时",
      "婴幼儿、孕妇、哺乳期妇女建议咨询医生",
      "v1.0",
    ],
  ];
  const wsMain = XLSX.utils.aoa_to_sheet(mainRows);
  wsMain["!cols"] = [
    { wch: 34 },
    { wch: 16 },
    { wch: 16 },
    { wch: 34 },
    { wch: 14 },
    { wch: 42 },
    { wch: 32 },
    { wch: 28 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMain, "产品资料导入模板");

  const maxRows = Math.max(ids.length, categories.length, versions.length);
  const optRows: string[][] = [["有赞商品ID", "产品分类", "资料版本"]];
  for (let i = 0; i < maxRows; i += 1) {
    optRows.push([ids[i] ?? "", categories[i] ?? "", versions[i] ?? ""]);
  }
  const wsOpt = XLSX.utils.aoa_to_sheet(optRows);
  wsOpt["!cols"] = [{ wch: 18 }, { wch: 18 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, wsOpt, "下拉选项");

  const rawBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const validationsXml = buildDataValidationsXml([
    { sqref: "B2:B500", formula1: `'下拉选项'!$A$2:$A$${ids.length + 1}` },
    { sqref: "C2:C500", formula1: `'下拉选项'!$B$2:$B$${categories.length + 1}` },
    { sqref: "I2:I500", formula1: `'下拉选项'!$C$2:$C$${versions.length + 1}` },
  ]);

  return injectWorksheetXml(rawBuf, "xl/worksheets/sheet1.xml", (xml) =>
    xml.replace("</worksheet>", `${validationsXml}</worksheet>`),
  );
}
