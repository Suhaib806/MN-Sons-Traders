# Egg Distribution & Sale Point Management System (Pakistan)

A complete, production-ready **Egg Wholesale & Retail Distribution ERP / POS** built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, **Recharts**, **jsPDF**, **SheetJS (Excel)**, and **PostgreSQL (`pg` — ready for Vercel + Supabase / Neon)** with automatic offline **SQLite** fallback for local shop PCs.

## Deploying on Vercel (Important!)

Vercel serverless functions have a read-only filesystem and do not keep local SQLite files. To run on Vercel with permanent cloud storage and working login:

1. Create a free PostgreSQL database on **Supabase** (https://supabase.com) or **Neon** (https://neon.tech) — or add **Neon / Supabase** directly from the **Vercel Marketplace → Storage** tab.
2. Copy your PostgreSQL connection string (in Supabase: **Connect → Session pooler / Transaction pooler URI**; replace `[YOUR-PASSWORD]` with your database password).
3. In your Vercel project go to **Settings → Environment Variables**, add:
   - Name: `DATABASE_URL`
   - Value: `postgresql://...`
4. Click **Deployments → Redeploy**.

On the first login or page load, the app **automatically creates all 19 PostgreSQL tables, default egg categories, business settings, and default user accounts** — no manual SQL import required. (An optional Supabase RLS migration is also included in `supabase/migrations/001_initial_schema.sql`.)

## Running Locally (Offline Mode)

```bash
npm install
npm run dev
```

Without `DATABASE_URL` set, the app automatically uses a local SQLite database at `data/egg-sales.db`. If you want to test against your cloud PostgreSQL locally, copy `.env.example` to `.env.local` and set `DATABASE_URL`.

Open **http://localhost:3000** and sign in with:
- **Admin**: `admin` / `admin123`
- **Staff**: `staff` / `staff123`

> Change the default passwords in **Settings → Security & Demo Data** before production use.

## Automated End-to-End Business Workflow Test

```bash
npm run test:workflow
```
