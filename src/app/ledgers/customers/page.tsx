"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardHeader, Button, Select, PageHeader } from "@/components/ui";
import { formatPKR } from "@/lib/money";
import { formatDatePKT } from "@/lib/pkt";
import { exportTableToPDF, exportToExcel } from "@/lib/export";
import { Printer, FileDown, FileSpreadsheet, BookOpen } from "lucide-react";

interface ShopOpt {
  id: number;
  shop_name: string;
  phone: string;
  area: string;
  balance: number;
}

interface LedgerDetail {
  customer: {
    id: number;
    shop_name: string;
    phone: string;
    area: string;
    opening_balance: number;
  };
  balance: number;
  summary: {
    total_sales: number;
    total_payments: number;
    total_returns: number;
  };
  ledger: Array<{
    id: number;
    entry_date: string;
    reference_number: string;
    description: string;
    debit: number;
    credit: number;
    running_balance: number;
  }>;
}

export default function CustomerLedgersPage() {
  const { settings } = useAuth();
  const [shops, setShops] = useState<ShopOpt[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [detail, setDetail] = useState<LedgerDetail | null>(null);

  useEffect(() => {
    fetch("/api/customers?status=all&limit=200", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setShops(d.customers || []);
        if (d.customers?.length > 0) setSelectedId(String(d.customers[0].id));
      });
  }, []);

  const loadLedger = useCallback(async () => {
    if (!selectedId) return;
    const qs = new URLSearchParams();
    if (start && end) {
      qs.set("start", start);
      qs.set("end", end);
    }
    const res = await fetch(`/api/customers/${selectedId}?${qs.toString()}`, { cache: "no-store" });
    if (res.ok) setDetail(await res.json());
  }, [selectedId, start, end]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const handlePDF = () => {
    if (!detail) return;
    exportTableToPDF({
      filename: `Shop_Ledger_${detail.customer.shop_name.replace(/\s+/g, "_")}`,
      title: `Shop Financial Ledger - ${detail.customer.shop_name}`,
      subtitle: `Phone: ${detail.customer.phone || "-"} | Area: ${detail.customer.area || "-"}`,
      business: {
        business_name: settings?.business_name || "Egg Distribution ERP",
        business_address: settings?.business_address || "",
        phone: settings?.phone || "",
      },
      headers: ["Date", "Transaction ID", "Description", "Debit (PKR)", "Credit (PKR)", "Running Balance (PKR)"],
      rows: detail.ledger.map((l) => [
        formatDatePKT(l.entry_date),
        l.reference_number || `TXN-${l.id}`,
        l.description,
        l.debit > 0 ? formatPKR(l.debit) : "-",
        l.credit > 0 ? formatPKR(l.credit) : "-",
        formatPKR(l.running_balance),
      ]),
      summaryLines: [
        { label: "Opening Balance", value: formatPKR(detail.customer.opening_balance) },
        { label: "Total Sales", value: formatPKR(detail.summary.total_sales) },
        { label: "Total Payments", value: formatPKR(detail.summary.total_payments) },
        { label: "Returns / Adjustments", value: formatPKR(detail.summary.total_returns) },
        { label: "Current Outstanding Balance", value: formatPKR(detail.balance) },
      ],
    });
  };

  const handleExcel = () => {
    if (!detail) return;
    exportToExcel(
      `Shop_Ledger_${detail.customer.shop_name.replace(/\s+/g, "_")}.xlsx`,
      "Shop Ledger",
      ["Date", "Transaction ID", "Description", "Debit", "Credit", "Running Balance"],
      detail.ledger.map((l) => [
        formatDatePKT(l.entry_date),
        l.reference_number || `TXN-${l.id}`,
        l.description,
        l.debit,
        l.credit,
        l.running_balance,
      ])
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Shop-Wise Financial Ledgers"
        subtitle="Complete running account statements for every retail shop — exportable to PDF or Excel"
        actions={
          detail && (
            <>
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" /> Print Statement
              </Button>
              <Button variant="primary" size="sm" onClick={handlePDF}>
                <FileDown className="h-3.5 w-3.5" /> Download PDF
              </Button>
              <Button variant="success" size="sm" onClick={handleExcel}>
                <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel
              </Button>
            </>
          )
        }
      />

      <Card className="p-4 no-print">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <Select label="Select Retail Shop" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            <option value="">-- Select a Shop --</option>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shop_name} {s.area ? `(${s.area})` : ""} — Bal: {formatPKR(s.balance)}
              </option>
            ))}
          </Select>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">From Date</label>
              <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">To Date</label>
              <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="flex gap-2">
            {(start || end) && (
              <Button variant="outline" onClick={() => { setStart(""); setEnd(""); }}>Clear Dates</Button>
            )}
            {selectedId && (
              <Link href={`/customers/${selectedId}`}>
                <Button variant="outline">Open Full Shop Profile</Button>
              </Link>
            )}
          </div>
        </div>
      </Card>

      {detail ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Card className="p-3.5">
              <p className="text-xs text-slate-500">Opening Balance</p>
              <p className="text-base font-bold tabular-nums">{formatPKR(detail.customer.opening_balance)}</p>
            </Card>
            <Card className="p-3.5">
              <p className="text-xs text-slate-500">Total Sales (Debit)</p>
              <p className="text-base font-bold tabular-nums">{formatPKR(detail.summary.total_sales)}</p>
            </Card>
            <Card className="p-3.5">
              <p className="text-xs text-slate-500">Total Payments (Credit)</p>
              <p className="text-base font-bold tabular-nums text-emerald-700">{formatPKR(detail.summary.total_payments)}</p>
            </Card>
            <Card className="p-3.5">
              <p className="text-xs text-slate-500">Returns / Adjustments</p>
              <p className="text-base font-bold tabular-nums text-blue-700">{formatPKR(detail.summary.total_returns)}</p>
            </Card>
            <Card className="p-3.5 border-l-4 border-l-red-500">
              <p className="text-xs text-slate-500">Current Balance</p>
              <p className={`text-lg font-bold tabular-nums ${detail.balance > 0 ? "text-red-600" : "text-emerald-700"}`}>
                {formatPKR(detail.balance)}
              </p>
            </Card>
          </div>

          <Card className="print-container">
            <CardHeader
              title={`Account Statement: ${detail.customer.shop_name}`}
              subtitle="Accounting Convention: Sales increase customer debit balance; payments & returns reduce it (credit)"
            />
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
                  {detail.ledger.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                        No ledger transactions in this period.
                      </td>
                    </tr>
                  ) : (
                    detail.ledger.map((l) => (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 text-xs whitespace-nowrap">{formatDatePKT(l.entry_date)}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{l.reference_number || `TXN-${l.id}`}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-800">{l.description}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-medium">
                          {l.debit > 0 ? formatPKR(l.debit) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-medium text-emerald-700">
                          {l.credit > 0 ? formatPKR(l.credit) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-bold">{formatPKR(l.running_balance)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : (
        <Card className="p-10 text-center text-xs text-slate-400">
          <BookOpen className="h-8 w-8 mx-auto mb-2 opacity-30" />
          Select a shop above to view its financial ledger.
        </Card>
      )}
    </div>
  );
}
