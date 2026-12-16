import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Spin } from "antd";
import type { Agent } from "@csw/shared";
import { api } from "@/features/api/client";

interface AuthValue {
  agent: Agent | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshAgent: () => Promise<void>;
  setAgentDirect: (next: Agent) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [agent, setAgent] = useState<Agent | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    api
      .me()
      .then((res) => {
        if (alive) setAgent(res.agent);
      })
      .catch(() => {
        if (alive) setAgent(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const res = await api.login(username, password);
    setAgent(res.agent);
  }, []);

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    setAgent(null);
  }, []);

  const refreshAgent = useCallback(async () => {
    try {
      const res = await api.me();
      setAgent(res.agent);
    } catch {
      // ignore
    }
  }, []);

  const setAgentDirect = useCallback((next: Agent) => {
    setAgent(next);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ agent, loading, login, logout, refreshAgent, setAgentDirect }),
    [agent, loading, login, logout, refreshAgent, setAgentDirect],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth 必须在 AuthProvider 内使用");
  return ctx;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { agent, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center" }}>
        <Spin tip="正在校验登录状态" />
      </div>
    );
  }

  if (!agent) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return <>{children}</>;
}
