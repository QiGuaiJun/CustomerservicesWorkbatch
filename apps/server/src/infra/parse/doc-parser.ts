import { mkdirSync, writeFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { inflateRawSync, inflateSync } from "node:zlib";
import { projectRoot } from "../../db/client";
import { HttpError } from "../http";

export const ALLOWED_DOC_EXTS = [".txt", ".md", ".docx", ".pdf", ".epub"] as const;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

export interface ParsedDocument {
  text: string;
  hasTextLayer: boolean;
  pageCount: number;
  ext: string;
  savedRelPath: string | null;
}

export interface ParsedChunk {
  chunkIndex: number;
  sectionPath: string;
  pageNo: number | null;
  content: string;
}

/** 校验文件名与大小白名单，返回小写扩展名 */
export function validateUploadMeta(fileName: string, byteLength: number): string {
  const ext = extname(fileName).toLowerCase();
  if (!ALLOWED_DOC_EXTS.includes(ext as (typeof ALLOWED_DOC_EXTS)[number])) {
    throw new HttpError(400, `仅支持 ${ALLOWED_DOC_EXTS.join(" / ")} 格式文档`, "unsupported_file_type");
  }
  if (byteLength <= 0) {
    throw new HttpError(400, "上传文件内容为空", "empty_file");
  }
  if (byteLength > MAX_UPLOAD_BYTES) {
    throw new HttpError(400, "单个文档大小不能超过 20 MB", "file_too_large");
  }
  return ext;
}

/** 保留原始文档到 data/uploads/<kind>/（CLAUDE.md §1/§2 唯一合法目录） */
export function saveOriginalUpload(kind: "product" | "medical", fileName: string, buffer: Buffer): string {
  const dir = resolve(projectRoot, "data", "uploads", kind);
  mkdirSync(dir, { recursive: true });
  const ext = extname(fileName).toLowerCase();
  const base = fileName
    .slice(0, fileName.length - ext.length)
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "_")
    .slice(0, 48);
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const safeName = `${stamp}_${base || "doc"}${ext}`;
  const absPath = resolve(dir, safeName);
  writeFileSync(absPath, buffer);
  return `data/uploads/${kind}/${safeName}`;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

/** 通过 Central Directory 读取 ZIP 内所有文件（兼容 data-descriptor，供 EPUB / DOCX 复用） */
function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  const eocdIdx = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocdIdx < 0 || eocdIdx + 22 > buf.length) return entries;

  const cdOffset = buf.readUInt32LE(eocdIdx + 16);
  let pos = cdOffset;
  while (pos + 46 <= buf.length && buf.readUInt32LE(pos) === 0x02014b50) {
    const compression = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");

    if (localOffset + 30 <= buf.length && !name.endsWith("/")) {
      const lNameLen = buf.readUInt16LE(localOffset + 26);
      const lExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      if (dataStart + compSize <= buf.length) {
        try {
          const slice = buf.subarray(dataStart, dataStart + compSize);
          const raw = compression === 0 ? slice : compression === 8 ? inflateRawSync(slice) : null;
          if (raw) entries.set(name.replace(/\\/g, "/"), raw);
        } catch {
          // 跳过损坏或不支持压缩方式的单个条目
        }
      }
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function normalizeZipPath(baseDir: string, relHref: string): string {
  const cleanHref = decodeURIComponent(relHref.split("#")[0].split("?")[0]).replace(/\\/g, "/");
  const combined = baseDir ? `${baseDir}/${cleanHref}` : cleanHref;
  const parts: string[] = [];
  for (const seg of combined.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

function htmlToChapterText(html: string): string {
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  let body = bodyMatch ? bodyMatch[1] : html;
  body = body
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, _lvl: string, inner: string) => {
      const title = decodeXmlEntities(inner.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
      return title ? `\n# ${title}\n` : "\n";
    })
    .replace(/<(?:br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|blockquote|section|article|h[4-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "");

  return decodeXmlEntities(body)
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * 零外部依赖 EPUB 电子书解析器：
 * - 按 META-INF/container.xml → OPF manifest & spine 精确阅读顺序提取章节；
 * - 自动将 h1-h3 转为 Markdown 标题供切分器生成目录；
 * - 各章节以 `\f` 分页，直接在医药图书馆沉浸式电子书阅读器中翻页阅读。
 */
export function extractEpubText(buf: Buffer): { text: string; title: string | null; pageCount: number } {
  const entries = readZipEntries(buf);
  if (entries.size === 0) return { text: "", title: null, pageCount: 1 };

  const getEntryText = (path: string): string | null => {
    const exact = entries.get(path);
    if (exact) return exact.toString("utf8");
    const lower = path.toLowerCase();
    for (const [k, v] of entries) {
      if (k.toLowerCase() === lower) return v.toString("utf8");
    }
    return null;
  };

  let opfPath: string | null = null;
  const containerXml = getEntryText("META-INF/container.xml");
  if (containerXml) {
    const m = containerXml.match(/full-path\s*=\s*["']([^"']+)["']/i);
    if (m?.[1]) opfPath = m[1].trim();
  }
  if (!opfPath) {
    for (const key of entries.keys()) {
      if (key.toLowerCase().endsWith(".opf")) {
        opfPath = key;
        break;
      }
    }
  }

  let title: string | null = null;
  const orderedHtmlPaths: string[] = [];

  if (opfPath) {
    const opfXml = getEntryText(opfPath);
    const opfDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";
    if (opfXml) {
      const titleMatch = opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
      if (titleMatch?.[1]) {
        title = decodeXmlEntities(titleMatch[1].replace(/<[^>]+>/g, "")).trim() || null;
      }

      const manifest = new Map<string, { href: string; mediaType: string }>();
      for (const m of opfXml.matchAll(/<item\b([^>]+?)\/?>/gi)) {
        const attrs = m[1];
        const id = attrs.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
        const href = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
        const mediaType = attrs.match(/\bmedia-type\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
        if (id && href) manifest.set(id, { href, mediaType });
      }

      const spineMatch = opfXml.match(/<spine[^>]*>([\s\S]*?)<\/spine>/i);
      if (spineMatch?.[1]) {
        for (const m of spineMatch[1].matchAll(/<itemref\b([^>]+?)\/?>/gi)) {
          const idref = m[1].match(/\bidref\s*=\s*["']([^"']+)["']/i)?.[1];
          if (!idref) continue;
          const item = manifest.get(idref);
          if (!item) continue;
          const isHtml =
            /html|xml/i.test(item.mediaType) || /\.(xhtml|html|htm)$/i.test(item.href);
          if (!isHtml) continue;
          orderedHtmlPaths.push(normalizeZipPath(opfDir, item.href));
        }
      }
    }
  }

  // 兜底：若 OPF spine 为空，按文件名自然排序读取所有 html/xhtml
  if (orderedHtmlPaths.length === 0) {
    const fallback = [...entries.keys()]
      .filter((k) => /\.(xhtml|html|htm)$/i.test(k) && !/toc|nav|cover/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    orderedHtmlPaths.push(...fallback);
  }

  const chapters: string[] = [];
  for (const htmlPath of orderedHtmlPaths) {
    const rawHtml = getEntryText(htmlPath);
    if (!rawHtml) continue;
    const chapterText = htmlToChapterText(rawHtml);
    if (chapterText.length >= 10) {
      chapters.push(chapterText);
    }
  }

  const text = chapters.join("\f").trim();
  return {
    text,
    title,
    pageCount: Math.max(1, chapters.length),
  };
}

/** 从 DOCX（ZIP）中提取 word/document.xml 文本，零外部依赖 */
export function extractDocxText(buf: Buffer): string {
  // 遍历 ZIP Local File Header (0x04034b50) 找 word/document.xml
  let offset = 0;
  let xmlContent: string | null = null;

  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const compression = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;

    // 处理 data descriptor（bit 3）导致 compSize=0 的情况：回退查 Central Directory
    if (compSize === 0 && name !== "word/document.xml") {
      break;
    }

    if (name === "word/document.xml" && compSize > 0 && dataStart + compSize <= buf.length) {
      const slice = buf.subarray(dataStart, dataStart + compSize);
      const raw = compression === 0 ? slice : compression === 8 ? inflateRawSync(slice) : null;
      if (raw) {
        xmlContent = raw.toString("utf8");
        break;
      }
    }
    offset = dataStart + compSize;
  }

  // 回退：扫描 End of Central Directory (0x06054b50) 以兼容 data-descriptor 打包的 DOCX
  if (!xmlContent) {
    const eocdIdx = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocdIdx >= 0 && eocdIdx + 22 <= buf.length) {
      const cdOffset = buf.readUInt32LE(eocdIdx + 16);
      let pos = cdOffset;
      while (pos + 46 <= buf.length && buf.readUInt32LE(pos) === 0x02014b50) {
        const compression = buf.readUInt16LE(pos + 10);
        const compSize = buf.readUInt32LE(pos + 20);
        const nameLen = buf.readUInt16LE(pos + 28);
        const extraLen = buf.readUInt16LE(pos + 30);
        const commentLen = buf.readUInt16LE(pos + 32);
        const localOffset = buf.readUInt32LE(pos + 42);
        const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
        if (name === "word/document.xml" && localOffset + 30 <= buf.length) {
          const lNameLen = buf.readUInt16LE(localOffset + 26);
          const lExtraLen = buf.readUInt16LE(localOffset + 28);
          const dataStart = localOffset + 30 + lNameLen + lExtraLen;
          const slice = buf.subarray(dataStart, dataStart + compSize);
          const raw = compression === 0 ? slice : compression === 8 ? inflateRawSync(slice) : null;
          if (raw) {
            xmlContent = raw.toString("utf8");
            break;
          }
        }
        pos += 46 + nameLen + extraLen + commentLen;
      }
    }
  }

  if (!xmlContent) return "";

  // 按段落 <w:p> 提取 <w:t> 文本，保留换行
  const paragraphs: string[] = [];
  const pMatches = xmlContent.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? [];
  for (const p of pMatches) {
    const tMatches = [...p.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => decodeXmlEntities(m[1]));
    const line = tMatches.join("").trim();
    if (line) paragraphs.push(line);
  }
  return paragraphs.join("\n");
}

function decodePdfLiteral(s: string): string {
  return s
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function decodePdfHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length < 2) return "";
  const bytes = Buffer.from(clean.length % 2 === 0 ? clean : `${clean}0`, "hex");
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    // UTF-16BE BOM
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return bytes.toString("utf8");
}

function extractTextFromPdfStream(streamText: string): string {
  const pieces: string[] = [];
  const btBlocks = streamText.match(/BT[\s\S]*?ET/g) ?? [];
  for (const block of btBlocks) {
    // (text) Tj
    for (const m of block.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g)) {
      pieces.push(decodePdfLiteral(m[1]));
    }
    // <hex> Tj
    for (const m of block.matchAll(/<([0-9A-Fa-f\s]+)>\s*Tj/g)) {
      pieces.push(decodePdfHex(m[1]));
    }
    // [(a) -10 (b)] TJ
    for (const m of block.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
      const inner = m[1];
      for (const part of inner.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9A-Fa-f\s]+)>/g)) {
        if (part[1] !== undefined) pieces.push(decodePdfLiteral(part[1]));
        else if (part[2] !== undefined) pieces.push(decodePdfHex(part[2]));
      }
      pieces.push("\n");
    }
  }
  return pieces.join("").replace(/[ \t]+\n/g, "\n").trim();
}

/**
 * 轻量 PDF 文本层提取与扫描件检测（F02）。
 * - 解析 FlateDecode 与明文流中的文本算子；
 * - 若可识别中英文字符数 < 20，判定为无文本层（扫描件），标记需人工录入（首期不做 OCR）。
 */
export function extractPdfText(buf: Buffer): { text: string; hasTextLayer: boolean; pageCount: number } {
  const latin = buf.toString("latin1");
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g);
  const pageCount = Math.max(1, pageMatches ? pageMatches.length : 1);

  const pageTexts: string[] = [];
  let cursor = 0;
  while (cursor < buf.length) {
    const sIdx = buf.indexOf("stream", cursor, "latin1");
    if (sIdx < 0) break;
    const eIdx = buf.indexOf("endstream", sIdx + 6, "latin1");
    if (eIdx < 0) break;

    let dataStart = sIdx + 6;
    if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buf[dataStart] === 0x0a || buf[dataStart] === 0x0d) dataStart += 1;

    const dictWindow = latin.slice(Math.max(0, sIdx - 300), sIdx);
    const rawStream = buf.subarray(dataStart, eIdx);
    let decoded = "";
    try {
      if (/\/FlateDecode\b/.test(dictWindow)) {
        decoded = inflateSync(rawStream).toString("latin1");
      } else {
        decoded = rawStream.toString("latin1");
      }
    } catch {
      decoded = "";
    }

    if (decoded.includes("BT")) {
      const extracted = extractTextFromPdfStream(decoded);
      if (extracted) pageTexts.push(extracted);
    }
    cursor = eIdx + 9;
  }

  const combined = pageTexts.join("\f").trim();
  const readableChars = (combined.match(/[\u4e00-\u9fa5A-Za-z0-9]/g) ?? []).length;
  const hasTextLayer = readableChars >= 20;

  return {
    text: hasTextLayer ? combined : "",
    hasTextLayer,
    pageCount,
  };
}

export function parseUploadedDocument(
  kind: "product" | "medical",
  fileName: string,
  buffer: Buffer,
  persist = true,
): ParsedDocument {
  const ext = validateUploadMeta(fileName, buffer.length);
  const savedRelPath = persist ? saveOriginalUpload(kind, fileName, buffer) : null;

  if (ext === ".txt" || ext === ".md") {
    const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
    const decoded = utf8.includes("\uFFFD") ? new TextDecoder("gb18030", { fatal: false }).decode(buffer) : utf8;
    const text = decoded.replace(/^\uFEFF/, "").trim();
    const pages = text.split("\f").length;
    return {
      text,
      hasTextLayer: text.length > 0,
      pageCount: Math.max(1, pages),
      ext,
      savedRelPath,
    };
  }

  if (ext === ".docx") {
    const text = extractDocxText(buffer).trim();
    return {
      text,
      hasTextLayer: text.length >= 10,
      pageCount: 1,
      ext,
      savedRelPath,
    };
  }

  if (ext === ".epub") {
    const epub = extractEpubText(buffer);
    return {
      text: epub.text,
      hasTextLayer: epub.text.length >= 10,
      pageCount: epub.pageCount,
      ext,
      savedRelPath,
    };
  }

  // .pdf
  const pdf = extractPdfText(buffer);
  return {
    text: pdf.text,
    hasTextLayer: pdf.hasTextLayer,
    pageCount: pdf.pageCount,
    ext,
    savedRelPath,
  };
}

const HEADING_PATTERNS: RegExp[] = [
  /^#{1,4}\s+(.+)$/, // Markdown 标题
  /^(【[^】]{1,24}】)\s*(.*)$/, // 药品说明书常见栏目：【禁忌】【用法用量】
  /^(第[一二三四五六七八九十百千万零〇0-9]+[卷部编册]\s*[^\n]{0,20}\s+第[一二三四五六七八九十百千万零〇0-9]+[章节回篇]\s*[^\n]{0,30})$/,
  /^(第[一二三四五六七八九十百千万零〇0-9]+[章节回篇卷条款部讲]\s*[^\n]{0,36})$/,
  /^([一二三四五六七八九十]+[、.．]\s*[^\n]{1,30})$/,
];

function detectHeading(line: string): { title: string; rest: string } | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 60) return null;
  for (const pat of HEADING_PATTERNS) {
    const m = trimmed.match(pat);
    if (m) {
      return { title: m[1].trim(), rest: (m[2] ?? "").trim() };
    }
  }
  return null;
}

/**
 * F03 章节 + 长度双策略切分：
 * - 按换页符 `\f` 追踪页码（从 1 开始）；
 * - 按标题行更新 `sectionPath`；
 * - 单段超长（> 320 字）按句号/分号/换行再细分，保证问答页摘录精炼可读。
 */
export function chunkDocumentText(rawText: string, maxLen = 320): ParsedChunk[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const pages = normalized.split("\f");
  const chunks: ParsedChunk[] = [];
  let currentSection = "正文";
  let chunkIndex = 0;

  const pushChunk = (section: string, pageNo: number, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (clean.length <= maxLen) {
      chunks.push({ chunkIndex: chunkIndex++, sectionPath: section, pageNo, content: clean });
      return;
    }
    // 按句子边界切分
    const sentences = clean.split(/(?<=[。！？；\n])/);
    let buf = "";
    for (const s of sentences) {
      if (buf.length + s.length > maxLen && buf.trim()) {
        chunks.push({ chunkIndex: chunkIndex++, sectionPath: section, pageNo, content: buf.trim() });
        buf = s;
      } else {
        buf += s;
      }
    }
    if (buf.trim()) {
      chunks.push({ chunkIndex: chunkIndex++, sectionPath: section, pageNo, content: buf.trim() });
    }
  };

  pages.forEach((pageContent, pIdx) => {
    const pageNo = pIdx + 1;
    const lines = pageContent.split("\n");
    let buffer: string[] = [];

    const flush = () => {
      if (buffer.length > 0) {
        pushChunk(currentSection, pageNo, buffer.join("\n"));
        buffer = [];
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        flush();
        continue;
      }
      const heading = detectHeading(line);
      if (heading) {
        flush();
        currentSection = heading.title;
        if (heading.rest) buffer.push(heading.rest);
      } else {
        buffer.push(line);
      }
    }
    flush();
  });

  return chunks;
}
