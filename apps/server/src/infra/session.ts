import { createHash, randomBytes } from "node:crypto";
import { nowText, type Agent, type AgentRole } from "@csw/shared";
import { db } from "../db/client";

const TTL_MS = 12 * 60 * 60 * 1000;
export const SESSION_COOKIE = "csw_session";

function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Cookie 里只放随机 token，库里存其 SHA-256。
 * 这样即使数据库被拿走，也无法反推可用会话。
 */
export function createSession(agentId: string): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString("hex");
  const now = Date.now();
  const expiresAt = nowText(new Date(now + TTL_MS));
  db.prepare("INSERT INTO session (id, agent_id, created_at, expires_at) VALUES (?, ?, ?, ?)").run(
    digest(token),
    agentId,
    nowText(new Date(now)),
    expiresAt,
  );
  return { token, expiresAt };
}

export function getSessionAgent(token: string): Agent | null {
  const row = db
    .prepare(
      `SELECT a.id, a.name, a.role, a.phone, a.avatar, s.expires_at FROM session s JOIN agent a ON a.id = s.agent_id
       WHERE s.id = ? AND a.status = 'active'`,
    )
    .get(digest(token)) as
    | { id: string; name: string; role: AgentRole; phone: string | null; avatar: string | null; expires_at: string }
    | undefined;

  if (!row) return null;
  if (row.expires_at <= nowText()) {
    destroySession(token);
    return null;
  }
  return { id: row.id, name: row.name, role: row.role, phone: row.phone ?? null, avatar: row.avatar ?? null };
}

export function destroySession(token: string): void {
  db.prepare("DELETE FROM session WHERE id = ?").run(digest(token));
}

/** 每天登录时顺手清理过期会话，避免表无限增长 */
export function purgeExpiredSessions(): void {
  db.prepare("DELETE FROM session WHERE expires_at <= ?").run(nowText());
}

export interface CredentialRow {
  id: string;
  name: string;
  role: AgentRole;
  phone: string | null;
  avatar: string | null;
  password_hash: string | null;
  status: string;
}

export function findAgentByUsername(username: string): CredentialRow | null {
  const row = db
    .prepare("SELECT id, name, role, phone, avatar, password_hash, status FROM agent WHERE id = ?")
    .get(username) as CredentialRow | undefined;
  return row ?? null;
}
