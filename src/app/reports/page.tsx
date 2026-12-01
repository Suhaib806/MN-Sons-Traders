"use client";

import React, { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardHeader, Button, Badge, PageHeader } from "@/components/ui";
import { formatPKR, formatNumber } from "@/lib/money";
import { formatDatePKT, todayPKT } from "@/lib/pkt";
import { exportTableToPDF, exportToExcel } from "@/lib/export";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { Printer, FileDown, FileSpreadsheet } from "lucide-react";

type ReportTab = "financial" | "sales" | "purchases" | "stock" | "customers";

interface ReportPayload {
  range: { start: string; end: string };
  financial: {
    grossSales: number;
    customerRefunds: number;
    netRevenue: number;
    cogs: number;
    grossProfit: number;
    damageLoss: number;
    damagedEggs: number;
    expenses: number;
    netProfit: number;
    receivables: number;
    payables: number;
    cashInCustomers: number;
    cashOutSuppliers: number;
    netCashFlow: number;
    cashSales: number;
    creditSales: number;
    eggsSold: number;
    invoiceCount: number;
  };
  dailySales: Array<{ date: string; invoices: number; eggs: number; sales: number; received: number }>;
  shopWiseSales: Array<{ id: number; shop_name: string; area: string; invoices: number; eggs: number; sales: number; received: number }>;
  categoryWiseSales: Array<{ id: number; category_name: string; eggs_sold: number; revenue: number; cogs: number; gross_profit: number }>;
  supplierWisePurchases: Array<{ id: number; supplier_name: string; business_name: string; purchase_count: number; total_eggs: number; total_amount: number; amount_paid: number }>;
  dailyPurchases: Array<{ date: string; count: number; total_eggs: number; total_amount: number; avg_cost_tray: number }>;
  stockReport: Array<{
    id: number;
    name: string;
    current_stock_eggs: number;
    breakdown: { cartons: number; trays: number; dozens: number; pieces: number };
    avg_cost_per_egg: number;
    avg_cost_per_tray: number;
    valuation: number;
    is_low_stock: boolean;
  }>;
  recoveryByMethod: Array<{ payment_method: string; count: number; total: number }>;
  agingReport: Array<{
    id: number;
    shop_name: string;
    phone: string;
    area: string;
    balance: number;
    days_outstanding: number;
    bucket: string;
  }>;
  expensesByCategory: Array<{ category: string; count: number; total: number }>;
}

export default function ReportsPage() {
  const { settings } = useAuth();
  const today = todayPKT();
  const [start, setStart] = useState(`${today.slice(0, 7)}-01`);
  const [end, setEnd] = useState(today);
  const [tab, setTab] = useState<ReportTab>("financial");
  const [data, setData] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/reports?start=${start}&end=${end}`, { cache: "no-store" });
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [start, end]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const bizInfo = {
    business_name: settings?.business_name || "Egg Distribution ERP",
    business_address: settings?.business_address || "",
    phone: settings?.phone || "",
  };

  const handleExportPDF = () => {
    if (!data) return;
    const period = `Period: ${formatDatePKT(start)} to ${formatDatePKT(end)}`;
    if (tab === "financial") {
      const f = data.financial;
      exportTableToPDF({
        filename: `Financial_Profit_Loss_${start}_${end}`,
        title: "Financial Profit & Loss Statement (COGS Inventory Cost Method)",
        subtitle: period,
        business: bizInfo,
        headers: ["Line Item", "Amount (PKR)"],
        rows: [
          ["Gross Sales Revenue", formatPKR(f.grossSales)],
          ["Less: Customer Returns / Refunds", `- ${formatPKR(f.customerRefunds)}`],
          ["Net Sales Revenue", formatPKR(f.netRevenue)],
          ["Less: Cost of Goods Sold (Actual Inventory Cost)", `- ${formatPKR(f.cogs)}`],
          ["Gross Profit", formatPKR(f.grossProfit)],
          ["Less: Damaged / Broken Stock Loss", `- ${formatPKR(f.damageLoss)}`],
          ["Less: Operating Expenses", `- ${formatPKR(f.expenses)}`],
          ["NET PROFIT", formatPKR(f.netProfit)],
          ["Total Customer Receivables (Live)", formatPKR(f.receivables)],
          ["Total Supplier Payables (Live)", formatPKR(f.payables)],
          ["Net Cash Flow (In - Out)", formatPKR(f.netCashFlow)],
        ],
      });
    } else if (tab === "sales") {
      exportTableToPDF({
        filename: `Sales_Report_${start}_${end}`,
        title: "Category-Wise & Shop-Wise Sales Report",
        subtitle: period,
        business: bizInfo,
        headers: ["Shop Name", "Invoices", "Eggs Sold", "Total Sales (PKR)", "Received (PKR)"],
        rows: data.shopWiseSales.map((s) => [s.shop_name, s.invoices, s.eggs, formatPKR(s.sales), formatPKR(s.received)]),
      });
    } else if (tab === "purchases") {
      exportTableToPDF({
        filename: `Purchase_Report_${start}_${end}`,
        title: "Supplier-Wise Purchase Report",
        subtitle: period,
        business: bizInfo,
        headers: ["Supplier", "Purchases", "Total Eggs", "Total Cost (PKR)", "Paid (PKR)"],
        rows: data.supplierWisePurchases.map((p) => [p.supplier_name, p.purchase_count, p.total_eggs, formatPKR(p.total_amount), formatPKR(p.amount_paid)]),
      });
    } else if (tab === "stock") {
      exportTableToPDF({
        filename: `Stock_Valuation_Report_${today}`,
        title: "Current Inventory & Valuation Report",
        subtitle: `As of ${formatDatePKT(today)}`,
        business: bizInfo,
        headers: ["Egg Category", "Cartons", "Trays", "Total Eggs", "Avg Cost/Tray", "Valuation (PKR)"],
        rows: data.stockReport.map((s) => [s.name, s.breakdown.cartons, s.breakdown.trays, s.current_stock_eggs, formatPKR(s.avg_cost_per_tray), formatPKR(s.valuation)]),
      });
    } else {
      exportTableToPDF({
        filename: `Customer_Aging_Report_${today}`,
        title: "Customer Outstanding & Aging Report",
        subtitle: `As of ${formatDatePKT(today)}`,
        business: bizInfo,
        headers: ["Shop Name", "Phone", "Area", "Days", "Bucket", "Outstanding (PKR)"],
        rows: data.agingReport.map((a) => [a.shop_name, a.phone || "-", a.area || "-", a.days_outstanding, a.bucket, formatPKR(a.balance)]),
      });
    }
  };

  const handleExportExcel = () => {
    if (!data) return;
    if (tab === "financial") {
      const f = data.financial;
      exportToExcel(`Financial_Report_${start}_${end}.xlsx`, "Profit & Loss", ["Metric", "Amount (PKR)"], [
        ["Gross Sales", f.grossSales],
        ["Customer Returns", f.customerRefunds],
        ["Net Revenue", f.netRevenue],
        ["Cost of Goods Sold (COGS)", f.cogs],
        ["Gross Profit", f.grossProfit],
        ["Damaged Stock Loss", f.damageLoss],
        ["Expenses", f.expenses],
        ["Net Profit", f.netProfit],
        ["Customer Receivables", f.receivables],
        ["Supplier Payables", f.payables],
      ]);
    } else if (tab === "sales") {
      exportToExcel(
        `Sales_Report_${start}_${end}.xlsx`,
        "Sales by Category",
        ["Category", "Eggs Sold", "Revenue", "COGS", "Gross Profit"],
        data.categoryWiseSales.map((c) => [c.category_name, c.eggs_sold, c.revenue, c.cogs, c.gross_profit])
      );
    } else if (tab === "purchases") {
      exportToExcel(
        `Purchase_Report_${start}_${end}.xlsx`,
        "Purchases",
        ["Supplier", "Business", "Orders", "Eggs", "Total Amount", "Paid"],
        data.supplierWisePurchases.map((p) => [p.supplier_name, p.business_name, p.purchase_count, p.total_eggs, p.total_amount, p.amount_paid])
      );
    } else if (tab === "stock") {
      exportToExcel(
        `Stock_Valuation_${today}.xlsx`,
        "Stock Valuation",
        ["Category", "Cartons", "Trays", "Total Eggs", "Avg Cost/Egg", "Valuation"],
        data.stockReport.map((s) => [s.name, s.breakdown.cartons, s.breakdown.trays, s.current_stock_eggs, s.avg_cost_per_egg, s.valuation])
      );
    } else {
      exportToExcel(
        `Customer_Aging_${today}.xlsx`,
        "Customer Aging",
        ["Shop", "Phone", "Area", "Days Outstanding", "Aging Bucket", "Balance"],
        data.agingReport.map((a) => [a.shop_name, a.phone, a.area, a.days_outstanding, a.bucket, a.balance])
      );
    }
  };

  const f = data?.financial;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Business Reports & Analytics"
        subtitle="True COGS inventory-based profit, sales, purchases, stock valuation, cash flow, and customer aging"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs" />
            <span className="text-xs text-slate-500">to</span>
            <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs" />
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" /> Print
            </Button>
            <Button variant="primary" size="sm" onClick={handleExportPDF}>
              <FileDown className="h-3.5 w-3.5" /> PDF
            </Button>
            <Button variant="success" size="sm" onClick={handleExportExcel}>
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </Button>
          </div>
        }
      />

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 no-print">
        {(
          [
            ["financial", "Financial & P&L"],
            ["sales", "Sales Reports"],
            ["purchases", "Purchase Reports"],
            ["stock", "Stock & Valuation"],
            ["customers", "Customer Aging & Recovery"],
          ] as Array<[ReportTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`rounded-lg px-4 py-2 text-xs font-semibold border cursor-pointer ${
              tab === key
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading || !data || !f ? (
        <Card className="p-10 text-center text-sm text-slate-400">Calculating reports from live database...</Card>
      ) : tab === "financial" ? (
        <div className="space-y-5 print-container">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <Card className="p-4 border-l-4 border-l-emerald-600">
              <p className="text-xs text-slate-500">Net Sales Revenue</p>
              <p className="text-xl font-bold tabular-nums text-emerald-700 mt-1">{formatPKR(f.netRevenue)}</p>
              <p className="text-[11px] text-slate-500">{f.invoiceCount} invoices • {formatNumber(f.eggsSold)} eggs</p>
            </Card>
            <Card className="p-4 border-l-4 border-l-slate-700">
              <p className="text-xs text-slate-500">Cost of Goods Sold (COGS)</p>
              <p className="text-xl font-bold tabular-nums mt-1">{formatPKR(f.cogs)}</p>
              <p className="text-[11px] text-slate-500">Actual weighted inventory cost</p>
            </Card>
            <Card className="p-4 border-l-4 border-l-blue-600">
              <p className="text-xs text-slate-500">Gross Profit</p>
              <p className="text-xl font-bold tabular-nums text-blue-700 mt-1">{formatPKR(f.grossProfit)}</p>
              <p className="text-[11px] text-slate-500">
                Margin: {f.netRevenue > 0 ? ((f.grossProfit / f.netRevenue) * 100).toFixed(1) : "0.0"}%
              </p>
            </Card>
            <Card className={`p-4 border-l-4 ${f.netProfit >= 0 ? "border-l-emerald-600" : "border-l-red-600"}`}>
              <p className="text-xs text-slate-500">Net Profit</p>
              <p className={`text-xl font-bold tabular-nums mt-1 ${f.netProfit >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                {formatPKR(f.netProfit)}
              </p>
              <p className="text-[11px] text-slate-500">After expenses &amp; damaged stock</p>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader title="Profit & Loss Statement" subtitle={`${formatDatePKT(start)} to ${formatDatePKT(end)}`} />
              <div className="p-5 space-y-2.5 text-sm">
                <PLRow label="Gross Sales Revenue" value={formatPKR(f.grossSales)} />
                <PLRow label="Less: Customer Sales Returns / Credits" value={`- ${formatPKR(f.customerRefunds)}`} tone="red" />
                <PLRow label="Net Revenue" value={formatPKR(f.netRevenue)} bold border />
                <PLRow label="Less: Cost of Goods Sold (Inventory Cost)" value={`- ${formatPKR(f.cogs)}`} />
                <PLRow label="Gross Profit" value={formatPKR(f.grossProfit)} bold border tone="green" />
                <PLRow label={`Less: Broken / Damaged Eggs (${formatNumber(f.damagedEggs)} eggs)`} value={`- ${formatPKR(f.damageLoss)}`} tone="red" />
                <PLRow label="Less: Business Operating Expenses" value={`- ${formatPKR(f.expenses)}`} tone="red" />
                <PLRow
                  label="NET BUSINESS PROFIT"
                  value={formatPKR(f.netProfit)}
                  bold
                  border
                  tone={f.netProfit >= 0 ? "green" : "red"}
                />
              </div>
            </Card>

            <Card>
              <CardHeader title="Cash Flow & Balance Position" subtitle="Actual cash inflows/outflows and live ledger balances" />
              <div className="p-5 space-y-2.5 text-sm">
                <PLRow label="Cash / Bank Received from Customers" value={`+ ${formatPKR(f.cashInCustomers)}`} tone="green" />
                <PLRow label="Payments Made to Suppliers" value={`- ${formatPKR(f.cashOutSuppliers)}`} tone="red" />
                <PLRow label="Operating Expenses Paid" value={`- ${formatPKR(f.expenses)}`} tone="red" />
                <PLRow
                  label="Net Cash Flow (Period)"
                  value={formatPKR(f.netCashFlow)}
                  bold
                  border
                  tone={f.netCashFlow >= 0 ? "green" : "red"}
                />
                <div className="pt-3" />
                <PLRow label="Total Customer Receivables (All Shops)" value={formatPKR(f.receivables)} bold tone="red" />
                <PLRow label="Total Supplier Payables (All Farms)" value={formatPKR(f.payables)} bold />
                <PLRow label="Cash vs Credit Sales Split" value={`${formatPKR(f.cashSales)} Cash / ${formatPKR(f.creditSales)} Credit`} />
              </div>
            </Card>
          </div>
        </div>
      ) : tab === "sales" ? (
        <div className="space-y-4 print-container">
          <Card>
            <CardHeader title="Daily Sales Trend" subtitle="Sales revenue vs amount received" />
            <div className="p-4 h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.dailySales.map((d) => ({ ...d, label: formatDatePKT(d.date).slice(0, 5) }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: unknown) => formatPKR(Number(v || 0))} />
                  <Legend />
                  <Bar dataKey="sales" name="Sales (PKR)" fill="#ea580c" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="received" name="Received (PKR)" fill="#16a34a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader title="Product / Egg Category Sales & Margin" />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 text-left">Category</th>
                      <th className="px-4 py-2.5 text-right">Eggs Sold</th>
                      <th className="px-4 py-2.5 text-right">Revenue</th>
                      <th className="px-4 py-2.5 text-right">COGS</th>
                      <th className="px-4 py-2.5 text-right">Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.categoryWiseSales.map((c) => (
                      <tr key={c.id}>
                        <td className="px-4 py-2.5 font-medium">{c.category_name}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-xs">{formatNumber(c.eggs_sold)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-semibold">{formatPKR(c.revenue)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-xs text-slate-600">{formatPKR(c.cogs)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-bold text-emerald-700">{formatPKR(c.gross_profit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card>
              <CardHeader title="Shop-Wise Sales Report" />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 text-left">Shop</th>
                      <th className="px-4 py-2.5 text-right">Bills</th>
                      <th className="px-4 py-2.5 text-right">Eggs</th>
                      <th className="px-4 py-2.5 text-right">Total Sales</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.shopWiseSales.map((s) => (
                      <tr key={s.id}>
                        <td className="px-4 py-2.5 font-medium">{s.shop_name}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{s.invoices}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-xs">{formatNumber(s.eggs)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-bold text-emerald-700">{formatPKR(s.sales)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </div>
      ) : tab === "purchases" ? (
        <div className="space-y-4 print-container">
          <Card>
            <CardHeader title="Supplier-Wise Purchases" />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 text-left">Supplier</th>
                    <th className="px-4 py-2.5 text-right">Orders</th>
                    <th className="px-4 py-2.5 text-right">Total Eggs</th>
                    <th className="px-4 py-2.5 text-right">Total Cost</th>
                    <th className="px-4 py-2.5 text-right">Amount Paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.supplierWisePurchases.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 font-medium">
                        {p.supplier_name} <span className="text-xs text-slate-500">{p.business_name}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{p.purchase_count}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatNumber(p.total_eggs)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold">{formatPKR(p.total_amount)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">{formatPKR(p.amount_paid)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader title="Daily Purchase Cost Analysis" />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 text-left">Date</th>
                    <th className="px-4 py-2.5 text-right">Orders</th>
                    <th className="px-4 py-2.5 text-right">Eggs Purchased</th>
                    <th className="px-4 py-2.5 text-right">Total Cost</th>
                    <th className="px-4 py-2.5 text-right">Avg Landed Cost / Tray</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.dailyPurchases.map((p) => (
                    <tr key={p.date}>
                      <td className="px-4 py-2.5 text-xs">{formatDatePKT(p.date)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{p.count}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatNumber(p.total_eggs)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold">{formatPKR(p.total_amount)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-orange-700">{formatPKR(p.avg_cost_tray)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : tab === "stock" ? (
        <Card className="print-container">
          <CardHeader title="Current Stock & Valuation Report" />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left">Category</th>
                  <th className="px-4 py-2.5 text-right">Cartons</th>
                  <th className="px-4 py-2.5 text-right">Trays</th>
                  <th className="px-4 py-2.5 text-right">Total Eggs</th>
                  <th className="px-4 py-2.5 text-right">Avg Cost / Tray</th>
                  <th className="px-4 py-2.5 text-right">Stock Valuation</th>
                  <th className="px-4 py-2.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.stockReport.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5 font-medium">{s.name}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{s.breakdown.cartons}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{s.breakdown.trays}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums font-bold">{formatNumber(s.current_stock_eggs)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatPKR(s.avg_cost_per_tray)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums font-bold text-emerald-700">{formatPKR(s.valuation)}</td>
                    <td className="px-4 py-2.5">
                      <Badge variant={s.is_low_stock ? "red" : "green"}>{s.is_low_stock ? "Low Stock" : "Healthy"}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <div className="space-y-4 print-container">
          <Card>
            <CardHeader title="Payment Recovery by Payment Method" />
            <div className="p-4 grid grid-cols-2 sm:grid-cols-5 gap-3">
              {data.recoveryByMethod.map((r) => (
                <div key={r.payment_method} className="rounded-lg border border-slate-200 p-3 bg-slate-50">
                  <p className="text-xs text-slate-500">{r.payment_method} ({r.count})</p>
                  <p className="text-base font-bold tabular-nums text-emerald-700 mt-1">{formatPKR(r.total)}</p>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="Customer Outstanding Balances & Aging Report" />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 text-left">Shop Name</th>
                    <th className="px-4 py-2.5 text-left">Phone / Area</th>
                    <th className="px-4 py-2.5 text-right">Days Outstanding</th>
                    <th className="px-4 py-2.5 text-left">Aging Bucket</th>
                    <th className="px-4 py-2.5 text-right">Balance Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.agingReport.map((a) => (
                    <tr key={a.id}>
                      <td className="px-4 py-2.5 font-semibold">{a.shop_name}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{a.phone || "-"} • {a.area || "-"}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{a.days_outstanding} days</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={a.days_outstanding > 15 ? "red" : a.days_outstanding > 7 ? "orange" : "green"}>
                          {a.bucket}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold text-red-600">{formatPKR(a.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function PLRow({
  label,
  value,
  bold,
  border,
  tone,
}: {
  label: string;
  value: string;
  bold?: boolean;
  border?: boolean;
  tone?: "green" | "red";
}) {
  return (
    <div
      className={`flex justify-between items-center ${border ? "border-t border-slate-200 pt-2.5" : ""} ${
        bold ? "font-bold text-slate-900" : "text-slate-700"
      }`}
    >
      <span>{label}</span>
      <span
        className={`tabular-nums ${
          tone === "green" ? "text-emerald-700" : tone === "red" ? "text-red-600" : ""
        }`}
      >
        {value}
      </span>
    </div>
  );
}
