import { nowText } from "@csw/shared";
import { db } from "../db/client";

/**
 * 软删除也走 outbox：WPS 侧需要知道「这条已作废」，
 * 否则导出包永远缺一条，对账时会以为漏了数据。
 */
export type OutboxOp = "insert" | "update" | "delete";

/**
 * 待导出标记（单向导出模型，见 ADR-001）。
 * 本地业务写入与 outbox 记录必须在同一事务内完成，保证「改过的记录一定会出现在下一个导出包」。
 */
export function recordOutbox(tableName: string, bizNo: string, op: OutboxOp): void {
  db.prepare("INSERT INTO outbox (table_name, biz_no, op, created_at) VALUES (?, ?, ?, ?)").run(
    tableName,
    bizNo,
    op,
    nowText(),
  );
}

export function pendingOutboxCount(): number {
  const row = db.prepare("SELECT COUNT(DISTINCT biz_no) AS c FROM outbox WHERE state = 'pending'").get() as {
    c: number;
  };
  return row.c;
}

export interface PendingGroup {
  table: string;
  count: number;
}

export function pendingGroups(): PendingGroup[] {
  const rows = db
    .prepare(
      "SELECT table_name AS name, COUNT(DISTINCT biz_no) AS c FROM outbox WHERE state = 'pending' GROUP BY table_name",
    )
    .all() as unknown as Array<{ name: string; c: number }>;
  return rows.map((r) => ({ table: r.name, count: r.c }));
}

export function pendingBizNos(tableName: string): string[] {
  const rows = db
    .prepare("SELECT DISTINCT biz_no AS no FROM outbox WHERE state = 'pending' AND table_name = ?")
    .all(tableName) as unknown as Array<{ no: string }>;
  return rows.map((r) => r.no);
}

export function lastExportAt(): string | null {
  const row = db.prepare("SELECT MAX(exported_at) AS at FROM outbox").get() as { at: string | null };
  return row.at ?? null;
}

/** 导出成功后统一标记，避免逐条更新导致部分记录状态不一致 */
export function markAllExported(): void {
  const now = nowText();
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE outbox SET state = 'exported', exported_at = ? WHERE state = 'pending'").run(now);
    db.prepare("UPDATE qa SET sync_state = 'exported' WHERE sync_state = 'dirty'").run();
    db.prepare("UPDATE consultation SET sync_state = 'exported' WHERE sync_state = 'dirty'").run();
    db.prepare("UPDATE product SET sync_state = 'exported' WHERE sync_state = 'dirty'").run();
    db.prepare("UPDATE recommendation SET sync_state = 'exported' WHERE sync_state = 'dirty'").run();
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
