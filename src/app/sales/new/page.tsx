"use client";

import React, { useEffect, useState, useCallback, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { Card, Button, Input, Select, Textarea, Badge, PageHeader } from "@/components/ui";
import { formatPKR, formatNumber, addMoney, subMoney, mulMoney } from "@/lib/money";
import { todayPKT } from "@/lib/pkt";
import { eggsPerUnit, rateFromTrayRate, toIndividualEggs, type EggUnit } from "@/lib/units";
import { Plus, Trash2, Printer, CheckCircle2, AlertTriangle, Keyboard } from "lucide-react";

interface ShopOpt {
  id: number;
  shop_name: string;
  phone: string;
  area: string;
  balance: number;
  credit_limit: number;
}

interface CatOpt {
  id: number;
  name: string;
  tray_eggs: number;
  carton_trays: number;
  current_stock_eggs: number;
  default_selling_rate_tray: number;
}

interface BillLine {
  category_id: string;
  quantity: string;
  unit: EggUnit;
  rate_per_unit: string;
}

function SalesBillingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams.get("edit");
  const duplicateId = searchParams.get("duplicate");
  const preCustomerId = searchParams.get("customer_id");

  const { settings } = useAuth();
  const [shops, setShops] = useState<ShopOpt[]>([]);
  const [categories, setCategories] = useState<CatOpt[]>([]);
  const [shopSearch, setShopSearch] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [saleDate, setSaleDate] = useState(todayPKT());
  const [lines, setLines] = useState<BillLine[]>([]);
  const [discount, setDiscount] = useState("0");
  const [amountReceived, setAmountReceived] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [notes, setNotes] = useState("");
  const [overrideStock, setOverrideStock] = useState(false);

  const [editInvoiceNo, setEditInvoiceNo] = useState<string | null>(null);
  const [originalPrevBalance, setOriginalPrevBalance] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const paymentMethods: string[] = (() => {
    try {
      return JSON.parse(settings?.payment_methods || '["Cash","Bank Transfer","Easypaisa","JazzCash","Other"]');
    } catch {
      return ["Cash", "Bank Transfer", "Easypaisa", "JazzCash", "Other"];
    }
  })();

  const loadRefs = useCallback(async () => {
    const [cRes, iRes] = await Promise.all([
      fetch("/api/customers?status=active&limit=200", { cache: "no-store" }),
      fetch("/api/inventory", { cache: "no-store" }),
    ]);
    let loadedShops: ShopOpt[] = [];
    let loadedCats: CatOpt[] = [];
    if (cRes.ok) {
      const cd = await cRes.json();
      loadedShops = cd.customers;
      setShops(loadedShops);
    }
    if (iRes.ok) {
      const id = await iRes.json();
      loadedCats = id.categories.filter((c: { is_active: number }) => c.is_active === 1);
      setCategories(loadedCats);
    }

    // Preload if editing or duplicating an existing invoice
    const sourceId = editId || duplicateId;
    if (sourceId) {
      const sRes = await fetch(`/api/sales/${sourceId}`, { cache: "no-store" });
      if (sRes.ok) {
        const sd = await sRes.json();
        setCustomerId(String(sd.sale.customer_id));
        if (editId) {
          setSaleDate(sd.sale.sale_date);
          setEditInvoiceNo(sd.sale.invoice_number);
          setOriginalPrevBalance(Number(sd.sale.previous_balance));
          setAmountReceived(String(sd.sale.amount_received));
        } else {
          setSaleDate(todayPKT());
          setAmountReceived("0");
        }
        setDiscount(String(sd.sale.discount));
        setPaymentMethod(sd.sale.payment_method || "Cash");
        setNotes(sd.sale.notes || "");
        setLines(
          sd.items.map((it: { category_id: number; quantity: number; unit: EggUnit; rate_per_unit: number }) => ({
            category_id: String(it.category_id),
            quantity: String(it.quantity),
            unit: it.unit,
            rate_per_unit: String(it.rate_per_unit),
          }))
        );
        return;
      }
    }

    if (preCustomerId) setCustomerId(preCustomerId);
    if (loadedCats.length > 0) {
      const defaultCat = loadedCats.find((c) => c.name.toLowerCase().includes("large")) || loadedCats[0];
      setLines([
        {
          category_id: String(defaultCat.id),
          quantity: "1",
          unit: "tray",
          rate_per_unit: String(defaultCat.default_selling_rate_tray),
        },
      ]);
    }
  }, [editId, duplicateId, preCustomerId]);

  useEffect(() => {
    loadRefs();
  }, [loadRefs]);

  const addLine = useCallback(() => {
    if (categories.length === 0) return;
    const nextCat = categories[lines.length % categories.length] || categories[0];
    setLines((prev) => [
      ...prev,
      {
        category_id: String(nextCat.id),
        quantity: "1",
        unit: "tray",
        rate_per_unit: String(nextCat.default_selling_rate_tray),
      },
    ]);
  }, [categories, lines.length]);

  const updateLine = (idx: number, patch: Partial<BillLine>) => {
    setLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        const cat = categories.find((c) => String(c.id) === next.category_id);
        if (cat && (patch.category_id || patch.unit)) {
          const cfg = { trayEggs: cat.tray_eggs, cartonTrays: cat.carton_trays };
          next.rate_per_unit = String(rateFromTrayRate(cat.default_selling_rate_tray, next.unit, cfg));
        }
        return next;
      })
    );
  };

  const filteredShops = shops.filter(
    (s) =>
      !shopSearch ||
      s.shop_name.toLowerCase().includes(shopSearch.toLowerCase()) ||
      (s.phone || "").includes(shopSearch) ||
      (s.area || "").toLowerCase().includes(shopSearch.toLowerCase())
  );

  const selectedShop = shops.find((s) => String(s.id) === customerId);

  // Automatic real-time calculations
  const computedLines = lines.map((l) => {
    const cat = categories.find((c) => String(c.id) === l.category_id);
    const cfg = { trayEggs: cat?.tray_eggs || 30, cartonTrays: cat?.carton_trays || 12 };
    const qty = Number(l.quantity || 0);
    const rate = Number(l.rate_per_unit || 0);
    const eggs = toIndividualEggs(qty, l.unit, cfg);
    const lineTotal = mulMoney(rate, qty);
    const availEggs = cat?.current_stock_eggs || 0;
    const isShort = eggs > availEggs && !editId;
    return { cat, eggs, lineTotal, availEggs, isShort, perUnit: eggsPerUnit(l.unit, cfg) };
  });

  const totalEggs = computedLines.reduce((s, l) => s + l.eggs, 0);
  const subtotal = computedLines.reduce((s, l) => addMoney(s, l.lineTotal), 0);
  const discNum = Math.max(0, Number(discount || 0));
  const grandTotal = Math.max(0, subMoney(subtotal, discNum));
  const previousBalance = editId && originalPrevBalance !== null ? originalPrevBalance : selectedShop?.balance || 0;
  const totalPayable = addMoney(previousBalance, grandTotal);
  const receivedNum = Math.max(0, Number(amountReceived || 0));
  const remainingBalance = subMoney(totalPayable, receivedNum);

  const creditLimitExceeded =
    selectedShop && selectedShop.credit_limit > 0 && remainingBalance > selectedShop.credit_limit;

  const submitBill = useCallback(
    async (autoPrint: boolean) => {
      if (!customerId) {
        setError("Please select a shop / customer.");
        return;
      }
      if (lines.length === 0) {
        setError("Add at least one egg product.");
        return;
      }
      setSaving(true);
      setError("");
      try {
        const payload = {
          sale_date: saleDate,
          customer_id: Number(customerId),
          items: lines.map((l) => ({
            category_id: Number(l.category_id),
            quantity: Number(l.quantity),
            unit: l.unit,
            rate_per_unit: Number(l.rate_per_unit),
          })),
          discount: discNum,
          amount_received: receivedNum,
          payment_method: paymentMethod,
          notes,
          override_stock: overrideStock,
        };

        const url = editId ? `/api/sales/${editId}` : "/api/sales";
        const method = editId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Failed to save invoice");
          setSaving(false);
          return;
        }
        router.push(`/sales/${data.id}${autoPrint ? "?print=1" : ""}`);
      } catch {
        setError("Network error while saving invoice.");
        setSaving(false);
      }
    },
    [customerId, lines, saleDate, discNum, receivedNum, paymentMethod, notes, overrideStock, editId, router]
  );

  // Keyboard shortcuts for ultra-fast daily billing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        addLine();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        submitBill(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [addLine, submitBill]);

  return (
    <div className="space-y-4">
      <PageHeader
        title={editInvoiceNo ? `Edit Invoice ${editInvoiceNo}` : duplicateId ? "Duplicate Sales Invoice" : "Fast Sales & Billing"}
        subtitle="Create a complete shop bill in seconds — stock, shop ledger, and payment update automatically"
        actions={
          <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 bg-white border border-slate-200 rounded-lg px-3 py-1.5">
            <Keyboard className="h-3.5 w-3.5 text-orange-600" />
            <span>
              <kbd className="font-mono font-semibold">Alt+A</kbd> Add Row •{" "}
              <kbd className="font-mono font-semibold">Ctrl+Enter</kbd> Save &amp; Print
            </span>
          </div>
        }
      />

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-medium text-red-700 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Left: Customer & Items Entry */}
        <div className="xl:col-span-2 space-y-4">
          <Card className="p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Select Shop / Customer <span className="text-red-500">*</span>
                </label>
                <div className="flex gap-2">
                  <input
                    value={shopSearch}
                    onChange={(e) => setShopSearch(e.target.value)}
                    placeholder="Filter shop..."
                    className="w-36 rounded-lg border border-slate-300 px-2.5 py-2 text-xs focus:border-orange-500 focus:outline-none"
                  />
                  <select
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium focus:border-orange-500 focus:outline-none"
                    required
                  >
                    <option value="">-- Choose Retail Shop --</option>
                    {filteredShops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.shop_name} {s.area ? `(${s.area})` : ""} — Prev Bal: {formatPKR(s.balance)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <Input
                label="Invoice Date (PKT)"
                type="date"
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                required
              />
            </div>

            {selectedShop && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs">
                <div>
                  <strong className="text-slate-900">{selectedShop.shop_name}</strong>
                  {selectedShop.phone && <span className="text-slate-500 ml-2">Tel: {selectedShop.phone}</span>}
                  {selectedShop.area && <span className="text-slate-500 ml-2">• {selectedShop.area}</span>}
                </div>
                <div className="flex items-center gap-3">
                  <span>
                    Previous Balance:{" "}
                    <strong className={previousBalance > 0 ? "text-red-600" : "text-emerald-700"}>
                      {formatPKR(previousBalance)}
                    </strong>
                  </span>
                  {selectedShop.credit_limit > 0 && (
                    <span className="text-slate-500">Credit Limit: {formatPKR(selectedShop.credit_limit)}</span>
                  )}
                </div>
              </div>
            )}
          </Card>

          {/* Multi-Line Egg Items Table */}
          <Card>
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Egg Items</h3>
                <p className="text-xs text-slate-500">Total Quantity: {formatNumber(totalEggs)} Eggs ({(totalEggs / 30).toFixed(1)} Trays)</p>
              </div>
              <Button type="button" size="sm" variant="primary" onClick={addLine}>
                <Plus className="h-3.5 w-3.5" /> Add Egg Item (Alt+A)
              </Button>
            </div>

            <div className="divide-y divide-slate-100">
              {lines.map((line, idx) => {
                const cl = computedLines[idx];
                return (
                  <div key={idx} className="p-3.5 grid grid-cols-12 gap-2.5 items-end">
                    <div className="col-span-12 sm:col-span-4">
                      <Select
                        label={idx === 0 ? "Egg Category" : undefined}
                        value={line.category_id}
                        onChange={(e) => updateLine(idx, { category_id: e.target.value })}
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} (Avail: {formatNumber(c.current_stock_eggs)} eggs)
                          </option>
                        ))}
                      </Select>
                      {cl?.cat && (
                        <p className={`text-[11px] mt-1 ${cl.isShort ? "text-red-600 font-semibold" : "text-slate-500"}`}>
                          Stock: {formatNumber(cl.availEggs)} eggs ({(cl.availEggs / cl.cat.tray_eggs).toFixed(1)} trays)
                          {cl.isShort ? " — Exceeds stock!" : ""}
                        </p>
                      )}
                    </div>
                    <div className="col-span-4 sm:col-span-2">
                      <Input
                        label={idx === 0 ? "Quantity" : undefined}
                        type="number"
                        min="0.5"
                        step="0.5"
                        value={line.quantity}
                        onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-span-4 sm:col-span-2">
                      <Select
                        label={idx === 0 ? "Unit" : undefined}
                        value={line.unit}
                        onChange={(e) => updateLine(idx, { unit: e.target.value as EggUnit })}
                      >
                        <option value="carton">Carton</option>
                        <option value="tray">Tray</option>
                        <option value="dozen">Dozen</option>
                        <option value="piece">Piece</option>
                      </Select>
                    </div>
                    <div className="col-span-4 sm:col-span-2">
                      <Input
                        label={idx === 0 ? "Rate (PKR)" : undefined}
                        type="number"
                        min="0"
                        step="0.5"
                        value={line.rate_per_unit}
                        onChange={(e) => updateLine(idx, { rate_per_unit: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-span-12 sm:col-span-2 flex items-center justify-between sm:justify-end gap-2 pb-1.5">
                      <div className="text-right">
                        <p className="text-sm font-bold tabular-nums text-slate-900">
                          {formatPKR(cl?.lineTotal || 0)}
                        </p>
                        <p className="text-[10px] text-slate-400">{formatNumber(cl?.eggs || 0)} eggs</p>
                      </div>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card className="p-4">
            <Textarea
              label="Invoice Notes (Optional)"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Delivery vehicle, driver name, or shop remarks..."
            />
          </Card>
        </div>

        {/* Right: Live Bill Calculation & Payment Panel */}
        <div className="space-y-4">
          <Card className="p-5 space-y-3.5 sticky top-16">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">Invoice Summary</h3>
              <Badge variant={remainingBalance <= 0 ? "green" : receivedNum > 0 ? "orange" : "red"}>
                {remainingBalance <= 0 ? "Paid / Clear" : receivedNum > 0 ? "Partial" : "Credit"}
              </Badge>
            </div>

            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600">Subtotal:</span>
                <span className="font-semibold tabular-nums">{formatPKR(subtotal)}</span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-600">Discount (PKR):</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  className="w-28 rounded-lg border border-slate-300 px-2.5 py-1 text-right text-sm tabular-nums"
                />
              </div>

              <div className="flex justify-between border-t border-slate-200 pt-2 font-bold text-slate-900">
                <span>Grand Total (Current Bill):</span>
                <span className="tabular-nums text-base">{formatPKR(grandTotal)}</span>
              </div>

              <div className="flex justify-between text-xs text-slate-600">
                <span>Previous Balance:</span>
                <span className="font-semibold tabular-nums">{formatPKR(previousBalance)}</span>
              </div>

              <div className="flex justify-between rounded-lg bg-slate-900 text-white px-3 py-2.5 font-bold">
                <span>Total Payable:</span>
                <span className="tabular-nums text-base">{formatPKR(totalPayable)}</span>
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <Input
                label="Amount Received (PKR)"
                type="number"
                min="0"
                step="1"
                value={amountReceived}
                onChange={(e) => setAmountReceived(e.target.value)}
                className="text-base font-bold text-emerald-700"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <Button type="button" size="sm" variant="outline" onClick={() => setAmountReceived(String(grandTotal))}>
                  Full Bill
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setAmountReceived(String(Math.max(0, totalPayable)))}>
                  Clear All
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setAmountReceived("0")}>
                  Full Credit
                </Button>
              </div>

              <Select
                label="Payment Method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
              >
                {paymentMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </div>

            <div className="flex justify-between items-center border-t border-slate-200 pt-3">
              <span className="text-xs font-semibold text-slate-600">Remaining Balance:</span>
              <span
                className={`text-lg font-extrabold tabular-nums ${
                  remainingBalance > 0 ? "text-red-600" : "text-emerald-700"
                }`}
              >
                {formatPKR(remainingBalance)}
              </span>
            </div>

            {creditLimitExceeded && (
              <div className="rounded-lg bg-amber-50 border border-amber-300 p-2.5 text-xs text-amber-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  Remaining balance exceeds shop&apos;s credit limit ({formatPKR(selectedShop.credit_limit)}).
                </span>
              </div>
            )}

            {settings?.allow_negative_stock_override === 1 && (
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={overrideStock}
                  onChange={(e) => setOverrideStock(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Authorized negative stock override
              </label>
            )}

            <div className="space-y-2 pt-2">
              <Button
                type="button"
                variant="action"
                size="lg"
                className="w-full"
                loading={saving}
                onClick={() => submitBill(true)}
              >
                <Printer className="h-4 w-4" />
                {editId ? "Update & Print Invoice" : "Save & Print Invoice"}
              </Button>
              <Button
                type="button"
                variant="success"
                size="md"
                className="w-full"
                loading={saving}
                onClick={() => submitBill(false)}
              >
                <CheckCircle2 className="h-4 w-4" />
                {editId ? "Update Invoice" : "Save Invoice"}
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function NewSalePage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading billing screen...</div>}>
      <SalesBillingContent />
    </Suspense>
  );
}
