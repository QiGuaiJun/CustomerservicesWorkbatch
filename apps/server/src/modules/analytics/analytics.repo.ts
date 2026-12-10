import {
  CHANNEL_LABEL,
  CHANNELS,
  FEEDBACK_TYPE_LABEL,
  type AgentAnalyticsRow,
  type AgentRole,
  type AnalyticsOverview,
  type AnalyticsSummary,
  type Channel,
  type ChannelAnalyticsRow,
  type ConsultationItem,
  type DailyTrendRow,
  type FeedbackItem,
  type FeedbackType,
  type QaEffectRow,
  type ResolutionStatus,
} from "@csw/shared";
import { db } from "../../db/client";
import { toCsv } from "../../infra/csv";

/**
 * I02 解决率口径：分母排除待处理。
 * closed = total - pending；分母为 0 时返回 null（前端显示「—」，避免误导为 0% 或 100%）。
 */
export function computeResolutionRate(resolved: number, total: number, pending: number): {
  closed: number;
  resolutionRate: number | null;
} {
  const closed = Math.max(0, total - pending);
  if (closed === 0) return { closed: 0, resolutionRate: null };
  return {
    closed,
    resolutionRate: Math.round((resolved / closed) * 1000) / 10,
  };
}

export interface DateRangeFilter {
  dateFrom?: string;
  dateTo?: string;
}

function buildTimeWhere(column: string, range: DateRangeFilter): { clause: string; params: string[] } {
  const parts: string[] = [];
  const params: string[] = [];
  if (range.dateFrom?.trim()) {
    parts.push(`${column} >= ?`);
    params.push(`${range.dateFrom.trim()} 00:00:00`);
  }
  if (range.dateTo?.trim()) {
    parts.push(`${column} <= ?`);
    params.push(`${range.dateTo.trim()} 23:59:59`);
  }
  return {
    clause: parts.length ? parts.join(" AND ") : "1 = 1",
    params,
  };
}

export function getAnalyticsSummary(range: DateRangeFilter = {}): AnalyticsSummary {
  const cTime = buildTimeWhere("created_at", range);
  const cAliasTime = buildTimeWhere("c.created_at", range);
  const mTime = buildTimeWhere("created_at", range);
  const rTime = buildTimeWhere("recommend_time", range);
  const fTime = buildTimeWhere("created_at", range);

  // I01 服务概况
  const consultRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN resolution_status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
         SUM(CASE WHEN resolution_status = 'pending' THEN 1 ELSE 0 END) AS pending
       FROM consultation
       WHERE deleted_at IS NULL AND ${cTime.clause}`,
    )
    .get(...cTime.params) as { total: number; resolved: number | null; pending: number | null };

  const totalConsult = consultRow.total ?? 0;
  const resolved = consultRow.resolved ?? 0;
  const pending = consultRow.pending ?? 0;
  const { closed, resolutionRate } = computeResolutionRate(resolved, totalConsult, pending);

  // 推荐概况
  const recRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN sent_status = 'sent' THEN 1 ELSE 0 END) AS sent,
         SUM(CASE WHEN recommend_result = 'purchased' THEN 1 ELSE 0 END) AS purchased
       FROM recommendation
       WHERE ${rTime.clause}`,
    )
    .get(...rTime.params) as { total: number; sent: number | null; purchased: number | null };

  // QA 匹配与采用概况
  const matchRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN adopted = 1 THEN 1 ELSE 0 END) AS adopted
       FROM qa_match
       WHERE ${mTime.clause}`,
    )
    .get(...mTime.params) as { total: number; adopted: number | null };

  const qaMatchCount = matchRow.total ?? 0;
  const qaAdoptCount = matchRow.adopted ?? 0;
  const qaAdoptRate = qaMatchCount > 0 ? Math.round((qaAdoptCount / qaMatchCount) * 1000) / 10 : null;

  // 知识缺口/反馈待处理数
  const gapCountRow = db
    .prepare(`SELECT COUNT(*) AS c FROM answer_feedback WHERE ${fTime.clause}`)
    .get(...fTime.params) as { c: number };

  const overview: AnalyticsOverview = {
    dateFrom: range.dateFrom?.trim() || "",
    dateTo: range.dateTo?.trim() || "",
    totalConsult,
    resolved,
    pending,
    closed,
    resolutionRate,
    totalRecommendations: recRow.total ?? 0,
    sentRecommendations: recRow.sent ?? 0,
    purchasedRecommendations: recRow.purchased ?? 0,
    qaMatchCount,
    qaAdoptCount,
    qaAdoptRate,
    gapFeedbackCount: gapCountRow.c ?? 0,
  };

  // I03 渠道分析
  const channelRaw = db
    .prepare(
      `SELECT
         channel,
         COUNT(*) AS total,
         SUM(CASE WHEN resolution_status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
         SUM(CASE WHEN resolution_status = 'pending' THEN 1 ELSE 0 END) AS pending
       FROM consultation
       WHERE deleted_at IS NULL AND ${cTime.clause}
       GROUP BY channel`,
    )
    .all(...cTime.params) as Array<{ channel: Channel; total: number; resolved: number; pending: number }>;

  const channelMap = new Map(channelRaw.map((r) => [r.channel, r]));
  const channels: ChannelAnalyticsRow[] = CHANNELS.map((ch) => {
    const row = channelMap.get(ch);
    const t = row?.total ?? 0;
    const res = row?.resolved ?? 0;
    const pen = row?.pending ?? 0;
    const rate = computeResolutionRate(res, t, pen);
    return {
      channel: ch,
      label: CHANNEL_LABEL[ch],
      total: t,
      resolved: res,
      pending: pen,
      closed: rate.closed,
      resolutionRate: rate.resolutionRate,
    };
  });

  // I04 客服工作分析
  const agentBase = db
    .prepare("SELECT id, name, role FROM agent ORDER BY id ASC")
    .all() as Array<{ id: string; name: string; role: AgentRole }>;

  const agentConsultRaw = db
    .prepare(
      `SELECT
         c.agent_id AS agent_id,
         COUNT(*) AS total,
         SUM(CASE WHEN c.resolution_status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
         SUM(CASE WHEN c.resolution_status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN c.adopted_answer IS NOT NULL AND TRIM(c.adopted_answer) <> '' THEN 1 ELSE 0 END) AS adopted
       FROM consultation c
       WHERE c.deleted_at IS NULL AND ${cAliasTime.clause}
       GROUP BY c.agent_id`,
    )
    .all(...cAliasTime.params) as Array<{
    agent_id: string;
    total: number;
    resolved: number;
    pending: number;
    adopted: number;
  }>;

  const agentRecRaw = db
    .prepare(
      `SELECT
         agent_id,
         COUNT(*) AS total,
         SUM(CASE WHEN sent_status = 'sent' THEN 1 ELSE 0 END) AS sent,
         SUM(CASE WHEN recommend_result = 'purchased' THEN 1 ELSE 0 END) AS purchased
       FROM recommendation
       WHERE ${rTime.clause}
       GROUP BY agent_id`,
    )
    .all(...rTime.params) as Array<{ agent_id: string; total: number; sent: number; purchased: number }>;

  const cMap = new Map(agentConsultRaw.map((r) => [r.agent_id, r]));
  const rMap = new Map(agentRecRaw.map((r) => [r.agent_id, r]));

  const agents: AgentAnalyticsRow[] = agentBase.map((a) => {
    const c = cMap.get(a.id);
    const r = rMap.get(a.id);
    const t = c?.total ?? 0;
    const res = c?.resolved ?? 0;
    const pen = c?.pending ?? 0;
    const rate = computeResolutionRate(res, t, pen);
    return {
      agentId: a.id,
      agentName: a.name,
      role: a.role,
      totalConsult: t,
      resolved: res,
      pending: pen,
      closed: rate.closed,
      resolutionRate: rate.resolutionRate,
      qaAdopted: c?.adopted ?? 0,
      recommendCount: r?.total ?? 0,
      sentRecommendCount: r?.sent ?? 0,
      purchasedRecommendCount: r?.purchased ?? 0,
    };
  });

  // I05 知识库效果：QA 排行 + 知识盲区/反馈清单
  const topQaRaw = db
    .prepare(
      `SELECT
         q.id AS qa_id,
         q.question AS question,
         q.category AS category,
         q.used_count AS used_count,
         COUNT(m.id) AS match_count,
         SUM(CASE WHEN m.adopted = 1 THEN 1 ELSE 0 END) AS adopt_count
       FROM qa q
       LEFT JOIN qa_match m ON m.qa_id = q.id AND (${mTime.clause.replace(/created_at/g, "m.created_at")})
       WHERE q.status = 'published'
       GROUP BY q.id
       ORDER BY adopt_count DESC, q.used_count DESC, match_count DESC
       LIMIT 15`,
    )
    .all(...mTime.params) as Array<{
    qa_id: string;
    question: string;
    category: string;
    used_count: number;
    match_count: number;
    adopt_count: number | null;
  }>;

  const topQa: QaEffectRow[] = topQaRaw.map((r) => {
    const mc = r.match_count ?? 0;
    const ac = r.adopt_count ?? 0;
    return {
      qaId: r.qa_id,
      question: r.question,
      category: r.category,
      matchCount: mc,
      adoptCount: ac,
      adoptRate: mc > 0 ? Math.round((ac / mc) * 1000) / 10 : null,
      usedCount: r.used_count ?? 0,
    };
  });

  const gapRaw = db
    .prepare(
      `SELECT * FROM answer_feedback
       WHERE ${fTime.clause}
       ORDER BY handled ASC, created_at DESC
       LIMIT 30`,
    )
    .all(...fTime.params) as Array<{
    id: number;
    type: FeedbackType;
    query_text: string;
    answer_text: string | null;
    answer_mode: string | null;
    qa_id: string | null;
    consultation_no: string | null;
    note: string | null;
    operator: string;
    handled: number;
    created_at: string;
  }>;

  const gapQuestions: FeedbackItem[] = gapRaw.map((r) => ({
    id: r.id,
    type: r.type,
    queryText: r.query_text,
    answerText: r.answer_text,
    answerMode: r.answer_mode,
    qaId: r.qa_id,
    consultationNo: r.consultation_no,
    note: r.note,
    operator: r.operator,
    handled: r.handled === 1,
    createdAt: r.created_at,
  }));

  // 每日趋势
  const trendRaw = db
    .prepare(
      `SELECT
         SUBSTR(created_at, 1, 10) AS d,
         COUNT(*) AS total,
         SUM(CASE WHEN resolution_status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
         SUM(CASE WHEN resolution_status = 'pending' THEN 1 ELSE 0 END) AS pending
       FROM consultation
       WHERE deleted_at IS NULL AND ${cTime.clause}
       GROUP BY d
       ORDER BY d ASC
       LIMIT 60`,
    )
    .all(...cTime.params) as Array<{ d: string; total: number; resolved: number; pending: number }>;

  const trend: DailyTrendRow[] = trendRaw.map((r) => ({
    date: r.d,
    total: r.total,
    resolved: r.resolved ?? 0,
    pending: r.pending ?? 0,
  }));

  return { overview, channels, agents, topQa, gapQuestions, trend };
}

export interface DrilldownQuery extends DateRangeFilter {
  channel?: string;
  agentId?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

/** I07 指标下钻：与汇总查询共用同一套过滤条件，确保总条数与看板数字 1:1 可核对 */
export function drilldownConsultations(query: DrilldownQuery): {
  items: ConsultationItem[];
  total: number;
  page: number;
  pageSize: number;
} {
  const where: string[] = ["c.deleted_at IS NULL"];
  const params: Array<string | number> = [];

  if (query.dateFrom?.trim()) {
    where.push("c.created_at >= ?");
    params.push(`${query.dateFrom.trim()} 00:00:00`);
  }
  if (query.dateTo?.trim()) {
    where.push("c.created_at <= ?");
    params.push(`${query.dateTo.trim()} 23:59:59`);
  }
  if (query.channel && query.channel !== "all") {
    where.push("c.channel = ?");
    params.push(query.channel);
  }
  if (query.agentId && query.agentId !== "all") {
    where.push("c.agent_id = ?");
    params.push(query.agentId);
  }
  if (query.status && query.status !== "all") {
    where.push("c.resolution_status = ?");
    params.push(query.status);
  }

  const whereSql = `WHERE ${where.join(" AND ")}`;
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS c FROM consultation c ${whereSql}`)
    .get(...params) as { c: number };

  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 20));
  const offset = (page - 1) * pageSize;

  const rows = db
    .prepare(
      `SELECT c.*, a.name AS agent_name
       FROM consultation c
       LEFT JOIN agent a ON a.id = c.agent_id
       ${whereSql}
       ORDER BY c.created_at DESC, c.no DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, offset) as Array<{
    no: string;
    question: string;
    channel: Channel;
    customer_label: string | null;
    agent_id: string;
    agent_name: string | null;
    matched_qa_ids: string;
    adopted_answer: string | null;
    resolution_status: ResolutionStatus;
    resolved_at: string | null;
    resolution_note: string | null;
    created_at: string;
    updated_at: string;
  }>;

  const items: ConsultationItem[] = rows.map((r) => {
    let matchedQaIds: string[] = [];
    try {
      const parsed: unknown = JSON.parse(r.matched_qa_ids);
      if (Array.isArray(parsed)) matchedQaIds = parsed.map(String);
    } catch {
      matchedQaIds = [];
    }
    return {
      no: r.no,
      question: r.question,
      channel: r.channel,
      customerLabel: r.customer_label,
      agentId: r.agent_id,
      agentName: r.agent_name ?? undefined,
      matchedQaIds,
      adoptedAnswer: r.adopted_answer,
      resolutionStatus: r.resolution_status,
      resolvedAt: r.resolved_at,
      resolutionNote: r.resolution_note,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });

  return { items, total: totalRow.c, page, pageSize };
}

export function buildAnalyticsExportCsv(range: DateRangeFilter): string {
  const data = getAnalyticsSummary(range);
  const fmtRate = (v: number | null) => (v === null ? "—" : `${v}%`);
  const rows: string[][] = [
    ["[服务概况]", `统计区间：${range.dateFrom || "全部"} ~ ${range.dateTo || "至今"}`, "", "", "", "", ""],
    [
      "总咨询量",
      String(data.overview.totalConsult),
      "已解决",
      String(data.overview.resolved),
      "待处理",
      String(data.overview.pending),
      `解决率(排除待处理)：${fmtRate(data.overview.resolutionRate)}`,
    ],
    ["", "", "", "", "", "", ""],
    ["[渠道分析]", "渠道", "咨询量", "已解决", "待处理", "解决率", ""],
    ...data.channels.map((c) => [
      "渠道",
      c.label,
      String(c.total),
      String(c.resolved),
      String(c.pending),
      fmtRate(c.resolutionRate),
      "",
    ]),
    ["", "", "", "", "", "", ""],
    ["[客服工作分析]", "客服", "咨询量", "已解决", "解决率", "采用答案数", "商品推荐(已发/已购)"],
    ...data.agents.map((a) => [
      a.agentId,
      a.agentName,
      String(a.totalConsult),
      String(a.resolved),
      fmtRate(a.resolutionRate),
      String(a.qaAdopted),
      `${a.recommendCount} (${a.sentRecommendCount}/${a.purchasedRecommendCount})`,
    ]),
    ["", "", "", "", "", "", ""],
    ["[知识盲区与反馈]", "类型", "客户问题", "操作人", "状态", "时间", ""],
    ...data.gapQuestions.map((g) => [
      String(g.id),
      FEEDBACK_TYPE_LABEL[g.type] ?? g.type,
      g.queryText,
      g.operator,
      g.handled ? "已处理" : "待处理",
      g.createdAt,
      "",
    ]),
  ];

  return toCsv(["维度", "项目", "指标1", "指标2", "指标3", "指标4", "备注"], rows);
}
