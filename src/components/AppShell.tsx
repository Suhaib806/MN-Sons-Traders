"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { t, isRTL } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  LayoutDashboard,
  ReceiptText,
  History,
  Store,
  Wallet,
  BookOpen,
  ShoppingCart,
  Truck,
  Banknote,
  Boxes,
  SlidersHorizontal,
  RotateCcw,
  Receipt,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  Egg,
  Globe,
  ShieldCheck,
} from "lucide-react";

interface NavItem {
  key: string;
  moduleKey: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { key: "dashboard", moduleKey: "dashboard", href: "/", icon: LayoutDashboard },
  { key: "salesBilling", moduleKey: "sales", href: "/sales/new", icon: ReceiptText },
  { key: "salesHistory", moduleKey: "sales", href: "/sales", icon: History },
  { key: "customers", moduleKey: "customers", href: "/customers", icon: Store },
  { key: "customerPayments", moduleKey: "customer_payments", href: "/payments/customers", icon: Wallet },
  { key: "customerLedgers", moduleKey: "customer_ledgers", href: "/ledgers/customers", icon: BookOpen },
  { key: "purchases", moduleKey: "purchases", href: "/purchases", icon: ShoppingCart },
  { key: "suppliers", moduleKey: "suppliers", href: "/suppliers", icon: Truck },
  { key: "supplierPayments", moduleKey: "supplier_payments", href: "/payments/suppliers", icon: Banknote },
  { key: "inventory", moduleKey: "inventory", href: "/inventory", icon: Boxes },
  { key: "stockAdjustments", moduleKey: "stock_adjustments", href: "/inventory/adjustments", icon: SlidersHorizontal },
  { key: "returnsDamages", moduleKey: "returns", href: "/returns", icon: RotateCcw },
  { key: "expenses", moduleKey: "expenses", href: "/expenses", icon: Receipt },
  { key: "reports", moduleKey: "reports", href: "/reports", icon: BarChart3 },
  { key: "settings", moduleKey: "settings", href: "/settings", icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, settings, dbDialect, loading, locale, setLocale, logout, canAccess } = useAuth();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  if (pathname === "/login") {
    return <>{children}</>;
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center space-y-3">
          <div className="mx-auto h-11 w-11 rounded-xl bg-slate-900 flex items-center justify-center text-orange-400">
            <Egg className="h-6 w-6 animate-pulse" />
          </div>
          <p className="text-sm font-medium text-slate-600">Loading Egg Distribution ERP...</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const visibleItems = NAV_ITEMS.filter((item) => canAccess(item.moduleKey));
  const rtl = isRTL(locale);

  const isActiveLink = (href: string) => {
    if (href === "/") return pathname === "/";
    if (href === "/sales") return pathname === "/sales" || (pathname.startsWith("/sales/") && pathname !== "/sales/new");
    if (href === "/inventory") return pathname === "/inventory";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <div dir={rtl ? "rtl" : "ltr"} className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/60 lg:hidden no-print"
        />
      )}

      {/* Dark Navy Left Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-64 bg-[#0f172a] text-slate-200 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 no-print shrink-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex items-center justify-between px-4 py-4 border-b border-slate-800">
          <Link href="/" className="flex items-center gap-2.5 min-w-0">
            {settings?.business_logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={settings.business_logo}
                alt="Logo"
                className="h-9 w-9 rounded-lg object-cover bg-white p-0.5 shrink-0"
              />
            ) : (
              <div className="h-9 w-9 rounded-lg bg-orange-600 flex items-center justify-center text-white shrink-0">
                <Egg className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">
                {settings?.business_name || "Egg Distribution ERP"}
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                PKR • {dbDialect === "postgres" ? "Cloud PostgreSQL" : "Local SQLite"}
              </p>
            </div>
          </Link>
          <button
            onClick={() => setMobileOpen(false)}
            className="lg:hidden rounded-lg p-1 text-slate-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const active = isActiveLink(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-orange-600 text-white shadow-xs"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{t(item.key, locale)}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-3 space-y-2">
          <div className="flex items-center gap-2.5 rounded-lg bg-slate-800/70 px-3 py-2">
            <div className="h-8 w-8 rounded-full bg-slate-700 flex items-center justify-center text-xs font-bold text-orange-400 uppercase shrink-0">
              {user.username.slice(0, 2)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">{user.full_name}</p>
              <p className="text-[11px] text-slate-400 flex items-center gap-1 capitalize">
                <ShieldCheck className="h-3 w-3 text-emerald-400" />
                {user.role}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setLocale(locale === "en" ? "ur" : "en")}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
              title="Switch English / Urdu labels"
            >
              <Globe className="h-3.5 w-3.5" />
              {locale === "en" ? "اردو" : "English"}
            </button>
            <button
              onClick={logout}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-red-300 hover:bg-red-950/60 hover:text-red-200 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Mobile/Quick Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 lg:px-6 no-print">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-slate-800">
                {settings?.business_name || "Egg Distribution ERP"}
              </span>
              <span>•</span>
              <span>Pakistan Standard Time (PKT)</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/sales/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 transition-colors"
            >
              <ReceiptText className="h-3.5 w-3.5" />
              + {t("newSale", locale)}
            </Link>
            <Link
              href="/payments/customers"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
            >
              <Wallet className="h-3.5 w-3.5" />
              {t("receivePayment", locale)}
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
