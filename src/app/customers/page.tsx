"use client";

import React, { useEffect, useState, useCallback, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Card,
  Button,
  Input,
  Textarea,
  Badge,
  Modal,
  ConfirmDialog,
  Pagination,
  PageHeader,
} from "@/components/ui";
import { formatPKR } from "@/lib/money";
import { formatDatePKT } from "@/lib/pkt";
import { Plus, Search, Store, Edit2, BookOpen, Power, AlertCircle } from "lucide-react";

interface CustomerRow {
  id: number;
  shop_name: string;
  owner_name: string;
  phone: string;
  address: string;
  area: string;
  city: string;
  opening_balance: number;
  credit_limit: number;
  notes: string;
  is_active: number;
  balance: number;
  total_sales: number;
  total_payments: number;
  last_payment_date: string | null;
  days_outstanding: number;
  is_overdue: boolean;
}

const emptyForm = {
  shop_name: "",
  owner_name: "",
  phone: "",
  address: "",
  area: "",
  city: "Lahore",
  opening_balance: "0",
  credit_limit: "50000",
  notes: "",
};

function CustomersContent() {
  const searchParams = useSearchParams();
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"active" | "inactive" | "all">("active");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [toggleTarget, setToggleTarget] = useState<CustomerRow | null>(null);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        search,
        status,
        page: String(page),
        limit: "25",
      });
      if (overdueOnly) qs.set("overdue", "1");
      const res = await fetch(`/api/customers?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const d = await res.json();
        setCustomers(d.customers);
        setTotalPages(d.totalPages);
        setTotal(d.total);
      }
    } finally {
      setLoading(false);
    }
  }, [search, status, overdueOnly, page]);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setEditing(null);
      setForm(emptyForm);
      setModalOpen(true);
    }
  }, [searchParams]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setError("");
    setModalOpen(true);
  };

  const openEdit = (c: CustomerRow) => {
    setEditing(c);
    setForm({
      shop_name: c.shop_name,
      owner_name: c.owner_name,
      phone: c.phone,
      address: c.address,
      area: c.area,
      city: c.city,
      opening_balance: String(c.opening_balance),
      credit_limit: String(c.credit_limit),
      notes: c.notes,
    });
    setError("");
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const url = editing ? `/api/customers/${editing.id}` : "/api/customers";
      const method = editing ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save shop");
      } else {
        setModalOpen(false);
        await loadCustomers();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async () => {
    if (!toggleTarget) return;
    await fetch(`/api/customers/${toggleTarget.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: toggleTarget.is_active === 0 }),
    });
    setToggleTarget(null);
    await loadCustomers();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Shops / Customers"
        subtitle="Manage retail shops, credit limits, and live ledger balances"
        actions={
          <Button variant="action" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add New Shop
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
              placeholder="Search by shop name, owner, phone, area..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1.5">
            {(["active", "inactive", "all"] as const).map((s) => (
              <button
                key={s}
                onClick={() => {
                  setStatus(s);
                  setPage(1);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium border capitalize cursor-pointer ${
                  status === s
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white text-slate-700 border-slate-300"
                }`}
              >
                {s}
              </button>
            ))}
            <button
              onClick={() => {
                setOverdueOnly(!overdueOnly);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium border cursor-pointer ${
                overdueOnly
                  ? "bg-red-600 text-white border-red-600"
                  : "bg-white text-red-700 border-red-200 hover:bg-red-50"
              }`}
            >
              <AlertCircle className="h-3.5 w-3.5" />
              Overdue Only
            </button>
          </div>
        </div>
      </Card>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Shop / Owner</th>
                <th className="px-4 py-3 text-left font-semibold">Contact &amp; Area</th>
                <th className="px-4 py-3 text-right font-semibold">Total Sales</th>
                <th className="px-4 py-3 text-right font-semibold">Total Paid</th>
                <th className="px-4 py-3 text-right font-semibold">Outstanding Balance</th>
                <th className="px-4 py-3 text-left font-semibold">Last Payment</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-400">
                    Loading shops...
                  </td>
                </tr>
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-400">
                    <Store className="h-8 w-8 mx-auto mb-2 opacity-30" />
                    No shops found. Click &ldquo;Add New Shop&rdquo; to create your first customer account.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/customers/${c.id}`}
                          className="font-semibold text-slate-900 hover:text-orange-600"
                        >
                          {c.shop_name}
                        </Link>
                        {c.is_active === 0 && <Badge variant="slate">Inactive</Badge>}
                        {c.is_overdue && <Badge variant="red">Overdue</Badge>}
                      </div>
                      <p className="text-xs text-slate-500">{c.owner_name || "—"}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <p className="font-medium text-slate-800">{c.phone || "—"}</p>
                      <p className="text-slate-500">
                        {[c.area, c.city].filter(Boolean).join(", ") || "—"}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-700">
                      {formatPKR(c.total_sales)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">
                      {formatPKR(c.total_payments)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <span
                        className={`font-bold ${
                          c.balance > 0 ? "text-red-600" : c.balance < 0 ? "text-emerald-700" : "text-slate-600"
                        }`}
                      >
                        {formatPKR(c.balance)}
                      </span>
                      {c.credit_limit > 0 && (
                        <p className="text-[11px] text-slate-400">Limit: {formatPKR(c.credit_limit)}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {c.last_payment_date ? formatDatePKT(c.last_payment_date) : "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Link
                          href={`/customers/${c.id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          Profile / Ledger
                        </Link>
                        <Button size="sm" variant="outline" onClick={() => openEdit(c)}>
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setToggleTarget(c)}
                          title={c.is_active ? "Deactivate shop" : "Reactivate shop"}
                        >
                          <Power className="h-3.5 w-3.5" />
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
        title={editing ? `Edit Shop: ${editing.shop_name}` : "Add New Retail Shop / Customer"}
        subtitle="Each shop maintains its own independent account and running financial ledger"
      >
        {error && (
          <div className="mb-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Shop Name"
              value={form.shop_name}
              onChange={(e) => setForm({ ...form, shop_name: e.target.value })}
              placeholder="e.g. Al Madina General Store"
              required
            />
            <Input
              label="Owner Name"
              value={form.owner_name}
              onChange={(e) => setForm({ ...form, owner_name: e.target.value })}
              placeholder="e.g. Muhammad Bilal"
            />
            <Input
              label="Contact Number"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="0300-1234567"
            />
            <Input
              label="Area / Market"
              value={form.area}
              onChange={(e) => setForm({ ...form, area: e.target.value })}
              placeholder="e.g. Johar Town"
            />
            <Input
              label="City"
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              placeholder="Lahore"
            />
            <Input
              label="Credit Limit (PKR)"
              type="number"
              min="0"
              step="100"
              value={form.credit_limit}
              onChange={(e) => setForm({ ...form, credit_limit: e.target.value })}
            />
            {!editing && (
              <Input
                label="Opening Balance (PKR)"
                type="number"
                step="0.01"
                value={form.opening_balance}
                onChange={(e) => setForm({ ...form, opening_balance: e.target.value })}
                placeholder="0"
              />
            )}
          </div>
          <Input
            label="Shop Address"
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            placeholder="Street / Plaza / Shop No."
          />
          <Textarea
            label="Notes"
            rows={2}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="Delivery instructions or payment terms..."
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="action" loading={saving}>
              {editing ? "Save Changes" : "Create Shop Account"}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        onClose={() => setToggleTarget(null)}
        onConfirm={handleToggleActive}
        title={toggleTarget?.is_active ? "Deactivate Shop?" : "Reactivate Shop?"}
        message={
          toggleTarget?.is_active
            ? `Deactivating "${toggleTarget.shop_name}" hides it from active billing while preserving all historical invoices and ledger entries.`
            : `Reactivate "${toggleTarget?.shop_name}" for active billing?`
        }
        confirmLabel={toggleTarget?.is_active ? "Deactivate" : "Reactivate"}
      />
    </div>
  );
}

export default function CustomersPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading shops...</div>}>
      <CustomersContent />
    </Suspense>
  );
}
