"use client";

import React, { useEffect, useState, useCallback, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import {
  Card,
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
import { formatPKR, formatNumber, addMoney, subMoney, mulMoney } from "@/lib/money";
import { formatDatePKT, todayPKT } from "@/lib/pkt";
import { combineToEggs, eggsPerUnit, type EggUnit } from "@/lib/units";
import { Plus, Trash2, Search, XCircle, ShoppingCart } from "lucide-react";

interface SupplierOpt {
  id: number;
  name: string;
  business_name: string;
  balance: number;
}

interface CategoryOpt {
  id: number;
  name: string;
  tray_eggs: number;
  carton_trays: number;
  default_purchase_rate_tray: number;
}

interface PurchaseLine {
  category_id: string;
  cartons: string;
  trays: string;
  dozens: string;
  pieces: string;
  rate_unit: EggUnit;
  purchase_rate: string;
}

interface PurchaseRow {
  id: number;
  invoice_number: string;
  purchase_date: string;
  supplier_id: number;
  supplier_name: string;
  supplier_business: string;
  total_eggs: number;
  subtotal: number;
  discount: number;
  additional_expenses: number;
  final_amount: number;
  amount_paid: number;
  remaining_balance: number;
  payment_method: string;
  status: string;
  notes: string;
  items: Array<{
    id: number;
    category_name: string;
    cartons: number;
    trays: number;
    dozens: number;
    pieces: number;
    total_eggs: number;
    purchase_rate: number;
    rate_unit: string;
    line_total: number;
    cost_per_egg: number;
  }>;
}

function PurchasesContent() {
  const searchParams = useSearchParams();
  const { settings } = useAuth();
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOpt[]>([]);
  const [categories, setCategories] = useState<CategoryOpt[]>([]);
  const [search, setSearch] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  // New purchase modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [purchaseDate, setPurchaseDate] = useState(todayPKT());
  const [supplierId, setSupplierId] = useState("");
  const [lines, setLines] = useState<PurchaseLine[]>([]);
  const [discount, setDiscount] = useState("0");
  const [extraExpenses, setExtraExpenses] = useState("0");
  const [amountPaid, setAmountPaid] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Cancel dialog
  const [cancelTarget, setCancelTarget] = useState<PurchaseRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const paymentMethods: string[] = (() => {
    try {
      return JSON.parse(settings?.payment_methods || '["Cash","Bank Transfer","Easypaisa","JazzCash","Other"]');
    } catch {
      return ["Cash", "Bank Transfer", "Easypaisa", "JazzCash", "Other"];
    }
  })();

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ search, page: String(page), limit: "20" });
      if (start && end) {
        qs.set("start", start);
        qs.set("end", end);
      }
      const res = await fetch(`/api/purchases?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setPurchases(d.purchases);
        setTotalPages(d.totalPages);
        setTotal(d.total);
      }
    } finally {
      setLoading(false);
    }
  }, [search, start, end, page]);

  const loadRefs = useCallback(async () => {
    const [sRes, iRes] = await Promise.all([
      fetch("/api/suppliers?limit=200", { cache: "no-store" }),
      fetch("/api/inventory", { cache: "no-store" }),
    ]);
    if (sRes.ok) {
      const sd = await sRes.json();
      setSuppliers(sd.suppliers);
    }
    if (iRes.ok) {
      const id = await iRes.json();
      setCategories(id.categories.filter((c: { is_active: number }) => c.is_active === 1));
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    loadRefs();
  }, [loadRefs]);

  const openNewModal = useCallback(
    (preSupId?: string) => {
      const firstCat = categories[0];
      setPurchaseDate(todayPKT());
      setSupplierId(preSupId || (suppliers[0] ? String(suppliers[0].id) : ""));
      setLines([
        {
          category_id: firstCat ? String(firstCat.id) : "",
          cartons: "10",
          trays: "0",
          dozens: "0",
          pieces: "0",
          rate_unit: "tray",
          purchase_rate: firstCat ? String(firstCat.default_purchase_rate_tray) : "650",
        },
      ]);
      setDiscount("0");
      setExtraExpenses("0");
      setAmountPaid("0");
      setPaymentMethod("Cash");
      setNotes("");
      setError("");
      setModalOpen(true);
    },
    [categories, suppliers]
  );

  useEffect(() => {
    if (searchParams.get("new") === "1" && categories.length > 0 && !modalOpen) {
      openNewModal(searchParams.get("supplier_id") || undefined);
    }
  }, [searchParams, categories, modalOpen, openNewModal]);

  // Live calculation for purchase form
  const calcLines = lines.map((line) => {
    const cat = categories.find((c) => String(c.id) === line.category_id);
    const cfg = { trayEggs: cat?.tray_eggs || 30, cartonTrays: cat?.carton_trays || 12 };
    const eggs = combineToEggs(
      {
        cartons: Number(line.cartons || 0),
        trays: Number(line.trays || 0),
        dozens: Number(line.dozens || 0),
        pieces: Number(line.pieces || 0),
      },
      cfg
    );
    const unitSize = eggsPerUnit(line.rate_unit, cfg);
    const qtyInRateUnit = eggs / unitSize;
    const rate = Number(line.purchase_rate || 0);
    const lineTotal = mulMoney(rate, qtyInRateUnit);
    return { eggs, lineTotal, trayEggs: cfg.trayEggs };
  });

  const totalEggs = calcLines.reduce((s, l) => s + l.eggs, 0);
  const subtotal = calcLines.reduce((s, l) => addMoney(s, l.lineTotal), 0);
  const discNum = Number(discount || 0);
  const extraNum = Number(extraExpenses || 0);
  const finalAmount = Math.max(0, addMoney(subMoney(subtotal, discNum), extraNum));
  const paidNum = Number(amountPaid || 0);
  const remaining = subMoney(finalAmount, paidNum);
  const avgCostPerEgg = totalEggs > 0 ? finalAmount / totalEggs : 0;
  const avgCostPerTray = avgCostPerEgg * 30;
  const avgCostPerDozen = avgCostPerEgg * 12;

  const updateLine = (idx: number, patch: Partial<PurchaseLine>) => {
    setLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (patch.category_id) {
          const cat = categories.find((c) => String(c.id) === patch.category_id);
          if (cat) {
            const perEgg = cat.default_purchase_rate_tray / cat.tray_eggs;
            const uSize = eggsPerUnit(next.rate_unit, { trayEggs: cat.tray_eggs, cartonTrays: cat.carton_trays });
            next.purchase_rate = String(Math.round(perEgg * uSize * 100) / 100);
          }
        } else if (patch.rate_unit) {
          const cat = categories.find((c) => String(c.id) === next.category_id);
          if (cat) {
            const perEgg = cat.default_purchase_rate_tray / cat.tray_eggs;
            const uSize = eggsPerUnit(patch.rate_unit, { trayEggs: cat.tray_eggs, cartonTrays: cat.carton_trays });
            next.purchase_rate = String(Math.round(perEgg * uSize * 100) / 100);
          }
        }
        return next;
      })
    );
  };

  const addLine = () => {
    const firstCat = categories[0];
    setLines((prev) => [
      ...prev,
      {
        category_id: firstCat ? String(firstCat.id) : "",
        cartons: "0",
        trays: "10",
        dozens: "0",
        pieces: "0",
        rate_unit: "tray",
        purchase_rate: firstCat ? String(firstCat.default_purchase_rate_tray) : "650",
      },
    ]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/purchases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purchase_date: purchaseDate,
          supplier_id: Number(supplierId),
          items: lines.map((l) => ({
            category_id: Number(l.category_id),
            cartons: Number(l.cartons || 0),
            trays: Number(l.trays || 0),
            dozens: Number(l.dozens || 0),
            pieces: Number(l.pieces || 0),
            rate_unit: l.rate_unit,
            purchase_rate: Number(l.purchase_rate || 0),
          })),
          discount: discNum,
          additional_expenses: extraNum,
          amount_paid: paidNum,
          payment_method: paymentMethod,
          notes,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || "Failed to record purchase");
      } else {
        setModalOpen(false);
        await loadList();
        await loadRefs();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCancelPurchase = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/purchases/${cancelTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason || "Cancelled by user" }),
      });
      if (res.ok) {
        setCancelTarget(null);
        setCancelReason("");
        await loadList();
      }
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Egg Purchases"
        subtitle="Record incoming egg stock from poultry farms & suppliers — automatically increases inventory and updates supplier ledgers"
        actions={
          <Button variant="action" onClick={() => openNewModal()}>
            <Plus className="h-4 w-4" />
            New Purchase
          </Button>
        }
      />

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
              placeholder="Search purchase invoice # or supplier..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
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
                <th className="px-4 py-3 text-left font-semibold">Purchase #</th>
                <th className="px-4 py-3 text-left font-semibold">Date</th>
                <th className="px-4 py-3 text-left font-semibold">Supplier</th>
                <th className="px-4 py-3 text-left font-semibold">Items</th>
                <th className="px-4 py-3 text-right font-semibold">Total Eggs</th>
                <th className="px-4 py-3 text-right font-semibold">Final Payable</th>
                <th className="px-4 py-3 text-right font-semibold">Paid</th>
                <th className="px-4 py-3 text-right font-semibold">Remaining</th>
                <th className="px-4 py-3 text-left font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-xs text-slate-400">
                    Loading purchases...
                  </td>
                </tr>
              ) : purchases.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-xs text-slate-400">
                    <ShoppingCart className="h-8 w-8 mx-auto mb-2 opacity-30" />
                    No purchases recorded yet. Click &ldquo;New Purchase&rdquo; to add incoming farm stock.
                  </td>
                </tr>
              ) : (
                purchases.map((p) => (
                  <tr key={p.id} className={`hover:bg-slate-50 ${p.status === "cancelled" ? "opacity-60" : ""}`}>
                    <td className="px-4 py-3 font-mono text-xs font-bold text-slate-900">{p.invoice_number}</td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">{formatDatePKT(p.purchase_date)}</td>
                    <td className="px-4 py-3">
                      <p className="text-xs font-semibold text-slate-900">{p.supplier_name}</p>
                      <p className="text-[11px] text-slate-500">{p.supplier_business}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {p.items.map((it) => (
                        <div key={it.id}>
                          {it.category_name}: {it.cartons > 0 ? `${it.cartons}C ` : ""}
                          {it.trays > 0 ? `${it.trays}T ` : ""}
                          {it.dozens > 0 ? `${it.dozens}D ` : ""}
                          {it.pieces > 0 ? `${it.pieces}P` : ""}
                        </div>
                      ))}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold">{formatNumber(p.total_eggs)}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-bold text-slate-900">
                      {formatPKR(p.final_amount)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700 font-medium">
                      {formatPKR(p.amount_paid)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-red-600">
                      {formatPKR(p.remaining_balance)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={p.status === "active" ? "green" : "slate"}>{p.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {p.status === "active" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setCancelTarget(p);
                            setCancelReason("");
                          }}
                          title="Cancel & reverse purchase"
                        >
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

      {/* New Purchase Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Record Egg Purchase from Supplier"
        subtitle="Automatically increases inventory, updates weighted cost per egg, and posts to supplier ledger"
        size="xl"
      >
        {error && (
          <div className="mb-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
              <option value="">-- Select Supplier --</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.business_name ? `(${s.business_name})` : ""} — Bal: {formatPKR(s.balance)}
                </option>
              ))}
            </Select>
            <Input
              label="Purchase Date"
              type="date"
              value={purchaseDate}
              onChange={(e) => setPurchaseDate(e.target.value)}
              required
            />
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

          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="bg-slate-50 px-3 py-2 flex items-center justify-between border-b border-slate-200">
              <span className="text-xs font-semibold text-slate-700">Purchased Egg Categories</span>
              <Button type="button" size="sm" variant="outline" onClick={addLine}>
                <Plus className="h-3.5 w-3.5" /> Add Category
              </Button>
            </div>
            <div className="divide-y divide-slate-100">
              {lines.map((line, idx) => (
                <div key={idx} className="p-3 grid grid-cols-2 sm:grid-cols-12 gap-2 items-end">
                  <div className="col-span-2 sm:col-span-3">
                    <Select
                      label="Category"
                      value={line.category_id}
                      onChange={(e) => updateLine(idx, { category_id: e.target.value })}
                      required
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="sm:col-span-1">
                    <Input label="Ctn" type="number" min="0" value={line.cartons} onChange={(e) => updateLine(idx, { cartons: e.target.value })} />
                  </div>
                  <div className="sm:col-span-1">
                    <Input label="Trays" type="number" min="0" value={line.trays} onChange={(e) => updateLine(idx, { trays: e.target.value })} />
                  </div>
                  <div className="sm:col-span-1">
                    <Input label="Doz" type="number" min="0" value={line.dozens} onChange={(e) => updateLine(idx, { dozens: e.target.value })} />
                  </div>
                  <div className="sm:col-span-1">
                    <Input label="Pcs" type="number" min="0" value={line.pieces} onChange={(e) => updateLine(idx, { pieces: e.target.value })} />
                  </div>
                  <div className="sm:col-span-2">
                    <Select
                      label="Rate Per"
                      value={line.rate_unit}
                      onChange={(e) => updateLine(idx, { rate_unit: e.target.value as EggUnit })}
                    >
                      <option value="carton">Carton</option>
                      <option value="tray">Tray</option>
                      <option value="dozen">Dozen</option>
                      <option value="piece">Egg</option>
                    </Select>
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      label="Rate (PKR)"
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.purchase_rate}
                      onChange={(e) => updateLine(idx, { purchase_rate: e.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-1 flex items-center justify-between sm:justify-end gap-1 pb-1">
                    <span className="text-xs font-bold tabular-nums text-slate-900">
                      {formatPKR(calcLines[idx]?.lineTotal || 0)}
                    </span>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-red-500 hover:text-red-700 p-1"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Automatic Unit Cost & Financial Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1.5">
              <p className="font-semibold text-slate-800">Automatic Cost Analysis</p>
              <div className="flex justify-between">
                <span>Total Eggs Purchased:</span>
                <strong>{formatNumber(totalEggs)} Eggs ({(totalEggs / 30).toFixed(1)} Trays)</strong>
              </div>
              <div className="flex justify-between">
                <span>Landed Cost per Egg:</span>
                <strong>{formatPKR(avgCostPerEgg, { showDecimals: true })}</strong>
              </div>
              <div className="flex justify-between">
                <span>Landed Cost per Dozen (12):</span>
                <strong>{formatPKR(avgCostPerDozen, { showDecimals: true })}</strong>
              </div>
              <div className="flex justify-between">
                <span>Landed Cost per Tray (30):</span>
                <strong>{formatPKR(avgCostPerTray, { showDecimals: true })}</strong>
              </div>
              <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Vehicle #, batch notes..." />
            </div>

            <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-sm">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600">Subtotal:</span>
                <span className="font-semibold tabular-nums">{formatPKR(subtotal)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input label="Discount (PKR)" type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} />
                <Input label="Additional Expenses (Transport/Load)" type="number" min="0" value={extraExpenses} onChange={(e) => setExtraExpenses(e.target.value)} />
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2 font-bold text-slate-900">
                <span>Final Payable Amount:</span>
                <span className="tabular-nums">{formatPKR(finalAmount)}</span>
              </div>
              <div className="flex items-end gap-2">
                <Input
                  label="Amount Paid Now (PKR)"
                  type="number"
                  min="0"
                  step="0.01"
                  value={amountPaid}
                  onChange={(e) => setAmountPaid(e.target.value)}
                />
                <Button type="button" size="sm" variant="outline" onClick={() => setAmountPaid(String(finalAmount))}>
                  Full Cash
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setAmountPaid("0")}>
                  Credit
                </Button>
              </div>
              <div className="flex justify-between text-xs font-bold">
                <span className="text-slate-600">Remaining Credit Balance:</span>
                <span className={remaining > 0 ? "text-red-600 tabular-nums" : "text-emerald-700 tabular-nums"}>
                  {formatPKR(remaining)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="action" loading={saving}>
              Save Purchase &amp; Update Stock
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelPurchase}
        title={`Cancel Purchase ${cancelTarget?.invoice_number}?`}
        message="This will NOT permanently erase historical data. Instead, it marks the purchase cancelled and records automatic stock and supplier ledger reversal entries."
        confirmLabel="Cancel & Reverse Purchase"
        loading={cancelling}
        reasonInput={cancelReason}
        onReasonChange={setCancelReason}
      />
    </div>
  );
}

export default function PurchasesPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading purchases...</div>}>
      <PurchasesContent />
    </Suspense>
  );
}
