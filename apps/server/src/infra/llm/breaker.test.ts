import { beforeEach, describe, expect, it } from "vitest";
import { CircuitBreaker, FAILURE_THRESHOLD, COOLDOWN_MS } from "./breaker";

describe("CircuitBreaker", () => {
  let breaker: CircuitBreaker;
  const key = "MDL-test";

  beforeEach(() => {
    breaker = new CircuitBreaker();
  });

  it("初始为 closed 且允许调用", () => {
    expect(breaker.statusOf(key)).toBe("closed");
    expect(breaker.allow(key)).toBe(true);
  });

  it("失败未达阈值时仍为 closed", () => {
    for (let i = 0; i < FAILURE_THRESHOLD - 1; i += 1) {
      breaker.recordFailure(key, `err${i}`, 1000);
    }
    expect(breaker.statusOf(key, 1000)).toBe("closed");
    expect(breaker.allow(key, 1000)).toBe(true);
  });

  it("连续失败达到阈值后熔断为 open 并拒绝调用", () => {
    for (let i = 0; i < FAILURE_THRESHOLD; i += 1) {
      breaker.recordFailure(key, "模型服务响应超时", 1000);
    }
    expect(breaker.statusOf(key, 1000)).toBe("open");
    expect(breaker.allow(key, 1000)).toBe(false);
  });

  it("冷却期结束后转为 half-open 放行探测", () => {
    for (let i = 0; i < FAILURE_THRESHOLD; i += 1) {
      breaker.recordFailure(key, "boom", 1000);
    }
    const justBefore = 1000 + COOLDOWN_MS - 1;
    expect(breaker.statusOf(key, justBefore)).toBe("open");
    expect(breaker.allow(key, justBefore)).toBe(false);

    const afterCooldown = 1000 + COOLDOWN_MS;
    expect(breaker.statusOf(key, afterCooldown)).toBe("half-open");
    expect(breaker.allow(key, afterCooldown)).toBe(true);
  });

  it("成功调用清零失败计数并关闭熔断", () => {
    for (let i = 0; i < FAILURE_THRESHOLD; i += 1) {
      breaker.recordFailure(key, "boom", 1000);
    }
    expect(breaker.statusOf(key, 1000)).toBe("open");

    breaker.recordSuccess(key);
    expect(breaker.statusOf(key, 1000)).toBe("closed");
    expect(breaker.allow(key, 1000)).toBe(true);
  });

  it("half-open 下探测失败会重新计时冷却", () => {
    for (let i = 0; i < FAILURE_THRESHOLD; i += 1) {
      breaker.recordFailure(key, "boom", 1000);
    }
    const halfOpenAt = 1000 + COOLDOWN_MS;
    expect(breaker.statusOf(key, halfOpenAt)).toBe("half-open");

    breaker.recordFailure(key, "探测失败", halfOpenAt);
    // 重新进入 open，冷却从探测失败时刻起算
    expect(breaker.statusOf(key, halfOpenAt + 1)).toBe("open");
    expect(breaker.statusOf(key, halfOpenAt + COOLDOWN_MS)).toBe("half-open");
  });

  it("不同 key 的状态互不影响", () => {
    for (let i = 0; i < FAILURE_THRESHOLD; i += 1) {
      breaker.recordFailure("MDL-a", "boom", 1000);
    }
    expect(breaker.statusOf("MDL-a", 1000)).toBe("open");
    expect(breaker.statusOf("MDL-b", 1000)).toBe("closed");
    expect(breaker.allow("MDL-b", 1000)).toBe(true);
  });

  it("snapshot 暴露剩余冷却时间与错误信息", () => {
    for (let i = 0; i < FAILURE_THRESHOLD; i += 1) {
      breaker.recordFailure(key, "模型服务返回 500", 1000);
    }
    const [snap] = breaker.snapshot(1000);
    expect(snap.key).toBe(key);
    expect(snap.status).toBe("open");
    expect(snap.failures).toBe(FAILURE_THRESHOLD);
    expect(snap.retryAfterMs).toBe(COOLDOWN_MS);
    expect(snap.lastError).toContain("500");

    const [later] = breaker.snapshot(1000 + 60_000);
    expect(later.retryAfterMs).toBe(COOLDOWN_MS - 60_000);
  });

  it("reset 可清除单个或全部状态", () => {
    breaker.recordFailure("a", "x", 1000);
    breaker.recordFailure("b", "y", 1000);
    expect(breaker.snapshot(1000)).toHaveLength(2);

    breaker.reset("a");
    expect(breaker.snapshot(1000).map((s) => s.key)).toEqual(["b"]);

    breaker.reset();
    expect(breaker.snapshot(1000)).toHaveLength(0);
  });
});
