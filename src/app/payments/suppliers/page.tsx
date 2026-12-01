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
  ConfirmDialog,
  Pagination,
  PageHeader,
} from "@/components/ui";
import { formatPKR } from "@/lib/money";
import { formatDatePKT, todayPKT } from "@/lib/pkt";
import { Banknote, XCircle } from "lucide-react";

interface SupplierOpt {
  id: number;
  name: string;
  business_name: string;
  balance: number;
}

interface SupPaymentRow {
  id: number;
  receipt_number: string;
  supplier_name: string;
  supplier_business: string;
  payment_date: string;
  amount: number;
  payment_method: string;
  reference_number: string;
  notes: string;
  status: string;
}

function SupplierPaymentsContent() {
  const searchParams = useSearchParams();
  const preSupId = searchParams.get("supplier_id") || "";
  const { settings } = useAuth();

  const [suppliers, setSuppliers] = useState<SupplierOpt[]>([]);
  const [payments, setPayments] = useState<SupPaymentRow[]>([]);
  const [summary, setSummary] = useState({ filteredTotal: 0, todayTotal: 0 });
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [supplierId, setSupplierId] = useState(preSupId);
  const [paymentDate, setPaymentDate] = useState(todayPKT());
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("Bank Transfer");
  const [refNo, setRefNo] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [cancelTarget, setCancelTarget] = useState<SupPaymentRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const paymentMethods: string[] = (() => {
    try {
      return JSON.parse(settings?.payment_methods || '["Cash","Bank Transfer","Easypaisa","JazzCash","Other"]');
    } catch {
      return ["Cash", "Bank Transfer", "Easypaisa", "JazzCash", "Other"];
    }
  })();

  const loadSuppliers = useCallback(async () => {
    const res = await fetch("/api/suppliers?limit=200", { cache: "no-store" });
    if (res.ok) setSuppliers((await res.json()).suppliers);
  }, []);

  const loadPayments = useCallback(async () => {
    const res = await fetch(`/api/payments?party_type=supplier&page=${page}&limit=25`, { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setPayments(d.payments);
      setSummary(d.summary);
      setTotalPages(d.totalPages);
      setTotal(d.total);
    }
  }, [page]);

  useEffect(() => {
    loadSuppliers();
    loadPayments();
  }, [loadSuppliers, loadPayments]);

  const selectedSup = suppliers.find((s) => String(s.id) === supplierId);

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
          party_type: "supplier",
          supplier_id: Number(supplierId),
          payment_date: paymentDate,
          amount: Number(amount),
          payment_method: method,
          reference_number: refNo,
          notes,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || "Failed to record supplier payment");
      } else {
        setSuccess(`Supplier payment ${d.receipt_number} saved! Remaining payable: ${formatPKR(d.new_balance)}`);
        setAmount("");
        setRefNo("");
        setNotes("");
        await Promise.all([loadSuppliers(), loadPayments()]);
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
        await Promise.all([loadSuppliers(), loadPayments()]);
      }
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Supplier Payments"
        subtitle="Record partial or full payments to poultry farms and wholesale egg suppliers"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card className="p-4 border-l-4 border-l-slate-800">
          <p className="text-xs text-slate-500">Paid to Suppliers Today</p>
          <p className="text-2xl font-bold tabular-nums mt-1">{formatPKR(summary.todayTotal)}</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-orange-500">
          <p className="text-xs text-slate-500">Total Supplier Payments Recorded</p>
          <p className="text-2xl font-bold tabular-nums mt-1">{formatPKR(summary.filteredTotal)}</p>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="p-5 lg:col-span-1">
          <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
            <Banknote className="h-4 w-4 text-orange-600" />
            Record Supplier Payment
          </h3>
          {error && <div className="mb-3 rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">{error}</div>}
          {success && <div className="mb-3 rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-700">{success}</div>}

          <form onSubmit={handleSubmit} className="space-y-3">
            <Select label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
              <option value="">-- Choose Supplier --</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — Payable: {formatPKR(s.balance)}
                </option>
              ))}
            </Select>

            {selectedSup && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex justify-between text-xs">
                <span>Outstanding Payable:</span>
                <strong className="text-red-600 text-sm">{formatPKR(selectedSup.balance)}</strong>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <Input label="Date" type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} required />
              <Select label="Method" value={method} onChange={(e) => setMethod(e.target.value)}>
                {paymentMethods.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </Select>
            </div>

            <div className="flex items-end gap-2">
              <Input label="Amount Paid (PKR)" type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
              {selectedSup && selectedSup.balance > 0 && (
                <Button type="button" size="sm" variant="outline" onClick={() => setAmount(String(selectedSup.balance))}>
                  Full Payable
                </Button>
              )}
            </div>

            <Input label="Reference / Bank Slip #" value={refNo} onChange={(e) => setRefNo(e.target.value)} />
            <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

            <Button type="submit" variant="action" className="w-full" loading={saving}>
              Save Supplier Payment
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Supplier Payment History" />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Voucher #</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Supplier</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Method / Ref</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Amount Paid</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                      No supplier payments recorded yet.
                    </td>
                  </tr>
                ) : (
                  payments.map((p) => (
                    <tr key={p.id} className={`hover:bg-slate-50 ${p.status === "cancelled" ? "opacity-50 line-through" : ""}`}>
                      <td className="px-4 py-2.5 font-mono text-xs font-semibold">{p.receipt_number}</td>
                      <td className="px-4 py-2.5 text-xs">{formatDatePKT(p.payment_date)}</td>
                      <td className="px-4 py-2.5">
                        <p className="text-xs font-semibold text-slate-900">{p.supplier_name}</p>
                        <p className="text-[11px] text-slate-500">{p.supplier_business}</p>
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <Badge variant="slate">{p.payment_method}</Badge>
                        {p.reference_number && <span className="ml-1.5 text-slate-500">{p.reference_number}</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold text-slate-900">
                        {formatPKR(p.amount)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {p.status === "active" && (
                          <Button size="sm" variant="outline" onClick={() => setCancelTarget(p)}>
                            <XCircle className="h-3.5 w-3.5 text-red-600" />
                          </Button>
                        )}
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

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancel}
        title={`Reverse Supplier Payment ${cancelTarget?.receipt_number}?`}
        message="This reverses the supplier payment in the supplier ledger so payables remain accurate."
        confirmLabel="Cancel & Reverse"
        loading={cancelling}
        reasonInput={cancelReason}
        onReasonChange={setCancelReason}
      />
    </div>
  );
}

export default function SupplierPaymentsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading supplier payments...</div>}>
      <SupplierPaymentsContent />
    </Suspense>
  );
}
