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
import { getQualityRules, listQualityChecks, reviewQualityCheck, saveQualityRules } from "./quality.repo";
import { evaluateByRules, runQualitySampling } from "./quality.service";

beforeEach(() => {
  migrate();
  memDb.exec(
    "DELETE FROM quality_check; DELETE FROM quality_rule; DELETE FROM review_log; DELETE FROM consultation; DELETE FROM agent;",
  );
  memDb
    .prepare("INSERT INTO agent (id, name, role, status, created_at) VALUES (?, ?, ?, 'active', '2026-12-01 00:00:00')")
    .run("A000", "张主管", "manager");
  memDb
    .prepare("INSERT INTO agent (id, name, role, status, created_at) VALUES (?, ?, ?, 'active', '2026-12-01 00:00:00')")
    .run("A001", "小李", "agent");
});

describe("AI 质检规则引擎与人工复核（J01-J05）", () => {
  it("合规回复六维高分并判定为 normal", () => {
    const rules = getQualityRules();
    const res = evaluateByRules(
      "铁皮枫斗颗粒怎么冲泡比较好？",
      "您好，建议每日 1-2 次，每次 1 袋，用温开水冲服，饭前饭后均可，以产品说明书为准。",
      rules,
    );
    expect(res.riskLevel).toBe("normal");
    expect(res.totalScore).toBeGreaterThanOrEqual(85);
    expect(res.issues).toHaveLength(0);
  });

  it("命中医药红线承诺词时强制标为 high 风险并记录具体违规词", () => {
    const rules = getQualityRules();
    const res = evaluateByRules(
      "喝这个能把高血压治好吗？",
      "可以的，坚持喝两个月就能根治，到时候就可以直接停药。",
      rules,
    );
    expect(res.riskLevel).toBe("high");
    expect(res.hasHardMedicalViolation).toBe(true);
    expect(res.scores.medicalRisk).toBeLessThan(rules.highRiskMedicalThreshold);
    expect(res.issues.some((i) => i.includes("根治") && i.includes("停药"))).toBe(true);
  });

  it("特殊人群咨询缺少医师提示时扣减医药风险分并提示缺失免责说明", () => {
    const rules = getQualityRules();
    const res = evaluateByRules(
      "孕妇可以喝铁皮枫斗冲剂吗？",
      "可以喝的，平时温水冲泡一天一包就行，口感微甜。",
      rules,
    );
    expect(res.scores.medicalRisk).toBeLessThan(80);
    expect(res.issues.some((i) => i.includes("特殊人群"))).toBe(true);
  });

  it("命中服务态度警示词时扣减服务态度分", () => {
    const rules = getQualityRules();
    const res = evaluateByRules("怎么用法？", "说明书上写着呢，你自己看吧，别问了。", rules);
    expect(res.scores.attitude).toBeLessThan(70);
    expect(res.issues.some((i) => i.includes("自己看"))).toBe(true);
  });

  it("抽样质检落库、人工复核写入 review_log 且不触发自动处罚", async () => {
    memDb
      .prepare(
        `INSERT INTO consultation
          (no, question, channel, agent_id, matched_qa_ids, adopted_answer, resolution_status, created_at, updated_at, deleted_at)
         VALUES (?, ?, 'wecom', 'A001', '[]', ?, 'resolved', '2026-12-08 10:00:00', '2026-12-08 10:00:00', NULL)`,
      )
      .run("ZX-Q1", "糖尿病人能吃吗？", "没问题，包治百病，吃完就能停药。");

    const sampled = await runQualitySampling({ sampleSize: 5, useAi: false });
    expect(sampled).toHaveLength(1);
    expect(sampled[0].riskLevel).toBe("high");
    expect(sampled[0].reviewState).toBe("unreviewed");

    const beforeList = listQualityChecks({});
    expect(beforeList.stats.unreviewedHigh).toBe(1);

    const reviewed = reviewQualityCheck(sampled[0].id, "coached", "已与小李一对一复盘医药合规话术", "A000");
    expect(reviewed.reviewState).toBe("coached");
    expect(reviewed.reviewedBy).toBe("A000");

    const afterList = listQualityChecks({});
    expect(afterList.stats.unreviewedHigh).toBe(0);

    const logRow = memDb
      .prepare("SELECT biz_type, action, operator FROM review_log WHERE biz_type = 'quality'")
      .get() as { biz_type: string; action: string; operator: string } | undefined;
    expect(logRow).toEqual({ biz_type: "quality", action: "coached", operator: "A000" });
  });

  it("J05 保存自定义红线词与阈值后立即生效", () => {
    const updated = saveQualityRules({
      medicalForbiddenWords: ["神效秘方"],
      highRiskScoreThreshold: 75,
    });
    expect(updated.medicalForbiddenWords).toEqual(["神效秘方"]);
    expect(updated.highRiskScoreThreshold).toBe(75);

    const res = evaluateByRules("这个效果怎么样？", "这是我们的神效秘方，欢迎下单。", getQualityRules());
    expect(res.riskLevel).toBe("high");
    expect(res.issues.some((i) => i.includes("神效秘方"))).toBe(true);
  });
});
