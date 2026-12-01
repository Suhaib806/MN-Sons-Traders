"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  Card,
  Button,
  Badge,
  ConfirmDialog,
  Pagination,
  PageHeader,
} from "@/components/ui";
import { formatPKR, formatNumber } from "@/lib/money";
import { formatDatePKT } from "@/lib/pkt";
import { Plus, Search, Printer, Edit2, Copy, XCircle, Eye } from "lucide-react";

interface SaleRow {
  id: number;
  invoice_number: string;
  sale_date: string;
  sale_time: string;
  customer_id: number;
  shop_name: string;
  customer_phone: string;
  total_eggs: number;
  grand_total: number;
  amount_received: number;
  remaining_balance: number;
  payment_method: string;
  payment_status: string;
  status: string;
}

export default function SalesHistoryPage() {
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [summary, setSummary] = useState({ totalInvoices: 0, totalSales: 0, totalReceived: 0, totalEggs: 0 });
  const [search, setSearch] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  const [cancelTarget, setCancelTarget] = useState<SaleRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const loadSales = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ search, page: String(page), limit: "25" });
      if (paymentStatus) qs.set("payment_status", paymentStatus);
      if (start && end) {
        qs.set("start", start);
        qs.set("end", end);
      }
      const res = await fetch(`/api/sales?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setSales(d.sales);
        setSummary(d.summary);
        setTotalPages(d.totalPages);
        setTotal(d.total);
      }
    } finally {
      setLoading(false);
    }
  }, [search, paymentStatus, start, end, page]);

  useEffect(() => {
    loadSales();
  }, [loadSales]);

  const handleCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/sales/${cancelTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason || "Cancelled by user" }),
      });
      if (res.ok) {
        setCancelTarget(null);
        setCancelReason("");
        await loadSales();
      }
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales History & Invoices"
        subtitle="Search, print, edit, duplicate, or reverse sales invoices"
        actions={
          <Link href="/sales/new">
            <Button variant="action">
              <Plus className="h-4 w-4" /> New Sales Invoice
            </Button>
          </Link>
        }
      />

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-3.5">
          <p className="text-xs text-slate-500">Matching Invoices</p>
          <p className="text-lg font-bold tabular-nums">{formatNumber(summary.totalInvoices)}</p>
        </Card>
        <Card className="p-3.5">
          <p className="text-xs text-slate-500">Total Eggs Sold</p>
          <p className="text-lg font-bold tabular-nums">{formatNumber(summary.totalEggs)} Eggs</p>
        </Card>
        <Card className="p-3.5">
          <p className="text-xs text-slate-500">Total Sales Value</p>
          <p className="text-lg font-bold tabular-nums text-emerald-700">{formatPKR(summary.totalSales)}</p>
        </Card>
        <Card className="p-3.5">
          <p className="text-xs text-slate-500">Received on Invoices</p>
          <p className="text-lg font-bold tabular-nums text-blue-700">{formatPKR(summary.totalReceived)}</p>
        </Card>
      </div>

      {/* Filters */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search by invoice #, shop name, or phone..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={paymentStatus}
            onChange={(e) => {
              setPaymentStatus(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="">All Payment Status</option>
            <option value="paid">Paid</option>
            <option value="partial">Partial</option>
            <option value="unpaid">Unpaid / Credit</option>
          </select>
          <div className="flex items-center gap-1.5 text-xs">
            <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5" />
            <span>to</span>
            <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5" />
            {(start || end) && (
              <Button size="sm" variant="outline" onClick={() => { setStart(""); setEnd(""); }}>Clear</Button>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Invoice #</th>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">Shop / Customer</th>
                <th className="px-4 py-3 text-right font-semibold">Eggs</th>
                <th className="px-4 py-3 text-right font-semibold">Grand Total</th>
                <th className="px-4 py-3 text-right font-semibold">Received</th>
                <th className="px-4 py-3 text-right font-semibold">Remaining Bal</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-xs text-slate-400">
                    Loading sales invoices...
                  </td>
                </tr>
              ) : sales.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-xs text-slate-400">
                    No invoices found.
                  </td>
                </tr>
              ) : (
                sales.map((s) => (
                  <tr key={s.id} className={`hover:bg-slate-50 ${s.status === "cancelled" ? "opacity-60 line-through" : ""}`}>
                    <td className="px-4 py-3 font-mono text-xs font-bold text-slate-900">
                      <Link href={`/sales/${s.id}`} className="hover:text-orange-600">
                        {s.invoice_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">{formatDatePKT(s.sale_date)}</td>
                    <td className="px-4 py-3">
                      <Link href={`/customers/${s.customer_id}`} className="text-xs font-semibold text-slate-900 hover:text-orange-600">
                        {s.shop_name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-xs">{formatNumber(s.total_eggs)}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-bold">{formatPKR(s.grand_total)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700 font-medium">
                      {formatPKR(s.amount_received)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-red-600">
                      {formatPKR(s.remaining_balance)}
                    </td>
                    <td className="px-4 py-3">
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
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Link href={`/sales/${s.id}`} title="View Invoice">
                          <Button size="sm" variant="outline"><Eye className="h-3.5 w-3.5" /></Button>
                        </Link>
                        <Link href={`/sales/${s.id}?print=1`} title="Print Invoice">
                          <Button size="sm" variant="outline"><Printer className="h-3.5 w-3.5" /></Button>
                        </Link>
                        <Link href={`/sales/new?duplicate=${s.id}`} title="Duplicate Invoice">
                          <Button size="sm" variant="outline"><Copy className="h-3.5 w-3.5" /></Button>
                        </Link>
                        {s.status === "active" && (
                          <>
                            <Link href={`/sales/new?edit=${s.id}`} title="Edit Invoice">
                              <Button size="sm" variant="outline"><Edit2 className="h-3.5 w-3.5" /></Button>
                            </Link>
                            <Button
                              size="sm"
                              variant="outline"
                              title="Cancel & Reverse Invoice"
                              onClick={() => {
                                setCancelTarget(s);
                                setCancelReason("");
                              }}
                            >
                              <XCircle className="h-3.5 w-3.5 text-red-600" />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination page={page} totalPages={totalPages} totalItems={total} onPageChange={setPage} />
      </Card>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancel}
        title={`Cancel Invoice ${cancelTarget?.invoice_number}?`}
        message="Cancelling preserves the audit record and automatically reverses stock deductions, customer ledger debit, and any upfront payment received on this invoice."
        confirmLabel="Cancel & Reverse Invoice"
        loading={cancelling}
        reasonInput={cancelReason}
        onReasonChange={setCancelReason}
      />
    </div>
  );
}
