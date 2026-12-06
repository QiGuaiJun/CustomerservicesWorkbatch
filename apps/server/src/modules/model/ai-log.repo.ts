import { nowText } from "@csw/shared";
import { db } from "../../db/client";

/**
 * G13 调用留痕。
 *
 * 只记「发了真实请求」的调用（ping / warmup 也记，但单独标 purpose），
 * 原因：成本核算要的是模型侧真实消耗，跳过熔断或本地拒答不产生费用，
 * 记进来只会让统计虚高。
 */
export interface AiCallLogInput {
  modelConfigId?: string | null;
  modelName?: string | null;
  purpose: "generate" | "embed" | "ping" | "warmup";
  ok: boolean;
  promptTokens?: number;
  completionTokens?: number;
  durationMs?: number;
  errorMessage?: string | null;
}

export function recordAiCall(input: AiCallLogInput): void {
  try {
    db.prepare(
      `INSERT INTO ai_call_log (model_config_id, model_name, purpose, ok, prompt_tokens, completion_tokens, duration_ms, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.modelConfigId ?? null,
      input.modelName ?? null,
      input.purpose,
      input.ok ? 1 : 0,
      input.promptTokens ?? 0,
      input.completionTokens ?? 0,
      input.durationMs ?? 0,
      input.errorMessage ? input.errorMessage.slice(0, 500) : null,
      nowText(),
    );
  } catch (err) {
    // 留痕失败不能影响主链路，降级为控制台告警
    console.warn("[ai-log] 写入调用留痕失败:", err instanceof Error ? err.message : err);
  }
}

export interface AiCallSummary {
  totalCalls: number;
  successCalls: number;
  failedCalls: number;
  promptTokens: number;
  completionTokens: number;
  avgDurationMs: number;
  byPurpose: Array<{ purpose: string; calls: number; tokens: number; avgDurationMs: number }>;
  recent: Array<{
    id: number;
    modelName: string | null;
    purpose: string;
    ok: boolean;
    promptTokens: number;
    completionTokens: number;
    durationMs: number;
    errorMessage: string | null;
    createdAt: string;
  }>;
}

export function aiCallSummary(limit = 20): AiCallSummary {
  const total = db
    .prepare(
      `SELECT COUNT(*) AS calls,
              COALESCE(SUM(ok), 0) AS ok_calls,
              COALESCE(SUM(prompt_tokens), 0) AS p,
              COALESCE(SUM(completion_tokens), 0) AS c,
              COALESCE(AVG(duration_ms), 0) AS avg_ms
       FROM ai_call_log WHERE purpose IN ('generate', 'embed')`,
    )
    .get() as { calls: number; ok_calls: number; p: number; c: number; avg_ms: number };

  const purposes = db
    .prepare(
      `SELECT purpose,
              COUNT(*) AS calls,
              COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens,
              COALESCE(AVG(duration_ms), 0) AS avg_ms
       FROM ai_call_log GROUP BY purpose ORDER BY calls DESC`,
    )
    .all() as Array<{ purpose: string; calls: number; tokens: number; avg_ms: number }>;

  const recent = db
    .prepare(
      `SELECT id, model_name, purpose, ok, prompt_tokens, completion_tokens, duration_ms, error_message, created_at
       FROM ai_call_log ORDER BY id DESC LIMIT ?`,
    )
    .all(limit) as Array<{
    id: number;
    model_name: string | null;
    purpose: string;
    ok: number;
    prompt_tokens: number;
    completion_tokens: number;
    duration_ms: number;
    error_message: string | null;
    created_at: string;
  }>;

  return {
    totalCalls: total.calls,
    successCalls: total.ok_calls,
    failedCalls: total.calls - total.ok_calls,
    promptTokens: total.p,
    completionTokens: total.c,
    avgDurationMs: Math.round(total.avg_ms),
    byPurpose: purposes.map((r) => ({
      purpose: r.purpose,
      calls: r.calls,
      tokens: r.tokens,
      avgDurationMs: Math.round(r.avg_ms),
    })),
    recent: recent.map((r) => ({
      id: r.id,
      modelName: r.model_name,
      purpose: r.purpose,
      ok: r.ok === 1,
      promptTokens: r.prompt_tokens,
      completionTokens: r.completion_tokens,
      durationMs: r.duration_ms,
      errorMessage: r.error_message,
      createdAt: r.created_at,
    })),
  };
}
