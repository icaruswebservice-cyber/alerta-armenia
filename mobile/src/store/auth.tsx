import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

import { api, User } from "../api/client";
import { getToken, setToken } from "./storage";

interface AuthCtx {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!(await getToken())) {
      setUser(null);
      return;
    }
    try {
      setUser(await api.me());
    } catch {
      await setToken(null);
      setUser(null);
    }
  }, []);

  useEffect(() => {
    refresh().finally(() => setLoading(false));
  }, [refresh]);

  const value: AuthCtx = {
    user,
    loading,
    refresh,
    login: async (email, password) => {
      const r = await api.login(email, password);
      await setToken(r.access_token);
      setUser(r.user);
    },
    register: async (email, password, name) => {
      const r = await api.register(email, password, name);
      await setToken(r.access_token);
      setUser(r.user);
    },
    logout: async () => {
      await setToken(null);
      setUser(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth fuera de AuthProvider");
  return c;
}
