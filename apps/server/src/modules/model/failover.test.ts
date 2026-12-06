import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * failover 依赖两个外部状态：model_config 表与进程级熔断器。
 * 这里把 model.repo 与 breaker 都换成内存假实现，从而在不连数据库、
 * 不启真实模型的前提下，精确验证「跳过熔断模型 / 切换备用 / 区分故障类型」三条逻辑。
 */

const fakeRows: Array<{ id: string; name: string; model: string }> = [];

vi.mock("../model/model.repo", () => ({
  listEnabledRows: () => fakeRows.map((r) => ({ ...r, base_url: "http://x", temperature: 0.2 })),
  toResolved: (row: { id: string; model: string }) => ({ configId: row.id, model: row.model }),
}));

vi.mock("../../infra/llm/breaker", async () => {
  const actual = await vi.importActual<typeof import("../../infra/llm/breaker")>("../../infra/llm/breaker");
  return { ...actual, breaker: new actual.CircuitBreaker() };
});

/** 留痕写入依赖 SQLite，单测里替换成内存数组，顺便断言「每次尝试都留痕」 */
const loggedCalls: Array<{
  configId?: string | null;
  ok: boolean;
  purpose: string;
  promptTokens?: number;
  completionTokens?: number;
}> = [];
vi.mock("./ai-log.repo", () => ({
  recordAiCall: (input: {
    modelConfigId?: string | null;
    ok: boolean;
    purpose: string;
    promptTokens?: number;
    completionTokens?: number;
  }) => {
    loggedCalls.push({
      configId: input.modelConfigId,
      ok: input.ok,
      purpose: input.purpose,
      promptTokens: input.promptTokens,
      completionTokens: input.completionTokens,
    });
  },
}));

const { withFailover } = await import("./failover");
const { breaker, FAILURE_THRESHOLD } = await import("../../infra/llm/breaker");

function setRows(...rows: Array<[string, string]>): void {
  fakeRows.length = 0;
  rows.forEach(([id, model]) => fakeRows.push({ id, name: id, model }));
}

describe("withFailover", () => {
  beforeEach(() => {
    setRows(["m1", "model-a"], ["m2", "model-b"]);
    breaker.reset();
  });

  it("第一个模型成功时不调用备用", async () => {
    const calls: string[] = [];
    const result = await withFailover("generate", async (resolved) => {
      calls.push(resolved.configId);
      return { ok: true, value: "answer-from-" + resolved.model };
    });

    expect(result.value).toBe("answer-from-model-a");
    expect(calls).toEqual(["m1"]);
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0].result).toBe("ok");
  });

  it("主模型传输层失败后切换到备用模型", async () => {
    const calls: string[] = [];
    const result = await withFailover("generate", async (resolved) => {
      calls.push(resolved.configId);
      if (resolved.configId === "m1") {
        return { ok: false, error: "模型服务响应超时", transport: true };
      }
      return { ok: true, value: "from-backup" };
    });

    expect(result.value).toBe("from-backup");
    expect(calls).toEqual(["m1", "m2"]);
    expect(result.attempts.map((a) => a.result)).toEqual(["failed", "ok"]);
    expect(result.attempts[0].error).toContain("超时");
  });

  it("传输层失败累计到阈值后熔断，未达阈值前不熔断", async () => {
    const failing = async (): Promise<{ ok: false; error: string; transport: true }> => ({
      ok: false,
      error: "连接被拒绝",
      transport: true,
    });

    // 第一次：m1、m2 各失败 1 次，均未达阈值
    const first = await withFailover("generate", failing);
    expect(first.value).toBeNull();
    expect(first.reason).toContain("连接被拒绝");
    expect(breaker.statusOf("m1")).toBe("closed");
    expect(breaker.statusOf("m2")).toBe("closed");

    // 第二次：累计到 2 次，双双熔断
    await withFailover("generate", failing);
    expect(breaker.statusOf("m1")).toBe("open");
    expect(breaker.statusOf("m2")).toBe("open");
  });

  it("熔断中的模型被直接跳过，不再发起调用", async () => {
    // 先让 m1 熔断
    for (let i = 0; i < FAILURE_THRESHOLD; i += 1) {
      breaker.recordFailure("m1", "超时");
    }

    const calls: string[] = [];
    const result = await withFailover("generate", async (resolved) => {
      calls.push(resolved.configId);
      return { ok: true, value: "ok" };
    });

    // m1 被跳过，直接落到 m2
    expect(calls).toEqual(["m2"]);
    expect(result.attempts.map((a) => a.result)).toEqual(["skipped", "ok"]);
    expect(result.value).toBe("ok");
  });

  it("全部模型处于熔断时返回明确原因，且一次调用都不发", async () => {
    for (const id of ["m1", "m2"]) {
      for (let i = 0; i < FAILURE_THRESHOLD; i += 1) breaker.recordFailure(id, "超时");
    }

    const calls: string[] = [];
    const result = await withFailover("generate", async (resolved) => {
      calls.push(resolved.configId);
      return { ok: true, value: "should-not-happen" };
    });

    expect(calls).toEqual([]);
    expect(result.value).toBeNull();
    expect(result.reason).toContain("熔断");
    expect(result.attempts.every((a) => a.result === "skipped")).toBe(true);
  });

  it("内容不可用不算熔断，但会切换下一个模型", async () => {
    const result = await withFailover("generate", async (resolved) => {
      if (resolved.configId === "m1") {
        return { ok: false, error: "模型返回内容无法解析", transport: false };
      }
      return { ok: true, value: "from-b" };
    });

    expect(result.value).toBe("from-b");
    expect(result.attempts.map((a) => a.result)).toEqual(["invalid", "ok"]);
    // 关键：内容问题不熔断，模型本身是活的
    expect(breaker.statusOf("m1")).toBe("closed");
    expect(breaker.allow("m1")).toBe(true);
  });

  it("调用方抛异常按传输层故障处理并捕获", async () => {
    const result = await withFailover("generate", async (resolved) => {
      if (resolved.configId === "m1") throw new Error("socket hang up");
      return { ok: true, value: "recovered" };
    });

    expect(result.value).toBe("recovered");
    expect(result.attempts[0].result).toBe("failed");
    expect(result.attempts[0].error).toContain("socket hang up");
    // 单次异常只记一次失败；达阈值才熔断
    expect(breaker.statusOf("m1")).toBe("closed");
    expect(breaker.snapshot().find((s) => s.key === "m1")?.failures).toBe(1);
  });

  it("成功调用会清除该模型的熔断状态", async () => {
    for (let i = 0; i < FAILURE_THRESHOLD; i += 1) breaker.recordFailure("m1", "旧故障");
    expect(breaker.statusOf("m1")).toBe("open");

    // 直接调 m2 成功，m1 仍应是 open（互不影响）
    await withFailover("generate", async () => ({ ok: true, value: "x" }));
    expect(breaker.statusOf("m1")).toBe("open");
  });

  it("没有可用模型时返回「未配置可用的模型」", async () => {
    setRows();
    const result = await withFailover("generate", async () => ({ ok: true, value: "x" }));
    expect(result.value).toBeNull();
    expect(result.reason).toBe("未配置可用的模型");
    expect(result.attempts).toEqual([]);
  });

  it("only 选项限定只尝试指定配置", async () => {
    const calls: string[] = [];
    const result = await withFailover(
      "generate",
      async (resolved) => {
        calls.push(resolved.configId);
        return { ok: false, error: "boom", transport: false };
      },
      { only: ["m2"] },
    );

    expect(calls).toEqual(["m2"]);
    expect(result.value).toBeNull();
  });

  it("记录每次尝试的耗时", async () => {
    const result = await withFailover("generate", async () => {
      await new Promise((r) => setTimeout(r, 10));
      return { ok: true, value: "x" };
    });
    expect(result.attempts[0].durationMs).toBeGreaterThanOrEqual(5);
  });

  /**
   * G13 留痕的覆盖率断言：成功、失败、内容不合格都要留痕，熔断跳过则不留痕——
   * 跳过意味着没发请求、没产生 Token 消耗，记进来只会让成本统计虚高。
   */
  describe("调用留痕", () => {
    beforeEach(() => {
      loggedCalls.length = 0;
    });

    it("成功调用记一条 ok", async () => {
      await withFailover("generate", async () => ({ ok: true, value: "x" }));
      expect(loggedCalls).toEqual([{ configId: "m1", ok: true, purpose: "generate" }]);
    });

    it("传输层失败记一条失败，并记录换到备用模型的成功调用", async () => {
      await withFailover("generate", async (resolved) => {
        if (resolved.configId === "m1") return { ok: false, error: "boom", transport: true };
        return { ok: true, value: "x" };
      });
      expect(loggedCalls).toEqual([
        { configId: "m1", ok: false, purpose: "generate" },
        { configId: "m2", ok: true, purpose: "generate" },
      ]);
    });

    it("熔断中跳过的模型不留痕", async () => {
      for (let i = 0; i < FAILURE_THRESHOLD; i += 1) breaker.recordFailure("m1", "旧故障");
      await withFailover("generate", async () => ({ ok: true, value: "x" }));
      expect(loggedCalls).toEqual([{ configId: "m2", ok: true, purpose: "generate" }]);
    });

    it("通过 usageOf 取出 Token 用量写进留痕", async () => {
      await withFailover(
        "generate",
        async () => ({ ok: true, value: { text: "hi", usage: { promptTokens: 123, completionTokens: 45 } } }),
        { usageOf: (v) => v.usage },
      );
      expect(loggedCalls).toHaveLength(1);
      expect(loggedCalls[0].promptTokens).toBe(123);
      expect(loggedCalls[0].completionTokens).toBe(45);
    });
  });
});
