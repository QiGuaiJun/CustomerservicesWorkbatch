import { randomUUID } from "node:crypto";
import { nowText } from "@csw/shared";
import { db } from "../../db/client";
import { decryptSecret, encryptSecret, maskSecret } from "../../infra/crypto";
import { createOpenAiCompatible, type LlmProvider } from "../../infra/llm/provider";

export type ModelPurpose = "generate" | "embed";

interface ModelRow {
  id: string;
  name: string;
  provider: string;
  base_url: string;
  model: string;
  api_key_enc: string | null;
  purpose: ModelPurpose;
  temperature: number;
  enabled: number;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface ModelPublic {
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  model: string;
  purpose: ModelPurpose;
  temperature: number;
  enabled: boolean;
  isDefault: boolean;
  hasKey: boolean;
  keyMask: string | null;
  createdAt: string;
  updatedAt: string;
}

function safeDecrypt(enc: string | null): string | null {
  if (!enc) return null;
  try {
    return decryptSecret(enc);
  } catch {
    console.warn("[model] API Key 解密失败，可能主密钥已更换");
    return null;
  }
}

function toPublic(row: ModelRow): ModelPublic {
  const plain = safeDecrypt(row.api_key_enc);
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    baseUrl: row.base_url,
    model: row.model,
    purpose: row.purpose,
    temperature: row.temperature,
    enabled: row.enabled === 1,
    isDefault: row.is_default === 1,
    hasKey: Boolean(row.api_key_enc),
    keyMask: maskSecret(plain),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listModels(): ModelPublic[] {
  const rows = db
    .prepare("SELECT * FROM model_config ORDER BY purpose, is_default DESC, created_at DESC")
    .all() as unknown as ModelRow[];
  return rows.map(toPublic);
}

export function getModelRow(id: string): ModelRow | null {
  const row = db.prepare("SELECT * FROM model_config WHERE id = ?").get(id) as ModelRow | undefined;
  return row ?? null;
}

export function getDefaultRow(purpose: ModelPurpose): ModelRow | null {
  const row = db
    .prepare("SELECT * FROM model_config WHERE purpose = ? AND enabled = 1 AND is_default = 1")
    .get(purpose) as ModelRow | undefined;
  return row ?? null;
}

export interface CreateModelInput {
  name: string;
  baseUrl: string;
  model: string;
  apiKey?: string | null;
  purpose: ModelPurpose;
  temperature?: number;
  enabled?: boolean;
}

export function createModel(input: CreateModelInput): ModelPublic {
  const id = `MDL-${randomUUID().slice(0, 8)}`;
  const now = nowText();
  const existing = db.prepare("SELECT COUNT(*) AS c FROM model_config WHERE purpose = ?").get(input.purpose) as {
    c: number;
  };
  const isDefault = existing.c === 0 ? 1 : 0;

  db.prepare(
    `INSERT INTO model_config (id, name, provider, base_url, model, api_key_enc, purpose, temperature, enabled, is_default, created_at, updated_at)
     VALUES (?, ?, 'openai-compatible', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name,
    input.baseUrl,
    input.model,
    input.apiKey ? encryptSecret(input.apiKey) : null,
    input.purpose,
    input.temperature ?? 0.2,
    input.enabled === false ? 0 : 1,
    isDefault,
    now,
    now,
  );

  return toPublic(getModelRow(id) as ModelRow);
}

export interface UpdateModelInput {
  name?: string;
  baseUrl?: string;
  model?: string;
  /** undefined 表示不改；空字符串表示清空密钥 */
  apiKey?: string | null;
  temperature?: number;
  enabled?: boolean;
}

export function updateModel(id: string, input: UpdateModelInput): ModelPublic | null {
  const row = getModelRow(id);
  if (!row) return null;

  const keyEnc =
    input.apiKey === undefined ? row.api_key_enc : input.apiKey ? encryptSecret(input.apiKey) : null;

  db.prepare(
    `UPDATE model_config SET name = ?, base_url = ?, model = ?, api_key_enc = ?, temperature = ?, enabled = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    input.name ?? row.name,
    input.baseUrl ?? row.base_url,
    input.model ?? row.model,
    keyEnc,
    input.temperature ?? row.temperature,
    (input.enabled ?? row.enabled === 1) ? 1 : 0,
    nowText(),
    id,
  );

  return toPublic(getModelRow(id) as ModelRow);
}

export function removeModel(id: string): boolean {
  const row = getModelRow(id);
  if (!row) return false;
  db.prepare("DELETE FROM model_config WHERE id = ?").run(id);
  // 删除的是默认模型时，把同用途下最早的一条提升为默认，避免生成能力空转
  if (row.is_default === 1) {
    const next = db
      .prepare("SELECT id FROM model_config WHERE purpose = ? AND enabled = 1 ORDER BY created_at LIMIT 1")
      .get(row.purpose) as { id: string } | undefined;
    if (next) db.prepare("UPDATE model_config SET is_default = 1 WHERE id = ?").run(next.id);
  }
  return true;
}

export function setDefaultModel(id: string): ModelPublic | null {
  const row = getModelRow(id);
  if (!row) return null;
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE model_config SET is_default = 0 WHERE purpose = ?").run(row.purpose);
    db.prepare("UPDATE model_config SET is_default = 1, enabled = 1, updated_at = ? WHERE id = ?").run(nowText(), id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return toPublic(getModelRow(id) as ModelRow);
}

export interface ResolvedProvider {
  provider: LlmProvider;
  configId: string;
  model: string;
}

/** 取指定用途的默认模型；未配置或已停用时返回 null，调用方需降级处理 */
export function resolveProvider(purpose: ModelPurpose): ResolvedProvider | null {
  const row = getDefaultRow(purpose);
  if (!row) return null;
  return {
    provider: createOpenAiCompatible({
      baseUrl: row.base_url,
      model: row.model,
      apiKey: safeDecrypt(row.api_key_enc),
      temperature: row.temperature,
    }),
    configId: row.id,
    model: row.model,
  };
}

/**
 * 按「默认优先、其余按创建时间」列出该用途下全部启用的模型，供故障转移使用。
 * 默认模型排第一，保证正常路径与 resolveProvider 行为一致。
 */
export function listEnabledRows(purpose: ModelPurpose): ModelRow[] {
  const rows = db
    .prepare(
      "SELECT * FROM model_config WHERE purpose = ? AND enabled = 1 ORDER BY is_default DESC, created_at ASC",
    )
    .all(purpose) as unknown as ModelRow[];
  return rows;
}

export function toResolved(row: ModelRow): ResolvedProvider {
  return {
    provider: createOpenAiCompatible({
      baseUrl: row.base_url,
      model: row.model,
      apiKey: safeDecrypt(row.api_key_enc),
      temperature: row.temperature,
    }),
    configId: row.id,
    model: row.model,
  };
}

export function buildProviderFromRow(row: ModelRow): LlmProvider {
  return createOpenAiCompatible({
    baseUrl: row.base_url,
    model: row.model,
    apiKey: safeDecrypt(row.api_key_enc),
    temperature: row.temperature,
  });
}
