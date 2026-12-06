import type {
  Agent,
  AiUsageSummary,
  AnswerResult,
  Channel,
  ConsultationItem,
  FeedbackItem,
  FeedbackType,
  HotQuestion,
  OverviewMetrics,
  QaItem,
  QaStatus,
  ResolutionStatus,
  SearchHit,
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

export const api = {
  me: () => request<{ agent: Agent; roleLabel: string }>("/auth/me"),
  login: (username: string, password: string) =>
    request<{ agent: Agent; roleLabel: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),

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

  search: (query: string) =>
    request<{ query: string; hits: SearchHit[]; answer: AnswerResult }>("/ai/search", {
      method: "POST",
      body: JSON.stringify({ query }),
    }),
  adopt: (body: { query: string; qaId: string; score: number; matchedOn: string; consultationNo?: string }) =>
    request<{ ok: boolean }>("/ai/adopt", { method: "POST", body: JSON.stringify(body) }),
};

export type { QaStatus };
