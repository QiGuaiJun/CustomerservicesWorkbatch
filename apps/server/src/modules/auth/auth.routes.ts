import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Router } from "express";
import { z } from "zod";
import { AGENT_ROLE_LABEL, type Agent } from "@csw/shared";
import { db, projectRoot } from "../../db/client";
import { HttpError } from "../../infra/http";
import { currentAgent, readCookie, requireAuth, requireManager } from "../../infra/auth";
import { hashPassword, verifyPassword } from "../../infra/password";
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

  const agent: Agent = {
    id: row.id,
    name: row.name,
    role: row.role,
    phone: row.phone ?? null,
    avatar: row.avatar ?? null,
  };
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

interface AgentListRow {
  id: string;
  username: string;
  name: string;
  phone: string | null;
  avatar: string | null;
  role: "agent" | "manager";
  status: "active" | "disabled";
  created_at: string;
}

const AVATAR_DIR = resolve(projectRoot, "data/uploads/avatars");

function saveAvatarFile(agentId: string, dataUrl: string): string {
  const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) throw new HttpError(400, "头像格式仅支持 PNG / JPG / WebP");
  const ext = m[1].toLowerCase() === "jpeg" ? "jpg" : m[1].toLowerCase();
  const buf = Buffer.from(m[2].replace(/\s+/g, ""), "base64");
  if (buf.length === 0) throw new HttpError(400, "头像文件为空");
  if (buf.length > 2 * 1024 * 1024) throw new HttpError(400, "头像文件不能超过 2 MB");

  mkdirSync(AVATAR_DIR, { recursive: true });
  const safeId = agentId.replace(/[^A-Za-z0-9_-]/g, "_");
  const fileName = `${safeId}_${Date.now()}.${ext}`;
  writeFileSync(resolve(AVATAR_DIR, fileName), buf);
  return `/api/auth/avatars/${fileName}`;
}

authRoutes.get("/avatars/:fileName", (req, res) => {
  const fileName = req.params.fileName;
  if (!/^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(fileName)) {
    throw new HttpError(400, "非法头像路径");
  }
  const abs = resolve(AVATAR_DIR, fileName);
  if (!existsSync(abs)) {
    throw new HttpError(404, "头像不存在", "not_found");
  }
  const ext = fileName.split(".").pop()?.toLowerCase();
  const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  res.setHeader("Content-Type", mime);
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.send(readFileSync(abs));
});

const phoneSchema = z
  .string()
  .trim()
  .max(20, "手机号过长")
  .refine((v) => v === "" || /^[0-9+\-\s]{6,20}$/.test(v), "手机号格式不正确");

const createAgentSchema = z.object({
  id: z.string().trim().min(2, "工号至少 2 位").max(20),
  name: z.string().trim().min(1, "姓名不能为空").max(30),
  phone: phoneSchema.optional(),
  role: z.enum(["agent", "manager"]).default("agent"),
  password: z.string().min(6, "初始密码至少 6 位").max(64).default("Csw@2026"),
  avatarBase64: z.string().optional(),
});

const updateAgentSchema = z.object({
  name: z.string().trim().min(1, "姓名不能为空").max(30).optional(),
  phone: phoneSchema.nullable().optional(),
  role: z.enum(["agent", "manager"]).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  resetPassword: z.string().min(6, "新密码至少 6 位").max(64).optional(),
  avatarBase64: z.string().optional(),
  clearAvatar: z.boolean().optional(),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(1, "姓名不能为空").max(30).optional(),
  phone: phoneSchema.nullable().optional(),
  avatarBase64: z.string().optional(),
  clearAvatar: z.boolean().optional(),
});

const changePasswordSchema = z.object({
  oldPassword: z.string().min(1, "请输入当前密码"),
  newPassword: z.string().min(6, "新密码至少 6 位").max(64),
});

function nowText(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

authRoutes.get("/agents", requireAuth, (req, res) => {
  requireManager(req);
  const rows = db
    .prepare("SELECT id, username, name, phone, avatar, role, status, created_at FROM agent ORDER BY id ASC")
    .all() as unknown as AgentListRow[];
  res.json({
    items: rows.map((r) => ({
      id: r.id,
      username: r.username,
      name: r.name,
      phone: r.phone ?? null,
      avatar: r.avatar ?? null,
      role: r.role,
      status: r.status,
      createdAt: r.created_at,
    })),
  });
});

authRoutes.post("/agents", requireAuth, (req, res) => {
  requireManager(req);
  const body = createAgentSchema.parse(req.body);
  const existing = db.prepare("SELECT id FROM agent WHERE id = ? OR username = ?").get(body.id, body.id);
  if (existing) throw new HttpError(409, `工号 ${body.id} 已存在`, "duplicate_agent");

  const now = nowText();
  const phone = body.phone?.trim() || null;
  const avatar = body.avatarBase64 ? saveAvatarFile(body.id, body.avatarBase64) : null;
  db.prepare(
    `INSERT INTO agent (id, username, name, phone, avatar, role, status, password_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
  ).run(body.id, body.id, body.name, phone, avatar, body.role, hashPassword(body.password), now);

  res.status(201).json({
    item: {
      id: body.id,
      username: body.id,
      name: body.name,
      phone,
      avatar,
      role: body.role,
      status: "active",
      createdAt: now,
    },
  });
});

authRoutes.patch("/agents/:id", requireAuth, (req, res) => {
  const manager = requireManager(req);
  const id = req.params.id;
  const patch = updateAgentSchema.parse(req.body);

  const row = db
    .prepare("SELECT id, username, name, phone, avatar, role, status, created_at FROM agent WHERE id = ?")
    .get(id) as AgentListRow | undefined;
  if (!row) throw new HttpError(404, "人员账号不存在", "not_found");
  if (id === manager.id && patch.status === "disabled") {
    throw new HttpError(400, "不能停用当前登录的管理员账号", "cannot_disable_self");
  }

  const nextName = patch.name ?? row.name;
  const nextPhone = patch.phone === undefined ? row.phone : patch.phone?.trim() || null;
  const nextAvatar = patch.clearAvatar
    ? null
    : patch.avatarBase64
      ? saveAvatarFile(id, patch.avatarBase64)
      : row.avatar;
  const nextRole = patch.role ?? row.role;
  const nextStatus = patch.status ?? row.status;

  if (patch.resetPassword) {
    db.prepare(
      "UPDATE agent SET name = ?, phone = ?, avatar = ?, role = ?, status = ?, password_hash = ? WHERE id = ?",
    ).run(nextName, nextPhone, nextAvatar, nextRole, nextStatus, hashPassword(patch.resetPassword), id);
  } else {
    db.prepare("UPDATE agent SET name = ?, phone = ?, avatar = ?, role = ?, status = ? WHERE id = ?").run(
      nextName,
      nextPhone,
      nextAvatar,
      nextRole,
      nextStatus,
      id,
    );
  }

  if (nextStatus === "disabled") {
    db.prepare("DELETE FROM session WHERE agent_id = ?").run(id);
  }

  res.json({
    item: {
      id: row.id,
      username: row.username,
      name: nextName,
      phone: nextPhone,
      avatar: nextAvatar,
      role: nextRole,
      status: nextStatus,
      createdAt: row.created_at,
    },
  });
});

authRoutes.patch("/profile", requireAuth, (req, res) => {
  const me = currentAgent(req);
  const patch = updateProfileSchema.parse(req.body);
  const row = db
    .prepare("SELECT id, name, phone, avatar, role FROM agent WHERE id = ?")
    .get(me.id) as { id: string; name: string; phone: string | null; avatar: string | null; role: Agent["role"] } | undefined;
  if (!row) throw new HttpError(404, "账号不存在", "not_found");

  const nextName = patch.name ?? row.name;
  const nextPhone = patch.phone === undefined ? row.phone : patch.phone?.trim() || null;
  const nextAvatar = patch.clearAvatar
    ? null
    : patch.avatarBase64
      ? saveAvatarFile(me.id, patch.avatarBase64)
      : row.avatar;

  db.prepare("UPDATE agent SET name = ?, phone = ?, avatar = ? WHERE id = ?").run(nextName, nextPhone, nextAvatar, me.id);

  const agent: Agent = {
    id: row.id,
    name: nextName,
    role: row.role,
    phone: nextPhone,
    avatar: nextAvatar,
  };
  res.json({ agent });
});

authRoutes.post("/change-password", requireAuth, (req, res) => {
  const me = currentAgent(req);
  const { oldPassword, newPassword } = changePasswordSchema.parse(req.body);
  const row = db.prepare("SELECT password_hash FROM agent WHERE id = ?").get(me.id) as
    | { password_hash: string | null }
    | undefined;
  if (!row || !verifyPassword(oldPassword, row.password_hash)) {
    throw new HttpError(400, "当前密码不正确", "invalid_password");
  }
  db.prepare("UPDATE agent SET password_hash = ? WHERE id = ?").run(hashPassword(newPassword), me.id);
  res.json({ ok: true });
});
