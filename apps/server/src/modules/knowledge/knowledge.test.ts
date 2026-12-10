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
import { chunkDocumentText, extractEpubText, extractPdfText, parseUploadedDocument, validateUploadMeta } from "../../infra/parse/doc-parser";
import { createMedicalDoc, reviewMedicalDoc, searchDocChunks } from "./knowledge.repo";

beforeEach(() => {
  migrate();
  memDb.exec("DELETE FROM medical_doc; DELETE FROM product_doc; DELETE FROM doc_chunk; DELETE FROM review_log; DELETE FROM outbox; DELETE FROM sequence;");
});

describe("M4 文档解析与章节页码切分", () => {
  it("validateUploadMeta 拦截非法后缀与超大文件", () => {
    expect(validateUploadMeta("说明书.PDF", 1024)).toBe(".pdf");
    expect(validateUploadMeta("红楼梦.epub", 1024)).toBe(".epub");
    expect(() => validateUploadMeta("virus.exe", 1024)).toThrow(/仅支持/);
    expect(() => validateUploadMeta("huge.pdf", 21 * 1024 * 1024)).toThrow(/20 MB/);
  });

  it("extractPdfText 识别无文本层扫描件并标记 hasTextLayer = false", () => {
    const fakeScannedPdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n%%EOF", "latin1");
    const res = extractPdfText(fakeScannedPdf);
    expect(res.hasTextLayer).toBe(false);
    expect(res.text).toBe("");
    expect(res.pageCount).toBe(1);
  });

  it("chunkDocumentText 保留章节标题与页码", () => {
    const text = "【用法用量】成人每日1片随餐服用。\f【禁忌】高钙血症患者禁用。";
    const chunks = chunkDocumentText(text);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].sectionPath).toBe("【用法用量】");
    expect(chunks[0].pageNo).toBe(1);
    expect(chunks[1].sectionPath).toBe("【禁忌】");
    expect(chunks[1].pageNo).toBe(2);
  });
});

describe("M4 审核建索引与下架即失效", () => {
  it("未审核资料不进检索，审核通过后可命中并带页码证据等级，下架立即从索引清除", () => {
    const doc = createMedicalDoc({
      docName: "测试钙片官方说明书",
      docType: "药品说明书",
      evidenceLevel: "高（官方说明书/临床指南）",
      version: "v2.0",
      rawText: "【用法用量】成人每日一片随餐服用。\f【禁忌】高钙血症与含钙肾结石禁用。",
    });
    expect(doc.reviewStatus).toBe("pending");

    // 1. 待审核状态不可被检索
    expect(searchDocChunks({ query: "高钙血症禁用", docKind: "medical" })).toHaveLength(0);

    // 2. 审核上架后立即可检索，返回章节、页码与证据等级
    const approved = reviewMedicalDoc(doc.docNo, "approve", "", "A000");
    expect(approved.item.reviewStatus).toBe("published");
    expect(approved.chunks).toHaveLength(2);

    const hits = searchDocChunks({ query: "高钙血症肾结石禁用", docKind: "medical", docType: "药品说明书" });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].docNo).toBe(doc.docNo);
    expect(hits[0].sectionPath).toBe("【禁忌】");
    expect(hits[0].pageNo).toBe(2);
    expect(hits[0].evidenceLevel).toBe("高（官方说明书/临床指南）");

    // 按错误类型过滤不命中
    expect(searchDocChunks({ query: "高钙血症", docKind: "medical", docType: "科普资料" })).toHaveLength(0);

    // 3. 下架失效立即清空索引
    const disabled = reviewMedicalDoc(doc.docNo, "disable", "已过期", "A000");
    expect(disabled.item.reviewStatus).toBe("disabled");
    expect(disabled.item.chunkCount).toBe(0);
    expect(searchDocChunks({ query: "高钙血症禁用", docKind: "medical" })).toHaveLength(0);
  });

  it("零依赖 EPUB 解析器按 spine 顺序提取书名与章节并自动分页", () => {
    const buildZip = (files: Array<{ name: string; content: string }>): Buffer => {
      const localParts: Buffer[] = [];
      const cdParts: Buffer[] = [];
      let offset = 0;

      for (const f of files) {
        const nameBuf = Buffer.from(f.name, "utf8");
        const dataBuf = Buffer.from(f.content, "utf8");

        const local = Buffer.alloc(30 + nameBuf.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 8);
        local.writeUInt32LE(dataBuf.length, 18);
        local.writeUInt32LE(dataBuf.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        nameBuf.copy(local, 30);

        const cd = Buffer.alloc(46 + nameBuf.length);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0, 10);
        cd.writeUInt32LE(dataBuf.length, 20);
        cd.writeUInt32LE(dataBuf.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt32LE(offset, 42);
        nameBuf.copy(cd, 46);

        localParts.push(local, dataBuf);
        cdParts.push(cd);
        offset += local.length + dataBuf.length;
      }

      const cdAll = Buffer.concat(cdParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(files.length, 8);
      eocd.writeUInt16LE(files.length, 10);
      eocd.writeUInt32LE(cdAll.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...localParts, cdAll, eocd]);
    };

    const epubBuf = buildZip([
      {
        name: "META-INF/container.xml",
        content: `<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`,
      },
      {
        name: "OEBPS/content.opf",
        content: `<package><metadata><dc:title>红楼梦测试版</dc:title></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
      },
      {
        name: "OEBPS/ch1.xhtml",
        content: `<html><body><h1>第一回 甄士隐梦幻识通灵</h1><p>此开卷第一回也，作者自云曾历过一番梦幻之后。</p></body></html>`,
      },
      {
        name: "OEBPS/ch2.xhtml",
        content: `<html><body><h1>第二回 贾夫人仙逝扬州城</h1><p>冷子兴演说荣国府，娓娓道来金陵贾史王薛四大家族。</p></body></html>`,
      },
    ]);

    const epub = extractEpubText(epubBuf);
    expect(epub.title).toBe("红楼梦测试版");
    expect(epub.pageCount).toBe(2);
    expect(epub.text).toContain("# 第一回 甄士隐梦幻识通灵");
    expect(epub.text).toContain("# 第二回 贾夫人仙逝扬州城");

    const parsed = parseUploadedDocument("medical", "红楼梦.epub", epubBuf, false);
    expect(parsed.hasTextLayer).toBe(true);
    expect(parsed.ext).toBe(".epub");
    const chunks = chunkDocumentText(parsed.text);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].sectionPath).toBe("第一回 甄士隐梦幻识通灵");
    expect(chunks[1].pageNo).toBe(2);
  });
});
