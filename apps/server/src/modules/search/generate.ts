import type { AnswerResult, SearchHit } from "@csw/shared";
import { REJECT_THRESHOLD, isReliable } from "./search.service";
import { hasMedicalIntent } from "./intent";
import { withFailover, type AttemptOutcome, type AttemptLog } from "../model/failover";
import type { ChatMessage } from "../../infra/llm/provider";

const MAX_FRAGMENT_CHARS = 800;

const SYSTEM_PROMPT = `你是医药健康类电商的客服助理。必须遵守：
1. 只依据「知识片段」作答，不得补充片段之外的功效、用法、剂量或医学结论。
2. 涉及孕妇、儿童、长期服用、药物相互作用、不良反应时，只复述片段原文，并提示遵医嘱或咨询专业人员。
3. 输出一个 JSON 对象，仅含两个字段：
   answer —— 字符串，给客服的回复正文，由你依据片段组织，语气自然
   citations —— 数组，每项含 id（片段标识）与 quote（原文连续子串）
4. quote 必须逐字来自片段原文，不得改写或概括。片段不足以回答时，answer 为空字符串、citations 为空数组。
5. 只输出 JSON 本身：第一个字符必须是 {，最后一个字符必须是 }。不要 markdown 代码块，不要任何解释。

格式示意（尖括号内为待填内容，禁止把示意文字写进结果）：
{"answer":"<你的回复>","citations":[{"id":"<片段id>","quote":"<原文片段>"}]}`;

function buildUserPrompt(query: string, hits: SearchHit[]): string {
  const fragments = hits
    .map((h, i) => {
      const body = h.qa.answer.slice(0, MAX_FRAGMENT_CHARS);
      return `[片段${i + 1}] id=${h.qa.id} 分类=${h.qa.category}\n${body}`;
    })
    .join("\n\n");
  return `客户问题：${query}\n\n知识片段：\n${fragments}`;
}

interface ModelCitation {
  id?: unknown;
  quote?: unknown;
}

interface ModelPayload {
  answer?: unknown;
  citations?: unknown;
}

function parsePayload(content: string): ModelPayload | null {
  let text = content.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) text = fence[1].trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return typeof parsed === "object" && parsed !== null ? (parsed as ModelPayload) : null;
  } catch {
    return null;
  }
}

function normalize(text: string): string {
  return text.replace(/\s+/g, "");
}

/**
 * 引用校验：id 必须来自本次检索结果，quote 必须是该片段原文的连续子串。
 * 这是防幻觉的硬约束——模型无法凭空引用一段不存在的原文。
 */
function validateCitations(raw: unknown, hits: SearchHit[]): SearchHit[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map(hits.map((h) => [h.qa.id, h]));
  const passed: SearchHit[] = [];

  for (const item of raw as ModelCitation[]) {
    const id = typeof item?.id === "string" ? item.id : "";
    const quote = typeof item?.quote === "string" ? item.quote : "";
    const hit = byId.get(id);
    if (!hit || !quote.trim()) continue;

    const source = normalize(`${hit.qa.answer}${hit.qa.question}${hit.qa.similar.join("")}`);
    if (!source.includes(normalize(quote))) continue;
    if (passed.some((p) => p.qa.id === hit.qa.id)) continue;
    passed.push(hit);
  }

  return passed;
}

function excerptOf(hit: SearchHit, note: string): AnswerResult {
  return {
    mode: "excerpt",
    medical: hit.qa.isMedical,
    threshold: REJECT_THRESHOLD,
    citations: [hit],
    text: `${hit.qa.answer}\n\n以上为资料原文摘录，未作改写。${note}`,
    provider: null,
    degradedReason: note,
  };
}

const RETRY_HINT =
  "上一次输出不是合法或完整的 JSON（常见问题：缺少引号、带了说明文字）。请重新输出，只包含 JSON 对象本身，第一个字符是 {，最后一个字符是 }。";
/** 单个模型内的格式重试次数。格式问题多为随机性，重试一次即可，不必反复消耗 */
const MAX_ATTEMPTS = 2;

/**
 * 在一台模型上完成「调用 → 解析 → 引用校验」，失败时原模型内重试。
 * 返回 AttemptOutcome 交给 failover 决定是换模型还是直接降级：
 *   transport=true  传输层故障（超时、5xx、连接拒绝）→ 熔断并切备用
 *   transport=false 内容不可用（解析失败、引用全部无效）→ 切备用但不熔断
 */
function attemptOnModel(messages: ChatMessage[], hits: SearchHit[]) {
  return async (resolved: {
    provider: {
      chat: (
        m: ChatMessage[],
        o?: { temperature?: number },
      ) => Promise<{ content: string; usage?: { promptTokens: number; completionTokens: number } }>;
    };
    model: string;
  }): Promise<AttemptOutcome<{ text: string; citations: SearchHit[]; provider: string; usage?: { promptTokens: number; completionTokens: number } }>> => {
    let lastError = "";
    let lastRaw = "";

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const attemptMessages: ChatMessage[] =
        attempt === 1
          ? messages
          : [...messages, { role: "assistant", content: lastRaw }, { role: "user", content: RETRY_HINT }];

      try {
        // 重试时降温到 0，减少格式随机性
        const result = await resolved.provider.chat(attemptMessages, {
          temperature: attempt === 1 ? 0.2 : 0,
        });
        lastRaw = result.content;
        const payload = parsePayload(result.content);
        if (!payload || typeof payload.answer !== "string" || !payload.answer.trim()) {
          lastError = "模型返回内容无法解析";
          console.warn(`[generate] 第 ${attempt} 次解析失败，原始输出:`, result.content.slice(0, 160));
          continue;
        }

        const citations = validateCitations(payload.citations, hits);
        if (citations.length === 0) {
          lastError = "模型未能给出可溯源的引用";
          console.warn(`[generate] 第 ${attempt} 次引用校验未通过，原始输出:`, result.content.slice(0, 160));
          continue;
        }

        return {
          ok: true,
          value: { text: payload.answer.trim(), citations, provider: resolved.model, usage: result.usage },
        };
      } catch (err) {
        // 传输层异常直接跳出重试循环，交给 failover 换模型
        const message = err instanceof Error ? err.message : "模型调用失败";
        return { ok: false, error: message, transport: true };
      }
    }

    return { ok: false, error: `${lastError}（已重试 ${MAX_ATTEMPTS} 次）`, transport: false };
  };
}

function describeAttempts(attempts: AttemptLog[]): string {
  const failed = attempts.filter((a) => a.result === "failed");
  const invalid = attempts.filter((a) => a.result === "invalid");
  const skipped = attempts.filter((a) => a.result === "skipped");
  const parts: string[] = [];
  if (failed.length > 0) parts.push(`${failed.length} 个模型调用失败`);
  if (invalid.length > 0) parts.push(`${invalid.length} 个模型返回内容不可用`);
  if (skipped.length > 0) parts.push(`${skipped.length} 个模型熔断冷却中`);
  return parts.join("、") || "无可用模型";
}

/**
 * 三段闸门 + 降级链：
 * 1. 置信度不足 → 拒答，不调模型
 * 2. 医疗意图 → 跳过生成，只给原文
 * 3. 生成后引用校验；模型不可用 → 按熔断状态切备用模型 → 全部失败回退原文摘录
 * 任何一环失败都不会让客服拿不到内容。
 */
export async function generateAnswer(query: string, hits: SearchHit[]): Promise<AnswerResult> {
  const medical = hasMedicalIntent(query) || Boolean(isReliable(hits) && hits[0].qa.isMedical);

  if (!isReliable(hits)) {
    return {
      mode: "rejected",
      medical,
      threshold: REJECT_THRESHOLD,
      citations: [],
      text: "未找到足够可靠的知识依据。为避免提供不准确的信息，本次不作回答。请转交专业人员确认，或将该问题反馈为知识库缺口。",
      provider: null,
      degradedReason: null,
    };
  }

  const top = hits[0];
  if (medical) {
    return excerptOf(top, "涉及用药、用量及长期服用的问题，请以产品说明书与医师意见为准。");
  }

  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildUserPrompt(query, hits) },
  ];

  const result = await withFailover("generate", attemptOnModel(messages, hits), {
    usageOf: (v) => v.usage,
  });

  if (result.value) {
    return {
      mode: "generated",
      medical: false,
      threshold: REJECT_THRESHOLD,
      citations: result.value.citations,
      text: result.value.text,
      provider: result.value.provider,
      degradedReason: null,
    };
  }

  if (result.attempts.length === 0) {
    return excerptOf(top, "未配置生成模型，当前展示知识库原文。");
  }

  return excerptOf(top, `模型服务不可用（${describeAttempts(result.attempts)}），已回退为知识库原文。`);
}
