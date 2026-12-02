import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
export const projectRoot = resolve(here, "../../../..");

export const dbPath = process.env.DB_PATH ?? resolve(projectRoot, "data/sqlite/workbench.db");

mkdirSync(dirname(dbPath), { recursive: true });

/**
 * 使用 Node 22 内置 node:sqlite：零原生依赖，避免 Windows 上编译 better-sqlite3。
 * 单机 2~5 人场景足够，WAL + busy_timeout 处理并发写。
 */
export const db = new DatabaseSync(dbPath);

db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA busy_timeout = 5000");
db.exec("PRAGMA foreign_keys = ON");

/**
 * node:sqlite 未提供 db.transaction 封装，这里补一个。
 * 注意：不支持嵌套事务，调用方不得在事务内再开事务。
 */
export function withTransaction<T>(fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function closeDb(): void {
  db.close();
}
