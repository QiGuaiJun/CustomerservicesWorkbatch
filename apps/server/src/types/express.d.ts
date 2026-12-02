import type { Agent } from "@csw/shared";

declare global {
  namespace Express {
    interface Request {
      agent?: Agent;
    }
  }
}

export {};
