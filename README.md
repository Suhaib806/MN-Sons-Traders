# Egg Distribution & Sale Point Management System (Pakistan)

A complete, production-ready **Egg Wholesale & Retail Distribution ERP / POS** built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, **Recharts**, **jsPDF**, **SheetJS (Excel)**, and **SQLite (built-in Node.js `node:sqlite`)** with a complete **Supabase PostgreSQL + Row Level Security (RLS)** cloud migration included.

## Key Features
- **Pakistan-Ready Defaults**: PKR currency (`Rs.`), Pakistan Standard Time (`Asia/Karachi` / PKT), `DD-MM-YYYY` date display, Easypaisa / JazzCash / Bank Transfer / Cash methods, English UI with Urdu (`اردو`) RTL-ready architecture.
- **Normalized Individual-Egg Inventory Engine**: Tracks Small, Medium, Large, Jumbo, Desi, and custom egg categories internally in individual eggs with configurable Tray (default 30 eggs) and Carton (default 12 trays = 360 eggs) sizes, weighted-average cost per egg, low-stock alerts, and full movement history.
- **Ultra-Fast Sales & Billing POS**: Multi-category invoice entry, automatic Subtotal / Discount / Previous Balance / Total Payable / Remaining Balance calculations, keyboard shortcuts (`Alt+A`, `Ctrl+Enter`), Edit & Cancel with automatic stock and ledger reversals, A4 & 80mm Thermal printing, PDF download, and WhatsApp bill sharing.
- **Suppliers, Purchases & Payables**: Multi-unit purchase recording (Cartons/Trays/Dozens/Eggs), automatic landed cost per egg/tray/dozen, supplier ledgers, and supplier payments.
- **Shop Accounts, Recovery & Financial Ledgers**: Independent account & running ledger for every retail shop, overdue detection, daily recovery collection with printable receipts, and PDF/Excel statement exports.
- **Returns, Damaged Eggs & Expenses**: Customer returns (restocks only when marked saleable), broken/expired egg loss tracking, supplier returns, and daily business expense tracking.
- **True COGS Profit & Loss Reports**: Inventory-cost-based Gross & Net Profit (not cash-in minus cash-out), Cash Flow, Category Margin, Customer Aging, and Stock Valuation reports with Print, PDF, and Excel exports.
- **Authentication, RBAC & Audit Logs**: Secure scrypt password hashing, HTTP-only session cookies, Admin/Staff role permissions, and full audit trail.

## Quick Start

```bash
npm install
npm run dev
```

Open **http://localhost:3000** and sign in with:
- **Admin**: `admin` / `admin123`
- **Staff**: `staff` / `staff123`

> Change the default passwords in **Settings → Change Password** before production use.

## Automated End-to-End Business Workflow Test

```bash
npm run test:workflow
```

## Cloud Deployment (Supabase PostgreSQL)
Run `supabase/migrations/001_initial_schema.sql` in your Supabase SQL Editor to deploy all 18 tables and Row Level Security (RLS) policies on PostgreSQL.
