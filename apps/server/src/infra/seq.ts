import { db } from "../db/client";
import { formatBizNo, ymd, type IdKind } from "@csw/shared";

/**
 * 编号在本地生成，不依赖 WPS：离线可用、并发安全（单事务内自增）、人工可读。
 * 取号与业务写入必须在同一事务内调用，否则中断会浪费号段（不影响正确性，但会出现跳号）。
 */
export function nextBizNo(kind: IdKind): string {
  const date = ymd();
  const row = db.prepare("SELECT last_no FROM sequence WHERE prefix = ? AND date = ?").get(kind, date) as
    | { last_no: number }
    | undefined;
  const next = (row?.last_no ?? 0) + 1;
  db.prepare(
    `INSERT INTO sequence (prefix, date, last_no) VALUES (?, ?, ?)
     ON CONFLICT(prefix, date) DO UPDATE SET last_no = excluded.last_no`,
  ).run(kind, date, next);
  return formatBizNo(kind, next, new Date());
}
