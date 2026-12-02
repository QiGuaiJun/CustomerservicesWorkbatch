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
}

export interface SearchHit {
  qa: QaItem;
  score: number;
  /** 命中的来源：question/similar/answer 为字符匹配，vector 表示语义向量命中 */
  matchedOn: "question" | "similar" | "answer" | "vector";
  /** 向量相似度，未启用向量检索时为 0，仅用于排查 */
  vectorScore?: number;
}

export type AnswerMode = "generated" | "excerpt" | "rejected";

export interface AnswerResult {
  mode: AnswerMode;
  text: string;
  citations: SearchHit[];
  medical: boolean;
  threshold: number;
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
