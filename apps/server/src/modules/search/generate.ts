import type { AnswerResult, DocSearchHit, ProductItem, SearchHit } from "@csw/shared";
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

export interface ExtraKnowledgeContext {
  docHits?: DocSearchHit[];
  products?: ProductItem[];
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  /** 为 true 时，医疗类命中也允许由本地/云端模型在严守事实底线的前提下润色成自然金牌客服口吻（失败自动回退原文摘录） */
  naturalMedical?: boolean;
  /** 为 true 时，四库均未命中的业务/健康延伸问题自动用默认模型生成带警示标的通用参考草稿（无需再手动点一次按钮） */
  autoGeneralFallback?: boolean;
}

const MEDICAL_NATURAL_PROMPT = `你是森山医药健康电商的金牌资深客服。请严格依据下方「已审核知识原文」回答本次的【当前客户问题】，做到既有温度又守红线：
1. 只回答本次【当前客户问题】，严禁回答历史对话中的旧问题。
2. 必须以温和、共情、清晰易读的真人客服口吻组织回复（可适当分点），不要机械照抄“以上为原文摘录”。
3. 严守医药安全红线：绝不编造原文之外的功效、剂量、疗程、电话号码（如 123456789）或治愈承诺；严禁建议停药或替代医院诊疗。
4. 涉及孕妇、哺乳期、儿童、糖尿病/高血压等慢病或用药人群时，必须明确提醒以产品说明书与专业医师意见为准。
5. 直接输出可直接发给客户的中文回复正文，严禁输出 JSON、markdown 标题或《资料1》《商品1》等内部编号标记。`;

const REWRITE_TONE_PROMPTS: Record<"friendly" | "concise" | "professional", string> = {
  friendly: "把下面这段客服回复改写得更亲切、温暖、有同理心，像熟悉的金牌客服在微信里耐心解答；不得增加原文没有的功效承诺或剂量，医药提醒必须保留。",
  concise: "把下面这段客服回复精简得更干练、重点突出、适合手机微信一屏看完（控制在 2–4 句）；不得删掉核心禁忌或遵医嘱提醒。",
  professional: "把下面这段客服回复改写得更专业、条理清晰、客观严谨（可分点说明），增强客户信任感；不得编造原文没有的医学结论。",
};

export async function rewriteAnswerTone(
  text: string,
  tone: "friendly" | "concise" | "professional",
  medical: boolean,
): Promise<{ text: string; provider: string | null; degradedReason: string | null }> {
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `${REWRITE_TONE_PROMPTS[tone]}${medical ? " 本条涉及医药/特殊人群，务必保留不适宜人群与遵医嘱提示。" : ""} 只输出改写后的回复正文。`,
    },
    { role: "user", content: text.trim() },
  ];

  const result = await withFailover(
    "generate",
    async (resolved) => {
      try {
        const res = await resolved.provider.chat(messages, { temperature: 0.3 });
        const out = res.content.trim();
        if (!out) return { ok: false as const, error: "模型返回空内容", transport: false };
        return { ok: true as const, value: { text: out, provider: resolved.model, usage: res.usage } };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : "模型调用失败",
          transport: true,
        };
      }
    },
    { usageOf: (v) => v.usage },
  );

  if (result.value) {
    return { text: result.value.text, provider: result.value.provider, degradedReason: null };
  }
  return {
    text,
    provider: null,
    degradedReason: result.attempts.length === 0 ? "未配置生成模型" : describeAttempts(result.attempts),
  };
}

const DOC_RELIABLE_SCORE = 0.5;
/** 明显的实时外部信息或非客服业务闲聊，不联动医药古籍/说明书，直接 0 Token 拒答 */
const NON_BUSINESS_QUERY =
  /(今天|明天|后天|昨天|最近|这周|周末).*(天气|气温|下雨|下雪|温度|几度)|天气(怎么样|预报|如何)|现在几点|今天星期几|今天几号|股票|大盘|彩票|汇率|新闻头条/;

export function isNonBusinessQuery(query: string): boolean {
  return NON_BUSINESS_QUERY.test(query.trim());
}

const EXTRA_KNOWLEDGE_PROMPT = `你是医药健康类电商的客服助理。请严格依据下方「内部参考资料」回答本次的【当前客户问题】：
1. 只回答本次【当前客户问题】，严禁回答历史对话中的旧问题。
2. 只依据给定资料作答，严禁编造资料之外的电话号码（如 123456789）、微信号、功效、剂量、价格或链接；资料未提及的内容不要猜。
3. 若涉及特殊人群（孕妇、儿童、慢病患者等）或用药问题，必须提醒以说明书与医师意见为准。
4. 直接输出可直接复制发给客户的自然中文回复正文，严禁输出 [资料1]、《资料3》、《商品1》等内部编号标记，不要输出 JSON 或 markdown 代码块。`;

const GENERAL_AI_SYSTEM_PROMPT = `你是医药健康电商客服的内部参考顾问。当前问题在企业内部知识库（标准 QA、产品说明书、商品目录、医药图书馆）中均未查到直接记录，客服正在请求你的通用参考意见。
请严格遵守：
1. 只回答本次【当前客户问题】，严禁回答历史对话中的旧问题，严禁编造企业内部电话号码（如 123456789 / 400-xxx）、微信号、价格或订单信息；若客户问企业专属联系方式/售后信息而库中无记录，请提示客服核实企业官方联系方式后回复。
2. 若问题属于非客服业务或实时外部信息（如明天天气、股票、新闻、闲聊等），请直接礼貌说明“这属于实时信息或非客服业务范围，系统无法查询”，并给出简短的礼貌引导话术，不要编造事实。
3. 若问题属于医药健康、营养养生、中医常识等延伸咨询，请基于通用专业常识给出客观、谨慎的参考思路：
   - 严禁承诺疗效、根治、包治百病；
   - 严禁建议停药或替代正规医院诊疗；
   - 涉及孕妇、哺乳期、儿童、慢病或用药人群时，必须提醒咨询专业医师/药师。
4. 回答简洁清晰，便于客服审阅后参考使用。`;

const FAKE_PHONE_RE = /(?:1234567890?|12345678|13800138000|400[- ]?xxx[- ]?xxxx|400[- ]?123[- ]?4567)/i;

/**
 * 清理模型回复中可能泄漏的内部编号标记（如《资料3》《商品1》）与无依据编造的占位电话号码。
 */
export function sanitizeCustomerReply(text: string, sourceContext = ""): string {
  let out = text
    .replace(/[《【\[]\s*(?:资料|商品|片段|已审QA)\s*\d+\s*[》】\]]/g, "")
    .replace(/[ \t]{2,}/g, " ");

  if (FAKE_PHONE_RE.test(out) && !FAKE_PHONE_RE.test(sourceContext)) {
    out = out
      .split(/\r?\n/)
      .filter((line) => !FAKE_PHONE_RE.test(line))
      .join("\n");
  }

  return out.replace(/\n{3,}/g, "\n\n").trim();
}

function formatHistoryContext(history: ChatMessage[]): string {
  if (history.length === 0) return "";
  const lines = history
    .slice(-4)
    .map((m) => `${m.role === "user" ? "客户曾问" : "客服曾答"}：${m.content.slice(0, 120)}`);
  return `（以下仅为此前对话背景，仅当当前问题明显指代上文时参考；若当前问题是独立新问题请完全忽略，严禁回答旧问题）\n${lines.join("\n")}\n\n`;
}

function buildExtraExcerpt(docHits: DocSearchHit[], products: ProductItem[], medical: boolean, note: string): AnswerResult {
  const parts: string[] = [];
  if (docHits.length > 0) {
    parts.push(
      ...docHits.slice(0, 2).map((d) => {
        const loc = d.pageNo ? `${d.sectionPath} · 第${d.pageNo}页` : d.sectionPath;
        return `【${d.docName}（${loc}）】\n${d.content.slice(0, 400)}`;
      }),
    );
  }
  if (products.length > 0) {
    parts.push(
      ...products.slice(0, 2).map(
        (p) =>
          `【商品目录 · ${p.productName}】规格：${p.spec || "标准规格"}｜参考价：¥${p.price}${p.highlights ? `\n说明：${p.highlights.slice(0, 240)}` : ""}`,
      ),
    );
  }
  return {
    mode: "excerpt",
    sourceKind: "knowledge",
    medical,
    threshold: REJECT_THRESHOLD,
    citations: [],
    text: `${parts.join("\n\n")}\n\n以上为企业内部知识库原文摘录（未命中标准 QA，已自动联动说明书/医药书库/商品目录）。${note}`,
    provider: null,
    degradedReason: note,
  };
}

/**
 * 四库联动（方案 A）：QA 未命中时，尝试基于产品说明书、医药图书馆、商品目录有据作答。
 */
async function generateFromExtraKnowledge(
  query: string,
  docHits: DocSearchHit[],
  products: ProductItem[],
  medical: boolean,
  naturalMedical = false,
  history: ChatMessage[] = [],
): Promise<AnswerResult> {
  if (medical && !naturalMedical) {
    return buildExtraExcerpt(
      docHits,
      products,
      true,
      "涉及用药、用量及健康诊疗相关问题，仅展示内部资料原文，请以产品说明书与医师意见为准。",
    );
  }

  const fragments: string[] = [];
  docHits.slice(0, 3).forEach((d) => {
    const loc = d.pageNo ? `${d.sectionPath} 第${d.pageNo}页` : d.sectionPath;
    fragments.push(`来源：《${d.docName}》（${d.docType} / ${loc}）\n${d.content.slice(0, 500)}`);
  });
  products.slice(0, 3).forEach((p) => {
    fragments.push(
      `商品：${p.productName}（规格 ${p.spec || "标准"}，参考价 ¥${p.price}）\n卖点/用法：${p.highlights || "无"}`,
    );
  });

  const sourceBundle = fragments.join("\n\n");
  const messages: ChatMessage[] = [
    { role: "system", content: medical ? MEDICAL_NATURAL_PROMPT : EXTRA_KNOWLEDGE_PROMPT },
    {
      role: "user",
      content: `${formatHistoryContext(history)}【当前客户问题】：${query}\n\n内部参考资料：\n${sourceBundle}`,
    },
  ];

/**
 * 事后防幻觉硬校验：
 * 若模型在回复中编造了内部参考资料里根本没有出现的功效/治病词（如补肾阳、壮阳、强筋骨、治病等），直接拦截。
 */
const FABRICATED_CLAIM_TERMS = [
  "补肾阳",
  "壮阳",
  "疗痿",
  "强筋骨",
  "益精血",
  "补气血",
  "活血化瘀",
  "清热解毒",
  "抗癌",
  "防癌",
  "降血压",
  "降血糖",
  "降血脂",
  "根治",
  "治愈",
];

function hasFabricatedClaims(replyText: string, sourceBundle: string): boolean {
  for (const term of FABRICATED_CLAIM_TERMS) {
    if (replyText.includes(term) && !sourceBundle.includes(term)) {
      return true;
    }
  }
  return false;
}

  const result = await withFailover(
    "generate",
    async (resolved) => {
      try {
        const res = await resolved.provider.chat(messages, { temperature: 0.1 });
        const raw = res.content.trim();
        if (!raw || raw.includes("INSUFFICIENT_SOURCE")) {
          return { ok: false as const, error: "资料不足以回答该问题", transport: false };
        }
        const text = sanitizeCustomerReply(raw, sourceBundle);
        if (!text) return { ok: false as const, error: "模型返回空内容", transport: false };
        if (hasFabricatedClaims(text, sourceBundle)) {
          return { ok: false as const, error: "检测到模型编造了资料未记载的功效表述，已自动拦截", transport: false };
        }
        return { ok: true as const, value: { text, provider: resolved.model, usage: res.usage } };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : "模型调用失败",
          transport: true,
        };
      }
    },
    { usageOf: (v) => v.usage },
  );

  if (result.value) {
    return {
      mode: "generated",
      sourceKind: "knowledge",
      medical,
      threshold: REJECT_THRESHOLD,
      citations: [],
      text: result.value.text,
      provider: result.value.provider,
      degradedReason: null,
    };
  }

  const reason =
    result.attempts.length === 0
      ? "未配置生成模型，当前展示内部资料原文。"
      : `模型服务不可用（${describeAttempts(result.attempts)}），已回退为内部资料原文。`;
  return buildExtraExcerpt(docHits, products, medical, reason);
}

/**
 * 通用参考草稿：库外医药/养生/电商延伸问题由模型给出谨慎参考（醒目标注无内部库依据，支持一键存待审 QA）。
 */
export async function generateGeneralAnswer(
  query: string,
  history: ChatMessage[] = [],
): Promise<AnswerResult> {
  const medical = hasMedicalIntent(query);
  const messages: ChatMessage[] = [
    { role: "system", content: GENERAL_AI_SYSTEM_PROMPT },
    { role: "user", content: `${formatHistoryContext(history)}【当前客户问题】：${query.trim()}` },
  ];

  const result = await withFailover(
    "generate",
    async (resolved) => {
      try {
        const res = await resolved.provider.chat(messages, { temperature: 0.25 });
        const text = sanitizeCustomerReply(res.content.trim());
        if (!text) return { ok: false as const, error: "模型返回空内容", transport: false };
        return { ok: true as const, value: { text, provider: resolved.model, usage: res.usage } };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : "模型调用失败",
          transport: true,
        };
      }
    },
    { usageOf: (v) => v.usage },
  );

  if (result.value) {
    return {
      mode: "general_ai",
      sourceKind: "general",
      medical,
      threshold: REJECT_THRESHOLD,
      citations: [],
      text: result.value.text,
      provider: result.value.provider,
      degradedReason: null,
    };
  }

  return {
    mode: "rejected",
    sourceKind: "general",
    medical,
    threshold: REJECT_THRESHOLD,
    citations: [],
    text:
      result.attempts.length === 0
        ? "尚未配置可用的生成模型，无法生成 AI 通用参考草稿。请先在「系统设置 → 模型管理」启用模型。"
        : `AI 通用参考生成失败（${describeAttempts(result.attempts)}），请稍后重试或转交专业人员确认。`,
    provider: null,
    degradedReason: describeAttempts(result.attempts),
  };
}

/**
 * 三段闸门 + 四库联动 + 降级链：
 * 1. QA 置信度不足 → 检查产品说明书 / 医药图书馆 / 商品目录（方案 A）；四库均无依据 → 拒答，不调模型
 * 2. 医疗意图 → 跳过生成，只给原文
 * 3. 生成后引用校验；模型不可用 → 按熔断状态切备用模型 → 全部失败回退原文摘录
 * 任何一环失败都不会让客服拿不到内容。
 */
export async function generateAnswer(
  query: string,
  hits: SearchHit[],
  extra?: ExtraKnowledgeContext,
): Promise<AnswerResult> {
  if (NON_BUSINESS_QUERY.test(query.trim()) && !isReliable(hits)) {
    return {
      mode: "rejected",
      medical: false,
      threshold: REJECT_THRESHOLD,
      citations: [],
      text: "该问题属于实时外部信息或非客服业务范围（如天气、日期等），系统不作编造。\n\n【可直接复制的礼貌引导话术】\n您好，实时天气或外部信息这边暂时查不到呢～不过如果您想了解森山铁皮枫斗、日常养生搭配或订单售后问题，随时告诉我，我很乐意为您解答！",
      provider: null,
      degradedReason: null,
    };
  }

  const historyMsgs: ChatMessage[] = (extra?.history ?? [])
    .slice(-4)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 300) }));

  const reliableDocs = (extra?.docHits ?? []).filter((d) => d.score >= DOC_RELIABLE_SCORE);
  const matchedProducts = extra?.products ?? [];
  const medical =
    hasMedicalIntent(query) ||
    Boolean(isReliable(hits) && hits[0].qa.isMedical) ||
    (!isReliable(hits) && reliableDocs.some((d) => d.docKind === "medical"));

  if (!isReliable(hits)) {
    if (reliableDocs.length > 0 || matchedProducts.length > 0) {
      return generateFromExtraKnowledge(
        query,
        reliableDocs,
        matchedProducts,
        medical,
        extra?.naturalMedical ?? false,
        historyMsgs,
      );
    }
    if (extra?.autoGeneralFallback) {
      const gen = await generateGeneralAnswer(query, historyMsgs);
      if (gen.mode === "general_ai") return gen;
    }
    return {
      mode: "rejected",
      medical,
      threshold: REJECT_THRESHOLD,
      citations: [],
      text: "知识库暂未收录该问题的相关内容，为避免误导暂不自动生成答案。如需参考可点击下方「AI 通用参考草稿」，或点击「反馈知识缺口」补充至 QA 库。",
      provider: null,
      degradedReason: null,
    };
  }

  const top = hits[0];

  if (medical) {
    if (extra?.naturalMedical) {
      const sourceText = hits
        .slice(0, 3)
        .map((h, i) => `[已审QA ${i + 1}] ${h.qa.question}\n${h.qa.answer}${h.qa.caution ? `\n注意事项：${h.qa.caution}` : ""}`)
        .join("\n\n");
      const medMessages: ChatMessage[] = [
        { role: "system", content: MEDICAL_NATURAL_PROMPT },
        { role: "user", content: `${formatHistoryContext(historyMsgs)}【当前客户问题】：${query}\n\n已审核知识原文：\n${sourceText}` },
      ];
      const medRes = await withFailover(
        "generate",
        async (resolved) => {
          try {
            const res = await resolved.provider.chat(medMessages, { temperature: 0.2 });
            const out = sanitizeCustomerReply(res.content.trim(), sourceText);
            if (!out) return { ok: false as const, error: "模型返回空内容", transport: false };
            return { ok: true as const, value: { text: out, provider: resolved.model, usage: res.usage } };
          } catch (err) {
            return {
              ok: false as const,
              error: err instanceof Error ? err.message : "模型调用失败",
              transport: true,
            };
          }
        },
        { usageOf: (v) => v.usage },
      );
      if (medRes.value) {
        return {
          mode: "generated",
          sourceKind: "qa",
          medical: true,
          threshold: REJECT_THRESHOLD,
          citations: hits.slice(0, 2),
          text: medRes.value.text,
          provider: medRes.value.provider,
          degradedReason: null,
        };
      }
    }
    return { ...excerptOf(top, "涉及用药、用量及长期服用的问题，请以产品说明书与医师意见为准。"), sourceKind: "qa" };
  }

  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...historyMsgs,
    { role: "user", content: buildUserPrompt(query, hits) },
  ];

  const result = await withFailover("generate", attemptOnModel(messages, hits), {
    usageOf: (v) => v.usage,
  });

  if (result.value) {
    return {
      mode: "generated",
      sourceKind: "qa",
      medical: false,
      threshold: REJECT_THRESHOLD,
      citations: result.value.citations,
      text: result.value.text,
      provider: result.value.provider,
      degradedReason: null,
    };
  }

  if (result.attempts.length === 0) {
    return { ...excerptOf(top, "未配置生成模型，当前展示知识库原文。"), sourceKind: "qa" };
  }

  return { ...excerptOf(top, `模型服务不可用（${describeAttempts(result.attempts)}），已回退为知识库原文。`), sourceKind: "qa" };
}
