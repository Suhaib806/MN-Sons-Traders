"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardHeader, Button, Badge, PageHeader } from "@/components/ui";
import { formatPKR, formatNumber } from "@/lib/money";
import { formatDatePKT, todayPKT } from "@/lib/pkt";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  AreaChart,
  Area,
} from "recharts";
import {
  ReceiptText,
  ShoppingCart,
  Wallet,
  Store,
  Boxes,
  Receipt,
  AlertTriangle,
  TrendingUp,
  TrendingDown,
  Egg,
  Database,
  Trash2,
  RefreshCw,
} from "lucide-react";

type Preset = "today" | "yesterday" | "week" | "month" | "custom";

interface DashboardData {
  range: { start: string; end: string };
  hasDemoData: boolean;
  overview: {
    eggsPurchased: number;
    purchaseAmount: number;
    eggsSold: number;
    salesAmount: number;
    cashReceived: number;
    creditSales: number;
    outstandingCustomerBalances: number;
    outstandingSupplierPayables: number;
    totalExpenses: number;
    estimatedProfit: number;
    grossProfit: number;
    availableStockEggs: number;
    availableStockBreakdown: {
      cartons: number;
      trays: number;
      dozens: number;
      pieces: number;
    };
    stockValuation: number;
    damagedEggs: number;
    damagedCost: number;
  };
  trendChart: Array<{ date: string; label: string; sales: number; purchases: number; soldEggs: number }>;
  monthlyOverview: Array<{ month: string; sales: number; eggs: number }>;
  topShops: Array<{ id: number; shop_name: string; area: string; invoice_count: number; total_sales: number; total_eggs: number }>;
  outstandingShops: Array<{ id: number; shop_name: string; phone: string; area: string; credit_limit: number; balance: number }>;
  lowStockAlerts: Array<{ id: number; name: string; current_stock_eggs: number; low_stock_threshold_eggs: number }>;
  recentSales: Array<{ id: number; invoice_number: string; sale_date: string; grand_total: number; amount_received: number; payment_status: string; shop_name: string }>;
  recentPayments: Array<{ id: number; receipt_number: string; payment_date: string; party_type: string; amount: number; payment_method: string; party_name: string }>;
  recentPurchases: Array<{ id: number; invoice_number: string; purchase_date: string; total_eggs: number; final_amount: number; amount_paid: number; supplier_name: string }>;
}

export default function DashboardPage() {
  const { user, refresh: refreshAuth } = useAuth();
  const [preset, setPreset] = useState<Preset>("today");
  const [customStart, setCustomStart] = useState(todayPKT());
  const [customEnd, setCustomEnd] = useState(todayPKT());
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [demoLoading, setDemoLoading] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ preset });
      if (preset === "custom") {
        qs.set("start", customStart);
        qs.set("end", customEnd);
      }
      const res = await fetch(`/api/dashboard?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        setData(await res.json());
      }
    } finally {
      setLoading(false);
    }
  }, [preset, customStart, customEnd]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleDemoAction = async (action: "seed" | "clear") => {
    if (
      action === "clear" &&
      !window.confirm("Remove all sample demo shops, suppliers, purchases, sales, payments, and expenses? Real records you created will remain untouched.")
    ) {
      return;
    }
    setDemoLoading(true);
    try {
      const res = await fetch("/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        await refreshAuth();
        await loadDashboard();
      }
    } finally {
      setDemoLoading(false);
    }
  };

  const ov = data?.overview;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Business Dashboard"
        subtitle={
          data
            ? `Showing live database figures from ${formatDatePKT(data.range.start)} to ${formatDatePKT(data.range.end)} (PKT)`
            : "Real-time egg distribution overview"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(["today", "yesterday", "week", "month", "custom"] as Preset[]).map((p) => (
              <button
                key={p}
                onClick={() => setPreset(p)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                  preset === p
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                }`}
              >
                {p === "today"
                  ? "Today"
                  : p === "yesterday"
                    ? "Yesterday"
                    : p === "week"
                      ? "This Week"
                      : p === "month"
                        ? "This Month"
                        : "Custom Range"}
              </button>
            ))}
            {preset === "custom" && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                />
                <span className="text-xs text-slate-500">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                />
              </div>
            )}
            <Button variant="outline" size="sm" onClick={loadDashboard} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      {/* Demo Data Utility Banner for Admin */}
      {user?.role === "admin" && data && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            data.hasDemoData
              ? "bg-amber-50 border-amber-200 text-amber-900"
              : ov && ov.availableStockEggs === 0 && ov.salesAmount === 0
                ? "bg-blue-50 border-blue-200 text-blue-900"
                : "hidden"
          }`}
        >
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 shrink-0" />
            {data.hasDemoData ? (
              <span>
                <strong>Sample Testing Data Active:</strong> You can test all reports &amp; workflows now, then click{" "}
                <em>Remove Demo Data</em> before entering your real daily business records.
              </span>
            ) : (
              <span>
                <strong>Clean Production Database:</strong> Ready for your real suppliers, purchases, and shops — or load realistic Pakistani sample data to explore the system first.
              </span>
            )}
          </div>
          {data.hasDemoData ? (
            <Button
              size="sm"
              variant="danger"
              loading={demoLoading}
              onClick={() => handleDemoAction("clear")}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove Demo Data
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              loading={demoLoading}
              onClick={() => handleDemoAction("seed")}
            >
              <Database className="h-3.5 w-3.5" />
              Load Sample Demo Data
            </Button>
          )}
        </div>
      )}

      {/* Quick Actions Bar */}
      <Card className="p-3.5">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <Link
            href="/sales/new"
            className="flex items-center justify-center gap-2 rounded-lg bg-orange-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-orange-700 transition-colors"
          >
            <ReceiptText className="h-4 w-4" />
            New Sale
          </Link>
          <Link
            href="/purchases?new=1"
            className="flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
          >
            <ShoppingCart className="h-4 w-4" />
            New Purchase
          </Link>
          <Link
            href="/payments/customers"
            className="flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
          >
            <Wallet className="h-4 w-4" />
            Receive Payment
          </Link>
          <Link
            href="/customers?new=1"
            className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <Store className="h-4 w-4 text-orange-600" />
            Add Shop
          </Link>
          <Link
            href="/inventory/adjustments"
            className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <Boxes className="h-4 w-4 text-blue-600" />
            Add Stock
          </Link>
          <Link
            href="/expenses?new=1"
            className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
          >
            <Receipt className="h-4 w-4 text-red-600" />
            Add Expense
          </Link>
        </div>
      </Card>

      {/* Low Stock Notification Strip */}
      {data && data.lowStockAlerts.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-xs text-red-800">
            <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
            <span>
              <strong>Low Stock Alert:</strong>{" "}
              {data.lowStockAlerts
                .map((c) => `${c.name} (${formatNumber(c.current_stock_eggs)} eggs)`)
                .join(" • ")}
            </span>
          </div>
          <Link href="/purchases?new=1" className="text-xs font-semibold text-red-700 underline">
            Restock Now →
          </Link>
        </div>
      )}

      {/* KPI Cards (All 10 Required Metrics) */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3.5">
        <KpiCard
          label="Total Sales Amount"
          value={formatPKR(ov?.salesAmount || 0)}
          sub={`${formatNumber(ov?.eggsSold || 0)} eggs sold`}
          tone="green"
        />
        <KpiCard
          label="Cash / Payments Received"
          value={formatPKR(ov?.cashReceived || 0)}
          sub="Customer recoveries + bill cash"
          tone="green"
        />
        <KpiCard
          label="Credit Sales"
          value={formatPKR(ov?.creditSales || 0)}
          sub="Unpaid portion of bills"
          tone="orange"
        />
        <KpiCard
          label="Outstanding Customer Dues"
          value={formatPKR(ov?.outstandingCustomerBalances || 0)}
          sub="Live total from shop ledgers"
          tone="red"
        />
        <KpiCard
          label="Estimated Net Profit"
          value={formatPKR(ov?.estimatedProfit || 0)}
          sub={`Gross: ${formatPKR(ov?.grossProfit || 0)} (COGS-based)`}
          tone={(ov?.estimatedProfit || 0) >= 0 ? "green" : "red"}
        />

        <KpiCard
          label="Eggs Purchased"
          value={`${formatNumber(ov?.eggsPurchased || 0)} Eggs`}
          sub={`Cost: ${formatPKR(ov?.purchaseAmount || 0)}`}
          tone="slate"
        />
        <KpiCard
          label="Eggs Sold"
          value={`${formatNumber(ov?.eggsSold || 0)} Eggs`}
          sub={`${((ov?.eggsSold || 0) / 30).toFixed(1)} Trays`}
          tone="slate"
        />
        <KpiCard
          label="Available Stock"
          value={`${formatNumber(ov?.availableStockEggs || 0)} Eggs`}
          sub={
            ov
              ? `${ov.availableStockBreakdown.cartons} Ctn, ${ov.availableStockBreakdown.trays} Trays • Val: ${formatPKR(ov.stockValuation)}`
              : "0 Eggs"
          }
          tone="blue"
        />
        <KpiCard
          label="Total Expenses"
          value={formatPKR(ov?.totalExpenses || 0)}
          sub={`Supplier Due: ${formatPKR(ov?.outstandingSupplierPayables || 0)}`}
          tone="orange"
        />
        <KpiCard
          label="Broken / Damaged Eggs"
          value={`${formatNumber(ov?.damagedEggs || 0)} Eggs`}
          sub={`Loss: ${formatPKR(ov?.damagedCost || 0)}`}
          tone="red"
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Purchase vs Sales Comparison (Last 14 Days)"
            subtitle="Daily PKR volume from active purchases and invoices"
          />
          <div className="p-4 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.trendChart || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip
                  formatter={(v: unknown) => formatPKR(Number(v || 0))}
                  contentStyle={{ fontSize: 12, borderRadius: 8 }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="sales" name="Sales (PKR)" fill="#16a34a" radius={[4, 4, 0, 0]} />
                <Bar dataKey="purchases" name="Purchases (PKR)" fill="#0f172a" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Monthly Sales Overview"
            subtitle="Revenue trend across recent months"
          />
          <div className="p-4 h-72">
            {data && data.monthlyOverview.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.monthlyOverview}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip
                    formatter={(v: unknown) => formatPKR(Number(v || 0))}
                    contentStyle={{ fontSize: 12, borderRadius: 8 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="sales"
                    name="Sales (PKR)"
                    stroke="#ea580c"
                    fill="#fed7aa"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-slate-400 text-xs">
                <Egg className="h-8 w-8 mb-2 opacity-40" />
                No sales recorded yet
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Top 5 Shops & Outstanding Balances */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader
            title="Top 5 Shops by Sales"
            subtitle="Highest revenue shops in selected date range"
            action={
              <Link href="/customers" className="text-xs font-medium text-orange-600 hover:underline">
                All Shops
              </Link>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Shop Name</th>
                  <th className="px-4 py-2.5 text-right font-medium">Bills</th>
                  <th className="px-4 py-2.5 text-right font-medium">Eggs</th>
                  <th className="px-4 py-2.5 text-right font-medium">Total Sales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data && data.topShops.length > 0 ? (
                  data.topShops.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <Link href={`/customers/${s.id}`} className="font-medium text-slate-900 hover:text-orange-600">
                          {s.shop_name}
                        </Link>
                        {s.area && <p className="text-[11px] text-slate-500">{s.area}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">{s.invoice_count}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">{formatNumber(s.total_eggs)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-emerald-700">
                        {formatPKR(s.total_sales)}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-400">
                      No sales found in selected range.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Shops with Outstanding Payments"
            subtitle="Live customer credit balances needing recovery"
            action={
              <Link href="/payments/customers" className="text-xs font-medium text-emerald-700 hover:underline">
                Record Recovery
              </Link>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Shop</th>
                  <th className="px-4 py-2.5 text-left font-medium">Phone</th>
                  <th className="px-4 py-2.5 text-right font-medium">Balance Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data && data.outstandingShops.length > 0 ? (
                  data.outstandingShops.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <Link href={`/customers/${s.id}`} className="font-medium text-slate-900 hover:text-orange-600">
                          {s.shop_name}
                        </Link>
                        {s.area && <p className="text-[11px] text-slate-500">{s.area}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{s.phone || "-"}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-red-600">
                        {formatPKR(s.balance)}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={3} className="px-4 py-8 text-center text-xs text-slate-400">
                      All shop accounts are clear!
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Recent Transactions, Payments, Purchases */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card>
          <CardHeader
            title="Recent Sales"
            action={
              <Link href="/sales" className="text-xs font-medium text-orange-600 hover:underline">
                View All
              </Link>
            }
          />
          <div className="divide-y divide-slate-100">
            {data && data.recentSales.length > 0 ? (
              data.recentSales.map((s) => (
                <Link
                  key={s.id}
                  href={`/sales/${s.id}`}
                  className="flex items-center justify-between px-4 py-2.5 hover:bg-slate-50"
                >
                  <div>
                    <p className="text-xs font-semibold text-slate-900">{s.shop_name}</p>
                    <p className="text-[11px] text-slate-500">
                      {s.invoice_number} • {formatDatePKT(s.sale_date)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-bold tabular-nums text-slate-900">{formatPKR(s.grand_total)}</p>
                    <Badge
                      variant={
                        s.payment_status === "paid"
                          ? "green"
                          : s.payment_status === "partial"
                            ? "orange"
                            : "red"
                      }
                    >
                      {s.payment_status}
                    </Badge>
                  </div>
                </Link>
              ))
            ) : (
              <p className="p-6 text-center text-xs text-slate-400">No recent sales</p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Recent Payments"
            action={
              <Link href="/payments/customers" className="text-xs font-medium text-orange-600 hover:underline">
                View All
              </Link>
            }
          />
          <div className="divide-y divide-slate-100">
            {data && data.recentPayments.length > 0 ? (
              data.recentPayments.map((p) => (
                <div key={p.id} className="flex items-center justify-between px-4 py-2.5">
                  <div>
                    <p className="text-xs font-semibold text-slate-900">{p.party_name}</p>
                    <p className="text-[11px] text-slate-500">
                      {p.receipt_number} • {formatDatePKT(p.payment_date)} • {p.payment_method}
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      className={`text-xs font-bold tabular-nums ${
                        p.party_type === "customer" ? "text-emerald-700" : "text-slate-700"
                      }`}
                    >
                      {p.party_type === "customer" ? "+" : "-"} {formatPKR(p.amount)}
                    </p>
                    <span className="text-[10px] uppercase text-slate-400">{p.party_type}</span>
                  </div>
                </div>
              ))
            ) : (
              <p className="p-6 text-center text-xs text-slate-400">No recent payments</p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Recent Purchases"
            action={
              <Link href="/purchases" className="text-xs font-medium text-orange-600 hover:underline">
                View All
              </Link>
            }
          />
          <div className="divide-y divide-slate-100">
            {data && data.recentPurchases.length > 0 ? (
              data.recentPurchases.map((p) => (
                <div key={p.id} className="flex items-center justify-between px-4 py-2.5">
                  <div>
                    <p className="text-xs font-semibold text-slate-900">{p.supplier_name}</p>
                    <p className="text-[11px] text-slate-500">
                      {p.invoice_number} • {formatDatePKT(p.purchase_date)} • {formatNumber(p.total_eggs)} eggs
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-bold tabular-nums text-slate-900">{formatPKR(p.final_amount)}</p>
                    <p className="text-[11px] text-slate-500">Paid: {formatPKR(p.amount_paid)}</p>
                  </div>
                </div>
              ))
            ) : (
              <p className="p-6 text-center text-xs text-slate-400">No recent purchases</p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  tone = "slate",
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "green" | "orange" | "red" | "blue" | "slate";
}) {
  const toneClasses = {
    green: "border-l-4 border-l-emerald-500 text-emerald-700",
    orange: "border-l-4 border-l-orange-500 text-orange-700",
    red: "border-l-4 border-l-red-500 text-red-600",
    blue: "border-l-4 border-l-blue-500 text-blue-700",
    slate: "border-l-4 border-l-slate-700 text-slate-900",
  };
  return (
    <div className={`rounded-xl border border-slate-200 bg-white p-4 shadow-xs ${toneClasses[tone]}`}>
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        {tone === "green" && <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />}
        {tone === "red" && <TrendingDown className="h-3.5 w-3.5 text-red-500" />}
      </div>
      <p className="mt-1.5 text-lg font-bold tabular-nums tracking-tight">{value}</p>
      <p className="mt-1 text-[11px] text-slate-500 truncate">{sub}</p>
    </div>
  );
}
