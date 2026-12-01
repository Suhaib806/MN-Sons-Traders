"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  Card,
  Button,
  Input,
  Textarea,
  Badge,
  Modal,
  Pagination,
  PageHeader,
} from "@/components/ui";
import { formatPKR } from "@/lib/money";
import { Plus, Search, Truck, Edit2, BookOpen } from "lucide-react";

interface SupplierRow {
  id: number;
  name: string;
  business_name: string;
  phone: string;
  address: string;
  city: string;
  opening_balance: number;
  notes: string;
  is_active: number;
  balance: number;
  total_purchases: number;
  total_payments: number;
}

const emptyForm = {
  name: "",
  business_name: "",
  phone: "",
  address: "",
  city: "Lahore",
  opening_balance: "0",
  notes: "",
};

export default function SuppliersPage() {
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ search, page: String(page), limit: "25", status: "all" });
      const res = await fetch(`/api/suppliers?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setSuppliers(d.suppliers);
        setTotalPages(d.totalPages);
        setTotal(d.total);
      }
    } finally {
      setLoading(false);
    }
  }, [search, page]);

  useEffect(() => {
    loadSuppliers();
  }, [loadSuppliers]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setError("");
    setModalOpen(true);
  };

  const openEdit = (s: SupplierRow) => {
    setEditing(s);
    setForm({
      name: s.name,
      business_name: s.business_name,
      phone: s.phone,
      address: s.address,
      city: s.city,
      opening_balance: String(s.opening_balance),
      notes: s.notes,
    });
    setError("");
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const url = editing ? `/api/suppliers/${editing.id}` : "/api/suppliers";
      const method = editing ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save supplier");
      } else {
        setModalOpen(false);
        await loadSuppliers();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Suppliers & Poultry Farms"
        subtitle="Track egg farm suppliers, purchase history, payments, and payable ledgers"
        actions={
          <Button variant="action" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Supplier
          </Button>
        }
      />

      <Card className="p-4">
        <div className="relative max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search supplier name, farm, phone, city..."
            className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
          />
        </div>
      </Card>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Supplier / Business</th>
                <th className="px-4 py-3 text-left font-semibold">Phone &amp; City</th>
                <th className="px-4 py-3 text-right font-semibold">Total Purchases</th>
                <th className="px-4 py-3 text-right font-semibold">Payments Made</th>
                <th className="px-4 py-3 text-right font-semibold">Payable Balance</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-400">
                    Loading suppliers...
                  </td>
                </tr>
              ) : suppliers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">
                    <Truck className="h-8 w-8 mx-auto mb-2 opacity-30" />
                    No suppliers added yet.
                  </td>
                </tr>
              ) : (
                suppliers.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link href={`/suppliers/${s.id}`} className="font-semibold text-slate-900 hover:text-orange-600">
                        {s.name}
                      </Link>
                      {s.is_active === 0 && <Badge variant="slate" className="ml-2">Inactive</Badge>}
                      <p className="text-xs text-slate-500">{s.business_name || "—"}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <p className="font-medium text-slate-800">{s.phone || "—"}</p>
                      <p className="text-slate-500">{s.city || "—"}</p>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-800">
                      {formatPKR(s.total_purchases)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">
                      {formatPKR(s.total_payments)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-bold text-red-600">
                      {formatPKR(s.balance)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Link
                          href={`/suppliers/${s.id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          Ledger
                        </Link>
                        <Button size="sm" variant="outline" onClick={() => openEdit(s)}>
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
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

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Supplier: ${editing.name}` : "Add New Supplier"}
      >
        {error && (
          <div className="mb-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Supplier Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Haji Muhammad Akram"
              required
            />
            <Input
              label="Business / Farm Name"
              value={form.business_name}
              onChange={(e) => setForm({ ...form, business_name: e.target.value })}
              placeholder="e.g. Punjab Poultry Farms"
            />
            <Input
              label="Phone Number"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="0300-4455667"
            />
            <Input
              label="City"
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              placeholder="Lahore"
            />
            {!editing && (
              <Input
                label="Opening Payable Balance (PKR)"
                type="number"
                step="0.01"
                value={form.opening_balance}
                onChange={(e) => setForm({ ...form, opening_balance: e.target.value })}
              />
            )}
          </div>
          <Input
            label="Address"
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            placeholder="Farm / Mandi address"
          />
          <Textarea
            label="Notes"
            rows={2}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="action" loading={saving}>
              {editing ? "Save Changes" : "Add Supplier"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
