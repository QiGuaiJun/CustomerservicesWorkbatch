import { nowText, type QaItem } from "@csw/shared";
import { db, withTransaction } from "../../db/client";
import { withFailover, type AttemptOutcome } from "../model/failover";
import { resolveProvider } from "../model/model.repo";
import { allQaForSearch } from "../qa/qa.repo";

const BATCH_SIZE = 32;

export interface VectorIndexStatus {
  ready: boolean;
  model: string | null;
  chunks: number;
  qaCount: number;
  dim: number;
  updatedAt: string | null;
  /** 索引覆盖的 QA 数与当前已发布 QA 数的差异，用于提示需要重建 */
  stale: boolean;
  publishedCount: number;
}

function toBuffer(vec: number[]): Buffer {
  const f32 = new Float32Array(vec);
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
}

function fromBuffer(buf: Buffer): Float32Array {
  // 复制一份，避免 node:sqlite 返回的 Buffer 复用底层内存
  const copy = Buffer.from(buf);
  return new Float32Array(copy.buffer, copy.byteOffset, copy.byteLength / 4);
}

/** 一个 QA 的检索单元：标准问题 + 每条相似问法，各自独立成向量 */
export function chunksOf(qa: Pick<QaItem, "question" | "similar">): string[] {
  const all = [qa.question, ...qa.similar].map((s) => s.trim()).filter(Boolean);
  return Array.from(new Set(all));
}

export function indexStatus(): VectorIndexStatus {
  const row = db
    .prepare("SELECT COUNT(*) AS chunks, COUNT(DISTINCT qa_id) AS qas, MAX(updated_at) AS at FROM qa_vector")
    .get() as { chunks: number; qas: number; at: string | null };
  const meta = db.prepare("SELECT model, dim FROM qa_vector LIMIT 1").get() as
    | { model: string; dim: number }
    | undefined;
  const published = db.prepare("SELECT COUNT(*) AS c FROM qa WHERE status = 'published'").get() as { c: number };

  return {
    ready: row.chunks > 0 && Boolean(meta),
    model: meta?.model ?? null,
    chunks: row.chunks,
    qaCount: row.qas,
    dim: meta?.dim ?? 0,
    updatedAt: row.at,
    stale: row.qas !== published.c,
    publishedCount: published.c,
  };
}

export interface RebuildResult {
  qaCount: number;
  chunkCount: number;
  model: string;
  dim: number;
  durationMs: number;
}

/**
 * 全量重建向量索引。已发布 QA 数量在千级以内，全量重建比增量维护更简单可靠，
 * QA 审核、停用、编辑后由管理员手动或定时触发即可。
 */
export async function rebuildIndex(): Promise<RebuildResult> {
  const resolved = resolveProvider("embed");
  if (!resolved) {
    throw new Error("未配置向量模型，请先在系统设置中新增 purpose=embed 的模型");
  }

  const started = Date.now();
  const qas = allQaForSearch();
  if (qas.length === 0) {
    throw new Error("没有已发布的 QA，无法建立索引");
  }

  const items: Array<{ qaId: string; index: number; text: string }> = [];
  for (const qa of qas) {
    chunksOf(qa).forEach((text, index) => items.push({ qaId: qa.id, index, text }));
  }

  let dim = 0;
  const rows: Array<{ qaId: string; index: number; text: string; vector: Buffer }> = [];

  for (let offset = 0; offset < items.length; offset += BATCH_SIZE) {
    const batch = items.slice(offset, offset + BATCH_SIZE);
    const vectors = await resolved.provider.embed(batch.map((b) => b.text));
    vectors.forEach((vec, i) => {
      if (dim === 0) dim = vec.length;
      if (vec.length !== dim) throw new Error(`向量维度不一致：期望 ${dim}，实际 ${vec.length}`);
      rows.push({ ...batch[i], vector: toBuffer(vec) });
    });
  }

  const now = nowText();
  withTransaction(() => {
    db.prepare("DELETE FROM qa_vector").run();
    const insert = db.prepare(
      "INSERT INTO qa_vector (qa_id, chunk_index, chunk_text, dim, vector, model, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of rows) {
      insert.run(row.qaId, row.index, row.text, dim, row.vector, resolved.model, now);
    }
  });

  return {
    qaCount: qas.length,
    chunkCount: rows.length,
    model: resolved.model,
    dim,
    durationMs: Date.now() - started,
  };
}

export function clearIndex(): void {
  db.prepare("DELETE FROM qa_vector").run();
}

export interface VectorHit {
  qaId: string;
  score: number;
  matchedText: string;
}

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

/**
 * 向量召回：返回每个 QA 的最高分（标准问题或任一相似问法命中都算）。
 * 133 条 QA 约 200 个向量，一次性读入内存做暴力余弦耗时在 10ms 以内，
 * 不需要引入向量数据库。
 *
 * 走 withFailover 而不是直接 resolveProvider：向量模型挂掉时同样需要熔断，
 * 否则每次检索都要白等一次超时（150 秒）。全部不可用时返回 null，
 * 上层 searchKnowledge 会静默回退纯字符匹配。
 */
export async function searchByVector(query: string): Promise<Map<string, VectorHit> | null> {
  // 评测消融开关：置位后只走字符匹配，用于量出向量召回的真实增益
  if (process.env.CSW_DISABLE_VECTOR === "1") return null;

  const rows = db.prepare("SELECT qa_id, chunk_text, dim, vector, model FROM qa_vector").all() as unknown as Array<{
    qa_id: string;
    chunk_text: string;
    dim: number;
    vector: Buffer;
    model: string;
  }>;
  if (rows.length === 0) return null;

  const indexModel = rows[0].model;

  const result = await withFailover(
    "embed",
    async (resolved): Promise<AttemptOutcome<{ vectors: number[][]; model: string }>> => {
      // 索引模型与当前配置不一致时不做向量召回，避免拿不同模型的向量比较。
      // 这是「跳过」而非「失败」，所以不进熔断。
      if (resolved.model !== indexModel) {
        return {
          ok: false,
          error: `索引由 ${indexModel} 建立，与当前模型 ${resolved.model} 不一致`,
          transport: false,
        };
      }
      try {
        const vectors = await resolved.provider.embed([query]);
        return { ok: true, value: { vectors, model: resolved.model } };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "向量召回失败",
          transport: true,
        };
      }
    },
  );

  if (!result.value) return null;

  const [queryVector] = result.value.vectors;
  if (!queryVector) return null;
  const qv = new Float32Array(queryVector);

  const best = new Map<string, VectorHit>();
  for (const row of rows) {
    if (row.dim !== qv.length) continue;
    const score = cosine(qv, fromBuffer(row.vector));
    const prev = best.get(row.qa_id);
    if (!prev || score > prev.score) {
      best.set(row.qa_id, { qaId: row.qa_id, score, matchedText: row.chunk_text });
    }
  }
  return best;
}
