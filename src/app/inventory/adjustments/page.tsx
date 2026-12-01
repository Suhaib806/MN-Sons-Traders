"use client";

import React, { useEffect, useState, useCallback } from "react";
import { Card, CardHeader, Button, Input, Select, Textarea, Badge, PageHeader } from "@/components/ui";
import { formatPKR, formatNumber } from "@/lib/money";
import { formatDatePKT, todayPKT } from "@/lib/pkt";
import { combineToEggs } from "@/lib/units";
import { SlidersHorizontal } from "lucide-react";

interface CategoryOption {
  id: number;
  name: string;
  tray_eggs: number;
  carton_trays: number;
  current_stock_eggs: number;
  default_purchase_rate_tray: number;
}

interface AdjustmentRow {
  id: number;
  category_name: string;
  adjustment_date: string;
  adjustment_type: string;
  cartons: number;
  trays: number;
  dozens: number;
  pieces: number;
  quantity_eggs: number;
  total_cost: number;
  reason: string;
  notes: string;
}

export default function StockAdjustmentsPage() {
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [adjustments, setAdjustments] = useState<AdjustmentRow[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [adjType, setAdjType] = useState<"opening" | "add" | "subtract" | "damage">("opening");
  const [adjDate, setAdjDate] = useState(todayPKT());
  const [cartons, setCartons] = useState("0");
  const [trays, setTrays] = useState("0");
  const [dozens, setDozens] = useState("0");
  const [pieces, setPieces] = useState("0");
  const [costPerTray, setCostPerTray] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const loadData = useCallback(async () => {
    const [invRes, adjRes] = await Promise.all([
      fetch("/api/inventory", { cache: "no-store" }),
      fetch("/api/inventory/adjustments", { cache: "no-store" }),
    ]);
    if (invRes.ok) {
      const d = await invRes.json();
      setCategories(d.categories);
      if (!categoryId && d.categories.length > 0) {
        setCategoryId(String(d.categories[0].id));
        setCostPerTray(String(d.categories[0].default_purchase_rate_tray));
      }
    }
    if (adjRes.ok) {
      const d = await adjRes.json();
      setAdjustments(d.adjustments);
    }
  }, [categoryId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedCat = categories.find((c) => String(c.id) === categoryId);
  const previewEggs = selectedCat
    ? combineToEggs(
        {
          cartons: Number(cartons || 0),
          trays: Number(trays || 0),
          dozens: Number(dozens || 0),
          pieces: Number(pieces || 0),
        },
        { trayEggs: selectedCat.tray_eggs, cartonTrays: selectedCat.carton_trays }
      )
    : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/inventory/adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category_id: Number(categoryId),
          adjustment_date: adjDate,
          adjustment_type: adjType,
          cartons: Number(cartons || 0),
          trays: Number(trays || 0),
          dozens: Number(dozens || 0),
          pieces: Number(pieces || 0),
          cost_per_tray: costPerTray ? Number(costPerTray) : undefined,
          reason,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Adjustment failed");
      } else {
        setSuccess(`Stock adjusted successfully. Updated balance: ${formatNumber(data.new_stock_eggs)} eggs.`);
        setCartons("0");
        setTrays("0");
        setDozens("0");
        setPieces("0");
        setReason("");
        setNotes("");
        await loadData();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stock Adjustments & Opening Stock"
        subtitle="Record opening stock, manual inventory corrections, or broken/damaged stock write-offs"
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="p-5 lg:col-span-1">
          <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-orange-600" />
            New Stock Adjustment
          </h3>
          {error && <div className="mb-3 rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">{error}</div>}
          {success && <div className="mb-3 rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-700">{success}</div>}

          <form onSubmit={handleSubmit} className="space-y-3">
            <Select
              label="Egg Category"
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                const c = categories.find((x) => String(x.id) === e.target.value);
                if (c) setCostPerTray(String(c.default_purchase_rate_tray));
              }}
              required
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (Stock: {formatNumber(c.current_stock_eggs)} eggs)
                </option>
              ))}
            </Select>

            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Adjustment Type"
                value={adjType}
                onChange={(e) => setAdjType(e.target.value as "opening" | "add" | "subtract" | "damage")}
              >
                <option value="opening">Opening Stock (+)</option>
                <option value="add">Manual Stock Add (+)</option>
                <option value="subtract">Stock Deduction (-)</option>
                <option value="damage">Broken / Damaged (-)</option>
              </Select>
              <Input
                label="Date"
                type="date"
                value={adjDate}
                onChange={(e) => setAdjDate(e.target.value)}
                required
              />
            </div>

            <div className="grid grid-cols-4 gap-2">
              <Input label="Cartons" type="number" min="0" value={cartons} onChange={(e) => setCartons(e.target.value)} />
              <Input label="Trays" type="number" min="0" value={trays} onChange={(e) => setTrays(e.target.value)} />
              <Input label="Dozens" type="number" min="0" value={dozens} onChange={(e) => setDozens(e.target.value)} />
              <Input label="Eggs" type="number" min="0" value={pieces} onChange={(e) => setPieces(e.target.value)} />
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-xs flex justify-between">
              <span className="text-slate-600">Normalized Individual Eggs:</span>
              <strong className={adjType === "subtract" || adjType === "damage" ? "text-red-600" : "text-emerald-700"}>
                {adjType === "subtract" || adjType === "damage" ? "-" : "+"}
                {formatNumber(previewEggs)} Eggs
              </strong>
            </div>

            {(adjType === "opening" || adjType === "add") && (
              <Input
                label="Unit Cost per Tray (PKR - for valuation)"
                type="number"
                min="0"
                step="1"
                value={costPerTray}
                onChange={(e) => setCostPerTray(e.target.value)}
              />
            )}

            <Input
              label="Reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Opening godown count / Broken during transport"
              required
            />
            <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

            <Button type="submit" variant="action" className="w-full" loading={saving}>
              Save Stock Adjustment
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Stock Adjustment History" subtitle="Every manual stock change is permanently audited" />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Date</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Category</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Type</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Eggs</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Cost Impact</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {adjustments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                      No stock adjustments recorded yet.
                    </td>
                  </tr>
                ) : (
                  adjustments.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 text-xs">{formatDatePKT(a.adjustment_date)}</td>
                      <td className="px-4 py-2.5 text-xs font-medium">{a.category_name}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={a.quantity_eggs >= 0 ? "green" : "red"}>{a.adjustment_type}</Badge>
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right tabular-nums font-bold ${
                          a.quantity_eggs >= 0 ? "text-emerald-700" : "text-red-600"
                        }`}
                      >
                        {a.quantity_eggs >= 0 ? "+" : ""}
                        {formatNumber(a.quantity_eggs)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-xs">{formatPKR(a.total_cost)}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-700">{a.reason}</td>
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
