"use client";

import React, { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardHeader, Button, Input, Select, Badge, PageHeader } from "@/components/ui";
import { formatDateTimePKT } from "@/lib/pkt";
import { Save, Shield, Users, KeyRound, Database, Trash2, History } from "lucide-react";

const ALL_MODULES = [
  "dashboard",
  "sales",
  "customers",
  "customer_payments",
  "customer_ledgers",
  "purchases",
  "suppliers",
  "supplier_payments",
  "inventory",
  "stock_adjustments",
  "returns",
  "expenses",
  "reports",
  "settings",
];

interface UserRow {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: "admin" | "staff";
  permissions: string;
  is_active: number;
}

interface AuditRow {
  id: number;
  username: string;
  action: string;
  entity_type: string;
  entity_id: number | null;
  details: string;
  created_at: string;
}

export default function SettingsPage() {
  const { user, refresh: refreshAuth } = useAuth();
  const [tab, setTab] = useState<"business" | "users" | "security" | "audit">("business");

  // Business Settings form
  const [form, setForm] = useState({
    business_name: "",
    business_logo: "",
    business_address: "",
    phone: "",
    currency: "PKR",
    invoice_prefix: "INV",
    purchase_prefix: "PUR",
    next_invoice_number: 1001,
    next_purchase_number: 1001,
    default_tray_eggs: 30,
    default_carton_trays: 12,
    low_stock_threshold_eggs: 360,
    allow_negative_stock_override: false,
    payment_methods_text: "Cash, Bank Transfer, Easypaisa, JazzCash, Other",
    expense_categories_text: "Transportation, Loading / Unloading, Labour, Rent, Electricity, Fuel, Packaging, Other",
    date_format: "DD-MM-YYYY",
    language: "en" as "en" | "ur",
    receipt_footer: "Thank you for your business!",
  });

  const [hasDemo, setHasDemo] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  // Password form
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  // New user form
  const [newUser, setNewUser] = useState({
    username: "",
    email: "",
    full_name: "",
    password: "",
    role: "staff" as "admin" | "staff",
    permissions: ["dashboard", "sales", "customers", "customer_payments", "customer_ledgers", "inventory"],
  });

  const loadSettings = useCallback(async () => {
    const [sRes, uRes] = await Promise.all([
      fetch("/api/settings", { cache: "no-store" }),
      fetch("/api/users", { cache: "no-store" }),
    ]);
    if (sRes.ok) {
      const d = await sRes.json();
      const s = d.settings;
      let payMethods: string[] = [];
      let expCats: string[] = [];
      try {
        payMethods = JSON.parse(s.payment_methods || "[]");
        expCats = JSON.parse(s.expense_categories || "[]");
      } catch {
        // ignore
      }
      setForm({
        business_name: s.business_name,
        business_logo: s.business_logo || "",
        business_address: s.business_address || "",
        phone: s.phone || "",
        currency: s.currency || "PKR",
        invoice_prefix: s.invoice_prefix || "INV",
        purchase_prefix: s.purchase_prefix || "PUR",
        next_invoice_number: s.next_invoice_number || 1001,
        next_purchase_number: s.next_purchase_number || 1001,
        default_tray_eggs: s.default_tray_eggs || 30,
        default_carton_trays: s.default_carton_trays || 12,
        low_stock_threshold_eggs: s.low_stock_threshold_eggs || 360,
        allow_negative_stock_override: Boolean(s.allow_negative_stock_override),
        payment_methods_text: payMethods.join(", "),
        expense_categories_text: expCats.join(", "),
        date_format: s.date_format || "DD-MM-YYYY",
        language: s.language === "ur" ? "ur" : "en",
        receipt_footer: s.receipt_footer || "Thank you for your business!",
      });
      setHasDemo(Boolean(d.hasDemoData));
      setAuditLogs(d.auditLogs || []);
    }
    if (uRes.ok) {
      const ud = await uRes.json();
      setUsers(ud.users || []);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500 * 1024) {
      setErr("Logo image must be smaller than 500 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm((prev) => ({ ...prev, business_logo: String(reader.result || "") }));
    };
    reader.readAsDataURL(file);
  };

  const saveBusinessSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg("");
    setErr("");
    try {
      const payment_methods = form.payment_methods_text
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const expense_categories = form.expense_categories_text
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          payment_methods,
          expense_categories,
        }),
      });
      const d = await res.json();
      if (!res.ok) setErr(d.error || "Failed to update settings");
      else {
        setMsg("Business settings saved successfully.");
        await refreshAuth();
        await loadSettings();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    const res = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || "Password update failed");
    else {
      setMsg("Password changed successfully!");
      setCurrentPassword("");
      setNewPassword("");
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg("");
    setErr("");
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newUser),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || "Failed to create user");
    else {
      setMsg(`Account "${newUser.username}" created.`);
      setNewUser({
        username: "",
        email: "",
        full_name: "",
        password: "",
        role: "staff",
        permissions: ["dashboard", "sales", "customers", "customer_payments", "customer_ledgers", "inventory"],
      });
      await loadSettings();
    }
  };

  const handleDemoAction = async (action: "seed" | "clear") => {
    if (action === "clear" && !window.confirm("Remove all sample demo data permanently?")) return;
    const res = await fetch("/api/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const d = await res.json();
    if (res.ok) {
      setMsg(d.message);
      await refreshAuth();
      await loadSettings();
    } else {
      setErr(d.error || "Action failed");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Business Settings & Security"
        subtitle="Configure company details, invoice branding, carton sizes, staff permissions, demo data, and audit logs"
      />

      {msg && <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-medium text-emerald-700">{msg}</div>}
      {err && <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-2.5 text-xs font-medium text-red-700">{err}</div>}

      <div className="flex flex-wrap gap-2">
        {(
          [
            ["business", "Business & Invoice Settings"],
            ["users", "Staff Accounts & Roles"],
            ["security", "Change Password & Demo Data"],
            ["audit", "System Audit Logs"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => { setTab(k); setMsg(""); setErr(""); }}
            className={`rounded-lg px-4 py-2 text-xs font-semibold border cursor-pointer ${
              tab === k ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-700 border-slate-300"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "business" && (
        <Card className="p-6">
          <form onSubmit={saveBusinessSettings} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Input label="Business Name" value={form.business_name} onChange={(e) => setForm({ ...form, business_name: e.target.value })} required />
              <Input label="Business Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              <Input label="Business Address" value={form.business_address} onChange={(e) => setForm({ ...form, business_address: e.target.value })} />
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Business Logo (Appears on Invoices)</label>
                <div className="flex items-center gap-3">
                  {form.business_logo && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={form.business_logo} alt="Logo preview" className="h-10 w-10 rounded-lg border object-contain" />
                  )}
                  <input type="file" accept="image/*" onChange={handleLogoUpload} className="text-xs" />
                  {form.business_logo && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setForm({ ...form, business_logo: "" })}>Remove</Button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 border-t border-slate-100 pt-4">
              <Input label="Invoice Prefix" value={form.invoice_prefix} onChange={(e) => setForm({ ...form, invoice_prefix: e.target.value })} />
              <Input label="Next Invoice #" type="number" min="1" value={form.next_invoice_number} onChange={(e) => setForm({ ...form, next_invoice_number: Number(e.target.value) })} />
              <Input label="Purchase Prefix" value={form.purchase_prefix} onChange={(e) => setForm({ ...form, purchase_prefix: e.target.value })} />
              <Input label="Next Purchase #" type="number" min="1" value={form.next_purchase_number} onChange={(e) => setForm({ ...form, next_purchase_number: Number(e.target.value) })} />

              <Input label="Default Eggs / Tray" type="number" min="1" value={form.default_tray_eggs} onChange={(e) => setForm({ ...form, default_tray_eggs: Number(e.target.value) })} />
              <Input label="Default Trays / Carton" type="number" min="1" value={form.default_carton_trays} onChange={(e) => setForm({ ...form, default_carton_trays: Number(e.target.value) })} />
              <Input label="Default Low-Stock Alert (Eggs)" type="number" min="0" value={form.low_stock_threshold_eggs} onChange={(e) => setForm({ ...form, low_stock_threshold_eggs: Number(e.target.value) })} />
              <Select label="Interface Language" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value as "en" | "ur" })}>
                <option value="en">English (Default)</option>
                <option value="ur">Urdu / اردو (RTL Ready)</option>
              </Select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-slate-100 pt-4">
              <Input
                label="Payment Methods (comma separated)"
                value={form.payment_methods_text}
                onChange={(e) => setForm({ ...form, payment_methods_text: e.target.value })}
              />
              <Input
                label="Expense Categories (comma separated)"
                value={form.expense_categories_text}
                onChange={(e) => setForm({ ...form, expense_categories_text: e.target.value })}
              />
              <Input
                label="Invoice Footer Text"
                value={form.receipt_footer}
                onChange={(e) => setForm({ ...form, receipt_footer: e.target.value })}
              />
              <div className="flex items-center pt-4">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.allow_negative_stock_override}
                    onChange={(e) => setForm({ ...form, allow_negative_stock_override: e.target.checked })}
                  />
                  <span>Allow authorized override to sell when stock is insufficient</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <Button type="submit" variant="action" loading={saving}>
                <Save className="h-4 w-4" /> Save Business Settings
              </Button>
            </div>
          </form>
        </Card>
      )}

      {tab === "users" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card className="p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
              <Users className="h-4 w-4 text-orange-600" /> Create Staff / Admin User
            </h3>
            <form onSubmit={handleCreateUser} className="space-y-3">
              <Input label="Full Name" value={newUser.full_name} onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })} required />
              <Input label="Username" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} required />
              <Input label="Email" type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} required />
              <Input label="Password" type="password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} required />
              <Select label="Role" value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value as "admin" | "staff" })}>
                <option value="staff">Staff (Restricted Permissions)</option>
                <option value="admin">Admin (Full Access)</option>
              </Select>

              {newUser.role === "staff" && (
                <div>
                  <p className="text-xs font-medium text-slate-700 mb-1.5">Allowed Modules</p>
                  <div className="grid grid-cols-2 gap-1.5 text-xs">
                    {ALL_MODULES.map((m) => (
                      <label key={m} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newUser.permissions.includes(m)}
                          onChange={(e) => {
                            setNewUser((prev) => ({
                              ...prev,
                              permissions: e.target.checked
                                ? [...prev.permissions, m]
                                : prev.permissions.filter((x) => x !== m),
                            }));
                          }}
                        />
                        <span className="capitalize">{m.replace(/_/g, " ")}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <Button type="submit" variant="action" className="w-full">Create Account</Button>
            </form>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader title="System User Accounts" />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 text-left">User</th>
                    <th className="px-4 py-2.5 text-left">Role</th>
                    <th className="px-4 py-2.5 text-left">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-xs">{u.full_name}</p>
                        <p className="text-[11px] text-slate-500">{u.username} • {u.email}</p>
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant={u.role === "admin" ? "orange" : "blue"}>{u.role}</Badge>
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant={u.is_active ? "green" : "slate"}>{u.is_active ? "Active" : "Disabled"}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {u.id !== user?.id && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await fetch("/api/users", {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ id: u.id, is_active: u.is_active === 0 }),
                              });
                              await loadSettings();
                            }}
                          >
                            {u.is_active ? "Disable" : "Enable"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {tab === "security" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card className="p-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-orange-600" /> Change Your Password
            </h3>
            <form onSubmit={handleChangePassword} className="space-y-3">
              <Input label="Current Password" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
              <Input label="New Password (min 6 chars)" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
              <Button type="submit" variant="primary">Update Password</Button>
            </form>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Shield className="h-4 w-4 text-emerald-600" /> Sample Demo Data Management
            </h3>
            <p className="text-xs text-slate-600">
              Load realistic Pakistani egg distribution sample data to test reports, invoices, and ledgers — and cleanly remove all demo records before starting real daily operations.
            </p>
            <div className="flex gap-2 pt-2">
              {!hasDemo ? (
                <Button variant="primary" onClick={() => handleDemoAction("seed")}>
                  <Database className="h-4 w-4" /> Load Sample Demo Data
                </Button>
              ) : (
                <Button variant="danger" onClick={() => handleDemoAction("clear")}>
                  <Trash2 className="h-4 w-4" /> Remove All Demo Data
                </Button>
              )}
            </div>
          </Card>
        </div>
      )}

      {tab === "audit" && (
        <Card>
          <CardHeader title="Recent System Audit Trail" subtitle="Every important financial, stock, and security action is permanently logged" />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 text-left">Timestamp (PKT)</th>
                  <th className="px-4 py-2.5 text-left">User</th>
                  <th className="px-4 py-2.5 text-left">Action</th>
                  <th className="px-4 py-2.5 text-left">Entity</th>
                  <th className="px-4 py-2.5 text-left">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 text-xs whitespace-nowrap">{formatDateTimePKT(a.created_at)}</td>
                    <td className="px-4 py-2 text-xs font-semibold">{a.username}</td>
                    <td className="px-4 py-2"><Badge variant="slate">{a.action}</Badge></td>
                    <td className="px-4 py-2 text-xs text-slate-600">{a.entity_type} {a.entity_id ? `#${a.entity_id}` : ""}</td>
                    <td className="px-4 py-2 text-[11px] font-mono text-slate-500 max-w-md truncate">{a.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
