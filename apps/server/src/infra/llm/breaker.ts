/**
 * 模型熔断器。
 *
 * 目的：本地模型进程挂掉时，每次问答都要等满 150 秒超时，客服侧表现为「点了没反应」。
 * 熔断后同一模型在冷却期内被直接跳过，请求立刻回退到备用模型或「仅检索模式」，
 * 把「慢」换成「快而明确」。
 *
 * 状态机（经典三态）：
 *   closed    正常调用，累计失败
 *   open      失败达到阈值，冷却期内一律拒绝
 *   half-open 冷却期结束，放行一次探测；成功回 closed，失败重新 open
 *
 * 状态只存内存：单进程单实例部署（2~5 人内部工具），重启即重置是可接受的代价，
 * 换成持久化反而要处理「进程崩溃时残留 open 状态」的脏数据。
 */

/** 同一模型连续失败几次触发熔断。与开发方案 §3.1「主模型失败 2 次」一致 */
export const FAILURE_THRESHOLD = 2;
/** 熔断冷却时长。5 分钟后放行一次探测，避免模型恢复后仍长时间不可用 */
export const COOLDOWN_MS = 5 * 60 * 1000;

export type BreakerStatus = "closed" | "open" | "half-open";

interface InternalState {
  failures: number;
  openedAt: number | null;
  lastError: string | null;
  lastFailureAt: number | null;
  totalFailures: number;
  totalSuccesses: number;
}

export interface BreakerSnapshot {
  key: string;
  status: BreakerStatus;
  failures: number;
  openedAt: string | null;
  /** 距离下一次放行探测还剩多少毫秒；非 open 状态为 0 */
  retryAfterMs: number;
  lastError: string | null;
  lastFailureAt: string | null;
  totalFailures: number;
  totalSuccesses: number;
}

function toText(ts: number | null): string | null {
  if (ts === null) return null;
  const d = new Date(ts);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export class CircuitBreaker {
  private readonly states = new Map<string, InternalState>();

  private state(key: string): InternalState {
    let s = this.states.get(key);
    if (!s) {
      s = {
        failures: 0,
        openedAt: null,
        lastError: null,
        lastFailureAt: null,
        totalFailures: 0,
        totalSuccesses: 0,
      };
      this.states.set(key, s);
    }
    return s;
  }

  statusOf(key: string, now: number = Date.now()): BreakerStatus {
    const s = this.state(key);
    if (s.openedAt === null) return "closed";
    return now - s.openedAt >= COOLDOWN_MS ? "half-open" : "open";
  }

  /** 是否允许本次调用。open 期间返回 false，调用方应直接跳过该模型 */
  allow(key: string, now: number = Date.now()): boolean {
    return this.statusOf(key, now) !== "open";
  }

  recordSuccess(key: string): void {
    const s = this.state(key);
    s.failures = 0;
    s.openedAt = null;
    s.lastError = null;
    s.totalSuccesses += 1;
  }

  recordFailure(key: string, error: string, now: number = Date.now()): void {
    const s = this.state(key);
    s.failures += 1;
    s.lastError = error.slice(0, 200);
    s.lastFailureAt = now;
    s.totalFailures += 1;
    // 达到阈值即熔断；half-open 下探测失败会重新计时
    if (s.failures >= FAILURE_THRESHOLD && s.openedAt === null) {
      s.openedAt = now;
    } else if (s.openedAt !== null) {
      s.openedAt = now;
    }
  }

  /** 探测成功/失败后由调用方显式关闭，便于测试与手动恢复 */
  reset(key?: string): void {
    if (key === undefined) {
      this.states.clear();
      return;
    }
    this.states.delete(key);
  }

  snapshot(now: number = Date.now()): BreakerSnapshot[] {
    return Array.from(this.states.entries())
      .map(([key, s]) => {
        const status = this.statusOf(key, now);
        const elapsed = s.openedAt === null ? 0 : now - s.openedAt;
        return {
          key,
          status,
          failures: s.failures,
          openedAt: toText(s.openedAt),
          retryAfterMs: status === "open" ? Math.max(0, COOLDOWN_MS - elapsed) : 0,
          lastError: s.lastError,
          lastFailureAt: toText(s.lastFailureAt),
          totalFailures: s.totalFailures,
          totalSuccesses: s.totalSuccesses,
        };
      })
      .sort((a, b) => a.key.localeCompare(b.key));
  }
}

/** 进程级单例：模型配置 id 作为熔断键，同一模型的多用途互不影响 */
export const breaker = new CircuitBreaker();
