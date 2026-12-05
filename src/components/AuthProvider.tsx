"use client";

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Locale } from "@/lib/i18n";

export interface ClientUser {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: "admin" | "staff";
  permissions: string[];
}

export interface ClientSettings {
  business_name: string;
  business_logo: string;
  business_address: string;
  phone: string;
  currency: string;
  invoice_prefix: string;
  purchase_prefix: string;
  default_tray_eggs: number;
  default_carton_trays: number;
  low_stock_threshold_eggs: number;
  allow_negative_stock_override: number;
  payment_methods: string;
  expense_categories: string;
  date_format: string;
  timezone: string;
  language: string;
  receipt_footer: string;
}

interface AuthContextValue {
  user: ClientUser | null;
  settings: ClientSettings | null;
  hasDemoData: boolean;
  dbDialect: "postgres" | "sqlite" | null;
  loading: boolean;
  locale: Locale;
  setLocale: (loc: Locale) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  canAccess: (moduleKey: string) => boolean;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  settings: null,
  hasDemoData: false,
  dbDialect: null,
  loading: true,
  locale: "en",
  setLocale: () => {},
  refresh: async () => {},
  logout: async () => {},
  canAccess: () => false,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<ClientUser | null>(null);
  const [settings, setSettings] = useState<ClientSettings | null>(null);
  const [hasDemoData, setHasDemoData] = useState(false);
  const [dbDialect, setDbDialect] = useState<"postgres" | "sqlite" | null>(null);
  const [loading, setLoading] = useState(true);
  const [locale, setLocale] = useState<Locale>("en");
  const pathname = usePathname();
  const router = useRouter();

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setUser(data.user);
        setSettings(data.settings);
        setHasDemoData(Boolean(data.hasDemoData));
        setDbDialect(data.dbDialect || null);
        if (data.settings?.language === "ur" || data.settings?.language === "en") {
          setLocale(data.settings.language);
        }
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!loading && !user && pathname !== "/login") {
      router.replace("/login");
    }
  }, [loading, user, pathname, router]);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    router.replace("/login");
  }, [router]);

  const canAccess = useCallback(
    (moduleKey: string) => {
      if (!user) return false;
      if (user.role === "admin") return true;
      return user.permissions.includes(moduleKey);
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{ user, settings, hasDemoData, dbDialect, loading, locale, setLocale, refresh, logout, canAccess }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
