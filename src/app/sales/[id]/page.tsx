"use client";

import React, { useEffect, useState, useCallback, Suspense } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Button, Badge, ConfirmDialog } from "@/components/ui";
import { formatPKR } from "@/lib/money";
import { formatDateTimePKT, formatDatePKT } from "@/lib/pkt";
import { unitLabel, type EggUnit } from "@/lib/units";
import { exportInvoiceToPDF } from "@/lib/export";
import {
  ArrowLeft,
  Printer,
  FileDown,
  MessageCircle,
  Edit2,
  Copy,
  XCircle,
  Receipt,
  FileText,
} from "lucide-react";

interface InvoiceData {
  sale: {
    id: number;
    invoice_number: string;
    sale_date: string;
    sale_time: string;
    customer_id: number;
    shop_name: string;
    owner_name: string;
    customer_phone: string;
    customer_address: string;
    customer_area: string;
    customer_city: string;
    total_eggs: number;
    subtotal: number;
    discount: number;
    grand_total: number;
    previous_balance: number;
    total_payable: number;
    amount_received: number;
    remaining_balance: number;
    payment_method: string;
    payment_status: string;
    status: string;
    notes: string;
  };
  items: Array<{
    id: number;
    category_name: string;
    quantity: number;
    unit: EggUnit;
    total_eggs: number;
    rate_per_unit: number;
    line_total: number;
  }>;
  settings: {
    business_name: string;
    business_logo: string;
    business_address: string;
    phone: string;
    receipt_footer: string;
  };
}

function InvoiceDetailContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = String(params.id);
  const autoPrint = searchParams.get("print") === "1";

  const [data, setData] = useState<InvoiceData | null>(null);
  const [printMode, setPrintMode] = useState<"a4" | "thermal">("a4");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/sales/${id}`, { cache: "no-store" });
    if (res.ok) setData(await res.json());
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (autoPrint && data) {
      const timer = setTimeout(() => window.print(), 400);
      return () => clearTimeout(timer);
    }
  }, [autoPrint, data]);

  if (!data) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading invoice...</div>;
  }

  const { sale, items, settings } = data;

  const handleDownloadPDF = () => {
    exportInvoiceToPDF({
      business: settings,
      invoice: {
        ...sale,
        items,
      },
    });
  };

  const handleWhatsAppShare = () => {
    const cleanPhone = (sale.customer_phone || "").replace(/[^0-9]/g, "");
    const pkPhone = cleanPhone.startsWith("0") ? `92${cleanPhone.slice(1)}` : cleanPhone;
    const itemLines = items
      .map(
        (it) =>
          `• ${it.category_name}: ${it.quantity} ${unitLabel(it.unit, it.quantity)} @ ${formatPKR(it.rate_per_unit)} = ${formatPKR(it.line_total)}`
      )
      .join("\n");

    const message = [
      `*${settings.business_name}*`,
      `Invoice #: ${sale.invoice_number}`,
      `Date: ${formatDatePKT(sale.sale_date)}`,
      `Shop: ${sale.shop_name}`,
      `----------------`,
      itemLines,
      `----------------`,
      `Subtotal: ${formatPKR(sale.subtotal)}`,
      sale.discount > 0 ? `Discount: -${formatPKR(sale.discount)}` : null,
      `*Invoice Total: ${formatPKR(sale.grand_total)}*`,
      `Previous Balance: ${formatPKR(sale.previous_balance)}`,
      `Total Payable: ${formatPKR(sale.total_payable)}`,
      `Received (${sale.payment_method}): ${formatPKR(sale.amount_received)}`,
      `*Remaining Balance: ${formatPKR(sale.remaining_balance)}*`,
      ``,
      settings.receipt_footer || "Thank you for your business!",
    ]
      .filter(Boolean)
      .join("\n");

    const url = pkPhone
      ? `https://wa.me/${pkPhone}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(url, "_blank");
  };

  const handleCancel = async () => {
    setCancelling(true);
    try {
      const res = await fetch(`/api/sales/${sale.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason || "Cancelled by user" }),
      });
      if (res.ok) {
        setCancelOpen(false);
        await load();
      }
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Action Bar (Hidden when printing) */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3">
          <Link href="/sales" className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-orange-600">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Sales
          </Link>
          <span className="text-slate-300">|</span>
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
            <button
              onClick={() => setPrintMode("a4")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                printMode === "a4" ? "bg-slate-900 text-white" : "text-slate-600"
              }`}
            >
              <FileText className="h-3.5 w-3.5" /> A4 Invoice
            </button>
            <button
              onClick={() => setPrintMode("thermal")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                printMode === "thermal" ? "bg-slate-900 text-white" : "text-slate-600"
              }`}
            >
              <Receipt className="h-3.5 w-3.5" /> 80mm Thermal
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="action" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" /> Print Invoice
          </Button>
          <Button variant="primary" size="sm" onClick={handleDownloadPDF}>
            <FileDown className="h-3.5 w-3.5" /> Download PDF
          </Button>
          <Button variant="success" size="sm" onClick={handleWhatsAppShare}>
            <MessageCircle className="h-3.5 w-3.5" /> Share WhatsApp
          </Button>
          <Link href={`/sales/new?duplicate=${sale.id}`}>
            <Button variant="outline" size="sm">
              <Copy className="h-3.5 w-3.5" /> Duplicate
            </Button>
          </Link>
          {sale.status === "active" && (
            <>
              <Link href={`/sales/new?edit=${sale.id}`}>
                <Button variant="outline" size="sm">
                  <Edit2 className="h-3.5 w-3.5" /> Edit
                </Button>
              </Link>
              <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>
                <XCircle className="h-3.5 w-3.5" /> Cancel
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Printable Invoice Container */}
      <div
        className={`mx-auto bg-white border border-slate-200 rounded-xl shadow-xs print-container text-black ${
          printMode === "thermal" ? "max-w-[330px] p-4 thermal-print font-mono text-xs" : "max-w-3xl p-8"
        }`}
      >
        {sale.status === "cancelled" && (
          <div className="mb-4 rounded-lg border-2 border-red-600 bg-red-50 p-2 text-center font-bold text-red-700 uppercase">
            CANCELLED / REVERSED INVOICE
          </div>
        )}

        {printMode === "a4" ? (
          /* ================= A4 PROFESSIONAL INVOICE ================= */
          <div className="space-y-6">
            <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
              <div className="flex items-start gap-3">
                {settings.business_logo && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={settings.business_logo} alt="Business Logo" className="h-14 w-14 object-contain" />
                )}
                <div>
                  <h1 className="text-xl font-extrabold tracking-tight text-slate-900 uppercase">
                    {settings.business_name}
                  </h1>
                  <p className="text-xs text-slate-700 mt-0.5">{settings.business_address}</p>
                  <p className="text-xs text-slate-700 font-medium">Tel: {settings.phone}</p>
                </div>
              </div>
              <div className="text-right">
                <h2 className="text-lg font-extrabold tracking-wide text-slate-900">SALES INVOICE</h2>
                <p className="text-sm font-mono font-bold mt-1">{sale.invoice_number}</p>
                <p className="text-xs text-slate-700 mt-0.5">
                  {formatDateTimePKT(sale.sale_date, sale.sale_time)}
                </p>
                <div className="mt-1.5">
                  <Badge
                    variant={
                      sale.payment_status === "paid"
                        ? "green"
                        : sale.payment_status === "partial"
                          ? "orange"
                          : "red"
                    }
                  >
                    {sale.payment_status.toUpperCase()}
                  </Badge>
                </div>
              </div>
            </div>

            <div className="flex justify-between items-start bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs">
              <div>
                <p className="text-[10px] uppercase font-bold text-slate-500">Bill To (Shop / Customer)</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5">{sale.shop_name}</p>
                {sale.owner_name && <p className="text-slate-700">Attn: {sale.owner_name}</p>}
                {sale.customer_phone && <p className="text-slate-700">Phone: {sale.customer_phone}</p>}
                {(sale.customer_address || sale.customer_area) && (
                  <p className="text-slate-600">
                    {[sale.customer_address, sale.customer_area, sale.customer_city].filter(Boolean).join(", ")}
                  </p>
                )}
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase font-bold text-slate-500">Payment Method</p>
                <p className="text-sm font-semibold text-slate-900 mt-0.5">{sale.payment_method}</p>
              </div>
            </div>

            <table className="w-full text-sm border-collapse border border-slate-300">
              <thead>
                <tr className="bg-slate-900 text-white text-xs">
                  <th className="border border-slate-300 px-3 py-2 text-center w-10">#</th>
                  <th className="border border-slate-300 px-3 py-2 text-left">Product Description</th>
                  <th className="border border-slate-300 px-3 py-2 text-right">Quantity</th>
                  <th className="border border-slate-300 px-3 py-2 text-left">Unit</th>
                  <th className="border border-slate-300 px-3 py-2 text-right">Rate (PKR)</th>
                  <th className="border border-slate-300 px-3 py-2 text-right">Amount (PKR)</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={item.id} className="border-b border-slate-200">
                    <td className="border border-slate-300 px-3 py-2 text-center text-xs">{idx + 1}</td>
                    <td className="border border-slate-300 px-3 py-2 font-medium">{item.category_name}</td>
                    <td className="border border-slate-300 px-3 py-2 text-right tabular-nums">{item.quantity}</td>
                    <td className="border border-slate-300 px-3 py-2">{unitLabel(item.unit, item.quantity)}</td>
                    <td className="border border-slate-300 px-3 py-2 text-right tabular-nums">
                      {formatPKR(item.rate_per_unit)}
                    </td>
                    <td className="border border-slate-300 px-3 py-2 text-right tabular-nums font-semibold">
                      {formatPKR(item.line_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="flex flex-col sm:flex-row justify-between gap-6">
              <div className="flex-1 text-xs text-slate-700">
                {sale.notes && (
                  <div className="border border-slate-200 rounded-lg p-3">
                    <p className="font-semibold text-slate-900 mb-0.5">Notes:</p>
                    <p>{sale.notes}</p>
                  </div>
                )}
              </div>

              <div className="w-full sm:w-80 space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-600">Subtotal:</span>
                  <span className="tabular-nums font-medium">{formatPKR(sale.subtotal)}</span>
                </div>
                {sale.discount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Discount:</span>
                    <span className="tabular-nums">- {formatPKR(sale.discount)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-300 pt-1.5 font-bold">
                  <span>Current Invoice Total:</span>
                  <span className="tabular-nums">{formatPKR(sale.grand_total)}</span>
                </div>
                <div className="flex justify-between text-xs text-slate-700">
                  <span>Previous Balance:</span>
                  <span className="tabular-nums">{formatPKR(sale.previous_balance)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-300 pt-1.5 font-bold">
                  <span>Total Payable:</span>
                  <span className="tabular-nums">{formatPKR(sale.total_payable)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Amount Received ({sale.payment_method}):</span>
                  <span className="tabular-nums font-semibold">{formatPKR(sale.amount_received)}</span>
                </div>
                <div className="flex justify-between border-t-2 border-slate-900 pt-2 text-base font-extrabold">
                  <span>Remaining Balance:</span>
                  <span className="tabular-nums">{formatPKR(sale.remaining_balance)}</span>
                </div>
              </div>
            </div>

            <div className="border-t border-dashed border-slate-400 pt-4 text-center space-y-1">
              <p className="text-sm font-bold">{settings.receipt_footer || "Thank you for your business!"}</p>
              <p className="text-[11px] text-slate-500">
                Computer generated invoice • {settings.business_name}
              </p>
            </div>
          </div>
        ) : (
          /* ================= 80mm THERMAL RECEIPT ================= */
          <div className="space-y-2.5 text-black">
            <div className="text-center border-b border-dashed border-black pb-2">
              <p className="text-sm font-bold uppercase">{settings.business_name}</p>
              <p className="text-[11px]">{settings.business_address}</p>
              <p className="text-[11px]">Tel: {settings.phone}</p>
            </div>

            <div className="border-b border-dashed border-black pb-2 space-y-0.5 text-[11px]">
              <div className="flex justify-between">
                <span>Inv #:</span>
                <strong>{sale.invoice_number}</strong>
              </div>
              <div className="flex justify-between">
                <span>Date:</span>
                <span>{formatDateTimePKT(sale.sale_date, sale.sale_time)}</span>
              </div>
              <div className="flex justify-between">
                <span>Shop:</span>
                <strong>{sale.shop_name}</strong>
              </div>
              {sale.customer_phone && (
                <div className="flex justify-between">
                  <span>Tel:</span>
                  <span>{sale.customer_phone}</span>
                </div>
              )}
            </div>

            <table className="w-full text-[11px] border-b border-dashed border-black pb-2">
              <thead>
                <tr className="border-b border-black">
                  <th className="text-left py-1">Item</th>
                  <th className="text-right py-1">Qty</th>
                  <th className="text-right py-1">Rate</th>
                  <th className="text-right py-1">Amt</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.id}>
                    <td className="py-1 pr-1">{it.category_name}</td>
                    <td className="py-1 text-right whitespace-nowrap">
                      {it.quantity} {it.unit.slice(0, 3)}
                    </td>
                    <td className="py-1 text-right">{it.rate_per_unit}</td>
                    <td className="py-1 text-right font-bold">{it.line_total}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="space-y-0.5 text-[11px] border-b border-dashed border-black pb-2">
              <div className="flex justify-between">
                <span>Subtotal:</span>
                <span>{formatPKR(sale.subtotal)}</span>
              </div>
              {sale.discount > 0 && (
                <div className="flex justify-between">
                  <span>Discount:</span>
                  <span>-{formatPKR(sale.discount)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-xs">
                <span>Invoice Total:</span>
                <span>{formatPKR(sale.grand_total)}</span>
              </div>
              <div className="flex justify-between">
                <span>Prev Balance:</span>
                <span>{formatPKR(sale.previous_balance)}</span>
              </div>
              <div className="flex justify-between font-bold">
                <span>Total Payable:</span>
                <span>{formatPKR(sale.total_payable)}</span>
              </div>
              <div className="flex justify-between">
                <span>Received ({sale.payment_method}):</span>
                <span>{formatPKR(sale.amount_received)}</span>
              </div>
              <div className="flex justify-between font-bold text-xs border-t border-black pt-1">
                <span>Remaining Bal:</span>
                <span>{formatPKR(sale.remaining_balance)}</span>
              </div>
            </div>

            <div className="text-center pt-1 text-[11px]">
              <p className="font-bold">{settings.receipt_footer || "Thank you for your business!"}</p>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        onConfirm={handleCancel}
        title={`Cancel Invoice ${sale.invoice_number}?`}
        message="This will reverse stock deductions, reverse the shop ledger debit, and reverse any upfront payment received on this invoice."
        confirmLabel="Cancel & Reverse Invoice"
        loading={cancelling}
        reasonInput={cancelReason}
        onReasonChange={setCancelReason}
      />
    </div>
  );
}

export default function InvoiceDetailPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading invoice...</div>}>
      <InvoiceDetailContent />
    </Suspense>
  );
}
