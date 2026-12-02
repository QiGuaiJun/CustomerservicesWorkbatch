export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  temperature?: number;
  timeoutMs?: number;
}

export interface ChatResult {
  content: string;
  model: string;
  usage?: { promptTokens: number; completionTokens: number };
}

export interface LlmProvider {
  readonly label: string;
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResult>;
  embed(texts: string[]): Promise<number[][]>;
  ping(): Promise<{ ok: boolean; latencyMs: number; message: string; models: string[] }>;
  /** 真正发一次极短推理，把模型加载进显存，避免首次问答被冷启动拖超时 */
  warmup(): Promise<{ ok: boolean; latencyMs: number; message: string }>;
}

export interface ProviderConfig {
  baseUrl: string;
  model: string;
  apiKey?: string | null;
  temperature?: number;
}

/**
 * 本地模型首次调用需要把权重从磁盘加载进显存，3B 模型实测约 60～90 秒，
 * 因此默认超时给到 150 秒。云端服务实际几秒内返回，不受影响。
 */
const DEFAULT_TIMEOUT = 150_000;
const PING_TIMEOUT = 8_000;
const WARMUP_TIMEOUT = 180_000;

function normalizeBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string }; message?: string };
    return parsed.error?.message ?? parsed.message ?? text.slice(0, 200);
  } catch {
    return text.slice(0, 200) || `HTTP ${res.status}`;
  }
}

function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

/**
 * OpenAI 兼容协议实现，覆盖 vLLM / Ollama / LM Studio / DeepSeek / 通义兼容模式。
 * baseUrl 约定填写到 /v1 一级（如 http://127.0.0.1:11434/v1），不做智能拼接以免猜错路径。
 */
export function createOpenAiCompatible(config: ProviderConfig): LlmProvider {
  const base = normalizeBase(config.baseUrl);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  return {
    label: `openai-compatible:${config.model}`,

    async chat(messages, options) {
      try {
        const res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(options?.timeoutMs ?? DEFAULT_TIMEOUT),
          body: JSON.stringify({
            model: config.model,
            messages,
            temperature: options?.temperature ?? config.temperature ?? 0.2,
            stream: false,
          }),
        });
        if (!res.ok) {
          throw new Error(`模型服务返回 ${res.status}：${await readError(res)}`);
        }
        const data = (await res.json()) as {
          model?: string;
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const content = data.choices?.[0]?.message?.content ?? "";
        if (!content.trim()) throw new Error("模型返回内容为空");
        return {
          content,
          model: data.model ?? config.model,
          usage: data.usage
            ? { promptTokens: data.usage.prompt_tokens ?? 0, completionTokens: data.usage.completion_tokens ?? 0 }
            : undefined,
        };
      } catch (err) {
        if (isTimeout(err)) throw new Error("模型服务响应超时");
        throw err;
      }
    },

    async embed(texts) {
      try {
        const res = await fetch(`${base}/embeddings`, {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT),
          body: JSON.stringify({ model: config.model, input: texts }),
        });
        if (!res.ok) {
          throw new Error(`向量服务返回 ${res.status}：${await readError(res)}`);
        }
        const data = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
        const vectors = (data.data ?? []).map((d) => d.embedding ?? []);
        if (vectors.length !== texts.length || vectors.some((v) => v.length === 0)) {
          throw new Error("向量服务返回结果不完整");
        }
        return vectors;
      } catch (err) {
        if (isTimeout(err)) throw new Error("向量服务响应超时");
        throw err;
      }
    },

    async ping() {
      const started = Date.now();
      try {
        const res = await fetch(`${base}/models`, {
          headers,
          signal: AbortSignal.timeout(PING_TIMEOUT),
        });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          return { ok: false, latencyMs, message: `HTTP ${res.status}：${await readError(res)}`, models: [] };
        }

        // 顺带返回可用模型，避免用户去命令行 ollama list 才知道该填什么
        let models: string[] = [];
        try {
          const data = (await res.json()) as { data?: Array<{ id?: string }> };
          models = (data.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
        } catch {
          models = [];
        }

        return {
          ok: true,
          latencyMs,
          message: models.length > 0 ? `连接正常，发现 ${models.length} 个模型` : "连接正常",
          models,
        };
      } catch (err) {
        const latencyMs = Date.now() - started;
        const message = isTimeout(err)
          ? "连接超时"
          : err instanceof Error
            ? err.message
            : "连接失败";
        return { ok: false, latencyMs, message: `${message}（请确认地址可访问，且已填写到 /v1）`, models: [] };
      }
    },

    async warmup() {
      const started = Date.now();
      try {
        const res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(WARMUP_TIMEOUT),
          body: JSON.stringify({
            model: config.model,
            messages: [{ role: "user", content: "hi" }],
            max_tokens: 1,
            temperature: 0,
            stream: false,
          }),
        });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          return { ok: false, latencyMs, message: `预热失败：${await readError(res)}` };
        }
        await res.json().catch(() => null);
        return { ok: true, latencyMs, message: `模型已加载（${(latencyMs / 1000).toFixed(1)}s）` };
      } catch (err) {
        const latencyMs = Date.now() - started;
        const message = isTimeout(err) ? "预热超时" : err instanceof Error ? err.message : "预热失败";
        return { ok: false, latencyMs, message };
      }
    },
  };
}
