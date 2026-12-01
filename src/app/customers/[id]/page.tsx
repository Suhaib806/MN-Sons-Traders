"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardHeader, Button, Badge, PageHeader } from "@/components/ui";
import { formatPKR, formatNumber } from "@/lib/money";
import { formatDatePKT } from "@/lib/pkt";
import { exportTableToPDF, exportToExcel } from "@/lib/export";
import { ArrowLeft, Printer, FileDown, FileSpreadsheet, ReceiptText, Wallet } from "lucide-react";

interface ShopProfileData {
  customer: {
    id: number;
    shop_name: string;
    owner_name: string;
    phone: string;
    address: string;
    area: string;
    city: string;
    opening_balance: number;
    credit_limit: number;
    notes: string;
  };
  balance: number;
  summary: {
    opening_debit: number;
    total_sales: number;
    total_payments: number;
    total_returns: number;
    last_payment_date: string | null;
  };
  ledger: Array<{
    id: number;
    entry_date: string;
    transaction_type: string;
    reference_number: string;
    description: string;
    debit: number;
    credit: number;
    running_balance: number;
  }>;
  sales: Array<{
    id: number;
    invoice_number: string;
    sale_date: string;
    total_eggs: number;
    grand_total: number;
    amount_received: number;
    remaining_balance: number;
    payment_status: string;
    status: string;
  }>;
}

export default function CustomerProfilePage() {
  const params = useParams();
  const id = String(params.id);
  const { settings } = useAuth();
  const [data, setData] = useState<ShopProfileData | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [tab, setTab] = useState<"ledger" | "sales">("ledger");

  const loadProfile = useCallback(async () => {
    const qs = new URLSearchParams();
    if (start && end) {
      qs.set("start", start);
      qs.set("end", end);
    }
    const res = await fetch(`/api/customers/${id}?${qs.toString()}`, { cache: "no-store" });
    if (res.ok) setData(await res.json());
  }, [id, start, end]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  if (!data) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading shop profile...</div>;
  }

  const { customer, balance, summary, ledger, sales } = data;

  const handlePDF = () => {
    exportTableToPDF({
      filename: `Statement_${customer.shop_name.replace(/\s+/g, "_")}`,
      title: `Customer Account Statement - ${customer.shop_name}`,
      subtitle: `Phone: ${customer.phone || "-"} | Area: ${customer.area || "-"} ${start && end ? `| Period: ${formatDatePKT(start)} to ${formatDatePKT(end)}` : ""}`,
      business: {
        business_name: settings?.business_name || "Egg Distribution ERP",
        business_address: settings?.business_address || "",
        phone: settings?.phone || "",
      },
      headers: ["Date", "Ref / Txn ID", "Description", "Debit (PKR)", "Credit (PKR)", "Balance (PKR)"],
      rows: ledger.map((l) => [
        formatDatePKT(l.entry_date),
        l.reference_number || `#${l.id}`,
        l.description,
        l.debit > 0 ? formatPKR(l.debit) : "-",
        l.credit > 0 ? formatPKR(l.credit) : "-",
        formatPKR(l.running_balance),
      ]),
      summaryLines: [
        { label: "Opening Balance", value: formatPKR(customer.opening_balance) },
        { label: "Total Sales", value: formatPKR(summary.total_sales) },
        { label: "Total Payments Received", value: formatPKR(summary.total_payments) },
        { label: "Returns & Credits", value: formatPKR(summary.total_returns) },
        { label: "Current Outstanding Balance", value: formatPKR(balance) },
      ],
    });
  };

  const handleExcel = () => {
    exportToExcel(
      `Ledger_${customer.shop_name.replace(/\s+/g, "_")}.xlsx`,
      "Customer Ledger",
      ["Date", "Transaction ID", "Description", "Debit (PKR)", "Credit (PKR)", "Running Balance (PKR)"],
      ledger.map((l) => [
        formatDatePKT(l.entry_date),
        l.reference_number || `#${l.id}`,
        l.description,
        l.debit,
        l.credit,
        l.running_balance,
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="no-print">
        <Link href="/customers" className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-orange-600 mb-2">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Shops
        </Link>
        <PageHeader
          title={customer.shop_name}
          subtitle={`${customer.owner_name ? `Owner: ${customer.owner_name} • ` : ""}${customer.phone || "No phone"} • ${[customer.address, customer.area, customer.city].filter(Boolean).join(", ")}`}
          actions={
            <>
              <Link href={`/sales/new?customer_id=${customer.id}`}>
                <Button variant="action" size="sm">
                  <ReceiptText className="h-3.5 w-3.5" /> New Bill
                </Button>
              </Link>
              <Link href={`/payments/customers?customer_id=${customer.id}`}>
                <Button variant="success" size="sm">
                  <Wallet className="h-3.5 w-3.5" /> Receive Payment
                </Button>
              </Link>
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" /> Print Statement
              </Button>
              <Button variant="outline" size="sm" onClick={handlePDF}>
                <FileDown className="h-3.5 w-3.5" /> PDF
              </Button>
              <Button variant="outline" size="sm" onClick={handleExcel}>
                <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
              </Button>
            </>
          }
        />
      </div>

      {/* Print-Only Statement Header */}
      <div className="hidden print-only border-b border-black pb-3 mb-4">
        <h2 className="text-lg font-bold">{settings?.business_name}</h2>
        <p className="text-xs">{settings?.business_address} | Tel: {settings?.phone}</p>
        <h3 className="text-base font-bold mt-2">CUSTOMER STATEMENT: {customer.shop_name}</h3>
        <p className="text-xs">Phone: {customer.phone} | Current Balance: {formatPKR(balance)}</p>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card className="p-4">
          <p className="text-xs text-slate-500">Opening Balance</p>
          <p className="text-base font-bold tabular-nums mt-1">{formatPKR(customer.opening_balance)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">Total Sales</p>
          <p className="text-base font-bold tabular-nums mt-1 text-slate-900">{formatPKR(summary.total_sales)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">Total Payments</p>
          <p className="text-base font-bold tabular-nums mt-1 text-emerald-700">{formatPKR(summary.total_payments)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">Returns / Credits</p>
          <p className="text-base font-bold tabular-nums mt-1 text-blue-700">{formatPKR(summary.total_returns)}</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-red-500">
          <p className="text-xs text-slate-500">Current Outstanding</p>
          <p className={`text-lg font-bold tabular-nums mt-1 ${balance > 0 ? "text-red-600" : "text-emerald-700"}`}>
            {formatPKR(balance)}
          </p>
        </Card>
      </div>

      {/* Tabs + Date Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setTab("ledger")}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold border cursor-pointer ${
              tab === "ledger" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-700 border-slate-300"
            }`}
          >
            Financial Ledger ({ledger.length})
          </button>
          <button
            onClick={() => setTab("sales")}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold border cursor-pointer ${
              tab === "sales" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-700 border-slate-300"
            }`}
          >
            Sales Invoices ({sales.length})
          </button>
        </div>

        {tab === "ledger" && (
          <div className="flex items-center gap-2 text-xs">
            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
            />
            <span>to</span>
            <input
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
            />
            {(start || end) && (
              <Button size="sm" variant="outline" onClick={() => { setStart(""); setEnd(""); }}>
                Reset
              </Button>
            )}
          </div>
        )}
      </div>

      {tab === "ledger" ? (
        <Card className="print-container">
          <CardHeader title="Shop Financial Ledger" subtitle="Sales increase debit; payments and returns reduce balance (credit)" />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Transaction ID</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Description</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Debit</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Credit</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Running Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                      No ledger entries yet.
                    </td>
                  </tr>
                ) : (
                  ledger.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 text-xs text-slate-700 whitespace-nowrap">
                        {formatDatePKT(row.entry_date)}
                      </td>
                      <td className="px-4 py-2.5 text-xs font-mono text-slate-600">
                        {row.reference_number || `TXN-${row.id}`}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-800">{row.description}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-medium text-slate-900">
                        {row.debit > 0 ? formatPKR(row.debit) : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-medium text-emerald-700">
                        {row.credit > 0 ? formatPKR(row.credit) : "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold text-slate-900">
                        {formatPKR(row.running_balance)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card>
          <CardHeader title="Sales Invoice History" />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Invoice #</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Eggs</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Total</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Received</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                  <th className="px-4 py-2.5 text-right font-semibold">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-xs font-semibold">{s.invoice_number}</td>
                    <td className="px-4 py-2.5 text-xs">{formatDatePKT(s.sale_date)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-xs">{formatNumber(s.total_eggs)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums font-semibold">{formatPKR(s.grand_total)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">{formatPKR(s.amount_received)}</td>
                    <td className="px-4 py-2.5">
                      {s.status === "cancelled" ? (
                        <Badge variant="slate">Cancelled</Badge>
                      ) : (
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
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link href={`/sales/${s.id}`} className="text-xs font-medium text-orange-600 hover:underline">
                        Open Invoice
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
