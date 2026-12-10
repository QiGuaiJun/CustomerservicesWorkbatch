import {
  nowText,
  type Agent,
  type RecommendationItem,
  type RecommendResult,
  type SendChannel,
  type SentStatus,
} from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { HttpError } from "../../infra/http";
import { recordOutbox } from "../../infra/outbox";
import { nextBizNo } from "../../infra/seq";
import { getProduct } from "../product/product.repo";

interface RecommendationRow {
  no: string;
  consultation_no: string | null;
  youzan_product_id: string;
  product_name_snapshot: string;
  product_spec_snapshot: string;
  price_snapshot: number;
  product_url: string;
  agent_id: string;
  agent_name?: string | null;
  recommend_time: string;
  sent_status: SentStatus;
  send_channel: SendChannel | null;
  recommend_script: string;
  recommend_result: RecommendResult;
  copied_script_count: number;
  copied_link_count: number;
  updated_at: string;
  sync_state: RecommendationItem["syncState"];
}

function toRecommendation(row: RecommendationRow): RecommendationItem {
  return {
    no: row.no,
    consultationNo: row.consultation_no,
    youzanProductId: row.youzan_product_id,
    productNameSnapshot: row.product_name_snapshot,
    productSpecSnapshot: row.product_spec_snapshot,
    priceSnapshot: Number(row.price_snapshot),
    productUrl: row.product_url,
    agentId: row.agent_id,
    agentName: row.agent_name ?? undefined,
    recommendTime: row.recommend_time,
    sentStatus: row.sent_status,
    sendChannel: row.send_channel,
    recommendScript: row.recommend_script,
    recommendResult: row.recommend_result,
    copiedScriptCount: row.copied_script_count,
    copiedLinkCount: row.copied_link_count,
    updatedAt: row.updated_at,
    syncState: row.sync_state,
  };
}

export interface RecommendationQuery {
  keyword?: string;
  consultationNo?: string;
  agentId?: string;
  sentStatus?: string;
  recommendResult?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export function listRecommendations(query: RecommendationQuery = {}): {
  items: RecommendationItem[];
  total: number;
} {
  const where: string[] = [];
  const params: Array<string | number> = [];

  if (query.consultationNo?.trim()) {
    where.push("r.consultation_no = ?");
    params.push(query.consultationNo.trim());
  }
  if (query.agentId && query.agentId !== "all") {
    where.push("r.agent_id = ?");
    params.push(query.agentId);
  }
  if (query.sentStatus && query.sentStatus !== "all") {
    where.push("r.sent_status = ?");
    params.push(query.sentStatus);
  }
  if (query.recommendResult && query.recommendResult !== "all") {
    where.push("r.recommend_result = ?");
    params.push(query.recommendResult);
  }
  if (query.dateFrom?.trim()) {
    where.push("r.recommend_time >= ?");
    params.push(`${query.dateFrom.trim()} 00:00:00`);
  }
  if (query.dateTo?.trim()) {
    where.push("r.recommend_time <= ?");
    params.push(`${query.dateTo.trim()} 23:59:59`);
  }
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim()}%`;
    where.push(
      "(r.no LIKE ? OR r.consultation_no LIKE ? OR r.youzan_product_id LIKE ? OR r.product_name_snapshot LIKE ?)",
    );
    params.push(kw, kw, kw, kw);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS c FROM recommendation r ${whereSql}`)
    .get(...params) as { c: number };

  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, query.pageSize ?? 20));
  const offset = (page - 1) * pageSize;

  const rows = db
    .prepare(
      `SELECT r.*, a.name AS agent_name
       FROM recommendation r
       LEFT JOIN agent a ON a.id = r.agent_id
       ${whereSql}
       ORDER BY r.recommend_time DESC, r.no DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, offset) as unknown as RecommendationRow[];

  return {
    items: rows.map(toRecommendation),
    total: totalRow.c,
  };
}

export function getRecommendation(no: string): RecommendationItem | null {
  const row = db
    .prepare(
      `SELECT r.*, a.name AS agent_name
       FROM recommendation r
       LEFT JOIN agent a ON a.id = r.agent_id
       WHERE r.no = ?`,
    )
    .get(no) as RecommendationRow | undefined;
  return row ? toRecommendation(row) : null;
}

export interface CreateRecommendationInput {
  youzanProductId: string;
  consultationNo?: string | null;
  recommendScript?: string;
  agentId: string;
}

export function createRecommendation(input: CreateRecommendationInput): RecommendationItem {
  const product = getProduct(input.youzanProductId);
  if (!product) {
    throw new HttpError(404, `商品 ${input.youzanProductId} 不存在`, "product_not_found");
  }

  const no = withTransaction((): string => {
    const bizNo = nextBizNo("recommendation");
    const now = nowText();
    db.prepare(
      `INSERT INTO recommendation
        (no, consultation_no, youzan_product_id, product_name_snapshot, product_spec_snapshot, price_snapshot,
         product_url, agent_id, recommend_time, sent_status, send_channel, recommend_script, recommend_result,
         copied_script_count, copied_link_count, updated_at, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unsent', NULL, ?, 'no_feedback', 0, 0, ?, 'dirty')`,
    ).run(
      bizNo,
      input.consultationNo?.trim() || null,
      product.youzanProductId,
      product.productName,
      product.spec,
      product.price,
      product.productUrl,
      input.agentId,
      now,
      (input.recommendScript ?? "").trim(),
      now,
    );
    recordOutbox("recommendation", bizNo, "insert");
    return bizNo;
  });

  return getRecommendation(no)!;
}

/**
 * 独立打点：记录复制话术或复制链接。
 * 硬性红线：复制动作绝不修改 sent_status 或 recommend_result。
 */
export function recordRecommendationCopy(no: string, target: "script" | "link"): RecommendationItem {
  const current = getRecommendation(no);
  if (!current) throw new HttpError(404, "推荐记录不存在", "not_found");

  const col = target === "script" ? "copied_script_count" : "copied_link_count";
  withTransaction(() => {
    db.prepare(
      `UPDATE recommendation
       SET ${col} = ${col} + 1, updated_at = ?, sync_state = 'dirty'
       WHERE no = ?`,
    ).run(nowText(), no);
    recordOutbox("recommendation", no, "update");
  });

  return getRecommendation(no)!;
}

export interface UpdateRecommendationPatch {
  recommendScript?: string;
  sentStatus?: SentStatus;
  sendChannel?: SendChannel | null;
  recommendResult?: RecommendResult;
}

/**
 * 更新推荐记录。
 * 硬性红线：
 * - 已复制 / 已发送 / 已购买 三态独立，绝不互相赋值；
 * - 标记 sentStatus = 'sent' 时必须指定 sendChannel。
 */
export function updateRecommendation(
  no: string,
  patch: UpdateRecommendationPatch,
  operator: Agent,
): RecommendationItem {
  const current = getRecommendation(no);
  if (!current) throw new HttpError(404, "推荐记录不存在", "not_found");
  if (operator.role !== "manager" && current.agentId !== operator.id) {
    throw new HttpError(403, "只能修改本人的推荐记录", "forbidden");
  }

  const nextSentStatus = patch.sentStatus ?? current.sentStatus;
  let nextSendChannel = patch.sendChannel !== undefined ? patch.sendChannel : current.sendChannel;
  if (nextSentStatus === "sent" && !nextSendChannel) {
    throw new HttpError(400, "标记「已发送」时必须选择发送渠道", "send_channel_required");
  }
  if (nextSentStatus === "unsent" && patch.sentStatus === "unsent") {
    nextSendChannel = null;
  }

  const nextResult = patch.recommendResult ?? current.recommendResult;
  const nextScript = patch.recommendScript !== undefined ? patch.recommendScript : current.recommendScript;

  withTransaction(() => {
    db.prepare(
      `UPDATE recommendation
       SET recommend_script = ?, sent_status = ?, send_channel = ?, recommend_result = ?,
           updated_at = ?, sync_state = 'dirty'
       WHERE no = ?`,
    ).run(nextScript, nextSentStatus, nextSendChannel, nextResult, nowText(), no);
    recordOutbox("recommendation", no, "update");
  });

  return getRecommendation(no)!;
}
