"use client";

import React, { useEffect, useState, useCallback, Suspense } from "react";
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
  PageHeader,
} from "@/components/ui";
import { formatPKR } from "@/lib/money";
import { formatDatePKT, todayPKT } from "@/lib/pkt";
import { exportTableToPDF, exportToExcel } from "@/lib/export";
import { Receipt, Printer, FileDown, FileSpreadsheet, Trash2 } from "lucide-react";

interface ExpenseRow {
  id: number;
  expense_date: string;
  category: string;
  description: string;
  amount: number;
  payment_method: string;
  notes: string;
}

function ExpensesContent() {
  const { settings } = useAuth();
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [byCategory, setByCategory] = useState<Array<{ category: string; count: number; total: number }>>([]);
  const [summary, setSummary] = useState({ today_total: 0, month_total: 0, filtered_total: 0 });
  const [filterCat, setFilterCat] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");

  // Form
  const [expDate, setExpDate] = useState(todayPKT());
  const [category, setCategory] = useState("Transportation");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRow | null>(null);

  const expenseCategories: string[] = (() => {
    try {
      return JSON.parse(
        settings?.expense_categories ||
          '["Transportation","Loading / Unloading","Labour","Rent","Electricity","Fuel","Packaging","Other"]'
      );
    } catch {
      return ["Transportation", "Loading / Unloading", "Labour", "Rent", "Electricity", "Fuel", "Packaging", "Other"];
    }
  })();

  const paymentMethods: string[] = (() => {
    try {
      return JSON.parse(settings?.payment_methods || '["Cash","Bank Transfer","Easypaisa","JazzCash","Other"]');
    } catch {
      return ["Cash", "Bank Transfer", "Easypaisa", "JazzCash", "Other"];
    }
  })();

  const loadExpenses = useCallback(async () => {
    const qs = new URLSearchParams();
    if (filterCat) qs.set("category", filterCat);
    if (start && end) {
      qs.set("start", start);
      qs.set("end", end);
    }
    const res = await fetch(`/api/expenses?${qs.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setExpenses(d.expenses);
      setByCategory(d.byCategory);
      setSummary(d.summary);
    }
  }, [filterCat, start, end]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expense_date: expDate,
          category,
          description,
          amount: Number(amount),
          payment_method: paymentMethod,
          notes,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || "Failed to save expense");
      } else {
        setDescription("");
        setAmount("");
        setNotes("");
        await loadExpenses();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    await fetch(`/api/expenses?id=${deleteTarget.id}`, { method: "DELETE" });
    setDeleteTarget(null);
    await loadExpenses();
  };

  const handlePDF = () => {
    exportTableToPDF({
      filename: `Expenses_Report_${todayPKT()}`,
      title: "Business Expenses Report",
      subtitle: start && end ? `Period: ${formatDatePKT(start)} to ${formatDatePKT(end)}` : "All Recorded Expenses",
      business: {
        business_name: settings?.business_name || "Egg Distribution ERP",
        business_address: settings?.business_address || "",
        phone: settings?.phone || "",
      },
      headers: ["Date", "Category", "Description", "Payment Method", "Amount (PKR)"],
      rows: expenses.map((e) => [
        formatDatePKT(e.expense_date),
        e.category,
        e.description,
        e.payment_method,
        formatPKR(e.amount),
      ]),
      summaryLines: [{ label: "Total Expenses", value: formatPKR(summary.filtered_total) }],
    });
  };

  const handleExcel = () => {
    exportToExcel(
      `Expenses_${todayPKT()}.xlsx`,
      "Expenses",
      ["Date", "Category", "Description", "Method", "Amount (PKR)", "Notes"],
      expenses.map((e) => [formatDatePKT(e.expense_date), e.category, e.description, e.payment_method, e.amount, e.notes])
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Expenses Management"
        subtitle="Track daily transportation, fuel, loading, rent, electricity, labour, and packaging expenses"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" /> Print
            </Button>
            <Button variant="primary" size="sm" onClick={handlePDF}>
              <FileDown className="h-3.5 w-3.5" /> PDF
            </Button>
            <Button variant="success" size="sm" onClick={handleExcel}>
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4 border-l-4 border-l-orange-500">
          <p className="text-xs text-slate-500">Today&apos;s Expenses</p>
          <p className="text-2xl font-bold tabular-nums text-orange-700 mt-1">{formatPKR(summary.today_total)}</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-red-500">
          <p className="text-xs text-slate-500">This Month&apos;s Expenses</p>
          <p className="text-2xl font-bold tabular-nums text-red-600 mt-1">{formatPKR(summary.month_total)}</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-slate-700">
          <p className="text-xs text-slate-500">Filtered Total</p>
          <p className="text-2xl font-bold tabular-nums text-slate-900 mt-1">{formatPKR(summary.filtered_total)}</p>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="space-y-4 no-print">
          <Card className="p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
              <Receipt className="h-4 w-4 text-orange-600" />
              Add Daily Expense
            </h3>
            {error && <div className="mb-3 rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">{error}</div>}
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Input label="Date" type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} required />
                <Select label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
                  {expenseCategories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </Select>
              </div>
              <Input
                label="Description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Delivery Suzuki fuel / Warehouse rent"
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <Input label="Amount (PKR)" type="number" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                <Select label="Payment Method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                  {paymentMethods.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </Select>
              </div>
              <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
              <Button type="submit" variant="action" className="w-full" loading={saving}>
                Save Expense
              </Button>
            </form>
          </Card>

          <Card>
            <CardHeader title="Category Breakdown" />
            <div className="divide-y divide-slate-100">
              {byCategory.length === 0 ? (
                <p className="p-5 text-center text-xs text-slate-400">No expenses yet</p>
              ) : (
                byCategory.map((b) => (
                  <div key={b.category} className="flex justify-between px-4 py-2.5 text-xs">
                    <span className="font-medium text-slate-700">{b.category} ({b.count})</span>
                    <span className="font-bold tabular-nums text-slate-900">{formatPKR(b.total)}</span>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        <Card className="lg:col-span-2 print-container">
          <CardHeader
            title="Expense History"
            action={
              <div className="flex flex-wrap items-center gap-2 no-print">
                <select value={filterCat} onChange={(e) => setFilterCat(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs">
                  <option value="">All Categories</option>
                  {expenseCategories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
                <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
              </div>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Category</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Description</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Method</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
                  <th className="px-4 py-2.5 text-right font-semibold no-print">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expenses.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                      No expenses recorded.
                    </td>
                  </tr>
                ) : (
                  expenses.map((e) => (
                    <tr key={e.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 text-xs whitespace-nowrap">{formatDatePKT(e.expense_date)}</td>
                      <td className="px-4 py-2.5"><Badge variant="orange">{e.category}</Badge></td>
                      <td className="px-4 py-2.5 text-xs text-slate-800">{e.description}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{e.payment_method}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold text-red-600">{formatPKR(e.amount)}</td>
                      <td className="px-4 py-2.5 text-right no-print">
                        <Button size="sm" variant="outline" onClick={() => setDeleteTarget(e)}>
                          <Trash2 className="h-3.5 w-3.5 text-red-600" />
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Cancel Expense Record?"
        message={`Cancel expense "${deleteTarget?.description}" (${formatPKR(deleteTarget?.amount || 0)})?`}
        confirmLabel="Cancel Expense"
      />
    </div>
  );
}

export default function ExpensesPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading expenses...</div>}>
      <ExpensesContent />
    </Suspense>
  );
}
