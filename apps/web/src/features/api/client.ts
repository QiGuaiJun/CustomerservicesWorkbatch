import type {
  Agent,
  AiUsageSummary,
  AnalyticsSummary,
  AnswerResult,
  Channel,
  ConsultationItem,
  DocChunkItem,
  DocSearchHit,
  EvidenceLevel,
  FeedbackItem,
  FeedbackType,
  HotQuestion,
  MedicalDocItem,
  MedicalDocType,
  OverviewMetrics,
  ProductDocItem,
  ProductItem,
  ProductStatus,
  QaItem,
  QaStatus,
  QualityCheckItem,
  QualityDimensionScores,
  QualityReviewState,
  QualityRuleConfig,
  RecommendationItem,
  RecommendResult,
  ResolutionStatus,
  RiskLevel,
  SearchHit,
  SendChannel,
  SentStatus,
} from "@csw/shared";

const BASE = "/api";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const message =
      data && typeof data === "object" && "message" in data && typeof data.message === "string"
        ? data.message
        : `请求失败（${res.status}）`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

/**
 * 查询串拼装。允许数字是为了分页参数不必在每个调用处手工 String()；
 * undefined / 空串会被丢弃，避免服务端把 "all" 之外的空值当有效筛选。
 */
function qs(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === "") return;
    search.set(k, String(v));
  });
  const str = search.toString();
  return str ? `?${str}` : "";
}

export interface QaStats {
  draft: number;
  pending: number;
  published: number;
  rejected: number;
  disabled: number;
  total: number;
}

export interface CreateQaBody {
  question: string;
  answer: string;
  category: string;
  similar: string[];
  caution?: string | null;
  isMedical?: boolean;
  relatedProductId?: string | null;
}

export interface CreateConsultBody {
  question: string;
  channel: Channel;
  agentId?: string;
  customerLabel?: string | null;
  matchedQaIds?: string[];
  adoptedAnswer?: string | null;
}

export interface ExchangeStatus {
  pendingTotal: number;
  pendingGroups: Array<{ table: string; count: number }>;
  lastExportAt: string | null;
}

export interface ExportResult {
  packageId: string;
  dir: string;
  generatedAt: string;
  files: Array<{ name: string; table: string; rows: number; columns: number }>;
  totalRows: number;
  pendingBefore: number;
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  model: string;
  purpose: "generate" | "embed";
  temperature: number;
  enabled: boolean;
  isDefault: boolean;
  hasKey: boolean;
  keyMask: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelTestResult {
  id: string;
  model: string;
  baseUrl: string;
  ok: boolean;
  latencyMs: number;
  message: string;
  /** 该端点下实际可用的模型标识，用于核对填写的 model 是否正确 */
  models: string[];
  /** 预热结果：本地模型首次加载耗时 */
  warmup: { ok: boolean; latencyMs: number; message: string };
}

export interface ImportableFile {
  path: string;
  name: string;
  dir: string;
  sizeKB: number;
  modifiedAt: string;
}

export interface QaImportPreview {
  kind: "qa";
  file: string;
  sheetName: string;
  sheetNames: string[];
  totalRows: number;
  validRows: number;
  newCount: number;
  updateCount: number;
  skipped: Array<{ rowNo: number; reason: string }>;
  warnings: string[];
  categoryMapping: Array<{ from: string; to: string; count: number }>;
  categoryDistribution: Array<{ category: string; count: number }>;
  sample: Array<{
    rowNo: number;
    id: string;
    question: string;
    category: string;
    similarCount: number;
    answerLength: number;
    exists: boolean;
  }>;
}

export interface SimilarImportPreview {
  kind: "similar";
  file: string;
  sheetName: string;
  sheetNames: string[];
  totalRows: number;
  validRows: number;
  matchedCount: number;
  missingCount: number;
  newSimilarCount: number;
  duplicateCount: number;
  skipped: Array<{ rowNo: number; reason: string }>;
  warnings: string[];
  sample: Array<{
    rowNo: number;
    id: string;
    question: string;
    existingCount: number;
    adding: string[];
    duplicated: string[];
    qaExists: boolean;
  }>;
}

export type ImportPreview = QaImportPreview | SimilarImportPreview;
export type ImportKind = "qa" | "similar";

export interface ImportCommitResult {
  kind: ImportKind;
  inserted: number;
  updated: number;
  skippedExisting: number;
  skippedMissing: number;
  addedSimilar: number;
  status: "pending" | "draft" | "published" | null;
}

export interface VectorIndexStatus {
  ready: boolean;
  model: string | null;
  chunks: number;
  qaCount: number;
  dim: number;
  updatedAt: string | null;
  stale: boolean;
  publishedCount: number;
}

export interface BackupInfo {
  file: string;
  name: string;
  sizeKB: number;
  createdAt: string;
}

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

export interface AgentAdminItem {
  id: string;
  username: string;
  name: string;
  phone: string | null;
  avatar: string | null;
  role: "agent" | "manager";
  status: "active" | "disabled";
  createdAt: string;
}

export const api = {
  me: () => request<{ agent: Agent; roleLabel: string }>("/auth/me"),
  login: (username: string, password: string) =>
    request<{ agent: Agent; roleLabel: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
  listAgents: () => request<{ items: AgentAdminItem[] }>("/auth/agents"),
  createAgent: (body: {
    id: string;
    name: string;
    phone?: string;
    role: "agent" | "manager";
    password?: string;
    avatarBase64?: string;
  }) => request<{ item: AgentAdminItem }>("/auth/agents", { method: "POST", body: JSON.stringify(body) }),
  updateAgent: (
    id: string,
    body: {
      name?: string;
      phone?: string | null;
      role?: "agent" | "manager";
      status?: "active" | "disabled";
      resetPassword?: string;
      avatarBase64?: string;
      clearAvatar?: boolean;
    },
  ) =>
    request<{ item: AgentAdminItem }>(`/auth/agents/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  updateProfile: (body: {
    name?: string;
    phone?: string | null;
    avatarBase64?: string;
    clearAvatar?: boolean;
  }) => request<{ agent: Agent }>("/auth/profile", { method: "PATCH", body: JSON.stringify(body) }),
  changePassword: (body: { oldPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>("/auth/change-password", { method: "POST", body: JSON.stringify(body) }),

  overview: () => request<OverviewMetrics>("/dashboard/overview"),

  exchangeStatus: () => request<ExchangeStatus>("/exchange/status"),
  exportSnapshot: () => request<ExportResult>("/exchange/export", { method: "POST" }),
  listBackups: () => request<{ items: BackupInfo[]; keep: number }>("/exchange/backups"),
  createBackup: () => request<BackupInfo>("/exchange/backup", { method: "POST" }),

  listImportFiles: () => request<{ items: ImportableFile[] }>("/import/files"),
  previewImport: (filePath: string, sheetName: string | undefined, kind: ImportKind) =>
    request<ImportPreview>("/import/preview", {
      method: "POST",
      body: JSON.stringify({ filePath, sheetName, kind }),
    }),
  commitImport: (body: {
    filePath: string;
    sheetName?: string;
    kind: ImportKind;
    strategy: "insert-only" | "upsert";
    status: "pending" | "draft" | "published";
  }) => request<ImportCommitResult>("/import/commit", { method: "POST", body: JSON.stringify(body) }),

  listModels: () => request<{ items: ModelInfo[] }>("/models"),
  createModel: (body: {
    name: string;
    baseUrl: string;
    model: string;
    apiKey?: string;
    purpose: "generate" | "embed";
    temperature?: number;
  }) => request<ModelInfo>("/models", { method: "POST", body: JSON.stringify(body) }),
  updateModel: (
    id: string,
    body: { name?: string; baseUrl?: string; model?: string; apiKey?: string; temperature?: number; enabled?: boolean },
  ) => request<ModelInfo>(`/models/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteModel: (id: string) => request<{ ok: boolean }>(`/models/${id}`, { method: "DELETE" }),
  setDefaultModel: (id: string) => request<ModelInfo>(`/models/${id}/default`, { method: "POST" }),
  testModel: (id: string) => request<ModelTestResult>(`/models/${id}/test`, { method: "POST" }),

  indexStatus: () => request<VectorIndexStatus>("/index/status"),
  rebuildIndex: () =>
    request<{ qaCount: number; chunkCount: number; model: string; dim: number; durationMs: number; status: VectorIndexStatus }>(
      "/index/rebuild",
      { method: "POST" },
    ),

  listQa: (params: { keyword?: string; status?: string; category?: string } = {}) =>
    request<{ items: QaItem[] }>(`/qa${qs(params)}`),
  qaStats: () => request<QaStats>("/qa/stats"),
  createQa: (body: CreateQaBody) => request<QaItem>("/qa", { method: "POST", body: JSON.stringify(body) }),
  updateQa: (id: string, body: Partial<CreateQaBody>) =>
    request<QaItem>(`/qa/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  reviewQa: (id: string, action: "approve" | "reject" | "disable", reason?: string) =>
    request<QaItem>(`/qa/${id}/review`, { method: "POST", body: JSON.stringify({ action, reason }) }),

  listConsultations: (params: {
    keyword?: string;
    status?: string;
    channel?: string;
    agentId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    pageSize?: number;
  } = {}) =>
    request<{ items: ConsultationItem[]; total: number; page: number; pageSize: number }>(
      `/consultations${qs(params)}`,
    ),
  createConsultation: (body: CreateConsultBody) =>
    request<ConsultationItem>("/consultations", { method: "POST", body: JSON.stringify(body) }),
  updateConsultation: (
    no: string,
    body: {
      resolutionStatus?: ResolutionStatus;
      resolutionNote?: string | null;
      adoptedAnswer?: string | null;
      matchedQaIds?: string[];
    },
  ) => request<ConsultationItem>(`/consultations/${no}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteConsultation: (no: string) =>
    request<ConsultationItem>(`/consultations/${no}`, { method: "DELETE" }),
  restoreConsultation: (no: string) =>
    request<ConsultationItem>(`/consultations/${no}/restore`, { method: "POST" }),

  /**
   * C08 导出走浏览器直接下载，不能用 fetch——fetch 拿不到文件流式下载体验，
   * 还得自己造 Blob。这里只拼 URL，交给 <a download> 或 window.open。
   */
  consultationExportUrl: (params: {
    keyword?: string;
    status?: string;
    channel?: string;
    agentId?: string;
    dateFrom?: string;
    dateTo?: string;
  } = {}) => `/api/consultations/export${qs(params)}`,

  hotQuestions: (params: { days?: number; limit?: number } = {}) =>
    request<{ days: number; items: HotQuestion[]; pendingFeedback: number }>(`/dashboard/hot-questions${qs(params)}`),

  listFeedback: (params: { handled?: string } = {}) =>
    request<{ items: FeedbackItem[]; pending: number; typeLabel: Record<FeedbackType, string> }>(
      `/feedback${qs(params)}`,
    ),
  createFeedback: (body: {
    type: FeedbackType;
    queryText: string;
    answerText?: string | null;
    answerMode?: string | null;
    qaId?: string | null;
    consultationNo?: string | null;
    note?: string | null;
  }) => request<FeedbackItem>("/feedback", { method: "POST", body: JSON.stringify(body) }),
  markFeedbackHandled: (id: number, handled: boolean) =>
    request<FeedbackItem>(`/feedback/${id}`, { method: "PATCH", body: JSON.stringify({ handled }) }),

  aiUsage: (limit = 20) => request<AiUsageSummary>(`/models/usage${qs({ limit })}`),

  search: (
    query: string,
    options?: { history?: Array<{ role: "user" | "assistant"; content: string }>; naturalMedical?: boolean },
  ) =>
    request<{
      query: string;
      hits: SearchHit[];
      answer: AnswerResult;
      relatedProducts?: ProductItem[];
      docHits?: DocSearchHit[];
    }>("/ai/search", {
      method: "POST",
      body: JSON.stringify({ query, ...(options ?? {}) }),
    }),
  rewriteAnswer: (body: { text: string; tone: "friendly" | "concise" | "professional"; medical?: boolean }) =>
    request<{ text: string; provider: string | null; degradedReason: string | null }>("/ai/rewrite", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  generalAnswer: (query: string) =>
    request<{ query: string; answer: AnswerResult }>("/ai/general", {
      method: "POST",
      body: JSON.stringify({ query }),
    }),
  adopt: (body: { query: string; qaId: string; score: number; matchedOn: string; consultationNo?: string }) =>
    request<{ ok: boolean }>("/ai/adopt", { method: "POST", body: JSON.stringify(body) }),

  listProducts: (params: {
    view?: "pool" | "archive";
    keyword?: string;
    category?: string;
    categoryL1?: string;
    categoryL2?: string;
    salesChannel?: string;
    saleState?: string;
    matchStatus?: string;
    recommendMode?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  } = {}) =>
    request<{
      items: ProductItem[];
      total: number;
      categories: string[];
      categoriesL1: string[];
      categoriesL2: string[];
      channels: string[];
      saleStates: string[];
      stats: {
        totalArchive: number;
        inPool: number;
        onSale: number;
        offSale: number;
        offlineStore: number;
        needsReview: number;
      };
    }>(`/products${qs(params)}`),
  getProduct: (id: string) =>
    request<{ item: ProductItem; relatedQas: QaItem[] }>(`/products/${encodeURIComponent(id)}`),
  createProduct: (body: {
    youzanProductId: string;
    productName: string;
    productCategory?: string;
    spec?: string;
    price?: number;
    productStatus?: ProductStatus;
    productUrl?: string;
    imageUrl?: string | null;
    highlights?: string | null;
    salesChannel?: string;
    skuCode?: string;
    itemType?: string;
    saleState?: string;
    stock?: number;
    categoryL1?: string;
    categoryL2?: string;
    productLine?: string;
    unitSpec?: string;
    packQty?: string;
    dailyDosage?: string;
    usageMethod?: string;
    supplyDays?: string;
    unit?: string;
    isBundle?: boolean;
    recommendMode?: "auto" | "force_in" | "force_out";
    isPinned?: boolean;
    matchStatus?: "matched" | "auto_inferred" | "manual";
  }) => request<{ item: ProductItem; created: boolean }>("/products", { method: "POST", body: JSON.stringify(body) }),
  updateProduct: (
    id: string,
    body: {
      productName?: string;
      productCategory?: string;
      spec?: string;
      price?: number;
      productStatus?: ProductStatus;
      productUrl?: string;
      imageUrl?: string | null;
      highlights?: string | null;
      salesChannel?: string;
      skuCode?: string;
      itemType?: string;
      saleState?: string;
      stock?: number;
      categoryL1?: string;
      categoryL2?: string;
      productLine?: string;
      unitSpec?: string;
      packQty?: string;
      dailyDosage?: string;
      usageMethod?: string;
      supplyDays?: string;
      unit?: string;
      isBundle?: boolean;
      recommendMode?: "auto" | "force_in" | "force_out";
      isPinned?: boolean;
      matchStatus?: "matched" | "auto_inferred" | "manual";
    },
  ) =>
    request<{ item: ProductItem }>(`/products/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  importProductsCsv: (csvText: string, strategy: "upsert" | "insert_only" = "upsert") =>
    request<{ total: number; inserted: number; updated: number; skipped: number; errors: Array<{ row: number; message: string }> }>(
      "/products/import",
      { method: "POST", body: JSON.stringify({ csvText, strategy }) },
    ),
  syncYouzanProducts: (body: { fileName: string; fileBase64: string }) =>
    request<{
      total: number;
      inserted: number;
      updated: number;
      newlyOnSale: number;
      newlyOffSale: number;
      needsReviewCount: number;
      errors: Array<{ row: number; message: string }>;
    }>("/products/sync-youzan", { method: "POST", body: JSON.stringify(body) }),
  productTemplateUrl: () => "/api/products/template",
  productExportUrl: () => "/api/products/export",

  listRecommendations: (params: {
    keyword?: string;
    consultationNo?: string;
    agentId?: string;
    sentStatus?: string;
    recommendResult?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    pageSize?: number;
  } = {}) => request<{ items: RecommendationItem[]; total: number }>(`/recommendations${qs(params)}`),
  generateRecommendScript: (body: { youzanProductId: string; customerQuestion?: string; useAi?: boolean }) =>
    request<{
      script: string;
      mode: "template" | "ai";
      provider: string | null;
      degradedReason: string | null;
      citations: Array<{ qaId: string; question: string }>;
    }>("/recommendations/script", { method: "POST", body: JSON.stringify(body) }),
  createRecommendation: (body: {
    youzanProductId: string;
    consultationNo?: string | null;
    recommendScript?: string;
  }) => request<{ item: RecommendationItem }>("/recommendations", { method: "POST", body: JSON.stringify(body) }),
  recordRecommendationCopy: (no: string, target: "script" | "link") =>
    request<{ item: RecommendationItem }>(`/recommendations/${encodeURIComponent(no)}/copy`, {
      method: "POST",
      body: JSON.stringify({ target }),
    }),
  updateRecommendation: (
    no: string,
    body: {
      recommendScript?: string;
      sentStatus?: SentStatus;
      sendChannel?: SendChannel | null;
      recommendResult?: RecommendResult;
    },
  ) =>
    request<{ item: RecommendationItem }>(`/recommendations/${encodeURIComponent(no)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  analyticsSummary: (params: { dateFrom?: string; dateTo?: string } = {}) =>
    request<AnalyticsSummary>(`/analytics/summary${qs(params)}`),
  analyticsDrilldown: (params: {
    dateFrom?: string;
    dateTo?: string;
    channel?: string;
    agentId?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  } = {}) =>
    request<{ items: ConsultationItem[]; total: number; page: number; pageSize: number }>(
      `/analytics/drilldown${qs(params)}`,
    ),
  analyticsExportUrl: (params: { dateFrom?: string; dateTo?: string } = {}) => `/api/analytics/export${qs(params)}`,

  listProductDocs: (params: { keyword?: string; category?: string; status?: string } = {}) =>
    request<{ items: ProductDocItem[] }>(`/knowledge/product${qs(params)}`),
  createProductDoc: (body: {
    youzanProductId?: string | null;
    productName: string;
    productCategory?: string;
    ingredients?: string;
    specification?: string;
    instructions?: string;
    precautions?: string;
    contraindications?: string;
    sourceFileName?: string;
    sourceFileBase64?: string;
    sourceText?: string;
    version?: string;
  }) => request<{ item: ProductDocItem }>("/knowledge/product", { method: "POST", body: JSON.stringify(body) }),
  updateProductDoc: (
    no: string,
    body: {
      youzanProductId?: string | null;
      productName?: string;
      productCategory?: string;
      ingredients?: string;
      specification?: string;
      instructions?: string;
      precautions?: string;
      contraindications?: string;
      sourceFileName?: string;
      sourceFileBase64?: string;
      sourceText?: string;
      version?: string;
    },
  ) =>
    request<{ item: ProductDocItem }>(`/knowledge/product/${encodeURIComponent(no)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  reviewProductDoc: (no: string, action: "approve" | "reject" | "disable", reason?: string) =>
    request<{ item: ProductDocItem }>(`/knowledge/product/${encodeURIComponent(no)}/review`, {
      method: "POST",
      body: JSON.stringify({ action, reason }),
    }),
  importProductDocsCsv: (csvText: string) =>
    request<{ total: number; inserted: number; errors: Array<{ row: number; message: string }> }>(
      "/knowledge/product/import",
      { method: "POST", body: JSON.stringify({ csvText }) },
    ),
  uploadImportProductDocs: (body: {
    fileName: string;
    fileBase64: string;
    dryRun?: boolean;
    autoPublish?: boolean;
  }) =>
    request<{
      fileName: string;
      sheetName: string;
      dryRun: boolean;
      totalRows: number;
      inserted: number;
      skipped: number;
      errors: Array<{ rowNo: number; message: string }>;
      sample: Array<{
        rowNo: number;
        productName: string;
        productCategory: string;
        specification: string;
        instructionsPreview: string;
        action: "insert" | "skip";
        reason?: string;
      }>;
    }>("/knowledge/product/import/upload", { method: "POST", body: JSON.stringify(body) }),
  productDocTemplateUrl: () => "/api/knowledge/product/template",
  qaTemplateUrl: () => "/api/qa/template",
  uploadImportQa: (body: {
    fileName: string;
    fileBase64: string;
    dryRun?: boolean;
    strategy?: "insert-only" | "upsert";
    status?: "pending" | "draft" | "published";
  }) =>
    request<{
      fileName: string;
      sheetName: string;
      dryRun: boolean;
      totalRows: number;
      inserted: number;
      updated: number;
      skipped: number;
      errors: Array<{ rowNo: number; message: string }>;
      sample: Array<{
        rowNo: number;
        id: string;
        question: string;
        category: string;
        similarCount: number;
        answerPreview: string;
        action: "insert" | "update" | "skip";
        reason?: string;
      }>;
    }>("/qa/import/upload", { method: "POST", body: JSON.stringify(body) }),

  listMedicalDocs: (params: { keyword?: string; docType?: string; evidenceLevel?: string; status?: string } = {}) =>
    request<{ items: MedicalDocItem[] }>(`/knowledge/medical${qs(params)}`),
  getMedicalDoc: (no: string) =>
    request<{ item: MedicalDocItem; chunks: DocChunkItem[] }>(`/knowledge/medical/${encodeURIComponent(no)}`),
  createMedicalDoc: (body: {
    docName: string;
    docType: MedicalDocType;
    evidenceLevel: EvidenceLevel;
    version?: string;
    rawText?: string;
    fileName?: string;
    fileBase64?: string;
  }) => request<{ item: MedicalDocItem }>("/knowledge/medical", { method: "POST", body: JSON.stringify(body) }),
  updateMedicalDoc: (
    no: string,
    body: {
      docName?: string;
      docType?: MedicalDocType;
      evidenceLevel?: EvidenceLevel;
      version?: string;
      rawText?: string;
      fileName?: string;
      fileBase64?: string;
    },
  ) =>
    request<{ item: MedicalDocItem }>(`/knowledge/medical/${encodeURIComponent(no)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  reviewMedicalDoc: (no: string, action: "approve" | "reject" | "disable", reason?: string) =>
    request<{ item: MedicalDocItem; chunks: DocChunkItem[] }>(
      `/knowledge/medical/${encodeURIComponent(no)}/review`,
      { method: "POST", body: JSON.stringify({ action, reason }) },
    ),
  searchPublicBooks: (params: { q: string; lang?: string; source?: PublicBookSource }) =>
    request<{ query: string; source: PublicBookSource; items: PublicBookCandidate[] }>(
      `/knowledge/medical/public-search${qs(params)}`,
    ),
  importPublicBook: (body: {
    title: string;
    downloadUrl?: string;
    rawText?: string;
    docType: MedicalDocType;
    evidenceLevel: EvidenceLevel;
    version?: string;
    autoPublish?: boolean;
  }) =>
    request<{ item: MedicalDocItem; chunkCount: number }>("/knowledge/medical/import-public", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  searchDocs: (params: { q: string; kind?: "product" | "medical" | "all"; docType?: string; limit?: number }) =>
    request<{ query: string; items: DocSearchHit[] }>(`/knowledge/search${qs(params)}`),

  listQualityChecks: (params: {
    riskLevel?: string;
    reviewState?: string;
    agentId?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
  } = {}) =>
    request<{
      items: QualityCheckItem[];
      total: number;
      stats: { total: number; high: number; attention: number; normal: number; unreviewedHigh: number };
    }>(`/quality${qs(params)}`),
  getQualityRules: () => request<{ rules: QualityRuleConfig }>("/quality/rules"),
  saveQualityRules: (patch: Partial<Omit<QualityRuleConfig, "updatedAt">>) =>
    request<{ rules: QualityRuleConfig }>("/quality/rules", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),
  runQualitySampling: (body: { sampleSize?: number; consultationNos?: string[]; useAi?: boolean }) =>
    request<{ count: number; items: QualityCheckItem[] }>("/quality/sample", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  previewQuality: (body: { question: string; answer: string; useAi?: boolean }) =>
    request<{
      mode: "rule" | "ai";
      provider: string | null;
      scores: QualityDimensionScores;
      totalScore: number;
      riskLevel: RiskLevel;
      issues: string[];
      suggestion: string;
    }>("/quality/preview", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  reviewQualityCheck: (
    id: number,
    body: { reviewState: Exclude<QualityReviewState, "unreviewed">; reviewNote?: string },
  ) =>
    request<{ item: QualityCheckItem }>(`/quality/${id}/review`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
};

export type { QaStatus };
