import type { ProductItem, QaItem } from "@csw/shared";
import { withFailover } from "../model/failover";

export interface ScriptGenerationResult {
  script: string;
  mode: "template" | "ai";
  provider: string | null;
  degradedReason: string | null;
  citations: Array<{ qaId: string; question: string }>;
}

/**
 * 本地模板话术（零 Token 消耗）。
 * 严格基于商品快照字段与已审核关联 QA 拼接，不编造链接、不作医疗功效承诺。
 */
export function buildTemplateScript(
  product: ProductItem,
  relatedQas: QaItem[],
  customerQuestion?: string,
): ScriptGenerationResult {
  const parts: string[] = [];
  const greeting = customerQuestion?.trim()
    ? `结合您咨询的问题，为您推荐这款「${product.productName}」：`
    : `为您推荐「${product.productName}」：`;
  parts.push(greeting);

  const meta: string[] = [];
  if (product.spec) meta.push(`规格：${product.spec}`);
  if (product.price > 0) meta.push(`参考价：¥${product.price}`);
  if (product.supplyDays) meta.push(`参考服用周期：约${product.supplyDays}天`);
  if (meta.length > 0) parts.push(`• ${meta.join("｜")}`);

  if (product.usageMethod && product.usageMethod !== "无法判断") {
    parts.push(`• 建议用法：${product.usageMethod}`);
  }
  if (product.highlights) {
    parts.push(`• 产品特点：${product.highlights}`);
  }

  const primaryQa = relatedQas[0];
  if (primaryQa) {
    const snippet = primaryQa.answer.length > 90 ? `${primaryQa.answer.slice(0, 90)}…` : primaryQa.answer;
    parts.push(`• 服用/使用参考：${snippet}`);
  }

  const hasMedical = relatedQas.some((q) => q.isMedical);
  const caution = relatedQas.find((q) => q.caution)?.caution;
  if (hasMedical || caution) {
    parts.push("• 温馨提示：具体服用请以产品包装说明书为准，特殊人群或长期服用建议先咨询医师或药师。");
  }

  parts.push("如需下单可点击下方商品链接查看详情，有任何疑问随时告诉我～");

  return {
    script: parts.join("\n"),
    mode: "template",
    provider: null,
    degradedReason: null,
    citations: relatedQas.slice(0, 3).map((q) => ({ qaId: q.id, question: q.question })),
  };
}

/** 校验 AI 话术中不包含未授权/编造的 URL */
export function hasUnauthorizedUrl(text: string, allowedUrl: string): boolean {
  const urls = text.match(/https?:\/\/[^\s)）\]】]+/gi) ?? [];
  if (urls.length === 0) return false;
  const normalizedAllowed = allowedUrl.trim();
  return urls.some((u) => !normalizedAllowed || u.trim() !== normalizedAllowed);
}

/**
 * 按需调用生成模型润色推荐话术（仅当客服手动点击「AI 生成话术」时触发）。
 * 失败或校验不通过时自动降级到本地模板话术。
 */
export async function generateRecommendScript(
  product: ProductItem,
  relatedQas: QaItem[],
  customerQuestion?: string,
  useAi = false,
): Promise<ScriptGenerationResult> {
  const fallback = buildTemplateScript(product, relatedQas, customerQuestion);
  if (!useAi) return fallback;

  const qaContext =
    relatedQas.length > 0
      ? relatedQas
          .slice(0, 3)
          .map(
            (q, i) =>
              `[已审QA ${i + 1}] id=${q.id}\n问题：${q.question}\n标准答案：${q.answer}${q.caution ? `\n注意事项：${q.caution}` : ""}`,
          )
          .join("\n\n")
      : "（无关联已审核 QA）";

  const systemPrompt = [
    "你是严谨的电商与健康营养品客服助手，负责根据【已核实商品信息】和【已审核 QA】撰写一段简短、自然、可直接发送给客户的商品推荐话术。",
    "硬性规则：",
    "1. 只能使用提供的商品信息与已审核 QA 事实，严禁编造功效、成分、折扣或活动。",
    "2. 不得做出医疗治愈承诺；如涉及服用或特殊人群，必须保留「以说明书为准 / 咨询医师或药师」提示。",
    "3. 严禁编造或拼接任何链接（链接由客服单独复制发送），正文不要输出 URL。",
    "4. 控制在 120 字以内，口吻礼貌自然，直接输出话术正文，不要 Markdown 标题或多余解释。",
  ].join("\n");

  const userPrompt = [
    customerQuestion?.trim() ? `客户问题：${customerQuestion.trim()}` : "场景：常规商品推荐",
    `商品名称：${product.productName}`,
    `规格：${product.spec || "以页面为准"}`,
    `价格：${product.price > 0 ? `¥${product.price}` : "以页面为准"}`,
    `卖点说明：${product.highlights || "无"}`,
    `关联已审核 QA：\n${qaContext}`,
  ].join("\n");

  const res = await withFailover(
    "generate",
    async (resolved) => {
      const chatRes = await resolved.provider.chat(
        [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        { temperature: 0.3 },
      );
      const text = chatRes.content.trim();
      if (!text) {
        return { ok: false, error: "AI 返回话术为空", transport: false };
      }
      if (hasUnauthorizedUrl(text, product.productUrl)) {
        return { ok: false, error: "AI 输出了未经校验的链接，已拦截", transport: false };
      }
      return { ok: true, value: { text, usage: chatRes.usage } };
    },
    { usageOf: (v) => v.usage },
  );

  if (!res.value || !res.resolved) {
    return {
      ...fallback,
      degradedReason: res.reason ?? "模型暂不可用，已降级为标准模板话术",
    };
  }

  return {
    script: res.value.text,
    mode: "ai",
    provider: res.resolved.model,
    degradedReason: null,
    citations: relatedQas.slice(0, 3).map((q) => ({ qaId: q.id, question: q.question })),
  };
}
