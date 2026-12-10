import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { EvidenceLevel, MedicalDocItem, MedicalDocType } from "@csw/shared";
import { HttpError } from "../../infra/http";
import { MAX_UPLOAD_BYTES } from "../../infra/parse/doc-parser";
import { createMedicalDoc, reviewMedicalDoc } from "./knowledge.repo";

export type PublicBookSource = "tcm" | "europepmc" | "gutenberg";

export interface PublicBookCandidate {
  id: string;
  title: string;
  authors: string[];
  languages: string[];
  downloadCount: number;
  epubUrl: string | null;
  textUrl: string | null;
  abstractText?: string;
  source: "公版简体中医典籍（701部）" | "Europe PMC 开放医学文献" | "Project Gutenberg";
}

interface TcmCatalogEntry {
  path: string;
  title: string;
}

const ALLOWED_PUBLIC_HOSTS = new Set([
  "www.gutenberg.org",
  "gutenberg.org",
  "raw.githubusercontent.com",
]);

let cachedTcmCatalog: TcmCatalogEntry[] | null = null;

function loadTcmCatalog(): TcmCatalogEntry[] {
  if (cachedTcmCatalog) return cachedTcmCatalog;
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(resolve(dir, "tcm-public-catalog.json"), "utf8").replace(/^\uFEFF/, "");
    cachedTcmCatalog = JSON.parse(raw) as TcmCatalogEntry[];
  } catch {
    cachedTcmCatalog = [];
  }
  return cachedTcmCatalog;
}

/** 常用书名简繁映射，解决 Project Gutenberg 中文书目多以繁体收录的问题 */
const S2T_MAP: Record<string, string> = {
  红: "紅",
  楼: "樓",
  梦: "夢",
  国: "國",
  义: "義",
  记: "記",
  游: "遊",
  浒: "滸",
  传: "傳",
  经: "經",
  内: "內",
  黄: "黃",
  医: "醫",
  药: "藥",
  伤: "傷",
  论: "論",
  纲: "綱",
  杂: "雜",
  养: "養",
  饮: "飲",
  营: "營",
  诗: "詩",
  词: "詞",
  书: "書",
  学: "學",
  术: "術",
  脉: "脈",
  证: "證",
  剂: "劑",
  针: "針",
  导: "導",
  灵: "靈",
  枢: "樞",
  问: "問",
  难: "難",
  匮: "匱",
  温: "溫",
  条: "條",
  备: "備",
  录: "錄",
  补: "補",
  遗: "遺",
  疗: "療",
  诊: "診",
  断: "斷",
  脏: "臟",
  气: "氣",
  阴: "陰",
  阳: "陽",
  虚: "虛",
  实: "實",
  热: "熱",
  湿: "濕",
  风: "風",
  诸: "諸",
  类: "類",
  总: "總",
  汇: "彙",
  编: "編",
  评: "評",
  释: "釋",
  选: "選",
  详: "詳",
  说: "說",
  话: "話",
  镜: "鏡",
  缘: "緣",
  斋: "齋",
  志: "誌",
  异: "異",
  东: "東",
  孙: "孫",
  艺: "藝",
  禅: "禪",
  庄: "莊",
  礼: "禮",
  乐: "樂",
  战: "戰",
};

function toTraditionalHint(text: string): string {
  let out = "";
  for (const ch of text) out += S2T_MAP[ch] ?? ch;
  return out;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function assertAllowedPublicUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpError(400, "无效的公版电子书地址", "invalid_url");
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || !ALLOWED_PUBLIC_HOSTS.has(host)) {
    throw new HttpError(400, "仅允许从合法公版书源导入", "disallowed_host");
  }
  if (host === "raw.githubusercontent.com" && !parsed.pathname.startsWith("/xiaopangxia/TCM-Ancient-Books/")) {
    throw new HttpError(400, "仅允许从已验证的公版中医典籍仓库导入", "disallowed_repo");
  }
  return parsed;
}

/** 书源 1：701 部公版简体中文中医/本草/食疗/养生典籍（本地索引毫秒检索，零限流） */
function searchTcmPublicBooks(query: string): PublicBookCandidate[] {
  const q = query.trim().toLowerCase();
  const catalog = loadTcmCatalog();
  const matched = q
    ? catalog.filter((item) => item.title.toLowerCase().includes(q) || item.path.toLowerCase().includes(q))
    : catalog.slice(0, 30);

  return matched.slice(0, 30).map((item) => ({
    id: `tcm:${item.path}`,
    title: `《${item.title}》（公版简体全文）`,
    authors: ["中医公版古籍"],
    languages: ["zh-Hans"],
    downloadCount: 0,
    epubUrl: null,
    textUrl: `https://raw.githubusercontent.com/xiaopangxia/TCM-Ancient-Books/master/${encodeURIComponent(item.path)}`,
    source: "公版简体中医典籍（701部）",
  }));
}

/** 书源 2：Europe PMC 官方免费开放获取现代医学/营养学文献 */
async function searchEuropePmc(query: string): Promise<PublicBookCandidate[]> {
  const q = query.trim();
  if (!q) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(q)}&format=json&resultType=core&pageSize=12`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "CustomerservicesWorkbatch/1.0" },
    });
    if (!res.ok) {
      throw new HttpError(502, `Europe PMC 开放文献服务异常（HTTP ${res.status}）`, "upstream_error");
    }
    const data = (await res.json()) as {
      resultList?: {
        result?: Array<{
          id?: string;
          pmid?: string;
          title?: string;
          authorString?: string;
          journalTitle?: string;
          pubYear?: string;
          abstractText?: string;
          isOpenAccess?: string;
        }>;
      };
    };
    const rows = data.resultList?.result ?? [];
    return rows
      .filter((r) => r.title)
      .map((r, idx) => {
        const cleanTitle = (r.title ?? "").replace(/<[^>]+>/g, "").trim();
        const cleanAbs = (r.abstractText ?? "").replace(/<[^>]+>/g, "").trim();
        const meta = [
          `标题：${cleanTitle}`,
          r.authorString ? `作者：${r.authorString}` : "",
          r.journalTitle ? `期刊：${r.journalTitle}（${r.pubYear ?? ""}）` : "",
          r.pmid ? `PMID：${r.pmid}` : "",
          `来源：Europe PMC 开放获取医学文献`,
        ]
          .filter(Boolean)
          .join("\n");
        const fullText = cleanAbs ? `# 文献信息\n${meta}\n\n# 研究摘要\n${cleanAbs}` : `# 文献信息\n${meta}`;

        return {
          id: `epmc:${r.pmid || r.id || idx}`,
          title: cleanTitle,
          authors: r.authorString ? [r.authorString.slice(0, 80)] : [],
          languages: ["en"],
          downloadCount: 0,
          epubUrl: null,
          textUrl: null,
          abstractText: fullText,
          source: "Europe PMC 开放医学文献" as const,
        };
      });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(
      502,
      `连接 Europe PMC 失败（${err instanceof Error ? err.message : "网络超时"}）`,
      "upstream_error",
    );
  } finally {
    clearTimeout(timer);
  }
}

/** 书源 3：Project Gutenberg 官方原生 OPDS 目录（全球公版 EPUB） */
async function queryGutenbergOpds(query: string): Promise<PublicBookCandidate[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const url = `https://www.gutenberg.org/ebooks/search.opds/?query=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/atom+xml,application/xml,text/xml",
        "User-Agent": "Mozilla/5.0 (compatible; CustomerservicesWorkbatch/1.0)",
      },
    });
    if (!res.ok) {
      throw new HttpError(502, `公版书库检索服务返回异常（HTTP ${res.status}）`, "upstream_error");
    }
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
    const results: PublicBookCandidate[] = [];

    for (const entry of entries) {
      const idText = entry.match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim() ?? "";
      const idMatch = idText.match(/\/ebooks\/(\d+)\.opds$/);
      if (!idMatch) continue;

      const id = Number(idMatch[1]);
      const rawTitle = decodeXml(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.trim() ?? `公版图书 #${id}`);
      const authorText = decodeXml(entry.match(/<content[^>]*>([\s\S]*?)<\/content>/)?.[1]?.trim() ?? "");
      const langMatch = rawTitle.match(/\((Chinese|English|French|German|Japanese)\)\s*$/i);
      const langCode = langMatch
        ? langMatch[1].toLowerCase() === "chinese"
          ? "zh"
          : langMatch[1].slice(0, 2).toLowerCase()
        : /[\u4e00-\u9fa5]/.test(rawTitle)
          ? "zh"
          : "en";

      results.push({
        id: `pg:${id}`,
        title: rawTitle,
        authors: authorText ? [authorText] : [],
        languages: [langCode],
        downloadCount: 0,
        epubUrl: `https://www.gutenberg.org/ebooks/${id}.epub3.images`,
        textUrl: `https://www.gutenberg.org/ebooks/${id}.txt.utf-8`,
        source: "Project Gutenberg",
      });
    }

    return results.slice(0, 20);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(
      502,
      `连接公版书库失败（${err instanceof Error ? err.message : "网络超时"}），请检查网络或直接上传本地 EPUB 文件`,
      "upstream_error",
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function searchPublicDomainBooks(
  query: string,
  lang?: string,
  source: PublicBookSource = "tcm",
): Promise<PublicBookCandidate[]> {
  if (source === "tcm") {
    return searchTcmPublicBooks(query);
  }
  if (source === "europepmc") {
    return searchEuropePmc(query);
  }

  const q = query.trim();
  if (!q) return [];
  let items = await queryGutenbergOpds(q);
  if (items.length === 0) {
    const trad = toTraditionalHint(q);
    if (trad !== q) items = await queryGutenbergOpds(trad);
  }
  if (lang && lang !== "all") {
    const filtered = items.filter((b) => b.languages.includes(lang));
    if (filtered.length > 0) return filtered;
  }
  return items;
}

/**
 * 从合法公版书源下载 EPUB/TXT 或直接收藏开放获取文献摘要，解析入库并可选自动审核上架。
 */
export async function importPublicDomainBook(input: {
  title: string;
  downloadUrl?: string;
  rawText?: string;
  docType: MedicalDocType;
  evidenceLevel: EvidenceLevel;
  version?: string;
  autoPublish?: boolean;
  operatorId: string;
}): Promise<{ item: MedicalDocItem; chunkCount: number }> {
  let created: MedicalDocItem;

  if (input.rawText?.trim() && !input.downloadUrl) {
    created = createMedicalDoc({
      docName: input.title.trim(),
      docType: input.docType,
      evidenceLevel: input.evidenceLevel,
      version: input.version?.trim() || "开放文献",
      rawText: input.rawText.trim(),
    });
  } else {
    if (!input.downloadUrl) {
      throw new HttpError(400, "缺少电子书下载地址或正文内容", "missing_source");
    }
    const url = assertAllowedPublicUrl(input.downloadUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    let buf: Buffer;
    try {
      const res = await fetch(url.toString(), {
        signal: controller.signal,
        redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; CustomerservicesWorkbatch/1.0)" },
      });
      if (!res.ok) {
        throw new HttpError(502, `下载公版电子书失败（HTTP ${res.status}）`, "download_failed");
      }
      const arr = await res.arrayBuffer();
      if (arr.byteLength <= 0) {
        throw new HttpError(502, "下载到的电子书文件内容为空", "empty_file");
      }
      if (arr.byteLength > MAX_UPLOAD_BYTES) {
        throw new HttpError(400, "该电子书超过 20 MB 限制，请手动下载后裁剪导入", "file_too_large");
      }
      buf = Buffer.from(arr);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(
        502,
        `下载公版电子书失败（${err instanceof Error ? err.message : "网络超时"}）`,
        "download_failed",
      );
    } finally {
      clearTimeout(timer);
    }

    const isEpub =
      url.pathname.toLowerCase().includes("epub") || (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b);
    const safeBase = input.title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "_").slice(0, 40) || "public_book";
    const fileName = `${safeBase}${isEpub ? ".epub" : ".txt"}`;

    created = createMedicalDoc({
      docName: input.title.trim(),
      docType: input.docType,
      evidenceLevel: input.evidenceLevel,
      version: input.version?.trim() || (isEpub ? "公版 EPUB" : "公版简体全文"),
      fileName,
      fileBase64: buf.toString("base64"),
    });
  }

  if (input.autoPublish && created.rawText.trim()) {
    const reviewed = reviewMedicalDoc(created.docNo, "approve", "公版书库在线导入自动上架", input.operatorId);
    return { item: reviewed.item, chunkCount: reviewed.chunks.length };
  }

  return { item: created, chunkCount: created.chunkCount };
}
