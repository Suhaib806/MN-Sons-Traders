"use client";

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { formatPKR } from "./money";
import { formatDatePKT, formatDateTimePKT } from "./pkt";

export interface ExportBusinessInfo {
  business_name: string;
  business_address: string;
  phone: string;
  receipt_footer?: string;
}

/** Export any tabular dataset to a real Excel .xlsx workbook */
export function exportToExcel(
  filename: string,
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const wsData = [headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`);
}

/** Export any report or ledger table to a clean printer-friendly PDF */
export function exportTableToPDF(params: {
  filename: string;
  title: string;
  subtitle?: string;
  business: ExportBusinessInfo;
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryLines?: Array<{ label: string; value: string }>;
}): void {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFontSize(15);
  doc.setFont("helvetica", "bold");
  doc.text(params.business.business_name || "Egg Distribution ERP", 14, 16);

  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.text(`${params.business.business_address || ""}  |  Tel: ${params.business.phone || ""}`, 14, 22);

  doc.setDrawColor(180);
  doc.line(14, 25, 196, 25);

  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text(params.title, 14, 32);

  if (params.subtitle) {
    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    doc.text(params.subtitle, 14, 37);
  }

  autoTable(doc, {
    startY: params.subtitle ? 41 : 36,
    head: [params.headers],
    body: params.rows.map((r) => r.map((c) => String(c))),
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: [20, 20, 20] },
    margin: { left: 14, right: 14 },
  });

  if (params.summaryLines && params.summaryLines.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let y = ((doc as any).lastAutoTable?.finalY || 100) + 8;
    if (y > 265) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(10);
    for (const s of params.summaryLines) {
      doc.setFont("helvetica", "bold");
      doc.text(`${s.label}:`, 120, y);
      doc.setFont("helvetica", "normal");
      doc.text(s.value, 196, y, { align: "right" });
      y += 6;
    }
  }

  doc.save(params.filename.endsWith(".pdf") ? params.filename : `${params.filename}.pdf`);
}

/** Generate a dedicated professional PDF Sales Invoice */
export function exportInvoiceToPDF(params: {
  business: ExportBusinessInfo;
  invoice: {
    invoice_number: string;
    sale_date: string;
    sale_time: string;
    shop_name: string;
    customer_phone: string;
    customer_address?: string;
    subtotal: number;
    discount: number;
    grand_total: number;
    previous_balance: number;
    total_payable: number;
    amount_received: number;
    remaining_balance: number;
    payment_method: string;
    payment_status: string;
    notes?: string;
    items: Array<{
      category_name: string;
      quantity: number;
      unit: string;
      rate_per_unit: number;
      line_total: number;
    }>;
  };
}): void {
  const { business, invoice } = params;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.text(business.business_name, 14, 18);

  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.text(business.business_address || "", 14, 24);
  doc.text(`Phone: ${business.phone || ""}`, 14, 29);

  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text("SALES INVOICE", 196, 18, { align: "right" });

  doc.setFontSize(9.5);
  doc.setFont("helvetica", "normal");
  doc.text(`Invoice #: ${invoice.invoice_number}`, 196, 24, { align: "right" });
  doc.text(`Date: ${formatDateTimePKT(invoice.sale_date, invoice.sale_time)}`, 196, 29, { align: "right" });
  doc.text(`Status: ${invoice.payment_status.toUpperCase()}`, 196, 34, { align: "right" });

  doc.setDrawColor(100);
  doc.line(14, 38, 196, 38);

  doc.setFontSize(10);
  doc.setFont("helvetica", "bold");
  doc.text("Bill To:", 14, 45);
  doc.setFont("helvetica", "normal");
  doc.text(invoice.shop_name, 14, 50);
  if (invoice.customer_phone) doc.text(`Phone: ${invoice.customer_phone}`, 14, 55);
  if (invoice.customer_address) doc.text(invoice.customer_address, 14, 60);

  autoTable(doc, {
    startY: 66,
    head: [["#", "Product Description", "Quantity", "Unit", "Rate (PKR)", "Amount (PKR)"]],
    body: invoice.items.map((item, idx) => [
      String(idx + 1),
      item.category_name,
      String(item.quantity),
      item.unit.charAt(0).toUpperCase() + item.unit.slice(1),
      formatPKR(item.rate_per_unit),
      formatPKR(item.line_total),
    ]),
    theme: "grid",
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 9, textColor: [15, 23, 42] },
    columnStyles: {
      0: { halign: "center", cellWidth: 10 },
      2: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right" },
    },
    margin: { left: 14, right: 14 },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let y = ((doc as any).lastAutoTable?.finalY || 120) + 8;

  const summary: Array<[string, string, boolean]> = [
    ["Subtotal", formatPKR(invoice.subtotal), false],
    ["Discount", `- ${formatPKR(invoice.discount)}`, false],
    ["Current Invoice Total", formatPKR(invoice.grand_total), true],
    ["Previous Balance", formatPKR(invoice.previous_balance), false],
    ["Total Payable", formatPKR(invoice.total_payable), true],
    [`Amount Received (${invoice.payment_method})`, formatPKR(invoice.amount_received), false],
    ["Remaining Balance", formatPKR(invoice.remaining_balance), true],
  ];

  for (const [label, val, bold] of summary) {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(bold ? 10 : 9.5);
    doc.text(label, 120, y);
    doc.text(val, 196, y, { align: "right" });
    y += 6;
  }

  if (invoice.notes) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8.5);
    doc.text(`Notes: ${invoice.notes}`, 14, y + 4);
    y += 8;
  }

  doc.setDrawColor(180);
  doc.line(14, y + 8, 196, y + 8);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text(business.receipt_footer || "Thank you for your business!", 105, y + 15, { align: "center" });

  doc.save(`${invoice.invoice_number}_${formatDatePKT(invoice.sale_date)}.pdf`);
}
