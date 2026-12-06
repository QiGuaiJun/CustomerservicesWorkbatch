/**
 * 拒答阈值标定工具
 *
 * 用途：知识库扩量后重新标定 REJECT_THRESHOLD 与 VECTOR_REJECT_THRESHOLD。
 *      扫多个候选阈值与候选判定规则，输出「正样本可回答率 / 负样本误答数」曲线，
 *      用数据选定阈值，而不是凭感觉调。
 * 输入：tests/fixtures/retrieval-cases.json + 当前 SQLite 知识库
 * 输出：控制台表格（2026-12-06 的结论已写入 docs/specs/development-plan-and-feature-list.md 附二）
 * 运行：npx tsx scripts/ops/calibrate_threshold.ts
 * 最后修改：2026-12-06
 */
import { resolve } from "node:path";
import { projectRoot } from "../../apps/server/src/db/client";
import { loadCases } from "../../apps/server/src/modules/search/eval";
import { searchKnowledge } from "../../apps/server/src/modules/search/search.service";
import { searchByVector } from "../../apps/server/src/modules/search/vector";
import { scoreOne, buildCorpus } from "@csw/shared";
import { allQaForSearch } from "../../apps/server/src/modules/qa/qa.repo";

interface Row {
  id: string;
  expect: "hit" | "reject";
  qaId?: string;
  topQaId: string | null;
  hybrid: number;
  vectorScore: number;
  charScore: number;
}

async function collect(): Promise<Row[]> {
  const cases = loadCases(resolve(projectRoot, "tests/fixtures/retrieval-cases.json"));
  const qas = allQaForSearch();
  const corpus = buildCorpus(qas);
  const rows: Row[] = [];

  for (const c of cases) {
    const hits = await searchKnowledge(c.query, 5);
    const top = hits[0] ?? null;

    // 单独取向量分与字符分，用于评估「双信号」规则
    let vectorScore = 0;
    const vh = await searchByVector(c.query).catch(() => null);
    if (vh && top) vectorScore = vh.get(top.qa.id)?.score ?? 0;
    const charScore = top ? scoreOne(c.query, top.qa, corpus).score : 0;

    rows.push({
      id: c.id,
      expect: c.expect,
      qaId: c.qaId,
      topQaId: top?.qa.id ?? null,
      hybrid: top ? Number(top.score.toFixed(4)) : 0,
      vectorScore: Number(vectorScore.toFixed(4)),
      charScore: Number(charScore.toFixed(4)),
    });
  }
  return rows;
}

function evaluate(
  rows: Row[],
  rule: (r: Row) => boolean,
  label: string,
): { label: string; answerable: number; total: number; fp: number; negTotal: number } {
  const pos = rows.filter((r) => r.expect === "hit");
  const neg = rows.filter((r) => r.expect === "reject");
  const answerable = pos.filter((r) => r.topQaId === r.qaId && rule(r)).length;
  const fp = neg.filter((r) => rule(r)).length;
  return { label, answerable, total: pos.length, fp, negTotal: neg.length };
}

function pct(n: number, d: number): string {
  return d === 0 ? "-" : `${((n / d) * 100).toFixed(1)}%`;
}

async function main(): Promise<void> {
  const rows = await collect();

  console.log("=== 单一混合分阈值扫描 ===");
  console.log("阈值     可回答率  误答数  误答率");
  for (const t of [0.3, 0.4, 0.45, 0.5, 0.52, 0.55, 0.58, 0.6, 0.62, 0.65, 0.68, 0.7]) {
    const r = evaluate(rows, (x) => x.hybrid >= t, `hybrid>=${t}`);
    console.log(
      `${t.toFixed(2).padEnd(8)} ${pct(r.answerable, r.total).padEnd(9)} ${String(r.fp).padEnd(7)} ${pct(r.fp, r.negTotal)}`,
    );
  }

  console.log("");
  console.log("=== 双信号规则：向量分 + 字符分 ===");
  console.log("规则                                        可回答率  误答数");
  const rules: Array<{ label: string; fn: (r: Row) => boolean }> = [
    { label: "vec>=0.60 或 char>=0.35", fn: (r) => r.vectorScore >= 0.6 || r.charScore >= 0.35 },
    { label: "vec>=0.62 或 char>=0.30", fn: (r) => r.vectorScore >= 0.62 || r.charScore >= 0.3 },
    { label: "vec>=0.65 或 char>=0.30", fn: (r) => r.vectorScore >= 0.65 || r.charScore >= 0.3 },
    { label: "vec>=0.60 且 char>=0.15", fn: (r) => r.vectorScore >= 0.6 && r.charScore >= 0.15 },
    { label: "vec>=0.58 且 char>=0.20", fn: (r) => r.vectorScore >= 0.58 && r.charScore >= 0.2 },
    { label: "hybrid>=0.60 且 char>=0.15", fn: (r) => r.hybrid >= 0.6 && r.charScore >= 0.15 },
    { label: "hybrid>=0.62", fn: (r) => r.hybrid >= 0.62 },
    { label: "hybrid>=0.62 或 char>=0.45", fn: (r) => r.hybrid >= 0.62 || r.charScore >= 0.45 },
  ];
  for (const rule of rules) {
    const r = evaluate(rows, rule.fn, rule.label);
    console.log(`${rule.label.padEnd(42)} ${pct(r.answerable, r.total).padEnd(9)} ${r.fp}`);
  }

  console.log("");
  console.log("=== 逐条对照（按 char 分降序）===");
  console.log("id    期望   top1                hybrid  vec     char");
  const sorted = [...rows].sort((a, b) => b.charScore - a.charScore);
  for (const r of sorted) {
    const mark = r.expect === "hit" ? (r.topQaId === r.qaId ? "P-ok " : "P-mis") : "NEG  ";
    console.log(
      `${r.id.padEnd(5)} ${mark}  ${String(r.topQaId ?? "-").padEnd(19)} ${String(r.hybrid).padEnd(7)} ${String(r.vectorScore).padEnd(7)} ${r.charScore}`,
    );
  }
}

void main().catch((err: unknown) => {
  console.error("[calibrate] 失败：", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
