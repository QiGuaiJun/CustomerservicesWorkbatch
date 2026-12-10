import { beforeEach, describe, expect, it, vi } from "vitest";

const memDb = vi.hoisted(() => {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as {
    DatabaseSync: new (path: string) => { exec: (sql: string) => void; prepare: (sql: string) => any };
  };
  return new DatabaseSync(":memory:");
});

vi.mock("../../db/client", () => ({
  db: memDb,
  dbPath: ":memory:",
  projectRoot: process.cwd(),
  withTransaction<T>(fn: () => T): T {
    memDb.exec("BEGIN");
    try {
      const r = fn();
      memDb.exec("COMMIT");
      return r;
    } catch (err) {
      memDb.exec("ROLLBACK");
      throw err;
    }
  },
}));

import { migrate } from "../../db/migrate";
import { computeResolutionRate, drilldownConsultations, getAnalyticsSummary } from "./analytics.repo";

beforeEach(() => {
  migrate();
  memDb.exec(
    "DELETE FROM consultation; DELETE FROM agent; DELETE FROM qa; DELETE FROM qa_match; DELETE FROM recommendation; DELETE FROM answer_feedback;",
  );
  memDb
    .prepare("INSERT INTO agent (id, name, role, status, created_at) VALUES (?, ?, ?, 'active', '2026-12-01 00:00:00')")
    .run("A001", "小李", "agent");
  memDb
    .prepare("INSERT INTO agent (id, name, role, status, created_at) VALUES (?, ?, ?, 'active', '2026-12-01 00:00:00')")
    .run("A002", "小王", "agent");
});

describe("analytics 口径与下钻对账", () => {
  it("I02 解决率分母严格排除待处理，分母为 0 时返回 null", () => {
    expect(computeResolutionRate(0, 5, 5)).toEqual({ closed: 0, resolutionRate: null });
    expect(computeResolutionRate(3, 5, 2)).toEqual({ closed: 3, resolutionRate: 100 });
    expect(computeResolutionRate(2, 6, 3)).toEqual({ closed: 3, resolutionRate: 66.7 });
  });

  it("汇总指标排除软删除记录，且与下钻明细总数 1:1 一致", () => {
    const insert = memDb.prepare(
      `INSERT INTO consultation
        (no, question, channel, agent_id, matched_qa_ids, adopted_answer, resolution_status, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, '[]', ?, ?, ?, ?, ?)`,
    );
    insert.run("ZX-1", "问题1", "wecom", "A001", "答案1", "resolved", "2026-12-05 10:00:00", "2026-12-05 10:00:00", null);
    insert.run("ZX-2", "问题2", "wecom", "A001", null, "pending", "2026-12-05 11:00:00", "2026-12-05 11:00:00", null);
    insert.run("ZX-3", "问题3", "wechat", "A002", "答案3", "resolved", "2026-12-06 09:00:00", "2026-12-06 09:00:00", null);
    // 软删除记录不得计入统计与下钻
    insert.run("ZX-DEL", "已删问题", "wecom", "A001", null, "resolved", "2026-12-05 12:00:00", "2026-12-05 12:00:00", "2026-12-05 13:00:00");

    const summary = getAnalyticsSummary({ dateFrom: "2026-12-05", dateTo: "2026-12-06" });
    expect(summary.overview.totalConsult).toBe(3);
    expect(summary.overview.resolved).toBe(2);
    expect(summary.overview.pending).toBe(1);
    expect(summary.overview.closed).toBe(2);
    expect(summary.overview.resolutionRate).toBe(100);

    // 与下钻 1:1 核对
    const drillAll = drilldownConsultations({ dateFrom: "2026-12-05", dateTo: "2026-12-06" });
    expect(drillAll.total).toBe(summary.overview.totalConsult);

    const wecomStat = summary.channels.find((c) => c.channel === "wecom")!;
    const drillWecom = drilldownConsultations({ dateFrom: "2026-12-05", dateTo: "2026-12-06", channel: "wecom" });
    expect(drillWecom.total).toBe(wecomStat.total);
    expect(wecomStat.total).toBe(2);

    const a1Stat = summary.agents.find((a) => a.agentId === "A001")!;
    const drillA1Pending = drilldownConsultations({
      dateFrom: "2026-12-05",
      dateTo: "2026-12-06",
      agentId: "A001",
      status: "pending",
    });
    expect(drillA1Pending.total).toBe(a1Stat.pending);
    expect(a1Stat.qaAdopted).toBe(1);
  });
});
