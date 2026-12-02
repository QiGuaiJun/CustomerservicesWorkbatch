import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { projectRoot } from "../db/client";

const KEY_FILE = resolve(projectRoot, "data/.secret-key");
const ALGORITHM = "aes-256-gcm";

/**
 * 主密钥来源优先级：环境变量 CSW_SECRET > data/.secret-key（首次自动生成）。
 * 该文件已被 .gitignore 覆盖，随项目目录一起备份；丢失后已存的 API Key 需重新填写。
 */
function loadKey(): Buffer {
  const fromEnv = process.env.CSW_SECRET;
  if (fromEnv && fromEnv.length >= 32) {
    return createHashKey(fromEnv);
  }
  if (existsSync(KEY_FILE)) {
    const stored = Buffer.from(readFileSync(KEY_FILE, "utf8").trim(), "hex");
    if (stored.length === 32) return stored;
    console.warn("[crypto] 主密钥文件长度异常，已重新生成（已保存的 API Key 需要重新填写）");
  }
  const key = randomBytes(32);
  mkdirSync(dirname(KEY_FILE), { recursive: true });
  writeFileSync(KEY_FILE, key.toString("hex"), { encoding: "utf8", mode: 0o600 });
  console.log("[crypto] 已生成本地主密钥 data/.secret-key，请随备份一同保存");
  return key;
}

function createHashKey(secret: string): Buffer {
  return createHash("sha256").update(secret).digest();
}

let cachedKey: Buffer | null = null;
function key(): Buffer {
  if (!cachedKey) cachedKey = loadKey();
  return cachedKey;
}

/** 输出格式：iv:authTag:cipherText，均为 hex */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(":");
  if (!ivHex || !tagHex || !dataHex) throw new Error("密钥格式不正确");
  const decipher = createDecipheriv(ALGORITHM, key(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8");
}

/** 只用于界面展示：sk-abcd****efgh */
export function maskSecret(plain: string | null): string | null {
  if (!plain) return null;
  if (plain.length <= 8) return "****";
  return `${plain.slice(0, 4)}****${plain.slice(-4)}`;
}
