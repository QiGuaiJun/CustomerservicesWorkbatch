import type { NextFunction, Request, Response } from "express";
import type { Agent } from "@csw/shared";
import { HttpError } from "./http";
import { SESSION_COOKIE, getSessionAgent } from "./session";

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) {
    next(new HttpError(401, "请先登录", "unauthorized"));
    return;
  }
  const agent = getSessionAgent(token);
  if (!agent) {
    next(new HttpError(401, "登录已失效，请重新登录", "unauthorized"));
    return;
  }
  req.agent = agent;
  next();
}

export function currentAgent(req: Request): Agent {
  if (!req.agent) throw new HttpError(401, "请先登录", "unauthorized");
  return req.agent;
}

export function requireManager(req: Request): Agent {
  const agent = currentAgent(req);
  if (agent.role !== "manager") {
    throw new HttpError(403, "该操作仅限管理人员", "forbidden");
  }
  return agent;
}
