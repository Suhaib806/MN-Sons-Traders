"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  Card,
  CardHeader,
  Button,
  Input,
  Badge,
  Modal,
  PageHeader,
} from "@/components/ui";
import { formatPKR, formatNumber } from "@/lib/money";
import { formatDatePKT } from "@/lib/pkt";
import { formatEggBreakdown } from "@/lib/units";
import { Plus, Edit2, SlidersHorizontal, AlertTriangle, ShoppingCart } from "lucide-react";

interface CategoryStock {
  id: number;
  name: string;
  urdu_name: string;
  description: string;
  tray_eggs: number;
  carton_trays: number;
  eggs_per_carton: number;
  default_purchase_rate_tray: number;
  default_selling_rate_tray: number;
  low_stock_threshold_eggs: number;
  current_stock_eggs: number;
  avg_cost_per_egg: number;
  is_active: number;
  valuation: number;
  is_low_stock: boolean;
  breakdown: {
    cartons: number;
    trays: number;
    dozens: number;
    pieces: number;
    totalTraysDecimal: number;
    totalCartonsDecimal: number;
  };
}

interface MovementRow {
  id: number;
  category_id: number;
  category_name: string;
  tray_eggs: number;
  carton_trays: number;
  movement_date: string;
  movement_type: string;
  quantity_eggs: number;
  balance_after_eggs: number;
  unit_cost_per_egg: number;
  reference_number: string;
  notes: string;
}

const emptyCat = {
  id: 0,
  name: "",
  urdu_name: "",
  description: "",
  tray_eggs: "30",
  carton_trays: "12",
  default_purchase_rate_tray: "650",
  default_selling_rate_tray: "720",
  low_stock_threshold_eggs: "360",
  is_active: true,
};

export default function InventoryPage() {
  const [categories, setCategories] = useState<CategoryStock[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [summary, setSummary] = useState({ totalEggs: 0, totalValuation: 0, lowStockCount: 0 });
  const [filterCat, setFilterCat] = useState("");
  const [filterType, setFilterType] = useState("");
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(emptyCat);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadInventory = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (filterCat) qs.set("category_id", filterCat);
      if (filterType) qs.set("type", filterType);
      const res = await fetch(`/api/inventory?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setCategories(d.categories);
        setMovements(d.movements);
        setSummary(d.summary);
      }
    } finally {
      setLoading(false);
    }
  }, [filterCat, filterType]);

  useEffect(() => {
    loadInventory();
  }, [loadInventory]);

  const openAdd = () => {
    setForm(emptyCat);
    setError("");
    setModalOpen(true);
  };

  const openEdit = (c: CategoryStock) => {
    setForm({
      id: c.id,
      name: c.name,
      urdu_name: c.urdu_name || "",
      description: c.description || "",
      tray_eggs: String(c.tray_eggs),
      carton_trays: String(c.carton_trays),
      default_purchase_rate_tray: String(c.default_purchase_rate_tray),
      default_selling_rate_tray: String(c.default_selling_rate_tray),
      low_stock_threshold_eggs: String(c.low_stock_threshold_eggs),
      is_active: c.is_active === 1,
    });
    setError("");
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const isEdit = form.id > 0;
      const res = await fetch("/api/inventory", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          id: isEdit ? form.id : undefined,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || "Failed to save category");
      } else {
        setModalOpen(false);
        await loadInventory();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Inventory / Egg Stock Management"
        subtitle="All stock is maintained internally in individual eggs with automatic Carton / Tray / Dozen conversion"
        actions={
          <>
            <Link href="/inventory/adjustments">
              <Button variant="outline" size="sm">
                <SlidersHorizontal className="h-4 w-4" /> Stock Adjustment / Opening Stock
              </Button>
            </Link>
            <Link href="/purchases?new=1">
              <Button variant="primary" size="sm">
                <ShoppingCart className="h-4 w-4" /> Record Purchase
              </Button>
            </Link>
            <Button variant="action" size="sm" onClick={openAdd}>
              <Plus className="h-4 w-4" /> Add Egg Category
            </Button>
          </>
        }
      />

      {/* Top Stock KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4 border-l-4 border-l-blue-600">
          <p className="text-xs text-slate-500">Total Available Eggs</p>
          <p className="text-2xl font-bold tabular-nums text-slate-900 mt-1">
            {formatNumber(summary.totalEggs)} Eggs
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            ≈ {(summary.totalEggs / 30).toFixed(1)} Trays • {(summary.totalEggs / 360).toFixed(2)} Cartons
          </p>
        </Card>
        <Card className="p-4 border-l-4 border-l-emerald-600">
          <p className="text-xs text-slate-500">Total Inventory Valuation (Weighted Avg Cost)</p>
          <p className="text-2xl font-bold tabular-nums text-emerald-700 mt-1">
            {formatPKR(summary.totalValuation)}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Live value of stock on hand</p>
        </Card>
        <Card className="p-4 border-l-4 border-l-red-500">
          <p className="text-xs text-slate-500">Low-Stock Categories</p>
          <p className="text-2xl font-bold tabular-nums text-red-600 mt-1">
            {summary.lowStockCount}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Categories at or below reorder threshold</p>
        </Card>
      </div>

      {/* Category-Wise Stock Table */}
      <Card>
        <CardHeader
          title="Live Stock by Egg Category"
          subtitle="Click edit on any category to customize Carton trays, Tray size, selling rates, or low-stock alert level"
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Egg Category</th>
                <th className="px-4 py-3 text-left font-semibold">Pack Config</th>
                <th className="px-4 py-3 text-right font-semibold">Cartons</th>
                <th className="px-4 py-3 text-right font-semibold">Trays</th>
                <th className="px-4 py-3 text-right font-semibold">Doz / Pcs</th>
                <th className="px-4 py-3 text-right font-semibold">Total Eggs</th>
                <th className="px-4 py-3 text-right font-semibold">Avg Cost / Tray</th>
                <th className="px-4 py-3 text-right font-semibold">Sell Rate / Tray</th>
                <th className="px-4 py-3 text-right font-semibold">Valuation</th>
                <th className="px-4 py-3 text-right font-semibold">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-xs text-slate-400">
                    Loading inventory...
                  </td>
                </tr>
              ) : (
                categories.map((c) => (
                  <tr key={c.id} className={`hover:bg-slate-50 ${c.is_low_stock ? "bg-red-50/40" : ""}`}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">{c.name}</span>
                        {c.is_low_stock && (
                          <Badge variant="red">
                            <AlertTriangle className="h-3 w-3 mr-1" /> Low Stock
                          </Badge>
                        )}
                        {!c.is_active && <Badge variant="slate">Inactive</Badge>}
                      </div>
                      {c.urdu_name && <p className="text-xs text-slate-500">{c.urdu_name}</p>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      1 Ctn = {c.carton_trays}T ({c.eggs_per_carton})
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-800">
                      {c.breakdown.cartons}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-700">
                      {c.breakdown.trays}
                      <span className="block text-[10px] text-slate-400">({c.breakdown.totalTraysDecimal}T tot)</span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-xs text-slate-600">
                      {c.breakdown.dozens} Dz, {c.breakdown.pieces} Pcs
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-bold text-slate-900">
                      {formatNumber(c.current_stock_eggs)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-xs text-slate-700">
                      {formatPKR(c.avg_cost_per_egg * c.tray_eggs)}
                      <span className="block text-[10px] text-slate-400">
                        {formatPKR(c.avg_cost_per_egg, { showDecimals: true })}/egg
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-xs font-medium text-emerald-700">
                      {formatPKR(c.default_selling_rate_tray)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900">
                      {formatPKR(c.valuation)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="outline" onClick={() => openEdit(c)}>
                        <Edit2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Stock Movement History */}
      <Card>
        <CardHeader
          title="Stock Movement History"
          subtitle="Complete audit trail of every stock increase and deduction"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filterCat}
                onChange={(e) => setFilterCat(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All Movement Types</option>
                <option value="purchase">Purchase</option>
                <option value="sale">Sale</option>
                <option value="opening">Opening Stock</option>
                <option value="damage">Damaged / Broken</option>
                <option value="return_customer_saleable">Customer Return</option>
                <option value="adjustment_in">Adjustment (+)</option>
                <option value="adjustment_out">Adjustment (-)</option>
              </select>
            </div>
          }
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                <th className="px-4 py-2.5 text-left font-semibold">Category</th>
                <th className="px-4 py-2.5 text-left font-semibold">Type</th>
                <th className="px-4 py-2.5 text-left font-semibold">Reference</th>
                <th className="px-4 py-2.5 text-right font-semibold">Qty Change (Eggs)</th>
                <th className="px-4 py-2.5 text-right font-semibold">Balance After</th>
                <th className="px-4 py-2.5 text-left font-semibold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movements.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-400">
                    No stock movements recorded yet.
                  </td>
                </tr>
              ) : (
                movements.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap">{formatDatePKT(m.movement_date)}</td>
                    <td className="px-4 py-2.5 text-xs font-medium text-slate-900">{m.category_name}</td>
                    <td className="px-4 py-2.5">
                      <Badge variant={m.quantity_eggs >= 0 ? "green" : "orange"}>
                        {m.movement_type.replace(/_/g, " ")}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{m.reference_number || "—"}</td>
                    <td
                      className={`px-4 py-2.5 text-right tabular-nums font-bold ${
                        m.quantity_eggs >= 0 ? "text-emerald-700" : "text-red-600"
                      }`}
                    >
                      {m.quantity_eggs >= 0 ? "+" : ""}
                      {formatNumber(m.quantity_eggs)}
                      <span className="block text-[10px] font-normal text-slate-400">
                        {formatEggBreakdown(m.quantity_eggs, { trayEggs: m.tray_eggs, cartonTrays: m.carton_trays })}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-xs font-semibold">
                      {formatNumber(m.balance_after_eggs)} eggs
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600 max-w-xs truncate">{m.notes || "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Add / Edit Egg Category Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? `Edit Category: ${form.name}` : "Add New Egg Category"}
        subtitle="Configure pack sizes (Carton = Trays × Eggs), default rates, and low-stock alert threshold"
      >
        {error && (
          <div className="mb-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Category Name (English)"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Organic Brown Eggs"
              required
            />
            <Input
              label="Category Name (Urdu - Optional)"
              value={form.urdu_name}
              onChange={(e) => setForm({ ...form, urdu_name: e.target.value })}
              placeholder="براؤن انڈے"
            />
            <Input
              label="Eggs per Tray"
              type="number"
              min="1"
              value={form.tray_eggs}
              onChange={(e) => setForm({ ...form, tray_eggs: e.target.value })}
              required
            />
            <Input
              label="Trays per Carton"
              type="number"
              min="1"
              value={form.carton_trays}
              onChange={(e) => setForm({ ...form, carton_trays: e.target.value })}
              required
            />
            <Input
              label="Default Purchase Rate / Tray (PKR)"
              type="number"
              min="0"
              step="1"
              value={form.default_purchase_rate_tray}
              onChange={(e) => setForm({ ...form, default_purchase_rate_tray: e.target.value })}
            />
            <Input
              label="Default Selling Rate / Tray (PKR)"
              type="number"
              min="0"
              step="1"
              value={form.default_selling_rate_tray}
              onChange={(e) => setForm({ ...form, default_selling_rate_tray: e.target.value })}
            />
            <Input
              label="Low Stock Alert Threshold (Eggs)"
              type="number"
              min="0"
              value={form.low_stock_threshold_eggs}
              onChange={(e) => setForm({ ...form, low_stock_threshold_eggs: e.target.value })}
            />
          </div>
          <p className="text-xs text-slate-500 bg-slate-50 rounded-lg p-2.5 border border-slate-200">
            Pack Calculation: 1 Carton ={" "}
            <strong>{Number(form.carton_trays || 0)} Trays</strong> ={" "}
            <strong>{Number(form.carton_trays || 0) * Number(form.tray_eggs || 0)} Eggs</strong>
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="action" loading={saving}>
              {form.id ? "Update Category" : "Create Category"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
