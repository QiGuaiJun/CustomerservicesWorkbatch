import { breaker } from "../../infra/llm/breaker";
import { recordAiCall } from "./ai-log.repo";
import { listEnabledRows, toResolved, type ModelPurpose, type ResolvedProvider } from "./model.repo";

/**
 * 模型故障转移。
 *
 * 调用顺序：默认模型 → 同用途其余启用模型（按创建时间）。
 * 每个模型先过熔断检查，处于 open 的直接跳过，不发请求——这是把「卡 150 秒」变成
 * 「立刻换下一个」的关键，否则备用模型形同虚设。
 *
 * 失败分两类，处理方式不同：
 *   transport  网络/超时/5xx —— 算模型不可用，计入熔断
 *   content    返回内容不可解析/引用不合法 —— 换下一个模型重试，但不熔断
 *              （模型本身活着，只是这次答歪了；熔断会让它被长时间静默）
 */
export type AttemptOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; transport: boolean };

export interface AttemptLog {
  configId: string;
  model: string;
  /** ok=成功；failed=调用失败；skipped=熔断中跳过；invalid=内容不可用 */
  result: "ok" | "failed" | "skipped" | "invalid";
  error?: string;
  durationMs?: number;
}

export interface FailoverResult<T> {
  value: T | null;
  resolved: ResolvedProvider | null;
  attempts: AttemptLog[];
  /** value 为 null 时，说明全部模型不可用的原因，直接用于 degradedReason */
  reason: string | null;
}

export interface FailoverOptions<T = unknown> {
  /** 只试这几个配置 id（调试/单模型测试用） */
  only?: string[];
  /**
   * 从成功结果里取出 Token 用量，供 G13 调用留痕使用。
   * 做成回调而不是要求 T 带固定字段：生成与向量两类返回结构不同，
   * 又不想为此给所有调用方加约束。
   */
  usageOf?: (value: T) => { promptTokens?: number; completionTokens?: number } | undefined;
}

export async function withFailover<T>(
  purpose: ModelPurpose,
  call: (resolved: ResolvedProvider) => Promise<AttemptOutcome<T>>,
  options: FailoverOptions<T> = {},
): Promise<FailoverResult<T>> {
  const rows = listEnabledRows(purpose).filter(
    (row) => !options.only || options.only.includes(row.id),
  );
  const attempts: AttemptLog[] = [];

  if (rows.length === 0) {
    return { value: null, resolved: null, attempts, reason: "未配置可用的模型" };
  }

  let lastError = "";
  let everSkipped = false;

  for (const row of rows) {
    if (!breaker.allow(row.id)) {
      everSkipped = true;
      attempts.push({ configId: row.id, model: row.model, result: "skipped" });
      continue;
    }

    const resolved = toResolved(row);
    const started = Date.now();
    try {
      const outcome = await call(resolved);
      if (outcome.ok) {
        const durationMs = Date.now() - started;
        breaker.recordSuccess(row.id);
        attempts.push({
          configId: row.id,
          model: row.model,
          result: "ok",
          durationMs,
        });
        const usage = options.usageOf?.(outcome.value);
        recordAiCall({
          modelConfigId: row.id,
          modelName: row.model,
          purpose,
          ok: true,
          promptTokens: usage?.promptTokens,
          completionTokens: usage?.completionTokens,
          durationMs,
        });
        return { value: outcome.value, resolved, attempts, reason: null };
      }

      lastError = outcome.error;
      if (outcome.transport) {
        const durationMs = Date.now() - started;
        breaker.recordFailure(row.id, outcome.error);
        attempts.push({
          configId: row.id,
          model: row.model,
          result: "failed",
          error: outcome.error.slice(0, 160),
          durationMs,
        });
        recordAiCall({
          modelConfigId: row.id,
          modelName: row.model,
          purpose,
          ok: false,
          durationMs,
          errorMessage: outcome.error,
        });
        console.warn(`[failover:${purpose}] ${row.name}(${row.model}) 调用失败，尝试下一个：${outcome.error}`);
      } else {
        const durationMs = Date.now() - started;
        attempts.push({
          configId: row.id,
          model: row.model,
          result: "invalid",
          error: outcome.error.slice(0, 160),
          durationMs,
        });
        // 内容不合格说明模型确实被调用并消耗了 Token，如实记为失败调用
        recordAiCall({
          modelConfigId: row.id,
          modelName: row.model,
          purpose,
          ok: false,
          durationMs,
          errorMessage: `内容不可用：${outcome.error}`,
        });
        console.warn(`[failover:${purpose}] ${row.name}(${row.model}) 内容不可用，尝试下一个：${outcome.error}`);
      }
    } catch (err) {
      // 调用方抛异常一律视为传输层故障——能抛出来说明请求没走完
      const message = err instanceof Error ? err.message : "模型调用失败";
      const durationMs = Date.now() - started;
      lastError = message;
      breaker.recordFailure(row.id, message);
      attempts.push({
        configId: row.id,
        model: row.model,
        result: "failed",
        error: message.slice(0, 160),
        durationMs,
      });
      recordAiCall({
        modelConfigId: row.id,
        modelName: row.model,
        purpose,
        ok: false,
        durationMs,
        errorMessage: message,
      });
      console.warn(`[failover:${purpose}] ${row.name}(${row.model}) 抛出异常，尝试下一个：${message}`);
    }
  }

  const reason = everSkipped && !lastError
    ? "全部模型连续失败后处于熔断冷却中，请稍后再试或检查模型服务"
    : lastError || "全部模型不可用";

  return { value: null, resolved: null, attempts, reason };
}

export interface FailoverStatus {
  purpose: ModelPurpose;
  breakers: ReturnType<typeof breaker.snapshot>;
}

/** 供设置页展示熔断状态 */
export function breakerStatus(): ReturnType<typeof breaker.snapshot> {
  return breaker.snapshot();
}

export function resetBreaker(configId?: string): void {
  breaker.reset(configId);
}
