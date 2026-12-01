"use client";

import React, { useEffect, useState, useCallback } from "react";
import { Card, CardHeader, Button, Input, Select, Textarea, Badge, PageHeader } from "@/components/ui";
import { formatPKR, formatNumber } from "@/lib/money";
import { formatDatePKT, todayPKT } from "@/lib/pkt";
import type { EggUnit } from "@/lib/units";
import { RotateCcw } from "lucide-react";

interface OptionItem {
  id: number;
  name?: string;
  shop_name?: string;
  current_stock_eggs?: number;
  invoice_number?: string;
}

interface ReturnRow {
  id: number;
  return_number: string;
  return_type: string;
  return_date: string;
  category_name: string;
  customer_name: string | null;
  supplier_name: string | null;
  sale_invoice_number: string | null;
  quantity: number;
  unit: string;
  total_eggs: number;
  is_saleable: number;
  refund_amount: number;
  total_cost: number;
  reason: string;
}

export default function ReturnsPage() {
  const [records, setRecords] = useState<ReturnRow[]>([]);
  const [summary, setSummary] = useState({ customer_return_eggs: 0, customer_refunds: 0, damaged_eggs: 0, damaged_cost: 0 });
  const [categories, setCategories] = useState<OptionItem[]>([]);
  const [customers, setCustomers] = useState<OptionItem[]>([]);
  const [suppliers, setSuppliers] = useState<OptionItem[]>([]);
  const [recentSales, setRecentSales] = useState<OptionItem[]>([]);
  const [filterType, setFilterType] = useState("");

  // Form
  const [returnType, setReturnType] = useState<"customer_return" | "damaged" | "expired" | "supplier_return">("damaged");
  const [returnDate, setReturnDate] = useState(todayPKT());
  const [customerId, setCustomerId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [originalSaleId, setOriginalSaleId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<EggUnit>("tray");
  const [isSaleable, setIsSaleable] = useState(false);
  const [refundAmount, setRefundAmount] = useState("0");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const loadAll = useCallback(async () => {
    const qs = filterType ? `?type=${filterType}` : "";
    const [rRes, iRes, cRes, sRes, saleRes] = await Promise.all([
      fetch(`/api/returns${qs}`, { cache: "no-store" }),
      fetch("/api/inventory", { cache: "no-store" }),
      fetch("/api/customers?limit=200", { cache: "no-store" }),
      fetch("/api/suppliers?limit=200", { cache: "no-store" }),
      fetch("/api/sales?limit=50", { cache: "no-store" }),
    ]);
    if (rRes.ok) {
      const rd = await rRes.json();
      setRecords(rd.records);
      setSummary(rd.summary);
    }
    if (iRes.ok) {
      const id = await iRes.json();
      setCategories(id.categories);
      if (!categoryId && id.categories.length > 0) setCategoryId(String(id.categories[0].id));
    }
    if (cRes.ok) setCustomers((await cRes.json()).customers);
    if (sRes.ok) setSuppliers((await sRes.json()).suppliers);
    if (saleRes.ok) setRecentSales((await saleRes.json()).sales);
  }, [filterType, categoryId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/returns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          return_type: returnType,
          return_date: returnDate,
          customer_id: returnType === "customer_return" && customerId ? Number(customerId) : null,
          supplier_id: returnType === "supplier_return" && supplierId ? Number(supplierId) : null,
          original_sale_id: returnType === "customer_return" && originalSaleId ? Number(originalSaleId) : null,
          category_id: Number(categoryId),
          quantity: Number(quantity),
          unit,
          is_saleable: returnType === "customer_return" ? isSaleable : false,
          refund_amount: returnType === "customer_return" || returnType === "supplier_return" ? Number(refundAmount || 0) : 0,
          reason,
          notes,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || "Failed to record return/damage");
      } else {
        setSuccess(`Recorded ${d.return_number} (${formatNumber(d.total_eggs)} eggs, cost impact ${formatPKR(d.total_cost)}).`);
        setQuantity("1");
        setRefundAmount("0");
        setReason("");
        setNotes("");
        await loadAll();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales Returns & Damaged Eggs"
        subtitle="Manage customer returns, broken/damaged eggs, expired stock, and supplier returns with accurate stock & ledger updates"
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <p className="text-xs text-slate-500">Customer Returned Eggs</p>
          <p className="text-xl font-bold tabular-nums mt-1">{formatNumber(summary.customer_return_eggs)} Eggs</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">Customer Return Credits</p>
          <p className="text-xl font-bold tabular-nums text-blue-700 mt-1">{formatPKR(summary.customer_refunds)}</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-red-500">
          <p className="text-xs text-slate-500">Damaged / Expired Eggs</p>
          <p className="text-xl font-bold tabular-nums text-red-600 mt-1">{formatNumber(summary.damaged_eggs)} Eggs</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-orange-500">
          <p className="text-xs text-slate-500">Damage / Loss Cost</p>
          <p className="text-xl font-bold tabular-nums text-orange-700 mt-1">{formatPKR(summary.damaged_cost)}</p>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="p-5 lg:col-span-1">
          <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-orange-600" />
            Record Return or Damage
          </h3>
          {error && <div className="mb-3 rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">{error}</div>}
          {success && <div className="mb-3 rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-700">{success}</div>}

          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Record Type"
                value={returnType}
                onChange={(e) => setReturnType(e.target.value as "customer_return" | "damaged" | "expired" | "supplier_return")}
              >
                <option value="damaged">Broken / Damaged Eggs</option>
                <option value="customer_return">Customer Return</option>
                <option value="expired">Expired / Unsellable</option>
                <option value="supplier_return">Supplier Return</option>
              </Select>
              <Input label="Date" type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} required />
            </div>

            {returnType === "customer_return" && (
              <>
                <Select label="Shop / Customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
                  <option value="">-- Select Shop --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.shop_name}</option>
                  ))}
                </Select>
                <Select label="Original Invoice (Optional)" value={originalSaleId} onChange={(e) => setOriginalSaleId(e.target.value)}>
                  <option value="">-- None / General Return --</option>
                  {recentSales.map((s) => (
                    <option key={s.id} value={s.id}>{s.invoice_number}</option>
                  ))}
                </Select>
              </>
            )}

            {returnType === "supplier_return" && (
              <Select label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
                <option value="">-- Select Supplier --</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </Select>
            )}

            <Select label="Egg Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (Stock: {formatNumber(c.current_stock_eggs || 0)} eggs)
                </option>
              ))}
            </Select>

            <div className="grid grid-cols-2 gap-3">
              <Input label="Quantity" type="number" min="1" step="0.5" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
              <Select label="Unit" value={unit} onChange={(e) => setUnit(e.target.value as EggUnit)}>
                <option value="piece">Piece (Egg)</option>
                <option value="dozen">Dozen</option>
                <option value="tray">Tray</option>
                <option value="carton">Carton</option>
              </Select>
            </div>

            {returnType === "customer_return" && (
              <label className="flex items-center gap-2 rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isSaleable}
                  onChange={(e) => setIsSaleable(e.target.checked)}
                />
                <span>Returned eggs are <strong>saleable</strong> (add back to available stock)</span>
              </label>
            )}

            {(returnType === "customer_return" || returnType === "supplier_return") && (
              <Input
                label={returnType === "customer_return" ? "Credit / Refund to Shop (PKR)" : "Debit Claim from Supplier (PKR)"}
                type="number"
                min="0"
                step="1"
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
              />
            )}

            <Input
              label="Reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Cracked during delivery / Spoiled tray"
              required
            />
            <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

            <Button type="submit" variant="action" className="w-full" loading={saving}>
              Save Entry
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title="Returns & Damage History"
            action={
              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All Types</option>
                <option value="damaged">Damaged / Broken</option>
                <option value="customer_return">Customer Returns</option>
                <option value="expired">Expired Stock</option>
                <option value="supplier_return">Supplier Returns</option>
              </select>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Ref # / Date</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Type &amp; Party</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Category &amp; Qty</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Cost / Refund</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-400">
                      No return or damage records yet.
                    </td>
                  </tr>
                ) : (
                  records.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <p className="font-mono text-xs font-semibold">{r.return_number}</p>
                        <p className="text-[11px] text-slate-500">{formatDatePKT(r.return_date)}</p>
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <Badge variant={r.return_type === "customer_return" ? "blue" : "red"}>
                          {r.return_type.replace("_", " ")}
                        </Badge>
                        {r.customer_name && <p className="mt-0.5 font-medium">{r.customer_name}</p>}
                        {r.supplier_name && <p className="mt-0.5 font-medium">{r.supplier_name}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <p className="font-semibold">{r.category_name}</p>
                        <p className="text-slate-500">
                          {r.quantity} {r.unit} ({formatNumber(r.total_eggs)} eggs)
                          {r.return_type === "customer_return" && (
                            <span className="ml-1 text-[10px] font-semibold">
                              • {r.is_saleable ? "Restocked" : "Unsaleable"}
                            </span>
                          )}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">
                        {r.refund_amount > 0 && (
                          <p className="font-bold text-blue-700">Credit: {formatPKR(r.refund_amount)}</p>
                        )}
                        <p className="text-red-600">Cost: {formatPKR(r.total_cost)}</p>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-700">{r.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
