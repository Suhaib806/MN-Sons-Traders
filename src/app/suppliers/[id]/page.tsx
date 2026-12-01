"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardHeader, Button, PageHeader } from "@/components/ui";
import { formatPKR, formatNumber } from "@/lib/money";
import { formatDatePKT } from "@/lib/pkt";
import { exportTableToPDF, exportToExcel } from "@/lib/export";
import { ArrowLeft, Printer, FileDown, FileSpreadsheet, Banknote, ShoppingCart } from "lucide-react";

interface SupplierDetail {
  supplier: {
    id: number;
    name: string;
    business_name: string;
    phone: string;
    address: string;
    city: string;
    opening_balance: number;
    notes: string;
  };
  balance: number;
  ledger: Array<{
    id: number;
    entry_date: string;
    reference_number: string;
    description: string;
    debit: number;
    credit: number;
    running_balance: number;
  }>;
  purchases: Array<{
    id: number;
    invoice_number: string;
    purchase_date: string;
    total_eggs: number;
    final_amount: number;
    amount_paid: number;
    status: string;
  }>;
}

export default function SupplierDetailPage() {
  const params = useParams();
  const id = String(params.id);
  const { settings } = useAuth();
  const [data, setData] = useState<SupplierDetail | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (start && end) {
      qs.set("start", start);
      qs.set("end", end);
    }
    const res = await fetch(`/api/suppliers/${id}?${qs.toString()}`, { cache: "no-store" });
    if (res.ok) setData(await res.json());
  }, [id, start, end]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) return <div className="p-8 text-center text-sm text-slate-500">Loading supplier ledger...</div>;

  const { supplier, balance, ledger, purchases } = data;
  const totalPurchases = purchases.filter((p) => p.status === "active").reduce((s, p) => s + p.final_amount, 0);
  const totalPaid = ledger.reduce((s, l) => s + (l.debit || 0), 0);

  const handlePDF = () => {
    exportTableToPDF({
      filename: `Supplier_Statement_${supplier.name.replace(/\s+/g, "_")}`,
      title: `Supplier Statement - ${supplier.name}`,
      subtitle: `${supplier.business_name || ""} | Phone: ${supplier.phone || "-"}`,
      business: {
        business_name: settings?.business_name || "Egg Distribution ERP",
        business_address: settings?.business_address || "",
        phone: settings?.phone || "",
      },
      headers: ["Date", "Ref #", "Description", "Paid / Debit (PKR)", "Purchase / Credit (PKR)", "Payable Balance (PKR)"],
      rows: ledger.map((l) => [
        formatDatePKT(l.entry_date),
        l.reference_number || `#${l.id}`,
        l.description,
        l.debit > 0 ? formatPKR(l.debit) : "-",
        l.credit > 0 ? formatPKR(l.credit) : "-",
        formatPKR(l.running_balance),
      ]),
      summaryLines: [
        { label: "Total Purchases", value: formatPKR(totalPurchases) },
        { label: "Total Paid / Debits", value: formatPKR(totalPaid) },
        { label: "Outstanding Payable Balance", value: formatPKR(balance) },
      ],
    });
  };

  const handleExcel = () => {
    exportToExcel(
      `Supplier_Ledger_${supplier.name.replace(/\s+/g, "_")}.xlsx`,
      "Supplier Ledger",
      ["Date", "Ref #", "Description", "Debit (Paid)", "Credit (Purchase)", "Payable Balance"],
      ledger.map((l) => [formatDatePKT(l.entry_date), l.reference_number, l.description, l.debit, l.credit, l.running_balance])
    );
  };

  return (
    <div className="space-y-4">
      <div className="no-print">
        <Link href="/suppliers" className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-orange-600 mb-2">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Suppliers
        </Link>
        <PageHeader
          title={supplier.name}
          subtitle={`${supplier.business_name ? `${supplier.business_name} • ` : ""}${supplier.phone || ""} • ${supplier.city || ""}`}
          actions={
            <>
              <Link href={`/purchases?new=1&supplier_id=${supplier.id}`}>
                <Button variant="action" size="sm">
                  <ShoppingCart className="h-3.5 w-3.5" /> New Purchase
                </Button>
              </Link>
              <Link href={`/payments/suppliers?supplier_id=${supplier.id}`}>
                <Button variant="success" size="sm">
                  <Banknote className="h-3.5 w-3.5" /> Pay Supplier
                </Button>
              </Link>
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" /> Print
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

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <Card className="p-4">
          <p className="text-xs text-slate-500">Opening Balance</p>
          <p className="text-base font-bold tabular-nums mt-1">{formatPKR(supplier.opening_balance)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">Total Purchases</p>
          <p className="text-base font-bold tabular-nums mt-1">{formatPKR(totalPurchases)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">Payments &amp; Debits</p>
          <p className="text-base font-bold tabular-nums mt-1 text-emerald-700">{formatPKR(totalPaid)}</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-red-500">
          <p className="text-xs text-slate-500">Payable Balance</p>
          <p className="text-lg font-bold tabular-nums mt-1 text-red-600">{formatPKR(balance)}</p>
        </Card>
      </div>

      <div className="flex items-center gap-2 text-xs no-print">
        <span className="text-slate-600 font-medium">Filter Ledger:</span>
        <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5" />
        <span>to</span>
        <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5" />
        {(start || end) && (
          <Button size="sm" variant="outline" onClick={() => { setStart(""); setEnd(""); }}>Reset</Button>
        )}
      </div>

      <Card className="print-container">
        <CardHeader title="Supplier Ledger" subtitle="Purchases increase payable credit; payments to supplier reduce payable (debit)" />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                <th className="px-4 py-2.5 text-left font-semibold">Ref #</th>
                <th className="px-4 py-2.5 text-left font-semibold">Description</th>
                <th className="px-4 py-2.5 text-right font-semibold">Debit (Paid)</th>
                <th className="px-4 py-2.5 text-right font-semibold">Credit (Purchase)</th>
                <th className="px-4 py-2.5 text-right font-semibold">Payable Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ledger.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 text-xs">{formatDatePKT(l.entry_date)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{l.reference_number || `#${l.id}`}</td>
                  <td className="px-4 py-2.5 text-xs">{l.description}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700 font-medium">
                    {l.debit > 0 ? formatPKR(l.debit) : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-900 font-medium">
                    {l.credit > 0 ? formatPKR(l.credit) : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums font-bold">{formatPKR(l.running_balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="no-print">
        <CardHeader title={`Purchase History (${purchases.length})`} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Purchase #</th>
                <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                <th className="px-4 py-2.5 text-right font-semibold">Total Eggs</th>
                <th className="px-4 py-2.5 text-right font-semibold">Final Amount</th>
                <th className="px-4 py-2.5 text-right font-semibold">Paid</th>
                <th className="px-4 py-2.5 text-left font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold">{p.invoice_number}</td>
                  <td className="px-4 py-2.5 text-xs">{formatDatePKT(p.purchase_date)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-xs">{formatNumber(p.total_eggs)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums font-semibold">{formatPKR(p.final_amount)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">{formatPKR(p.amount_paid)}</td>
                  <td className="px-4 py-2.5 text-xs capitalize">{p.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
