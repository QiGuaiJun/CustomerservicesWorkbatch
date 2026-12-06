/**
 * 检索信号变换对比（一次性分析脚本，结论写进 docs/specs）
 *
 * 背景：bge-m3 的余弦分数被压缩在 0.45~0.86 窄区间，绝对分无法区分「真命中」与
 *      「语义相近但知识库无关」。本脚本对比三种信号变换：
 *        raw   原始余弦分
 *        z     (top1 - 全体均值) / 全体标准差 —— 衡量榜首相对整体的突出程度
 *        margin top1 - 全体中位数 —— 同上但抗离群
 * 用途：决定 searchKnowledge 用哪种信号做可靠性判定
 * 运行：npx tsx scripts/ops/compare_signals.ts
 * 最后修改：2026-12-06
 */
import { resolve } from "node:path";
import { projectRoot } from "../../apps/server/src/db/client";
import { loadCases } from "../../apps/server/src/modules/search/eval";
import { db } from "../../apps/server/src/db/client";
import { resolveProvider } from "../../apps/server/src/modules/model/model.repo";

function cosine(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

function fromBuffer(buf: Buffer): Float32Array {
  const copy = Buffer.from(buf);
  return new Float32Array(copy.buffer, copy.byteOffset, copy.byteLength / 4);
}

interface Stats {
  mean: number;
  std: number;
  median: number;
  max: number;
}

function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  const mid = Math.floor(sorted.length / 2);
  return {
    mean,
    std: Math.sqrt(variance),
    median: sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid],
    max: sorted[sorted.length - 1],
  };
}

interface Sample {
  id: string;
  expect: "hit" | "reject";
  correctTop1: boolean;
  raw: number;
  z: number;
  margin: number;
  /** 除榜首外的次高，用于看 top1/top2 分离度 */
  second: number;
}

async function main(): Promise<void> {
  const cases = loadCases(resolve(projectRoot, "tests/fixtures/retrieval-cases.json"));
  const resolved = resolveProvider("embed");
  if (!resolved) throw new Error("未配置 embed 模型");

  const rows = db.prepare("SELECT qa_id, dim, vector FROM qa_vector").all() as unknown as Array<{
    qa_id: string;
    dim: number;
    vector: Buffer;
  }>;
  const vectors = rows.map((r) => ({ qaId: r.qa_id, vec: fromBuffer(r.vector) }));

  const samples: Sample[] = [];
  for (const c of cases) {
    const [qv] = await resolved.provider.embed([c.query]);
    if (!qv) continue;
    const query = new Float32Array(qv);

    // 按 QA 取最高分
    const best = new Map<string, number>();
    for (const v of vectors) {
      if (v.vec.length !== query.length) continue;
      const s = cosine(query, v.vec);
      const prev = best.get(v.qaId);
      if (prev === undefined || s > prev) best.set(v.qaId, s);
    }
    const scores = Array.from(best.entries()).sort((a, b) => b[1] - a[1]);
    if (scores.length === 0) continue;

    const all = scores.map(([, s]) => s);
    const st = stats(all);
    const top = scores[0];
    const z = st.std === 0 ? 0 : (top[1] - st.mean) / st.std;

    samples.push({
      id: c.id,
      expect: c.expect,
      correctTop1: c.expect === "hit" && top[0] === c.qaId,
      raw: Number(top[1].toFixed(4)),
      z: Number(z.toFixed(3)),
      margin: Number((top[1] - st.median).toFixed(4)),
      second: scores[1] ? Number(scores[1][1].toFixed(4)) : 0,
    });
  }

  const pos = samples.filter((s) => s.expect === "hit" && s.correctTop1);
  const neg = samples.filter((s) => s.expect === "reject");

  console.log(`正样本(召回首位的) ${pos.length} 条，负样本 ${neg.length} 条`);
  console.log("");

  const show = (label: string, key: "raw" | "z" | "margin"): void => {
    const p = pos.map((s) => s[key]).sort((a, b) => a - b);
    const n = neg.map((s) => s[key]).sort((a, b) => a - b);
    console.log(`=== ${label} ===`);
    console.log(`  正样本 min=${p[0]}  p10=${p[Math.floor(p.length * 0.1)]}  median=${p[Math.floor(p.length / 2)]}`);
    console.log(`  负样本 max=${n[n.length - 1]}  p90=${n[Math.floor(n.length * 0.9)]}  median=${n[Math.floor(n.length / 2)]}`);
    // 算重叠：正样本里低于负样本最大值的条数
    const nMax = n[n.length - 1];
    const overlap = p.filter((v) => v <= nMax).length;
    console.log(`  重叠：${overlap}/${p.length} 条正样本低于负样本最高值`);
    console.log("");
  };

  show("原始余弦", "raw");
  show("z-score", "z");
  show("margin", "margin");

  // 对每个信号扫阈值，找误答=0 的最大可回答率
  const sweep = (key: "raw" | "z" | "margin", range: number[]): void => {
    console.log(`=== ${key} 阈值扫描（误答必须为 0）===`);
    let best: { t: number; rate: number } | null = null;
    for (const t of range) {
      const fp = neg.filter((s) => s[key] >= t).length;
      const tp = pos.filter((s) => s[key] >= t).length;
      const rate = tp / samples.filter((s) => s.expect === "hit").length;
      const flag = fp === 0 ? " ✓" : "";
      console.log(`  ${String(t).padEnd(7)} 可回答率=${(rate * 100).toFixed(1)}%  误答=${fp}${flag}`);
      if (fp === 0 && (!best || rate > best.rate)) best = { t, rate };
    }
    if (best) console.log(`  → 最优：阈值 ${best.t}，可回答率 ${(best.rate * 100).toFixed(1)}%`);
    console.log("");
  };

  sweep("raw", [0.5, 0.55, 0.6, 0.62, 0.65, 0.68, 0.7]);
  sweep("z", [1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]);
  sweep("margin", [0.1, 0.12, 0.15, 0.18, 0.2, 0.25, 0.3]);

  console.log("=== 逐条（按 z 升序）===");
  console.log("id    期望  raw     z      margin  second");
  for (const s of [...samples].sort((a, b) => a.z - b.z)) {
    const mark = s.expect === "hit" ? (s.correctTop1 ? "P-ok " : "P-mis") : "NEG  ";
    console.log(
      `${s.id.padEnd(5)} ${mark} ${String(s.raw).padEnd(7)} ${String(s.z).padEnd(6)} ${String(s.margin).padEnd(7)} ${s.second}`,
    );
  }
}

void main().catch((err: unknown) => {
  console.error("[compare] 失败：", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
