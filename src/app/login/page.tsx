"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { Button, Input } from "@/components/ui";
import { Egg, Lock, ShieldCheck } from "lucide-react";

export default function LoginPage() {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("admin123");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { refresh } = useAuth();
  const router = useRouter();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Invalid login credentials");
        setLoading(false);
        return;
      }
      await refresh();
      router.replace("/");
    } catch {
      setError("Unable to connect to server. Please try again.");
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0f172a] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-2xl border border-slate-200">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="h-14 w-14 rounded-2xl bg-orange-600 text-white flex items-center justify-center shadow-md mb-3">
            <Egg className="h-8 w-8" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">
            Egg Distribution &amp; Sale Point ERP
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Wholesale &amp; Retail Egg Management System • Pakistan (PKR / PKT)
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Username or Email"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="admin"
            autoFocus
            required
          />
          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            required
          />

          <Button type="submit" variant="action" size="lg" loading={loading} className="w-full mt-2">
            <Lock className="h-4 w-4" />
            Sign In to Business ERP
          </Button>
        </form>

        <div className="mt-6 rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-600 space-y-1.5">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Default Accounts (Change password in Settings)
          </div>
          <div className="flex justify-between">
            <span>Admin (Full Access):</span>
            <code className="font-mono font-semibold text-slate-800">admin / admin123</code>
          </div>
          <div className="flex justify-between">
            <span>Staff (Sales Counter):</span>
            <code className="font-mono font-semibold text-slate-800">staff / staff123</code>
          </div>
        </div>
      </div>
    </div>
  );
}
