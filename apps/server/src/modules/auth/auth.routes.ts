import { Router } from "express";
import { z } from "zod";
import { AGENT_ROLE_LABEL, type Agent } from "@csw/shared";
import { HttpError } from "../../infra/http";
import { currentAgent, readCookie, requireAuth } from "../../infra/auth";
import { verifyPassword } from "../../infra/password";
import {
  SESSION_COOKIE,
  createSession,
  destroySession,
  findAgentByUsername,
  purgeExpiredSessions,
} from "../../infra/session";

export const authRoutes = Router();

const TTL_MS = 12 * 60 * 60 * 1000;

const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: false,
  path: "/",
  maxAge: TTL_MS,
};

const loginSchema = z.object({
  username: z.string().trim().min(1, "请输入账号"),
  password: z.string().min(1, "请输入密码"),
});

authRoutes.post("/login", (req, res) => {
  const { username, password } = loginSchema.parse(req.body);
  const row = findAgentByUsername(username);

  // 账号不存在与密码错误返回同一提示，避免账号枚举
  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new HttpError(401, "账号或密码不正确", "invalid_credentials");
  }
  if (row.status !== "active") {
    throw new HttpError(403, "该账号已停用，请联系管理员", "forbidden");
  }

  purgeExpiredSessions();
  const { token } = createSession(row.id);
  res.cookie(SESSION_COOKIE, token, cookieOptions);

  const agent: Agent = { id: row.id, name: row.name, role: row.role };
  res.json({ agent, roleLabel: AGENT_ROLE_LABEL[row.role] });
});

authRoutes.post("/logout", (req, res) => {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) destroySession(token);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.json({ ok: true });
});

authRoutes.get("/me", requireAuth, (req, res) => {
  const agent = currentAgent(req);
  res.json({ agent, roleLabel: AGENT_ROLE_LABEL[agent.role] });
});
