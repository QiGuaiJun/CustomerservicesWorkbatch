/**
 * 检索基线评测脚本
 *
 * 用途：用 tests/fixtures/retrieval-cases.json 的 100 条脱敏问法跑命中率，
 *      输出 top1/top3 命中率、端到端可回答率、拒答准确率，并把明细落到 data/output。
 * 输入：无（用例固定，知识库取当前 SQLite 中已发布的 QA）
 * 输出：控制台摘要 + data/output/YYYYMMDD_HHmm_retrieval-baseline.{json,md}
 * 运行：npm run eval:retrieval          （在项目根目录）
 *       npm run eval:retrieval -- --no-vector   仅字符匹配，用于对比消融
 * 最后修改：2026-12-06
 */
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { projectRoot } from "../../apps/server/src/db/client";
import {
  formatSummary,
  loadCases,
  runEval,
  type EvalSummary,
} from "../../apps/server/src/modules/search/eval";
import { indexStatus } from "../../apps/server/src/modules/search/vector";

function stamp(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function toMarkdown(summary: EvalSummary, index: ReturnType<typeof indexStatus>): string {
  const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;
  const rows = summary.cases.map(
    (c) =>
      `| ${c.id} | ${c.outcome} | ${c.expect} | ${c.query} | ${c.topQaId ?? "-"} | ${c.topScore} | ${c.expectedQaId ?? "-"} |`,
  );

  return `# 检索基线评测报告

- 生成时间：${new Date().toLocaleString("zh-CN", { hour12: false })}
- 向量索引：${index.ready ? `${index.model} / ${index.dim} 维 / ${index.chunks} 切片` : "未建立"}${index.stale ? "（已过期）" : ""}
- 拒答阈值：${summary.threshold}

## 总体指标

| 指标 | 数值 |
|---|---|
| 用例总数 | ${summary.total} |
| 正样本 top1 命中率 | ${pct(summary.recallAt1)} |
| 正样本 top3 命中率 | ${pct(summary.recallAt3)} |
| 端到端可回答率 | ${pct(summary.answerableRate)} |
| 负样本正确拒答率 | ${pct(summary.rejectRate)} |
| 负样本误答数 | ${summary.falsePositives} |
| 正样本被阈值误杀 | ${summary.belowThreshold} |

## 明细

| 用例 | 结果 | 期望 | 问法 | top1 | 分数 | 预期 QA |
|---|---|---|---|---|---|---|
${rows.join("\n")}
`;
}

const args = process.argv.slice(2);

async function main(): Promise<void> {
  if (args.includes("--no-vector")) {
    // 消融对比：置位后检索层只走字符匹配，用于量出向量召回的真实增益
    process.env.CSW_DISABLE_VECTOR = "1";
    console.log("[eval] 已禁用向量召回（纯字符匹配基线）");
  }

  const caseFile = resolve(projectRoot, "tests/fixtures/retrieval-cases.json");
  const cases = loadCases(caseFile);
  console.log(`[eval] 载入 ${cases.length} 条用例：${caseFile}`);

  const index = indexStatus();
  console.log(
    `[eval] 向量索引：${index.ready ? `${index.model} ${index.dim} 维 ${index.chunks} 切片` : "未建立"}${index.stale ? "（已过期，建议重建）" : ""}`,
  );

  const summary = await runEval(cases);
  console.log("");
  console.log(formatSummary(summary));

  const outDir = resolve(projectRoot, "data/output");
  mkdirSync(outDir, { recursive: true });
  const base = resolve(outDir, `${stamp()}_retrieval-baseline`);
  writeFileSync(`${base}.json`, JSON.stringify({ index, summary }, null, 2), "utf8");
  writeFileSync(`${base}.md`, toMarkdown(summary, index), "utf8");
  console.log("");
  console.log(`[eval] 明细已写入：${base}.json / .md`);

  // 硬性门槛：负样本误答必须为 0（PRD §8.2「无依据回答率 = 0」），否则退出码非 0
  if (summary.falsePositives > 0) {
    console.error(`[eval] 不合格：${summary.falsePositives} 条负样本被误答`);
    process.exitCode = 1;
  }
}

void main().catch((err: unknown) => {
  console.error("[eval] 执行失败：", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

