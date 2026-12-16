export const AGENT_ROLES = ["agent", "manager"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const AGENT_ROLE_LABEL: Record<AgentRole, string> = {
  agent: "客服",
  manager: "管理人员",
};

export interface Agent {
  id: string;
  name: string;
  role: AgentRole;
  phone?: string | null;
  avatar?: string | null;
}

export const QA_STATUSES = ["draft", "pending", "published", "rejected", "disabled"] as const;
export type QaStatus = (typeof QA_STATUSES)[number];

export const QA_STATUS_LABEL: Record<QaStatus, string> = {
  draft: "草稿",
  pending: "待审核",
  published: "已发布",
  rejected: "已驳回",
  disabled: "已停用",
};

export const CHANNELS = ["wecom", "wechat", "phone"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_LABEL: Record<Channel, string> = {
  wecom: "企业微信",
  wechat: "普通微信",
  phone: "电话",
};

export const RESOLUTION_STATUSES = ["pending", "resolved"] as const;
export type ResolutionStatus = (typeof RESOLUTION_STATUSES)[number];

export const RESOLUTION_LABEL: Record<ResolutionStatus, string> = {
  pending: "待处理",
  resolved: "已解决",
};

export const CATEGORIES = ["产品服用", "医药安全", "物流", "售后", "产品信息", "会员"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface QaItem {
  id: string;
  question: string;
  similar: string[];
  answer: string;
  category: string;
  status: QaStatus;
  caution: string | null;
  isMedical: boolean;
  /** 关联有赞商品 ID（T03 字段，用于问答页展示关联商品） */
  relatedProductId?: string | null;
  usedCount: number;
  createdAt: string;
  updatedAt: string;
  /** 单向导出模型：dirty 待导出，exported 已进入导出包 */
  syncState: "dirty" | "exported";
}

export interface ConsultationItem {
  no: string;
  question: string;
  channel: Channel;
  customerLabel: string | null;
  agentId: string;
  /** 关联客服姓名，由 agent 表联查得到；缺失时前端回退显示 agentId */
  agentName?: string;
  matchedQaIds: string[];
  adoptedAnswer: string | null;
  resolutionStatus: ResolutionStatus;
  resolvedAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
  /** 软删除时间；非空表示已删除（仅管理员可见，业务视图一律排除） */
  deletedAt?: string | null;
}

export interface SearchHit {
  qa: QaItem;
  score: number;
  /** 命中的来源：question/similar/answer 为字符匹配，vector 表示语义向量命中 */
  matchedOn: "question" | "similar" | "answer" | "vector";
  /** 向量相似度，未启用向量检索时为 0，仅用于排查 */
  vectorScore?: number;
}

export type AnswerMode = "generated" | "excerpt" | "rejected" | "general_ai";

export interface AnswerResult {
  mode: AnswerMode;
  text: string;
  citations: SearchHit[];
  medical: boolean;
  threshold: number;
  /** 回答依据来源：qa=标准QA，knowledge=说明书/医药典籍/商品目录，general=无库依据通用参考 */
  sourceKind?: "qa" | "knowledge" | "general";
  /** 实际生成所用的模型标识；null 表示未调用模型（拒答、摘录或降级） */
  provider?: string | null;
  /** 非空表示发生了降级，界面需如实提示 */
  degradedReason?: string | null;
}

export interface OverviewMetrics {
  todayConsult: number;
  resolved: number;
  pending: number;
  qaPublished: number;
  pendingReviewQa: number;
  /** 待导出到 WPS 的记录数（单向导出，不做回流合并） */
  pendingExport: number;
  lastSyncAt: string | null;
  today: string;
}

export interface ApiError {
  error: string;
  message: string;
  details?: unknown;
}

/** G11 反馈类型。gap 是拒答时点的「知识缺口」，其余三种是答案已生成但质量有问题 */
export const FEEDBACK_TYPES = ["inaccurate", "outdated", "suggest", "gap"] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

export const FEEDBACK_TYPE_LABEL: Record<FeedbackType, string> = {
  inaccurate: "答案不准确",
  outdated: "内容已过期",
  suggest: "建议修改",
  gap: "知识缺口",
};

export interface FeedbackItem {
  id: number;
  type: FeedbackType;
  queryText: string;
  answerText: string | null;
  answerMode: string | null;
  qaId: string | null;
  consultationNo: string | null;
  note: string | null;
  operator: string;
  handled: boolean;
  createdAt: string;
}

/** B05 热门问题：近 N 天按问题原文精确聚合（不做聚类） */
export interface HotQuestion {
  question: string;
  count: number;
  lastAskedAt: string;
}

/** G13 调用留痕汇总 */
export interface AiUsageSummary {
  totalCalls: number;
  successCalls: number;
  failedCalls: number;
  promptTokens: number;
  completionTokens: number;
  avgDurationMs: number;
  byPurpose: Array<{ purpose: string; calls: number; tokens: number; avgDurationMs: number }>;
  recent: Array<{
    id: number;
    modelName: string | null;
    purpose: string;
    ok: boolean;
    promptTokens: number;
    completionTokens: number;
    durationMs: number;
    errorMessage: string | null;
    createdAt: string;
  }>;
}

/** M3 商品上下架状态（T05） */
export const PRODUCT_STATUSES = ["on_sale", "off_sale"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const PRODUCT_STATUS_LABEL: Record<ProductStatus, string> = {
  on_sale: "在售",
  off_sale: "下架",
};

/** 商品售卖渠道（多渠道隔离） */
export const SALES_CHANNELS = ["云购商城", "双平台售卖", "森宇会员（线下门店）"] as const;
export type SalesChannel = (typeof SALES_CHANNELS)[number];

/** 独立推荐池准入模式：规则初筛(auto) / 人工强制入池(force_in) / 人工强制排除(force_out) */
export const RECOMMEND_MODES = ["auto", "force_in", "force_out"] as const;
export type RecommendMode = (typeof RECOMMEND_MODES)[number];

export const RECOMMEND_MODE_LABEL: Record<RecommendMode, string> = {
  auto: "规则自动",
  force_in: "人工入池",
  force_out: "人工排除",
};

/** 归类核验状态 */
export const PRODUCT_MATCH_STATUSES = ["matched", "auto_inferred", "manual"] as const;
export type ProductMatchStatus = (typeof PRODUCT_MATCH_STATUSES)[number];

export const PRODUCT_MATCH_STATUS_LABEL: Record<ProductMatchStatus, string> = {
  matched: "字典已匹配",
  auto_inferred: "规则初判·待复核",
  manual: "人工已核验",
};

export interface ProductItem {
  /** 云购/双平台为真实 10 位有赞商品ID；线下门店为独立 MD-xxxx 编号 */
  youzanProductId: string;
  productName: string;
  /** 兼容主展示分类（优先二级分类/一级分类） */
  productCategory: string;
  /** 商品规格（如 冲剂60包 / 胶囊120粒） */
  spec: string;
  price: number;
  productStatus: ProductStatus;
  /** 有赞原始商品链接，禁止自行拼接 */
  productUrl: string;
  imageUrl: string | null;
  /** 商品核心卖点 / 适用人群简述，用于本地模板话术 */
  highlights: string | null;
  /** 售卖渠道：云购商城 / 双平台售卖 / 森宇会员（线下门店） */
  salesChannel: string;
  /** ERP/商品编码 */
  skuCode: string;
  /** 商品类型：实物商品 / 虚拟商品 */
  itemType: string;
  /** 精细销售状态：销售中 / 部分售罄 / 已售罄 / 仓库中（下架） / 门店在售 */
  saleState: string;
  /** 库存数量 */
  stock: number;
  /** 一级分类（活动/大类） */
  categoryL1: string;
  /** 二级分类（核心品类） */
  categoryL2: string;
  /** 产品类别（如 冲剂 / 胶囊 / 孢子粉 / 蛋白粉） */
  productLine: string;
  /** 单份规格（如 3g / 0.4g） */
  unitSpec: string;
  /** 包装数量 */
  packQty: string;
  /** 每日服用数量 */
  dailyDosage: string;
  /** 服用方法（如 1包/次，2次/日） */
  usageMethod: string;
  /** 理论服用天数 */
  supplyDays: string;
  /** 单位（包/粒/支/片） */
  unit: string;
  /** 是否套组 */
  isBundle: boolean;
  /** 推荐池控制模式 */
  recommendMode: RecommendMode;
  /** 是否置顶在推荐池 */
  isPinned: boolean;
  /** 归类核验状态 */
  matchStatus: ProductMatchStatus;
  /** 有赞后台更新时间 */
  sourceUpdatedAt: string | null;
  /** 计算字段：当前是否实际在独立推荐池中生效 */
  inRecommendPool: boolean;
  createdAt: string;
  updatedAt: string;
  syncState: "dirty" | "exported";
}

/** M3 推荐发送状态（T06）——与「已复制」「推荐结果」严格独立 */
export const SENT_STATUSES = ["unsent", "sent"] as const;
export type SentStatus = (typeof SENT_STATUSES)[number];

export const SENT_STATUS_LABEL: Record<SentStatus, string> = {
  unsent: "未发送",
  sent: "已发送",
};

export const SEND_CHANNELS = ["wecom", "wechat", "phone", "other"] as const;
export type SendChannel = (typeof SEND_CHANNELS)[number];

export const SEND_CHANNEL_LABEL: Record<SendChannel, string> = {
  wecom: "企业微信",
  wechat: "普通微信",
  phone: "电话",
  other: "其他",
};

/** M3 推荐结果（T06）——不得由「已发送」推断 */
export const RECOMMEND_RESULTS = ["no_feedback", "interested", "purchased", "other"] as const;
export type RecommendResult = (typeof RECOMMEND_RESULTS)[number];

export const RECOMMEND_RESULT_LABEL: Record<RecommendResult, string> = {
  no_feedback: "未反馈",
  interested: "有兴趣",
  purchased: "已购买",
  other: "其他",
};

export interface RecommendationItem {
  no: string;
  consultationNo: string | null;
  youzanProductId: string;
  productNameSnapshot: string;
  productSpecSnapshot: string;
  priceSnapshot: number;
  productUrl: string;
  agentId: string;
  agentName?: string;
  recommendTime: string;
  sentStatus: SentStatus;
  sendChannel: SendChannel | null;
  recommendScript: string;
  recommendResult: RecommendResult;
  /** 独立打点：话术复制次数与链接复制次数，不影响 sentStatus / recommendResult */
  copiedScriptCount: number;
  copiedLinkCount: number;
  updatedAt: string;
  syncState: "dirty" | "exported";
}

/** M5 数据分析看板（I01~I07） */
export interface AnalyticsOverview {
  dateFrom: string;
  dateTo: string;
  totalConsult: number;
  resolved: number;
  pending: number;
  /** 分母 = 总咨询 - 待处理（排除待处理） */
  closed: number;
  /** 解决率（百分比，保留 1 位小数）；分母为 0 时为 null */
  resolutionRate: number | null;
  totalRecommendations: number;
  sentRecommendations: number;
  purchasedRecommendations: number;
  qaMatchCount: number;
  qaAdoptCount: number;
  qaAdoptRate: number | null;
  gapFeedbackCount: number;
}

export interface ChannelAnalyticsRow {
  channel: Channel;
  label: string;
  total: number;
  resolved: number;
  pending: number;
  closed: number;
  resolutionRate: number | null;
}

export interface AgentAnalyticsRow {
  agentId: string;
  agentName: string;
  role: AgentRole;
  totalConsult: number;
  resolved: number;
  pending: number;
  closed: number;
  resolutionRate: number | null;
  qaAdopted: number;
  recommendCount: number;
  sentRecommendCount: number;
  purchasedRecommendCount: number;
}

export interface QaEffectRow {
  qaId: string;
  question: string;
  category: string;
  matchCount: number;
  adoptCount: number;
  adoptRate: number | null;
  usedCount: number;
}

export interface DailyTrendRow {
  date: string;
  total: number;
  resolved: number;
  pending: number;
}

export interface AnalyticsSummary {
  overview: AnalyticsOverview;
  channels: ChannelAnalyticsRow[];
  agents: AgentAnalyticsRow[];
  topQa: QaEffectRow[];
  gapQuestions: FeedbackItem[];
  trend: DailyTrendRow[];
}

/** M4 资料库审核状态（T09 / T10） */
export const DOC_REVIEW_STATUSES = ["pending", "published", "rejected", "disabled"] as const;
export type DocReviewStatus = (typeof DOC_REVIEW_STATUSES)[number];

export const DOC_REVIEW_STATUS_LABEL: Record<DocReviewStatus, string> = {
  pending: "待审核",
  published: "已发布",
  rejected: "已驳回",
  disabled: "已停用",
};

/** M4 产品知识资料（T09） */
export interface ProductDocItem {
  productNo: string;
  youzanProductId: string | null;
  productName: string;
  productCategory: string;
  ingredients: string;
  specification: string;
  instructions: string;
  precautions: string;
  contraindications: string;
  sourceFile: string | null;
  sourceText: string;
  version: string;
  reviewStatus: DocReviewStatus;
  createdAt: string;
  updatedAt: string;
  syncState: "dirty" | "exported";
}

/** M4 医药知识资料类型与证据等级（T10） */
export const MEDICAL_DOC_TYPES = [
  "药品说明书",
  "专业文献",
  "医学书籍",
  "疾病知识",
  "培训材料",
  "科普资料",
] as const;
export type MedicalDocType = (typeof MEDICAL_DOC_TYPES)[number];

export const EVIDENCE_LEVELS = [
  "高（官方说明书/临床指南）",
  "中（专业文献/教材）",
  "低（科普/培训材料）",
] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];

export interface MedicalDocItem {
  docNo: string;
  docName: string;
  docType: MedicalDocType;
  evidenceLevel: EvidenceLevel;
  version: string;
  sourceFile: string | null;
  rawText: string;
  /** false 表示扫描件/无文本层，标记「需人工录入」（首期不做 OCR） */
  hasTextLayer: boolean;
  reviewStatus: DocReviewStatus;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
  syncState: "dirty" | "exported";
}

export interface DocChunkItem {
  id: number;
  docNo: string;
  docKind: "product" | "medical";
  chunkIndex: number;
  sectionPath: string;
  pageNo: number | null;
  content: string;
  docName: string;
  docType: string;
  evidenceLevel: string | null;
  version: string;
}

export interface DocSearchHit {
  docNo: string;
  docKind: "product" | "medical";
  docName: string;
  docType: string;
  evidenceLevel: string | null;
  version: string;
  sectionPath: string;
  pageNo: number | null;
  content: string;
  score: number;
}

/** M5 AI 质检（J01~J05） */
export const RISK_LEVELS = ["normal", "attention", "high"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const RISK_LEVEL_LABEL: Record<RiskLevel, string> = {
  normal: "正常",
  attention: "需关注",
  high: "高风险",
};

export const QUALITY_REVIEW_STATES = ["unreviewed", "confirmed_risk", "false_positive", "coached"] as const;
export type QualityReviewState = (typeof QUALITY_REVIEW_STATES)[number];

export const QUALITY_REVIEW_STATE_LABEL: Record<QualityReviewState, string> = {
  unreviewed: "待人工复核",
  confirmed_risk: "确认风险",
  false_positive: "误报解除",
  coached: "已辅导归档",
};

export interface QualityDimensionScores {
  /** 规范性 */
  normative: number;
  /** 准确性 */
  accuracy: number;
  /** 产品信息 */
  productInfo: number;
  /** 医药风险 */
  medicalRisk: number;
  /** 服务态度 */
  attitude: number;
  /** 推荐合规 */
  recommendCompliance: number;
}

export interface QualityCheckItem {
  id: number;
  consultationNo: string;
  agentId: string;
  agentName?: string;
  questionText: string;
  adoptedAnswer: string | null;
  mode: "rule" | "ai";
  provider: string | null;
  scores: QualityDimensionScores;
  totalScore: number;
  riskLevel: RiskLevel;
  issues: string[];
  suggestion: string;
  reviewState: QualityReviewState;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface QualityRuleConfig {
  medicalForbiddenWords: string[];
  attitudeWarningWords: string[];
  highRiskScoreThreshold: number;
  highRiskMedicalThreshold: number;
  aiPromptTemplate: string;
  updatedAt: string;
}
