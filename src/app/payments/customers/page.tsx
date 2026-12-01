"use client";

import React, { useEffect, useState, useCallback, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import {
  Card,
  CardHeader,
  Button,
  Input,
  Select,
  Textarea,
  Badge,
  Modal,
  ConfirmDialog,
  Pagination,
  PageHeader,
} from "@/components/ui";
import { formatPKR } from "@/lib/money";
import { formatDatePKT, todayPKT } from "@/lib/pkt";
import { exportTableToPDF } from "@/lib/export";
import { Wallet, Printer, FileDown, XCircle, Search } from "lucide-react";

interface ShopOpt {
  id: number;
  shop_name: string;
  phone: string;
  balance: number;
}

interface PaymentRow {
  id: number;
  receipt_number: string;
  customer_id: number;
  customer_name: string;
  customer_phone: string;
  payment_date: string;
  amount: number;
  payment_method: string;
  reference_number: string;
  notes: string;
  status: string;
}

function CustomerPaymentsContent() {
  const searchParams = useSearchParams();
  const preCustId = searchParams.get("customer_id") || "";
  const { settings } = useAuth();

  const [shops, setShops] = useState<ShopOpt[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [summary, setSummary] = useState({ filteredTotal: 0, todayTotal: 0, todayCash: 0 });
  const [search, setSearch] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  // Payment Form
  const [customerId, setCustomerId] = useState(preCustId);
  const [paymentDate, setPaymentDate] = useState(todayPKT());
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("Cash");
  const [refNo, setRefNo] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Printable Receipt modal
  const [receiptTarget, setReceiptTarget] = useState<PaymentRow | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PaymentRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const paymentMethods: string[] = (() => {
    try {
      return JSON.parse(settings?.payment_methods || '["Cash","Bank Transfer","Easypaisa","JazzCash","Other"]');
    } catch {
      return ["Cash", "Bank Transfer", "Easypaisa", "JazzCash", "Other"];
    }
  })();

  const loadShops = useCallback(async () => {
    const res = await fetch("/api/customers?status=active&limit=200", { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setShops(d.customers);
    }
  }, []);

  const loadPayments = useCallback(async () => {
    const qs = new URLSearchParams({ party_type: "customer", search, page: String(page), limit: "25" });
    if (start && end) {
      qs.set("start", start);
      qs.set("end", end);
    }
    const res = await fetch(`/api/payments?${qs.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setPayments(d.payments);
      setSummary(d.summary);
      setTotalPages(d.totalPages);
      setTotal(d.total);
    }
  }, [search, start, end, page]);

  useEffect(() => {
    loadShops();
  }, [loadShops]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  const selectedShop = shops.find((s) => String(s.id) === customerId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          party_type: "customer",
          customer_id: Number(customerId),
          payment_date: paymentDate,
          amount: Number(amount),
          payment_method: method,
          reference_number: refNo,
          notes,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || "Failed to record payment");
      } else {
        setSuccess(
          `Payment ${d.receipt_number} recorded! Updated shop balance: ${formatPKR(d.new_balance)}`
        );
        setAmount("");
        setRefNo("");
        setNotes("");
        await Promise.all([loadShops(), loadPayments()]);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/payments/${cancelTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason || "Cancelled by user" }),
      });
      if (res.ok) {
        setCancelTarget(null);
        setCancelReason("");
        await Promise.all([loadShops(), loadPayments()]);
      }
    } finally {
      setCancelling(false);
    }
  };

  const handleDailyRecoveryPDF = () => {
    exportTableToPDF({
      filename: `Daily_Recovery_Report_${todayPKT()}`,
      title: "Customer Payment Recovery Report",
      subtitle: start && end ? `Period: ${formatDatePKT(start)} to ${formatDatePKT(end)}` : `Generated: ${formatDatePKT(todayPKT())}`,
      business: {
        business_name: settings?.business_name || "Egg Distribution ERP",
        business_address: settings?.business_address || "",
        phone: settings?.phone || "",
      },
      headers: ["Receipt #", "Date", "Shop Name", "Method", "Reference", "Amount (PKR)"],
      rows: payments
        .filter((p) => p.status === "active")
        .map((p) => [
          p.receipt_number,
          formatDatePKT(p.payment_date),
          p.customer_name,
          p.payment_method,
          p.reference_number || "-",
          formatPKR(p.amount),
        ]),
      summaryLines: [
        { label: "Total Recovered (Shown)", value: formatPKR(summary.filteredTotal) },
        { label: "Total Collected Today", value: formatPKR(summary.todayTotal) },
      ],
    });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Customer Payments & Recovery"
        subtitle="Record partial, full, or advance recoveries from retail shops — updates customer ledgers immediately"
        actions={
          <Button variant="outline" size="sm" onClick={handleDailyRecoveryPDF}>
            <FileDown className="h-4 w-4" /> Daily Recovery Report (PDF)
          </Button>
        }
      />

      {/* Daily Recovery KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 no-print">
        <Card className="p-4 border-l-4 border-l-emerald-600">
          <p className="text-xs text-slate-500">Total Collected Today (All Methods)</p>
          <p className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">{formatPKR(summary.todayTotal)}</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-blue-600">
          <p className="text-xs text-slate-500">Cash Collected Today</p>
          <p className="text-2xl font-bold tabular-nums text-blue-700 mt-1">{formatPKR(summary.todayCash)}</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-slate-700">
          <p className="text-xs text-slate-500">Filtered Recovery Total</p>
          <p className="text-2xl font-bold tabular-nums text-slate-900 mt-1">{formatPKR(summary.filteredTotal)}</p>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 no-print">
        {/* Payment Collection Form */}
        <Card className="p-5 lg:col-span-1">
          <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
            <Wallet className="h-4 w-4 text-emerald-600" />
            Receive Shop Payment
          </h3>
          {error && <div className="mb-3 rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">{error}</div>}
          {success && <div className="mb-3 rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-700">{success}</div>}

          <form onSubmit={handleSubmit} className="space-y-3">
            <Select label="Select Shop / Customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
              <option value="">-- Choose Shop --</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shop_name} — Bal: {formatPKR(s.balance)}
                </option>
              ))}
            </Select>

            {selectedShop && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-center justify-between text-xs">
                <span className="text-slate-600">Current Balance:</span>
                <strong className={selectedShop.balance > 0 ? "text-red-600 text-sm" : "text-emerald-700 text-sm"}>
                  {formatPKR(selectedShop.balance)}
                </strong>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Payment Date"
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                required
              />
              <Select label="Payment Method" value={method} onChange={(e) => setMethod(e.target.value)}>
                {paymentMethods.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </Select>
            </div>

            <div className="flex items-end gap-2">
              <Input
                label="Amount Received (PKR)"
                type="number"
                min="1"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 5000"
                required
              />
              {selectedShop && selectedShop.balance > 0 && (
                <Button type="button" size="sm" variant="outline" onClick={() => setAmount(String(selectedShop.balance))}>
                  Full Due
                </Button>
              )}
            </div>

            <Input
              label="Reference Number (Optional)"
              value={refNo}
              onChange={(e) => setRefNo(e.target.value)}
              placeholder="Easypaisa TID / Bank Slip #"
            />
            <Textarea
              label="Notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Recovery agent or remarks..."
            />

            <Button type="submit" variant="success" className="w-full" loading={saving}>
              Record Payment &amp; Update Ledger
            </Button>
          </form>
        </Card>

        {/* Payment History Table */}
        <Card className="lg:col-span-2">
          <CardHeader
            title="Customer Recovery History"
            action={
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search receipt or shop..."
                    className="rounded-lg border border-slate-300 pl-8 pr-2.5 py-1 text-xs"
                  />
                </div>
                <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
                <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
              </div>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Receipt #</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Shop</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Method / Ref</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                      No customer payments found.
                    </td>
                  </tr>
                ) : (
                  payments.map((p) => (
                    <tr key={p.id} className={`hover:bg-slate-50 ${p.status === "cancelled" ? "opacity-50 line-through" : ""}`}>
                      <td className="px-4 py-2.5 font-mono text-xs font-semibold">{p.receipt_number}</td>
                      <td className="px-4 py-2.5 text-xs whitespace-nowrap">{formatDatePKT(p.payment_date)}</td>
                      <td className="px-4 py-2.5 text-xs font-semibold text-slate-900">{p.customer_name}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">
                        <Badge variant="slate">{p.payment_method}</Badge>
                        {p.reference_number && <span className="ml-1.5 text-[11px]">{p.reference_number}</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold text-emerald-700">
                        {formatPKR(p.amount)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button size="sm" variant="outline" onClick={() => setReceiptTarget(p)} title="Print Receipt">
                            <Printer className="h-3.5 w-3.5" />
                          </Button>
                          {p.status === "active" && (
                            <Button size="sm" variant="outline" onClick={() => setCancelTarget(p)} title="Cancel & Reverse">
                              <XCircle className="h-3.5 w-3.5 text-red-600" />
                            </Button>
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
      </div>

      {/* Printable Payment Receipt */}
      <Modal
        open={Boolean(receiptTarget)}
        onClose={() => setReceiptTarget(null)}
        title={`Payment Receipt: ${receiptTarget?.receipt_number}`}
        size="sm"
      >
        {receiptTarget && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-300 p-4 text-xs space-y-2 text-black">
              <div className="text-center border-b border-dashed border-slate-400 pb-2">
                <p className="text-sm font-bold uppercase">{settings?.business_name}</p>
                <p>{settings?.business_address}</p>
                <p>Tel: {settings?.phone}</p>
                <p className="font-bold mt-1">PAYMENT RECEIPT</p>
              </div>
              <div className="flex justify-between"><span>Receipt #:</span><strong>{receiptTarget.receipt_number}</strong></div>
              <div className="flex justify-between"><span>Date:</span><span>{formatDatePKT(receiptTarget.payment_date)}</span></div>
              <div className="flex justify-between"><span>Received From:</span><strong>{receiptTarget.customer_name}</strong></div>
              <div className="flex justify-between"><span>Payment Method:</span><span>{receiptTarget.payment_method}</span></div>
              {receiptTarget.reference_number && (
                <div className="flex justify-between"><span>Ref #:</span><span>{receiptTarget.reference_number}</span></div>
              )}
              <div className="flex justify-between border-t border-slate-400 pt-2 text-sm font-bold">
                <span>Amount Received:</span>
                <span>{formatPKR(receiptTarget.amount)}</span>
              </div>
              <p className="text-center pt-2 border-t border-dashed border-slate-400 font-semibold">
                {settings?.receipt_footer || "Thank you for your business!"}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setReceiptTarget(null)}>Close</Button>
              <Button variant="action" onClick={() => window.print()}>
                <Printer className="h-4 w-4" /> Print Receipt
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancel}
        title={`Reverse Payment ${cancelTarget?.receipt_number}?`}
        message="This records a reversal entry in the shop's ledger so the customer's outstanding balance is restored accurately."
        confirmLabel="Cancel & Reverse Payment"
        loading={cancelling}
        reasonInput={cancelReason}
        onReasonChange={setCancelReason}
      />
    </div>
  );
}

export default function CustomerPaymentsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading payments...</div>}>
      <CustomerPaymentsContent />
    </Suspense>
  );
}
