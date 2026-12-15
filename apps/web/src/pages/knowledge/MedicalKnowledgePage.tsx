import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  App,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Form,
  Input,
  List,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  AppstoreOutlined,
  ArrowLeftOutlined,
  BookOutlined,
  CheckCircleOutlined,
  CloudDownloadOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  FilePdfOutlined,
  FileTextOutlined,
  LeftOutlined,
  MenuOutlined,
  PlusOutlined,
  ReadOutlined,
  RightOutlined,
  SearchOutlined,
  StopOutlined,
  UnorderedListOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import {
  DOC_REVIEW_STATUS_LABEL,
  DOC_REVIEW_STATUSES,
  EVIDENCE_LEVELS,
  MEDICAL_DOC_TYPES,
  type DocChunkItem,
  type DocReviewStatus,
  type DocSearchHit,
  type EvidenceLevel,
  type MedicalDocItem,
  type MedicalDocType,
} from "@csw/shared";
import { api, ApiError, type PublicBookCandidate, type PublicBookSource } from "@/features/api/client";
import { useAuth } from "@/features/auth/AuthContext";

const STATUS_COLOR: Record<DocReviewStatus, string> = {
  published: "success",
  pending: "warning",
  rejected: "error",
  disabled: "default",
};

const SERIF_FONT = '"Songti SC", "STSong", "Noto Serif SC", "SimSun", Georgia, serif';

const SHELF_META: Record<MedicalDocType, { code: string; subtitle: string }> = {
  医学书籍: { code: "A架", subtitle: "中医经典 · 基础理论与本草典籍" },
  专业文献: { code: "B架", subtitle: "国家药典 · 膳食指南与营养标准" },
  疾病知识: { code: "C架", subtitle: "慢病防治 · 临床营养与饮食管理" },
  药品说明书: { code: "D架", subtitle: "法规标准 · 保健食品功能与标签规范" },
  培训材料: { code: "E架", subtitle: "专业进修 · 营养与健康管理课程" },
  科普资料: { code: "F架", subtitle: "健康科普 · 科学养生读本" },
};

interface BookBinding {
  cover: string;
  edgeShadow: string;
  text: string;
  rule: string;
  isClassicPaper?: boolean;
}

const REAL_BOOK_BINDINGS: BookBinding[] = [
  { cover: "#efe7d6", edgeShadow: "rgba(110, 88, 58, 0.28)", text: "#2b241c", rule: "#b7a68a", isClassicPaper: true },
  { cover: "#2b3a4a", edgeShadow: "rgba(12, 18, 26, 0.45)", text: "#ede5d5", rule: "#8c7a5b" },
  { cover: "#2e4439", edgeShadow: "rgba(12, 24, 18, 0.45)", text: "#ece5d6", rule: "#8c8265" },
  { cover: "#733b34", edgeShadow: "rgba(45, 16, 12, 0.45)", text: "#f2eadc", rule: "#c4a77d" },
  { cover: "#5a5248", edgeShadow: "rgba(28, 24, 20, 0.42)", text: "#f1ebdf", rule: "#a89d8a" },
  { cover: "#3c4f5e", edgeShadow: "rgba(18, 26, 34, 0.42)", text: "#eceef0", rule: "#8c9aa6" },
  { cover: "#e4dfd4", edgeShadow: "rgba(95, 86, 72, 0.28)", text: "#2f2c27", rule: "#b0a798", isClassicPaper: true },
  { cover: "#4d382b", edgeShadow: "rgba(28, 18, 12, 0.48)", text: "#f0e6d2", rule: "#b5966a" },
];

type ReaderThemeKey = "parchment" | "white" | "green" | "night";
const READER_THEMES: Record<
  ReaderThemeKey,
  { label: string; shellBg: string; pageBg: string; text: string; muted: string; border: string; barBg: string }
> = {
  parchment: {
    label: "羊皮纸",
    shellBg: "#ebe4d6",
    pageBg: "#f9f5eb",
    text: "#2c241b",
    muted: "#877660",
    border: "#ddd2be",
    barBg: "#f3ede0",
  },
  white: {
    label: "素白",
    shellBg: "#f1f3f5",
    pageBg: "#ffffff",
    text: "#1f2329",
    muted: "#7c8594",
    border: "#e5e7eb",
    barBg: "#fafafa",
  },
  green: {
    label: "护眼绿",
    shellBg: "#dce7dc",
    pageBg: "#edf4ed",
    text: "#223326",
    muted: "#647c6a",
    border: "#c8d9c8",
    barBg: "#e3eee3",
  },
  night: {
    label: "夜间",
    shellBg: "#141619",
    pageBg: "#1e2228",
    text: "#d6dbe2",
    muted: "#8891a0",
    border: "#303640",
    barBg: "#191c21",
  },
};

interface ReaderPage {
  pageIndex: number;
  title: string;
  isChapterStart: boolean;
  paragraphs: string[];
  sourcePageNo: number | null;
}

/** 常用繁体→简体高频对照表（供阅读器「繁→简」一键切换） */
const T2S_PAIRS =
  "這这個个們们為为與与說说話话來来時时過过還还進进開开關关門门問问聞闻見见覺觉觀观書书畫画語语詩诗詞词經经紀纪紅红綠绿藍蓝黃黄樓楼夢梦國国愛爱樂乐學学醫医藥药養养飲饮食食氣气陰阴陽阳虛虚實实熱热濕湿風风傷伤論论證证脈脉臟脏療疗診诊斷断補补劑剂針针灸灸靈灵樞枢難难匱匮溫温條条備备錄录遺遗總总彙汇編编評评釋释選选詳详鏡镜緣缘齋斋誌志異异東东孫孙藝艺禪禅莊庄禮礼戰战義义記记遊游滸浒傳传萬万億亿無无從从當当應应該该讓让給给對对於于將将後后裡里裏里點点頭头臉脸體体聲声聽听寫写讀读認认識识記记處处邊边遠远近近動动靜静變变機机會会發发現现實实際际經经歷历難难題题問问結结構构統统計计數数據据質质檢检審审閱阅專专業业資资訊讯報报導导網网頁页電电腦脑軟软體体硬硬體体設设計计開开發发測测試试運运營营管管理理服服務务客客戶户諮咨詢询產产品品推推薦荐買买賣卖價价格格優优惠惠訂订单单物物流流售售後后退退貨货換换貨货評评价价滿满意意感感謝谢請请幫帮助助支支持持聯联系系電电话话號号码码地地址址銀银行行帳帐戶户密密碼码登登錄录註注册册帳账号号權权限限設设置置系系統统版版本本更更新新下下載载上上傳传保保存存刪删除除編编辑辑查查詢询搜搜索索篩筛选选排排序序導导出出導导入入備备份份恢恢復复";

const T2S_MAP: Record<string, string> = {};
for (let i = 0; i + 1 < T2S_PAIRS.length; i += 2) {
  if (T2S_PAIRS[i] !== T2S_PAIRS[i + 1]) T2S_MAP[T2S_PAIRS[i]] = T2S_PAIRS[i + 1];
}

function convertToSimplified(text: string): string {
  let out = "";
  for (const ch of text) out += T2S_MAP[ch] ?? ch;
  return out;
}

const READER_HEADING_RE: RegExp[] = [
  /^#{1,4}\s+(.+)$/,
  /^(【[^】]{1,24}】)\s*$/,
  /^(第[一二三四五六七八九十百千万零〇0-9]+[卷部编册]\s*[^\n]{0,20}\s+第[一二三四五六七八九十百千万零〇0-9]+[章节回篇]\s*[^\n]{0,30})$/,
  /^(第[一二三四五六七八九十百千万零〇0-9]+[章节回篇卷条款部讲]\s*[^\n]{0,36})$/,
  /^(卷[一二三四五六七八九十百零〇0-9]+\s*[^\n]{0,24})$/,
];

function matchReaderHeading(line: string): string | null {
  const t = line.trim();
  if (!t || t.length > 60) return null;
  for (const re of READER_HEADING_RE) {
    const m = t.match(re);
    if (m) return m[1].trim();
  }
  return null;
}

interface TocChapterItem {
  title: string;
  startPageIndex: number;
  pageCount: number;
}

/**
 * 按当前字号与单/双页模式计算一屏不滚动的精确排版预算，
 * 使每一页书纸刚好铺满视口、无需上下滑动即可流畅翻页。
 */
function calcPageBudget(fontSize: number, spreadMode: "single" | "spread"): {
  charsPerLine: number;
  maxLines: number;
} {
  // 18px 双页下，单页宽度约 580px（每行约 29 字），可视正文高约 560px（行高 ~33px，约 15.5 行）
  const baseWidthPx = spreadMode === "spread" ? 560 : 880;
  const charsPerLine = Math.max(16, Math.floor(baseWidthPx / (fontSize * 1.05)));
  const lineHeightPx = fontSize * 1.85;
  const maxLines = Math.max(9, Math.floor(530 / lineHeightPx));
  return { charsPerLine, maxLines };
}

/** 将过长单段按句号/问号/感叹号拆成若干自然段，避免单段撑破一页 */
function splitLongParagraph(p: string, maxChars: number): string[] {
  if (p.length <= maxChars) return [p];
  const sentences = p.split(/(?<=[。！？；…”」])/);
  const out: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if (buf.length + s.length > maxChars && buf.trim()) {
      out.push(buf.trim());
      buf = s;
    } else {
      buf += s;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out.length > 0 ? out : [p];
}

/** 将章节切片或原始正文整理成电子书书页（按视口行数精准分页，无需滚动；每章仅首页显示大标题） */
function buildBookPages(
  doc: MedicalDocItem | null,
  chunks: DocChunkItem[],
  fontSize = 18,
  spreadMode: "single" | "spread" = "spread",
): ReaderPage[] {
  if (!doc) return [];

  const { charsPerLine, maxLines } = calcPageBudget(fontSize, spreadMode);
  const maxSingleParaChars = Math.max(140, Math.floor(charsPerLine * (maxLines - 2) * 0.7));

  const paginateSections = (
    sections: Array<{ title: string; paragraphs: string[]; sourcePageNo: number | null }>,
  ): ReaderPage[] => {
    const pages: ReaderPage[] = [];
    for (const sec of sections) {
      let curParas: string[] = [];
      let isChapterStart = true;
      // 章节首页要给大标题预留约 2.2 行空间
      let usedLines = 2.2;

      const normalizedParas: string[] = [];
      for (const rawP of sec.paragraphs) {
        normalizedParas.push(...splitLongParagraph(rawP, maxSingleParaChars));
      }

      for (const p of normalizedParas) {
        const pLines = Math.ceil((p.length + 2) / charsPerLine) + 0.42;
        if (curParas.length > 0 && usedLines + pLines > maxLines) {
          pages.push({
            pageIndex: pages.length,
            title: sec.title,
            isChapterStart,
            paragraphs: curParas,
            sourcePageNo: sec.sourcePageNo,
          });
          curParas = [];
          isChapterStart = false;
          usedLines = 0;
        }
        curParas.push(p);
        usedLines += pLines;
      }
      if (curParas.length > 0) {
        pages.push({
          pageIndex: pages.length,
          title: sec.title,
          isChapterStart,
          paragraphs: curParas,
          sourcePageNo: sec.sourcePageNo,
        });
      }
    }
    return pages;
  };

  if (chunks.length > 0) {
    const grouped: Array<{ title: string; paragraphs: string[]; sourcePageNo: number | null }> = [];
    for (const ch of chunks) {
      const prev = grouped[grouped.length - 1];
      const paras = ch.content
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (prev && prev.title === ch.sectionPath) {
        prev.paragraphs.push(...paras);
      } else {
        grouped.push({ title: ch.sectionPath, paragraphs: paras, sourcePageNo: ch.pageNo });
      }
    }
    return paginateSections(grouped);
  }

  const raw = doc.rawText.replace(/\r\n/g, "\n").trim();
  if (!raw) return [];

  // 未审核书籍（chunks=0）也按章节标题自动拆分，避免整本长篇合并成同一个标题
  const rawPages = raw.split("\f").filter((s) => s.trim());
  const sections: Array<{ title: string; paragraphs: string[]; sourcePageNo: number | null }> = [];
  let currentTitle = doc.docName;
  let currentParas: string[] = [];
  let currentSourcePage: number | null = 1;

  const flushSection = () => {
    if (currentParas.length > 0) {
      sections.push({ title: currentTitle, paragraphs: currentParas, sourcePageNo: currentSourcePage });
      currentParas = [];
    }
  };

  rawPages.forEach((rawPage, pIdx) => {
    const lines = rawPage.split("\n");
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || /^[-=—_*]{4,}$/.test(line)) continue;
      const heading = matchReaderHeading(line);
      if (heading) {
        flushSection();
        currentTitle = heading;
        currentSourcePage = pIdx + 1;
      } else {
        currentParas.push(line);
      }
    }
    if (rawPages.length > 1) {
      flushSection();
      currentTitle = `第 ${pIdx + 2} 节`;
      currentSourcePage = pIdx + 2;
    }
  });
  flushSection();

  return paginateSections(sections);
}

/** 从书页列表提取去重后的章节目录（同一章节跨多页只显示一条目录项） */
function buildTocChapters(pages: ReaderPage[]): TocChapterItem[] {
  const chapters: TocChapterItem[] = [];
  for (const p of pages) {
    const prev = chapters[chapters.length - 1];
    if (prev && prev.title === p.title) {
      prev.pageCount += 1;
    } else {
      chapters.push({ title: p.title, startPageIndex: p.pageIndex, pageCount: 1 });
    }
  }
  return chapters;
}

function evidenceBadgeColor(level: EvidenceLevel): string {
  if (level.startsWith("高")) return "green";
  if (level.startsWith("中")) return "blue";
  return "orange";
}

type StudyState = "unread" | "reading" | "done";
const STUDY_STORAGE_KEY = "csw_medical_library_study_v1";
const PROGRESS_STORAGE_KEY = "csw_medical_library_progress_v1";

interface SavedBookProgress {
  pageIdx: number;
  chapterTitle: string;
  totalPages: number;
  updatedAt: string;
}

function loadStudyMap(): Record<string, StudyState> {
  try {
    const raw = localStorage.getItem(STUDY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, StudyState>) : {};
  } catch {
    return {};
  }
}

function loadProgressMap(): Record<string, SavedBookProgress> {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, SavedBookProgress>) : {};
  } catch {
    return {};
  }
}

function saveBookProgress(docNo: string, progress: SavedBookProgress) {
  try {
    const map = loadProgressMap();
    map[docNo] = progress;
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

interface MedicalDocFormValues {
  docName: string;
  docType: MedicalDocType;
  evidenceLevel: EvidenceLevel;
  version?: string;
  rawText?: string;
}

function bookVisualSeed(docNo: string): number {
  let h = 0;
  for (let i = 0; i < docNo.length; i += 1) {
    h = (h * 31 + docNo.charCodeAt(i)) >>> 0;
  }
  return h;
}

export default function MedicalKnowledgePage() {
  const { message } = App.useApp();
  const { agent } = useAuth();
  const isManager = agent?.role === "manager";

  const [docs, setDocs] = useState<MedicalDocItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState<"bookshelf" | "cards" | "table">("bookshelf");
  const [studyMap, setStudyMap] = useState<Record<string, StudyState>>(() => loadStudyMap());

  // 馆藏筛选
  const [shelfType, setShelfType] = useState<string>("all");
  const [evidenceFilter, setEvidenceFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchInput, setSearchInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [snippetHits, setSnippetHits] = useState<DocSearchHit[]>([]);
  const [searchingSnippets, setSearchingSnippets] = useState(false);

  // 沉浸式电子书阅读器状态
  const [readerOpen, setReaderOpen] = useState(false);
  const [readerDoc, setReaderDoc] = useState<MedicalDocItem | null>(null);
  const [readerChunks, setReaderChunks] = useState<DocChunkItem[]>([]);
  const [readerLoading, setReaderLoading] = useState(false);
  const [pageIdx, setPageIdx] = useState(0);
  const [spreadMode, setSpreadMode] = useState<"single" | "spread">("spread");
  const [readerTheme, setReaderTheme] = useState<ReaderThemeKey>("parchment");
  const [fontSize, setFontSize] = useState(18);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocKeyword, setTocKeyword] = useState("");
  const [pdfMode, setPdfMode] = useState(false);
  const [simplifyMode, setSimplifyMode] = useState(false);

  // 手势滑动与触控板横向翻页状态
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const wheelLockRef = useRef(0);

  // 新书入馆 / 编辑弹窗
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<MedicalDocItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadFile, setUploadFile] = useState<{ name: string; base64: string } | null>(null);
  const [form] = Form.useForm<MedicalDocFormValues>();

  // 驳回弹窗
  const [rejectTarget, setRejectTarget] = useState<MedicalDocItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // 公版书库在线找书入架弹窗（701部简体中医典籍 + Europe PMC 开放文献 + Gutenberg EPUB）
  const [pubOpen, setPubOpen] = useState(false);
  const [pubSource, setPubSource] = useState<PublicBookSource>("tcm");
  const [pubQuery, setPubQuery] = useState("");
  const [pubLang, setPubLang] = useState("zh");
  const [pubSearching, setPubSearching] = useState(false);
  const [pubItems, setPubItems] = useState<PublicBookCandidate[]>([]);
  const [pubShelfType, setPubShelfType] = useState<MedicalDocType>("医学书籍");
  const [pubAutoPublish, setPubAutoPublish] = useState(true);
  const [pubImportingId, setPubImportingId] = useState<string | null>(null);

  const bookPages = useMemo(
    () => buildBookPages(readerDoc, readerChunks, fontSize, spreadMode),
    [readerDoc, readerChunks, fontSize, spreadMode],
  );
  const tocChapters = useMemo(() => buildTocChapters(bookPages), [bookPages]);
  const filteredTocChapters = useMemo(() => {
    const kw = tocKeyword.trim().toLowerCase();
    if (!kw) return tocChapters;
    return tocChapters.filter((c) => c.title.toLowerCase().includes(kw));
  }, [tocChapters, tocKeyword]);
  const pageStep = spreadMode === "spread" ? 2 : 1;
  const hasPdfAttachment = Boolean(readerDoc?.sourceFile?.toLowerCase().endsWith(".pdf"));

  // 自动持久化当前阅读页码，下次打开自动续读上次位置
  useEffect(() => {
    if (!readerOpen || !readerDoc || readerLoading || bookPages.length === 0) return;
    const curPage = bookPages[pageIdx];
    saveBookProgress(readerDoc.docNo, {
      pageIdx,
      chapterTitle: curPage?.title ?? readerDoc.docName,
      totalPages: bookPages.length,
      updatedAt: new Date().toISOString(),
    });
  }, [readerOpen, readerDoc, readerLoading, pageIdx, bookPages]);

  const setBookStudyState = (docNo: string, state: StudyState) => {
    setStudyMap((prev) => {
      const next = { ...prev, [docNo]: state };
      try {
        localStorage.setItem(STUDY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    message.success(state === "done" ? "已标记为「已学完」" : state === "reading" ? "已标记为「在读」" : "已重置为未读");
  };

  const loadDocs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listMedicalDocs({
        keyword: activeQuery || undefined,
        docType: shelfType,
        evidenceLevel: evidenceFilter,
        status: statusFilter,
      });
      setDocs(res.items);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载医药馆藏失败");
    } finally {
      setLoading(false);
    }
  }, [activeQuery, shelfType, evidenceFilter, statusFilter, message]);

  useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  const goPrevPage = useCallback(() => {
    setPageIdx((p) => Math.max(0, p - pageStep));
  }, [pageStep]);

  const goNextPage = useCallback(() => {
    setPageIdx((p) => {
      const maxStart = Math.max(0, bookPages.length - pageStep);
      return Math.min(maxStart, p + pageStep);
    });
  }, [bookPages.length, pageStep]);

  // 支持键盘左右方向键翻页
  useEffect(() => {
    if (!readerOpen || pdfMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") goPrevPage();
      else if (e.key === "ArrowRight") goNextPage();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [readerOpen, pdfMode, goPrevPage, goNextPage]);

  const handleBookPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    swipeStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleBookPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) goNextPage(); // 向左滑动 -> 下一页
      else goPrevPage(); // 向右滑动 -> 上一页
    }
  };

  const handleBookWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaX) > 25 && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const now = Date.now();
      if (now - wheelLockRef.current < 320) return;
      wheelLockRef.current = now;
      if (e.deltaX > 0) goNextPage();
      else goPrevPage();
    }
  };

  const runLibrarySearch = async (raw: string) => {
    const q = raw.trim();
    setActiveQuery(q);
    if (!q) {
      setSnippetHits([]);
      return;
    }
    setSearchingSnippets(true);
    try {
      const res = await api.searchDocs({
        q,
        kind: "medical",
        docType: shelfType === "all" ? undefined : shelfType,
        limit: 8,
      });
      setSnippetHits(res.items);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "馆藏全文检索失败");
    } finally {
      setSearchingSnippets(false);
    }
  };

  const openReader = async (docOrNo: MedicalDocItem | string, highlightSection?: string) => {
    const docNo = typeof docOrNo === "string" ? docOrNo : docOrNo.docNo;
    const presetDoc = typeof docOrNo === "string" ? docs.find((d) => d.docNo === docNo) ?? null : docOrNo;

    setReaderOpen(true);
    setReaderDoc(presetDoc);
    setReaderChunks([]);
    setPageIdx(0);
    setTocKeyword("");
    setPdfMode(false);
    setReaderLoading(true);

    try {
      const res = await api.getMedicalDoc(docNo);
      setReaderDoc(res.item);
      setReaderChunks(res.chunks);
      const pages = buildBookPages(res.item, res.chunks, fontSize, spreadMode);
      if (highlightSection) {
        const foundIdx = pages.findIndex((p) => p.title === highlightSection);
        if (foundIdx >= 0) setPageIdx(foundIdx);
      } else {
        // 自动恢复上次阅读位置
        const saved = loadProgressMap()[res.item.docNo];
        if (saved && saved.pageIdx > 0 && pages.length > 0) {
          const restoredIdx = Math.min(saved.pageIdx, Math.max(0, pages.length - 1));
          setPageIdx(restoredIdx);
          message.info(`已自动定位到上次阅读位置：第 ${restoredIdx + 1} 页`);
        }
      }
      // 首次翻开自动记为「在读」
      if (!studyMap[res.item.docNo] || studyMap[res.item.docNo] === "unread") {
        setStudyMap((prev) => {
          const next = { ...prev, [res.item.docNo]: "reading" as StudyState };
          try {
            localStorage.setItem(STUDY_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        message.warning("该书目已被更新或移除，正在刷新书架...");
        setReaderOpen(false);
        void loadDocs();
      } else {
        message.error(err instanceof Error ? err.message : "打开书籍失败");
        if (!presetDoc) setReaderOpen(false);
      }
    } finally {
      setReaderLoading(false);
    }
  };

  const openCreate = (defaultType?: MedicalDocType) => {
    setEditing(null);
    setUploadFile(null);
    form.resetFields();
    form.setFieldsValue({
      docType: defaultType ?? "医学书籍",
      evidenceLevel:
        defaultType === "药品说明书" || defaultType === "专业文献"
          ? "高（官方说明书/临床指南）"
          : defaultType === "科普资料" || defaultType === "培训材料"
            ? "低（科普/培训材料）"
            : "中（专业文献/教材）",
      version: "v1.0",
    });
    setFormOpen(true);
  };

  const openEdit = (doc: MedicalDocItem) => {
    setEditing(doc);
    setUploadFile(null);
    form.setFieldsValue({
      docName: doc.docName,
      docType: doc.docType,
      evidenceLevel: doc.evidenceLevel,
      version: doc.version,
      rawText: doc.rawText,
    });
    setFormOpen(true);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      message.error("单个文档不能超过 20 MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      setUploadFile({ name: file.name, base64 });
      if (!form.getFieldValue("docName")) {
        form.setFieldValue("docName", file.name.replace(/\.[^.]+$/, ""));
      }
      message.success(`已选择电子书：${file.name}`);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const submitForm = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const payload = {
        ...values,
        fileName: uploadFile?.name,
        fileBase64: uploadFile?.base64,
      };
      if (editing) {
        const { item } = await api.updateMedicalDoc(editing.docNo, payload);
        message.success("馆藏信息已更新（已发布资料变更后需重新审核上架）");
        if (readerDoc?.docNo === item.docNo) {
          void openReader(item);
        }
      } else {
        const { item } = await api.createMedicalDoc(payload);
        if (!item.hasTextLayer) {
          message.warning("已入库，但检测到扫描件无文本层，已标记「需人工录入」（原版 PDF 仍可在阅读器内直接翻阅）");
        } else {
          message.success(`新书 ${item.docNo} 已入库，待管理员审核上架后建立章节索引`);
        }
      }
      setFormOpen(false);
      void loadDocs();
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const runPublicBookSearch = async (rawQ?: string, rawLang?: string, rawSource?: PublicBookSource) => {
    const q = (rawQ ?? pubQuery).trim();
    const lang = rawLang ?? pubLang;
    const source = rawSource ?? pubSource;
    if (!q && source !== "tcm") {
      message.warning("请输入书名或关键词");
      return;
    }
    if (rawQ !== undefined) setPubQuery(rawQ);
    if (rawSource !== undefined) setPubSource(rawSource);
    setPubSearching(true);
    try {
      const res = await api.searchPublicBooks({ q, lang, source });
      setPubItems(res.items);
      if (res.items.length === 0) {
        message.info("未搜到相关书目，可尝试更换关键词或切换书源");
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "检索公版书库失败");
    } finally {
      setPubSearching(false);
    }
  };

  const handleImportPublicBook = async (book: PublicBookCandidate) => {
    const downloadUrl = book.epubUrl || book.textUrl || undefined;
    const rawText = !downloadUrl ? book.abstractText : undefined;
    if (!downloadUrl && !rawText) {
      message.warning("该条目暂无可导入的正文或电子书文件");
      return;
    }
    setPubImportingId(book.id);
    try {
      const res = await api.importPublicBook({
        title: book.title,
        downloadUrl,
        rawText,
        docType: book.source === "Europe PMC 开放医学文献" ? "专业文献" : pubShelfType,
        evidenceLevel:
          book.source === "Europe PMC 开放医学文献" ? "高（官方说明书/临床指南）" : "中（专业文献/教材）",
        version: book.epubUrl ? "公版 EPUB" : book.source === "Europe PMC 开放医学文献" ? "开放文献" : "公版简体全文",
        autoPublish: isManager && pubAutoPublish,
      });
      message.success(
        `《${res.item.docName}》已存入书架（共解析 ${res.chunkCount} 个章节片段），可直接点击书脊阅读！`,
      );
      setPubOpen(false);
      await loadDocs();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "下载导入失败");
    } finally {
      setPubImportingId(null);
    }
  };

  const handleReview = async (doc: MedicalDocItem, action: "approve" | "reject" | "disable", reason?: string) => {
    try {
      const res = await api.reviewMedicalDoc(doc.docNo, action, reason);
      message.success(
        action === "approve"
          ? `已审核上架，切分生成 ${res.chunks.length} 个章节索引`
          : action === "disable"
            ? "已下架并清除索引"
            : "已驳回",
      );
      setRejectTarget(null);
      setRejectReason("");
      void loadDocs();
      if (readerDoc?.docNo === doc.docNo) {
        setReaderDoc(res.item);
        setReaderChunks(res.chunks);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "审核操作失败");
    }
  };

  const stats = useMemo(() => {
    const published = docs.filter((d) => d.reviewStatus === "published").length;
    const learned = docs.filter((d) => studyMap[d.docNo] === "done").length;
    return { total: docs.length, published, learned };
  }, [docs, studyMap]);

  const shelves = useMemo(() => {
    const shelfOrder: MedicalDocType[] = ["医学书籍", "专业文献", "疾病知识", "药品说明书", "培训材料", "科普资料"];
    const typesToShow = shelfType === "all" ? shelfOrder : [shelfType as MedicalDocType];
    return typesToShow
      .map((type) => ({
        type,
        meta: SHELF_META[type],
        books: docs.filter((d) => d.docType === type),
      }))
      .filter((s) => shelfType !== "all" || s.books.length > 0);
  }, [docs, shelfType]);

  const tableColumns: ColumnsType<MedicalDocItem> = [
    {
      title: "索书号",
      dataIndex: "docNo",
      width: 150,
      render: (v: string) => <span style={{ fontFamily: "monospace", fontSize: 12 }}>{v}</span>,
    },
    {
      title: "书名",
      dataIndex: "docName",
      render: (v: string, row) => (
        <Space direction="vertical" size={2}>
          <Typography.Link strong onClick={() => void openReader(row)}>
            {v}
          </Typography.Link>
          {!row.hasTextLayer && (
            <Tag color="red" icon={<ExclamationCircleOutlined />}>
              扫描件 · 需人工录入
            </Tag>
          )}
        </Space>
      ),
    },
    { title: "分类书架", dataIndex: "docType", width: 110, render: (v: string) => <Tag>{v}</Tag> },
    {
      title: "证据等级",
      dataIndex: "evidenceLevel",
      width: 190,
      render: (lv: EvidenceLevel) => <Tag color={evidenceBadgeColor(lv)}>{lv}</Tag>,
    },
    { title: "版本 / 章节", key: "v", width: 110, render: (_, r) => `${r.version} · ${r.chunkCount}节` },
    {
      title: "状态",
      dataIndex: "reviewStatus",
      width: 86,
      render: (s: DocReviewStatus) => <Tag color={STATUS_COLOR[s]}>{DOC_REVIEW_STATUS_LABEL[s]}</Tag>,
    },
    {
      title: "操作",
      key: "op",
      width: 120,
      render: (_, row) => (
        <Space size={6}>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void openReader(row)}>
            阅读
          </Button>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openEdit(row)}>
            编辑
          </Button>
        </Space>
      ),
    },
  ];

  const theme = READER_THEMES[readerTheme];
  const leftPage = bookPages[pageIdx] ?? null;
  const rightPage = spreadMode === "spread" ? (bookPages[pageIdx + 1] ?? null) : null;
  const currentEndPage = Math.min(bookPages.length, pageIdx + (rightPage ? 2 : 1));
  const progressPct = bookPages.length > 0 ? Math.round((currentEndPage / bookPages.length) * 100) : 0;

  const renderSingleBookPage = (page: ReaderPage | null, side: "single" | "left" | "right") => {
    if (!page) {
      return (
        <div
          style={{
            flex: 1,
            background: theme.pageBg,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: theme.muted,
            fontFamily: SERIF_FONT,
            fontSize: 13,
            minHeight: 520,
          }}
        >
          （全书完）
        </div>
      );
    }

    const gutterShadow =
      side === "left"
        ? "inset -18px 0 24px -18px rgba(40, 28, 12, 0.22)"
        : side === "right"
          ? "inset 18px 0 24px -18px rgba(40, 28, 12, 0.22)"
          : "0 8px 30px rgba(0, 0, 0, 0.08)";

    return (
      <div
        style={{
          flex: 1,
          minWidth: 0,
          background: theme.pageBg,
          color: theme.text,
          padding: "28px 44px 22px",
          display: "flex",
          flexDirection: "column",
          height: "100%",
          boxShadow: gutterShadow,
          borderRight: side === "left" ? `1px solid ${theme.border}` : "none",
        }}
      >
        {/* 书页页眉 */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: 11,
            color: theme.muted,
            borderBottom: `1px solid ${theme.border}`,
            paddingBottom: 8,
            marginBottom: 22,
            fontFamily: SERIF_FONT,
          }}
        >
          <span>{simplifyMode && readerDoc ? convertToSimplified(readerDoc.docName) : readerDoc?.docName}</span>
          <span>{simplifyMode ? convertToSimplified(page.title) : page.title}</span>
        </div>

        {/* 章节标题与正文（仅章节首屏显示大标题，续页直接接续正文，无需上下滚动） */}
        <div style={{ flex: 1, overflowY: "auto", paddingRight: 4 }}>
          {page.isChapterStart && (
            <h3
              style={{
                fontFamily: SERIF_FONT,
                fontSize: fontSize + 4,
                fontWeight: 600,
                color: theme.text,
                margin: "0 0 16px",
                lineHeight: 1.4,
              }}
            >
              {simplifyMode ? convertToSimplified(page.title) : page.title}
            </h3>
          )}
          {page.paragraphs.map((para, idx) => (
            <p
              key={idx}
              style={{
                fontFamily: SERIF_FONT,
                fontSize,
                lineHeight: 1.85,
                textIndent: "2em",
                margin: "0 0 11px",
                color: theme.text,
                letterSpacing: "0.02em",
                textAlign: "justify",
              }}
            >
              {simplifyMode ? convertToSimplified(para) : para}
            </p>
          ))}
        </div>

        {/* 书页页脚极简页码（仿纸质书，不与底栏重复） */}
        <div
          style={{
            marginTop: 12,
            paddingTop: 8,
            borderTop: `1px solid ${theme.border}`,
            display: "flex",
            justifyContent: side === "left" ? "flex-start" : side === "right" ? "flex-end" : "center",
            fontSize: 12,
            color: theme.muted,
            fontFamily: SERIF_FONT,
          }}
        >
          {page.pageIndex + 1}
        </div>
      </div>
    );
  };

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <style>{`
        .lib-book {
          position: relative;
          flex-shrink: 0;
          cursor: pointer;
          border: none;
          padding: 0;
          background: transparent;
          display: flex;
          flex-direction: column;
          align-items: stretch;
          transition: transform 0.16s ease, filter 0.16s ease;
          transform-origin: bottom center;
          outline: none;
        }
        .lib-book:hover {
          transform: translateY(-9px);
          z-index: 2;
        }
        .lib-book:active {
          transform: translateY(-5px);
        }
        .lib-book-spine {
          position: relative;
          flex: 1;
          border-radius: 2px 2px 0 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: space-between;
          padding: 12px 6px 9px;
          box-shadow:
            inset 3px 0 5px rgba(255, 255, 255, 0.14),
            inset -3px 0 6px rgba(0, 0, 0, 0.22),
            2px 0 5px rgba(45, 32, 18, 0.22);
        }
        .lib-book:hover .lib-book-spine {
          box-shadow:
            inset 3px 0 6px rgba(255, 255, 255, 0.2),
            inset -3px 0 6px rgba(0, 0, 0, 0.25),
            4px 8px 16px rgba(45, 32, 18, 0.3);
        }
      `}</style>

      {/* 素雅日光图书馆门楣 */}
      <div
        style={{
          background: "#fbf9f4",
          border: "1px solid #e5ddd0",
          borderRadius: 10,
          padding: "18px 22px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 16 }}>
          <div>
            <Space size={10} align="center">
              <BookOutlined style={{ fontSize: 20, color: "#5c432b" }} />
              <Typography.Title level={4} style={{ margin: 0, color: "#231d16", fontFamily: SERIF_FONT }}>
                医药学习图书馆
              </Typography.Title>
              <span style={{ fontSize: 12, color: "#8c7a64" }}>外部权威典籍 · 团队学习参考书库</span>
            </Space>
            <div style={{ fontSize: 13, color: "#6e6254", marginTop: 6 }}>
              按学科分架摆放外部中医经典、本草药典、现代营养学与慢病指南；点击书脊进入沉浸式电子书阅读。
            </div>
          </div>

          <Space size={20} align="center">
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: 19, fontWeight: 600, color: "#231d16", fontFamily: SERIF_FONT }}>{stats.total}</div>
              <div style={{ fontSize: 11, color: "#8c7a64" }}>馆藏册数</div>
            </div>
            <Divider type="vertical" style={{ height: 28, borderColor: "#e2d8c8" }} />
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: 19, fontWeight: 600, color: "#2e5e4e", fontFamily: SERIF_FONT }}>
                {stats.learned} / {stats.total}
              </div>
              <div style={{ fontSize: 11, color: "#8c7a64" }}>已学完</div>
            </div>
            {isManager && (
              <Button
                icon={<CloudDownloadOutlined />}
                onClick={() => {
                  setPubOpen(true);
                  if (pubItems.length === 0) void runPublicBookSearch("", "zh", "tcm");
                }}
              >
                公版书库找书
              </Button>
            )}
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate()}>
              新书入馆
            </Button>
          </Space>
        </div>

        <div style={{ marginTop: 14, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <Input.Search
            allowClear
            placeholder="检索书名或书中章节内容（如：铁皮石斛、气虚、糖尿病、舌苔、鞣酸）..."
            style={{ maxWidth: 480, flex: 1 }}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onSearch={(val) => void runLibrarySearch(val)}
            enterButton={
              <span>
                <SearchOutlined /> 馆内检索
              </span>
            }
          />
          <Select
            value={evidenceFilter}
            style={{ width: 190 }}
            onChange={setEvidenceFilter}
            options={[
              { value: "all", label: "全部证据等级" },
              ...EVIDENCE_LEVELS.map((lv) => ({ value: lv, label: lv })),
            ]}
          />
          <Select
            value={statusFilter}
            style={{ width: 112 }}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: "全部状态" },
              ...DOC_REVIEW_STATUSES.map((s) => ({ value: s, label: DOC_REVIEW_STATUS_LABEL[s] })),
            ]}
          />
          <Segmented
            value={viewMode}
            onChange={(v) => setViewMode(v as "bookshelf" | "cards" | "table")}
            options={[
              { value: "bookshelf", icon: <BookOutlined />, label: "书架" },
              { value: "cards", icon: <AppstoreOutlined />, label: "封面" },
              { value: "table", icon: <UnorderedListOutlined />, label: "目录" },
            ]}
          />
        </div>
      </div>

      {/* 书架分类导览 */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: "2px 4px" }}>
        <span style={{ fontSize: 12, color: "#786956" }}>分类书架：</span>
        <Tag.CheckableTag checked={shelfType === "all"} onChange={() => setShelfType("all")}>
          全馆（{docs.length} 册）
        </Tag.CheckableTag>
        {(["医学书籍", "专业文献", "疾病知识", "药品说明书", "培训材料", "科普资料"] as MedicalDocType[]).map((t) => {
          const count = docs.filter((d) => d.docType === t).length;
          return (
            <Tag.CheckableTag key={t} checked={shelfType === t} onChange={() => setShelfType(t)}>
              {SHELF_META[t].code} · {t}（{count}）
            </Tag.CheckableTag>
          );
        })}
      </div>

      {/* 跨馆藏片段命中结果 */}
      {activeQuery && (
        <Card
          size="small"
          loading={searchingSnippets}
          title={`馆内正文命中：「${activeQuery}」（${snippetHits.length} 处）`}
          extra={
            <Button
              size="small"
              type="link"
              onClick={() => {
                setSearchInput("");
                setActiveQuery("");
                setSnippetHits([]);
              }}
            >
              清除检索
            </Button>
          }
        >
          {snippetHits.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂未在已上架典籍中检索到相关章节" />
          ) : (
            <Space direction="vertical" size={10} style={{ width: "100%" }}>
              {snippetHits.map((hit, idx) => (
                <div
                  key={`${hit.docNo}-${idx}`}
                  style={{
                    border: "1px solid #e7dfd1",
                    borderLeft: "3px solid #6b533b",
                    borderRadius: 6,
                    padding: "10px 14px",
                    background: "#fdfbf7",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Space size={6} wrap>
                      <Typography.Text strong style={{ fontFamily: SERIF_FONT }}>
                        {hit.docName}
                      </Typography.Text>
                      <Tag>{hit.docType}</Tag>
                      <span style={{ fontSize: 12, color: "#6e6254" }}>
                        {hit.sectionPath}
                        {hit.pageNo ? ` · 第 ${hit.pageNo} 页` : ""} · {hit.version}
                      </span>
                    </Space>
                    <Button
                      size="small"
                      type="link"
                      icon={<ReadOutlined />}
                      onClick={() => void openReader(hit.docNo, hit.sectionPath)}
                    >
                      打开阅读
                    </Button>
                  </div>
                  <div style={{ fontSize: 13, color: "#332e28", lineHeight: 1.75, marginTop: 6 }}>{hit.content}</div>
                </div>
              ))}
            </Space>
          )}
        </Card>
      )}

      {/* 视图 1：写实分类书架（默认） */}
      {viewMode === "bookshelf" ? (
        loading ? (
          <Card loading />
        ) : shelves.length === 0 ? (
          <Card>
            <Empty description="当前书架暂无藏书，点击右上角「新书入馆」添加外部学习书籍" />
          </Card>
        ) : (
          <Space direction="vertical" size={20} style={{ width: "100%" }}>
            {shelves.map((shelf) => (
              <div
                key={shelf.type}
                style={{
                  background: "#f4efe6",
                  border: "1px solid #dfd5c5",
                  borderRadius: 8,
                  overflow: "hidden",
                  boxShadow: "inset 0 6px 14px rgba(82, 62, 38, 0.07)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "10px 18px",
                    borderBottom: "1px solid #e6dccb",
                    background: "#faf6ee",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <Space size={10} align="baseline">
                    <span
                      style={{
                        fontFamily: SERIF_FONT,
                        fontSize: 12,
                        fontWeight: 600,
                        color: "#5c432b",
                        border: "1px solid #c9b99e",
                        background: "#f3eadb",
                        padding: "1px 8px",
                        borderRadius: 3,
                      }}
                    >
                      {shelf.meta.code}
                    </span>
                    <span style={{ fontFamily: SERIF_FONT, fontSize: 16, fontWeight: 600, color: "#2b2118" }}>
                      {shelf.type}
                    </span>
                    <span style={{ fontSize: 12, color: "#8c7a64" }}>
                      {shelf.meta.subtitle}（{shelf.books.length} 册）
                    </span>
                  </Space>
                  <Button size="small" type="text" icon={<PlusOutlined />} onClick={() => openCreate(shelf.type)}>
                    上架新书
                  </Button>
                </div>

                {shelf.books.length === 0 ? (
                  <div style={{ padding: "28px 18px", textAlign: "center", color: "#9c8b74", fontSize: 13 }}>
                    本层书架暂空，可点击右上角「上架新书」添加典籍
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "flex-end",
                      gap: 5,
                      overflowX: "auto",
                      padding: "24px 20px 0",
                      minHeight: 242,
                    }}
                  >
                    {shelf.books.map((book) => {
                      const seed = bookVisualSeed(book.docNo);
                      const binding = REAL_BOOK_BINDINGS[seed % REAL_BOOK_BINDINGS.length];
                      const bookHeight = 198 + (seed % 3) * 8;
                      const bookWidth = 58 + ((seed >> 3) % 2) * 6;
                      const study = studyMap[book.docNo];
                      const cleanTitle = book.docName
                        .replace(/[《》]/g, "")
                        .replace(/[（(][^）)]*[）)]/g, "")
                        .replace(/\s+/g, "")
                        .trim();
                      const spineTitle = cleanTitle.length > 9 ? `${cleanTitle.slice(0, 8)}…` : cleanTitle;

                      return (
                        <button
                          key={book.docNo}
                          type="button"
                          className="lib-book"
                          title={`${book.docName}（${book.version}）— 点击翻开阅读`}
                          onClick={() => void openReader(book)}
                          style={{
                            width: bookWidth,
                            height: bookHeight,
                            opacity: book.reviewStatus === "disabled" ? 0.55 : 1,
                          }}
                        >
                          <div
                            style={{
                              height: 4,
                              margin: "0 2px",
                              background: "linear-gradient(180deg, #faf6ec 0%, #e4dcc9 100%)",
                              borderTop: "1px solid rgba(120, 100, 70, 0.25)",
                              borderLeft: "1px solid rgba(120, 100, 70, 0.2)",
                              borderRight: "1px solid rgba(120, 100, 70, 0.2)",
                              borderRadius: "2px 2px 0 0",
                            }}
                          />
                          <div
                            className="lib-book-spine"
                            style={{
                              backgroundColor: binding.cover,
                              borderLeft: `1px solid ${binding.edgeShadow}`,
                              borderRight: `1px solid ${binding.edgeShadow}`,
                            }}
                          >
                            <div style={{ width: "80%", display: "flex", flexDirection: "column", gap: 2 }}>
                              <div style={{ height: 1, background: binding.rule, opacity: 0.7 }} />
                              <div style={{ height: 1, background: binding.rule, opacity: 0.35 }} />
                            </div>

                            <div
                              style={{
                                flex: 1,
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                width: "100%",
                                overflow: "hidden",
                                padding: "6px 0",
                              }}
                            >
                              <div
                                style={{
                                  writingMode: "vertical-rl",
                                  textOrientation: "upright",
                                  whiteSpace: "nowrap",
                                  fontFamily: SERIF_FONT,
                                  fontSize: 13,
                                  fontWeight: 600,
                                  letterSpacing: 2,
                                  lineHeight: 1,
                                  color: binding.text,
                                  maxHeight: bookHeight - 78,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  padding: binding.isClassicPaper ? "6px 4px" : "2px 0",
                                  border: binding.isClassicPaper ? `1px solid ${binding.rule}` : "none",
                                  background: binding.isClassicPaper ? "rgba(255, 253, 248, 0.72)" : "transparent",
                                  textAlign: "center",
                                }}
                              >
                                {spineTitle}
                              </div>
                            </div>

                            <div
                              style={{
                                width: "84%",
                                background: "#f7f3ea",
                                border: "1px solid rgba(90, 75, 55, 0.28)",
                                borderRadius: 1,
                                padding: "2px 2px",
                                textAlign: "center",
                                color: "#362e26",
                                fontFamily: "monospace",
                                fontSize: 9,
                                lineHeight: 1.2,
                              }}
                            >
                              <div>{book.docNo.slice(-4)}</div>
                              {study === "done" && (
                                <div style={{ fontSize: 8, color: "#2e5e4e", fontFamily: "sans-serif", fontWeight: 600 }}>
                                  已学
                                </div>
                              )}
                              {study === "reading" && (
                                <div style={{ fontSize: 8, color: "#9a6324", fontFamily: "sans-serif" }}>在读</div>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div
                  style={{
                    height: 15,
                    background: "linear-gradient(180deg, #cdb696 0%, #b3956e 48%, #8f704b 100%)",
                    borderTop: "1px solid #dfd0b8",
                    boxShadow: "inset 0 -2px 3px rgba(60, 40, 20, 0.2)",
                  }}
                />
              </div>
            ))}
          </Space>
        )
      ) : viewMode === "cards" ? (
        loading ? (
          <Card loading />
        ) : docs.length === 0 ? (
          <Card>
            <Empty description="暂无馆藏书籍" />
          </Card>
        ) : (
          <Row gutter={[16, 16]}>
            {docs.map((doc) => {
              const binding = REAL_BOOK_BINDINGS[bookVisualSeed(doc.docNo) % REAL_BOOK_BINDINGS.length];
              return (
                <Col key={doc.docNo} xs={24} sm={12} lg={8} xl={6}>
                  <div
                    onClick={() => void openReader(doc)}
                    style={{
                      cursor: "pointer",
                      height: "100%",
                      display: "flex",
                      borderRadius: 6,
                      overflow: "hidden",
                      border: "1px solid #e3dacb",
                      background: "#fdfbf7",
                    }}
                  >
                    <div style={{ width: 10, flexShrink: 0, background: binding.cover }} />
                    <div style={{ padding: "14px 14px 12px", display: "flex", flexDirection: "column", flex: 1, minHeight: 168 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#8c7a64", marginBottom: 6 }}>
                        <span style={{ fontFamily: "monospace" }}>{doc.docNo}</span>
                        <span>{DOC_REVIEW_STATUS_LABEL[doc.reviewStatus]}</span>
                      </div>
                      <Typography.Paragraph
                        strong
                        ellipsis={{ rows: 2 }}
                        style={{ fontSize: 15, fontFamily: SERIF_FONT, color: "#231d16", marginBottom: 8 }}
                      >
                        {doc.docName}
                      </Typography.Paragraph>
                      <Space size={[4, 6]} wrap style={{ marginBottom: 10 }}>
                        <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{doc.docType}</Tag>
                        <Tag color={evidenceBadgeColor(doc.evidenceLevel)} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                          {doc.version}
                        </Tag>
                      </Space>
                      <div
                        style={{
                          marginTop: "auto",
                          paddingTop: 8,
                          borderTop: "1px dashed #e6dccb",
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: 12,
                          color: "#786956",
                        }}
                      >
                        <span>
                          <FileTextOutlined /> {doc.chunkCount} 章节
                        </span>
                        <span style={{ color: "#4d382b", fontWeight: 500 }}>打开阅读 →</span>
                      </div>
                    </div>
                  </div>
                </Col>
              );
            })}
          </Row>
        )
      ) : (
        <Card size="small">
          <Table
            rowKey="docNo"
            size="small"
            loading={loading}
            columns={tableColumns}
            dataSource={docs}
            locale={{ emptyText: <Empty description="暂无馆藏资料" /> }}
          />
        </Card>
      )}

      {/* 沉浸式电子书阅读器 Modal（大视窗、摊开双页/单页翻书、护眼配色、字号调节、PDF 原件直阅） */}
      <Modal
        open={readerOpen}
        onCancel={() => setReaderOpen(false)}
        footer={null}
        closable={false}
        width="96vw"
        style={{ top: 14, maxWidth: 1520 }}
        styles={{ body: { padding: 0, overflow: "hidden", borderRadius: 10 } }}
        destroyOnClose
      >
        <div
          style={{
            background: theme.shellBg,
            color: theme.text,
            display: "flex",
            flexDirection: "column",
            height: "calc(100vh - 28px)",
            minHeight: 660,
          }}
        >
          {/* 阅读器顶部工具栏 */}
          <div
            style={{
              background: theme.barBg,
              borderBottom: `1px solid ${theme.border}`,
              padding: "10px 16px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <Space size={10} wrap>
              <Button size="small" icon={<ArrowLeftOutlined />} onClick={() => setReaderOpen(false)}>
                返回书架
              </Button>
              {!pdfMode && (
                <Button size="small" icon={<MenuOutlined />} onClick={() => setTocOpen((v) => !v)}>
                  目录
                </Button>
              )}
              <span style={{ fontFamily: SERIF_FONT, fontSize: 15, fontWeight: 600, color: theme.text }}>
                {readerDoc?.docName ?? "加载中..."}
              </span>
              {readerDoc && (
                <span style={{ fontSize: 12, color: theme.muted }}>
                  {readerDoc.version} · {SHELF_META[readerDoc.docType].code}
                </span>
              )}
            </Space>

            <Space size={8} wrap>
              {hasPdfAttachment && (
                <Segmented
                  size="small"
                  value={pdfMode ? "pdf" : "ebook"}
                  onChange={(v) => setPdfMode(v === "pdf")}
                  options={[
                    { value: "ebook", icon: <ReadOutlined />, label: "电子书排版" },
                    { value: "pdf", icon: <FilePdfOutlined />, label: "原版 PDF" },
                  ]}
                />
              )}
              {!pdfMode && (
                <>
                  <Segmented
                    size="small"
                    value={spreadMode}
                    onChange={(v) => setSpreadMode(v as "single" | "spread")}
                    options={[
                      { value: "spread", label: "双页" },
                      { value: "single", label: "单页" },
                    ]}
                  />
                  <Button
                    size="small"
                    type={simplifyMode ? "primary" : "default"}
                    onClick={() => setSimplifyMode((v) => !v)}
                    title="将繁体古籍/EPUB 实时转为简体中文阅读"
                  >
                    {simplifyMode ? "简（已开）" : "繁→简"}
                  </Button>
                  <Space.Compact size="small">
                    <Button onClick={() => setFontSize((s) => Math.max(14, s - 1))}>A-</Button>
                    <Button disabled style={{ width: 42, padding: 0 }}>
                      {fontSize}
                    </Button>
                    <Button onClick={() => setFontSize((s) => Math.min(26, s + 1))}>A+</Button>
                  </Space.Compact>
                  <Space size={4}>
                    {(Object.keys(READER_THEMES) as ReaderThemeKey[]).map((k) => (
                      <button
                        key={k}
                        type="button"
                        title={READER_THEMES[k].label}
                        onClick={() => setReaderTheme(k)}
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: "50%",
                          cursor: "pointer",
                          background: READER_THEMES[k].pageBg,
                          border: readerTheme === k ? "2px solid #1677ff" : `1px solid ${theme.border}`,
                        }}
                      />
                    ))}
                  </Space>
                </>
              )}
              {readerDoc && (
                <>
                  <Segmented
                    size="small"
                    value={studyMap[readerDoc.docNo] ?? "unread"}
                    onChange={(v) => setBookStudyState(readerDoc.docNo, v as StudyState)}
                    options={[
                      { value: "unread", label: "未读" },
                      { value: "reading", label: "在读" },
                      { value: "done", label: "已学完" },
                    ]}
                  />
                  <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(readerDoc)}>
                    编辑
                  </Button>
                  {isManager && readerDoc.reviewStatus === "pending" && (
                    <Button
                      size="small"
                      type="primary"
                      icon={<CheckCircleOutlined />}
                      onClick={() => void handleReview(readerDoc, "approve")}
                    >
                      审核上架
                    </Button>
                  )}
                  {isManager && readerDoc.reviewStatus === "published" && (
                    <Button
                      size="small"
                      danger
                      icon={<StopOutlined />}
                      onClick={() => void handleReview(readerDoc, "disable")}
                    >
                      下架
                    </Button>
                  )}
                </>
              )}
            </Space>
          </div>

          {/* 阅读器主内容区 */}
          {pdfMode && readerDoc ? (
            <div style={{ flex: 1, background: "#2b2e33" }}>
              <iframe
                title={readerDoc.docName}
                src={`/api/knowledge/medical/${encodeURIComponent(readerDoc.docNo)}/file`}
                style={{ width: "100%", height: "100%", border: "none" }}
              />
            </div>
          ) : (
            <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
              {/* 左侧可折叠电子书目录（按去重章节显示 + 支持搜章名） */}
              {tocOpen && (
                <div
                  style={{
                    width: 270,
                    flexShrink: 0,
                    background: theme.barBg,
                    borderRight: `1px solid ${theme.border}`,
                    display: "flex",
                    flexDirection: "column",
                    padding: "12px 10px",
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 600, color: theme.muted, padding: "0 4px 8px" }}>
                    目录（共 {tocChapters.length} 章 · {bookPages.length} 页）
                  </div>
                  <Input
                    size="small"
                    allowClear
                    placeholder="搜索章节名..."
                    value={tocKeyword}
                    onChange={(e) => setTocKeyword(e.target.value)}
                    style={{ marginBottom: 8 }}
                  />
                  <div style={{ flex: 1, overflowY: "auto" }}>
                    <Space direction="vertical" size={4} style={{ width: "100%" }}>
                      {filteredTocChapters.map((ch) => {
                        const chEnd = ch.startPageIndex + ch.pageCount - 1;
                        const active = pageIdx >= ch.startPageIndex && pageIdx <= chEnd;
                        return (
                          <div
                            key={`${ch.startPageIndex}-${ch.title}`}
                            onClick={() => setPageIdx(ch.startPageIndex)}
                            style={{
                              cursor: "pointer",
                              padding: "7px 9px",
                              borderRadius: 6,
                              fontSize: 12.5,
                              fontFamily: SERIF_FONT,
                              background: active ? theme.pageBg : "transparent",
                              color: active ? theme.text : theme.muted,
                              fontWeight: active ? 600 : 400,
                              border: active ? `1px solid ${theme.border}` : "1px solid transparent",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 6,
                            }}
                          >
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {simplifyMode ? convertToSimplified(ch.title) : ch.title}
                            </span>
                            <span style={{ fontSize: 11, opacity: 0.7, flexShrink: 0 }}>P.{ch.startPageIndex + 1}</span>
                          </div>
                        );
                      })}
                    </Space>
                  </div>
                </div>
              )}

              {/* 书页阅读桌 */}
              <div
                style={{
                  flex: 1,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "12px 16px",
                  gap: 12,
                  overflow: "hidden",
                }}
              >
                <Button
                  shape="circle"
                  icon={<LeftOutlined />}
                  disabled={pageIdx <= 0}
                  onClick={goPrevPage}
                  title="上一页（← 或向右滑动）"
                />

                <div
                  onContextMenu={(e) => {
                    e.preventDefault();
                    goNextPage();
                  }}
                  onPointerDown={handleBookPointerDown}
                  onPointerUp={handleBookPointerUp}
                  onWheel={handleBookWheel}
                  style={{
                    flex: 1,
                    maxWidth: spreadMode === "spread" ? 1280 : 880,
                    height: "100%",
                    display: "flex",
                    borderRadius: 6,
                    overflow: "hidden",
                    border: `1px solid ${theme.border}`,
                    boxShadow: "0 16px 40px rgba(20, 15, 8, 0.16)",
                    background: theme.pageBg,
                    touchAction: "pan-y",
                  }}
                >
                  {readerLoading && bookPages.length === 0 ? (
                    <div style={{ flex: 1, padding: 32 }}>
                      <Card loading bordered={false} />
                    </div>
                  ) : bookPages.length === 0 ? (
                    <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 32 }}>
                      <Empty description="本书暂无正文内容，可点击右上角「编辑」补充或上传电子书原件" />
                    </div>
                  ) : spreadMode === "spread" ? (
                    <>
                      {renderSingleBookPage(leftPage, "left")}
                      {renderSingleBookPage(rightPage, "right")}
                    </>
                  ) : (
                    renderSingleBookPage(leftPage, "single")
                  )}
                </div>

                <Button
                  shape="circle"
                  icon={<RightOutlined />}
                  disabled={pageIdx + pageStep >= bookPages.length}
                  onClick={goNextPage}
                  title="下一页（→）"
                />
              </div>
            </div>
          )}

          {/* 底部阅读进度条 */}
          {!pdfMode && bookPages.length > 0 && (
            <div
              style={{
                background: theme.barBg,
                borderTop: `1px solid ${theme.border}`,
                padding: "8px 20px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: 12,
                color: theme.muted,
              }}
            >
              <span>
                {readerDoc?.evidenceLevel} · 索书号 {readerDoc?.docNo}
              </span>
              <span>
                共 {bookPages.length} 页 · 阅读进度 {progressPct}% · 支持 鼠标右击 / 向左滑动 / 方向键 ← → 翻页
              </span>
            </div>
          )}
        </div>
      </Modal>

      {/* 新书入馆 / 编辑弹窗 */}
      <Modal
        title={editing ? `编辑典籍 ${editing.docNo}` : "新书入馆（上传外部学习书籍或资料）"}
        open={formOpen}
        onCancel={() => setFormOpen(false)}
        onOk={() => void submitForm()}
        confirmLoading={saving}
        okText="保存并提交审核"
        width={640}
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="docName" label="书名 / 资料名" rules={[{ required: true, message: "请填写书名" }]}>
            <Input placeholder="例如：《中医基础理论》" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={9}>
              <Form.Item name="docType" label="书架分类" rules={[{ required: true }]}>
                <Select options={MEDICAL_DOC_TYPES.map((t) => ({ value: t, label: `${SHELF_META[t].code} · ${t}` }))} />
              </Form.Item>
            </Col>
            <Col span={10}>
              <Form.Item name="evidenceLevel" label="证据等级" rules={[{ required: true }]}>
                <Select options={EVIDENCE_LEVELS.map((lv) => ({ value: lv, label: lv }))} />
              </Form.Item>
            </Col>
            <Col span={5}>
              <Form.Item name="version" label="版次">
                <Input placeholder="第1版" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            label="上传电子书或文档（支持 EPUB / PDF / DOCX / MD / TXT，上限 20MB）"
            extra="EPUB 电子书将自动按目录章节拆分页码；PDF 电子书支持在阅读器中切换「原版 PDF」翻阅"
          >
            <Space>
              <label style={{ cursor: "pointer" }}>
                <input type="file" accept=".epub,.pdf,.docx,.md,.txt" style={{ display: "none" }} onChange={handleFileChange} />
                <span className="ant-btn ant-btn-default ant-btn-sm">
                  <UploadOutlined /> 选择电子书文件
                </span>
              </label>
              {uploadFile && <Tag color="blue">{uploadFile.name}</Tag>}
            </Space>
          </Form.Item>
          <Form.Item
            name="rawText"
            label="书稿正文（可留空由上传文档自动提取，或直接粘贴章节要点）"
            extra="支持用「第一章」「【篇目】」或「# 标题」划分章节，换页符分隔页码"
          >
            <Input.TextArea rows={7} placeholder="粘贴学习章节正文..." />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="驳回资料"
        open={Boolean(rejectTarget)}
        onCancel={() => setRejectTarget(null)}
        onOk={() => rejectTarget && void handleReview(rejectTarget, "reject", rejectReason)}
        okText="确认驳回"
      >
        <Input.TextArea
          rows={3}
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          placeholder="请填写驳回原因（必填）"
        />
      </Modal>

      {/* 公版书库在线搜书与一键入架（701部简体中医典籍 + Europe PMC 开放文献 + Gutenberg EPUB） */}
      <Modal
        title="合法公版书库与开放文献找书（免费 · 无版权风险 · 一键存书架）"
        open={pubOpen}
        onCancel={() => setPubOpen(false)}
        footer={null}
        width={820}
      >
        <Space direction="vertical" size={14} style={{ width: "100%" }}>
          <Segmented
            block
            value={pubSource}
            onChange={(v) => {
              const next = v as PublicBookSource;
              setPubSource(next);
              setPubItems([]);
              if (next === "tcm") void runPublicBookSearch(pubQuery, "zh", "tcm");
            }}
            options={[
              { value: "tcm", label: "简体中医典籍（701部）" },
              { value: "europepmc", label: "开放医学文献（Europe PMC）" },
              { value: "gutenberg", label: "全球公版 EPUB（Gutenberg）" },
            ]}
          />

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Input.Search
              value={pubQuery}
              onChange={(e) => setPubQuery(e.target.value)}
              onSearch={(v) => void runPublicBookSearch(v)}
              placeholder={
                pubSource === "tcm"
                  ? "在 701 部简体中医古籍中搜索，如：本草、食疗、养生、脾胃、妇科、儿科、针灸..."
                  : pubSource === "europepmc"
                    ? "搜索现代开放医学/营养研究（建议英文关键词），如：Dendrobium、Ganoderma、Diabetes nutrition..."
                    : "搜索 Project Gutenberg 全球公版 EPUB，如：红楼梦、三国演义、Medicine..."
              }
              style={{ flex: 1, minWidth: 260 }}
              loading={pubSearching}
              enterButton="搜索"
            />
            {pubSource === "gutenberg" && (
              <Select
                value={pubLang}
                style={{ width: 110 }}
                onChange={(v) => setPubLang(v)}
                options={[
                  { value: "zh", label: "中文" },
                  { value: "all", label: "全部语言" },
                  { value: "en", label: "英文" },
                ]}
              />
            )}
          </div>

          <Space size={[6, 6]} wrap align="center">
            <span style={{ fontSize: 12, color: "#8c7a64" }}>快捷试搜：</span>
            {(pubSource === "tcm"
              ? ["本草", "食疗", "养生", "脾胃", "伤寒", "妇科", "儿科", "针灸", "方剂"]
              : pubSource === "europepmc"
                ? ["Dendrobium officinale", "Ganoderma lucidum", "TCM nutrition", "Diabetes diet"]
                : ["红楼梦", "三国演义", "西游记", "Medicine", "Nutrition"]
            ).map((kw) => (
              <Tag
                key={kw}
                style={{ cursor: "pointer" }}
                onClick={() => {
                  const nextLang = /^[A-Za-z\s]+$/.test(kw) ? "en" : "zh";
                  setPubLang(nextLang);
                  void runPublicBookSearch(kw, nextLang, pubSource);
                }}
              >
                {kw}
              </Tag>
            ))}
          </Space>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
              background: "#faf8f3",
              padding: "8px 12px",
              borderRadius: 6,
              border: "1px solid #ede6da",
            }}
          >
            <Space size={8}>
              <span style={{ fontSize: 12, color: "#6e6254" }}>存入书架：</span>
              <Select
                size="small"
                value={pubShelfType}
                style={{ width: 150 }}
                onChange={setPubShelfType}
                options={MEDICAL_DOC_TYPES.map((t) => ({ value: t, label: `${SHELF_META[t].code} · ${t}` }))}
              />
            </Space>
            <Space size={8}>
              <Switch size="small" checked={pubAutoPublish} onChange={setPubAutoPublish} />
              <span style={{ fontSize: 12, color: "#6e6254" }}>导入解析后自动审核上架</span>
            </Space>
          </div>

          <List
            loading={pubSearching}
            dataSource={pubItems}
            style={{ maxHeight: 380, overflowY: "auto" }}
            locale={{ emptyText: "输入关键词点击「搜索」查找免费合法公版图书或开放医学文献" }}
            renderItem={(book) => (
              <List.Item
                actions={[
                  <Button
                    key="import"
                    type="primary"
                    size="small"
                    icon={<CloudDownloadOutlined />}
                    disabled={!book.epubUrl && !book.textUrl && !book.abstractText}
                    loading={pubImportingId === book.id}
                    onClick={() => void handleImportPublicBook(book)}
                  >
                    {book.epubUrl ? "下载 EPUB 存书架" : book.abstractText ? "收藏文献入书架" : "下载全文存书架"}
                  </Button>,
                ]}
              >
                <List.Item.Meta
                  title={
                    <Space size={6} wrap>
                      <span>{book.title}</span>
                      {book.epubUrl && <Tag color="green">EPUB</Tag>}
                      {book.source === "公版简体中医典籍（701部）" && <Tag color="blue">简体全文</Tag>}
                      {book.source === "Europe PMC 开放医学文献" && <Tag color="purple">开放文献</Tag>}
                    </Space>
                  }
                  description={`${book.authors.join(" / ") || "佚名"} · 来源：${book.source}`}
                />
              </List.Item>
            )}
          />
        </Space>
      </Modal>
    </Space>
  );
}
