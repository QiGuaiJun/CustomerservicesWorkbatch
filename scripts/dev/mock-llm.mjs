/**
 * 用途：本地模拟 OpenAI 兼容服务，用于在没有真实模型时验证 LLM 调用链。
 * 覆盖：/v1/models（连通检测）、/v1/chat/completions（生成 + 引用）、/v1/embeddings（向量）。
 * 运行：node scripts/dev/mock-llm.mjs   默认 http://127.0.0.1:5182/v1
 * 说明：查询中包含「测试幻觉」时，会返回一段不存在的 quote，用于验证引用校验是否生效。
 */
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_LLM_PORT ?? 5182);

const MODEL_ID = "mock-chat";

function readBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(raw || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (req.method === "GET" && url.pathname === "/v1/models") {
    res.end(JSON.stringify({ object: "list", data: [{ id: MODEL_ID, object: "model" }] }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
    const body = await readBody(req);
    const userMessage = (body.messages ?? []).find((m) => m.role === "user")?.content ?? "";
    const ids = [...userMessage.matchAll(/id=([A-Za-z0-9-]+)/g)].map((m) => m[1]);
    const hallucinate = userMessage.includes("测试幻觉");
    const firstId = ids[0] ?? "UNKNOWN";

    // 从第一个片段的正文里截取一段原文作为 quote，模拟真实模型的「忠实引用」
    const lines = userMessage.split("\n");
    const headerIndex = lines.findIndex((line) => line.startsWith("[片段1]"));
    const fragmentBody = headerIndex >= 0 ? (lines[headerIndex + 1] ?? "").trim() : "";
    const quote = fragmentBody.slice(0, 18);

    const payload = {
      answer: fragmentBody
        ? `（mock 生成）根据已审核资料：${fragmentBody.slice(0, 46)}`
        : "（mock 生成）未找到可引用的片段。",
      citations: [
        {
          id: firstId,
          quote: hallucinate ? "这段原文在知识库里根本不存在，用于测试引用校验" : quote,
        },
      ],
    };

    res.end(
      JSON.stringify({
        id: "chatcmpl-mock",
        object: "chat.completion",
        model: MODEL_ID,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: JSON.stringify(payload) },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 180, completion_tokens: 60, total_tokens: 240 },
      }),
    );
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/embeddings") {
    const body = await readBody(req);
    const input = Array.isArray(body.input) ? body.input : [body.input ?? ""];
    res.end(
      JSON.stringify({
        object: "list",
        model: "mock-embed",
        data: input.map((_, index) => ({
          object: "embedding",
          index,
          embedding: Array.from({ length: 8 }, () => Number(Math.random().toFixed(6))),
        })),
      }),
    );
    return;
  }

  res.statusCode = 404;
  res.end(JSON.stringify({ error: { message: `未知路径 ${url.pathname}` } }));
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[mock-llm] listening on http://127.0.0.1:${PORT}/v1`);
});
