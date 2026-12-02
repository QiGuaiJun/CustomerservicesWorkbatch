import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { nowText } from "@csw/shared";
import { db, projectRoot } from "../db/client";

const BACKUP_DIR = resolve(projectRoot, "data/output/backup");
const KEEP = 7;

export interface BackupInfo {
  file: string;
  name: string;
  sizeKB: number;
  createdAt: string;
}

function ensureDir(): void {
  mkdirSync(BACKUP_DIR, { recursive: true });
}

function toInfo(name: string): BackupInfo {
  const full = resolve(BACKUP_DIR, name);
  const stat = statSync(full);
  return {
    file: `data/output/backup/${name}`,
    name,
    sizeKB: Math.round(stat.size / 1024),
    createdAt: nowText(stat.mtime),
  };
}

export function listBackups(): BackupInfo[] {
  ensureDir();
  return readdirSync(BACKUP_DIR)
    .filter((n) => n.endsWith(".db"))
    .map(toInfo)
    .sort((a, b) => (a.name < b.name ? 1 : -1));
}

/**
 * 用 VACUUM INTO 生成一致性快照。
 * 相比直接复制 workbench.db，它会把 WAL 中尚未合并的变更一并写入，
 * 且不需要停服务。VACUUM INTO 要求目标文件不存在，因此文件名带秒级时间戳。
 */
export function createBackup(): BackupInfo {
  ensureDir();
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
  const name = `workbench_${stamp}.db`;
  const target = resolve(BACKUP_DIR, name);
  const safePath = target.replace(/\\/g, "/").replace(/'/g, "''");

  db.exec(`VACUUM INTO '${safePath}'`);

  const backups = listBackups();
  backups.slice(KEEP).forEach((old) => {
    const full = resolve(BACKUP_DIR, old.name);
    if (existsSync(full)) rmSync(full, { force: true });
  });

  return toInfo(name);
}

export function latestBackup(): BackupInfo | null {
  const all = listBackups();
  return all[0] ?? null;
}

export const BACKUP_KEEP = KEEP;
